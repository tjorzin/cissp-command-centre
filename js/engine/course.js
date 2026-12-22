// Deep Course engine: pure functions for diagram layout, the sequence challenge,
// Board challenge scoring and module/domain progress. No DOM here, so it is unit-tested.

export const BOARD_PASS = 0.7;      // share of available Board points needed to pass
export const RECALL_PASS = 0.8;     // share of quick-fire recall marked "knew it"
export const POINTS = { best: 3, defensible: 1, wrong: 0 };

// Greedy word wrap for SVG text (SVG has no automatic wrapping).
export function wrap(text, maxChars) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    if (!line) line = w;
    else if ((line + ' ' + w).length <= maxChars) line += ' ' + w;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

const W = 340;              // viewBox width: fits a 360 px phone with gutters
const LINE = 15;            // text line height
const PAD = 10;

function box(id, x, y, w, label, sub, maxChars, tone) {
  const lines = wrap(label, maxChars);
  const subLines = sub ? wrap(sub, maxChars + 4) : [];
  const h = PAD * 2 + lines.length * LINE + subLines.length * (LINE - 2);
  return { kind: 'box', id, x, y, w, h, lines, subLines, tone };
}

// Vertical flow: one box per step with arrows between. Works for processes and lifecycles.
export function layoutFlow(d) {
  const shapes = [];
  let y = 6;
  d.steps.forEach((s, i) => {
    const b = box(`s${i}`, 20, y, W - 40, `${i + 1}. ${s.label}`, s.sub, 34, i);
    shapes.push(b);
    y += b.h;
    if (i < d.steps.length - 1) { shapes.push({ kind: 'arrow', x1: W / 2, y1: y + 2, x2: W / 2, y2: y + 20 }); y += 22; }
  });
  if (d.loop) shapes.push({ kind: 'loop', x: W - 12, y1: shapes[shapes.length - 1].y + 12, y2: 18 });
  return { w: W, h: y + 6, shapes };
}

// Cycle: steps placed round a circle, arrows following the circle.
export function layoutCycle(d) {
  const n = d.steps.length;
  const r = n > 6 ? 128 : 112;
  const cx = W / 2;
  const cy = r + 44;
  const bw = n > 6 ? 92 : 104;
  const shapes = [{ kind: 'ring', cx, cy, r }];
  const gap = (Math.PI / n) * (n > 6 ? 0.62 : 0.5);
  for (let i = 0; i < n; i++) {
    const a1 = -Math.PI / 2 + (2 * Math.PI * i) / n + gap;
    const a2 = -Math.PI / 2 + (2 * Math.PI * (i + 1)) / n - gap;
    shapes.push({ kind: 'arc', r, x1: cx + r * Math.cos(a1), y1: cy + r * Math.sin(a1), x2: cx + r * Math.cos(a2), y2: cy + r * Math.sin(a2) });
  }
  if (d.centre) {
    const lines = wrap(d.centre, 12);
    const h = PAD + lines.length * LINE;
    shapes.push({ kind: 'box', id: 'centre', x: cx - 50, y: cy - h / 2, w: 100, h, lines, subLines: [], tone: 'centre' });
  }
  d.steps.forEach((s, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
    const x = cx + r * Math.cos(a);
    const y = cy + r * Math.sin(a);
    const lines = wrap(s.label, n > 6 ? 12 : 14);
    const h = PAD + lines.length * LINE;
    shapes.push({ kind: 'box', id: `s${i}`, x: Math.max(2, Math.min(W - bw - 2, x - bw / 2)), y: y - h / 2, w: bw, h, lines, subLines: [], tone: i, num: i + 1 });
  });
  return { w: W, h: cy + r + 44, shapes };
}

// Layers: a stack, top to bottom (OSI, data classification, policy hierarchy).
export function layoutLayers(d) {
  const shapes = [];
  let y = 6;
  const n = d.layers.length;
  d.layers.forEach((l, i) => {
    const shrink = d.pyramid ? Math.round(((n - 1 - i) * 90) / Math.max(1, n - 1)) : 0;
    const x = 10 + shrink / 2;
    const b = box(`s${i}`, x, y, W - 20 - shrink, l.label, l.sub, d.pyramid ? Math.max(16, 34 - Math.round(shrink / 8)) : 34, i);
    shapes.push(b);
    y += b.h + 4;
  });
  return { w: W, h: y + 4, shapes };
}

