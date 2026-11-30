# Profile Check — Setup

## 0. How it works now: leads, not payments
Online payment is **off**. `api/_config/settings.js` has `PAYMENTS_ENABLED: false`, so:
1. The client runs the free instant scan and sees the honest counts. You get a **scan email** through Formspree ("New Profile Check scan: PC-…") with the case ID, client email, person searched, usernames, photo yes/no, the counts for each check and a link to the case. The photo itself is never sent.
2. They click **Get the full results — speak to an investigator** and leave their name, email, optional phone number, preferred contact method (Email or Text message; the phone number is required for Text message) and a message.
3. The case is saved with status `lead`, and a second email (the **lead email**) is sent to you through Formspree (form `xkolgbbg`, the same as the homepage contact form), so they arrive in your inbox with a link straight to the case in `/admin.html`.
4. You contact them, then mark the case **contacted** and later **closed** in the admin page.

No price, checkout or payment text is shown anywhere while the switch is off. The Stripe/Paystack code is still in the repo: set `PAYMENTS_ENABLED: true` (and the payment keys below) to bring the paid flow back. Also restore the payment section in `terms.html` (it's kept there as a comment) and the VERA Profile Check paragraph in `index.html`.

## 1. Supabase
1. Create a project at supabase.com.
2. In **SQL Editor**, paste and run `supabase/profile-check.sql`. It creates the tables, locks them down with RLS, and creates the private `profile-check-photos` bucket. **If you ran it before the lead flow existed, run it again**: it is safe to re-run and adds the lead columns and the `lead` / `contacted` / `closed` statuses.
3. From **Project Settings → API**, copy the Project URL and the `service_role` key. These are server-only; never put them in front-end code.

## 2. Environment variables (Vercel → Project → Settings → Environment Variables)

| Variable | Required | Notes |
|---|---|---|
| `OPENAI_API_KEY` | yes (existing) | VERA chat |
| `SUPABASE_URL` | yes | `https://xxxx.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | service role key |
| `STRIPE_SECRET_KEY` | only with payments on | `sk_test_…` first, then `sk_live_…`. If empty, the card (USD) option is hidden and checkout is Paystack only |
| `STRIPE_WEBHOOK_SECRET` | with Stripe | `whsec_…` from the webhook endpoint (step 3) |
| `PAYSTACK_SECRET_KEY` | only with payments on | `sk_test_…` / `sk_live_…`. Also verifies Paystack webhooks |
| `FORMSPREE_SCAN_FORM_ID` | optional | Formspree form for the scan emails (one per completed scan). If empty, scans go to the default form `xkolgbbg`. Use a separate form if you want to filter scans from leads |
| `FORMSPREE_FORM_ID` | optional | overrides the lead notification form (default `xkolgbbg`, set in `settings.js`) |
| `TINEYE_API_KEY` | optional | reverse image search; skipped cleanly if empty |
| `BRAVE_SEARCH_API_KEY` | optional | web search; skipped cleanly if empty |
| `RESEND_API_KEY` | optional | client emails (request confirmation, report links). If empty, all client emails are skipped and nothing breaks; lead notifications to you go through Formspree and don't need it |
| `EMAIL_FROM` | with Resend | e.g. `CheatTrace <reports@cheattrace.com>`. Domain must be verified in Resend |
| `EMAIL_REPLY_TO` | optional | defaults to `admin@cheattrace.com` |
| `ADMIN_NOTIFY_EMAIL` | optional | payments on only: get an email for every paid case (needs Resend) |
| `ADMIN_PASSWORD` | yes | long random string, for `/admin.html` |
| `CRON_SECRET` | yes | long random string; Vercel Cron sends it to the daily cleanup |
| `SITE_URL` | yes | `https://cheattrace.com` (used in report links) |

Redeploy after adding variables.

## 3. Payment webhooks (only when `PAYMENTS_ENABLED` is true)
Both providers post to the **same** URL: **`https://cheattrace.com/api/webhook`**

- **Stripe** → Developers → Webhooks → Add endpoint → URL above → events `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Copy the signing secret into `STRIPE_WEBHOOK_SECRET`. Do this once in test mode and again in live mode (each has its own secret).
- **Paystack** → Settings → API Keys & Webhooks → Webhook URL = URL above (set it for both Test and Live). Paystack signs with your secret key, so there's no separate secret.

## 4. Price (only when `PAYMENTS_ENABLED` is true)
Set in **one place**: `api/_config/settings.js` → `priceUsdCents` (default 1499 = $14.99) and `priceNgnKobo` (default 2250000 = ₦22,500). The page, checkout and webhook amount check all read from there. Update the NGN figure as the exchange rate moves.

## 5. Platform list
`api/_config/platforms.js`: add, remove or fix sites there. Every scan also probes each site with a random impossible username. If that probe also looks "found", the site is marked unverifiable for that scan and its hits are **not** counted, so a site that changes its pages can't inflate the numbers. Sites that show the same page to every logged-out visitor (Instagram, TikTok, Threads, Facebook, OnlyFans) are marked `manual` and appear on the admin page as a checklist.

## 6. Daily cleanup
`vercel.json` schedules `/api/cron-cleanup` daily at 03:00 UTC. It deletes photos 30 days after a case is closed or its report is published, deletes scans where nobody asked to be contacted (and their photos) after 30 days, and prunes rate-limit rows. Leads are never deleted automatically.

## 7. Run locally
Requires Node 20+. No `npm install` needed: there are no dependencies.

```bash
npm test             # end-to-end test of the whole flow with in-memory fakes (no keys)
npm test -- --live   # same, but probes the real platforms
npm run dev:mock     # click through the site at http://localhost:3000 with fake services
                     #   scan + lead notifications (fake Formspree) and emails at /__mock/emails
                     #   add `-- --payments` to try the paid flow (plus `--no-stripe` for Paystack only)
                     #   admin password: correct horse battery staple
npm run dev          # real services: cp .env.example .env.local, fill in TEST keys
```

To test real webhooks locally with `npm run dev`:
- Stripe: `stripe listen --forward-to localhost:3000/api/webhook` (use the `whsec_` it prints)
- Paystack: expose port 3000 with a tunnel (e.g. `ngrok http 3000`) and set the test webhook URL to `<tunnel>/api/webhook`

## 8. Using it
1. Client runs a scan at `/profile-check.html` → case saved as `scanned_unpaid` → you get the scan email. The case page shows "Scan notified: yes / NO".
2. Client asks to speak to an investigator → case becomes `lead`, you get the Formspree email (with an "admin_link" straight to the case), and the client sees "Thank you. An investigator will contact you within 24 hours." The Google Ads lead conversion fires at this point.
3. Open `/admin.html` → **Leads · to contact**. Each case shows the contact details and the full scan (every platform, image match and web result) so you know what was found before you call.
4. After you reach them, click **Mark contacted**; when you're done, **Mark closed** (this also starts the 30-day photo deletion clock).
5. Optional: mark each match Confirmed / Not confirmed / Exclude, write a report and **Publish report**. The client is emailed a private `/report.html?case=…&token=…` link if Resend is set up; otherwise the admin page shows the link for you to send yourself. Re-publishing issues a new link and stops the old one working.

If a Formspree email ever fails, nothing is lost: the scan or lead is still saved, and the case page says "Scan notified: NO" or "Notified by email: NO". Formspree's free plan has a monthly submission limit, and every scan now uses one, so check your plan if scans are frequent.

**Run the latest `supabase/profile-check.sql`** after updating: it adds the `scan_notified` column. Until you do, scans and emails still work, but the case page shows "Scan notified: unknown".

## 9. How to create a client portal
Client portals are static pages for full investigations. Any fee is agreed with the client directly before work starts. Portals never take payment and never show counts or findings that aren't real.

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

## 10. Health check (when something isn't saving or emailing)
In `/admin.html`, sign in and click **Run health check** at the top. Optionally type a case ID (e.g. `PC-DFASPXNS`) to see whether that case is in the database. Untick "Formspree test" if you don't want a test email. Every check is shown as ✓ (working) or ✗ (problem, with the real error text):

- **Deployment**: `production` or `preview`. Vercel can have different environment variables for each.
- **Environment variables**: set / not set only. Values are never shown.
- **Supabase**: the project host (compare with Supabase → Project Settings → API → Project URL), key type (`service_role` or `secret` is correct; `anon`/`publishable` is the wrong key), read access, missing columns (fix: run `supabase/profile-check.sql`), a write test (inserts, updates and deletes a throwaway `HC-…` row), the photo bucket, the number of cases in this database, and the case ID lookup.
- **Formspree**: the form ID used for scan emails, the HTTP status and Formspree's own error message. A ✓ means Formspree accepted it; then check the inbox (and spam) for "CheatTrace health check".

The same check is available as `POST /api/health` with the `x-admin-password` header (body: `{"case_id":"PC-…","formspree":true}`). It uses the same password lockout as the admin page.

Failed scan saves now show the visitor "We could not save this scan, please try again or email admin@cheattrace.com" (never a case ID), and the real Supabase error is in Vercel → Project → Logs, searchable for `[scan] NOT SAVED`. Formspree failures log `Formspree … failed: HTTP <status>` with Formspree's response.
