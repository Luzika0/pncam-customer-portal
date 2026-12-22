# Architecture

## Request flow

1. Browser requests the Cloudflare Worker.
2. Worker handles Telegram OIDC and stores one-time login transactions and sessions in D1.
3. Worker validates the customer session before proxying customer API requests to the Go Container.
4. Worker signs a short-lived customer assertion (HMAC); Go verifies signature, issuer, audience, expiry, and request context.
5. For VPN account operations, Go calls narrowly scoped HTTPS customer endpoints on the existing VPS Admin API using a dedicated service identity.

## Data ownership

| Data | Source of truth |
|---|---|
| Telegram identity and portal session | Cloudflare D1 |
| VPN UUID, enabled status, device limits, expiry, usage | Existing VPS Admin/VPN system |
| Subscription/payment event ledger | D1, reconciled with verified provider events |
| Payment settlement | Payment provider |

Do not duplicate VPN account state into D1 as authoritative data.

## VPS integration contract

Implement dedicated internal endpoints in the existing Admin API, such as:
- GET /internal/customer/accounts
- GET /internal/customer/accounts/{id}
- POST /internal/customer/accounts
- POST /internal/customer/accounts/{id}/renew

Authenticate a dedicated service identity; enforce ownership mapping, validation, rate limits, and audit logs. Do not expose general admin endpoints to the customer service.

## Telegram login

Use Telegram OpenID Connect Authorization Code + PKCE. Bind one-time state and nonce to the browser transaction. Validate ID-token signature against Telegram JWKS, issuer, audience, expiry, nonce, and subject. Refresh JWKS on unknown key IDs. Use Secure, HttpOnly, SameSite cookies. Do not infer phone-number verification from Telegram profile login.

## Payments

Verify provider events server-to-server. Enforce idempotency and reconcile amount, currency, merchant, invoice, and customer reference before provisioning or renewal.
