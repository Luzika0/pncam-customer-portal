import { Container } from "@cloudflare/containers";
import { createRemoteJWKSet, jwtVerify } from "jose";

const ISSUER = "https://oauth.telegram.org";
const JWKS = createRemoteJWKSet(new URL("https://oauth.telegram.org/.well-known/jwks.json"));
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14;
const AUTH_TTL_SECONDS = 10 * 60;

export interface Env {
  DB: D1Database;
  APP_ENV: string;
  CUSTOMER_API: DurableObjectNamespace;
  TELEGRAM_CLIENT_ID: string;
  TELEGRAM_CLIENT_SECRET: string;
  TELEGRAM_REDIRECT_URL: string;
  CUSTOMER_API_HMAC_SECRET: string;
  VPS_CUSTOMER_API_URL: string;
  VPS_CUSTOMER_SERVICE_HMAC_SECRET: string;
  ASSETS: Fetcher;
}

export class CustomerApiContainer extends Container {
  defaultPort = 8080;
  sleepAfter = "10m";

  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env);
    this.envVars = { CUSTOMER_API_HMAC_SECRET: env.CUSTOMER_API_HMAC_SECRET, VPS_CUSTOMER_API_URL: env.VPS_CUSTOMER_API_URL, VPS_CUSTOMER_SERVICE_HMAC_SECRET: env.VPS_CUSTOMER_SERVICE_HMAC_SECRET };
  }
}

type TelegramClaims = {
  sub: string;
  nonce?: string;
  id?: number;
  name?: string;
  preferred_username?: string;
  picture?: string;
  exp?: number;
};

const json = (status: number, body: Record<string, unknown>, headers = new Headers()) => {
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(body), { status, headers });
};

function randomToken(bytes = 32): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  let binary = "";
  for (const value of data) binary += String.fromCharCode(value);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  let binary = "";
  for (const value of new Uint8Array(digest)) binary += String.fromCharCode(value);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function cookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

