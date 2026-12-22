# Development

## Prerequisites

- Go 1.24+
- Node.js 22+
- Wrangler CLI
- Cloudflare account with Workers, Containers, and D1 enabled

## Layout

- `apps/worker`: public gateway, Telegram OIDC, session validation, and D1 access.
- `services/customer-api`: stateless Go service.
- `migrations`: D1 schema migrations.

## Telegram setup

1. In `@BotFather`, open your bot's Login Widget settings.
2. Register the exact website origin and callback URL, for example:
   - Origin: `https://portal.example.com`
   - Redirect URI: `https://portal.example.com/auth/telegram/callback`
3. Copy the Telegram Login Client ID and Client Secret. These are not the bot token.
4. Configure Worker secrets:
   - `TELEGRAM_CLIENT_ID`
   - `TELEGRAM_CLIENT_SECRET`
5. Set `TELEGRAM_REDIRECT_URL` to the exact registered callback URL.

Telegram OIDC uses Authorization Code Flow with PKCE S256. The Worker validates the ID token signature using Telegram JWKS and checks issuer, audience, expiry, state, and nonce. The customer session is an opaque random token; only its SHA-256 hash is stored in D1.

## Local development

1. Create a D1 database and set its ID in `apps/worker/wrangler.jsonc`.
2. Apply migrations with Wrangler.
3. Use local-only secrets for Telegram credentials; never commit them.
4. Run `npm install` and `npm run typecheck` from `apps/worker`.
5. For local testing, configure `CUSTOMER_API_HMAC_SECRET` as a local Worker secret. The Worker passes it to the Container at startup.
6. Configure `VPS_CUSTOMER_API_URL` as the HTTPS origin for the VPS Caddy customer API (for example, `https://your-vps-domain.example`).
7. Configure `VPS_CUSTOMER_SERVICE_HMAC_SECRET` as a Worker secret containing the exact `CUSTOMER_SERVICE_HMAC_SECRET` value from the VPS `.env`. Never commit or expose this value. The Worker passes it only to the Go Container.

## Deployment order

1. Provision D1 and apply migrations.
2. Deploy the Go Container.
3. Configure Worker container binding and secrets.
4. Deploy the Worker.
5. Set Telegram's redirect URL to the deployed Worker callback.
6. Implement and secure VPS customer endpoints before enabling account operations.

## Current limitations

Telegram login and D1-backed sessions are implemented in the Worker, but must pass typecheck and an end-to-end test with real Telegram credentials before deployment. The customer UI and signed Worker-to-container assertion are implemented as a development foundation. The assertion is time-limited, bound to HTTP method/path/body, and uses an in-memory replay guard in the single configured Container instance. A read-only single-account VPS integration is now present behind a D1 ownership check: the Worker confirms the authenticated customer owns the requested UUID in `customer_account_links` before signing the internal request. The Go service then reads only that UUID from the VPS Admin API. Account creation, updates, account-list UI, payments, and provisioning remain disabled. Configure the two VPS variables above before testing this read path. The integration still requires CI and an end-to-end test against a non-production VPS account before production use.
