# Profile Check — Setup

## 0. How it works
Profile Check is a **request form**, not an automatic scan. No photos, no usernames, no instant results.
1. On `/profile-check.html` the visitor gives the first name, age and city/state/country of the person they want checked, then their own name, email, optional phone number, preferred contact method (Email or Text message; the phone number is required for Text message) and an optional message.
2. If `BRAVE_SEARCH_API_KEY` is set, the server runs one public web search (first name + city + age) **before saving**. The results are for you only (admin page + email); the visitor never sees them.
3. The request is saved in Supabase with status `lead`, and **one** email is sent to you through Formspree (form `xyewqbnp` by default, the same form as the homepage contact form) with everything: reference, client name/email/phone, preferred contact, message, the person to check, the web result count and a link straight to the case in `/admin.html`.
4. The visitor sees "Thank you. An investigator will contact you within 24 hours." and the GA4 event `profile_check_request` is sent (see section 9).
5. You contact them, then mark the case **contacted** and later **closed** in the admin page.

Online payment is **off** (`PAYMENTS_ENABLED: false` in `api/_config/settings.js`), so no price, checkout or payment text is shown anywhere. The Stripe/Paystack code is still in the repo, but the request form has no payment step any more: switching payments back on would also need a payment step added to the page, the payment section restored in `terms.html` (kept there as a comment) and the VERA Profile Check paragraph in `index.html` updated.

## 1. Supabase
1. Create a project at supabase.com.
2. In **SQL Editor**, paste and run `supabase/profile-check.sql`. It creates the tables and locks them down with RLS. It is safe to re-run, and adds the lead columns and the `lead` / `contacted` / `closed` statuses to an older install. No storage bucket is needed any more; if an old `profile-check-photos` bucket exists, the daily cleanup empties it and you can delete it in Supabase → Storage.
3. From **Project Settings → API**, copy the Project URL and the `service_role` key. These are server-only; never put them in front-end code.

## 2. Environment variables (Vercel → Project → Settings → Environment Variables)

| Variable | Required | Notes |
|---|---|---|
| `OPENAI_API_KEY` | yes (existing) | VERA chat |
| `SUPABASE_URL` | yes | `https://xxxx.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | service role key |
| `ADMIN_PASSWORD` | yes | long random string, for `/admin.html` |
| `CRON_SECRET` | yes | long random string; Vercel Cron sends it to the daily cleanup |
| `SITE_URL` | yes | `https://cheattrace.com` (used in admin links and report links) |
| `BRAVE_SEARCH_API_KEY` | optional | one public web search per request; the count goes in your email and the results on the admin page. Skipped cleanly if empty |
| `FORMSPREE_FORM_ID` | optional | Formspree form for request emails sent by the server. Defaults to `xyewqbnp` (set in `api/_config/settings.js`). The browser (contact form and VERA) reads its copy from `/site-config.js`: keep the two the same |
| `RESEND_API_KEY` | optional | client emails (request confirmation, report links). If empty, all client emails are skipped and nothing breaks; your request emails go through Formspree and don't need it |
| `EMAIL_FROM` | with Resend | e.g. `CheatTrace <reports@cheattrace.com>`. Domain must be verified in Resend |
| `EMAIL_REPLY_TO` | optional | defaults to `admin@cheattrace.com` |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PAYSTACK_SECRET_KEY`, `ADMIN_NOTIFY_EMAIL` | only with payments on | not used while `PAYMENTS_ENABLED` is false |

You can delete `TINEYE_API_KEY` and any old scan-form variable from Vercel: nothing reads them any more. Redeploy after changing variables.

## 3. Payment webhooks and price (only when `PAYMENTS_ENABLED` is true)
Both providers post to **`https://cheattrace.com/api/webhook`**.
- **Stripe** → Developers → Webhooks → Add endpoint → events `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Copy the signing secret into `STRIPE_WEBHOOK_SECRET`.
- **Paystack** → Settings → API Keys & Webhooks → Webhook URL. Paystack signs with your secret key.
- Price: `api/_config/settings.js` → `priceUsdCents` and `priceNgnKobo`.

## 4. Daily cleanup
`vercel.json` schedules `/api/cron-cleanup` daily at 03:00 UTC. It deletes any photos left over from the old instant scan, deletes old scans where nobody asked to be contacted (after 30 days), and prunes rate-limit rows. Requests (leads) are never deleted automatically.

## 5. Run locally
Requires Node 20+. No `npm install` needed: there are no dependencies.

```bash
npm test             # end-to-end test of the whole flow with in-memory fakes (no keys, no network)
npm run dev:mock     # click through the site at http://localhost:3000 with fake services
                     #   request emails (fake Formspree) and client emails at /__mock/emails
                     #   admin password: correct horse battery staple
