import { Container } from "@cloudflare/containers";

export interface Env {
  DB: D1Database;
  APP_ENV: string;
  CUSTOMER_API: DurableObjectNamespace;
}

export class CustomerApiContainer extends Container {
  defaultPort = 8080;
  sleepAfter = "10m";
}

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return json(200, { status: "ok", service: "pncam-customer-worker" });
    }

    if (url.pathname.startsWith("/api/")) {
      return json(501, {
        error: "not_implemented",
        message: "Customer routes are disabled until Telegram OIDC, session validation, and signed service assertions are implemented.",
      });
    }

    return new Response("PN-CAM Customer Portal API scaffold", {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
};
