/* ═══════════════════════════════════════════════════
   PROFILE CHECK — SETTINGS
   Edit these values to change pricing and limits.
   Files and folders starting with "_" inside /api are
   NOT deployed as endpoints by Vercel, so this is safe.
═══════════════════════════════════════════════════ */

export const SETTINGS = {
  /* ONLINE PAYMENTS SWITCH
     false (default): Profile Check is a lead flow. After the free scan the client
       asks to speak to an investigator; no prices or checkout are shown anywhere.
     true: the old paid flow (Stripe / Paystack checkout) is switched back on.
       The payment code is kept in the repo for this. */
  PAYMENTS_ENABLED: false,

  /* lead notifications go to this Formspree form (same one as the homepage contact form) */
  formspreeFormId: 'xkolgbbg',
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
  scansPerHourPerIp:      5,
  adminFailsPerHourPerIp: 10,

  /* scan behaviour */
  maxUsernames:          4,     /* distinct usernames checked per scan */
  usernameConcurrency:   24,    /* parallel requests during the username sweep */
  requestTimeoutMs:      8000,  /* per-request timeout for platform / API calls */
  maxWebResultsStored:   20,
  maxImageMatchesStored: 25,

  /* privacy */
  photoRetentionDaysAfterComplete: 30,
  unpaidCaseRetentionDays:         30,

  /* storage */
  photoBucket: 'profile-check-photos',
  maxPhotoBytes: 5 * 1024 * 1024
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
