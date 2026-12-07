/* GBB Scanner — تحليل شارت بالصورة (Google Gemini، مجاني)
   ملف مستقل: لا يغيّر app.js ولا engine.js. */
(function () {
  'use strict';

  const MODEL = 'gemini-2.5-flash';           // غيّره هنا إذا أردت موديل آخر
  const API_URL = 'https://generativelanguage.googleapis.com/v1beta/models/' + MODEL + ':generateContent';
  const KEY_LS = 'gbb_gemini_key_v1';
  const MAX_SIDE = 1568;

  const SYSTEM = [
    'You are a professional technical analyst. The user sends a screenshot of a price chart',
    '(default instrument: gold XAU/USD unless the image shows another symbol).',
    'Analyze market structure, trend, support/resistance, supply/demand zones, liquidity,',
    'candle patterns and any indicators visible in the image.',
    'Rules:',
    '- Read price levels ONLY from the chart price axis or labels. Never invent numbers.',
    '  If you cannot read the price axis reliably, set signal to "wait", all price fields to null, and explain.',
    '- signal is "buy", "sell" or "wait". Use "wait" when there is no clear, high-probability setup.',
    '- For buy: stop_loss < entry < tp1 < tp2 < tp3. For sell the reverse.',
    '  Place the stop beyond a logical invalidation level (swing or zone), not an arbitrary distance.',
    '- Respond with ONE JSON object only. No markdown, no code fences, no extra text:',
    '{"signal":"buy|sell|wait","timeframe":string|null,"entry":number|null,"stop_loss":number|null,',
    '"tp1":number|null,"tp2":number|null,"tp3":number|null,"confidence":0-100,',
    '"reasoning":"2-4 short sentences in Arabic","wait_for":"in Arabic: what must happen before entering (only if signal is wait), else null",',
    '"risks":"one short sentence in Arabic"}'
  ].join('\n');

  // ── pure helpers (also exported for testing) ─────────────────────────────
  function parseJSON(text) {
    if (!text) throw new Error('رد فارغ');
    let t = String(text).replace(/```json|```/gi, '').trim();
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('الرد ليس بصيغة صحيحة');
    return JSON.parse(t.slice(a, b + 1));
  }

  const n = (x) => (typeof x === 'number' && isFinite(x)) ? x : (x !== null && x !== '' && isFinite(parseFloat(x)) ? parseFloat(x) : null);

  // يتحقق من منطقية المستويات ويحسب نسبة العائد/المخاطرة
  function check(r) {
    const out = { signal: ['buy', 'sell', 'wait'].includes(r.signal) ? r.signal : 'wait',
      entry: n(r.entry), sl: n(r.stop_loss), tp1: n(r.tp1), tp2: n(r.tp2), tp3: n(r.tp3),
      conf: Math.max(0, Math.min(100, Math.round(n(r.confidence) || 0))),
      tf: r.timeframe || null, reasoning: r.reasoning || '', waitFor: r.wait_for || '', risks: r.risks || '',
      warn: '', rr: {} };
    if (out.signal === 'wait') return out;
    const { entry, sl } = out, tps = [out.tp1, out.tp2, out.tp3].filter(v => v !== null);
    if (entry === null || sl === null || !tps.length) {
      out.warn = 'الصورة لا تكفي لتحديد مستويات واضحة، فتم تحويل النتيجة إلى انتظار.';
      out.signal = 'wait'; return out;
    }
    const dir = out.signal === 'buy' ? 1 : -1;
    const okSL = dir * (entry - sl) > 0;
    const okTP = tps.every(v => dir * (v - entry) > 0);
    if (!okSL || !okTP) out.warn = 'المستويات المقترحة غير متسقة مع اتجاه الصفقة، لا تعتمد عليها.';
    const risk = Math.abs(entry - sl);
    if (risk > 0) ['tp1', 'tp2', 'tp3'].forEach(k => { if (out[k] !== null) out.rr[k] = Math.abs(out[k] - entry) / risk; });
    return out;
  }

  const api = { parseJSON, check };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;
  window.GBBVision = api;

  // ── UI ───────────────────────────────────────────────────────────────────
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (x) => (x === null || x === undefined) ? '—' : Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = (s) => `<span class="num">${s}</span>`;
  const V = { b64: null, busy: false };

  const css = document.createElement('style');
  css.textContent = `
    .vpick{width:100%;padding:16px;border:1.5px dashed var(--line);border-radius:12px;color:var(--muted);font-weight:600;margin:6px 0}
    #vPrev{width:100%;max-height:240px;object-fit:contain;border-radius:10px;margin:6px 0;display:none;background:var(--surface)}
    #vNote{direction:rtl;text-align:right}
    #vOut{margin-top:14px}
    #vOut .hero{margin:0 0 12px}
    .vwarn{background:rgba(255,176,32,.12);border:1px solid var(--form);border-radius:10px;padding:10px 12px;margin-bottom:12px;font-size:13px}
    .vtxt{color:var(--text);margin:6px 0 0;font-size:14px}
    .vtxt b{color:var(--muted);font-weight:600}
    .btns .save[disabled]{opacity:.55}
  `;
  document.head.appendChild(css);

  // header button
  const icons = document.querySelector('.icons');
  const btn = document.createElement('button');
  btn.className = 'ibtn'; btn.id = 'btnVision'; btn.setAttribute('aria-label', 'تحليل شارت بالصورة');
  btn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M3 8a2 2 0 0 1 2-2h2l1.5-2h7L17 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.5"/></svg>';
  if (icons) icons.insertBefore(btn, icons.firstChild);

  // sheet
  const sheet = document.createElement('div');
  sheet.className = 'sheet'; sheet.id = 'vsheet';
  sheet.innerHTML = `<div class="box">
    <h3>تحليل شارت بالصورة</h3>
    <h4>مفتاح Gemini API (مجاني)</h4>
    <div class="f"><label for="vKey">المفتاح</label><input type="password" id="vKey" placeholder="AIza..." autocomplete="off"></div>
    <div class="hint">يُحفظ على جهازك فقط. احصل عليه مجاناً من aistudio.google.com/apikey بحساب جوجل ودون بطاقة. للخطة المجانية حد يومي، وجوجل قد تستخدم البيانات المرسلة لتحسين خدماتها.</div>
    <h4>الصورة</h4>
    <input type="file" id="vFile" accept="image/*" hidden>
    <button class="vpick" id="vPick">اختيار صورة الشارت (لقطة شاشة)</button>
    <img id="vPrev" alt="">
    <div class="f"><label for="vNote">ملاحظة (اختياري)</label><input type="text" id="vNote" placeholder="مثال: فريم 15 دقيقة"></div>
    <div id="vOut"></div>
    <div class="btns"><button class="ghost" id="vClose">إغلاق</button><button class="save" id="vGo">تحليل</button></div>
  </div>`;
  document.body.appendChild(sheet);

  const open = () => { try { $('vKey').value = localStorage.getItem(KEY_LS) || ''; } catch (e) {} sheet.classList.add('open'); };
  const close = () => sheet.classList.remove('open');
  btn.onclick = open;
  $('vClose').onclick = close;
  sheet.addEventListener('click', (e) => { if (e.target === sheet) close(); });
  $('vPick').onclick = () => $('vFile').click();

  function loadImage(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file), im = new Image();
      im.onload = () => { URL.revokeObjectURL(url); res(im); };
      im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('تعذّر فتح الصورة')); };
      im.src = url;
    });
  }

  $('vFile').onchange = async (e) => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    try {
      const im = await loadImage(f);
      const k = Math.min(1, MAX_SIDE / Math.max(im.naturalWidth, im.naturalHeight));
      const w = Math.round(im.naturalWidth * k), h = Math.round(im.naturalHeight * k);
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(im, 0, 0, w, h);
      const url = cv.toDataURL('image/jpeg', 0.88);
      V.b64 = url.split(',')[1];
      $('vPrev').src = url; $('vPrev').style.display = 'block';
      $('vPick').textContent = 'تغيير الصورة';
      $('vOut').innerHTML = '';
    } catch (err) { $('vOut').innerHTML = `<div class="err">${esc(err.message)}</div>`; }
  };

  function show(r) {
    const cls = r.signal === 'buy' ? 'long' : r.signal === 'sell' ? 'short' : 'form';
    const big = r.signal === 'buy' ? 'شراء' : r.signal === 'sell' ? 'بيع' : 'انتظار';
    const rr = (k) => r.rr[k] ? ` <span style="color:var(--muted);font-size:12px">(${r.rr[k].toFixed(1)}R)</span>` : '';
    let h = r.warn ? `<div class="vwarn">${esc(r.warn)}</div>` : '';
    h += `<section class="hero ${cls}"><div class="big">${big}</div>
      <div class="sub">الثقة ${num(r.conf + '%')}${r.tf ? ' — الفريم ' + num(esc(r.tf)) : ''}</div></section>`;
    if (r.signal !== 'wait') {
      h += `<section class="panel"><h2>خطة الصفقة</h2><div class="lv">
        <span class="k">الدخول</span><span></span><span class="v">${num(fmt(r.entry))}</span>
        <span class="k" style="color:var(--short)">وقف الخسارة</span><span></span><span class="v">${num(fmt(r.sl))}</span>
        ${r.tp1 !== null ? `<span class="k" style="color:var(--long)">الهدف 1</span><span></span><span class="v">${num(fmt(r.tp1))}${rr('tp1')}</span>` : ''}
        ${r.tp2 !== null ? `<span class="k" style="color:var(--long)">الهدف 2</span><span></span><span class="v">${num(fmt(r.tp2))}${rr('tp2')}</span>` : ''}
        ${r.tp3 !== null ? `<span class="k" style="color:var(--long)">الهدف 3</span><span></span><span class="v">${num(fmt(r.tp3))}${rr('tp3')}</span>` : ''}
      </div></section>`;
    }
    h += `<section class="panel"><h2>التحليل</h2>
      ${r.reasoning ? `<p class="vtxt">${esc(r.reasoning)}</p>` : ''}
      ${r.signal === 'wait' && r.waitFor ? `<p class="vtxt"><b>ننتظر:</b> ${esc(r.waitFor)}</p>` : ''}
      ${r.risks ? `<p class="vtxt"><b>المخاطر:</b> ${esc(r.risks)}</p>` : ''}
    </section>
    <div class="note">تحليل آلي من صورة وقد يخطئ بقراءة الأسعار. تأكد من الأرقام على الشارت قبل أي قرار، وهو ليس نصيحة مالية.</div>`;
    $('vOut').innerHTML = h;
  }

  $('vGo').onclick = async () => {
    if (V.busy) return;
    const key = $('vKey').value.trim();
    if (!key) { $('vOut').innerHTML = '<div class="err">أدخل مفتاح Gemini API أولاً.</div>'; return; }
    if (!V.b64) { $('vOut').innerHTML = '<div class="err">اختر صورة الشارت أولاً.</div>'; return; }
    try { localStorage.setItem(KEY_LS, key); } catch (e) {}
    V.busy = true; const go = $('vGo'); go.disabled = true; go.textContent = 'جاري التحليل…';
    $('vOut').innerHTML = '<div class="loading" style="padding:20px 0">جاري تحليل الشارت…</div>';
    try {
      const note = $('vNote').value.trim();
      const res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM }] },
          contents: [{ role: 'user', parts: [
            { inlineData: { mimeType: 'image/jpeg', data: V.b64 } },
            { text: note ? 'حلّل هذا الشارت. ملاحظة من المستخدم: ' + note : 'حلّل هذا الشارت.' }
          ] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 8192 }
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const m = (data.error && data.error.message) || ('خطأ ' + res.status);
        throw new Error(/API key/i.test(m) || res.status === 403 ? 'المفتاح غير صحيح أو غير مفعّل'
          : res.status === 429 ? 'وصلت للحد المجاني (بالدقيقة أو باليوم)، حاول بعد قليل' : m);
      }
      if (data.promptFeedback && data.promptFeedback.blockReason) throw new Error('رفض النموذج تحليل هذه الصورة');
      const cand = (data.candidates || [])[0];
      const text = cand && cand.content ? (cand.content.parts || []).map(p => p.text || '').join('\n') : '';
      if (!text) throw new Error('لم يصل رد من النموذج، جرّب مرة ثانية');
      show(check(parseJSON(text)));
    } catch (err) {
      $('vOut').innerHTML = `<div class="err">${esc(err.message || err)}</div>`;
    }
    V.busy = false; go.disabled = false; go.textContent = 'تحليل';
  };
  // ── TradingView: شارت حي بالفريم الحالي ───────────────────────────────────
  const TV_SYMBOLS = [['OANDA:XAUUSD', 'OANDA'], ['TVC:GOLD', 'TVC']];
  const TV_INT = { '1m': '1', '5m': '5', '15m': '15', '30m': '30', '1h': '60', '4h': '240', '1d': 'D' };
  const tvState = { sym: TV_SYMBOLS[0][0] };

  const tcss = document.createElement('style');
  tcss.textContent = `
    #tvWrap{height:calc(88vh - 150px);min-height:340px;border-radius:10px;overflow:hidden;background:var(--surface)}
    .tvsyms{display:flex;gap:6px;margin:8px 0}
    .tvsyms button{flex:1;padding:8px 0;border-radius:8px;background:var(--surface);color:var(--muted);font-weight:600}
    .tvsyms button.on{background:var(--raised);color:var(--text)}
  `;
  document.head.appendChild(tcss);

  const tvBtn = document.createElement('button');
  tvBtn.className = 'ibtn'; tvBtn.id = 'btnTV'; tvBtn.setAttribute('aria-label', 'شارت TradingView');
  tvBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M7 3v3M7 15v3"/><rect x="5" y="6" width="4" height="9" rx="1"/><path d="M17 8v3M17 19v2"/><rect x="15" y="11" width="4" height="8" rx="1"/></svg>';
  if (icons) icons.insertBefore(tvBtn, icons.firstChild);

  const tvSheet = document.createElement('div');
  tvSheet.className = 'sheet'; tvSheet.id = 'tvsheet';
  tvSheet.innerHTML = `<div class="box">
    <h3>شارت TradingView <span id="tvTf" style="color:var(--muted);font-size:13px"></span></h3>
    <div class="tvsyms" id="tvSyms">${TV_SYMBOLS.map((x, i) => `<button data-s="${x[0]}" class="${i === 0 ? 'on' : ''}">${x[1]}</button>`).join('')}</div>
    <div id="tvWrap"></div>
    <div class="btns"><button class="ghost" id="tvClose">إغلاق</button></div>
  </div>`;
  document.body.appendChild(tvSheet);

  function curTf() {
    const on = document.querySelector('#tfSeg .on');
    return on ? on.dataset.v : '15m';
  }
  function mountTV() {
    const tf = curTf(), wrap = $('tvWrap');
    $('tvTf').textContent = '— ' + (on_label(tf));
    wrap.innerHTML = '';
    const c = document.createElement('div');
    c.className = 'tradingview-widget-container'; c.style.cssText = 'height:100%;width:100%';
    const w = document.createElement('div');
    w.className = 'tradingview-widget-container__widget'; w.style.cssText = 'height:100%;width:100%';
    c.appendChild(w);
    const sc = document.createElement('script');
    sc.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    sc.async = true;
    sc.onerror = () => { wrap.innerHTML = '<div class="err">تعذّر تحميل TradingView. تأكد من الإنترنت.</div>'; };
    sc.innerHTML = JSON.stringify({
      autosize: true, symbol: tvState.sym, interval: TV_INT[tf] || '15', timezone: 'Etc/UTC',
      theme: 'dark', style: '1', locale: 'en', backgroundColor: '#0D1B22',
      hide_side_toolbar: true, allow_symbol_change: false, save_image: false, calendar: false,
      support_host: 'https://www.tradingview.com'
    });
    c.appendChild(sc);
    wrap.appendChild(c);
  }
  function on_label(tf) { const b = document.querySelector('#tfSeg .on'); return b ? b.textContent : tf; }

  tvBtn.onclick = () => { tvSheet.classList.add('open'); mountTV(); };
  const tvClose = () => { tvSheet.classList.remove('open'); $('tvWrap').innerHTML = ''; };
  $('tvClose').onclick = tvClose;
  tvSheet.addEventListener('click', (e) => { if (e.target === tvSheet) tvClose(); });
  $('tvSyms').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    tvState.sym = b.dataset.s;
    [...$('tvSyms').children].forEach(x => x.classList.toggle('on', x === b));
    mountTV();
  });
})();
