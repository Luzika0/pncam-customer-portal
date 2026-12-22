# PN-CAM Customer Portal

A separate customer-facing project for PN-CAM VPN. It integrates with the existing VPS Admin API; it does not embed customer code in the VPS Admin container and does not access the VPS SQLite database directly.

## Architecture

- `apps/worker`: Cloudflare Worker (TypeScript), public gateway, Telegram OIDC, session cookies, and D1 access.
- `services/customer-api`: stateless Go service deployed in a Cloudflare Container.
- Existing VPS Admin API: source of truth for VPN accounts, reached only through dedicated authenticated internal endpoints.
- Cloudflare D1: customer identities, sessions, account links, and subscription/payment metadata.

The Worker owns D1 access. Containers do not have a D1 binding; the Worker will pass verified customer context to the Go service using a signed internal assertion.

## Security boundaries

- Never expose VPS Admin credentials to browsers.
- Never reuse the Admin dashboard bearer token as a customer credential.
- Check customer-to-VPN account ownership server-side on every operation.
- Telegram OIDC must validate issuer, audience, signature, nonce, state, and PKCE.
- Verify payment server-to-server before activating subscriptions.
- Store secrets in Cloudflare secrets, never in Git.

## Current status

Initial scaffold only. Authentication, payment, provisioning, and VPS integration are intentionally disabled until their security flows are implemented and tested. Do not deploy as a production portal yet.

See [docs/architecture.md](docs/architecture.md) and [docs/development.md](docs/development.md).