function cookieHeader(name: string, value: string, options: { maxAge: number; path?: string }): string {
  return `${name}=${encodeURIComponent(value)}; Path=${options.path ?? "/"}; Max-Age=${options.maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

function redirect(location: string, headers = new Headers()): Response {
  headers.set("location", location);
  headers.set("cache-control", "no-store");
  return new Response(null, { status: 302, headers });
}

function appOrigin(request: Request): string {
  return new URL(request.url).origin;
}

async function startTelegramLogin(request: Request, env: Env): Promise<Response> {
  if (!env.TELEGRAM_CLIENT_ID || !env.TELEGRAM_CLIENT_SECRET || !env.TELEGRAM_REDIRECT_URL) {
    return json(503, { error: "telegram_login_not_configured" });
  }

  const state = randomToken();
  const nonce = randomToken();
  const verifier = randomToken(48);
  const challenge = await sha256(verifier);
  const transactionId = randomToken();
  await env.DB.prepare("DELETE FROM auth_transactions WHERE expires_at <= ?").bind(new Date().toISOString()).run();

  await env.DB.prepare(
    "INSERT INTO auth_transactions (id_hash, state_hash, nonce, code_verifier, expires_at) VALUES (?, ?, ?, ?, ?)",
  ).bind(
    await sha256(transactionId),
    await sha256(state),
    nonce,
    verifier,
    new Date(Date.now() + AUTH_TTL_SECONDS * 1000).toISOString(),
  ).run();

  const auth = new URL(`${ISSUER}/auth`);
  auth.search = new URLSearchParams({
    client_id: env.TELEGRAM_CLIENT_ID,
    redirect_uri: env.TELEGRAM_REDIRECT_URL,
    response_type: "code",
    scope: "openid profile",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();

  const headers = new Headers();
  headers.append("set-cookie", cookieHeader("__Host-pncam_auth_tx", transactionId, { maxAge: AUTH_TTL_SECONDS, path: "/"}));
  return redirect(auth.toString(), headers);
}

async function finishTelegramLogin(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const transactionId = cookie(request, "__Host-pncam_auth_tx");
  const clearTransaction = "__Host-pncam_auth_tx=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax";

  if (url.searchParams.has("error") || !code || !state || !transactionId) {
    return json(400, { error: "telegram_login_failed" }, new Headers({ "set-cookie": clearTransaction }));
  }

  const transaction = await env.DB.prepare(
    "SELECT state_hash, nonce, code_verifier FROM auth_transactions WHERE id_hash = ? AND expires_at > ?",
  ).bind(await sha256(transactionId), new Date().toISOString()).first<{
    state_hash: string; nonce: string; code_verifier: string;
  }>();

  // Consume the one-time transaction before exchanging the authorization code.
  await env.DB.prepare("DELETE FROM auth_transactions WHERE id_hash = ?").bind(await sha256(transactionId)).run();

  if (!transaction || !(await constantTimeEqual(await sha256(state), transaction.state_hash))) {
    return json(400, { error: "invalid_login_state" }, new Headers({ "set-cookie": clearTransaction }));
  }

  const credentials = btoa(`${env.TELEGRAM_CLIENT_ID}:${env.TELEGRAM_CLIENT_SECRET}`);
  let tokenResponse: Response;
  try {
    tokenResponse = await fetch(`${ISSUER}/token`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: `Basic ${credentials}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: env.TELEGRAM_REDIRECT_URL,
        client_id: env.TELEGRAM_CLIENT_ID,
        code_verifier: transaction.code_verifier,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return json(502, { error: "telegram_token_service_unavailable" }, new Headers({ "set-cookie": clearTransaction }));
  }

  if (!tokenResponse.ok) {
    return json(401, { error: "telegram_token_exchange_failed" }, new Headers({ "set-cookie": clearTransaction }));
  }

  let tokenBody: { id_token?: string };
  try {
    tokenBody = await tokenResponse.json() as { id_token?: string };
  } catch {
    return json(502, { error: "invalid_telegram_token_response" }, new Headers({ "set-cookie": clearTransaction }));
  }
  if (!tokenBody.id_token) {
    return json(401, { error: "missing_id_token" }, new Headers({ "set-cookie": clearTransaction }));
  }

  let claims: TelegramClaims;
  try {
    const verified = await jwtVerify(tokenBody.id_token, JWKS, {
      issuer: ISSUER,
      audience: env.TELEGRAM_CLIENT_ID,
      algorithms: ["RS256"],
      requiredClaims: ["sub", "iat", "exp"],
      maxTokenAge: "10m",
    });
    claims = verified.payload as TelegramClaims;
  } catch {
    return json(401, { error: "invalid_telegram_id_token" }, new Headers({ "set-cookie": clearTransaction }));
  }

  if (!claims.sub || !claims.nonce || !(await constantTimeEqual(claims.nonce, transaction.nonce))) {
    return json(401, { error: "invalid_telegram_nonce" }, new Headers({ "set-cookie": clearTransaction }));
  }

  const customerId = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO customers (id, telegram_sub, display_name, username, avatar_url)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(telegram_sub) DO UPDATE SET
       display_name = excluded.display_name,
       username = excluded.username,
       avatar_url = excluded.avatar_url,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).bind(
    customerId,
    claims.sub,
    claims.name ?? null,
    claims.preferred_username ?? null,
    claims.picture ?? null,
  ).run();

  const customer = await env.DB.prepare(
    "SELECT id, status FROM customers WHERE telegram_sub = ?",
  ).bind(claims.sub).first<{ id: string; status: string }>();

  if (!customer || customer.status !== "active") {
    return json(403, { error: "customer_access_blocked" }, new Headers({ "set-cookie": clearTransaction }));
  }

  const sessionToken = randomToken();
  await env.DB.prepare(
    "INSERT INTO customer_sessions (id_hash, customer_id, expires_at) VALUES (?, ?, ?)",
  ).bind(
    await sha256(sessionToken),
    customer.id,
    new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
  ).run();

  const headers = new Headers();
  headers.append("set-cookie", clearTransaction);
  headers.append("set-cookie", cookieHeader("__Host-pncam_session", sessionToken, { maxAge: SESSION_TTL_SECONDS }));
  return redirect(new URL("/", appOrigin(request)).toString(), headers);
}

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}

async function hexSha256(data: ArrayBuffer): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)))
    .map((value) => value.toString(16).padStart(2, "0")).join("");
}