npm run dev          # real services: cp .env.example .env.local, fill in TEST keys
```

## 6. Using it
1. A request arrives → you get the Formspree email "New Profile Check request PC-… (Email / Text message)" with a link to the case.
2. Open `/admin.html` → **Leads · to contact**. Each case shows the contact details (with a tap-to-text link), the person to check and any web results, so you know what was found before you get in touch.
3. After you reach them, click **Mark contacted**; when you're done, **Mark closed**.
4. Optional: mark web results Confirmed / Not confirmed / Exclude, write a report and **Publish report**. The client is emailed a private `/report.html?case=…&token=…` link if Resend is set up; otherwise the admin page shows the link for you to send yourself.

If the Formspree email ever fails, nothing is lost: the request is still saved and the case page says "Notified by email: NO". Each request uses one Formspree submission, so check your Formspree plan's monthly limit.

## 7. How to create a client portal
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

## 8. Health check (when something isn't saving or emailing)
In `/admin.html`, sign in and click **Run health check** at the top. Optionally type a reference (e.g. `PC-DFASPXNS`) to see whether that case is in the database. Untick "Formspree test" if you don't want a test email. Every check is shown as ✓ (working), ✗ (problem, with the real error text) or · (information):

- **Deployment**: `production` or `preview`. Vercel can have different environment variables for each.
- **Environment variables**: set / not set only, for the required ones and the optional ones (Brave, Resend, Formspree override). Values are never shown.
- **Supabase**: the project host (compare with Supabase → Project Settings → API → Project URL), key type (`service_role` or `secret` is correct; `anon`/`publishable` is the wrong key), read access, missing columns (fix: run `supabase/profile-check.sql`), a write test (inserts and deletes a throwaway `HC-…` lead row), the number of cases in this database, and the reference lookup.
- **Formspree**: the form ID used for request emails, the HTTP status and Formspree's own error message. A ✓ means Formspree accepted it; then check the inbox (and spam) for "CheatTrace health check".

The same check is available as `POST /api/health` with the `x-admin-password` header (body: `{"case_id":"PC-…","formspree":true}`). It uses the same password lockout as the admin page.

If a request can't be saved, the visitor sees "We could not save your request, please try again or email admin@cheattrace.com" (never a reference number), and the real Supabase error is in Vercel → Project → Logs, searchable for `[request] NOT SAVED`. Formspree failures log `Formspree … failed: HTTP <status>` with Formspree's response.

## 9. Analytics (GA4) and Google Ads
All public pages (homepage, Profile Check, terms, thanks and every blog post) load `/analytics.js`. The GA4 Measurement ID is set in **one place**, at the top of that file: replace `G-XXXXXXXXXX` with your real ID (GA4 → Admin → Data streams → Web) and redeploy. While the placeholder is there, nothing is loaded or sent.

Lead events, each sent only after a successful submit and never with names, emails or messages:

| Event | When |
|---|---|
| `profile_check_request` | a Profile Check request is saved (param `contact_method`) |
| `contact_form_lead` | the homepage contact form is accepted by Formspree (param `service`) |
| `vera_lead` | a VERA chat lead reaches Formspree |

| `text_click` | any "Text us" button or link is tapped, the desktop Text us panel is opened, or the number is copied (params `page_path`, `location`, `action` = `sms` / `open` / `copy`) |

In GA4 → Admin → Events, mark `profile_check_request`, `contact_form_lead` and `vera_lead` as **Key events**, and `text_click` too if you want texting counted as a conversion. Note that `text_click` counts intent (the messages app opened), not a delivered text.

The private pages (`/admin.html`, `/report.html`, `/client-portals/`) do not load analytics on purpose: report links carry a private token in the URL.

There is no Google Ads tag on the site. When the new Google Ads account is ready, add it at the spot marked `GOOGLE ADS TAG GOES HERE` in `/analytics.js` (one `config` line plus the conversion events), or link GA4 to Google Ads and import the three key events as conversions.

## 10. Texting (primary contact)
The business number **+1 (734) 360-7299** (texts only, no calls) and the default message are set in **one place**: the top of `/textus.js`. Every public page loads that script:
- Any link with `data-textus="<location>"` becomes a Text us control. On phones it opens the messages app with "Hi CheatTrace, I'd like a confidential consultation." already typed (`sms:+17343607299?&body=...`, works on iPhone and Android). On desktop it opens a panel with the number, a copy button and a QR code that opens the same text when scanned. The QR code is generated in the browser by `/vendor/qrcode.js` (MIT), so no outside service sees the number or message.
- `<div data-textus-card="...">` renders the full Text us card (contact section on the homepage).
- A floating "Text us" button appears on phones on every public page (bottom left, so it doesn't cover the VERA chat button). Admin, report and client portal pages don't load the script.
- After a Profile Check request, the "Text us now" button pre-fills the reference number.
- VERA offers texting as the fastest option and shows a tap-to-text button in the chat (marker `VERA_TEXT_US`).

If the number ever changes, update `/textus.js`, then search the site for `7343607299` and `734) 360-7299` to update the plain links and the structured data in `index.html`.

## 11. Changing the Formspree form
All Formspree emails (Profile Check requests, the homepage contact form, VERA chat leads and the admin health check) go to **one** form, currently `xyewqbnp` (`https://formspree.io/f/xyewqbnp`). To switch forms:
1. Browser side: change `FORMSPREE_FORM_ID` in `/site-config.js`.
2. Server side: set the `FORMSPREE_FORM_ID` env var in Vercel (or change the default in `api/_config/settings.js`).
3. Redeploy, then run **Run health check** in `/admin.html`: the Formspree line shows which form the server is using and whether Formspree accepted a test.
