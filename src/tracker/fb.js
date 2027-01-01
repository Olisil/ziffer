/*! Probe feedback — loaded only on sites that have switched it on in Probe. A rating with an optional comment, or yes/no to "Was this page helpful?". Answers are anonymous; what is remembered (that a page was answered) lasts only for this visit. */
(function (w, d) {
  var P = w.__probeFb;
  if (!P || P.ready || !d.body || !d.body.attachShadow) return;
  P.ready = 1;
  var cfg = P.cfg, swedish = /^sv/i.test(d.documentElement.lang || navigator.language || '');
  var T = swedish
    ? { btn: 'Tyck till', title: 'Hur var den här sidan?', poor: 'Dålig', great: 'Jättebra', more: 'Berätta mer (valfritt)', point: 'Peka på något på sidan', pointing: 'Pekar på: ', remove: 'Ta bort', send: 'Skicka',
        fine: 'Anonymt. Skriv inga namn eller kontaktuppgifter.', thanks: 'Tack', thanksSub: 'Ditt svar hjälper till att förbättra sidan.', help: 'Var den här sidan till hjälp?', yes: 'Ja', no: 'Nej',
        missing: 'Vad saknades?', better: 'Något vi kan göra bättre? (valfritt)', pick: 'Klicka på den del av sidan du menar', cancel: 'Avbryt', close: 'Stäng', thanksHelp: 'Tack för ditt svar.', of: ' av 5' }
    : { btn: 'Feedback', title: 'How was this page?', poor: 'Poor', great: 'Great', more: 'Tell us more (optional)', point: 'Point at something on the page', pointing: 'Pointing at: ', remove: 'Remove', send: 'Send',
        fine: 'Anonymous. Please don’t write names or contact details.', thanks: 'Thank you', thanksSub: 'Your answer helps improve this page.', help: 'Was this page helpful?', yes: 'Yes', no: 'No',
        missing: 'What was missing?', better: 'Anything we could do better? (optional)', pick: 'Click the part of the page you mean', cancel: 'Cancel', close: 'Close', thanksHelp: 'Thank you for your answer.', of: ' of 5' };
  if (cfg.q) T.title = cfg.q;
  var api = new URL('feedback', P.api).href;

  function rid() { var a = new Uint8Array(12); (w.crypto || w.msCrypto).getRandomValues(a); for (var o = '', i = 0; i < a.length; i++) o += ('0' + a[i].toString(16)).slice(-2); return o; }
  function seen(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function mark(k) { try { sessionStorage.setItem(k, '1'); } catch (e) {} }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function send(o) {
    o.k = P.key; o.sid = P.sid; o.vw = w.innerWidth;
    try { fetch(api, { method: 'POST', body: JSON.stringify(o), keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'text/plain' } })['catch'](function () {}); } catch (e) {}
  }
  function rgb(v) { var m = String(v).match(/[\d.]+/g); return m && m.length >= 3 && !(m.length > 3 && +m[3] === 0) ? [+m[0], +m[1], +m[2]] : null; }
  function lum(c) { return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
  // Light or dark, to sit well on the page it is shown on.
  function darkPage() { try { var c = rgb(getComputedStyle(d.body).backgroundColor) || rgb(getComputedStyle(d.documentElement).backgroundColor); return c ? lum(c) < 110 : false; } catch (e) { return false; } }
  function hex(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }

  function css() {
    var dk = darkPage(), site = cfg.look === 'site';
    var bg = dk ? '#18181b' : '#ffffff', fg = dk ? '#f3f2ee' : '#121214', mu = dk ? '#a1a1aa' : '#5f5f67', bd = dk ? '#2e2e33' : '#deddd7', field = dk ? '#0f0f11' : '#f5f4f0';
    var ac = site ? cfg.color : fg, on = site ? (lum(hex(cfg.color)) > 150 ? '#121214' : '#ffffff') : bg;
    return ':host{all:initial}' +
      '*{box-sizing:border-box}' +
      '.r{font:15px/1.5 ' + (site ? 'inherit' : 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif') + ';color:' + fg + ';--bg:' + bg + ';--fg:' + fg + ';--mu:' + mu + ';--bd:' + bd + ';--fd:' + field + ';--ac:' + ac + ';--on:' + on + '}' +
      'button,textarea{font:inherit;color:inherit}button{cursor:pointer}' +
      ':focus-visible{outline:2px solid var(--ac);outline-offset:2px}' +
      '.fab{position:fixed;z-index:2147483000;background:var(--ac);color:var(--on);border:0;border-radius:999px;padding:10px 18px;font-weight:500;box-shadow:0 6px 20px rgba(0,0,0,.2)}' +
      '.br .fab{right:16px;bottom:calc(16px + env(safe-area-inset-bottom,0px))}.bl .fab{left:16px;bottom:calc(16px + env(safe-area-inset-bottom,0px))}' +
      '.re .fab{right:0;top:50%;transform:translateY(-50%);writing-mode:vertical-rl;border-radius:10px 0 0 10px;padding:16px 9px}' +
      '.panel{position:fixed;z-index:2147483001;width:min(320px,calc(100vw - 24px));max-height:calc(100vh - 96px);overflow:auto;background:var(--bg);border:1px solid var(--bd);border-radius:16px;padding:18px;box-shadow:0 14px 40px rgba(0,0,0,.25)}' +
      '.br .panel{right:16px;bottom:calc(68px + env(safe-area-inset-bottom,0px))}.bl .panel{left:16px;bottom:calc(68px + env(safe-area-inset-bottom,0px))}.re .panel{right:48px;top:50%;transform:translateY(-50%)}' +
      '@media(max-width:480px){.panel{left:12px!important;right:12px!important;width:auto}}' +
      'h2{font:inherit;font-weight:600;font-size:17px;margin:0 28px 12px 0}p{margin:0}' +
      '.x{position:absolute;top:10px;right:10px;width:30px;height:30px;border:0;background:none;color:var(--mu);font-size:20px;line-height:1;border-radius:8px}' +
      '.rate{display:flex;gap:6px}.rate button{flex:1;height:42px;border:1px solid var(--bd);background:var(--fd);border-radius:10px;font-weight:500}' +
      '.rate button[aria-pressed=true]{background:var(--ac);border-color:var(--ac);color:var(--on)}' +
      '.ends{display:flex;justify-content:space-between;font-size:12px;color:var(--mu);margin:5px 0 12px}' +
      'textarea{display:block;width:100%;background:var(--fd);border:1px solid var(--bd);border-radius:10px;padding:10px 12px;resize:vertical;min-height:72px}' +
      '.link{display:block;background:none;border:0;padding:4px 0;margin-top:8px;font-size:13px;text-decoration:underline;text-underline-offset:3px;text-align:left}' +
      '.send{width:100%;margin-top:10px;background:var(--ac);color:var(--on);border:0;border-radius:10px;padding:10px;font-weight:500}.send:disabled{opacity:.45;cursor:default}' +
      '.fine{font-size:12px;color:var(--mu);margin-top:8px}.mu{color:var(--mu)}' +
      '.bar{position:fixed;z-index:2147483002;left:50%;bottom:calc(20px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);max-width:calc(100vw - 24px);background:var(--bg);border:1px solid var(--bd);border-radius:999px;padding:8px 8px 8px 18px;display:flex;gap:12px;align-items:center;box-shadow:0 10px 30px rgba(0,0,0,.25);font-size:14px}' +
      '.bar button{border:1px solid var(--bd);background:var(--fd);border-radius:999px;padding:5px 14px}' +
      '.hl{position:fixed;z-index:2147482999;pointer-events:none;border:2px solid var(--ac);border-radius:4px;background:rgba(125,141,255,.12)}' +
      '.help{margin:32px auto;max-width:720px;padding:0 20px}.box{background:var(--bg);border:1px solid var(--bd);border-radius:12px;padding:16px 18px;display:flex;gap:10px 12px;align-items:center;flex-wrap:wrap}' +
      '.box b{font-weight:500;margin-right:auto}.pill{border:1px solid var(--bd);background:var(--bg);border-radius:999px;padding:6px 18px}.pill[aria-pressed=true]{background:var(--ac);border-color:var(--ac);color:var(--on)}' +
      '.moreh{flex-basis:100%}.moreh label{display:block;font-size:13px;color:var(--mu);margin-bottom:6px}.moreh .send{width:auto;padding:8px 20px}' +
      '[hidden]{display:none!important}';
  }
  function host() { var h = d.createElement('div'); h.setAttribute('data-probe-ui', ''); return h; }
  function path() { var pv = P.pv(); return (pv && pv.path) || location.pathname; }

  /* ---- The feedback button and its panel ---- */
  var fabHost = null, root = null, picked = null, rating = 0, pagePath = '';
  function q(s) { return root.querySelector(s); }
  function buildButton() {
    fabHost = host(); root = fabHost.attachShadow({ mode: 'open' });
    root.innerHTML = '<style>' + css() + '</style><div class="r ' + cfg.pos + '">' +
      '<button class="fab" type="button" aria-expanded="false">' + esc(T.btn) + '</button>' +
      '<div class="panel" role="dialog" aria-label="' + esc(T.title) + '" hidden>' +
        '<button class="x" type="button" aria-label="' + esc(T.close) + '">×</button>' +
        '<form><h2>' + esc(T.title) + '</h2>' +
          '<div class="rate" role="group" aria-label="' + esc(T.title) + '">' + [1, 2, 3, 4, 5].map(function (n) { return '<button type="button" aria-pressed="false" aria-label="' + n + esc(T.of) + '">' + n + '</button>'; }).join('') + '</div>' +
          '<div class="ends"><span>' + esc(T.poor) + '</span><span>' + esc(T.great) + '</span></div>' +
          '<textarea maxlength="1000" rows="3" placeholder="' + esc(T.more) + '" aria-label="' + esc(T.more) + '"></textarea>' +
          '<button class="link" type="button" data-point>' + esc(T.point) + '</button>' +
          '<button class="send" type="submit" disabled>' + esc(T.send) + '</button>' +
          '<p class="fine">' + esc(T.fine) + '</p></form>' +
        '<div class="done" hidden><h2>' + esc(T.thanks) + '</h2><p class="mu">' + esc(T.thanksSub) + '</p></div>' +
      '</div>' +
      '<div class="bar" hidden><span>' + esc(T.pick) + '</span><button type="button" data-cancel>' + esc(T.cancel) + '</button></div><div class="hl" hidden></div></div>';
    d.body.appendChild(fabHost);
    q('.fab').addEventListener('click', function () { toggle(q('.panel').hidden); });
    q('.x').addEventListener('click', function () { toggle(false); });
    q('.rate').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      rating = +b.textContent;
      [].forEach.call(q('.rate').children, function (c) { c.setAttribute('aria-pressed', String(c === b)); });
      q('.send').disabled = false;
    });
    q('[data-point]').addEventListener('click', function () { if (picked) { picked = null; showPicked(); } else startPick(); });
    q('[data-cancel]').addEventListener('click', function () { endPick(null); });
    q('form').addEventListener('submit', function (e) {
      e.preventDefault(); if (!rating) return;
      var o = { kind: 'rate', id: rid(), p: pagePath, r: rating, c: q('textarea').value };
      if (picked) { o.s = picked.s; o.ei = picked.ei; o.lbl = picked.label; }
      send(o); mark('zf_fb:' + pagePath);
      q('form').hidden = true; q('.done').hidden = false;
      setTimeout(function () { toggle(false); q('.fab').hidden = true; }, 2000);
    });
    root.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !q('.panel').hidden) { e.stopPropagation(); toggle(false); } });
    d.addEventListener('pointerdown', function (e) { if (!P.picking && !q('.panel').hidden && e.target !== fabHost) toggle(false, true); }, true);
  }
  function toggle(open, quiet) {
    var p = q('.panel'); if (open === !p.hidden) return;
    if (open) { pagePath = path(); rating = 0; picked = null; showPicked(); q('form').reset(); q('form').hidden = false; q('.done').hidden = true; q('.send').disabled = true; [].forEach.call(q('.rate').children, function (c) { c.setAttribute('aria-pressed', 'false'); }); }
    p.hidden = !open; q('.fab').setAttribute('aria-expanded', String(open));
    if (open) q('.rate button').focus(); else if (!quiet && !q('.fab').hidden) q('.fab').focus();
  }
  function showPicked() { q('[data-point]').textContent = picked ? T.pointing + '“' + picked.label.slice(0, 40) + '” · ' + T.remove : T.point; }
  // What the pointed-at element is called in Probe: a few words of its own text, never anything typed into a field.
  function labelOf(el) {
    var t = el.tagName.toLowerCase();
    if (el.closest('[data-probe-mask],[data-ziffer-mask]')) return t;
    if (/^(input|textarea|select)$/.test(t)) return (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('name') || t).slice(0, 80);
    return ((el.getAttribute('aria-label') || el.getAttribute('alt') || el.textContent || '').replace(/\s+/g, ' ').trim() || t).slice(0, 80);
  }
  var hover = null;
  function onMove(e) {
    var t = e.target; if (!t || t.nodeType !== 1 || t === fabHost) { q('.hl').hidden = true; return; }
    hover = t; var r = t.getBoundingClientRect(), s = q('.hl').style;
    s.left = r.left + 'px'; s.top = r.top + 'px'; s.width = r.width + 'px'; s.height = r.height + 'px'; q('.hl').hidden = false;
  }
  function onPick(e) {
    if (e.target === fabHost) return; // the Cancel button
    e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    var t = e.target.nodeType === 1 ? e.target : hover; if (!t) return endPick(null);
    var a = P.at(t); endPick({ s: a.s, ei: a.ei, label: labelOf(t) });
  }
  function onPickKey(e) { if (e.key === 'Escape') endPick(null); }
  function startPick() {
    P.picking = 1; q('.panel').hidden = true; q('.fab').hidden = true; q('.bar').hidden = false;
    d.addEventListener('mousemove', onMove, true); d.addEventListener('click', onPick, true); d.addEventListener('keydown', onPickKey, true);
  }
  function endPick(got) {
    d.removeEventListener('mousemove', onMove, true); d.removeEventListener('click', onPick, true); d.removeEventListener('keydown', onPickKey, true);
    q('.bar').hidden = true; q('.hl').hidden = true; q('.fab').hidden = false; q('.panel').hidden = false;
    if (got) picked = got; showPicked(); q('[data-point]').focus();
    setTimeout(function () { P.picking = 0; }, 0);
  }

  /* ---- "Was this page helpful?" at the end of a page ---- */
  var helpHost = null;
  function helpHere(p) { return !cfg.pages || !cfg.pages.length || cfg.pages.some(function (x) { return p === x || p.indexOf(x.replace(/\/$/, '') + '/') === 0; }); }
  function buildHelp(p) {
    helpHost = host(); var sr = helpHost.attachShadow({ mode: 'open' }), fid = rid(), answer = null;
    sr.innerHTML = '<style>' + css() + '</style><div class="r help"><div class="box" role="group" aria-label="' + esc(T.help) + '"><b>' + esc(T.help) + '</b>' +
      '<button class="pill" type="button" data-v="1" aria-pressed="false">' + esc(T.yes) + '</button><button class="pill" type="button" data-v="0" aria-pressed="false">' + esc(T.no) + '</button>' +
      '<div class="moreh" hidden><label for="m"></label><textarea id="m" maxlength="1000" rows="2"></textarea><button class="send" type="button">' + esc(T.send) + '</button><p class="fine">' + esc(T.fine) + '</p></div></div></div>';
    var slot = d.querySelector('[data-probe-helpful]'), foot = d.querySelector('body > footer, footer, [role=contentinfo]'), main = d.querySelector('main, [role=main]');
    if (slot) slot.appendChild(helpHost); else if (foot && foot.parentNode) foot.parentNode.insertBefore(helpHost, foot); else (main || d.body).appendChild(helpHost);
    sr.querySelector('.box').addEventListener('click', function (e) {
      var b = e.target.closest('.pill'); if (!b) return;
      answer = +b.getAttribute('data-v');
      [].forEach.call(sr.querySelectorAll('.pill'), function (c) { c.setAttribute('aria-pressed', String(c === b)); });
      sr.querySelector('label').textContent = answer ? T.better : T.missing;
      sr.querySelector('.moreh').hidden = false;
      send({ kind: 'help', id: fid, p: p, h: answer }); mark('zf_fbh:' + p);
    });
    sr.querySelector('.send').addEventListener('click', function () {
      var c = sr.querySelector('textarea').value.trim();
      if (c) send({ kind: 'help', id: fid, p: p, h: answer, c: c });
      sr.querySelector('.box').innerHTML = '<b>' + esc(T.thanksHelp) + '</b>';
    });
  }

  // Runs now and again whenever the tracker sees a new page (single-page sites).
  function page() {
    var p = path();
    if (cfg.btn) { if (!fabHost) buildButton(); else toggle(false, true); q('.fab').hidden = !!seen('zf_fb:' + p); }
    if (helpHost) { if (helpHost.parentNode) helpHost.parentNode.removeChild(helpHost); helpHost = null; }
    if (cfg.help && helpHere(p) && !seen('zf_fbh:' + p)) buildHelp(p);
  }
  P.page = page;
  page();
})(window, document);
