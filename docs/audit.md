# Initial project audit

Soft Cake is a bakery catalog for customers in and around Piliyandala, Sri Lanka. Customers browse cakes, savouries and sweets, choose quantities or cake weights, and ask the bakery to confirm an order over WhatsApp. Custom-cake inquiries are a separate journey. The existing brand, local address, WhatsApp number, LKR pricing, 18-product catalog, delivery estimate and product identifiers are useful starting points.

| Severity | Location | Finding and impact | Proposed resolution |
| --- | --- | --- | --- |
| Critical | Original admin authentication | The page embeds a shared password and treats a session-storage flag as authorization. | Server-managed operator accounts, hashed credentials, expiring sessions and per-route permissions. |
| High | Original product and admin rendering | Catalog fields go straight into HTML templates. Imported values can affect the page structure. | Validate and constrain input, render text safely, restrict image types, and apply CSP. |
| High | Original catalog and admin | Product mutations are private to one browser. Three duplicated seeds disagree about inventory and tags. | Seed one authoritative database and support authenticated legacy catalog import and export. |
| High | Original cart and custom inquiry | WhatsApp drafts are unescaped and there are no durable references, price revalidation, or operator status records. | Validate and price requests on the server, persist them with idempotency, and preserve the manual WhatsApp handoff. |
| High | Original customer sign-in | Login and registration simulate authentication. Password recovery and social links are placeholders. | Provide explicit, optional on-device checkout details for guest ordering. |
| Medium | Shop, detail, wishlist, and cart | Direct entry can see inconsistent catalogs. Quantity, weight, stale products and cart storage need a shared model. | Normalize legacy entries, centralize state, validate inputs, and identify unavailable lines. |
| Medium | Shared navigation and home | Some drawer routes point to missing anchors. Several controls lack names or keyboard support. Carousel rotates without a stop control. | Share semantic navigation, correct links, use keyboard-operable controls and remove autoplay. |
| Medium | Media and dependencies | A 2 MB logo and several external fonts, scripts, icons, and uncached images load from page-specific sources. | Optimize and cache local assets, remove third-party runtime scripts and lazy-load secondary images. |
| Medium | Admin operations | No order queue, audit trail, recovery guide, or reliable sales data. | Add dated request counts, real status and history, safe exports, and a documented backup process. |
| Low | Custom cake and promotions | The design image is attached manually in WhatsApp. An “on sale” flag does not define a discount. | Explain the handoff and keep the badge descriptive while leaving pricing explicit. |
| Enhancement | Product discovery | Existing category, cravings and related products are useful. “Most Sold” is a hard-coded selection. | Preserve discovery, improve deep links, and present the old IDs as a curated selection. |

There was no Git metadata, server, migration, automated test suite, package configuration, or production deployment configuration in the supplied folder. No external service or customer database was identified. Browser-local copies can differ per device and can only be recovered from the original origin.
