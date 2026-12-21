/**
 * Site tracking: Google Analytics events, the OpenAI (ChatGPT) Ads pixel, and
 * carrying ad click details through to the booking site. Loaded in <head>
 * after the Google tag on every public page (not on the guest guidebook).
 *
 * <script src="js/tracking.js" data-pixel="manual"> holds the OpenAI pixel back
 * until CRC.loadPixel() is called. The gift card page needs that: the pixel
 * scans form fields for emails, and that form holds somebody else's.
 */
(function () {
  var PIXEL_ID = '3dcYBbrfEQ3RdMDNiajgGV';
  var BOOKING_HOST = 'book.thecabinsatcountryroad.com';
  var AD_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id',
    'gclid', 'gbraid', 'wbraid', 'msclkid', 'fbclid', 'oppref'];
  var STORE = 'crc_ad_click';
  var manual = document.currentScript && document.currentScript.getAttribute('data-pixel') === 'manual';
  var pixelLoaded = false;

  // ---- Ad click details, remembered for the visit ----
  function readClick() {
    var here = new URLSearchParams(window.location.search);
    var found = {};
    AD_PARAMS.forEach(function (key) { if (here.get(key)) found[key] = here.get(key); });
    try {
      if (Object.keys(found).length) sessionStorage.setItem(STORE, JSON.stringify(found));
      else found = JSON.parse(sessionStorage.getItem(STORE) || '{}');
    } catch (e) { /* storage blocked: this page still works */ }
    return found;
  }
  var click = readClick();

  // Google Analytics records the first booking page's full address, so the
  // ChatGPT ad details ride along in it: the worker matches eviivo bookings
  // back to the ad from there each day (worker/src/bookings.js).
  function bookingUrl(url) {
    var u = new URL(url, window.location.href);
    var extra = { oppref: cookie('__oppref'), obref: cookie('__obref') };
    Object.keys(click).forEach(function (key) { extra[key] = click[key]; });
    Object.keys(extra).forEach(function (key) {
      if (extra[key] && !u.searchParams.has(key)) u.searchParams.set(key, extra[key]);
    });
    return u.toString();
  }

  // ---- Events ----
  function ga(name, params) {
    if (typeof window.gtag === 'function') window.gtag('event', name, params || {});
  }
  function pixel(name, data, options) {
    if (pixelLoaded) window.oaiq('measure', name, data, options || {});
  }
  function loadPixel() {
    if (pixelLoaded) return;
    pixelLoaded = true;
    window.oaiq = window.oaiq || function () { (window.oaiq.q = window.oaiq.q || []).push(arguments); };
    var config = { pixelId: PIXEL_ID };
    if (click.oppref) config.oppref = click.oppref;
    window.oaiq('init', config);
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://bzrcdn.openai.com/sdk/oaiq.min.js';
    document.head.appendChild(s);
    pixel('page_viewed', { type: 'contents' });
  }
  if (!manual) loadPixel();

  function cookie(name) {
    var m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    try { return m ? decodeURIComponent(m[1]) : ''; } catch (e) { return ''; }
  }

  function startBooking(params) {
    ga('book_now_click', params);
    pixel('checkout_started', { type: 'contents' });
  }

  window.CRC = {
    ga: ga,
    pixel: pixel,
    loadPixel: loadPixel,
    bookingUrl: bookingUrl,
    startBooking: startBooking,
    adClick: function () {
      return { oppref: click.oppref || cookie('__oppref'), obref: cookie('__obref') };
    }
  };

  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('a[href*="' + BOOKING_HOST + '"]').forEach(function (a) { a.href = bookingUrl(a.href); });

    var cabin = window.location.pathname.match(/\/cabin-([a-z-]+)(?:\.html)?$/);
    if (cabin) {
      var h1 = document.querySelector('h1');
      var name = h1 ? h1.textContent.trim() : cabin[1];
      ga('view_item', { items: [{ item_id: cabin[1], item_name: name }] });
      pixel('contents_viewed', { type: 'contents', contents: [{ id: cabin[1], name: name, content_type: 'product' }] });
    }
  });

  document.addEventListener('click', function (e) {
    var link = e.target.closest && e.target.closest('a');
    if (!link) return;
    var href = link.getAttribute('href') || '';
    var place = link.closest('header') ? 'header' : link.closest('footer') ? 'footer' : 'body';
    if (href.indexOf(BOOKING_HOST) !== -1) {
      link.href = href = bookingUrl(href); // the pixel's cookies may have arrived since page load
      startBooking({ link_url: href, link_text: (link.textContent || '').trim().slice(0, 100), location: place });
    } else if (href.indexOf('tel:') === 0) {
      ga('phone_click', { number: href.slice(4), location: place });
      pixel('lead_created', { type: 'customer_action' });
    } else if (href.indexOf('mailto:') === 0) {
      ga('email_click', { address: href.slice(7).split('?')[0], location: place });
      pixel('lead_created', { type: 'customer_action' });
    }
  });
})();
