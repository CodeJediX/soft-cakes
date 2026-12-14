# Deployment and maintenance

## Configuration and data

Copy `.env.example` to an untracked `.env` for local settings. In production, set these variables through your service manager. Run the application under a dedicated operating-system user and restrict access to the database files.

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | Set to `production` on the host to require an explicit HTTPS origin. |
| `PUBLIC_ORIGIN` | Exact browser origin, with scheme and nondefault port if used. Omit path and query. Used for mutation checks and sitemap URLs. |
| `ADMIN_ORIGIN` | Optional separate browser origin for administration. Route both hostnames to the same application and preserve the original `Host` header. The admin sign-in is served at `/` on this origin. |
| `HOST`, `PORT` | Bind address and port. Default local values are `127.0.0.1:8080`. |
| `DATABASE_PATH` | SQLite path on a writable persistent local volume. Use an absolute path in production. |
| `DELIVERY_FEE_LKR` | Estimate in whole rupees. Defaults to the original LKR 350. |
| `BAKERY_WHATSAPP` | International phone number using digits only. Defaults to the original bakery number. |
| `TRUST_PROXY` | Use `0` for direct local use or `1` behind a trusted reverse proxy that sets the client IP. |
| `OPERATOR_PASSWORD` | Short-lived input for the provisioning CLI. Keep it out of `.env`, logs and shell history. |

The first start creates the current schema in a transaction and installs the catalog seed. Upgrading from version 1 fills empty photo slots for matching published seed products. Schema version 3 preserves existing product IDs and prevents new products from automatically reusing IDs of removed products. Keep the SQLite database, WAL and shared-memory files together on a persistent volume while the process runs. Deploy a single application instance on a local disk, with backups stored separately.

### Bring over browser-local data

Bags, wishlists and optional profile values are read from the existing storage keys on the same origin and device. A new domain or port has different browser storage. Prices refresh from the shared catalog. Unavailable items remain visible in the bag until removed.

Before switching traffic, export any operator-edited catalog from the old admin in the browser and origin that created it. Use that JSON in the new owner's **Catalog → Import JSON** dialog. Verify IDs, prices, descriptions, featured choices and photos after importing. Historic admin copies may disagree. Choose the bakery's authoritative export. If the importer flags an unsupported image URL, keep a copy of the original export, remove that product’s image URL from the import copy, and upload an authorized local copy of the photo in the catalog editor. The original project had no shared customer account or order database.

## Stage and release

1. Verify Node.js, run `npm ci` and `npm run build`, and run the API and browser tests. The build command checks syntax, local links, assets and schema initialization. There is no front-end compilation step.
2. Copy the application and public assets to the host. Start it with `npm start` from the project root under a service manager with restart and log collection. Dev dependencies are only needed for tests.
3. Terminate HTTPS at a trusted reverse proxy and keep the application port private. Set a proxy request-body limit of at least 12 MB for the owner-only import, use request timeouts, and route the canonical host. To enable proxy-aware throttling, strip any incoming forwarded-client header and write the real client IP as the final `X-Forwarded-For` value before setting `TRUST_PROXY=1`.
4. Provision operators against the same database. On PowerShell 7 use the masked prompt in the [README](../README.md). On Bash use `read -rs OPERATOR_PASSWORD`, export it for the command, then unset it. For external admin MFA, restrict `/admin.html` and `/api/admin/*` together at the proxy.
5. On staging, verify HTTPS, service health, owner and staff permissions, import if applicable, pickup and delivery, a custom inquiry, dashboard counts and the configured WhatsApp number. Verify a real WhatsApp send and reply with the bakery before launch.
6. Configure a health check for `/api/health`, alerts for 5xx rate, disk availability and backup age, and routine review of unconfirmed requests. Confirm the production domain and current business contact links after release.

## Operator commands

```text
npm run operator -- add <username> owner
npm run operator -- add <username> staff
npm run operator -- list
npm run operator -- reset <username>
npm run operator -- remove <username>
```

Add and reset require `OPERATOR_PASSWORD`. Reset and removal revoke existing sessions. Once an owner exists, the CLI protects the last owner from removal. Confirm which operators need access to customer details.

## Backups and recovery

Take consistent online snapshots using `npm run backup -- <new-file.sqlite>`. Supply a new filename in a private backup directory. Store encrypted backups off-host with access controls and a retention schedule agreed with the bakery. Keep the application version and environment settings with the recovery procedure. Use the SQLite backup for full recovery.

To validate a backup, copy it to an isolated path, use it to start a local instance, check `/api/health`, review counts and sample records, and run SQLite `PRAGMA integrity_check`. In a real recovery, stop traffic and the service, preserve the current database and sidecars, restore the backup into a fresh path, and point the service at that path. Review restored accounts and revoke recovered sessions before resuming traffic. For future schema changes, take a backup first and pair any application rollback with a compatible database or tested restore.

## Ongoing maintenance

- Confirm the bakery's menu, pricing, delivery policy, photographs and contact details before marketing the site. Use bakery-owned photographs as they become available.
- Keep Node.js and the host patched. Run dependency audits and both test suites when updating, and investigate failed health checks or backup jobs.
- Rehearse a backup restore regularly. Agree on a policy for handling, retaining and removing customer request data from the app and backups. Set a process for customer privacy requests.
- Review operator access regularly. Review pending requests and keep hosting logs private. Application error logs exclude request bodies and customer contact details.
- Fraunces and DM Sans are self-hosted under their accompanying [Fraunces](OFL-fraunces.txt) and [DM Sans](OFL-dmsans.txt) licenses. Retained stock photos come from the original site's Unsplash URLs. [Unsplash license](https://unsplash.com/license)

## Vercel and Supabase

The Vercel function uses `SOFT_CAKE_DATABASE_URL` with a dedicated PostgreSQL role and `PUBLIC_ORIGIN` with the public HTTPS storefront address. Apply `server/hosted-schema.sql` to create the private bakery schema. Give the application role access to that schema and set its database search path to `soft_cake, pg_catalog`. Use the Supabase transaction pooler with the included Supabase root certificate.

Keep the database connection URL in Vercel’s sensitive environment variables. Store only a scrypt hash from `passwordHash` in `soft_cake.operators`. The hosted database is independent of the local SQLite file.

