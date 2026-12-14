/* Head-count pictures for the "follow 1000 ..." activities (Week 13).
   Boxes hold how many people (accounts, fridges, towns) are in a state; arrows
   carry how many of them move in one step. Needs assets/viz.js.

   FLOW.draw(canvas, spec) with
     spec.boxes   [{ id, title, detail?, x, y, tone? }]
                  x, y: the box centre as a fraction of the canvas width and height.
                  detail: a second small line (a premium, an age).
                  tone: 'good' | 'bad' | 'muted' | 'focus' recolours the box border.
     spec.counts  { id: number }   the number shown in the box (rounded, thousands spaced)
     spec.arrows  [{ from, to, n, at?, bend? }]
                  n: number written on the arrow; null draws the arrow without one.
                  at: where along the arrow the number sits (0..1, default 0.5).
                  bend: sideways bow as a fraction of the arrow length (default 0).
                  liftSide: when the number does not fit on a short arrow it is
                  lifted clear of the boxes; -1 (default) puts it above a
                  left-to-right arrow, 1 below (use 1 for a bottom row).
     spec.boxW, spec.boxH   box size in CSS px before the projector font scale
                            (defaults 150 x 66); the box never exceeds spec.maxShare
                            of the width (default 22%).
     spec.unit    word after the count, dropped on narrow screens (default '').
     spec.labels  [{ text, x, y }]  column headings and other plain text, same fractions.
   Counts are expected values: callers pass exact numbers and the picture rounds. */
