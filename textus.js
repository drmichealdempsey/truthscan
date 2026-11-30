/* CheatTrace "Text us": one shared component for every public page.
   Texting is the primary way to reach us. The number and default message live here only.

   How pages use it (include <script src="/textus.js" defer></script>):
     <a data-textus="hero" href="sms:+17343607299?&body=...">Text us</a>
        Any element with data-textus becomes a Text us control. The value is the
        location reported to GA4. Optional data-textus-body overrides the message.
        Mobile: opens the messages app (sms: link). Desktop: opens a panel with the
        number, a copy button and a QR code that opens the same sms: link.
     <div data-textus-card="contact"></div>
        A full card: number, "Texts only, no calls", Text us button on mobile,
        copy button and QR code on desktop.
     A floating "Text us" button is added on mobile on every page that loads this
     script, unless <body data-textus-fab="off">. It hides while an element marked
     data-textus-primary (the homepage hero button) is on screen. Private pages (admin, report,
     client portals) don't load this script.

   GA4: fires text_click { page_path, location, action } via window.ctTrack
   (/analytics.js). action = sms (tapped on mobile) | open (desktop panel opened)
   | copy (number copied). */

(function () {
  var NUMBER_DISPLAY = '+1 (734) 360-7299';
  var NUMBER_E164 = '+17343607299';
  var DEFAULT_BODY = "Hi CheatTrace, I'd like a confidential consultation.";
  var NOTE = 'Texts only, no calls';

  /* sms:+1...?&body= works on both iPhone and Android */
  function smsHref(body) {
    return 'sms:' + NUMBER_E164 + '?&body=' + encodeURIComponent(body || DEFAULT_BODY);
  }

  function isMobile() {
    var ua = navigator.userAgent || '';
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
    return window.matchMedia && window.matchMedia('(pointer: coarse)').matches && window.matchMedia('(max-width: 900px)').matches;
  }

  function track(location, action) {
    try {
      if (window.ctTrack) window.ctTrack('text_click', { page_path: window.location.pathname, location: location || 'unknown', action: action });
    } catch (e) { /* never break the page */ }
  }

  function bodyFor(el) {
    return (el && el.getAttribute('data-textus-body')) || DEFAULT_BODY;
  }

  /* ── styles ── */
  var css = [
    '.ct-tx-note{display:block;font-family:"JetBrains Mono",monospace;font-size:11px;color:#6B8F72;letter-spacing:.04em;margin-top:4px}',
    '.ct-tx-fab{position:fixed;left:16px;bottom:20px;z-index:8999;display:none;align-items:center;gap:8px;background:#00E676;color:#070A09;font-family:"JetBrains Mono",monospace;font-weight:700;font-size:14px;padding:13px 18px;border-radius:999px;text-decoration:none;box-shadow:0 6px 24px rgba(0,0,0,.45),0 0 0 1px rgba(0,0,0,.2)}',
    '.ct-tx-fab svg{width:18px;height:18px}',
    'body.ct-tx-mobile .ct-tx-fab{display:inline-flex}',
    'body.ct-tx-mobile .ct-tx-fab.ct-tx-tucked{display:none}',
    'body.ct-tx-mobile{padding-bottom:76px}',
    '.ct-tx-overlay{position:fixed;inset:0;z-index:10000;background:rgba(3,6,4,.78);display:flex;align-items:center;justify-content:center;padding:16px}',
    '.ct-tx-box{background:#0B100D;border:1px solid rgba(0,230,118,.3);max-width:380px;width:100%;padding:24px;color:#E2EDE4;font-family:Inter,system-ui,sans-serif;position:relative;text-align:center}',
    '.ct-tx-box h2{font-family:"JetBrains Mono",monospace;font-size:16px;margin:0 0 6px;color:#E2EDE4}',
    '.ct-tx-close{position:absolute;top:8px;right:10px;background:none;border:0;color:#6B8F72;font-size:22px;cursor:pointer;line-height:1;padding:6px}',
    '.ct-tx-num{font-family:"JetBrains Mono",monospace;font-size:22px;font-weight:700;color:#00E676;margin:10px 0 2px;letter-spacing:.02em}',
    '.ct-tx-copy{margin-top:12px;background:transparent;border:1px solid rgba(0,230,118,.45);color:#00E676;font-family:"JetBrains Mono",monospace;font-size:12px;font-weight:700;padding:9px 16px;cursor:pointer}',
    '.ct-tx-copy:hover{background:rgba(0,230,118,.08)}',
    '.ct-tx-qr{background:#fff;padding:10px;width:176px;height:176px;margin:16px auto 8px;display:flex;align-items:center;justify-content:center}',
    '.ct-tx-qr svg{width:100%;height:100%;display:block}',
    '.ct-tx-cap{font-size:12px;color:#6B8F72;line-height:1.5}',
    '.ct-tx-msg{font-size:12px;color:#9FB8A4;border:1px dashed rgba(0,230,118,.2);padding:8px 10px;margin-top:10px;text-align:left;word-break:break-word}',
    '.ct-tx-card{border:1px solid rgba(0,230,118,.35);background:rgba(0,230,118,.05);padding:16px 18px;margin-bottom:12px}',
    '.ct-tx-card .ct-tx-title{font-family:"JetBrains Mono",monospace;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#00E676;font-weight:700}',
    '.ct-tx-card .ct-tx-num{font-size:20px;margin:6px 0 0}',
    '.ct-tx-card .ct-tx-row{display:flex;gap:16px;align-items:center;flex-wrap:wrap;margin-top:10px}',
    '.ct-tx-card .ct-tx-qr{width:120px;height:120px;margin:0;padding:6px}',
    '.ct-tx-card .ct-tx-copy{margin-top:0}',
    '.ct-tx-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;background:#00E676;color:#070A09;font-family:"JetBrains Mono",monospace;font-weight:700;font-size:14px;padding:13px 20px;text-decoration:none;margin-top:10px;width:100%}',
    '.ct-tx-btn:hover{background:#00C853}'
  ].join('\n');
  var style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  var ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>';

  /* ── QR code (vendor/qrcode.js, MIT, loaded only when needed, never an external service) ── */
  var qrLib = null;
  function loadQr() {
    if (qrLib) return qrLib;
    qrLib = new Promise(function (resolve, reject) {
      if (window.qrcode) return resolve(window.qrcode);
      var s = document.createElement('script');
      s.src = '/vendor/qrcode.js';
      s.onload = function () { window.qrcode ? resolve(window.qrcode) : reject(new Error('qr')); };
      s.onerror = reject;
      document.head.appendChild(s);
    });
    return qrLib;
  }
  function renderQr(container, body) {
    container.textContent = '';
    loadQr().then(function (qrcode) {
      var qr = qrcode(0, 'M');
      qr.addData(smsHref(body));
      qr.make();
      container.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
      var svg = container.querySelector('svg');
      if (svg) {
        svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', 'QR code: scan to text CheatTrace at ' + NUMBER_DISPLAY);
      }
    }).catch(function () {
      container.textContent = '';
      container.style.display = 'none';
    });
  }

  /* ── copy ── */
  function copyNumber(btn, location) {
    var done = function () {
      var old = btn.getAttribute('data-label') || btn.textContent;
      btn.setAttribute('data-label', old);
      btn.textContent = 'Copied ✓';
      setTimeout(function () { btn.textContent = old; }, 1800);
    };
    track(location, 'copy');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(NUMBER_DISPLAY).then(done, function () { fallbackCopy(); done(); });
    } else { fallbackCopy(); done(); }
  }
  function fallbackCopy() {
    var t = document.createElement('textarea');
    t.value = NUMBER_DISPLAY;
    t.setAttribute('readonly', '');
    t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t);
    t.select();
    try { document.execCommand('copy'); } catch (e) {}
    t.remove();
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /* ── desktop panel ── */
  var lastFocus = null;
  function openPanel(body, location) {
    closePanel();
    lastFocus = document.activeElement;
    var overlay = el('div', 'ct-tx-overlay');
    overlay.setAttribute('data-ct-tx-overlay', '');
    var box = el('div', 'ct-tx-box');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Text CheatTrace');
    var close = el('button', 'ct-tx-close', '×');
    close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', closePanel);
    box.appendChild(close);
    box.appendChild(el('h2', '', 'Text us'));
    box.appendChild(el('div', 'ct-tx-cap', 'The fastest way to reach an investigator. Confidential.'));
    box.appendChild(el('div', 'ct-tx-num', NUMBER_DISPLAY));
    box.appendChild(el('span', 'ct-tx-note', NOTE));
    var copy = el('button', 'ct-tx-copy', 'Copy number');
    copy.type = 'button';
    copy.addEventListener('click', function () { copyNumber(copy, location); });
    box.appendChild(copy);
    var qr = el('div', 'ct-tx-qr');
    box.appendChild(qr);
    box.appendChild(el('div', 'ct-tx-cap', 'Scan with your phone camera to open a text to us with this message ready to send:'));
    box.appendChild(el('div', 'ct-tx-msg', body));
    overlay.appendChild(box);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closePanel(); });
    document.body.appendChild(overlay);
    renderQr(qr, body);
    close.focus();
    track(location, 'open');
  }
  function closePanel() {
    var o = document.querySelector('[data-ct-tx-overlay]');
    if (o) {
      o.remove();
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePanel(); });

  /* ── one click handler for every Text us control, including ones added later ── */
  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-textus]') : null;
    if (!t) return;
    var location = t.getAttribute('data-textus') || 'unknown';
    var body = bodyFor(t);
    if (isMobile()) {
      if (t.tagName === 'A') t.setAttribute('href', smsHref(body));
      else { e.preventDefault(); window.location.href = smsHref(body); }
      track(location, 'sms');
      return;
    }
    e.preventDefault();
    openPanel(body, location);
  });

  /* ── render cards, set hrefs, add the floating button ── */
  function renderCard(holder) {
    if (holder.getAttribute('data-ct-tx-done')) return;
    holder.setAttribute('data-ct-tx-done', '1');
    var location = holder.getAttribute('data-textus-card') || 'card';
    var body = bodyFor(holder);
    var card = el('div', 'ct-tx-card');
    card.appendChild(el('div', 'ct-tx-title', 'Text us · fastest'));
    card.appendChild(el('div', 'ct-tx-num', NUMBER_DISPLAY));
    card.appendChild(el('span', 'ct-tx-note', NOTE + ' · confidential · reply within 24 hours'));
    if (isMobile()) {
      var a = el('a', 'ct-tx-btn');
      a.href = smsHref(body);
      a.setAttribute('data-textus', location);
      a.setAttribute('data-textus-body', body);
      a.innerHTML = ICON + '<span>Text us now</span>';
      card.appendChild(a);
    } else {
      var row = el('div', 'ct-tx-row');
      var qr = el('div', 'ct-tx-qr');
      var side = el('div', '');
      var copy = el('button', 'ct-tx-copy', 'Copy number');
      copy.type = 'button';
      copy.addEventListener('click', function () { copyNumber(copy, location); });
      side.appendChild(copy);
      side.appendChild(el('div', 'ct-tx-cap', 'Or scan the code with your phone to start a text.'));
      side.lastChild.style.marginTop = '8px';
      side.lastChild.style.maxWidth = '200px';
      row.appendChild(qr);
      row.appendChild(side);
      card.appendChild(row);
      renderQr(qr, body);
    }
    holder.appendChild(card);
  }

  function render(root) {
    root = root || document;
    var links = root.querySelectorAll('a[data-textus]');
    for (var i = 0; i < links.length; i++) links[i].setAttribute('href', smsHref(bodyFor(links[i])));
    var cards = root.querySelectorAll('[data-textus-card]');
    for (var j = 0; j < cards.length; j++) renderCard(cards[j]);
  }

  function addFab() {
    if (document.body.getAttribute('data-textus-fab') === 'off') return;
    if (document.querySelector('.ct-tx-fab')) return;
    var a = el('a', 'ct-tx-fab');
    a.href = smsHref(DEFAULT_BODY);
    a.setAttribute('data-textus', 'floating_button');
    a.setAttribute('aria-label', 'Text us at ' + NUMBER_DISPLAY + ' (texts only)');
    a.innerHTML = ICON + '<span>Text us</span>';
    document.body.appendChild(a);

    /* don't stack on top of a main Text us button that is already on screen
       (mark it with data-textus-primary, e.g. the homepage hero) */
    var primary = document.querySelectorAll('[data-textus-primary]');
    if (primary.length && 'IntersectionObserver' in window) {
      var visible = new Set();
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) { en.isIntersecting ? visible.add(en.target) : visible.delete(en.target); });
        a.classList.toggle('ct-tx-tucked', visible.size > 0);
      });
      for (var i = 0; i < primary.length; i++) io.observe(primary[i]);
    }
  }

  function init() {
    if (isMobile()) document.body.classList.add('ct-tx-mobile');
    render(document);
    addFab();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.CTText = {
    number: NUMBER_DISPLAY,
    e164: NUMBER_E164,
    note: NOTE,
    defaultBody: DEFAULT_BODY,
    smsHref: smsHref,
    render: render,
    open: openPanel
  };
})();
