# Cost and inactivity review — 18 November 2026

Target: Cloudflare Workers Free + D1 Free + Workers Static Assets; Firebase Authentication Spark. No mandatory monthly hosting subscription, R2, SMTP subscription, custom domain or paid Firebase products. Cloudflare/Firebase accounts and separate development/production projects/databases must be configured externally. Free plans do not require enabling paid billing. Never attach a Firebase billing account simply for this app: it upgrades Spark to Blaze.

| Service | Current free allowance / behavior |
|---|---|
| Workers | 100,000 requests/day; 10 ms CPU/invocation; 128 MB memory. Requests beyond free allowance fail; CPU overruns fail. No automatic paid upgrade. |
| D1 | 5 million rows read/day; 100,000 rows written/day; 5 GB/account; 500 MB/database; 10 databases. Daily read/write exhaustion rejects queries until midnight UTC. Data remains stored. Index writes count. |
| Static Assets | Static requests and asset storage are free. Only `/api/*` invokes the Worker; API quota failures must not become SPA HTML responses. |
| Firebase Spark Auth | Email/password with no paid billing account. 1,000 verification emails/day; 150 reset emails/day; 100 account creations/hour/IP. Identity Platform Spark additionally documents 3,000 Tier-1 DAU. Phone/SMS is not used. Quotas/abuse controls can reject operations; no automatic billing from exhausting Spark. |
| D1 recovery | Time Travel: seven days on Free, thirty days on Paid. Database SQL exports provide user-controlled longer retention. Deleted-database undelete is limited to seven days. |

Sources checked: [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [Static Assets](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), [Firebase quotas](https://firebase.google.com/docs/auth/limits), [Firebase pricing plans](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans), [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/), [D1 undelete](https://developers.cloudflare.com/changelog/post/2026-10-23-undelete-seven-day-window/).

## Usage estimate

For a synthetic ledger of roughly 2,000 expenses, expanded relational storage and recovery copies remain small relative to 500 MB per database. Two people opening a group for 20 minutes each day generate roughly 80 revision polls plus login, full refresh and writes. Indexed revision polls read a handful of rows. Ten full refreshes of a ledger this size with shares read roughly tens of thousands of rows. A few dozen ordinary changes are far below the write allowance. Actual usage depends on refresh and restore activity. A bulk import or restore writes thousands of rows and indexes and must fit the remaining daily allowance.

## Inactivity and persistence

The reviewed Workers, D1 and Static Assets docs do not document a Supabase-style routine inactivity pause requiring manual restoration. Worker processes are ephemeral; D1 bindings point to persistent databases independent of runtime/deployment. No keepalive jobs are needed. The reviewed Firebase Auth docs do not specify a routine inactive-project pause for email/password accounts. This is a documentation finding, not an SLA or a claim that account-policy deletion is impossible.

Google project ownership/account deletion can orphan a project; projects without an owner may be marked for deletion, and policy suspension has separate rules. Maintain administrator access and another trusted project owner where appropriate. See [project suspension/ownership](https://docs.cloud.google.com/resource-manager/docs/project-suspension-guidelines) and [Google data deletion](https://docs.cloud.google.com/docs/security/deletion). Cloudflare or Firebase abuse/terms enforcement, an administrator deleting a service, and future pricing changes are outside ordinary inactivity.

## Spending controls

Remain on Workers Free and Firebase Spark for enforceable free-plan refusal rather than pay-as-you-go overage. If deliberately upgraded, Workers Paid has a base subscription and usage charges; D1 has separate metered usage/storage. Firebase Blaze enables billable products. Domains, store accounts and native cloud-build quotas are separate from runtime hosting.

As of 13 November 2026 Cloudflare supports **blocking spending limits** for Workers and Durable Objects, plus notification-only alerts. Workers limits cover request/CPU usage across the account, not D1/R2/other products or subscription fees. Reporting/enforcement delays can allow overshoot; limits are not a guaranteed maximum invoice. Email/account budget alerts do not stop usage. This implementation does not silently enable paid billing or promise a universal hard-dollar cap. See [Cloudflare spending controls](https://developers.cloudflare.com/billing/manage/spend-management/).
