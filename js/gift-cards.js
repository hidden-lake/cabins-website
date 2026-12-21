/** Gift card page: step-by-step form, live card preview, Stripe checkout via worker/. */
(function () {
  var LOCAL = /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
  var API = LOCAL ? 'http://localhost:8787' : 'https://cabins-checkout.pleo-tx.workers.dev';
  var DRAFT = 'crc_gift_draft';
  var root = document.getElementById('gift');
  var form = document.getElementById('gift-form');
  var steps = Array.prototype.slice.call(form.querySelectorAll('.gift-step'));
  var errorBox = document.getElementById('gift-error');
  var backBtn = document.getElementById('gift-back');
  var nextBtn = document.getElementById('gift-next');
  var progress = document.getElementById('gift-progress');
  var config = null;
  var current = 0;
  var field = form.elements;
  var WORDS = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen'];

  function $(id) { return document.getElementById(id); }
  function dollars(cents) {
    return '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0 });
  }
  function track(name, params) { if (window.CRC) window.CRC.ga(name, params); }

  // ---- What's been chosen (the worker re-does this maths and has the final say) ----
  function isAmount() { return field.guests.value === 'amount'; }
  function price(stay, nights) {
    var rate = config.nightly[field.guests.value === '4' ? '4' : '2'];
    if (stay === 'one') return rate.weeknight;
    if (stay === 'two') return rate.weeknight * 2;
    if (stay === 'weekend') return rate.weekend * 2;
    var weekend = 2 * Math.floor(nights / 7) + Math.min(2, nights % 7);
    return weekend * rate.weekend + (nights - weekend) * rate.weeknight;
  }
  function nights() { return Number(field.nights.value); }
  function extra() {
    if (field.extra.value !== 'other') return Number(field.extra.value || 0);
    return Math.round(Number(String(field.otherExtra.value).replace(/[$,\s]/g, '')) * 100);
  }
  /** An "amount" card's value in cents, or NaN while "Other" is blank or not a number. */
  function amount() {
    if (field.amount.value !== 'other') return Number(field.amount.value);
    var raw = String(field.otherAmount.value).replace(/[$,\s]/g, '');
    return raw ? Math.round(Number(raw) * 100) : NaN;
  }
  function amountOk(cents) { return cents >= config.minAmount && cents <= config.maxAmount && cents % 100 === 0; }
  /** Value of the stay or amount, before any enhancements. */
  function base() { return isAmount() ? amount() : price(field.stay.value, nights()); }
  function selfSend() { return field.emailThem.value === 'no'; }
  function stayLabel() {
    if (isAmount()) return amountOk(amount()) ? dollars(amount()) + ' toward a stay' : 'An amount toward a stay';
    var people = field.guests.value === '4' ? 'four' : 'two';
    var stay = field.stay.value;
    if (stay === 'one') return 'One night for ' + people;
    if (stay === 'two') return 'Two nights for ' + people;
    if (stay === 'weekend') return 'A weekend for ' + people;
    if (stay === 'more') return WORDS[nights()] + ' nights for ' + people;
    return 'A stay for ' + people;
  }
  function total() {
    if (isAmount()) return amountOk(amount()) ? amount() : 0;
    if (!field.stay.value) return 0;
    return price(field.stay.value, nights()) + (extra() > 0 ? extra() : 0);
  }
  /** What a card worth `cents` costs today. The card keeps its full value. */
  function charge(cents) {
    var sale = config.sale;
    var today = isoDay(0);
    return sale && today >= sale.from && today <= sale.through ? cents * (100 - sale.percent) / 100 : cents;
  }
  function longDate(day) {
    return new Date(day + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  }
  function isoDay(daysAhead) {
    // Step the Denver calendar day, not 24-hour blocks, which drift when clocks change
    var d = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' }) + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + daysAhead);
    return d.toISOString().slice(0, 10);
  }

  // ---- Drawing ----
  function fillCard(card) {
    $('card-greeting').textContent = card.greeting;
    $('card-recipient').textContent = card.recipient;
    $('card-stay').textContent = card.stay;
    $('card-extra').textContent = card.extra;
    $('card-message').textContent = card.message;
    $('card-sender').textContent = card.sender ? 'From ' + card.sender : '';
    $('card-value').textContent = card.value;
    $('card-code').textContent = card.code;
  }

  function render() {
    ['one', 'two', 'weekend', 'more'].forEach(function (stay) {
      $('price-' + stay).textContent = dollars(price(stay, nights())) + ' value';
    });
    $('gift-nights').hidden = field.stay.value !== 'more';
    $('nights-count').textContent = nights() + ' nights';
    $('nights-label').textContent = field.stay.value === 'more' ? nights() + ' nights' : '3 nights shown, up to ' + config.maxNights;
    $('nights-less').disabled = nights() <= 3;
    $('nights-more').disabled = nights() >= config.maxNights;
    $('gift-other').hidden = field.extra.value !== 'other';
    $('gift-stay-only').hidden = isAmount();
    $('gift-amount').hidden = !isAmount();
    $('gift-amount-other').hidden = field.amount.value !== 'other';
    $('gift-day').hidden = field.when.value !== 'later';
    $('gift-email-them').hidden = selfSend();
    $('message-left').textContent = config.maxMessage - field.message.value.length;

    var sum = total();
    var x = isAmount() ? 0 : extra();
    var occasion = config.occasions[field.occasion.value];
    fillCard({
      greeting: occasion ? occasion.greeting : 'A gift for',
      recipient: field.recipientName.value.trim() || 'Someone special',
      stay: stayLabel(),
      extra: x > 0 ? 'plus ' + dollars(x) + ' for enhancements' : '',
      message: field.message.value.trim(),
      sender: field.senderName.value.trim(),
      value: sum ? dollars(sum) : '',
      code: sum ? 'CR-••••-••••' : ''
    });
    var due = charge(sum);
    var totalBox = $('gift-total');
    totalBox.textContent = sum && current < steps.length - 1 ? dollars(due) : '';
    totalBox.classList.toggle('on-sale', due < sum);
    if (totalBox.textContent && due < sum) {
      var was = document.createElement('del');
      was.textContent = dollars(sum);
      totalBox.prepend(was);
    }
    $('gift-sale').hidden = charge(100) === 100;
    if (charge(100) < 100) {
      $('sale-off').textContent = config.sale.percent + '% off gift cards';
      $('sale-end').textContent = 'Ends ' + longDate(config.sale.through).split(', ')[1];
    }

    if (current === steps.length - 1) {
      var rows = [
        [stayLabel(), dollars(base())],
        x > 0 ? ['Enhancements', dollars(x)] : null,
        due < sum ? [config.sale.percent + '% off', '−' + dollars(sum - due)] : null,
        x > 0 || due < sum ? ['Total', dollars(due)] : null,
        ['To', field.recipientName.value.trim() + (selfSend() ? '' : ', ' + field.recipientEmail.value.trim())],
        selfSend() ? null : ['Sends', field.when.value === 'later' ? longDate(field.sendOn.value) : 'Right after payment'],
        ['Your PDF', field.buyerEmail.value.trim()]
      ].filter(Boolean);
      var dl = $('gift-review');
      dl.textContent = '';
      rows.forEach(function (r) {
        var div = document.createElement('div');
        if (/% off$/.test(r[0])) div.className = 'on-sale';
        ['dt', 'dd'].forEach(function (tag, i) {
          var el = document.createElement(tag);
          el.textContent = r[i];
          div.appendChild(el);
        });
        dl.appendChild(div);
      });
      nextBtn.textContent = 'Pay';
    } else {
      nextBtn.textContent = 'Continue';
    }
  }

  function show(index, focus) {
    current = index;
    steps.forEach(function (s, i) { s.hidden = i !== index; });
    backBtn.hidden = index === 0;
    progress.style.width = ((index + 1) / steps.length) * 100 + '%';
    progress.parentNode.setAttribute('aria-valuenow', index + 1);
    fail('');
    render();
    if (focus) {
      steps[index].querySelector('legend').focus({ preventScroll: true });
      var top = form.getBoundingClientRect().top;
      if (top < 100 || top > window.innerHeight * 0.6) window.scrollBy({ top: top - 130, behavior: 'smooth' });
      track('gift_step', { step: index + 1, step_name: steps[index].dataset.step });
    }
  }

  function fail(message, input) {
    form.querySelectorAll('[aria-invalid]').forEach(function (el) {
      el.removeAttribute('aria-invalid');
      el.removeAttribute('aria-describedby');
    });
    if (message) {
      // Steps are long, so the message goes next to the field it's about
      var group = input && (input.closest('.gift-pair') || input.closest('[role=radiogroup], .gift-field'));
      if (group) group.after(errorBox); else form.querySelector('.gift-actions').before(errorBox);
    }
    errorBox.textContent = message;
    errorBox.hidden = !message;
    if (input) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', 'gift-error');
      input.focus({ preventScroll: true });
      errorBox.scrollIntoView({ block: 'center' });
    }
    return !message;
  }

  function check(step) {
    if (step === 'stay') {
      if (isAmount()) {
        if (!amountOk(amount())) {
          return fail('Enter a whole dollar amount from ' + dollars(config.minAmount) + ' to ' + dollars(config.maxAmount) + '.', field.amount.value === 'other' ? field.otherAmount : form.querySelector('[name=amount]'));
        }
        return true;
      }
      if (!field.stay.value) return fail('Choose how many nights.', form.querySelector('[name=stay]'));
      var x = extra();
      if (field.extra.value === 'other' && !(x >= 100 && x <= config.maxExtra && x % 100 === 0)) {
        return fail('Enter a whole dollar amount up to ' + dollars(config.maxExtra) + '.', field.otherExtra);
      }
      return true;
    }
    if (step === 'card') {
      if (!field.recipientName.value.trim()) return fail('Add their name.', field.recipientName);
      if (!field.senderName.value.trim()) return fail('Add your name.', field.senderName);
      if (!field.buyerEmail.value.trim() || !field.buyerEmail.checkValidity()) return fail('Check your email address.', field.buyerEmail);
      if (!field.occasion.value) return fail('Choose an occasion.', form.querySelector('[name=occasion]'));
      if (selfSend()) return true;
      if (!field.recipientEmail.value.trim() || !field.recipientEmail.checkValidity()) return fail('Check their email address.', field.recipientEmail);
      if (field.when.value === 'later' && (!field.sendOn.value || !field.sendOn.checkValidity())) return fail('Choose a day from tomorrow on.', field.sendOn);
      return true;
    }
    return true;
  }

  // ---- Draft, so cancelling on Stripe's page doesn't lose anything ----
  var SAVED = ['guests', 'amount', 'otherAmount', 'stay', 'nights', 'extra', 'otherExtra', 'recipientName', 'senderName', 'occasion', 'message', 'recipientEmail', 'buyerEmail', 'emailThem', 'when', 'sendOn'];
  function saveDraft() {
    var d = {};
    SAVED.forEach(function (k) { d[k] = field[k].value; });
    try { sessionStorage.setItem(DRAFT, JSON.stringify(d)); } catch (e) { /* fine without it */ }
  }
  function loadDraft() {
    try {
      var d = JSON.parse(sessionStorage.getItem(DRAFT) || 'null');
      if (!d) return false;
      SAVED.forEach(function (k) { if (d[k]) field[k].value = d[k]; });
      return true;
    } catch (e) { return false; }
  }

  function pay() {
    nextBtn.disabled = true;
    nextBtn.textContent = 'Opening payment…';
    saveDraft();
    var click = window.CRC ? window.CRC.adClick() : {};
    var sum = total();
    track('begin_checkout', { currency: 'USD', value: charge(sum) / 100, items: [{ item_id: 'gift-card', item_name: stayLabel(), price: charge(sum) / 100, quantity: 1 }] });
    fetch(API + '/gift/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guests: isAmount() ? 0 : Number(field.guests.value), stay: isAmount() ? 'amount' : field.stay.value, amount: isAmount() ? amount() : 0,
        nights: nights(), extra: isAmount() ? 0 : extra(), total: sum, charge: charge(sum),
        recipientName: field.recipientName.value, recipientEmail: selfSend() ? '' : field.recipientEmail.value, selfSend: selfSend(),
        senderName: field.senderName.value, buyerEmail: field.buyerEmail.value,
        occasion: field.occasion.value, message: field.message.value,
        sendOn: !selfSend() && field.when.value === 'later' ? field.sendOn.value : '',
        oppref: click.oppref, obref: click.obref
      })
    }).then(function (res) { return res.json(); }).then(function (data) {
      if (!data.url) throw new Error(data.error);
      window.location.href = data.url;
    }).catch(function (err) {
      nextBtn.disabled = false;
      render();
      var message = err instanceof TypeError || err instanceof SyntaxError || !err.message
        ? 'We couldn’t open the payment page. Please try again, or call us at (303) 674-1901.' : err.message;
      fail(message);
      track('gift_checkout_error', { reason: message.slice(0, 100) });
    });
  }

  // ---- Back from Stripe ----
  function showDone(sessionId, triesLeft) {
    root.classList.add('is-done');
    form.hidden = true;
    $('gift-done').hidden = false;
    fetch(API + '/gift/status?session_id=' + encodeURIComponent(sessionId)).then(function (res) {
      return res.json();
    }).then(function (data) {
      if (!data.paid) {
        if (data.paid === false && triesLeft > 0) { setTimeout(function () { showDone(sessionId, triesLeft - 1); }, 2000); return; }
        throw new Error('unpaid');
      }
      try { sessionStorage.removeItem(DRAFT); } catch (e) { /* nothing to clear */ }
      fillCard(data.card);
      $('gift-preview').hidden = false;
      $('done-title').textContent = data.selfSend ? 'Your gift card is ready' : data.sendOn ? 'Your gift is scheduled' : 'Your gift is on its way';
      $('done-text').textContent = (data.selfSend ? '' : data.sendOn
        ? 'We’ll email it to ' + data.card.recipient + ' on ' + longDate(data.sendOn) + '. '
        : 'We’re emailing it to ' + data.card.recipient + ' now. ') + 'We’re emailing you the PDF.';
      $('done-pdf').href = API + '/gift/card.pdf?session_id=' + encodeURIComponent(sessionId);
      $('done-actions').hidden = false;
      report(data);
    }).catch(function () {
      $('done-title').textContent = 'Thank you';
      $('done-text').textContent = 'We’re still confirming your payment. Your confirmation email will arrive within a few minutes. Questions? Call (303) 674-1901.';
    });
  }

  function report(data) {
    var key = 'crc_gift_reported_' + data.id;
    try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1'); } catch (e) { /* may double count on refresh */ }
    track('purchase', {
      transaction_id: data.id, currency: 'USD', value: data.total / 100,
      items: [{ item_id: 'gift-card', item_name: data.card.stay, price: data.total / 100, quantity: 1 }]
    });
    if (!window.CRC) return;
    window.CRC.loadPixel(); // the form and its email addresses are gone by now
    window.CRC.pixel('order_created', {
      type: 'contents', amount: data.total, currency: 'USD',
      contents: [{ id: 'gift-card', name: data.card.stay, content_type: 'product', quantity: 1 }]
    }, { event_id: data.id });
  }

  // ---- Start ----
  form.addEventListener('input', function (e) {
    if (!config) return;
    render();
    // An error stays until its own field changes, or that field is no longer asked for
    var bad = form.querySelector('[aria-invalid]');
    if (!bad || bad.name === e.target.name || !bad.offsetParent) fail('');
  });
  $('nights-less').addEventListener('click', function () { field.nights.value = Math.max(3, nights() - 1); render(); });
  $('nights-more').addEventListener('click', function () { field.nights.value = Math.min(config.maxNights, nights() + 1); render(); });
  backBtn.addEventListener('click', function () { show(current - 1, true); });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!config || nextBtn.disabled || !check(steps[current].dataset.step)) return;
    if (current === steps.length - 1) pay(); else show(current + 1, true);
  });
  // Coming back with the browser's Back button restores the page mid-payment
  window.addEventListener('pageshow', function (e) { if (e.persisted && config) { nextBtn.disabled = false; render(); } });

  var query = new URLSearchParams(window.location.search);
  if (query.get('gift') === 'success' && query.get('session_id')) {
    showDone(query.get('session_id'), 5);
    return;
  }
  fetch('data/gift-cards.json', { cache: 'no-cache' }).then(function (res) {
    if (!res.ok) throw new Error('config');
    return res.json();
  }).then(function (data) {
    config = data;
    field.sendOn.min = isoDay(1);
    field.sendOn.max = isoDay(config.maxDaysAhead);
    var restored = loadDraft();
    var cancelled = query.get('gift') === 'cancelled';
    if (cancelled) window.history.replaceState(null, '', window.location.pathname);
    root.classList.add('is-ready');
    show(cancelled && restored ? steps.length - 1 : 0, false);
    if (cancelled) {
      fail('You haven’t been charged.');
      errorBox.scrollIntoView({ block: 'center' });
    }
  }).catch(function () {
    fail('Gift cards couldn’t load. Please refresh, or call us at (303) 674-1901.');
  });
})();
