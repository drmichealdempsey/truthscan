# Profile Check — Setup

## 1. Supabase
1. Create a project at supabase.com.
2. In **SQL Editor**, paste and run `supabase/profile-check.sql`. It creates the tables, locks them down with RLS, and creates the private `profile-check-photos` bucket.
3. From **Project Settings → API**, copy the Project URL and the `service_role` key. These are server-only; never put them in front-end code.

## 2. Environment variables (Vercel → Project → Settings → Environment Variables)

| Variable | Required | Notes |
|---|---|---|
| `OPENAI_API_KEY` | yes (existing) | VERA chat |
| `SUPABASE_URL` | yes | `https://xxxx.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | service role key |
| `STRIPE_SECRET_KEY` | optional | `sk_test_…` first, then `sk_live_…`. If empty, the card (USD) option is hidden and checkout is Paystack only |
| `STRIPE_WEBHOOK_SECRET` | with Stripe | `whsec_…` from the webhook endpoint (step 3) |
| `PAYSTACK_SECRET_KEY` | yes | `sk_test_…` / `sk_live_…`. Also verifies Paystack webhooks |
| `TINEYE_API_KEY` | optional | reverse image search; skipped cleanly if empty |
| `BRAVE_SEARCH_API_KEY` | optional | web search; skipped cleanly if empty |
| `RESEND_API_KEY` | yes | transactional email |
| `EMAIL_FROM` | yes | e.g. `CheatTrace <reports@cheattrace.com>`. Domain must be verified in Resend |
| `EMAIL_REPLY_TO` | optional | defaults to `admin@cheattrace.com` |
| `ADMIN_NOTIFY_EMAIL` | optional | get an email for every paid case |
| `ADMIN_PASSWORD` | yes | long random string, for `/admin.html` |
| `CRON_SECRET` | yes | long random string; Vercel Cron sends it to the daily cleanup |
| `SITE_URL` | yes | `https://cheattrace.com` (used in report links) |

Redeploy after adding variables.

## 3. Payment webhooks
Both providers post to the **same** URL: **`https://cheattrace.com/api/webhook`**

- **Stripe** → Developers → Webhooks → Add endpoint → URL above → events `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Copy the signing secret into `STRIPE_WEBHOOK_SECRET`. Do this once in test mode and again in live mode (each has its own secret).
- **Paystack** → Settings → API Keys & Webhooks → Webhook URL = URL above (set it for both Test and Live). Paystack signs with your secret key, so there's no separate secret.

## 4. Price
Set in **one place**: `api/_config/settings.js` → `priceUsdCents` (default 1499 = $14.99) and `priceNgnKobo` (default 2250000 = ₦22,500). The page, checkout and webhook amount check all read from there. Update the NGN figure as the exchange rate moves.

## 5. Platform list
`api/_config/platforms.js`: add, remove or fix sites there. Every scan also probes each site with a random impossible username. If that probe also looks "found", the site is marked unverifiable for that scan and its hits are **not** counted, so a site that changes its pages can't inflate the numbers. Sites that show the same page to every logged-out visitor (Instagram, TikTok, Threads, Facebook, OnlyFans) are marked `manual` and appear on the admin page as a checklist.

## 6. Daily cleanup
`vercel.json` schedules `/api/cron-cleanup` daily at 03:00 UTC. It deletes photos 30 days after a case is completed, deletes unpaid scans (and their photos) after 30 days, and prunes rate-limit rows.

## 7. Run locally
Requires Node 20+. No `npm install` needed: there are no dependencies.

```bash
npm test             # end-to-end test of the whole flow with in-memory fakes (no keys)
npm test -- --live   # same, but probes the real platforms
npm run dev:mock     # click through the site at http://localhost:3000 with fake services
                     #   add `-- --no-stripe` to see the Paystack-only page
                     #   fake checkout at /__mock/pay, sent emails at /__mock/emails
                     #   admin password: correct horse battery staple
npm run dev          # real services: cp .env.example .env.local, fill in TEST keys
```

To test real webhooks locally with `npm run dev`:
- Stripe: `stripe listen --forward-to localhost:3000/api/webhook` (use the `whsec_` it prints)
- Paystack: expose port 3000 with a tunnel (e.g. `ngrok http 3000`) and set the test webhook URL to `<tunnel>/api/webhook`

## 8. Using it
1. Client runs a scan at `/profile-check.html` → case saved as `scanned_unpaid`.
2. Client pays → webhook marks it `paid` → client gets a confirmation email.
3. You open `/admin.html` → **Paid · to do** → open the case, mark each match Confirmed / Not confirmed / Exclude, check the manual platforms, write the report → **Publish report**.
4. Client is emailed a private `/report.html?case=…&token=…` link (marked `complete`). Re-publishing issues a new link and stops the old one working.

## 9. How to create a client portal
Client portals are static pages for full investigations. The client pays up front through the normal Stripe/Paystack flow before work starts. Portals never take payment and never show counts or findings that aren't real.

1. **Pick a random file name**, so the link can't be guessed:
   ```bash
   node -e "console.log(require('crypto').randomBytes(12).toString('base64url'))"
   ```
   This prints something like `q3Zt8mWv1LxkP0aR`. Use at least 12 random characters and never a client's name or case number.
2. **Copy the template:**
   ```bash
   cp client-portals/template.html client-portals/q3Zt8mWv1LxkP0aR.html
   ```
3. **Fill the `CONFIG` block** at the top of the new file with real case data only. Every field starts empty:
   - `caseNumber`, `clientName`, `investigator`, `status`, `openedDate`, `completedDate`
   - `summary`: plain text, line breaks are kept
   - `findings`: one entry per real finding (`category`, `title`, `detail`, `source`, `date`, `link`, `confidence` = `confirmed` / `possible` / `not_confirmed`)
   - `timeline`: only steps that actually happened
   - `files`: delivered files, each with a private link (e.g. a Supabase signed URL), never a public bucket
   - `nextSteps`: plain-text guidance

   Empty sections are hidden. While there's no summary, no findings and no files, the client sees: "Your investigator is still working on this case. You will be notified when results are ready."
4. **Deploy** (commit and merge), then send the client `https://cheattrace.com/client-portals/<file-name>.html`.

Notes:
- The link is the only protection, so treat it like a password. `/client-portals/` is blocked in `robots.txt` and each page is marked `noindex`.
- To retire a portal, delete its file and redeploy.
- Don't put anything in a portal you wouldn't be comfortable defending as accurate.
