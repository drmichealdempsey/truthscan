/* CheatTrace analytics: Google Analytics 4, loaded on every public page.

   The GA4 Measurement ID is set in ONE place, below. Replace the placeholder with
   your real ID from GA4 > Admin > Data streams > Web (it looks like G-ABC123XYZ9).
   While it is still the placeholder, nothing is loaded or sent.

   Lead events (sent only after a successful submit, never with personal details):
     profile_check_request  /profile-check.html, after the request is saved
     contact_form_lead      homepage contact form, after Formspree accepts it
     vera_lead              VERA chat, after the lead reaches Formspree
     text_click             any "Text us" control (/textus.js): params page_path,
                            location (hero, nav, floating_button, ...) and action
                            (sms = tapped on mobile, open = desktop panel opened,
                            copy = number copied)
   Mark the first three as Key events in GA4 > Admin > Events. text_click can be a
   Key event too, since texting is now the main way to contact us.

   Not loaded on /admin.html, /report.html or /client-portals/ on purpose: those
   are private pages, and report links carry a private token in the URL. */

(function () {
  var GA4_ID = 'G-XXXXXXXXXX';

  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };

  var configured = /^G-[A-Z0-9]+$/.test(GA4_ID) && GA4_ID !== 'G-XXXXXXXXXX';
  if (configured) {
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + GA4_ID;
    document.head.appendChild(s);
    window.gtag('js', new Date());
    window.gtag('config', GA4_ID);
  }

  /* ── GOOGLE ADS TAG GOES HERE ──
     When the new Google Ads account is ready, add its tag on this line:
       window.gtag('config', 'AW-XXXXXXXXXX');
     Then add the matching conversion inside ctTrack() below, e.g.
       if (name === 'profile_check_request') window.gtag('event', 'conversion', { send_to: 'AW-XXXXXXXXXX/LABEL' });
     (or import the three GA4 key events into Google Ads instead). */

  /* send a lead event; safe to call even if GA4 is not configured or blocked */
  window.ctTrack = function (name, params) {
    try {
      if (configured) window.gtag('event', name, params || {});
    } catch (e) { /* analytics must never break the page */ }
  };
})();
