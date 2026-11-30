/* CheatTrace front-end settings: the ONE place to change them.

   FORMSPREE_FORM_ID is the Formspree form that receives the homepage contact form
   and VERA chat leads (endpoint https://formspree.io/f/<id>). Server code
   (/api/request, the admin health check) uses the FORMSPREE_FORM_ID env var in
   Vercel instead, defaulting to the same ID in api/_config/settings.js. When you
   change forms, update both. */

window.CT_CONFIG = Object.freeze({
  FORMSPREE_FORM_ID: 'xyewqbnp'
});

window.CT_CONFIG_formspreeUrl = function () {
  return 'https://formspree.io/f/' + encodeURIComponent(window.CT_CONFIG.FORMSPREE_FORM_ID);
};
