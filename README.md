# Soft Cake by Gangani

A bakery storefront and operations dashboard for menu orders and custom cakes in Piliyandala, Sri Lanka. Customers receive a request reference and review a WhatsApp draft. Bakery staff confirm orders and quotes separately.

## Run locally

Use a current patched Node.js 22 LTS release (minimum 22.18) or a newer supported LTS release. The runtime uses built-in Node.js modules and SQLite.

```powershell
npm ci
npm run build
npm start
```

Open [the storefront](http://127.0.0.1:8080/) or [the admin sign-in](http://127.0.0.1:8080/admin.html). The first start initializes 18 products in `data/soft-cake.sqlite`. There is no default operator account.

To provision a local owner from a separate PowerShell 7 terminal in this folder, use a unique passphrase of at least 14 characters.

```powershell
$env:OPERATOR_PASSWORD = Read-Host -MaskInput 'Owner passphrase'
try { npm run operator -- add bakery-owner owner }
finally { Remove-Item Env:OPERATOR_PASSWORD }
```

If your shell blocks npm's PowerShell launcher, use `npm.cmd` for these commands.

## Verify

```powershell
npm test
npm run test:browser
npm audit
```

The browser suite defaults to installed Chrome. Set `SOFT_CAKE_BROWSER` to `msedge`, `chromium`, `firefox`, or `webkit` to use another browser. For an engine managed by Playwright, install it first, for example with `npx playwright install firefox`. The suite starts its own server and uses an isolated database. It does not send WhatsApp messages.

## Handover

- [Initial audit](docs/audit.md)
- [Implemented changes, new features and verification](docs/release-report.md)
- [Admin handbook](docs/admin.md)
- [Deployment and maintenance](docs/deployment.md)
