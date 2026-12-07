(function () {
  const { SETUPS, DEFAULTS } = window.GBB;
  const LS_KEY = 'gbb_settings_v1';
  const TF_MS = { '1m': 60000, '5m': 300000, '15m': 900000, '30m': 1800000, '1h': 3600000, '4h': 14400000, '1d': 86400000 };
  const TD_INT = { '1m': '1min', '5m': '5min', '15m': '15min', '30m': '30min', '1h': '1h', '4h': '4h', '1d': '1day' };
  // كل استراتيجية لها فريمات خاصة بها فقط
  const TF_SETS = { scalp: ['1m', '5m', '15m', '30m', '1h'], ict: ['4h', '1d'], ob: ['4h', '1d'] };
  const TF_DEFAULT = { scalp: '15m', ict: '4h', ob: '4h' };
  const TF_LABEL = { '1m': '1 د', '5m': '5 د', '15m': '15 د', '30m': '30 د', '1h': 'ساعة', '4h': '4 ساعات', '1d': 'يومي' };
  const TF_KEY = 'gbb_tf_v1';
  const MODE_KEY = 'gbb_chartmode_v1';

  const STRAT_KEY = 'gbb_strategy_v1';
  const SYMS = {
    XAU: { name: 'الذهب XAU/USD', short: 'الذهب', dec: 2, bn: 'PAXGUSDT', yh: 'GC=F', td: 'XAU/USD', order: ['bn', 'yh'] },
    BTC: { name: 'Bitcoin BTC/USD', short: 'BTC', dec: 2, bn: 'BTCUSDT', yh: 'BTC-USD', td: 'BTC/USD', order: ['bn', 'yh'] },
    EUR: { name: 'EUR/USD', short: 'EUR/USD', dec: 5, bn: 'EURUSDT', yh: 'EURUSD=X', td: 'EUR/USD', order: ['yh', 'bn'] },
    GBP: { name: 'GBP/USD', short: 'GBP/USD', dec: 5, bn: 'GBPUSDT', yh: 'GBPUSD=X', td: 'GBP/USD', order: ['yh', 'bn'] }
  };
  const SYM_KEY = 'gbb_sym_v1';
  function loadSym() { try { const v = localStorage.getItem(SYM_KEY); return SYMS[v] ? v : 'XAU'; } catch (e) { return 'XAU'; } }

  const S = { strat: loadStrat(), tf: '15m', settings: loadSettings(), candles: null, result: null, error: null,
    loading: false, noKey: false, live: null, view: { n: 90, off: 0 }, lastLoad: 0 };
  S.tfBy = loadTfBy();
  S.tf = S.tfBy[S.strat];
  S.sym = loadSym(); S.dec = SYMS[S.sym].dec; S.scan = null; S.cache = {};

  function loadStrat() {
    try { const v = localStorage.getItem(STRAT_KEY); return v === 'ict' || v === 'ob' ? v : 'scalp'; } catch (e) { return 'scalp'; }
  }
  function saveStrat() { try { localStorage.setItem(STRAT_KEY, S.strat); } catch (e) {} }
  function loadTfBy() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(TF_KEY) || '{}') || {}; } catch (e) {}
    const out = {};
    Object.keys(TF_SETS).forEach(k => { out[k] = TF_SETS[k].includes(saved[k]) ? saved[k] : TF_DEFAULT[k]; });
    return out;
  }
  function saveTfBy() { try { localStorage.setItem(TF_KEY, JSON.stringify(S.tfBy)); } catch (e) {} }
  function buildTfSeg() {
    $('tfSeg').innerHTML = TF_SETS[S.strat].map(v =>
      `<button data-v="${v}" class="${v === S.tf ? 'on' : ''}">${TF_LABEL[v]}</button>`).join('');
  }

  function loadSettings() {
    try { return Object.assign({}, DEFAULTS, { twelveKey: '' }, JSON.parse(localStorage.getItem(LS_KEY) || '{}')); }
    catch (e) { return Object.assign({}, DEFAULTS, { twelveKey: '' }); }
  }
  function saveSettings() { try { localStorage.setItem(LS_KEY, JSON.stringify(S.settings)); } catch (e) {} }

  const $ = (id) => document.getElementById(id);
  const fmt = (x, d = S.dec) => (x === undefined || x === null || isNaN(x)) ? '—'
    : Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtTime = (t) => new Date(t).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const num = (s) => `<span class="num">${s}</span>`;

  // ── الأزواج ─────────────────────────────────────────────────────────────
  const TF_FULL = { '1m': 'فريم 1 دقيقة', '5m': 'فريم 5 دقائق', '15m': 'فريم 15 دقيقة', '30m': 'فريم 30 دقيقة', '1h': 'فريم ساعة', '4h': 'فريم 4 ساعات', '1d': 'فريم يومي' };
  const STRAT_NAME = { scalp: 'السكالب', ict: 'ICT', ob: 'OB' };
  const esc = (x) => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ── data (كلها مجانية وبدون مفتاح: Binance و Yahoo) ──────────────────────────
  // Yahoo has no 4h interval, so 4h candles are built from hourly ones.
  const Y_CFG = { '1m': ['1m', '5d'], '5m': ['5m', '30d'], '15m': ['15m', '30d'], '30m': ['30m', '60d'],
    '1h': ['60m', '60d'], '4h': ['60m', '180d'], '1d': ['1d', '2y'] };
  async function fetchYahoo(sym, tf) {
    const [iv, range] = Y_CFG[tf];
    let lastErr = 'تعذّر تحميل البيانات — تأكد من الإنترنت';
    for (const h of ['query1', 'query2']) {
      try {
        const url = `https://${h}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(SYMS[sym].yh)}?interval=${iv}&range=${range}&includePrePost=false`;
        const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36', 'Accept': 'application/json' } });
        const j = typeof r.json === 'function' ? await r.json() : r.data;
        const res = j && j.chart && j.chart.result && j.chart.result[0];
        if (!res || !res.timestamp) { if (j && j.chart && j.chart.error) lastErr = j.chart.error.description || lastErr; continue; }
        const q = res.indicators.quote[0], out = [];
        for (let i = 0; i < res.timestamp.length; i++) {
          if (q.open[i] == null || q.high[i] == null || q.low[i] == null || q.close[i] == null) continue;
          out.push({ t: res.timestamp[i] * 1000, o: +q.open[i], h: +q.high[i], l: +q.low[i], c: +q.close[i], v: q.volume && q.volume[i] ? +q.volume[i] : NaN });
        }
        if (!out.length) continue;
        return tf === '4h' ? aggregate(out, 14400000) : out;
      } catch (e) { lastErr = 'تعذّر الاتصال بمصدر البيانات — تأكد من الإنترنت'; }
    }
    throw new Error(lastErr);
  }

  const BN_INT = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '4h': '4h', '1d': '1d' };
  const BN_HOSTS = ['https://api.binance.com', 'https://api1.binance.com', 'https://api2.binance.com', 'https://data-api.binance.vision'];
  async function fetchBinance(sym, tf) {
    let lastErr = 'تعذّر الاتصال بـ Binance';
    for (const h of BN_HOSTS) {
      try {
        const r = await fetch(`${h}/api/v3/klines?symbol=${SYMS[sym].bn}&interval=${BN_INT[tf]}&limit=1000`);
        const j = typeof r.json === 'function' ? await r.json() : r.data;
        if (!Array.isArray(j) || !j.length) { if (j && j.msg) lastErr = j.msg; continue; }
        return j.map(k => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }));
      } catch (e) { /* جرّب المضيف التالي */ }
    }
    throw new Error(lastErr);
  }

  function aggregate(c, size) {
    const out = []; let cur = null;
    for (const k of c) {
      const b = Math.floor(k.t / size) * size;
      if (!cur || cur.t !== b) { cur = { t: b, o: k.o, h: k.h, l: k.l, c: k.c, v: isNaN(k.v) ? 0 : k.v }; out.push(cur); }
      else { cur.h = Math.max(cur.h, k.h); cur.l = Math.min(cur.l, k.l); cur.c = k.c; cur.v += isNaN(k.v) ? 0 : k.v; }
    }
    return out;
  }

  // احتياط اختياري فقط (إذا أدخلت مفتاح Twelve Data وفشلت المصادر المجانية)
  async function fetchTwelve(sym, interval, key) {
    const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(SYMS[sym].td)}&interval=${TD_INT[interval]}` +
      `&outputsize=1000&timezone=UTC&order=ASC&apikey=${encodeURIComponent(key)}`;
    const r = await fetch(url);
    const j = typeof r.json === 'function' ? await r.json() : r.data;
    if (!j || j.status === 'error' || !Array.isArray(j.values)) throw new Error((j && j.message) || 'خطأ من Twelve Data');
    return j.values.map(v => ({
      t: Date.parse(v.datetime.length > 10 ? v.datetime.replace(' ', 'T') + 'Z' : v.datetime + 'T00:00:00Z'),
      o: +v.open, h: +v.high, l: +v.low, c: +v.close, v: v.volume !== undefined ? +v.volume : NaN
    })).sort((a, b) => a.t - b.t);
  }

  async function getCandles(sym, tf) {
    const fns = { bn: fetchBinance, yh: fetchYahoo };
    let lastErr = null;
    for (const k of SYMS[sym].order) {
      try { return { candles: await fns[k](sym, tf), source: k }; } catch (e) { lastErr = e; }
    }
    const key = (S.settings.twelveKey || '').trim();
    if (key) { try { return { candles: await fetchTwelve(sym, tf, key), source: 'td' }; } catch (e) { lastErr = e; } }
    throw lastErr || new Error('تعذّر تحميل البيانات');
  }

  // ── الفحص: كل فريمات الاستراتيجية المختارة على الزوج المختار ───────────────────
  function runStrategy(c, strat) {
    const r = strat === 'ict' ? window.GBB.runICT(c, S.settings) : strat === 'ob' ? window.GBB.runOB(c, S.settings) : window.GBB.run(c, S.settings);
    r.fetchedAt = Date.now();
    return r;
  }

  // يحوّل نتيجة أي استراتيجية إلى صفقة نشطة موحّدة، أو null إذا لا توجد
  function activeTrade(r, strat) {
    if (strat === 'scalp') {
      const t = r.openTrade; if (!t) return null;
      return { dir: t.dir, name: SETUPS[t.sid].name, entry: t.entry, sl: t.stop,
        tps: [[`TP1 (${S.settings.r1}R)`, t.t1, t.stage >= 1], [`TP2 (${S.settings.r2}R)`, t.t2, t.stage >= 2], [`TP3 (${S.settings.r3}R)`, t.t3, false]],
        time: t.openTime, age: r.n - 1 - t.openBar, status: 'مفتوحة', statusCol: 'var(--form)' };
    }
    if (strat === 'ict') {
      const t = r.setups[r.setups.length - 1];
      if (!t || !(t.status === 'pending' || t.status === 'open')) return null;
      return { dir: t.dir, name: `ICT — جودة ${t.qual}/100`, entry: t.entry, sl: t.sl,
        tps: [[`الهدف (${S.settings.ictRR}R)`, t.tp, false]],
        time: t.time, status: ICT_STATUS[t.status], statusCol: ICT_COL[t.status] };
    }
    const t = r.trades[r.trades.length - 1];
    if (!t || t.done) return null;
    const st = obResult(t);
    return { dir: t.dir, name: t.dir === 1 ? 'OB — منطقة طلب' : 'OB — منطقة عرض', entry: t.entry, sl: t.sl,
      tps: [[`TP1 (${S.settings.obTp1}×ATR)`, t.tp1, t.stage >= 1], [`TP2 (${S.settings.obTp2}×ATR)`, t.tp2, t.stage >= 2]],
      time: t.time, age: r.n - 1 - t.bar, status: st.txt, statusCol: st.col };
  }

  function buildRow(tf, candles, source, strat) {
    const r = runStrategy(candles, strat);
    return { tf, source, r, trade: activeTrade(r, strat) };
  }

  async function load() {
    if (S.loading) return;
    S.loading = true; S.error = null;
    $('btnRefresh').classList.add('spin');
    const sym = S.sym, strat = S.strat;
    const rows = await Promise.all(TF_SETS[strat].map(async (tf) => {
      try {
        const { candles, source } = await getCandles(sym, tf);
        // drop the candle that is still forming
        if (candles.length && candles[candles.length - 1].t + TF_MS[tf] > Date.now()) candles.pop();
        if (candles.length < 120) throw new Error('عدد الشموع غير كافٍ للتحليل');
        S.cache[sym + '|' + tf] = { candles, source };
        return buildRow(tf, candles, source, strat);
      } catch (e) { return { tf, error: e.message || String(e) }; }
    }));
    S.loading = false; S.lastLoad = Date.now();
    $('btnRefresh').classList.remove('spin');
    if (sym !== S.sym || strat !== S.strat) { load(); return; }   // غيّر المستخدم الاختيار أثناء التحميل
    S.scan = { sym, strat, rows, at: Date.now() };
    render();
  }

  // بعد تغيير الإعدادات: أعد التحليل على البيانات المحمّلة بدون إعادة تحميل
  function rescan() {
    const tfs = TF_SETS[S.strat];
    if (!S.scan || !tfs.every(tf => S.cache[S.sym + '|' + tf])) { S.scan = null; render(); load(); return; }
    const rows = tfs.map((tf) => {
      const c = S.cache[S.sym + '|' + tf];
      try { return buildRow(tf, c.candles, c.source, S.strat); } catch (e) { return { tf, error: e.message || String(e) }; }
    });
    S.scan = { sym: S.sym, strat: S.strat, rows, at: S.scan.at };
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

  const SRC_TXT = { bn: (sym) => 'Binance ' + SYMS[sym].bn, yh: (sym) => 'Yahoo ' + SYMS[sym].yh, td: () => 'Twelve Data' };

  function tradeRowCard(x) {
    const t = x.trade, dirCol = t.dir === 1 ? 'var(--long)' : 'var(--short)';
    const risk = Math.abs(t.entry - t.sl);
    const tps = t.tps.map(([lbl, v, hit]) =>
      `<span class="k" style="color:var(--long)">${lbl} ${hit ? '<span class="tick">✓</span>' : ''}</span><span></span><span class="v">${num(fmt(v))}</span>`).join('');
    return `<section class="panel">
      <h2>${TF_FULL[x.tf]} — ${t.dir === 1 ? 'شراء ▲' : 'بيع ▼'}</h2>
      <div class="lv">
        <span class="k"><span class="dot" style="background:${dirCol}"></span>${esc(t.name)}</span><span></span><span><span class="res" style="background:${t.statusCol || 'var(--form)'}">${esc(t.status)}</span></span>
        <span class="k">وقت الإشارة</span><span></span><span class="v">${num(fmtTime(t.time))}${t.age !== undefined ? ' · منذ ' + t.age + ' شمعة' : ''}</span>
        <span class="k">الدخول</span><span></span><span class="v">${num(fmt(t.entry))}</span>
        <span class="k" style="color:var(--short)">وقف الخسارة</span><span></span><span class="v">${num(fmt(t.sl))}</span>
        ${tps}
        <span class="k">المخاطرة</span><span></span><span class="v">${num(fmt(risk))}</span>
      </div></section>`;
  }

  function render() {
    const m = $('main');
    const sc = S.scan;
    const cfg = SYMS[S.sym];
    let html = '';
    if (!sc) {
      html = `<div class="loading">جاري فحص جميع الفريمات…</div>`;
    } else {
      const ok = sc.rows.filter(x => !x.error);
      const found = sc.rows.filter(x => x.trade);
      if (!ok.length) {
        html = `<div class="err">${esc(sc.rows[0] && sc.rows[0].error || 'تعذّر تحميل البيانات')}<br><button id="retry">إعادة المحاولة</button></div>`;
      } else {
        const buys = found.filter(x => x.trade.dir === 1).length, sells = found.length - buys;
        const cls = !found.length ? '' : (buys && !sells) ? 'long' : (sells && !buys) ? 'short' : 'form';
        html += `<section class="hero ${cls}">
          <div class="big">${found.length ? (found.length === 1 ? 'وُجدت صفقة واحدة' : 'وُجدت ' + found.length + ' صفقات') : 'لا توجد صفقات الآن'}</div>
          <div class="sub">${cfg.name} — استراتيجية ${STRAT_NAME[sc.strat]} — فُحص ${ok.length} من ${sc.rows.length} فريمات</div>
          <div class="px"><span>السعر <b>${num(fmt(ok[0].r.lastClose))}</b></span></div>
        </section>`;
        found.forEach(x => { html += tradeRowCard(x); });
        const none = sc.rows.filter(x => !x.trade);
        if (none.length) {
          html += `<section class="panel"><h2>${found.length ? 'فريمات بلا صفقة' : 'نتيجة كل فريم'}</h2><div class="lv">` +
            none.map(x => `<span class="k">${TF_FULL[x.tf]}</span><span></span><span class="v">${x.error ? '<span style="color:var(--short)">' + esc(x.error) + '</span>' : 'لا توجد صفقة'}</span>`).join('') +
            `</div></section>`;
        }
        const srcs = [...new Set(ok.map(x => x.source))].map(k => SRC_TXT[k](sc.sym)).join('، ');
        html += `<div class="note">آخر تحديث: ${num(fmtTime(sc.at))} — يتحدّث تلقائياً كل 3 دقائق.<br>
          المصدر: ${esc(srcs)} (مجاني وبدون مفتاح، وقد يختلف السعر قليلاً عن السعر الفوري).<br>
          الأرقام تحليل آلي على الشموع المغلقة وليست نصيحة مالية، وتأكد من السعر الحالي قبل الدخول.</div>`;
      }
    }
    m.innerHTML = html;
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


  // ── OB strategy views ───────────────────────────────────────────────────
  function obResult(t) {
    if (!t.done) return { txt: 'مفتوحة', col: 'var(--form)' };
    if (t.result === 'TP2') return { txt: 'وصلت TP2', col: 'var(--long)' };
    if (t.result === 'stop') return t.stage >= 1 ? { txt: 'TP1 ثم الستوب', col: 'var(--entry)' } : { txt: 'ضربت الستوب', col: 'var(--short)' };
    return { txt: 'انتهت المدة', col: 'var(--entry)' };
  }

  function verdictOB(r) {
    const t = r.trades[r.trades.length - 1];
    if (t && !t.done) {
      return { cls: t.dir === 1 ? 'long' : 'short', big: t.dir === 1 ? 'صفقة شراء OB' : 'صفقة بيع OB',
        sub: `${t.dir === 1 ? 'من منطقة طلب' : 'من منطقة عرض'} — منذ ${r.n - 1 - t.bar} شمعة` };
    }
    if (r.ctx.inSupply) return { cls: 'form', big: 'داخل منطقة عرض', sub: 'بانتظار إشارة بيع (قمة محلية تتشكل ثم تتراجع)' };
    if (r.ctx.inDemand) return { cls: 'form', big: 'داخل منطقة طلب', sub: 'بانتظار إشارة شراء (قاع محلي يتشكل ثم يرتد)' };
    return { cls: '', big: 'انتظار', sub: 'السعر خارج مناطق العرض والطلب' };
  }

  function obCard(r) {
    const t = r.trades[r.trades.length - 1];
    if (!t) return `<section class="panel"><h2>آخر إشارة OB</h2><div class="note" style="padding:0">لم تظهر أي إشارة ضمن البيانات المحمّلة.</div></section>`;
    const st = obResult(t), dirCol = t.dir === 1 ? 'var(--long)' : 'var(--short)';
    return `<section class="panel">
      <h2>${t.done ? 'آخر إشارة OB' : 'الصفقة المفتوحة'}</h2>
      <div class="lv">
        <span class="k"><span class="dot" style="background:${dirCol}"></span>${t.dir === 1 ? 'شراء' : 'بيع'} — ${t.dir === 1 ? 'منطقة طلب' : 'منطقة عرض'}</span><span></span>
        <span><span class="res" style="background:${st.col}">${st.txt}</span></span>
        <span class="k">وقت الإشارة</span><span></span><span class="v">${num(fmtTime(t.time))}</span>
        <span class="k">الدخول (إغلاق شمعة القمة/القاع)</span><span></span><span class="v">${num(fmt(t.entry))}</span>
        <span class="k" style="color:var(--short)">وقف الخسارة</span><span></span><span class="v">${num(fmt(t.sl))}</span>
        <span class="k" style="color:var(--long)">TP1 (${S.settings.obTp1}×ATR) ${t.stage >= 1 ? '<span class="tick">✓</span>' : ''}</span><span></span><span class="v">${num(fmt(t.tp1))}</span>
        <span class="k" style="color:var(--long)">TP2 (${S.settings.obTp2}×ATR) ${t.stage >= 2 ? '<span class="tick">✓</span>' : ''}</span><span></span><span class="v">${num(fmt(t.tp2))}</span>
      </div></section>`;
  }

  function obZonesCard(r) {
    const c = r.ctx, z = (zn, name, col) => zn
      ? `<span class="k" style="color:${col}">${name}</span><span></span><span class="v">${num(fmt(zn.bottom))} – ${num(fmt(zn.top))}${zn.retests ? ` · لمسات ${zn.retests}` : ''}</span>` : '';
    const rows = z(c.nearSupply, 'أقرب منطقة عرض فوق السعر', 'var(--short)') + z(c.nearDemand, 'أقرب منطقة طلب تحت السعر', 'var(--long)');
    const pb = r.pressure.bull.length, ps = r.pressure.bear.length;
    return `<section class="panel"><h2>المناطق النشطة</h2>
      <div class="chips"><span>مناطق عرض <b class="num">${c.nSupply}</b></span><span>مناطق طلب <b class="num">${c.nDemand}</b></span>
      <span>بلوك ضغط شراء <b class="num">${pb}</b></span><span>بلوك ضغط بيع <b class="num">${ps}</b></span></div>
      ${rows ? `<div class="lv" style="margin-top:10px">${rows}</div>` : ''}</section>`;
  }

  function obStatsCard(r) {
    const c = r.counters, pct = (x) => c.fired ? Math.round(100 * x / c.fired) + '%' : '—';
    const rows = r.trades.slice(-5).reverse().map(t => { const st = obResult(t); return `<div class="row">
      <span class="nm"><span class="dot" style="background:${t.dir === 1 ? 'var(--long)' : 'var(--short)'}"></span>${t.dir === 1 ? 'شراء' : 'بيع'} <span class="num">${fmt(t.entry)}</span></span>
      <span class="pill form" style="color:${st.col}">${st.txt}</span>
      <span class="st"><span class="num">${fmtTime(t.time)}</span></span></div>`; }).join('');
    return `<section class="panel"><h2>إحصائيات OB على البيانات المحمّلة</h2>
      ${c.fired ? `<div class="chips"><span>ظهرت <b class="num">${c.fired}</b></span><span class="num">TP1 ${pct(c.t1)}</span><span class="num">TP2 ${pct(c.t2)}</span><span>ستوب <b class="num">${pct(c.stop)}</b></span>
      ${c.fired < 10 ? '<span style="color:var(--form)">عينة صغيرة</span>' : ''}</div><div style="margin-top:8px">${rows}</div>` : '<div class="note" style="padding:0">لم تظهر إشارات ضمن البيانات المحمّلة.</div>'}
      <div class="note" style="padding:8px 0 0">«ستوب» = ضرب الوقف قبل TP1. الدخول عند إغلاق شمعة القمة/القاع كما في المؤشر الأصلي.</div></section>`;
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
    if (r.kind === 'ob') {
      const cPress = '#BD10E0', tagTxt = (txt, tx, ty, col) => { g.font = 'bold 9px system-ui'; g.textAlign = 'left'; g.fillStyle = col; g.fillText(txt, tx, ty); };
      // supply / demand zones
      r.activeZones.forEach(z => {
        if (z.startBar >= end) return;
        const x1 = x(z.startBar), col = z.type === 'Supply' ? cShort : cLong, yt = y(z.top), yb = y(z.bottom);
        g.globalAlpha = .16; g.fillStyle = col; g.fillRect(x1, yt, plotW - x1, yb - yt);
        g.globalAlpha = .55; g.strokeStyle = col; g.lineWidth = 1; g.strokeRect(x1, yt, plotW - x1, yb - yt);
        g.globalAlpha = 1; tagTxt(z.type === 'Supply' ? 'SELL ZONE' : 'BUY ZONE', Math.max(x1, 0) + 4, yt + 10, col);
      });
      // single candle order blocks (pressure)
      [[r.pressure.bull, cLong, 'Bullish pressure'], [r.pressure.bear, cPress, 'Bearish pressure']].forEach(([arr, col, name]) => {
        arr.forEach(b => {
          if (b.barStart >= end) return;
          const x1 = x(b.barStart), yt = y(b.top), yb = y(b.bottom);
          g.globalAlpha = .26; g.fillStyle = col; g.fillRect(x1, yt, plotW - x1, Math.max(2, yb - yt));
          g.globalAlpha = 1; tagTxt(name, Math.max(x1, 0) + 4, yt - 2, col);
        });
      });
      // signals with SL / TP1 / TP2
      r.trades.slice(-4).forEach(t => {
        const left = x(t.pivotBar), right = x(t.pivotBar + 18), live = !t.done;
        if (t.pivotBar >= end || (t.closeBar !== null && t.closeBar < start && t.pivotBar + 18 < start)) return;
        const tpFar = t.dir === 1 ? t.tp2 : t.tp2;
        g.globalAlpha = live ? .18 : .08;
        g.fillStyle = cLong; g.fillRect(left, Math.min(y(t.entry), y(tpFar)), right - left, Math.abs(y(t.entry) - y(tpFar)));
        g.fillStyle = cShort; g.fillRect(left, Math.min(y(t.entry), y(t.sl)), right - left, Math.abs(y(t.entry) - y(t.sl)));
        g.globalAlpha = live ? 1 : .6; g.lineWidth = 1;
        g.setLineDash([4, 3]); g.strokeStyle = cEntry; g.beginPath(); g.moveTo(left, y(t.entry)); g.lineTo(right, y(t.entry)); g.stroke();
        g.strokeStyle = cLong; [t.tp1, t.tp2].forEach(p => { g.beginPath(); g.moveTo(left, y(p)); g.lineTo(right, y(p)); g.stroke(); });
        g.setLineDash([]); g.strokeStyle = cShort; g.lineWidth = 1.5; g.beginPath(); g.moveTo(left, y(t.sl)); g.lineTo(right, y(t.sl)); g.stroke();
        g.globalAlpha = 1;
        const c0 = all[t.pivotBar], ty = t.dir === 1 ? y(c0.l) + 14 : y(c0.h) - 8, w = 34;
        g.fillStyle = t.dir === 1 ? cLong : cShort; g.fillRect(left - w / 2, ty - 9, w, 13);
        g.fillStyle = '#0B0F14'; g.font = 'bold 9px system-ui'; g.textAlign = 'center'; g.fillText(t.dir === 1 ? 'BUY' : 'SELL', left, ty + 1); g.textAlign = 'left';
      });
    }
    // trade zones
    if (r.kind === 'scalp') r.trades.forEach(t => {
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
    if (r.kind === 'scalp') [[r.ema9Arr, '#5CC8FF'], [r.ema21Arr, '#FFB020'], [r.ema50Arr, '#B28CFF']].forEach(([arr, col]) => {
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

    // order block markers
    if (r.kind === 'ob' && S.settings.obShowMarks) {
      r.marks.forEach(m => {
        if (m.bar < start || m.bar >= end) return;
        const c = all[m.bar];
        g.fillStyle = m.dir === 1 ? '#07A896' : '#E81E1E'; g.beginPath();
        g.arc(x(m.bar), m.dir === 1 ? y(c.l) + 7 : y(c.h) - 7, 2.6, 0, 6.2832); g.fill();
      });
    }

    // entry markers
    if (r.kind === 'scalp') r.trades.forEach(t => {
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
      <div class="hint">اختياري ولا تحتاجه: المصادر المجانية (Binance وYahoo) تكفي. يُستخدم المفتاح كاحتياط فقط إذا فشلت.</div>
      <h4>استراتيجية OB (مناطق العرض والطلب)</h4>
      ${numF('obSwingLen', 'حساسية السوينغ للمناطق', s.obSwingLen, '1', 'أعلى = مناطق أقل وأقوى.')}
      ${numF('obMinDist', 'أقل مسافة بين المناطق (شمعة)', s.obMinDist, '1')}
      ${numF('obLenZ', 'طول قمة/قاع الإشارة', s.obLenZ, '1')}
      ${numF('obTp1', 'TP1 (× ATR)', s.obTp1, '0.5')}
      ${numF('obTp2', 'TP2 (× ATR)', s.obTp2, '0.5')}
      ${numF('obShowLast', 'عدد بلوكات الضغط المعروضة', s.obShowLast, '1')}
      <div class="f"><label for="obShowMarks">إظهار نقاط Order Block</label><input type="checkbox" id="obShowMarks" ${s.obShowMarks ? 'checked' : ''}></div>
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
    $('rst').onclick = () => { S.settings = Object.assign({}, DEFAULTS, { twelveKey: S.settings.twelveKey }); saveSettings(); closeSettings(); rescan(); };
  }
  function closeSettings() { $('sheet').classList.remove('open'); }
  function saveFromForm() {
    const s = S.settings, val = (id) => $(id).value;
    s.twelveKey = val('twKey').trim();
    SETUPS.forEach(x => { s[x.key] = $('c_' + x.key).checked; });
    ['stopAtr', 'r1', 'r2', 'r3', 'maxBars', 'maxOpen', 'reentry', 'volMult', 'orMin',
      'ictPivLen', 'ictIntLen', 'ictMaxWait', 'ictRR', 'ictMinRisk', 'ictMinQual',
      'obSwingLen', 'obMinDist', 'obLenZ', 'obTp1', 'obTp2', 'obShowLast'].forEach(id => {
      const v = parseFloat(val(id)); if (!isNaN(v)) s[id] = v;
    });
    s.maxBars = Math.max(5, Math.round(s.maxBars)); s.maxOpen = Math.max(1, Math.round(s.maxOpen));
    s.ictPivLen = Math.max(2, Math.round(s.ictPivLen)); s.ictIntLen = Math.max(1, Math.round(s.ictIntLen));
    s.ictMaxWait = Math.max(3, Math.round(s.ictMaxWait)); s.ictRR = Math.max(0.5, s.ictRR);
    s.ictMinRisk = Math.max(0, s.ictMinRisk); s.ictMinQual = Math.max(0, Math.min(90, Math.round(s.ictMinQual)));
    s.obSwingLen = Math.max(3, Math.round(s.obSwingLen)); s.obMinDist = Math.max(1, Math.round(s.obMinDist));
    s.obLenZ = Math.max(2, Math.round(s.obLenZ)); s.obTp1 = Math.max(0.5, s.obTp1); s.obTp2 = Math.max(s.obTp1, s.obTp2);
    s.obShowLast = Math.max(1, Math.min(15, Math.round(s.obShowLast))); s.obShowMarks = $('obShowMarks').checked;
    s.reentry = Math.max(0, Math.round(s.reentry)); s.orMin = Math.max(1, Math.round(s.orMin));
    s.oneWay = $('oneWay').checked; s.orSession = val('orSession');
    saveSettings(); closeSettings();
    rescan();
  }


  // ── wiring ──────────────────────────────────────────────────────────────
  function buildSymSeg() {
    let el = $('symSeg');
    if (!el) {
      el = document.createElement('div'); el.className = 'seg'; el.id = 'symSeg';
      $('stratSeg').parentNode.insertBefore(el, $('stratSeg'));
      el.addEventListener('click', (e) => {
        const b = e.target.closest('button'); if (!b || b.dataset.v === S.sym) return;
        S.sym = b.dataset.v; S.dec = SYMS[S.sym].dec;
        try { localStorage.setItem(SYM_KEY, S.sym); } catch (e2) {}
        buildSymSeg(); S.scan = null; render(); load();
      });
    }
    el.innerHTML = Object.keys(SYMS).map(k => `<button data-v="${k}" class="${k === S.sym ? 'on' : ''}">${SYMS[k].short}</button>`).join('');
    const pill = document.querySelector('header .pair, header .tag, header .sym');
    if (pill) pill.textContent = SYMS[S.sym].name.split(' ').pop();
  }

  $('tfSeg').style.display = 'none';   // الفريمات تُفحص كلها تلقائياً حسب الاستراتيجية
  buildSymSeg();
  $('stratSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || b.dataset.v === S.strat) return;
    S.strat = b.dataset.v; saveStrat();
    [...$('stratSeg').children].forEach(x => x.classList.toggle('on', x === b));
    S.scan = null; render(); load();
  });
  [...$('stratSeg').children].forEach(x => x.classList.toggle('on', x.dataset.v === S.strat));
  $('btnRefresh').onclick = load;
  $('btnSettings').onclick = openSettings;
  $('sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSettings(); });
  // تحديث تلقائي كل 3 دقائق كحد أدنى
  setInterval(() => {
    if (document.hidden) return;
    if (Date.now() - S.lastLoad >= 180000) load();
  }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - S.lastLoad >= 180000) load(); });
  load();
})();