async function signedCustomerRequest(customerId: string, method: string, path: string, env: Env, body = new Uint8Array(0)): Promise<Request> {
  if (!env.CUSTOMER_API_HMAC_SECRET || new TextEncoder().encode(env.CUSTOMER_API_HMAC_SECRET).length < 32) {
    throw new Error("customer_api_not_configured");
  }
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = randomToken(24);
  const bodyHash = await hexSha256(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength));
  const canonical = ["v1", customerId, method, path, timestamp, nonce, bodyHash].join("\n");
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(env.CUSTOMER_API_HMAC_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signatureBytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(canonical)));
  let binary = "";
  for (const value of signatureBytes) binary += String.fromCharCode(value);
  const signature = btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
  return new Request(`http://customer-api${path}`, {
    method,
    headers: {
      "X-PNCAM-Customer": customerId,
      "X-PNCAM-Timestamp": timestamp,
      "X-PNCAM-Nonce": nonce,
      "X-PNCAM-Content-SHA256": bodyHash,
      "X-PNCAM-Signature": signature,
      ...(body.byteLength ? { "content-type": "application/json" } : {}),
    },
    body: body.byteLength ? body : undefined,
  });
}

async function currentCustomer(request: Request, env: Env): Promise<{ id: string; display_name: string | null; username: string | null; avatar_url: string | null } | null> {
  const token = cookie(request, "__Host-pncam_session");
  if (!token) return null;
  const tokenHash = await sha256(token);
  const row = await env.DB.prepare(
    `SELECT c.id, c.display_name, c.username, c.avatar_url FROM customer_sessions s
     JOIN customers c ON c.id = s.customer_id
     WHERE s.id_hash = ? AND s.expires_at > ? AND c.status = 'active'`,
  ).bind(tokenHash, new Date().toISOString()).first<{ id: string; display_name: string | null; username: string | null; avatar_url: string | null }>();

  if (row) {
    await env.DB.prepare("UPDATE customer_sessions SET last_seen_at = ? WHERE id_hash = ?")
      .bind(new Date().toISOString(), tokenHash).run();
  }
  return row;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return json(200, { status: "ok", service: "pncam-customer-worker" });
    }

    if (request.method === "GET" && url.pathname === "/auth/telegram") {
      return startTelegramLogin(request, env);
    }
    if (request.method === "GET" && url.pathname === "/auth/telegram/callback") {
      return finishTelegramLogin(request, env);
    }
    if (request.method === "POST" && url.pathname === "/auth/logout") {
      // Logout mutates the session, so reject cross-origin browser requests.
      const origin = request.headers.get("Origin");
      const fetchSite = request.headers.get("Sec-Fetch-Site");
      if (origin !== url.origin || fetchSite === "cross-site") {
        return json(403, { error: "cross_origin_request_rejected" });
      }

      const customer = await currentCustomer(request, env);
      if (customer) {
        const token = cookie(request, "__Host-pncam_session");
        if (token) await env.DB.prepare("DELETE FROM customer_sessions WHERE id_hash = ?").bind(await sha256(token)).run();
      }
      const headers = new Headers();
      headers.append("set-cookie", "__Host-pncam_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
      return json(200, { ok: true }, headers);
    }
    if (request.method === "GET" && url.pathname === "/api/me") {
      const customer = await currentCustomer(request, env);
      return customer ? json(200, { customer }) : json(401, { error: "unauthenticated" });
    }
    if (request.method === "GET" && url.pathname === "/api/customer/accounts") {
      const customer = await currentCustomer(request, env);
      if (!customer) return json(401, { error: "unauthenticated" });
      try {
        // Only D1-owned account IDs are eligible. Keep each list request bounded.
        const links = await env.DB.prepare(
          "SELECT vpn_account_id FROM customer_account_links WHERE customer_id = ? ORDER BY created_at DESC LIMIT 10",
        ).bind(customer.id).all<{ vpn_account_id: string }>();
        if (!links.success) throw new Error("account_link_query_failed");
        if (links.results.length === 0) return json(200, { accounts: [] });

        const id = env.CUSTOMER_API.idFromName("pncam-customer-api");
        const container = env.CUSTOMER_API.get(id);
        const accounts = await Promise.all(links.results.map(async (link) => {
          const accountId = link.vpn_account_id;
          if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId)) {
            throw new Error("invalid_linked_account_id");
          }
          const internalRequest = await signedCustomerRequest(
            customer.id, "GET", `/internal/v1/customer/accounts/${accountId}`, env,
          );
          const response = await container.fetch(internalRequest);
          if (!response.ok) throw new Error("linked_account_unavailable");
          const payload = await response.json() as { account?: unknown };
          if (!payload.account || typeof payload.account !== "object") throw new Error("invalid_account_response");
          // Project an explicit customer-safe allowlist. Do not expose the
          // upstream UUID, internal timestamps, or administrator-only fields.
          const account = payload.account as Record<string, unknown>;
          const numberOrNull = (value: unknown): number | null =>
            typeof value === "number" && Number.isFinite(value) ? value : null;
          const stringOrNull = (value: unknown): string | null =>
            typeof value === "string" ? value : null;
          return {
            name: stringOrNull(account.name),
            enabled: account.enabled === true,
            expiresAt: stringOrNull(account.expiresAt),
            usedBytes: numberOrNull(account.usedBytes),
            bandwidthLimitBytes: numberOrNull(account.bandwidthLimitBytes),
            deviceLimit: numberOrNull(account.deviceLimit),
            clientIpLimit: numberOrNull(account.clientIpLimit),
          };
        }));
        return json(200, { accounts });
      } catch {
        return json(502, { error: "customer_accounts_unavailable" });
      }
    }
    if (request.method === "GET" && url.pathname.startsWith("/api/customer/accounts/")) {
      const customer = await currentCustomer(request, env);
      if (!customer) return json(401, { error: "unauthenticated" });
      const accountId = url.pathname.slice("/api/customer/accounts/".length);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId)) {
        return json(404, { error: "account_not_found" });
      }
      // D1 is the ownership authority. Never accept an account UUID merely
      // because it was supplied by the browser.
      const link = await env.DB.prepare(
        "SELECT 1 AS owned FROM customer_account_links WHERE customer_id = ? AND vpn_account_id = ?",
      ).bind(customer.id, accountId).first<{ owned: number }>();
      if (!link) return json(404, { error: "account_not_found" });
      try {
        const id = env.CUSTOMER_API.idFromName("pncam-customer-api");
        const container = env.CUSTOMER_API.get(id);
        const internalRequest = await signedCustomerRequest(
          customer.id, "GET", `/internal/v1/customer/accounts/${accountId}`, env,
        );
        const response = await container.fetch(internalRequest);
        const body = await response.text();
        return new Response(body, {
          status: response.status,
          headers: { "content-type": response.headers.get("content-type") ?? "application/json", "cache-control": "no-store" },
        });
      } catch {
        return json(502, { error: "customer_api_unavailable" });
      }
    }
    if (request.method === "GET" && url.pathname === "/api/customer/context") {
      const customer = await currentCustomer(request, env);
      if (!customer) return json(401, { error: "unauthenticated" });
      try {
        const id = env.CUSTOMER_API.idFromName("pncam-customer-api");
        const container = env.CUSTOMER_API.get(id);
        const internalRequest = await signedCustomerRequest(customer.id, "GET", "/internal/v1/customer/context", env);
        const response = await container.fetch(internalRequest);
        const body = await response.text();
        return new Response(body, {
          status: response.status,
          headers: { "content-type": response.headers.get("content-type") ?? "application/json", "cache-control": "no-store" },
        });
      } catch {
        return json(502, { error: "customer_api_unavailable" });
      }
    }
    if (url.pathname.startsWith("/api/")) {
      return json(501, { error: "not_implemented", message: "VPN account and payment operations are not enabled yet." });
    }
    const assetResponse = await env.ASSETS.fetch(request);
    const headers = new Headers(assetResponse.headers);
    headers.set("content-security-policy", "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' https: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    headers.set("x-content-type-options", "nosniff");
    headers.set("referrer-policy", "strict-origin-when-cross-origin");
    headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
    return new Response(assetResponse.body, { status: assetResponse.status, statusText: assetResponse.statusText, headers });
  },
};
