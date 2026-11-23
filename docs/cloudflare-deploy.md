# Cloudflare Workers

The Worker is named `sdd-performance-project`. Static files are served directly by Cloudflare. Requests for dynamic pages and APIs go through Next.js and retain the application's authorization checks.

## Build and deploy

1. Run `npm ci` in a clean checkout, preferably on Linux with Node.js 22.12 or newer. Keep Next.js `.env` and `.env.*` files out of this checkout because OpenNext embeds their contents in the Worker.
2. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` as build environment variables. Set the latter to the Supabase publishable key, even though the variable retains its existing name.
3. Run `npm run cloudflare:build` and `npm run cloudflare:preview`. For preview, supply runtime settings and `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` through the ignored `.dev.vars` file.
4. Select the intended Cloudflare account with `CLOUDFLARE_ACCOUNT_ID`. The `HYPERDRIVE` binding points to `sdd-performance-postgres`, which uses the Supabase CA with `verify-full` TLS and has query caching disabled. If the resource is recreated, update its ID in `wrangler.jsonc`.
5. Run `npm run cloudflare:deploy -- --secrets-file <path-outside-the-checkout>`. Supply the same public Supabase variables and the runtime variables required by the enabled features. At minimum use the names in `wrangler.jsonc` and set `SUPABASE_SERVICE_ROLE_KEY` to a fresh Supabase secret key.
6. Add the exact production origin plus `/auth/callback` to Supabase Auth's allowed redirect URLs. Keep existing callback entries during the transition. Test sign-in, the authenticated dashboard, an authenticated database-backed report and denial of unauthenticated access.

Include a request carrying a harmless cookie in each smoke test. OpenNext's request converter uses a default import of `cookie`. The scoped npm override preserves that import for the adapter while leaving the Supabase cookie dependency on its own version.

The existing SeaTalk scheduler uses a long-lived Node.js timer. Keep it on its current host. Leave `SPX_SEATALK_SCHEDULE_ENABLED` unset on the Worker.

## Usage

- Workers Free caps dynamic requests at 100,000 per day and CPU time at 10 ms per request. The first limit applies across the account. Static assets do not use the Worker quota. Heavy reports can hit the CPU or subrequest limit even on a quiet day.
- Hyperdrive Free includes 100,000 database statements per day.
- Use **Workers & Pages → sdd-performance-project → Metrics** to check requests, CPU time, and resource limit errors after deploying. Keep the dashboard's background requests and its Supabase Realtime fallback intervals in place.
- For Workers Paid, Cloudflare supports a configurable CPU limit per invocation and a separate account-wide spending limit. Cloudflare rejects new invocations at the spending threshold. Confirm the expected impact on other Workers on the account before setting a spending limit.

[Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [Static asset billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) · [Hyperdrive TLS](https://developers.cloudflare.com/hyperdrive/configuration/tls-ssl-certificates-for-hyperdrive/) · [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
