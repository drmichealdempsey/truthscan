/* ═══════════════════════════════════════════════════
   PROFILE CHECK — SETTINGS
   Edit these values to change pricing and limits.
   Files and folders starting with "_" inside /api are
   NOT deployed as endpoints by Vercel, so this is safe.
═══════════════════════════════════════════════════ */

export const SETTINGS = {
  /* ONLINE PAYMENTS SWITCH
     false (default): Profile Check is a free request form; no prices or checkout
       are shown anywhere.
     true: switches the checkout API (Stripe / Paystack) back on. The payment code is
       kept in the repo, but the request form has no payment step any more, so the
       page would need one adding before this is useful. */
  PAYMENTS_ENABLED: false,

  /* default Formspree form for request emails (same form as the homepage contact form).
     Override with the FORMSPREE_FORM_ID env var in Vercel; use formspreeFormId() below.
     The browser's copy lives in /site-config.js: keep them the same. */
  formspreeFormId: 'xyewqbnp',
  leadResponseTime: 'within 24 hours',

  /* price — the one place pricing is set (smallest currency unit) */
  priceUsdCents:  1499,    /* $14.99  → Stripe, USD */
  priceNgnKobo:   2250000, /* ₦22,500 → Paystack, NGN (update when the exchange rate moves) */

  /* shown to the client on the page and in emails */
  deliveryTime: 'within 48 hours',
  productName:  'CheatTrace Profile Check — full results + manual deep check',

  /* public site URL used in emails and payment redirects */
  /* (overridden by the SITE_URL env var if set) */
  siteUrl: 'https://cheattrace.com',

  /* anti-abuse */
  requestsPerHourPerIp:   5,
  adminFailsPerHourPerIp: 10,

  /* optional web search (only if BRAVE_SEARCH_API_KEY is set) */
  requestTimeoutMs:      8000,
  maxWebResultsStored:   20,

  /* privacy */
  photoRetentionDaysAfterComplete: 30,
  unpaidCaseRetentionDays:         30,

  /* legacy: photos from the old instant scan are only ever deleted (cron), never uploaded */
  photoBucket: 'profile-check-photos'
};

/* origins allowed to call the browser-facing endpoints */
/* (same-origin requests are always allowed, which covers Vercel preview URLs) */
export const ALLOWED_ORIGINS = [
  'https://cheattrace.com',
  'https://www.cheattrace.com',
  'https://truthscan-xi.vercel.app',
  'http://localhost:3000',
  'http://127.0.0.1:5500'
];

/* the Formspree form ID server code should use: env var first, then the default above */
export function formspreeFormId() {
  return (process.env.FORMSPREE_FORM_ID || '').trim() || SETTINGS.formspreeFormId;
}

export function siteUrl() {
  return (process.env.SITE_URL || SETTINGS.siteUrl).replace(/\/+$/, '');
}

/* which payment providers have keys set. Stripe is optional: without
   STRIPE_SECRET_KEY the page only offers Paystack. */
export function paymentOptions() {
  if (!SETTINGS.PAYMENTS_ENABLED) return { stripe: false, paystack: false };
  return {
    stripe:   Boolean(process.env.STRIPE_SECRET_KEY),
    paystack: Boolean(process.env.PAYSTACK_SECRET_KEY)
  };
}

export function publicPricing() {
  return {
    usd: { amount: SETTINGS.priceUsdCents, display: '$' + (SETTINGS.priceUsdCents / 100).toFixed(2) },
    ngn: { amount: SETTINGS.priceNgnKobo,  display: '₦' + Math.round(SETTINGS.priceNgnKobo / 100).toLocaleString('en-US') },
    deliveryTime: SETTINGS.deliveryTime
  };
}
