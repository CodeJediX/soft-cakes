# Release report

## What changed and how it was checked

| Area | Change and reason | Main files | Verification |
| --- | --- | --- | --- |
| Storefront | Rebuilt the existing HTML routes around a shared bakery design. Improved mobile navigation, keyboard interaction, category and flavour filters, search, sorting, product sizing and wishlist actions. | `index.html`, `shop.html`, `product-details.html`, `wishlist.html`, `public/site.css`, `public/store.js` | Browser navigation, deep links, filter combinations, invalid product, weighted pricing, wishlist movement, keyboard test and axe checks. |
| Checkout | Added durable pickup, delivery and custom cake requests. The server checks availability and pricing and returns a reference and WhatsApp draft. Duplicate submissions with the same request key are idempotent. | `cart.html`, `custom-cake.html`, `public/store.js`, `server/api.mjs`, `server/validation.mjs` | Browser form submissions, stale-price recovery, consent, delivery arithmetic, draft decoding and API retry tests. |
| Guest details | Replaced simulated login, social sign-in and password recovery with optional on-device checkout details. | `login.html`, `privacy.html`, `public/store.js` | Save, form prefill and remove in a browser. Legacy bag, wishlist and prefill keys retain same-origin compatibility. |
| Administration | Added a request queue, status updates, role-based controls, dated dashboards, daily CSV, catalog editing, image upload, JSON migration and an activity log. | `admin.html`, `public/admin.js`, `public/admin.css`, `server/api.mjs` | Owner and staff browser sessions, request transitions, downloads, uploads, archive/republication, guarded writes and audit checks. |
| Security and data | Added protected SQLite persistence, scrypt passwords, hashed session tokens, CSRF checks, role enforcement, input validation, constrained images, rate limits, static file isolation and a restrictive content policy. | `server/database.mjs`, `server/validation.mjs`, `server/index.mjs`, `server/operator.mjs` | API checks covered unauthenticated and wrong-role access, origin and CSRF checks, rate limiting, logout, expiry, invalid uploads and private-route isolation. |
| Recovery and delivery | Added operator CLI, consistent backup and restore, configurable deployment, compression and cache validators, and a sitemap of public product URLs. Optimized fonts and photos are served locally. | `server/operator.mjs`, `server/backup.mjs`, `server/index.mjs`, `server/verify.mjs`, `public/assets`, `.env.example` | CLI add, list and reset smoke tests, backup overwrite rejection, isolated restore and integrity check, successful source verification, and HTTP header and sitemap assertions. |

Security controls were reviewed against OWASP guidance for server-side authorization, password storage, session management and CSRF prevention. [Authorization](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) · [Password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) · [Sessions](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) · [CSRF](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)

## New capabilities and product decisions

- Customers get an order or inquiry reference before opening WhatsApp. Staff can look up submissions and confirm availability, delivery and pricing. Payment and fulfilment continue through the bakery's existing process.
- Owners and staff have separate permissions. The catalog is shared across browsers, edits detect stale versions, and archiving is reversible.
- The dashboard counts actual submitted requests, works over a selected date range, and exports aggregated counts. There is no payments or revenue data source.
- A single SQLite service suits the supplied catalog and small bakery workflow. Existing brands, routes, all 18 seeded product IDs, baseline prices and the default LKR 350 delivery estimate were carried forward.
- The homepage uses an editable selection of featured products. The inherited “Most Sold” section used hard-coded IDs with no sales history. Several inherited images were unavailable or visibly mismatched, so those listings use a category visual until a bakery photo can be uploaded.

## Testing

The baseline browser probe confirmed moving a cake from its detail page into the bag and saving it in the wishlist. The restricted-network shop probe showed an empty category at DOMContentLoaded and was inconclusive for full load. The underlying catalog mismatch was confirmed by comparing the original seed lists.

| Check | Result |
| --- | --- |
| Production source verification | Passed. JavaScript syntax, local routes and media, and SQLite initialization. |
| Node API suite | 6 passed. Includes consent, authoritative prices, repeat requests, accounts and roles, state transitions, import rollback, compression and restored data. |
| Browser suite | 10 passed each in Chrome, Firefox and Playwright WebKit. The suite covers storefront, checkout, custom inquiry, admin and four viewport widths from 320 to 1365 pixels. |
| Accessibility | Keyboard open and Escape close, reduced motion and axe WCAG A/AA rules for desktop and mobile home, populated bag, custom inquiry and admin views passed in tested browsers. Automated scans do not cover the full range of assistive technology. |
| Package audit | 0 advisories reported by npm audit with dev dependencies included or excluded. |
| Public links and WhatsApp | Directions, WhatsApp, Instagram and Facebook resolved with HTTP 200 from this environment. Test drafts decoded to the expected recipient, reference, special characters and amount. No WhatsApp message was sent. |

Early runs exposed an axe setup problem, an accessible-name mismatch on the bag icon, and inconsistent browser-supplied MIME types for WebP uploads. The browser harness, accessible name and upload handling were corrected. Running three browser engines simultaneously exhausted resources in the test environment. Final suites were run one engine at a time.

## Performance measurements

