/* ------------------------------------------------------------------
   Gotta Have Money to Make Money? — interactive charts
   Plain JavaScript + SVG. Data: data/site_data.js (window.SITE_DATA),
   produced by scripts/export_site_data.py from the authors' raw data.
------------------------------------------------------------------- */
(function () {
  "use strict";

  const D = window.SITE_DATA;
  const SVGNS = "http://www.w3.org/2000/svg";
  const tip = document.getElementById("tooltip");

  /* ============================ helpers ============================ */
  const fmt = (x, d = 2) => Number(x).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmt0 = (x) => Number(x).toLocaleString("en-US", { maximumFractionDigits: 0 });
  const signed = (x, d = 2) => (x >= 0 ? "+" : "−") + fmt(Math.abs(x), d);

  function el(tag, attrs = {}, parent) {
    const n = document.createElementNS(SVGNS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function text(parent, x, y, str, attrs = {}) {
    const t = el("text", Object.assign({ x, y }, attrs), parent);
    t.textContent = str;
    return t;
  }
  function scale(d0, d1, r0, r1) {
    const f = (v) => r0 + ((v - d0) / (d1 - d0)) * (r1 - r0);
    f.inv = (p) => d0 + ((p - r0) / (r1 - r0)) * (d1 - d0);
    return f;
  }
  function niceTicks(min, max, count = 6) {
    const span = max - min || 1;
    const step0 = span / count;
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const err = step0 / mag;
    const step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
    const ticks = [];
    for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) ticks.push(+v.toFixed(10));
    return { ticks, step };
  }
  function showTip(container, x, y, nodes) {
    tip.replaceChildren(...nodes);
    const r = container.getBoundingClientRect();
    tip.style.left = r.left + window.scrollX + x + "px";
    tip.style.top = r.top + window.scrollY + y + "px";
    tip.style.opacity = 1;
  }
  function hideTip() { tip.style.opacity = 0; }
  function line(strong, rest) {
    const div = document.createElement("div");
    if (strong) { const s = document.createElement("strong"); s.textContent = strong; div.appendChild(s); }
    if (rest) { const m = document.createElement("span"); m.className = "muted"; m.textContent = (strong ? "  " : "") + rest; div.appendChild(m); }
    return div;
  }
  function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  // Segmented buttons -> state
  function bindSeg(name, state, key, onChange) {
    const seg = document.querySelector(`.seg[data-ctrl="${name}"]`);
    seg.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b || b.disabled) return;
      seg.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", x === b ? "true" : "false"));
      state[key] = b.dataset.val;
      onChange();
    });
    return seg;
  }

  // Axes + grid in a plot area
  function drawAxes(g, xs, ys, xt, yt, w, h, xTitle, yTitle, xFmt = fmt0, yFmt = fmt0) {
    const grid = el("g", { class: "grid" }, g);
    yt.forEach((v) => {
      el("line", { x1: 0, x2: w, y1: ys(v), y2: ys(v) }, grid);
      text(g, -8, ys(v) + 4, yFmt(v), { "text-anchor": "end" });
    });
    el("line", { x1: 0, x2: w, y1: h, y2: h, class: "baseline" }, g);
    xt.forEach((v) => text(g, xs(v), h + 18, xFmt(v), { "text-anchor": "middle" }));
    if (xTitle) text(g, w / 2, h + 40, xTitle, { "text-anchor": "middle", class: "axis-title" });
    if (yTitle) text(g, -48, h / 2, yTitle, { "text-anchor": "middle", class: "axis-title", transform: `rotate(-90 -48 ${h / 2})` });
  }

  /* ============== small linear algebra: quadratic OLS with CI ============== */
  function inv3(m) {
    const [a, b, c] = m[0], [d, e, f] = m[1], [g, h, i] = m[2];
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    return [
      [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
      [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
      [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
    ];
  }
  function tQuantile975(df) { // Cornish-Fisher style approximation, accurate to ~1e-3 for df > 10
    const z = 1.959964;
    return z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df * df);
  }
  // y = b0 + b1 x + b2 x^2, classical (non-clustered) SEs, as in ggplot's geom_smooth(method = "lm")
  function quadFit(xs, ys) {
    const n = xs.length;
    const s = Math.max(...xs.map(Math.abs)) || 1;
    const XtX = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], Xty = [0, 0, 0];
    for (let k = 0; k < n; k++) {
      const u = xs[k] / s, r = [1, u, u * u];
      for (let i = 0; i < 3; i++) { Xty[i] += r[i] * ys[k]; for (let j = 0; j < 3; j++) XtX[i][j] += r[i] * r[j]; }
    }
    const V = inv3(XtX);
    const b = [0, 1, 2].map((i) => V[i][0] * Xty[0] + V[i][1] * Xty[1] + V[i][2] * Xty[2]);
    let ssr = 0;
    for (let k = 0; k < n; k++) { const u = xs[k] / s; ssr += (ys[k] - (b[0] + b[1] * u + b[2] * u * u)) ** 2; }
    const s2 = ssr / (n - 3), t = tQuantile975(n - 3);
    return (x) => {
      const r = [1, x / s, (x / s) ** 2];
      const yhat = b[0] + b[1] * r[1] + b[2] * r[2];
      let q = 0;
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) q += r[i] * V[i][j] * r[j];
      const half = t * Math.sqrt(s2 * q);
      return { y: yhat, lo: yhat - half, hi: yhat + half };
    };
  }
  // Same rule as winsor_both() in R/4_figures.R
  function winsorBoth(arr, p) {
    if (!p) return arr.slice();
    const o = arr.slice().sort((a, b) => a - b), n = o.length, k = Math.floor(n * p);
    const lo = o[k], hi = o[n - k - 1];
    return arr.map((v) => Math.min(hi, Math.max(lo, v)));
  }

  /* ======================= data shaping ======================= */
  const COL = Object.fromEntries(D.points_columns.map((c, i) => [c, i]));
  const rows = D.points.map((r) => ({
    firm: r[COL.firm], year: r[COL.year], raw: r[COL.liq_raw], w1: r[COL.liq_w01], w5: r[COL.liq_w05],
    price: r[COL.final_price], low: r[COL.low_initial_liquidity],
  }));
  const byFirm = {};
  rows.forEach((r) => { (byFirm[r.firm] = byFirm[r.firm] || {})[r.year] = r; });
  const diffs = Object.keys(byFirm).map((f) => {
    const a = byFirm[f][2018], b = byFirm[f][2019];
    return { firm: +f, dx: b.raw - a.raw, dy: b.price - a.price, low: a.low };
  });

  /* ================== CHART 1: liquidity vs price ================== */
  const s1 = { view: "levels", year: "both", group: "all", wins: "w1", dots: true };
  const c1 = document.getElementById("chart1");
  const yearSeg = bindSeg("year", s1, "year", draw1);
  bindSeg("view", s1, "view", draw1);
  bindSeg("group", s1, "group", draw1);
  bindSeg("wins", s1, "wins", draw1);
  document.getElementById("show-dots").addEventListener("change", (e) => { s1.dots = e.target.checked; draw1(); });

  function draw1() {
    const levels = s1.view === "levels";
    yearSeg.querySelectorAll("button").forEach((b) => (b.disabled = !levels));
    const p = { w0: 0, w1: 0.01, w5: 0.05 }[s1.wins];
    const keepGroup = (low) => s1.group === "all" || (s1.group === "low" ? low === 1 : low === 0);

    let pts;
    if (levels) {
      pts = rows.filter((r) => keepGroup(r.low) && (s1.year === "both" || r.year === +s1.year))
        .map((r) => ({ x: r[s1.wins === "w0" ? "raw" : s1.wins], y: r.price, r }));
    } else {
      const wdx = winsorBoth(diffs.map((d) => d.dx), p);
      pts = diffs.map((d, i) => ({ x: wdx[i], y: d.dy, r: d })).filter((q) => keepGroup(q.r.low));
    }
    const fit = quadFit(pts.map((q) => q.x), pts.map((q) => q.y));

    // geometry
    const W = c1.clientWidth, H = Math.max(300, Math.min(440, W * 0.55));
    const m = { l: 62, r: 16, t: 12, b: 50 }, w = W - m.l - m.r, h = H - m.t - m.b;
    const xmin = levels ? 0 : Math.min(...pts.map((q) => q.x)), xmax = Math.max(...pts.map((q) => q.x));
    const xT = niceTicks(xmin, xmax, W < 560 ? 4 : 7);
    const x0 = levels ? 0 : Math.min(xmin, xT.ticks[0]), x1 = Math.max(xmax, xT.ticks[xT.ticks.length - 1]);
    const N = 120, curve = [];
    for (let i = 0; i <= N; i++) { const xv = xmin + ((xmax - xmin) * i) / N; curve.push(Object.assign({ x: xv }, fit(xv))); }
    let ylo, yhi;
    if (s1.dots) { ylo = Math.min(...pts.map((q) => q.y)); yhi = Math.max(...pts.map((q) => q.y)); }
    else { ylo = Math.min(...curve.map((c) => c.lo)); yhi = Math.max(...curve.map((c) => c.hi)); }
    const yT = niceTicks(ylo, yhi, 6);
    const y0 = Math.min(ylo, yT.ticks[0]), y1 = Math.max(yhi, yT.ticks[yT.ticks.length - 1]);
    const xs = scale(x0, x1, 0, w), ys = scale(y0, y1, h, 0);

    const svg = el("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img",
      "aria-label": levels ? "Scatter plot of final price against household cash per person, with a fitted curve" : "Scatter plot of the change in final price against the change in household cash per person, with a fitted curve" });
    const g = el("g", { transform: `translate(${m.l},${m.t})` }, svg);
    drawAxes(g, xs, ys, xT.ticks.filter((v) => v >= x0 && v <= x1), yT.ticks, w, h,
      levels ? "Household cash per person (GH¢)" : "Change in household cash per person, 2018→2019 (GH¢)",
      levels ? "Final price (GH¢)" : "Change in final price (GH¢)");
    if (!levels) {
      el("line", { x1: xs(0), x2: xs(0), y1: 0, y2: h, class: "zero" }, g);
      el("line", { x1: 0, x2: w, y1: ys(0), y2: ys(0), class: "zero" }, g);
    }
    // CI band and curve
    const band = curve.map((c) => `${xs(c.x)},${ys(c.hi)}`).concat(curve.slice().reverse().map((c) => `${xs(c.x)},${ys(c.lo)}`));
    el("polygon", { points: band.join(" "), fill: cssVar("--band-1") }, g);
    // dots
    if (s1.dots) {
      const dg = el("g", {}, g);
      pts.forEach((q) => el("circle", { cx: xs(q.x), cy: ys(q.y), r: 3.6, fill: cssVar("--dot") }, dg));
    }
    el("path", { d: "M" + curve.map((c) => `${xs(c.x)},${ys(c.y)}`).join("L"), fill: "none", stroke: cssVar("--series-1"), "stroke-width": 2.5, "stroke-linejoin": "round" }, g);

    // hover layer
    const hl = el("g", {}, g);
    const hit = el("rect", { x: 0, y: 0, width: w, height: h, fill: "transparent" }, g);
    hit.addEventListener("pointermove", (ev) => {
      const r = svg.getBoundingClientRect();
      const px = ev.clientX - r.left - m.l, py = ev.clientY - r.top - m.t;
      hl.replaceChildren();
      let best = null, bd = 1e9;
      if (s1.dots) pts.forEach((q) => { const d = Math.hypot(xs(q.x) - px, ys(q.y) - py); if (d < bd) { bd = d; best = q; } });
      if (best && bd < 22) {
        el("circle", { cx: xs(best.x), cy: ys(best.y), r: 6, fill: "none", stroke: cssVar("--ink"), "stroke-width": 2 }, hl);
        const nodes = levels
          ? [line(`GH¢${fmt(best.y)}`, "final price"), line(`GH¢${fmt0(best.x)}`, "cash per person" + (best.r.raw !== best.x ? ` (reported GH¢${fmt0(best.r.raw)}, capped)` : "")), line("", `Tailor #${best.r.firm} · ${best.r.year}`)]
          : [line(`${signed(best.y)} GH¢`, "change in price"), line(`${signed(best.x, 0)} GH¢`, "change in cash per person"), line("", `Tailor #${best.r.firm} · 2018→2019`)];
        showTip(c1, m.l + xs(best.x), m.t + ys(best.y), nodes);
      } else {
        const xv = Math.min(xmax, Math.max(xmin, xs.inv(px))), f = fit(xv);
        el("line", { x1: xs(xv), x2: xs(xv), y1: 0, y2: h, stroke: cssVar("--ink-3"), "stroke-width": 1 }, hl);
        el("circle", { cx: xs(xv), cy: ys(f.y), r: 5, fill: cssVar("--series-1"), stroke: cssVar("--surface"), "stroke-width": 2 }, hl);
        const nodes = [line(`GH¢${fmt(f.y)}`, levels ? "fitted price" : "fitted change in price"),
          line("", `95% CI ${fmt(f.lo)} to ${fmt(f.hi)}`),
          line("", (levels ? "at cash of GH¢" : "at a cash change of GH¢") + (levels ? fmt0(xv) : signed(xv, 0)))];
        showTip(c1, m.l + xs(xv), m.t + ys(f.hi), nodes);
      }
    });
    hit.addEventListener("pointerleave", () => { hl.replaceChildren(); hideTip(); });
    c1.replaceChildren(svg);

    // legend + title + readout
    const lg = document.getElementById("legend1");
    lg.replaceChildren();
    const mk = (cls, color, label) => { const s = document.createElement("span"); const i = document.createElement("i"); i.className = cls; i.style.background = color; s.append(i, document.createTextNode(label)); lg.appendChild(s); };
    if (s1.dots) mk("dot", cssVar("--dot"), levels ? "One tailor in one year" : "One tailor (change 2018→2019)");
    mk("line", cssVar("--series-1"), "Fitted curve");
    mk("", cssVar("--band-1"), "95% confidence band");
    document.getElementById("fig1-title").textContent = levels ? "Final price by household cash per person" : "Change in price vs. change in cash, same tailor";
    document.getElementById("fig1-sub").textContent = (levels ? "Each dot is one tailor in one year" : "Each dot is one tailor; positive = higher in 2019 than in 2018") + " · curve: quadratic fit with 95% confidence band";

    const ro = document.getElementById("readout1");
    const nObs = pts.length;
    if (levels) {
      const xA = 0, xB = Math.min(1000, xmax), a = fit(xA), b = fit(xB);
      ro.textContent = `Fitted price at GH¢0 cash per person: GH¢${fmt(a.y)}. At GH¢${fmt0(xB)}: GH¢${fmt(b.y)} (${signed(b.y - a.y)} GH¢). Based on ${nObs} observations.`;
    } else {
      const xB = Math.min(500, xmax), a = fit(0), b = fit(xB);
      ro.textContent = `A tailor whose cash per person rose by GH¢${fmt0(xB)} is predicted to change her price by ${signed(b.y)} GH¢, compared with ${signed(a.y)} GH¢ for a tailor whose cash did not change. Based on ${nObs} tailors.`;
    }
  }

  /* ================== TABLE + CHART 2: regressions ================== */
  const PUBLISHED = {
    final: { b: [0.709, 0.783, 0.813, 0.689], se: [0.183, 0.170, 0.233, 0.237] },
    first: { b: [0.809, 0.850, 0.571, 0.347], se: [0.292, 0.284, 0.395, 0.404] },
    rounds: { b: [0.179, 0.195, 0.181, 0.153], se: [0.0451, 0.0414, 0.0632, 0.0645] },
  };
  const OUTNAME = { final: "final price", first: "first asking price", rounds: "number of haggling rounds" };
  const SPEC = ["No controls", "+ Survey conditions", "+ Tailor fixed effects", "+ Changing circumstances"];
  const s2 = { outcome: "final", twins: "w1", tgroup: "all", units: "abs" };
  ["outcome", "twins", "tgroup", "units"].forEach((k) => bindSeg(k, s2, k, draw2));
  const stars = (p) => (p < 0.001 ? "***" : p < 0.01 ? "**" : p < 0.05 ? "*" : "");

  function draw2() {
    const R = D.regressions[`${s2.outcome}|${s2.twins}|${s2.tgroup}`];
    const pct = s2.units === "pct";
    const isRounds = s2.outcome === "rounds";
    const conv = (v) => (pct ? (v / R.mean_y) * 100 : v);
    const dp = pct ? 1 : isRounds ? 3 : 3;
    const show = (v) => (pct ? fmt(conv(v), dp) + "%" : fmt(v, dp));
    const isDefault = s2.twins === "w1" && s2.tgroup === "all";
    const pub = PUBLISHED[s2.outcome];
    const matches = isDefault && R.rows.every((r, i) => Math.abs(r.b - pub.b[i]) < 0.0006 && Math.abs(r.se - pub.se[i]) < (isRounds ? 0.00006 : 0.0006));

    const t = document.getElementById("regtable");
    t.replaceChildren();
    const thead = t.createTHead(), hr = thead.insertRow();
    const h0 = document.createElement("th");
    h0.textContent = "Outcome: " + OUTNAME[s2.outcome];
    hr.appendChild(h0);
    SPEC.forEach((nm, i) => {
      const th = document.createElement("th");
      th.textContent = `(${i + 1})`;
      const sp = document.createElement("span"); sp.className = "colname"; sp.textContent = nm; th.appendChild(sp);
      hr.appendChild(th);
    });
    const tb = t.createTBody();
    const addRow = (cls, label, cells, cellCls) => {
      const tr = tb.insertRow(); if (cls) tr.className = cls;
      const td0 = tr.insertCell(); td0.textContent = label;
      if (cls === "coef" && matches) { const b = document.createElement("span"); b.className = "match"; b.textContent = "✓ matches paper"; td0.appendChild(b); }
      cells.forEach((c, i) => { const td = tr.insertCell(); td.textContent = c; if (cellCls) td.className = cellCls[i] || ""; if (i === 3) td.classList.add("hl"); });
    };
    addRow("coef", "Cash per person (1 SD)", R.rows.map((r) => show(r.b) + stars(r.p)));
    addRow("se", "", R.rows.map((r) => "(" + show(r.se) + ")"));
    if (isDefault && !pct) addRow("paper", "Published (Table 1)", pub.b.map((b, i) => `${fmt(b, 3)} (${fmt(pub.se[i], isRounds ? 4 : 3)})`));
    const yn = (arr) => arr.map((v) => (v ? "Yes" : "No"));
    const ync = (arr) => arr.map((v) => (v ? "yes" : "no"));
    addRow("sep", "Survey conditions", yn([0, 1, 1, 1]), ync([0, 1, 1, 1]));
    addRow("", "Tailor fixed effects", yn([0, 0, 1, 1]), ync([0, 0, 1, 1]));
    addRow("", "Changing circumstances", yn([0, 0, 0, 1]), ync([0, 0, 0, 1]));
    addRow("sep", "Observations", R.rows.map((r) => String(r.n)));
    addRow("", "Tailors", R.rows.map(() => String(R.firms)));

    // coefficient plot
    const c2 = document.getElementById("chart2");
    const W = c2.clientWidth, rowH = 42, m = { l: W < 560 ? 150 : 190, r: 20, t: 8, b: 44 };
    const H = m.t + m.b + rowH * 4, w = W - m.l - m.r, h = rowH * 4;
    const vals = R.rows.map((r) => ({ b: conv(r.b), lo: conv(r.b - 1.96 * r.se), hi: conv(r.b + 1.96 * r.se), p: r.p }));
    const pubv = isDefault ? pub.b.map(conv) : null;
    let lo = Math.min(0, ...vals.map((v) => v.lo)), hi = Math.max(...vals.map((v) => v.hi));
    const xT = niceTicks(lo, hi, W < 560 ? 4 : 6);
    lo = Math.min(lo, xT.ticks[0]); hi = Math.max(hi, xT.ticks[xT.ticks.length - 1]);
    const xs = scale(lo, hi, 0, w);
    const svg = el("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Coefficient plot with 95% confidence intervals for the four specifications" });
    const g = el("g", { transform: `translate(${m.l},${m.t})` }, svg);
    const grid = el("g", { class: "grid" }, g);
    xT.ticks.forEach((v) => { el("line", { x1: xs(v), x2: xs(v), y1: 0, y2: h }, grid); text(g, xs(v), h + 18, pct ? fmt(v, 0) + "%" : fmt(v, isRounds ? 2 : 1), { "text-anchor": "middle" }); });
    el("line", { x1: xs(0), x2: xs(0), y1: 0, y2: h, class: "baseline" }, g);
    text(g, w / 2, h + 38, pct ? "Effect of 1 SD more cash, % of average outcome" : isRounds ? "Effect of 1 SD more cash (rounds)" : "Effect of 1 SD more cash (GH¢)", { "text-anchor": "middle", class: "axis-title" });
    const blue = cssVar("--series-1"), surf = cssVar("--surface");
    vals.forEach((v, i) => {
      const cy = i * rowH + rowH / 2;
      text(g, -12, cy + 4, `(${i + 1}) ${SPEC[i]}`, { "text-anchor": "end" });
      const row = el("g", { tabindex: 0, role: "img", "aria-label": `Specification ${i + 1}: ${fmt(v.b, 2)}, 95% CI ${fmt(v.lo, 2)} to ${fmt(v.hi, 2)}` }, g);
      el("line", { x1: xs(v.lo), x2: xs(v.hi), y1: cy, y2: cy, stroke: blue, "stroke-width": 2, "stroke-linecap": "round" }, row);
      el("line", { x1: xs(v.lo), x2: xs(v.lo), y1: cy - 6, y2: cy + 6, stroke: blue, "stroke-width": 2 }, row);
      el("line", { x1: xs(v.hi), x2: xs(v.hi), y1: cy - 6, y2: cy + 6, stroke: blue, "stroke-width": 2 }, row);
      if (pubv) el("path", { d: `M${xs(pubv[i])},${cy - 7}l6,7l-6,7l-6,-7z`, fill: "none", stroke: cssVar("--ink-2"), "stroke-width": 1.5 }, row);
      el("circle", { cx: xs(v.b), cy, r: 6, fill: blue, stroke: surf, "stroke-width": 2 }, row);
      const hitR = el("rect", { x: -m.l, y: i * rowH, width: W, height: rowH, fill: "transparent" }, row);
      const showRow = () => {
        const u = pct ? "%" : isRounds ? " rounds" : " GH¢";
        showTip(c2, m.l + xs(v.b), m.t + cy - 8, [line(`${fmt(v.b, pct ? 1 : 3)}${u}`, `(${i + 1}) ${SPEC[i]}`), line("", `95% CI ${fmt(v.lo, pct ? 1 : 2)} to ${fmt(v.hi, pct ? 1 : 2)} · p = ${fmt(v.p, 3)}`)]);
        hitR.setAttribute("fill", "color-mix(in srgb, " + blue + " 7%, transparent)");
      };
      const off = () => { hideTip(); hitR.setAttribute("fill", "transparent"); };
      row.addEventListener("pointerenter", showRow); row.addEventListener("pointerleave", off);
      row.addEventListener("focus", showRow); row.addEventListener("blur", off);
    });
    c2.replaceChildren(svg);
    if (pubv) {
      const lg = document.createElement("div"); lg.className = "legend";
      lg.innerHTML = '<span><svg width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="' + blue + '"/></svg>Our estimate with 95% CI</span><span><svg width="14" height="14" aria-hidden="true"><path d="M7,1l6,6l-6,6l-6,-6z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>Published estimate</span>';
      c2.appendChild(lg);
    }

    // readout
    const r4 = R.rows[3], r3 = R.rows[2];
    const grp = { all: "all tailors", low: "tailors who were cash-poor in 2018", high: "tailors who were cash-rich in 2018" }[s2.tgroup];
    const unitTxt = isRounds ? ` more rounds of haggling (the average is ${fmt(R.mean_y, 2)})` : ` GH¢ higher ${OUTNAME[s2.outcome]} (the average is GH¢${fmt(R.mean_y, 2)})`;
    const sig = r4.p < 0.05 ? `statistically significant (p = ${fmt(r4.p, 3)})` : `not statistically significant at the 5% level (p = ${fmt(r4.p, 2)})`;
    document.getElementById("readout2").textContent =
      `Strictest version, column (4), ${grp}: a year with one standard deviation more cash goes with ${fmt(r4.b, isRounds ? 2 : 2)}${unitTxt}, i.e. ${signed((r4.b / R.mean_y) * 100, 1)}%. This is ${sig}. Column (3), without the changing-circumstances controls: ${fmt(r3.b, 2)}.`;
  }

  /* ================== CHART 3: Nash bargaining model ================== */
  const V = 30;
  const s3 = { sigma: 1.5, omega: 10 };
  const sigIn = document.getElementById("sigma"), omIn = document.getElementById("omega");
  sigIn.addEventListener("input", () => { s3.sigma = +sigIn.value; draw3(); });
  omIn.addEventListener("input", () => { s3.omega = +omIn.value; draw3(); });
  function u(c, sg) { return sg === 0 ? c : Math.abs(sg - 1) < 1e-6 ? Math.log(c) : Math.pow(c, 1 - sg) / (1 - sg); }
  function pStar(om, sg) {
    if (sg === 0) return V / 2;
    const f = (p) => (u(om + p, sg) - u(om, sg)) * (V - p);
    let a = 0, b = V; const gr = (Math.sqrt(5) - 1) / 2;
    let c = b - gr * (b - a), d = a + gr * (b - a);
    for (let i = 0; i < 80; i++) {
      if (f(c) > f(d)) b = d; else a = c;
      c = b - gr * (b - a); d = a + gr * (b - a);
    }
    return (a + b) / 2;
  }
  function draw3() {
    document.getElementById("sigma-val").textContent = fmt(s3.sigma, 1) + (s3.sigma === 0 ? " (risk-neutral)" : "");
    document.getElementById("omega-val").textContent = "GH¢" + s3.omega;
    const c3 = document.getElementById("chart3");
    const W = c3.clientWidth, H = Math.max(260, Math.min(360, W * 0.45));
    const m = { l: 62, r: 20, t: 12, b: 50 }, w = W - m.l - m.r, h = H - m.t - m.b;
    const xs = scale(0, 100, 0, w), ys = scale(0, 16, h, 0);
    const svg = el("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Line chart of the model's bargained price against the seller's cash" });
    const g = el("g", { transform: `translate(${m.l},${m.t})` }, svg);
    drawAxes(g, xs, ys, [0, 20, 40, 60, 80, 100], [0, 4, 8, 12, 16], w, h, "Seller's cash cushion ω (GH¢)", "Agreed price p* (GH¢)");
    const pts = []; for (let om = 1; om <= 100; om += 0.5) pts.push([om, pStar(om, s3.sigma)]);
    el("line", { x1: xs(0), x2: xs(100), y1: ys(15), y2: ys(15), stroke: cssVar("--ink-3"), "stroke-width": 2, "stroke-dasharray": "5 4" }, g);
    text(g, w - 4, ys(15) - 6, "Risk-neutral seller: always GH¢15", { "text-anchor": "end" });
    el("path", { d: "M" + pts.map((p) => `${xs(p[0])},${ys(p[1])}`).join("L"), fill: "none", stroke: cssVar("--series-1"), "stroke-width": 2.5 }, g);
    const pm = pStar(s3.omega, s3.sigma);
    el("line", { x1: xs(s3.omega), x2: xs(s3.omega), y1: ys(pm), y2: h, stroke: cssVar("--ink-3"), "stroke-dasharray": "2 3" }, g);
    el("circle", { cx: xs(s3.omega), cy: ys(pm), r: 7, fill: cssVar("--series-1"), stroke: cssVar("--surface"), "stroke-width": 2 }, g);
    const lx = xs(s3.omega) + (s3.omega > 70 ? -10 : 10);
    text(g, lx, ys(pm) + 22, `GH¢${fmt(pm)}`, { "text-anchor": s3.omega > 70 ? "end" : "start", style: "font-weight:700; fill: var(--ink); font-size: 13px" });
    // hover crosshair
    const hl = el("g", {}, g);
    const hit = el("rect", { x: 0, y: 0, width: w, height: h, fill: "transparent" }, g);
    hit.addEventListener("pointermove", (ev) => {
      const r = svg.getBoundingClientRect();
      const om = Math.max(1, Math.min(100, xs.inv(ev.clientX - r.left - m.l))), p = pStar(om, s3.sigma);
      hl.replaceChildren();
      el("line", { x1: xs(om), x2: xs(om), y1: 0, y2: h, stroke: cssVar("--ink-3") }, hl);
      el("circle", { cx: xs(om), cy: ys(p), r: 4.5, fill: cssVar("--series-1") }, hl);
      showTip(c3, m.l + xs(om), m.t + ys(p), [line(`GH¢${fmt(p)}`, "agreed price"), line("", `seller's cash GH¢${fmt0(om)}`)]);
    });
    hit.addEventListener("pointerleave", () => { hl.replaceChildren(); hideTip(); });
    c3.replaceChildren(svg);
    const lg = document.getElementById("legend3");
    lg.innerHTML = "";
    [["line", cssVar("--series-1"), `Seller with risk aversion σ = ${fmt(s3.sigma, 1)}`], ["line", cssVar("--ink-3"), "Risk-neutral seller (σ = 0)"]].forEach(([c, col, lab]) => {
      const s = document.createElement("span"); const i = document.createElement("i"); i.className = c; i.style.background = col; s.append(i, document.createTextNode(lab)); lg.appendChild(s);
    });
    const p5 = pStar(5, s3.sigma), p50 = pStar(50, s3.sigma);
    document.getElementById("readout3").textContent = s3.sigma === 0
      ? "A risk-neutral seller does not care about the cushion: she always splits the GH¢30 surplus evenly. Cash cannot affect the price."
      : `With σ = ${fmt(s3.sigma, 1)}, a seller with GH¢5 of cash settles at GH¢${fmt(p5)}, while one with GH¢50 gets GH¢${fmt(p50)}: ${signed(p50 - p5)} GH¢ just for being less desperate. At GH¢${s3.omega}, the model predicts GH¢${fmt(pm)}.`;
  }

  /* ================== CHART 4: experiment ================== */
  const s4 = { day: "all" };
  bindSeg("day", s4, "day", draw4);
  function draw4() {
    const E = D.experiment;
    const c4 = document.getElementById("chart4");
    const W = c4.clientWidth, H = 300, m = { l: 62, r: 20, t: 16, b: 44 }, w = W - m.l - m.r, h = H - m.t - m.b;
    const groups = [["all", "All days"], ["day1", "Day 1"], ["day2", "Day 2"]];
    const ys = scale(10, 17, h, 0), band = w / 3;
    const svg = el("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Average amount kept in the bargaining game by endowment group and survey day" });
    const g = el("g", { transform: `translate(${m.l},${m.t})` }, svg);
    const grid = el("g", { class: "grid" }, g);
    [10, 11, 12, 13, 14, 15, 16, 17].forEach((v) => { el("line", { x1: 0, x2: w, y1: ys(v), y2: ys(v) }, grid); text(g, -8, ys(v) + 4, String(v), { "text-anchor": "end" }); });
    text(g, -46, h / 2, "Amount kept (GH¢)", { "text-anchor": "middle", class: "axis-title", transform: `rotate(-90 -46 ${h / 2})` });
    const arms = [["high", "GH¢25 start", cssVar("--series-1")], ["low", "GH¢5 start", cssVar("--series-2")]];
    groups.forEach(([k, lab], gi) => {
      const cx = band * gi + band / 2, active = k === s4.day;
      const gg = el("g", { opacity: active ? 1 : 0.35 }, g);
      text(gg, cx, h + 22, lab, { "text-anchor": "middle", style: active ? "font-weight:700; fill: var(--ink)" : "" });
      arms.forEach(([a, alab, col], ai) => {
        const v = E[k][a], x = cx + (ai === 0 ? -22 : 22);
        const lo = v.mean - 1.96 * v.se, hi = v.mean + 1.96 * v.se;
        el("line", { x1: x, x2: x, y1: ys(lo), y2: ys(hi), stroke: col, "stroke-width": 2 }, gg);
        el("line", { x1: x - 6, x2: x + 6, y1: ys(lo), y2: ys(lo), stroke: col, "stroke-width": 2 }, gg);
        el("line", { x1: x - 6, x2: x + 6, y1: ys(hi), y2: ys(hi), stroke: col, "stroke-width": 2 }, gg);
        el("circle", { cx: x, cy: ys(v.mean), r: 7, fill: col, stroke: cssVar("--surface"), "stroke-width": 2 }, gg);
        if (active) text(gg, x + (ai === 0 ? -12 : 12), ys(v.mean) + 4, fmt(v.mean), { "text-anchor": ai === 0 ? "end" : "start", style: "font-weight:700; fill: var(--ink)" });
        const hitc = el("circle", { cx: x, cy: ys(v.mean), r: 16, fill: "transparent", tabindex: 0 }, gg);
        const on = () => showTip(c4, m.l + x, m.t + ys(v.mean) - 6, [line(`GH¢${fmt(v.mean)}`, alab), line("", `${lab} · ${v.n} tailors · 95% CI ${fmt(lo)}–${fmt(hi)}`)]);
        hitc.addEventListener("pointerenter", on); hitc.addEventListener("focus", on);
        hitc.addEventListener("pointerleave", hideTip); hitc.addEventListener("blur", hideTip);
      });
    });
    c4.replaceChildren(svg);
    const lg = document.getElementById("legend4"); lg.innerHTML = "";
    arms.forEach(([, lab, col]) => { const s = document.createElement("span"); const i = document.createElement("i"); i.className = "dot"; i.style.background = col; s.append(i, document.createTextNode(lab + " (randomly assigned)")); lg.appendChild(s); });
    const v = E[s4.day], diff = v.high.mean - v.low.mean;
    const msg = {
      all: `Across both days, tailors who were randomly given GH¢25 kept GH¢${fmt(v.high.mean)} on average, versus GH¢${fmt(v.low.mean)} for those given GH¢5: a difference of ${signed(diff)} GH¢ (about ${fmt((diff / v.low.mean) * 100, 0)}%).`,
      day1: `On Day 1 the gap is largest: ${signed(diff)} GH¢. The GH¢5 group settled for much less.`,
      day2: `On Day 2 the gap almost vanishes (${signed(diff)} GH¢): the GH¢5 group “caught up”. The authors suspect word spread overnight about how far the tablet would go, which contaminates the comparison.`,
    }[s4.day];
    document.getElementById("readout4").textContent = msg;
  }

  /* ============================ init ============================ */
  function drawAll() { draw1(); draw2(); draw3(); draw4(); }
  drawAll();
  let rt;
  window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(drawAll, 120); });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", drawAll);
})();
