# Travel eSIM by Simcardo

An optional **trip tab** for self-hosted TREK. It prefills the itinerary dates, then checks live data plans supplied by Simcardo when the traveler asks. Enter the itinerary's two-letter country codes (for example `FR, DE, CZ`), choose data or a usage profile, and optionally require verified tethering.

## What it does

- Calls the public [Simcardo travel eSIM MCP](https://simcardo.com/en/travel-esim-mcp). No Simcardo key is required.
- Returns up to three current offers for **one eSIM covering all selected countries**. A shorter or unverified offer is not substituted.
- Clears the previous offers when you edit the trip requirements. Check plans again to get a quote for the new selection.
- Opens the exact SKU on Simcardo. No purchase or reservation is made in TREK. This plugin offers products from one provider, not a market-wide comparison.

## Screenshots

![Travel eSIM tab in a sample TREK itinerary](docs/screenshot.png)

## Setup

1. Enable the plugin runtime on self-hosted TREK. Plugin **0.1.2** declares `>=5.1.4 <5.2.0 || 5.3.0 || 5.3.1`: 5.1.4 through the end of 5.1.x, plus 5.3.0 and 5.3.1. It does not declare support for 5.2.x, 5.3.2 or later.
2. When the 0.1.2 artifact is available, download its `plugin.zip` from [Releases](https://github.com/karmazin/simcardo-connectivity/releases). Under **Admin → Plugins**, upload the ZIP and activate it after reviewing the two grants. Sideloading shows an unverified-source notice in TREK; use the official registry once available if you prefer its checks.
3. Open a trip and select **Travel eSIM by Simcardo**. Review dates and currencies, enter country codes, and press **Check Simcardo plans**.

## Permissions and data

| Grant | Why |
| --- | --- |
| `db:read:trips` | Prefills dates and supported currency from the open trip. TREK enforces trip membership. No itinerary write permission is requested. |
| `http:outbound:simcardo.com` | Sends the quote form to one fixed HTTPS endpoint only after an explicit click. |

The quote sends selected countries, dates, locale, currency, data needs and hotspot preference. It does **not** send account or trip IDs, names, reservations, notes or traveler details. There are no background jobs, cookies or pixels in the plugin. Product links retain the exact SKU and include a generic `trek_itinerary` attribution tag, never a user or trip identifier. Normal Simcardo website privacy settings apply after opening a plan.

## Development

From the plugin source directory, install locked development dependencies with `npm ci --ignore-scripts`, then run `npm test` and `npm run validate`. The quote regression tests use fake responses and make no network requests. After review, a maintainer can run `npm run pack` to create `plugin.zip` for a separate TREK host smoke test. The SDK is injected by TREK at runtime; the package vendors no dependencies.

An independent third-party plugin maintained by Simcardo, not a partnership or endorsement by TREK. MIT licensed.
