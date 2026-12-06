// GBB Setup Scanner — JavaScript port of the Pine Script indicator.
// Processes closed candles bar by bar, same order of operations as the original.
(function (root) {
  const DEFAULTS = {
    useVwap: true, useEma: true, useBrt: true, useSweep: true, useDiv: true, useOrb: true,
    stopAtr: 1.2, r1: 1, r2: 2, r3: 3, maxOpen: 1, maxBars: 60, reentry: 0, oneWay: true,
    atrLen: 14, volMult: 1.0, pvLen: 5,
    orSession: 'NY', orMin: 15,
    vwapAway: 6, emaWindow: 3, brtTol: 0.3, brtWindow: 20, sweepLen: 20, divGap: 60,
    // ICT Entry Model (sweep -> MSS -> FVG entry)
    ictPivLen: 8, ictIntLen: 3, ictMaxWait: 20, ictRR: 2, ictMinRisk: 0.2, ictMinQual: 0, ictPendBars: 60,
    // OB (MELONA order blocks + OPFX supply/demand zones)
    obSwingLen: 15, obMinDist: 44, obLenZ: 10, obAtrLen: 14, obTp1: 2, obTp2: 3.5, obMaxZones: 10,
    obShowLast: 6, obMarkLen: 5, obShowMarks: true, obMaxBars: 100, obMitig: 'Close'
  };

  const SETUPS = [
    { id: 0, key: 'useVwap',  name: 'VWAP reclaim',     tag: 'VWAP' },
    { id: 1, key: 'useEma',   name: 'EMA pullback',     tag: 'EMA' },
    { id: 2, key: 'useBrt',   name: 'Break & retest',   tag: 'B&R' },
    { id: 3, key: 'useSweep', name: 'Liquidity sweep',  tag: 'SWEEP' },
    { id: 4, key: 'useDiv',   name: 'RSI divergence',   tag: 'DIV' },
    { id: 5, key: 'useOrb',   name: 'Opening range',    tag: 'ORB' }
  ];

  const ORB_PRESETS = {
    NY:     { tz: 'America/New_York', start: 570, end: 960 },
    LONDON: { tz: 'Europe/London',    start: 480, end: 990 },
    UTC:    { tz: 'UTC',              start: 0,   end: 1440 }
  };

  // ── indicators ────────────────────────────────────────────────────────────
  function rma(src, len) {
    const out = new Array(src.length).fill(NaN);
    let sum = 0, cnt = 0, prev = NaN;
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      if (isNaN(prev)) {
        if (isNaN(v)) continue;
        sum += v; cnt++;
        if (cnt === len) { prev = sum / len; out[i] = prev; }
      } else {
        prev = (prev * (len - 1) + v) / len;
        out[i] = prev;
      }
    }
    return out;
  }

  function ema(src, len) {
    const out = new Array(src.length).fill(NaN);
    const a = 2 / (len + 1);
    let sum = 0, cnt = 0, prev = NaN;
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      if (isNaN(prev)) {
        if (isNaN(v)) continue;
        sum += v; cnt++;
        if (cnt === len) { prev = sum / len; out[i] = prev; }
      } else {
        prev = a * v + (1 - a) * prev;
        out[i] = prev;
      }
    }
    return out;
  }

  function smaArr(src, len) {
    const out = new Array(src.length).fill(NaN);
    for (let i = len - 1; i < src.length; i++) {
      let s = 0, ok = true;
      for (let j = i - len + 1; j <= i; j++) {
        if (isNaN(src[j])) { ok = false; break; }
        s += src[j];
      }
      if (ok) out[i] = s / len;
    }
    return out;
  }

  function atrArr(H, L, C, len) {
    const tr = H.map((h, i) => i === 0 ? h - L[i]
      : Math.max(h - L[i], Math.abs(h - C[i - 1]), Math.abs(L[i] - C[i - 1])));
    return rma(tr, len);
  }

  function rsiArr(C, len) {
    const up = [NaN], dn = [NaN];
    for (let i = 1; i < C.length; i++) {
      const ch = C[i] - C[i - 1];
      up.push(Math.max(ch, 0));
      dn.push(Math.max(-ch, 0));
    }
    const ru = rma(up, len), rd = rma(dn, len);
    return ru.map((u, i) => {
      if (isNaN(u) || isNaN(rd[i])) return NaN;
      return rd[i] === 0 ? 100 : 100 - 100 / (1 + u / rd[i]);
    });
  }

  // Pivot confirmed at bar i refers to bar i-len. Returns NaN when none.
  function pivotAt(arr, i, len, isHigh) {
    const c = i - len;
    if (c < len) return NaN;
    const v = arr[c];
    if (isNaN(v)) return NaN;
    for (let j = c - len; j <= c + len; j++) {
      if (j === c) continue;
      const x = arr[j];
      if (isNaN(x)) return NaN;
      if (isHigh) {
        if (j < c ? x > v : x >= v) return NaN;
      } else {
        if (j < c ? x < v : x <= v) return NaN;
      }
    }
    return v;
  }

  const fmtCache = {};
  function localMinutes(ts, tz) {
    try {
      let f = fmtCache[tz];
      if (!f) f = fmtCache[tz] = new Intl.DateTimeFormat('en-GB',
        { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      let h = 0, m = 0;
      for (const p of f.formatToParts(new Date(ts))) {
        if (p.type === 'hour') h = +p.value;
        if (p.type === 'minute') m = +p.value;
      }
      return (h % 24) * 60 + m;
    } catch (e) {
      const d = new Date(ts);
      return d.getUTCHours() * 60 + d.getUTCMinutes();
    }
  }

  // ── main ──────────────────────────────────────────────────────────────────
  function run(candles, userOpts) {
    const o = Object.assign({}, DEFAULTS, userOpts || {});
    const n = candles.length;
    const T = candles.map(c => c.t), O = candles.map(c => c.o), H = candles.map(c => c.h),
          L = candles.map(c => c.l), C = candles.map(c => c.c),
          V = candles.map(c => (c.v === undefined || c.v === null || !(c.v > 0)) ? NaN : c.v);

    const atr = atrArr(H, L, C, o.atrLen);
    const ema9 = ema(C, 9), ema21 = ema(C, 21), ema50 = ema(C, 50);
    const rsi = rsiArr(C, 14);
    const volMa = smaArr(V, 20);

    // daily-anchored VWAP (resets at 00:00 UTC), off when there is no volume
    const vwap = new Array(n).fill(NaN);
    let cumPV = 0, cumV = 0, lastDay = -1;
    for (let i = 0; i < n; i++) {
      const day = Math.floor(T[i] / 86400000);
      if (day !== lastDay) { cumPV = 0; cumV = 0; lastDay = day; }
      if (!isNaN(V[i])) {
        cumPV += ((H[i] + L[i] + C[i]) / 3) * V[i];
        cumV += V[i];
        vwap[i] = cumV > 0 ? cumPV / cumV : NaN;
      }
    }

    const preset = ORB_PRESETS[o.orSession] || ORB_PRESETS.NY;

    // persistent state
    let belowRun = 0, aboveRun = 0;
    let lastLowTouch = null, lastHighTouch = null;
    let brtHiLvl = NaN, brtHiBrk = false, brtHiBar = null, brtHiPend = NaN;
    let brtLoLvl = NaN, brtLoBrk = false, brtLoBar = null, brtLoPend = NaN;
    let lastPlP = NaN, lastPlR = NaN, lastPlB = null, lastPhP = NaN, lastPhR = NaN, lastPhB = null;
    let orH = NaN, orL = NaN, orDone = false, orFired = false, orStart = null, prevInSess = false;

    const trades = [];
    const cnt = SETUPS.map(() => ({ fired: 0, t1: 0, t2: 0, t3: 0, stop: 0, exp: 0 }));
    let lastCloseBar = -99999;
    let states = SETUPS.map(() => 'dormant');

    const busy = (brk, bar, i) => brk && bar !== null && i - bar <= o.brtWindow;

    for (let i = 0; i < n; i++) {
      const ready = !isNaN(atr[i]) && atr[i] > 0;
      const bull = C[i] > O[i], bear = C[i] < O[i];
      const volOk = o.volMult <= 0 || isNaN(V[i]) || isNaN(volMa[i]) || V[i] >= volMa[i] * o.volMult;
      const a = atr[i];

      // ── 1. VWAP reclaim
      const vw = vwap[i];
      const prevBelow = belowRun, prevAbove = aboveRun;
      if (!isNaN(vw)) {
        belowRun = C[i] < vw ? belowRun + 1 : 0;
        aboveRun = C[i] > vw ? aboveRun + 1 : 0;
      }
      const vwapValid = o.useVwap && !isNaN(vw);
      const crossUp = i > 0 && C[i] > vw && C[i - 1] <= vwap[i - 1];
      const crossDn = i > 0 && C[i] < vw && C[i - 1] >= vwap[i - 1];
      const sVwapL = vwapValid && ready && crossUp && prevBelow >= o.vwapAway && volOk;
      const sVwapS = vwapValid && ready && crossDn && prevAbove >= o.vwapAway && volOk;
      const sVwapForm = vwapValid && !sVwapL && !sVwapS && i > 0 &&
        ((belowRun >= o.vwapAway && C[i] > C[i - 1] && vw - C[i] < a * 0.4) ||
         (aboveRun >= o.vwapAway && C[i] < C[i - 1] && C[i] - vw < a * 0.4));

      // ── 2. EMA pullback
      if (L[i] <= ema21[i]) lastLowTouch = i;
      if (H[i] >= ema21[i]) lastHighTouch = i;
      const trendUp = i >= 3 && ema21[i] > ema50[i] && ema50[i] > ema50[i - 3];
      const trendDn = i >= 3 && ema21[i] < ema50[i] && ema50[i] < ema50[i - 3];
      const touchedUp = lastLowTouch !== null && i - lastLowTouch <= o.emaWindow;
      const touchedDn = lastHighTouch !== null && i - lastHighTouch <= o.emaWindow;
      const sEmaL = o.useEma && ready && trendUp && touchedUp && C[i] > ema9[i] && bull && i > 0 && C[i] > H[i - 1] && volOk;
      const sEmaS = o.useEma && ready && trendDn && touchedDn && C[i] < ema9[i] && bear && i > 0 && C[i] < L[i - 1] && volOk;
      const sEmaForm = o.useEma && !sEmaL && !sEmaS &&
        ((trendUp && L[i] <= ema21[i] && C[i] < ema9[i]) || (trendDn && H[i] >= ema21[i] && C[i] > ema9[i]));

      // ── pivots (shared by break & retest and divergence)
      const phV = pivotAt(H, i, o.pvLen, true);
      const plV = pivotAt(L, i, o.pvLen, false);

      // ── 3. Break and retest
      if (!isNaN(phV)) {
        if (busy(brtHiBrk, brtHiBar, i)) brtHiPend = phV;
        else { brtHiLvl = phV; brtHiBrk = false; brtHiPend = NaN; }
      }
      if (!isNaN(plV)) {
        if (busy(brtLoBrk, brtLoBar, i)) brtLoPend = plV;
        else { brtLoLvl = plV; brtLoBrk = false; brtLoPend = NaN; }
      }
      if (!isNaN(brtHiLvl) && !brtHiBrk && C[i] > brtHiLvl) { brtHiBrk = true; brtHiBar = i; }
      if (!isNaN(brtLoLvl) && !brtLoBrk && C[i] < brtLoLvl) { brtLoBrk = true; brtLoBar = i; }
      const brtLiveL = o.useBrt && busy(brtHiBrk, brtHiBar, i) && i > brtHiBar;
      const brtLiveS = o.useBrt && busy(brtLoBrk, brtLoBar, i) && i > brtLoBar;
      const sBrtL = brtLiveL && ready && L[i] <= brtHiLvl + a * o.brtTol && C[i] > brtHiLvl && bull;
      const sBrtS = brtLiveS && ready && H[i] >= brtLoLvl - a * o.brtTol && C[i] < brtLoLvl && bear;
      if (sBrtL) brtHiBrk = false;
      if (sBrtS) brtLoBrk = false;
      if (!busy(brtHiBrk, brtHiBar, i) && !isNaN(brtHiPend)) { brtHiLvl = brtHiPend; brtHiBrk = false; brtHiPend = NaN; }
      if (!busy(brtLoBrk, brtLoBar, i) && !isNaN(brtLoPend)) { brtLoLvl = brtLoPend; brtLoBrk = false; brtLoPend = NaN; }
      const sBrtForm = (brtLiveL || brtLiveS) && !sBrtL && !sBrtS;

      // ── 4. Liquidity sweep
      let swLo = NaN, swHi = NaN;
      if (i >= o.sweepLen) {
        swLo = Infinity; swHi = -Infinity;
        for (let j = i - o.sweepLen; j <= i - 1; j++) {
          if (L[j] < swLo) swLo = L[j];
          if (H[j] > swHi) swHi = H[j];
        }
      }
      const sSweepL = o.useSweep && ready && !isNaN(swLo) && L[i] < swLo && C[i] > swLo && bull &&
        (C[i] - L[i]) > (H[i] - C[i]) && volOk;
      const sSweepS = o.useSweep && ready && !isNaN(swHi) && H[i] > swHi && C[i] < swHi && bear &&
        (H[i] - C[i]) > (C[i] - L[i]) && volOk;
      const sSweepForm = o.useSweep && !sSweepL && !sSweepS &&
        ((!isNaN(swLo) && L[i] < swLo) || (!isNaN(swHi) && H[i] > swHi));

      // ── 5. RSI divergence
      let divL = false, divS = false;
      if (!isNaN(plV)) {
        const curR = rsi[i - o.pvLen];
        if (!isNaN(lastPlP) && i - lastPlB <= o.divGap) divL = plV < lastPlP && curR > lastPlR;
        lastPlP = plV; lastPlR = curR; lastPlB = i;
      }
      if (!isNaN(phV)) {
        const curR = rsi[i - o.pvLen];
        if (!isNaN(lastPhP) && i - lastPhB <= o.divGap) divS = phV > lastPhP && curR < lastPhR;
        lastPhP = phV; lastPhR = curR; lastPhB = i;
      }
      const sDivL = o.useDiv && ready && divL;
      const sDivS = o.useDiv && ready && divS;

      // ── 6. Opening range break
      const mins = localMinutes(T[i], preset.tz);
      const inSess = mins >= preset.start && mins < preset.end;
      const newSess = inSess && !prevInSess;
      if (newSess) {
        orH = H[i]; orL = L[i]; orDone = false; orFired = false; orStart = T[i];
      } else if (inSess && !orDone) {
        if (orStart !== null && T[i] - orStart >= o.orMin * 60000) orDone = true;
        else { orH = isNaN(orH) ? H[i] : Math.max(orH, H[i]); orL = isNaN(orL) ? L[i] : Math.min(orL, L[i]); }
      }
      prevInSess = inSess;
      const sOrbL = o.useOrb && ready && inSess && orDone && !orFired && !isNaN(orH) && C[i] > orH;
      const sOrbS = o.useOrb && ready && inSess && orDone && !orFired && !isNaN(orL) && C[i] < orL;
      if (sOrbL || sOrbS) orFired = true;
      const sOrbForm = o.useOrb && inSess && orDone && !orFired;

      const Ls = [sVwapL, sEmaL, sBrtL, sSweepL, sDivL, sOrbL];
      const Ss = [sVwapS, sEmaS, sBrtS, sSweepS, sDivS, sOrbS];
      const Fs = [sVwapForm, sEmaForm, sBrtForm, sSweepForm, false, sOrbForm];

      // ── trade engine: advance open trades
      let closedNow = false;
      if (ready) {
        for (const t of trades) {
          if (t.done) continue;
          const hitStop = t.dir === 1 ? L[i] <= t.stop : H[i] >= t.stop;
          const hit1 = t.dir === 1 ? H[i] >= t.t1 : L[i] <= t.t1;
          const hit2 = t.dir === 1 ? H[i] >= t.t2 : L[i] <= t.t2;
          const hit3 = t.dir === 1 ? H[i] >= t.t3 : L[i] <= t.t3;
          const close = (why) => { t.done = true; t.result = why; t.closeBar = i; t.closeTime = T[i]; closedNow = true; };
          if (hitStop) {
            if (t.stage === 0) cnt[t.sid].stop++;
            close('stop');
          } else {
            if (hit1 && t.stage < 1) { t.stage = 1; cnt[t.sid].t1++; }
            if (hit2 && t.stage < 2) { t.stage = 2; cnt[t.sid].t2++; }
            if (hit3) { cnt[t.sid].t3++; close('TP3'); }
            else if (i - t.openBar >= o.maxBars) {
              if (t.stage === 0) cnt[t.sid].exp++;
              close('expired');
            }
          }
        }
      }
      if (closedNow) lastCloseBar = i;

      // ── fire new trades
      if (ready) {
        const openCount = () => trades.reduce((s, t) => s + (t.done ? 0 : 1), 0);
        let od = 0;
        for (const t of trades) if (!t.done) od = t.dir;
        for (const s of SETUPS) {
          const sid = s.id;
          if (!o[s.key]) { states[sid] = 'off'; continue; }
          const Lg = Ls[sid], Sh = Ss[sid], F = Fs[sid];
          states[sid] = Lg ? 'long' : Sh ? 'short' : F ? 'forming' : 'dormant';
          const room = openCount() < o.maxOpen;
          const cool = i - lastCloseBar >= o.reentry;
          const dirOk = !o.oneWay || od === 0 || (Lg && od === 1) || (Sh && od === -1);
          const dir = (Lg && room && cool && dirOk) ? 1 : (Sh && room && cool && dirOk) ? -1 : 0;
          if (dir !== 0) {
            const risk = a * o.stopAtr, e = C[i];
            trades.push({
              sid, dir, entry: e,
              stop: e - dir * risk,
              t1: e + dir * risk * o.r1, t2: e + dir * risk * o.r2, t3: e + dir * risk * o.r3,
              openBar: i, openTime: T[i], stage: 0, done: false, result: null, closeBar: null, closeTime: null
            });
            cnt[sid].fired++;
          }
        }
      }
    }

    const last = n - 1;
    const openTrade = trades.find(t => !t.done) || null;
    return {
      kind: 'scalp', n, lastTime: T[last], lastClose: C[last], atr: atr[last],
      rsi: rsi[last], ema9: ema9[last], ema21: ema21[last], ema50: ema50[last], vwap: vwap[last],
      candles, ema9Arr: ema9, ema21Arr: ema21, ema50Arr: ema50,
      states, counters: cnt, trades, openTrade,
      orH: orDone ? orH : NaN, orL: orDone ? orL : NaN
    };
  }


  // ── ICT Entry Model: liquidity sweep → MSS → FVG entry ─────────────────────
  // JavaScript port of the Pine Script "ICT Entry Model" indicator (closed bars only).
  function runICT(candles, userOpts) {
    const o = Object.assign({}, DEFAULTS, userOpts || {});
    const n = candles.length;
    const T = candles.map(c => c.t), H = candles.map(c => c.h), L = candles.map(c => c.l), C = candles.map(c => c.c);
    const atr = atrArr(H, L, C, 14);
    const pv = Math.max(2, Math.round(o.ictPivLen)), iv = Math.max(1, Math.round(o.ictIntLen));
    const maxWait = Math.max(3, Math.round(o.ictMaxWait));

    let swHigh = NaN, swLow = NaN, hiTaken = false, loTaken = false;
    let intHigh = NaN, intHighBar = null, intLow = NaN, intLowBar = null;
    let state = 0, dir = 0, sweepExt = NaN, sweepBar = null, sweptLvl = NaN, mssLevel = NaN, mssLevBar = null, waited = 0;
    const setups = [];

    for (let i = 0; i < n; i++) {
      // swings (liquidity pools) and internal structure
      const ph = pivotAt(H, i, pv, true), pl = pivotAt(L, i, pv, false);
      if (!isNaN(ph)) { swHigh = ph; hiTaken = false; }
      if (!isNaN(pl)) { swLow = pl; loTaken = false; }
      const iph = pivotAt(H, i, iv, true), ipl = pivotAt(L, i, iv, false);
      if (!isNaN(iph)) { intHigh = iph; intHighBar = i - iv; }
      if (!isNaN(ipl)) { intLow = ipl; intLowBar = i - iv; }

      // stage 1: liquidity sweep (wick through, close back inside)
      if (state === 0) {
        if (!isNaN(swLow) && !loTaken && L[i] < swLow && C[i] > swLow && !isNaN(intHigh) && intHigh > C[i]) {
          loTaken = true; state = 1; dir = 1; sweepExt = L[i]; sweepBar = i; sweptLvl = swLow;
          mssLevel = intHigh; mssLevBar = intHighBar; waited = 0;
        } else if (!isNaN(swHigh) && !hiTaken && H[i] > swHigh && C[i] < swHigh && !isNaN(intLow) && intLow < C[i]) {
          hiTaken = true; state = 1; dir = -1; sweepExt = H[i]; sweepBar = i; sweptLvl = swHigh;
          mssLevel = intLow; mssLevBar = intLowBar; waited = 0;
        }
      }

      // stage 2: market structure shift
      let mssFired = false;
      if (state === 1) {
        waited++;
        if (waited > maxWait) state = 0;
        else if (dir === 1 && C[i] > mssLevel) mssFired = true;
        else if (dir === -1 && C[i] < mssLevel) mssFired = true;
      }

      // stage 3: FVG entry
      if (mssFired) {
        let fvgT = 0, fvgB = 0, fvgAt = -1;
        const span = Math.min(waited + 4, 18);
        for (let j = 0; j <= span && fvgAt < 0; j++) {
          const a0 = i - j, a2 = i - j - 2;
          if (a2 < 0) break;
          if (dir === 1 && L[a0] > H[a2]) { fvgT = L[a0]; fvgB = H[a2]; fvgAt = j; }
          else if (dir === -1 && H[a0] < L[a2]) { fvgT = L[a2]; fvgB = H[a0]; fvgAt = j; }
        }
        const entry = fvgAt >= 0 ? (dir === 1 ? fvgT : fvgB) : mssLevel;
        const sl = sweepExt;
        const risk = Math.abs(entry - sl);
        const tp = dir === 1 ? entry + risk * o.ictRR : entry - risk * o.ictRR;

        const a = Math.max(isNaN(atr[i]) ? 0 : atr[i], 0.01);
        const depth = Math.abs(sweepExt - sweptLvl) / a;
        const disp = Math.abs(C[i] - mssLevel) / a;
        const fSize = fvgAt >= 0 ? Math.abs(fvgT - fvgB) / a : 0;
        const qSweep = Math.min(1, depth / 0.45) * 100;
        const qDisp = Math.min(1, disp / 1.2) * 100;
        const qFvg = Math.min(1, fSize / 0.4) * 100;
        const qSpeed = Math.max(0, 1 - waited / maxWait) * 100;
        const qual = Math.round(0.30 * qSweep + 0.30 * qDisp + 0.25 * qFvg + 0.15 * qSpeed);
        const valid = risk > a * o.ictMinRisk && (dir === 1 ? entry > sl : entry < sl);

        if (qual >= o.ictMinQual && valid) {
          setups.push({
            dir, sweepBar, sweepExt, sweptLvl, mssLevel, mssLevBar, mssBar: i, time: T[i],
            entry, sl, tp, qual, fvg: fvgAt >= 0 ? { t: fvgT, b: fvgB, bar: i - fvgAt - 2 } : null,
            status: 'pending', fillBar: null, closeBar: null
          });
        }
        state = 0;
      }
    }

    // outcome of every setup: limit entry at the FVG edge, stop beyond the sweep
    for (const s of setups) {
      const d = s.dir;
      for (let j = s.mssBar + 1; j < n; j++) {
        if (s.fillBar === null) {
          const touched = d === 1 ? L[j] <= s.entry : H[j] >= s.entry;
          if (touched) {
            s.fillBar = j;
            if (d === 1 ? L[j] <= s.sl : H[j] >= s.sl) { s.status = 'stop'; s.closeBar = j; break; }
            s.status = 'open';
          } else if (d === 1 ? H[j] >= s.tp : L[j] <= s.tp) { s.status = 'missed'; s.closeBar = j; break; }
          else if (j - s.mssBar > o.ictPendBars) { s.status = 'expired'; s.closeBar = j; break; }
        } else {
          if (d === 1 ? L[j] <= s.sl : H[j] >= s.sl) { s.status = 'stop'; s.closeBar = j; break; }
          if (d === 1 ? H[j] >= s.tp : L[j] <= s.tp) { s.status = 'tp'; s.closeBar = j; break; }
        }
      }
    }

    const count = (k) => setups.filter(s => s.status === k).length;
    const last = n - 1;
    return {
      kind: 'ict', n, lastTime: T[last], lastClose: C[last], atr: atr[last], candles, setups,
      pending: state === 1 ? { dir, waited, sweepExt, sweptLvl, mssLevel, sweepBar } : null,
      stats: { total: setups.length, tp: count('tp'), stop: count('stop'), missed: count('missed'),
        expired: count('expired'), open: count('open'), pending: count('pending') }
    };
  }

  // ── OB: order blocks + supply/demand zones with signals ───────────────────
  // JavaScript port of the core of "MELONA OB, OPFX ZONA PREMIUM":
  //   1. Single-candle order blocks ("pressure") until mitigated
  //   2. Swing order-block markers
  //   3. OPFX supply / demand zones (swing pivots, height = 1 x ATR20, merged, invalidated on close)
  //   4. OPFX signal: a local extreme forming inside an active zone -> SELL / BUY with SL and TP1/TP2
  function winMax(a, i, len) { if (i - len + 1 < 0) return NaN; let m = -Infinity; for (let j = i - len + 1; j <= i; j++) if (a[j] > m) m = a[j]; return m; }
  function winMin(a, i, len) { if (i - len + 1 < 0) return NaN; let m = Infinity; for (let j = i - len + 1; j <= i; j++) if (a[j] < m) m = a[j]; return m; }

  function runOB(candles, userOpts) {
    const o = Object.assign({}, DEFAULTS, userOpts || {});
    const n = candles.length;
    const T = candles.map(c => c.t), O = candles.map(c => c.o), H = candles.map(c => c.h),
          L = candles.map(c => c.l), C = candles.map(c => c.c);
    const atrS = atrArr(H, L, C, Math.max(5, Math.round(o.obAtrLen)));
    const atr20 = atrArr(H, L, C, 20);
    const sw = Math.max(3, Math.round(o.obSwingLen)), lenZ = Math.max(2, Math.round(o.obLenZ));
    const mk = Math.max(2, Math.round(o.obMarkLen)), minDist = Math.max(1, Math.round(o.obMinDist));
    const showLast = Math.max(1, Math.min(15, Math.round(o.obShowLast)));
    const maxZones = Math.max(3, Math.round(o.obMaxZones));

    const zones = [], trades = [], marks = [];
    const bullP = [], bearP = [];
    const cnt = { fired: 0, t1: 0, t2: 0, stop: 0, exp: 0 };
    let lastSupply = 0, lastDemand = 0, lastState = 0;

    const inZone = (type, price) => zones.some(z => z.type === type && !z.broken && price >= z.bottom && price <= z.top);
    const overlap = (arr, top, bottom) => arr.length > 1 && arr.some(e => (top < e.top && top > e.bottom) || (bottom > e.bottom && bottom < e.top));

    for (let i = 0; i < n; i++) {
      // advance open trades (signals are tracked from the bar after they print)
      for (const t of trades) {
        if (t.done || t.bar >= i) continue;
        const d = t.dir;
        const hitStop = d === 1 ? L[i] <= t.sl : H[i] >= t.sl;
        const hit1 = d === 1 ? H[i] >= t.tp1 : L[i] <= t.tp1;
        const hit2 = d === 1 ? H[i] >= t.tp2 : L[i] <= t.tp2;
        if (hitStop) {
          if (t.stage === 0) cnt.stop++;
          t.done = true; t.result = 'stop'; t.closeBar = i;
        } else {
          if (hit1 && t.stage < 1) { t.stage = 1; cnt.t1++; }
          if (hit2 && t.stage < 2) { t.stage = 2; cnt.t2++; t.done = true; t.result = 'TP2'; t.closeBar = i; }
          else if (i - t.bar >= o.obMaxBars) { if (t.stage === 0) cnt.exp++; t.done = true; t.result = 'expired'; t.closeBar = i; }
        }
      }

      // 1. single candle order blocks
      if (i >= 2) {
        const bullDet = O[i - 2] > C[i - 2] && C[i - 1] > O[i - 1] && C[i] > O[i] && L[i - 1] < L[i - 2] && C[i] > H[i - 1];
        const bearDet = O[i - 2] < C[i - 2] && C[i - 1] < O[i - 1] && C[i] < O[i] && H[i - 1] > H[i - 2] && C[i] < L[i - 1];
        if (bearDet) {
          const b = { top: H[i - 1], bottom: L[i - 1], barStart: i - 1 };
          if (!overlap(bearP, b.top, b.bottom)) bearP.push(b);
          if (bearP.length > 20) bearP.shift();
        }
        if (bullDet) {
          const b = { top: H[i - 1], bottom: L[i - 1], barStart: i - 1 };
          if (!overlap(bullP, b.top, b.bottom)) bullP.push(b);
          if (bullP.length > 20) bullP.shift();
        }
      }
      // mitigation is only checked on the newest `showLast` blocks, one removal per bar (same as the indicator)
      let cb = 0;
      for (let k = bullP.length - 1; k >= 0; k--) {
        if (cb < showLast) { if (bullP[k].bottom > (o.obMitig === 'Wick' ? L[i] : C[i])) { bullP.splice(k, 1); break; } cb++; }
      }
      cb = 0;
      for (let k = bearP.length - 1; k >= 0; k--) {
        if (cb < showLast) { if (bearP[k].top < (o.obMitig === 'Wick' ? H[i] : C[i])) { bearP.splice(k, 1); break; } cb++; }
      }

      // 2. swing order block markers
      if (i >= 1) {
        const hh = winMax(H, i, mk), hp = winMax(H, i - 1, mk), ll = winMin(L, i, mk), lp = winMin(L, i - 1, mk);
        const bullOB = !isNaN(hp) && H[i] >= hp && H[i] <= hh && C[i] > C[i - 1];
        const bearOB = !isNaN(lp) && L[i] <= lp && L[i] >= ll && C[i] < C[i - 1];
        const isBull = bullOB && lastState !== 1, isBear = bearOB && lastState !== -1;
        if (isBull) { lastState = 1; marks.push({ bar: i, dir: 1 }); }
        else if (isBear) { lastState = -1; marks.push({ bar: i, dir: -1 }); }
      }

      // 3. supply / demand zones from confirmed swing pivots
      const a20 = atr20[i];
      const ph = pivotAt(H, i, sw, true), pl = pivotAt(L, i, sw, false);
      const mkZone = (type, c) => {
        if (isNaN(a20)) return;
        const last = type === 'Supply' ? lastSupply : lastDemand;
        if (i - last < minDist) return;
        let top = H[c], bot = L[c];
        const mid = (top + bot) / 2;
        let zh = top - bot;
        if (zh < a20) { top = mid + a20 / 2; bot = mid - a20 / 2; zh = a20; }   // forced height = 1 x ATR20
        if (zh > a20) { top = mid + a20 / 2; bot = mid - a20 / 2; zh = a20; }   // capped at 1 x ATR20
        let merged = false;
        for (let k = zones.length - 1; k >= Math.max(0, zones.length - 10); k--) {
          const z = zones[k];
          if (z.type === type && !z.broken && top >= z.bottom && bot <= z.top) {
            z.top = Math.max(top, z.top); z.bottom = Math.min(bot, z.bottom); merged = true; break;
          }
        }
        if (!merged) {
          zones.push({ type, top, bottom: bot, startBar: c, retests: 0, broken: false, brokenBar: null, counted: false });
          if (type === 'Supply') lastSupply = i; else lastDemand = i;
          if (zones.length > maxZones * 4) zones.shift();
        }
      };
      if (!isNaN(ph)) mkZone('Supply', i - sw);
      if (!isNaN(pl)) mkZone('Demand', i - sw);

      for (const z of zones) {
        if (z.broken) continue;
        const inZ = H[i] >= z.bottom && L[i] <= z.top;
        if (inZ && !z.counted) { z.retests++; z.counted = true; } else if (!inZ) z.counted = false;
        if (z.type === 'Supply' ? C[i] > z.top : C[i] < z.bottom) { z.broken = true; z.brokenBar = i; }
      }

      // 4. signal: previous bar was a local extreme inside an active zone
      if (i >= 1 && !isNaN(atrS[i])) {
        const h = winMax(H, i, lenZ), hp = winMax(H, i - 1, lenZ), l = winMin(L, i, lenZ), lp = winMin(L, i - 1, lenZ);
        const highPivot = !isNaN(hp) && H[i - 1] === hp && H[i] < h;
        const lowPivot = !isNaN(lp) && L[i - 1] === lp && L[i] > l;
        const add = (dir) => {
          const entry = C[i - 1], sl = dir === 1 ? L[i - 1] : H[i - 1], a = atrS[i];
          trades.push({ dir, bar: i, pivotBar: i - 1, time: T[i], entry, sl, atr: a,
            tp1: entry + dir * a * o.obTp1, tp2: entry + dir * a * o.obTp2,
            stage: 0, done: false, result: null, closeBar: null });
          cnt.fired++;
        };
        if (highPivot && inZone('Supply', h)) add(-1);
        if (lowPivot && inZone('Demand', l)) add(1);
      }
    }

    const last = n - 1, px = C[last];
    const active = zones.filter(z => !z.broken && (last - z.startBar) <= 1000);
    const pick = (type) => active.filter(z => z.type === type).slice(-maxZones);
    const supplyZ = pick('Supply'), demandZ = pick('Demand');
    const above = supplyZ.filter(z => z.bottom > px).sort((a, b) => a.bottom - b.bottom)[0] || null;
    const below = demandZ.filter(z => z.top < px).sort((a, b) => b.top - a.top)[0] || null;
    return {
      kind: 'ob', n, lastTime: T[last], lastClose: px, atr: atrS[last], candles,
      zones, activeZones: supplyZ.concat(demandZ), trades, marks, counters: cnt,
      pressure: { bull: bullP.slice(-showLast), bear: bearP.slice(-showLast) },
      ctx: { inSupply: supplyZ.some(z => px >= z.bottom && px <= z.top), inDemand: demandZ.some(z => px >= z.bottom && px <= z.top),
        nearSupply: above, nearDemand: below, nSupply: supplyZ.length, nDemand: demandZ.length }
    };
  }

  const api = { run, runICT, runOB, DEFAULTS, SETUPS, ORB_PRESETS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GBB = api;
})(typeof window !== 'undefined' ? window : globalThis);