// Hub and spokes: a centre concept with related items round it.
export function layoutHub(d) {
  const n = d.spokes.length;
  const cx = W / 2;
  const r = 118;
  const cy = r + 42;
  const shapes = [];
  const cLines = wrap(d.centre, 14);
  const cH = PAD * 2 + cLines.length * LINE;
  const centre = { kind: 'box', id: 'centre', x: cx - 58, y: cy - cH / 2, w: 116, h: cH, lines: cLines, subLines: [], tone: 'centre' };
  d.spokes.forEach((s, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
    const x = cx + r * Math.cos(a);
    const y = cy + r * Math.sin(a);
    shapes.push({ kind: 'line', x1: cx, y1: cy, x2: x, y2: y });
    const lines = wrap(s.label, 13);
    const h = PAD + lines.length * LINE;
    shapes.push({ kind: 'box', id: `s${i}`, x: Math.max(2, Math.min(W - 98, x - 48)), y: y - h / 2, w: 96, h, lines, subLines: [], tone: i });
  });
  shapes.push(centre);
  return { w: W, h: cy + r + 40, shapes };
}

// Tree: a root with children, each child with optional leaves listed under it.
export function layoutTree(d) {
  const shapes = [];
  const root = box('root', 70, 6, W - 140, d.root, null, 26, 'centre');
  shapes.push(root);
  let y = root.h + 30;
  d.children.forEach((c, i) => {
    const b = box(`s${i}`, 34, y, W - 44, c.label, c.sub, 32, i);
    shapes.push({ kind: 'elbow', x1: 22, y1: root.h + 6, x2: 34, y2: y + b.h / 2 });
    shapes.push(b);
    y += b.h + 10;
  });
  shapes.unshift({ kind: 'line', x1: 22, y1: root.h / 2 + 6, x2: 22, y2: y - 10 - (shapes[shapes.length - 1].h / 2) });
  shapes.unshift({ kind: 'line', x1: 22, y1: root.h / 2 + 6, x2: 70, y2: root.h / 2 + 6 });
  return { w: W, h: y, shapes };
}

// Quadrant: two axes and four labelled cells (risk responses, data states, control types).
export function layoutQuadrant(d) {
  const top = 28;
  const left = 30;
  const size = W - left - 6;
  const half = size / 2;
  const shapes = [
    { kind: 'axis', x: left, y: top, w: size, h: size, xLabel: d.x, yLabel: d.y }
  ];
  // Order: top-left, top-right, bottom-left, bottom-right.
  d.cells.forEach((c, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const lines = wrap(c.label, 13);
    const subLines = c.sub ? wrap(c.sub, 17) : [];
    shapes.push({ kind: 'cell', id: `s${i}`, x: left + col * half + 4, y: top + row * half + 4, w: half - 8, h: half - 8, lines, subLines, tone: i });
  });
  return { w: W, h: top + size + 34, shapes };
}

export const SVG_TYPES = { flow: layoutFlow, cycle: layoutCycle, layers: layoutLayers, hub: layoutHub, tree: layoutTree, quadrant: layoutQuadrant };
export const HTML_TYPES = ['matrix', 'compare'];

// The items a diagram can show detail for, in their natural order.
export function diagramItems(d) {
  if (d.steps) return d.steps;
  if (d.layers) return d.layers;
  if (d.spokes) return d.spokes;
  if (d.children) return d.children;
  if (d.cells) return d.cells;
  return [];
}

// Sequence challenge: true when the diagram's order is meaningful and has 3 or more steps.
export const canSequence = (d) => !!d.ordered && diagramItems(d).length >= 3;

// Checks a tapped order. Returns { done, correct, wrongAt } where wrongAt is the first slip.
export function checkSequence(items, picked) {
  for (let i = 0; i < picked.length; i++) {
    if (picked[i] !== i) return { done: false, correct: false, wrongAt: i };
  }
  return { done: picked.length === items.length, correct: picked.length === items.length, wrongAt: -1 };
}

// Board challenge scoring. answers: array of option indices per stage (authored order).
export function boardScore(board, answers) {
  const max = board.stages.length * POINTS.best;
  let got = 0;
  board.stages.forEach((st, i) => {
    const o = st.options[answers[i]];
    if (o) got += POINTS[o.verdict] ?? 0;
  });
  return { got, max, share: max ? got / max : 0, passed: max ? got / max >= BOARD_PASS : false };
}

// A module is mastered once its Board challenge is passed and recall is at the bar.
export function moduleStatus(rec) {
  if (!rec) return 'new';
  const recallOk = rec.recallTotal ? rec.recallKnew / rec.recallTotal >= RECALL_PASS : false;
  if (rec.boardBest >= BOARD_PASS && recallOk) return 'mastered';
  if (rec.opened || rec.boardBest != null || rec.recallTotal) return 'started';
  return 'new';
}

export function domainProgress(modules, courseState = {}) {
  const counts = { new: 0, started: 0, mastered: 0 };
  for (const m of modules) counts[moduleStatus(courseState[m.id])]++;
  return { ...counts, total: modules.length };
}

// Topics that apply to an outline: 'both' always; '2024' or '2027' only for that outline.
export const topicApplies = (tag, outlineId) => tag === 'both' || tag === outlineId;
