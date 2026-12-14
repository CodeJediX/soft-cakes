# Bakery admin handbook

Go to `/admin.html` and use the individual operator account provided by the server administrator. Sign out at the end of your shift, especially on a shared device. Account provisioning and recovery are covered in the [deployment guide](deployment.md).

## Overview

The date filter uses the day a request was received in Sri Lanka time. It defaults to the latest 30 days, including today, and accepts up to 366 days. Refresh pulls the current counts for the selected range. The dashboard includes the following.

- Requests received and custom-cake inquiries from stored submissions.
- Requests awaiting confirmation, based on the current New and Contacted statuses of requests received in the selected period.
- Current published catalog size and total requests in the preceding equally long period.
- Request volume by date or date bucket, and status distribution with numerical labels.
- Daily CSV counts by date and request type for dates with recorded requests. The file contains no customer contact information.

A successful health check means the service answered and a SQLite read succeeded. WhatsApp delivery, message read receipts, payments and revenue are outside the dashboard’s data sources.

## Customer requests

1. Search by customer name or use the reference from WhatsApp. Filter by received date, status or request type. Sort oldest or newest first.
2. Open a request to view the contact details, needed date, and items or cake brief. Standard requests contain the price and delivery estimate recorded at submission.
3. Contact the customer to verify details, availability and final price. Use **Contacted** when follow-up has begun and **Confirmed** when the bakery has agreed to fulfil the request.
4. Mark confirmed orders **Completed** once fulfilled. Use **Cancelled** when a request will not proceed. Completion and cancellation are terminal states. Cancellation asks for confirmation.

The website saves a record before the customer sends the WhatsApp draft. A New status means the website received the request.

## Catalog and activity

Owners can add or edit products, change pricing or tags, set a homepage feature, upload photos, and adjust availability. Cakes are priced per kilogram. To take an item off the menu, uncheck **Published** and save. Existing requests retain their item details. To restore an archived product, open it and check **Published**. The **On special** badge uses the price entered by the operator.

To delete an added product, find it in **Catalog**, select **Remove**, and confirm. It disappears from the storefront and the admin catalog. Existing requests keep their original item details. Use **Published** to take an original menu item off the storefront.

Use a bakery-owned JPEG, PNG or WebP when available. The browser resizes selected uploads. A compatible Unsplash photo URL can also be used. Owner exports include archived products and uploaded images. Imports merge on product ID and either fully apply or fail together. Export before importing and review the changed products afterward. Application backups include orders, accounts and activity as well as the catalog.

Owner activity includes account changes, sign-ins, request transitions and catalog writes. A transition records the operator and request reference. The log contains no customer chat history.

| Capability | Owner | Staff |
| --- | --- | --- |
| View dashboard and download daily totals | Yes | Yes |
| Review and update requests | Yes | Yes |
| View published and archived products | Yes | Yes |
| Edit, publish, archive, remove added products, import or export catalog | Yes | |
| Review activity | Yes | |

The server enforces these permissions. Sign-in is rate limited and sessions expire after eight hours. Signing out, resetting the password, and removing the operator account revoke sessions. The application has no built-in MFA. To require MFA, place the admin page and admin API behind an identity-aware proxy.