| Item | Original | Updated |
| --- | ---: | ---: |
| Homepage HTML, decoded | 28,091 B | 8,512 B |
| File used for the site logo | 2,045,073 B | 11,684 B |
| Homepage HTML over Brotli | Not served by the baseline harness | 2,381 B |

Five cold local Chrome loads at each tested size recorded median DOMContentLoaded of 173 ms at 390 pixels and 211 ms at 1365 pixels. The local probe transferred about 412 kB including the observed images, fonts, scripts, styles and API response, with zero third-party page requests. The original probe restricted third-party requests, so its timings do not provide a like-for-like comparison. There are no production Core Web Vitals measurements.

## Release status

The application and deployment procedure are ready for staging. Production deployment, a real WhatsApp send-and-reply, the live domain, TLS, monitoring and backup scheduling remain unverified. Provision the first operator, confirm menu photos and contact details, and import any authoritative browser-local catalog on staging before switching traffic. Trial requests and accounts were created in isolated test databases.
 
## WhatsApp ordering release · 12 December 2026

### Audit and priorities

The existing Node.js and SQLite application serves plain HTML and browser modules with separate storefront and admin hosts. Its local photography, fonts, light palette, catalog, guest flow, owner permissions and request history remain in use.

1. The previous checkout removed submitted items and shortened lengthy drafts to a reference. Preserve the bag, show the full estimate and provide a copyable fallback.
2. The old bag merged cakes by product and weight. Include personalisation in the line identity, allow editing and surface the details in admin.
3. Improve discovery, quotation details, mobile review, sharing metadata and regression coverage.

### Verified

- The configured number is 94704287604. Customers review a saved request and explicitly open a wa.me link. They press Send in WhatsApp. For encoded URLs over 1,900 characters, copy the full summary and paste it in the bakery chat. The clipboard matched the quotation after normalizing Windows line endings.
- The browser and server use the same unit price calculation in integer cents. Multiply cake price per kg by grams, divide by 1,000 and round once per unit. Multiply by quantity and add the configured delivery estimate for delivery. The server checks the estimate against current published prices before saving. Two differently personalised chocolate cakes at 1 and 1.5 kg totalled LKR 4,250 for pickup. Two 1.25 kg cakes plus LKR 350 delivery totalled LKR 4,600. Quotes omit totals. Personalisation requires owner pricing.
- The production build, seven API tests and 27 browser tests passed. The browser suite exercised widths of 320, 375, 390, 768, 1024, 1365, 1440 and 1920 pixels. Checks covered responsive navigation, keyboard focus, reduced motion, cart editing, Sinhala and multiline drafts, intercepted WhatsApp opening, long-message recovery, stale prices, admin roles and product removal. Selected views passed automated axe WCAG 2.0/2.1 A and AA checks. A full WCAG 2.2 AA audit remains open.
- Local Chrome homepage measurements from one unthrottled run with reduced motion and the external map blocked showed LCP 952 ms and CLS 0.0086 at 390 px, and LCP 532 ms and CLS 0.0006 at 1440 px. Production field metrics, INP and Lighthouse scores remain unmeasured. Existing responsive WebP hero assets, local fonts, compression and cache validation are in use.
- Server validation covers dates, sizes, quantities, time, address and bounded free text. Customer text uses DOM text nodes. Product metadata escapes HTML and JSON. Admin authorization and CSRF checks remain server-side. The dependency audit reported zero known vulnerabilities. Guest form drafts are restored in the tab for up to one hour after an edit. Optional saved profiles and bag contents persist on the device.
- Public HTTPS checks verified the storefront, configured number, product metadata, checkout page, separate admin sign-in and rejection of anonymous admin session access.

### Changes by file

- index.html, cart.html, custom-cake.html, privacy.html and public/site.css cover ordering guidance, forms, light styling, item descriptions, receipt layout and storage disclosure.
- public/store.js, public/pricing.js and public/admin.js cover personalisation, editable bag lines, pricing, recovery, copy actions and staff review.
- server/api.mjs, server/validation.mjs and server/index.mjs cover structured WhatsApp summaries, input checks, Open Graph and bakery and product structured data.
- tests/browser.test.mjs adds width coverage and a multi-cake handoff regression test.

### Before launch

- **Requires configuration** — Follow [deployment instructions](deployment.md). Use a supported Node.js runtime, run npm ci, npm run build, npm test and npm run test:browser. Configure production HTTPS origins, a single persistent SQLite volume, the existing bakery number and delivery estimate. Back up the active preview database before migrating. Set up owner access, verify a restore, start with npm start and check /api/health on both hosts. The temporary tunnels depend on this computer. Permanent hosting is pending.
- **Requires business confirmation** — Verify menu photos, prices, the delivery estimate and coverage, lead times, opening hours, cancellation terms, allergens, seasonal availability and any extras. The current catalog supports free weight selection and tag filters. No verified occasion or size inventory, paid extras schedule, discount rules or reviews were supplied.
- **Implemented, external verification pending** — Test the WhatsApp handoff on actual phones, Desktop and Web with the bakery's permission. No live message was sent. Staff should use the reference in the sent message to identify the current request. Reviewing a changed bill saves a separate request, so a saved record alone does not establish acceptance or WhatsApp delivery.
- **Not applicable** — Online payment, card collection, automatic message delivery and mandatory registration.
