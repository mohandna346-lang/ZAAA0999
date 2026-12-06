(function () {
  const { SETUPS, DEFAULTS } = window.GBB;
  const LS_KEY = 'gbb_settings_v1';
  const TF_MS = { '15m': 900000, '1h': 3600000, '4h': 14400000 };
  const TD_INT = { '15m': '15min', '1h': '1h', '4h': '4h' };

  const STRAT_KEY = 'gbb_strategy_v1';
  const S = { strat: loadStrat(), tf: '1h', settings: loadSettings(), candles: null, result: null, error: null,
    loading: false, noKey: false, live: null, view: { n: 90, off: 0 }, lastLoad: 0 };

  function loadStrat() {
    try { const v = localStorage.getItem(STRAT_KEY); return v === 'ict' ? 'ict' : 'scalp'; } catch (e) { return 'scalp'; }
  }
  function saveStrat() { try { localStorage.setItem(STRAT_KEY, S.strat); } catch (e) {} }

  function loadSettings() {
    try { return Object.assign({}, DEFAULTS, { twelveKey: '' }, JSON.parse(localStorage.getItem(LS_KEY) || '{}')); }
    catch (e) { return Object.assign({}, DEFAULTS, { twelveKey: '' }); }
  }
  function saveSettings() { try { localStorage.setItem(LS_KEY, JSON.stringify(S.settings)); } catch (e) {} }

  const $ = (id) => document.getElementById(id);
  const fmt = (x, d = 2) => (x === undefined || x === null || isNaN(x)) ? '—'
    : Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtTime = (t) => new Date(t).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const num = (s) => `<span class="num">${s}</span>`;

  // ── data ────────────────────────────────────────────────────────────────
  async function fetchGold(interval, key) {
    const url = `https://api.twelvedata.com/time_series?symbol=XAU/USD&interval=${TD_INT[interval]}` +
      `&outputsize=1000&timezone=UTC&order=ASC&apikey=${encodeURIComponent(key)}`;
    const r = await fetch(url);
    const j = await r.json();
    if (j.status === 'error' || !Array.isArray(j.values)) throw new Error(j.message || 'خطأ من Twelve Data');
    return j.values.map(v => ({
      t: Date.parse(v.datetime.length > 10 ? v.datetime.replace(' ', 'T') + 'Z' : v.datetime + 'T00:00:00Z'),
      o: +v.open, h: +v.high, l: +v.low, c: +v.close, v: v.volume !== undefined ? +v.volume : NaN
    })).sort((a, b) => a.t - b.t);
  }

  function analyze() {
    const c = S.candles;
    S.result = S.strat === 'ict' ? window.GBB.runICT(c, S.settings) : window.GBB.run(c, S.settings);
    S.result.fetchedAt = Date.now();
  }

  async function load() {
    if (S.loading) return;
    S.loading = true; S.error = null; S.noKey = false;
    $('btnRefresh').classList.add('spin');
    try {
      if (!S.settings.twelveKey) { S.noKey = true; S.result = null; throw new Error('NOKEY'); }
      const candles = await fetchGold(S.tf, S.settings.twelveKey.trim());
      // drop the candle that is still forming
      if (candles.length && candles[candles.length - 1].t + TF_MS[S.tf] > Date.now()) candles.pop();
      if (candles.length < 120) throw new Error('عدد الشموع غير كافٍ للتحليل');
      S.candles = candles; S.keyUsed = S.settings.twelveKey;
      analyze();
    } catch (e) {
      if (e.message !== 'NOKEY') { S.error = e.message || String(e); }
    }
    S.loading = false; S.lastLoad = Date.now();
    $('btnRefresh').classList.remove('spin');
    render();
  }

  // ── render ──────────────────────────────────────────────────────────────
  function verdict(r) {
    const t = r.openTrade;
    if (t) {
      const s = SETUPS[t.sid];
      return { cls: t.dir === 1 ? 'long' : 'short', big: t.dir === 1 ? 'صفقة شراء مفتوحة' : 'صفقة بيع مفتوحة',
        sub: `${s.name} — منذ ${r.n - 1 - t.openBar} شمعة` };
    }
    const live = r.states.map((s, i) => ({ s, i })).filter(x => x.s === 'long' || x.s === 'short');
    if (live.length) {
      const x = live[0];
      return { cls: x.s, big: x.s === 'long' ? 'إشارة شراء' : 'إشارة بيع', sub: `${SETUPS[x.i].name} على آخر شمعة مغلقة` };
    }
    const forming = r.states.map((s, i) => ({ s, i })).filter(x => x.s === 'forming');
    if (forming.length) return { cls: 'form', big: 'انتظار', sub: 'قيد التشكّل: ' + forming.map(x => SETUPS[x.i].name).join('، ') };
    return { cls: '', big: 'انتظار', sub: 'لا يوجد سيناريو نشط حالياً' };
  }

  const STATE_TXT = { long: 'شراء ▲', short: 'بيع ▼', forming: 'قيد التشكّل', dormant: '—', off: 'مغلق' };
  const STATE_CLS = { long: 'long', short: 'short', forming: 'form', dormant: 'dormant', off: 'off' };

  function render() {
    const m = $('main');
    let html = '';
    if (S.noKey) {
      html = `<div class="err">لعرض الذهب أضف مفتاح Twelve Data المجاني من الإعدادات.<br><button id="goSet">فتح الإعدادات</button></div>`;
    } else if (S.error) {
      html = `<div class="err">${S.error}<br><button id="retry">إعادة المحاولة</button></div>`;
    }
    const r = S.result;
    if (!r && !S.error && !S.noKey) html = `<div class="loading">جاري تحميل البيانات…</div>`;
    if (r && !S.noKey) {
      const ict = r.kind === 'ict';
      const v = ict ? verdictICT(r) : verdict(r);
      const dec = 2;
      html += `
      <section class="hero ${v.cls}">
        <div class="big">${v.big}</div>
        <div class="sub">${v.sub}</div>
        <div class="px">
          <span>السعر <b id="px">${num(fmt(r.lastClose, dec))}</b></span>
          <span>ATR <b>${num(fmt(r.atr, dec))}</b></span>
          ${ict ? '' : `<span>RSI <b>${num(fmt(r.rsi, 1))}</b></span>`}
        </div>
      </section>
      <section class="panel"><h2>الشارت <button class="gl" id="goLatest" hidden>الأحدث ◂</button></h2><canvas id="cv"></canvas><div class="note" style="padding:8px 0 0">اسحب للتنقل · بإصبعين للتكبير · نقرتان للرجوع لآخر شمعة</div></section>
      ${ict ? ictCard(r) + ictStatsCard(r) : tradeCard(r) + setupsCard(r)}
      <div class="note">آخر شمعة مغلقة: ${num(fmtTime(r.lastTime))} — يتحدّث تلقائياً كل 3 دقائق.<br>
      الأرقام تحليل آلي لاستراتيجية محددة وليست نصيحة مالية. النسب محسوبة على آخر ${r.n} شمعة فقط.${ict ? '' : ' «ستوب» تعني ضرب الوقف قبل الوصول إلى TP1.'}</div>`;
    }
    m.innerHTML = html;
    if (r && !S.noKey) { drawChart(r); bindChart(); }
    const g = $('goSet'); if (g) g.onclick = openSettings;
    const rt = $('retry'); if (rt) rt.onclick = load;
  }

  function tradeCard(r) {
    const t = r.openTrade || r.trades[r.trades.length - 1];
    if (!t) return `<section class="panel"><h2>آخر صفقة</h2><div class="note" style="padding:0">لم يظهر أي إشارة ضمن البيانات المحمّلة.</div></section>`;
    const s = SETUPS[t.sid];
    const dirTxt = t.dir === 1 ? 'شراء' : 'بيع';
    const dirCol = t.dir === 1 ? 'var(--long)' : 'var(--short)';
    const status = t.done
      ? `<span class="res" style="background:${t.result === 'TP3' ? 'var(--long)' : t.result === 'stop' ? 'var(--short)' : 'var(--entry)'}">${t.result === 'stop' ? 'ضرب الستوب' : t.result === 'TP3' ? 'وصل TP3' : 'انتهت المدة'}</span>`
      : `<span class="res" style="background:var(--form)">مفتوحة</span>`;
    const tick = (n) => t.stage >= n || (t.result === 'TP3') ? '<span class="tick">✓</span>' : '';
    return `<section class="panel">
      <h2>${t.done ? 'آخر صفقة' : 'الصفقة المفتوحة'}</h2>
      <div class="lv">
        <span class="k"><span class="dot" style="background:${dirCol}"></span>${dirTxt} — ${s.name}</span><span></span><span>${status}</span>
        <span class="k">وقت الدخول</span><span></span><span class="v">${num(fmtTime(t.openTime))}</span>
        <span class="k">الدخول</span><span></span><span class="v">${num(fmt(t.entry))}</span>
        <span class="k" style="color:var(--short)">وقف الخسارة</span><span></span><span class="v">${num(fmt(t.stop))}</span>
        <span class="k" style="color:var(--long)">TP1 (${S.settings.r1}R) ${tick(1)}</span><span></span><span class="v">${num(fmt(t.t1))}</span>
        <span class="k" style="color:var(--long)">TP2 (${S.settings.r2}R) ${tick(2)}</span><span></span><span class="v">${num(fmt(t.t2))}</span>
        <span class="k" style="color:var(--long)">TP3 (${S.settings.r3}R) ${t.result === 'TP3' ? '<span class="tick">✓</span>' : ''}</span><span></span><span class="v">${num(fmt(t.t3))}</span>
      </div></section>`;
  }

  function setupsCard(r) {
    const min = 10;
    const rows = SETUPS.map(s => {
      const st = r.states[s.id], c = r.counters[s.id];
      const pct = (x) => c.fired ? Math.round(100 * x / c.fired) + '%' : '—';
      const stats = c.fired
        ? `<span class="chips"><span>ظهر <b class="num">${c.fired}</b></span><span class="num">TP1 ${pct(c.t1)}</span><span class="num">TP3 ${pct(c.t3)}</span><span>ستوب <b class="num">${pct(c.stop)}</b></span>${c.fired < min ? '<span style="color:var(--form)">عينة صغيرة</span>' : ''}</span>`
        : 'لم يظهر ضمن البيانات المحمّلة';
      return `<div class="row ${st === 'off' ? 'dim' : ''}">
        <span class="nm">${s.name}</span><span class="pill ${STATE_CLS[st]}">${STATE_TXT[st]}</span>
        <span class="st">${st === 'off' ? 'مغلق من الإعدادات' : stats}</span></div>`;
    }).join('');
    const vwapNote = isNaN(r.vwap) ? '<div class="note" style="padding:8px 0 0">VWAP متوقف للذهب لأن مصدر البيانات لا يوفر حجم تداول (مثل المؤشر الأصلي).</div>' : '';
    return `<section class="panel"><h2>استراتيجية السكالب — السيناريوهات الستة</h2>${rows}${vwapNote}</section>`;
  }


  // ── ICT strategy views ──────────────────────────────────────────────────
  const ICT_STATUS = {
    pending: 'بانتظار الرجوع للدخول', open: 'الصفقة مفتوحة', tp: 'وصلت الهدف TP',
    stop: 'ضربت الستوب', missed: 'فاتت (الهدف قبل الدخول)', expired: 'انتهت صلاحيتها'
  };
  const ICT_COL = { pending: 'var(--form)', open: 'var(--form)', tp: 'var(--long)', stop: 'var(--short)', missed: 'var(--entry)', expired: 'var(--entry)' };

  function verdictICT(r) {
    const s = r.setups[r.setups.length - 1];
    if (s && (s.status === 'pending' || s.status === 'open')) {
      return { cls: s.dir === 1 ? 'long' : 'short', big: s.dir === 1 ? 'إعداد شراء ICT' : 'إعداد بيع ICT',
        sub: `${ICT_STATUS[s.status]} — جودة ${s.qual}/100` };
    }
    if (r.pending) {
      return { cls: 'form', big: 'سحب سيولة — بانتظار MSS',
        sub: `${r.pending.dir === 1 ? 'سحب قاع (شراء محتمل)' : 'سحب قمة (بيع محتمل)'} — منذ ${r.pending.waited} شمعة` };
    }
    return { cls: '', big: 'انتظار', sub: 'لا يوجد سحب سيولة نشط حالياً' };
  }

  function ictCard(r) {
    const t = r.setups[r.setups.length - 1];
    if (!t) return `<section class="panel"><h2>آخر إعداد ICT</h2><div class="note" style="padding:0">لم يظهر أي إعداد ضمن البيانات المحمّلة.</div></section>`;
    const dirCol = t.dir === 1 ? 'var(--long)' : 'var(--short)';
    const rr = S.settings.ictRR;
    return `<section class="panel">
      <h2>${t.status === 'pending' || t.status === 'open' ? 'الإعداد الحالي' : 'آخر إعداد'} — سحب سيولة ← MSS ← FVG</h2>
      <div class="lv">
        <span class="k"><span class="dot" style="background:${dirCol}"></span>${t.dir === 1 ? 'شراء' : 'بيع'} — جودة <span class="num">${t.qual}</span></span><span></span>
        <span><span class="res" style="background:${ICT_COL[t.status]}">${ICT_STATUS[t.status]}</span></span>
        <span class="k">وقت التأكيد</span><span></span><span class="v">${num(fmtTime(t.time))}</span>
        <span class="k">الدخول ${t.fvg ? '(حافة FVG)' : '(مستوى MSS)'}</span><span></span><span class="v">${num(fmt(t.entry))}</span>
        <span class="k" style="color:var(--short)">وقف الخسارة (خلف السحب)</span><span></span><span class="v">${num(fmt(t.sl))}</span>
        <span class="k" style="color:var(--long)">الهدف TP (${rr}R) ${t.status === 'tp' ? '<span class="tick">✓</span>' : ''}</span><span></span><span class="v">${num(fmt(t.tp))}</span>
        <span class="k">المخاطرة</span><span></span><span class="v">${num(fmt(Math.abs(t.entry - t.sl)))}</span>
      </div></section>`;
  }

  function ictStatsCard(r) {
    const st = r.stats, done = st.tp + st.stop;
    const wr = done ? Math.round(100 * st.tp / done) + '%' : '—';
    const rows = r.setups.slice(-5).reverse().map(s => `<div class="row">
      <span class="nm"><span class="dot" style="background:${s.dir === 1 ? 'var(--long)' : 'var(--short)'}"></span>${s.dir === 1 ? 'شراء' : 'بيع'} <span class="num">${fmt(s.entry)}</span> · جودة <span class="num">${s.qual}</span></span>
      <span class="pill form" style="color:${ICT_COL[s.status]}">${ICT_STATUS[s.status].split(' ').slice(0, 2).join(' ')}</span>
      <span class="st"><span class="num">${fmtTime(s.time)}</span></span></div>`).join('');
    return `<section class="panel"><h2>إحصائيات ICT على البيانات المحمّلة</h2>
      <div class="chips"><span>إعدادات <b class="num">${st.total}</b></span><span>وصلت الهدف <b class="num">${st.tp}</b></span>
      <span>ستوب <b class="num">${st.stop}</b></span><span>نسبة النجاح <b class="num">${wr}</b></span>
      ${done < 10 ? '<span style="color:var(--form)">عينة صغيرة</span>' : ''}</div>
      ${rows ? `<div style="margin-top:8px">${rows}</div>` : ''}</section>`;
  }

  // ── chart ───────────────────────────────────────────────────────────────
  function drawChart(r) {
    const cv = $('cv'); if (!cv) return;
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, Hh = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(Hh * dpr)) {
      cv.width = Math.round(W * dpr); cv.height = Math.round(Hh * dpr);
    }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, Hh);

    const all = r.candles.slice();
    if (S.live && S.live.t > all[all.length - 1].t) all.push(S.live);
    const N = all.length;
    const n = Math.max(20, Math.min(S.view.n, N, 400)); S.view.n = n;
    const off = Math.max(0, Math.min(S.view.off, N - n)); S.view.off = off;
    const end = N - off, start = end - n;

    let lo = Infinity, hi = -Infinity;
    for (let i = start; i < end; i++) { lo = Math.min(lo, all[i].l); hi = Math.max(hi, all[i].h); }
    const padR = 54, padT = 8, padB = 20, plotW = W - padR;
    const step = plotW / n;
    const x = (i) => ((i - start) + 0.5) * step;
    const pd = (hi - lo) * 0.06; lo -= pd; hi += pd;
    const y = (p) => padT + (hi - p) / (hi - lo) * (Hh - padT - padB);
    const bw = Math.max(1.5, step * 0.62);
    const css = (k) => getComputedStyle(document.documentElement).getPropertyValue(k).trim();
    const cLong = css('--long'), cShort = css('--short'), cLine = css('--line'), cMuted = css('--muted'), cEntry = css('--entry');

    // grid + price labels
    g.font = '11px system-ui'; g.fillStyle = cMuted; g.strokeStyle = cLine; g.lineWidth = 1; g.textAlign = 'left';
    for (let k = 0; k <= 4; k++) {
      const p = lo + (hi - lo) * k / 4, yy = y(p);
      g.globalAlpha = .5; g.beginPath(); g.moveTo(0, yy); g.lineTo(plotW, yy); g.stroke(); g.globalAlpha = 1;
      g.fillText(fmt(p, p > 1000 ? 0 : 2), plotW + 6, yy + 4);
    }
    // time labels
    g.font = '10px system-ui';
    for (let k = 0; k < 3; k++) {
      const idx = start + Math.round((n - 1) * k / 2);
      g.textAlign = k === 0 ? 'left' : k === 2 ? 'right' : 'center';
      const dt = new Date(all[idx].t), z = (v) => String(v).padStart(2, '0');
      const lbl = z(dt.getDate()) + '/' + z(dt.getMonth() + 1) + ' ' + z(dt.getHours()) + ':' + z(dt.getMinutes());
      g.fillText(lbl, k === 0 ? 2 : k === 2 ? plotW - 2 : x(idx), Hh - 5);
    }
    g.textAlign = 'left';

    g.save(); g.beginPath(); g.rect(0, 0, plotW, Hh - padB); g.clip();

    const isIct = r.kind === 'ict';
    const cAmber = '#FFB020';
    if (isIct) {
      r.setups.slice(-4).forEach(t => {
        const endBar = t.closeBar !== null ? t.closeBar : N - 1;
        if (t.mssBar >= end || endBar < start) return;
        const col = t.dir === 1 ? cLong : cShort;
        const x1 = x(t.mssBar), x2 = t.closeBar !== null ? x(t.closeBar) : x(N - 1) + step * 6;
        const live = t.status === 'pending' || t.status === 'open';
        g.globalAlpha = live ? 1 : .55;
        // risk / reward zones
        g.fillStyle = cShort; g.globalAlpha = live ? .16 : .07;
        g.fillRect(x1, Math.min(y(t.entry), y(t.sl)), x2 - x1, Math.abs(y(t.entry) - y(t.sl)));
        g.fillStyle = cLong; g.globalAlpha = live ? .14 : .06;
        g.fillRect(x1, Math.min(y(t.entry), y(t.tp)), x2 - x1, Math.abs(y(t.entry) - y(t.tp)));
        // FVG zone
        if (t.fvg) {
          g.fillStyle = col; g.globalAlpha = live ? .32 : .15;
          g.fillRect(x(t.fvg.bar), Math.min(y(t.fvg.t), y(t.fvg.b)), x2 - x(t.fvg.bar), Math.max(1.5, Math.abs(y(t.fvg.t) - y(t.fvg.b))));
        }
        g.globalAlpha = live ? 1 : .6;
        // swept level (dotted amber) and MSS line
        g.setLineDash([2, 3]); g.strokeStyle = cAmber; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(x(t.sweepBar), y(t.sweptLvl)); g.lineTo(x(t.mssBar), y(t.sweptLvl)); g.stroke();
        g.setLineDash([]); g.strokeStyle = col; g.lineWidth = 2;
        g.beginPath(); g.moveTo(x(t.mssLevBar), y(t.mssLevel)); g.lineTo(x(t.mssBar), y(t.mssLevel)); g.stroke();
        // entry / TP / SL lines
        g.strokeStyle = cEntry; g.lineWidth = 1.5; g.setLineDash([5, 3]);
        g.beginPath(); g.moveTo(x1, y(t.entry)); g.lineTo(x2, y(t.entry)); g.stroke();
        g.strokeStyle = cLong; g.lineWidth = 1;
        g.beginPath(); g.moveTo(x1, y(t.tp)); g.lineTo(x2, y(t.tp)); g.stroke();
        g.strokeStyle = cShort;
        g.beginPath(); g.moveTo(x1, y(t.sl)); g.lineTo(x2, y(t.sl)); g.stroke();
        g.setLineDash([]);
        // tags
        g.font = 'bold 10px system-ui'; g.textAlign = 'center';
        const tag = (txt, cx, cy, bg) => {
          const w = g.measureText(txt).width + 8;
          g.fillStyle = bg; g.fillRect(cx - w / 2, cy - 7, w, 14);
          g.fillStyle = '#0B0F14'; g.fillText(txt, cx, cy + 3.5);
        };
        tag('SWEEP', x(t.sweepBar), t.dir === 1 ? y(t.sweepExt) + 14 : y(t.sweepExt) - 14, cAmber);
        tag('MSS', (x(t.mssLevBar) + x(t.mssBar)) / 2, y(t.mssLevel) + (t.dir === 1 ? -9 : 9), col);
        g.textAlign = 'left'; g.globalAlpha = 1;
      });
    }
    // trade zones
    if (!isIct) r.trades.forEach(t => {
      if (t.openBar >= end || (t.closeBar !== null && t.closeBar < start)) return;
      const x1 = x(t.openBar), x2 = t.closeBar === null ? x(N - 1) + step * 6 : x(t.closeBar);
      g.fillStyle = cShort; g.globalAlpha = t.done ? .08 : .2;
      g.fillRect(x1, Math.min(y(t.entry), y(t.stop)), x2 - x1, Math.abs(y(t.entry) - y(t.stop)));
      g.fillStyle = cLong; g.globalAlpha = t.done ? .06 : .13;
      g.fillRect(x1, Math.min(y(t.entry), y(t.t3)), x2 - x1, Math.abs(y(t.entry) - y(t.t3)));
      g.globalAlpha = t.done ? .5 : 1;
      g.strokeStyle = cEntry; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(x1, y(t.entry)); g.lineTo(x2, y(t.entry)); g.stroke();
      g.setLineDash([4, 3]); g.strokeStyle = cLong; g.lineWidth = 1;
      [t.t1, t.t2, t.t3].forEach(p => { g.beginPath(); g.moveTo(x1, y(p)); g.lineTo(x2, y(p)); g.stroke(); });
      g.setLineDash([]); g.globalAlpha = 1;
    });

    // EMAs
    if (!isIct) [[r.ema9Arr, '#5CC8FF'], [r.ema21Arr, '#FFB020'], [r.ema50Arr, '#B28CFF']].forEach(([arr, col]) => {
      g.strokeStyle = col; g.lineWidth = 1.2; g.globalAlpha = .85; g.beginPath();
      let on = false;
      for (let i = start; i < Math.min(end, r.n); i++) {
        if (isNaN(arr[i])) continue;
        if (!on) { g.moveTo(x(i), y(arr[i])); on = true; } else g.lineTo(x(i), y(arr[i]));
      }
      g.stroke(); g.globalAlpha = 1;
    });

    // candles
    for (let i = start; i < end; i++) {
      const c = all[i], col = c.c >= c.o ? cLong : cShort;
      g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x(i), y(c.h)); g.lineTo(x(i), y(c.l)); g.stroke();
      g.fillRect(x(i) - bw / 2, y(Math.max(c.o, c.c)), bw, Math.max(1, Math.abs(y(c.o) - y(c.c))));
    }

    // entry markers
    if (!isIct) r.trades.forEach(t => {
      if (t.openBar < start || t.openBar >= end) return;
      const cx = x(t.openBar), c = all[t.openBar];
      g.fillStyle = t.dir === 1 ? cLong : cShort; g.beginPath();
      if (t.dir === 1) { const yy = y(c.l) + 5; g.moveTo(cx, yy); g.lineTo(cx - 5, yy + 9); g.lineTo(cx + 5, yy + 9); }
      else { const yy = y(c.h) - 5; g.moveTo(cx, yy); g.lineTo(cx - 5, yy - 9); g.lineTo(cx + 5, yy - 9); }
      g.closePath(); g.fill();
    });

    // last price line
    const lp = all[N - 1].c, ly = y(lp);
    if (ly > padT && ly < Hh - padB) {
      g.setLineDash([2, 3]); g.strokeStyle = '#E8F0F3'; g.globalAlpha = .55; g.lineWidth = 1;
      g.beginPath(); g.moveTo(0, ly); g.lineTo(plotW, ly); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    }
    g.restore();
    if (ly > padT && ly < Hh - padB) {
      g.fillStyle = '#E8F0F3'; g.fillRect(plotW, ly - 9, padR, 18);
      g.fillStyle = '#0D1B22'; g.font = '11px system-ui'; g.textAlign = 'left';
      g.fillText(fmt(lp, lp > 1000 ? 1 : 2), plotW + 4, ly + 4);
    }
    const gl = $('goLatest'); if (gl) gl.hidden = off === 0;
  }

  let chartRaf = 0;
  function redraw() {
    if (chartRaf) return;
    chartRaf = requestAnimationFrame(() => { chartRaf = 0; if (S.result && !S.noKey) drawChart(S.result); });
  }

  function bindChart() {
    const cv = $('cv'); if (!cv) return;
    cv.style.touchAction = 'none';
    const pts = new Map();
    let startX = 0, startOff = 0, startDist = 0, startN = 0, moved = false, lastTap = 0;
    const plotW = () => cv.clientWidth - 54;
    cv.onpointerdown = (e) => {
      cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, e); moved = false;
      if (pts.size === 1) { startX = e.clientX; startOff = S.view.off; }
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        startDist = Math.max(10, Math.abs(a.clientX - b.clientX)); startN = S.view.n; moved = true;
      }
    };
    cv.onpointermove = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, e);
      if (pts.size === 1) {
        const dx = e.clientX - startX;
        if (Math.abs(dx) > 4) moved = true;
        S.view.off = Math.round(startOff + dx / (plotW() / S.view.n));
      } else if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.max(10, Math.abs(a.clientX - b.clientX));
        S.view.n = Math.round(startN * startDist / d);
      }
      redraw();
    };
    const up = (e) => {
      pts.delete(e.pointerId);
      if (pts.size === 1) { const [p] = [...pts.values()]; startX = p.clientX; startOff = S.view.off; }
      if (pts.size === 0 && !moved) {
        const now = Date.now();
        if (now - lastTap < 300) { S.view.n = 90; S.view.off = 0; redraw(); }
        lastTap = now;
      }
    };
    cv.onpointerup = up; cv.onpointercancel = up;
    const gl = $('goLatest'); if (gl) gl.onclick = () => { S.view.off = 0; redraw(); };
  }

  // ── settings ────────────────────────────────────────────────────────────
  function openSettings() {
    const s = S.settings;
    const numF = (id, label, val, step = 'any', hint = '') =>
      `<div class="f"><label for="${id}">${label}</label><input type="number" inputmode="decimal" step="${step}" id="${id}" value="${val}"></div>${hint ? `<div class="hint">${hint}</div>` : ''}`;
    const chk = SETUPS.map(x => `<div class="f"><label for="c_${x.key}">${x.name}</label><input type="checkbox" id="c_${x.key}" ${s[x.key] ? 'checked' : ''}></div>`).join('');
    $('sheetBox').innerHTML = `
      <h3>الإعدادات</h3>
      <h4>بيانات الذهب (XAU/USD)</h4>
      <div class="f"><label for="twKey">مفتاح Twelve Data</label><input type="text" id="twKey" value="${s.twelveKey || ''}" placeholder="API key" autocomplete="off"></div>
      <div class="hint">مجاني من twelvedata.com — مطلوب لتحميل بيانات الذهب.</div>
      <h4>استراتيجية ICT</h4>
      ${numF('ictPivLen', 'طول سوينغ السيولة', s.ictPivLen, '1', 'أعلى = سيولة رئيسية فقط.')}
      ${numF('ictIntLen', 'طول الهيكل الداخلي', s.ictIntLen, '1')}
      ${numF('ictMaxWait', 'أقصى شموع من السحب إلى MSS', s.ictMaxWait, '1')}
      ${numF('ictRR', 'الهدف (R)', s.ictRR, '0.5')}
      ${numF('ictMinRisk', 'أقل مسافة ستوب (× ATR)', s.ictMinRisk, '0.05')}
      ${numF('ictMinQual', 'إخفاء الإعدادات الأقل جودة من', s.ictMinQual, '1')}
      <h4>استراتيجية السكالب — السيناريوهات</h4>${chk}
      <h4>السكالب — خطة الصفقة</h4>
      ${numF('stopAtr', 'الستوب (× ATR)', s.stopAtr, '0.1')}
      ${numF('r1', 'TP1 (R)', s.r1, '0.1')}${numF('r2', 'TP2 (R)', s.r2, '0.1')}${numF('r3', 'TP3 (R)', s.r3, '0.1')}
      ${numF('maxBars', 'إلغاء بعد (شمعة)', s.maxBars, '1')}
      ${numF('maxOpen', 'أقصى صفقات متزامنة', s.maxOpen, '1')}
      ${numF('reentry', 'انتظار بعد الإغلاق (شمعة)', s.reentry, '1')}
      <div class="f"><label for="oneWay">منع الصفقات المعاكسة</label><input type="checkbox" id="oneWay" ${s.oneWay ? 'checked' : ''}></div>
      <h4>السكالب — فلاتر</h4>
      ${numF('volMult', 'الحجم ≥ × متوسط 20', s.volMult, '0.1', 'يؤثر على VWAP وEMA وSweep. صفر يلغي الفلتر.')}
      <h4>Opening range</h4>
      <div class="f"><label for="orSession">الجلسة</label>
        <select id="orSession">
          <option value="NY" ${s.orSession === 'NY' ? 'selected' : ''}>نيويورك 09:30</option>
          <option value="LONDON" ${s.orSession === 'LONDON' ? 'selected' : ''}>لندن 08:00</option>
          <option value="UTC" ${s.orSession === 'UTC' ? 'selected' : ''}>بداية يوم UTC</option>
        </select></div>
      ${numF('orMin', 'طول النطاق (دقيقة)', s.orMin, '1')}
      <div class="btns"><button class="ghost" id="rst">القيم الافتراضية</button><button class="save" id="sv">حفظ</button></div>`;
    $('sheet').classList.add('open');
    $('sv').onclick = saveFromForm;
    $('rst').onclick = () => { S.settings = Object.assign({}, DEFAULTS, { twelveKey: S.settings.twelveKey }); saveSettings(); closeSettings(); if (S.candles) { analyze(); render(); } else load(); };
  }
  function closeSettings() { $('sheet').classList.remove('open'); }
  function saveFromForm() {
    const s = S.settings, val = (id) => $(id).value;
    s.twelveKey = val('twKey').trim();
    SETUPS.forEach(x => { s[x.key] = $('c_' + x.key).checked; });
    ['stopAtr', 'r1', 'r2', 'r3', 'maxBars', 'maxOpen', 'reentry', 'volMult', 'orMin',
      'ictPivLen', 'ictIntLen', 'ictMaxWait', 'ictRR', 'ictMinRisk', 'ictMinQual'].forEach(id => {
      const v = parseFloat(val(id)); if (!isNaN(v)) s[id] = v;
    });
    s.maxBars = Math.max(5, Math.round(s.maxBars)); s.maxOpen = Math.max(1, Math.round(s.maxOpen));
    s.ictPivLen = Math.max(2, Math.round(s.ictPivLen)); s.ictIntLen = Math.max(1, Math.round(s.ictIntLen));
    s.ictMaxWait = Math.max(3, Math.round(s.ictMaxWait)); s.ictRR = Math.max(0.5, s.ictRR);
    s.ictMinRisk = Math.max(0, s.ictMinRisk); s.ictMinQual = Math.max(0, Math.min(90, Math.round(s.ictMinQual)));
    s.reentry = Math.max(0, Math.round(s.reentry)); s.orMin = Math.max(1, Math.round(s.orMin));
    s.oneWay = $('oneWay').checked; s.orSession = val('orSession');
    saveSettings(); closeSettings();
    if (S.candles && S.settings.twelveKey === S.keyUsed) { analyze(); render(); } else load();
  }

  // ── wiring ──────────────────────────────────────────────────────────────
  function seg(id, key) {
    $(id).addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      S[key] = b.dataset.v;
      [...$(id).children].forEach(x => x.classList.toggle('on', x === b));
      S.view = { n: 90, off: 0 };
      if (key === 'strat') {
        saveStrat();
        if (S.candles) { analyze(); render(); } else { S.result = null; render(); load(); }
      } else {
        S.candles = null; S.result = null; render(); load();   // new timeframe → new data
      }
    });
  }
  seg('stratSeg', 'strat'); seg('tfSeg', 'tf');
  [...$('stratSeg').children].forEach(x => x.classList.toggle('on', x.dataset.v === S.strat));
  $('btnRefresh').onclick = load;
  $('btnSettings').onclick = openSettings;
  $('sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSettings(); });
  window.addEventListener('resize', redraw);
  // the free gold API has a daily request cap, so refresh every 3 minutes at most
  setInterval(() => {
    if (document.hidden) return;
    if (Date.now() - S.lastLoad >= 180000) load();
  }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - S.lastLoad >= 180000) load(); });
  load();
})();
