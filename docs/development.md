# Development

## Prerequisites

- Go 1.24+
- Node.js 22+
- Wrangler CLI
- Cloudflare account with Workers, Containers, and D1 enabled

## Layout

- `apps/worker`: public gateway and D1 access.
- `services/customer-api`: Go HTTP service.
- `migrations`: D1 schema migrations.

## Setup

1. Create a D1 database and set its ID in `apps/worker/wrangler.jsonc`.
2. Apply migrations with Wrangler.
3. Configure Telegram OIDC values as Worker secrets/vars.
4. Configure the Worker-to-container assertion secret as a Cloudflare secret and matching Go runtime secret.
5. Configure the VPS internal API base URL and dedicated service credential only after the restricted endpoints are implemented.

## Deployment order

1. Provision D1 and apply migrations.
2. Deploy the Go Container.
3. Configure Worker container binding and secrets.
4. Deploy the Worker.
5. Set Telegram's redirect URL to the deployed Worker callback.
6. Implement and secure VPS customer endpoints before enabling account operations.

The initial scaffold intentionally disables login, payment, and VPN account operations.