window.FLOW = (() => {
  const DEFAULT_BOX_W = 150, DEFAULT_BOX_H = 66, MAX_BOX_WIDTH_SHARE = 0.22;
  const ARROW_GAP = 4, HEAD = 9;

  const spaced = v => Math.round(v).toLocaleString('en-US').replace(/,/g, ' ');

  function draw(canvas, spec) {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    const { ctx, w, h } = VIZ.setup(canvas);
    const t = VIZ.theme();
    ctx.clearRect(0, 0, w, h);
    const narrow = w < 560;
    const scale = (parseFloat(VIZ.cssv('--viz-font-scale')) || 1) * (narrow ? 0.85 : 1);
    const px = (size, bold) => (bold ? '700 ' : '') + Math.round(size * scale) + 'px system-ui, sans-serif';
    const bw = Math.min((spec.boxW || DEFAULT_BOX_W) * scale, w * (spec.maxShare || MAX_BOX_WIDTH_SHARE));
    const bh = Math.min((spec.boxH || DEFAULT_BOX_H) * scale, h * 0.3);
    const byId = {};
    spec.boxes.forEach(b => { byId[b.id] = { ...b, cx: b.x * w, cy: b.y * h }; });

    // Point where the line from a box centre towards (tx, ty) leaves the box.
    function edge(b, tx, ty) {
      const dx = tx - b.cx, dy = ty - b.cy;
      const sx = dx ? (bw / 2 + ARROW_GAP) / Math.abs(dx) : Infinity;
      const sy = dy ? (bh / 2 + ARROW_GAP) / Math.abs(dy) : Infinity;
      const s = Math.min(sx, sy);
      return { x: b.cx + dx * s, y: b.cy + dy * s };
    }

    function arrow(a) {
      const A = byId[a.from], B = byId[a.to];
      const len = Math.hypot(B.cx - A.cx, B.cy - A.cy);
      const nx = -(B.cy - A.cy) / len, ny = (B.cx - A.cx) / len;
      const bend = (a.bend || 0) * len;
      const mx = (A.cx + B.cx) / 2 + nx * bend, my = (A.cy + B.cy) / 2 + ny * bend;
      const p0 = edge(A, mx, my), p1 = edge(B, mx, my);
      const at = a.at ?? 0.5;
      // quadratic Bezier through the bowed midpoint
      const q = s => ({ x: (1 - s) ** 2 * p0.x + 2 * (1 - s) * s * mx + s * s * p1.x,
                        y: (1 - s) ** 2 * p0.y + 2 * (1 - s) * s * my + s * s * p1.y });
      ctx.save();
      ctx.strokeStyle = ctx.fillStyle = t.axis;
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.quadraticCurveTo(mx, my, p1.x, p1.y); ctx.stroke();
      const tail = q(0.94), ang = Math.atan2(p1.y - tail.y, p1.x - tail.x);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p1.x - HEAD * Math.cos(ang - 0.42), p1.y - HEAD * Math.sin(ang - 0.42));
      ctx.lineTo(p1.x - HEAD * Math.cos(ang + 0.42), p1.y - HEAD * Math.sin(ang + 0.42));
      ctx.closePath(); ctx.fill();
      if (a.n !== null && a.n !== undefined) {
        // the number sits on a patch of the background so the line never crosses it
        const text = spaced(a.n);
        ctx.font = px(14, true);
        const tw = ctx.measureText(text).width + 10, th = 20 * scale;
        // WHY: on a phone the gap between two boxes in a row can be narrower than
        // the number; then the number is lifted clear of the boxes instead of covering them.
        const visible = Math.hypot(p1.x - p0.x, p1.y - p0.y);
        let p = q(at);
        if (visible < tw + 2 * HEAD) {
          const lift = (bh / 2 + th / 2 + 2) * (a.liftSide || -1);
          p = { x: p.x + nx * lift, y: p.y + ny * lift };
        }
        ctx.fillStyle = t.surface;
        ctx.fillRect(p.x - tw / 2, p.y - th / 2, tw, th);
        ctx.fillStyle = t.ink;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(text, p.x, p.y + 1);
      }
      ctx.restore();
    }

    // Text inside a box shrinks (down to 60%) rather than spilling over the border on narrow screens.
    const MIN_TEXT_SHRINK = 0.6, BOX_TEXT_PADDING = 8;
    function fitText(text, size, bold, x, y) {
      let s = size;
      ctx.font = px(s, bold);
      while (ctx.measureText(text).width > bw - BOX_TEXT_PADDING && s > size * MIN_TEXT_SHRINK) { s -= 0.5; ctx.font = px(s, bold); }
      ctx.fillText(text, x, y);
    }

    function box(b) {
      const tone = { good: t.good, bad: t.bad, muted: t.muted, focus: t.s5 }[b.tone] || t.s1;
      ctx.save();
      ctx.fillStyle = t.region;
      ctx.strokeStyle = tone;
      ctx.lineWidth = b.tone === 'focus' ? 3.5 : b.tone ? 2.5 : 1.5;
      ctx.beginPath(); ctx.roundRect(b.cx - bw / 2, b.cy - bh / 2, bw, bh, 9); ctx.fill(); ctx.stroke();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const lines = b.detail ? 3 : 2, step = bh / (lines + 0.6);
      let y = b.cy - step * (lines - 1) / 2;
      ctx.fillStyle = b.tone === 'bad' ? t.bad : b.tone === 'good' ? t.good : t.ink;
      fitText(b.title, 13, true, b.cx, y);
      if (b.detail) { y += step; ctx.fillStyle = t.ink2; fitText(b.detail, 12, false, b.cx, y); }
      y += step;
      ctx.fillStyle = t.ink;
      const count = spec.counts[b.id];
      const unit = spec.unit && !narrow ? ' ' + spec.unit : '';
      fitText(count === undefined || count === null ? '–' : spaced(count) + unit, 17, true, b.cx, y);
      ctx.restore();
    }

    (spec.arrows || []).forEach(arrow);   // arrows first, boxes on top
    Object.values(byId).forEach(box);
    (spec.labels || []).forEach(l => {
      ctx.save();
      ctx.fillStyle = t.ink2; ctx.font = px(14, true);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(l.text, l.x * w, l.y * h);
      ctx.restore();
    });
  }

  /* A group of N that moves one step at a time through a transition matrix.
     FLOW.follow({ canvas, P, boxes, start, routes, unit, boxW, boxH, maxShare, onChange })
       P       transition matrix; state i is boxes[i]
       start   counts per state at step 0
       routes  [{ from, to, at?, bend? }] the moves drawn as arrows (state indices);
               after a step each arrow carries how many made that move
       onChange(view) runs after every draw, view = { step, counts, flows, settled }
                      flows[i][j]: how many moved from i to j in the last step;
                      settled: the counts no longer change (to 0.05 of one person)
     Returns { step(), reset(start?), setChain({ P, boxes, routes, start }), view() }.
     setChain swaps in a different chain on the same canvas (Freezco's 2-year
     warranty has fewer states); calling follow() twice on one canvas would leave
     the first group redrawing on every resize. Counts stay exact; the picture rounds. */
  function follow(cfg) {
    cfg = { ...cfg };
    let counts, flows, stepNo, settled;
    function reset(start) {
      counts = (start || cfg.start).slice();
      flows = null; stepNo = 0; settled = false;
      redraw();
    }
    function step() {
      flows = counts.map((c, i) => cfg.P[i].map(p => c * p));
      const next = Array.from({ length: cfg.P.length }, (_, j) => flows.reduce((s, row) => s + row[j], 0));
      settled = next.every((v, j) => Math.abs(v - counts[j]) < 0.05);
      counts = next; stepNo++;
      redraw();
    }
    const view = () => ({ step: stepNo, counts: counts.slice(), flows, settled });
    function redraw() {
      const byIndex = {};
      cfg.boxes.forEach((b, i) => { byIndex[b.id] = counts[i]; });
      draw(cfg.canvas, {
        boxes: cfg.boxes, counts: byIndex, unit: cfg.unit, boxW: cfg.boxW, boxH: cfg.boxH, maxShare: cfg.maxShare,
        arrows: cfg.routes.map(r => ({ from: cfg.boxes[r.from].id, to: cfg.boxes[r.to].id, at: r.at, bend: r.bend,
                                       // an arrow nobody used in the last step carries no number
                                       n: flows && flows[r.from][r.to] >= 0.5 ? flows[r.from][r.to] : null })),
      });
      if (cfg.onChange) cfg.onChange(view());
    }
    function setChain(chain) {
      Object.assign(cfg, chain);
      reset();
    }
    reset();                             // counts must exist first: register() draws at once when the canvas is on screen
    VIZ.register(cfg.canvas, redraw);
    return { step, reset, setChain, view };
  }

  return { draw, follow, spaced };
})();
