// Deep Course: every exam objective as a module with a nitty-gritty breakdown, an
// interactive diagram, the examiner's lens, quick-fire recall and a Board challenge
// (a staged scenario where the Board scores each decision). Content is loaded per domain
// from data/course/d<n>.json so the app shell stays light.
import { h, toast } from '../ui.js';
import { activeOutline, domainsFor, formatWeight } from '../domains.js';
import { bankFor, launch } from './questions.js';
import { buildPractice } from '../engine/bank.js';
import { mulberry32, newSeed, shuffle } from '../engine/rng.js';
import {
  SVG_TYPES, diagramItems, canSequence, checkSequence, boardScore, moduleStatus, domainProgress,
  topicApplies, BOARD_PASS, RECALL_PASS
} from '../engine/course.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const cache = new Map();
const put = (el, ...kids) => el.replaceChildren(...kids.filter((k) => k != null && k !== false));

function loadDomain(n) {
  if (!cache.has(n)) {
    cache.set(n, fetch(`data/course/d${n}.json`).then((r) => {
      if (!r.ok) throw new Error(`d${n}: ${r.status}`);
      return r.json();
    }).catch((e) => { cache.delete(n); throw e; }));
  }
  return cache.get(n);
}

const STATUS_LABEL = { new: 'Not started', started: 'In progress', mastered: 'Mastered' };
const VERDICT_LABEL = { best: 'Best answer', defensible: 'Defensible, not best', wrong: 'Wrong call' };

function rec(store, id) { return store.get().course?.[id] || null; }
function updateRec(store, id, fn) {
  store.update((st) => {
    st.course ||= {};
    st.course[id] ||= {};
    fn(st.course[id]);
  });
}

function outlineBadge(tag, outlineId) {
  if (tag === 'both' || !tag) return null;
  const applies = topicApplies(tag, outlineId);
  return h('span', { class: `tag outline-tag ${applies ? '' : 'off'}`, title: applies ? 'In your outline' : 'Not in the outline for your target date' },
    tag === '2027' ? 'New in 2027 outline' : '2024 outline only');
}

// ---------- Diagrams ----------

function svgEl(tag, attrs = {}, text) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  if (text != null) el.textContent = text;
  return el;
}

function drawShape(s, onPick) {
  if (s.kind === 'arrow') {
    return svgEl('line', { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, class: 'dg-arrow', 'marker-end': 'url(#dg-head)' });
  }
  if (s.kind === 'line') return svgEl('line', { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, class: 'dg-line' });
  if (s.kind === 'elbow') return svgEl('path', { d: `M${s.x1} ${s.y2} H${s.x2}`, class: 'dg-line' });
  if (s.kind === 'ring') return svgEl('circle', { cx: s.cx, cy: s.cy, r: s.r, class: 'dg-ring' });
  if (s.kind === 'arc') return svgEl('path', { d: `M${s.x1.toFixed(1)} ${s.y1.toFixed(1)} A${s.r} ${s.r} 0 0 1 ${s.x2.toFixed(1)} ${s.y2.toFixed(1)}`, class: 'dg-arrow', 'marker-end': 'url(#dg-head)' });
  if (s.kind === 'loop') return svgEl('path', { d: `M${s.x - 18} ${s.y1} H${s.x} V${s.y2} H${s.x - 18}`, class: 'dg-arrow', 'marker-end': 'url(#dg-head)' });
  if (s.kind === 'label') {
    const g = svgEl('g');
    const top = s.y - ((s.lines.length - 1) * 15) / 2 + 5;
    s.lines.forEach((l, i) => g.append(svgEl('text', { x: s.x, y: top + i * 15, class: `dg-text ${s.strong ? 'strong' : ''}`, 'text-anchor': 'middle' }, l)));
    return g;
  }
  if (s.kind === 'axis') {
    const g = svgEl('g');
    g.append(svgEl('rect', { x: s.x, y: s.y, width: s.w, height: s.h, class: 'dg-frame' }));
    g.append(svgEl('line', { x1: s.x + s.w / 2, y1: s.y, x2: s.x + s.w / 2, y2: s.y + s.h, class: 'dg-line' }));
    g.append(svgEl('line', { x1: s.x, y1: s.y + s.h / 2, x2: s.x + s.w, y2: s.y + s.h / 2, class: 'dg-line' }));
    g.append(svgEl('text', { x: s.x + s.w / 2, y: s.y + s.h + 22, class: 'dg-text axis', 'text-anchor': 'middle' }, `${s.xLabel} →`));
    g.append(svgEl('text', { x: 14, y: s.y + s.h / 2, class: 'dg-text axis', 'text-anchor': 'middle', transform: `rotate(-90 14 ${s.y + s.h / 2})` }, `${s.yLabel} →`));
    return g;
  }
  // box or cell: clickable
  const g = svgEl('g', { class: `dg-node tone-${typeof s.tone === 'number' ? s.tone % 8 : s.tone}`, tabindex: '0', role: 'button', 'data-node': s.id });
  g.append(svgEl('rect', { x: s.x, y: s.y, width: s.w, height: s.h, rx: 8 }));
  const big = s.kind === 'cell';
  const lineH = big ? 18 : 15;
  const subH = big ? 15 : 13;
  const total = s.lines.length * lineH + s.subLines.length * subH;
  let y = s.kind === 'cell' ? s.y + s.h / 2 - total / 2 + 11 : s.y + 10 + 11;
  for (const l of s.lines) { g.append(svgEl('text', { x: s.x + s.w / 2, y, class: `dg-text strong ${big ? 'big' : ''}`, 'text-anchor': 'middle' }, l)); y += lineH; }
  for (const l of s.subLines) { g.append(svgEl('text', { x: s.x + s.w / 2, y, class: `dg-text sub ${big ? 'big' : ''}`, 'text-anchor': 'middle' }, l)); y += subH; }
  g.setAttribute('aria-label', [...s.lines, ...s.subLines].join(' '));
  const pick = () => onPick(s.id);
  g.addEventListener('click', pick);
  g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
  return g;
}

function svgDiagram(d, onPick) {
  const lay = SVG_TYPES[d.type](d);
  const svg = svgEl('svg', { viewBox: `0 0 ${lay.w} ${lay.h}`, class: 'dg-svg', role: 'group', 'aria-label': d.title });
  const defs = svgEl('defs');
  const marker = svgEl('marker', { id: 'dg-head', viewBox: '0 0 10 10', refX: '8', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' });
  marker.append(svgEl('path', { d: 'M0 0 L10 5 L0 10 z', class: 'dg-head' }));
  defs.append(marker);
  svg.append(defs);
  for (const s of lay.shapes) svg.append(drawShape(s, onPick));
  return svg;
}

function htmlDiagram(d, onPick, testMode) {
  if (d.type === 'matrix') {
    return h('div', { class: 'dg-scroll' }, h('table', { class: 'dg-matrix' },
      h('thead', {}, h('tr', {}, h('th', {}, d.corner || ''), ...d.cols.map((c) => h('th', { scope: 'col' }, c)))),
      h('tbody', {}, ...d.rows.map((r, ri) => h('tr', {},
        h('th', { scope: 'row' }, h('button', { type: 'button', class: 'linkish', 'data-node': `s${ri}`, onclick: () => onPick(`s${ri}`) }, r.label)),
        ...r.cells.map((c) => {
          const td = h('td', {}, testMode ? h('button', { type: 'button', class: 'reveal-cell', onclick: (e) => { e.currentTarget.replaceWith(document.createTextNode(c)); } }, 'Tap to reveal') : c);
          return td;
        }))))));
  }
  // compare: columns side by side (stacked on a phone)
  return h('div', { class: 'dg-compare' }, ...d.columns.map((c, i) => h('div', { class: `dg-col tone-${i % 8}` },
    h('button', { type: 'button', class: 'linkish strong', 'data-node': `s${i}`, onclick: () => onPick(`s${i}`) }, c.label),
    h('ul', { class: 'small' }, ...c.points.map((p) => h('li', {}, testMode ? h('button', { type: 'button', class: 'reveal-cell', onclick: (e) => { e.currentTarget.replaceWith(document.createTextNode(p)); } }, 'Tap to reveal') : p))))));
}

function diagramItemsAll(d) {
  if (d.type === 'matrix') return d.rows;
  if (d.type === 'compare') return d.columns;
  return diagramItems(d);
}

export function renderDiagram(d, { onSequenceDone } = {}) {
  const items = diagramItemsAll(d);
  const detail = h('div', { class: 'dg-detail small', 'aria-live': 'polite' }, h('p', { class: 'muted' }, d.type === 'matrix' ? 'Tap a row heading for the detail.' : 'Tap any part of the diagram for the detail.'));
  const host = h('div', { class: 'dg-host' });
  let testMode = false;

  const show = (id) => {
    host.querySelectorAll('[data-node]').forEach((n) => n.classList.toggle('active', n.dataset.node === id));
    const item = id === 'centre' ? { label: d.centre, detail: d.centreDetail } : items[Number(id.slice(1))];
    if (!item) return;
    put(detail, h('p', { class: 'strong' }, item.label), item.detail ? h('p', {}, item.detail) : null,
      item.example ? h('p', { class: 'muted' }, h('b', {}, 'Example: '), item.example) : null);
  };
  const draw = () => put(host, SVG_TYPES[d.type] ? svgDiagram(d, show) : htmlDiagram(d, show, testMode));
  draw();

  const tools = h('div', { class: 'btn-row' });
  if (d.type === 'matrix' || d.type === 'compare') {
    tools.append(h('button', { type: 'button', class: 'btn small-btn', 'data-test-mode': '', onclick: (e) => {
      testMode = !testMode; e.currentTarget.textContent = testMode ? 'Show all' : 'Test me: hide cells'; draw();
    } }, 'Test me: hide cells'));
  }
  const seqHost = h('div');
  if (canSequence(d)) {
    tools.append(h('button', { type: 'button', class: 'btn small-btn', 'data-sequence': '', onclick: () => seqHost.replaceChildren(sequenceChallenge(d, onSequenceDone)) }, 'Order challenge'));
  }
  return h('figure', { class: 'card diagram', 'data-diagram': d.type },
    h('figcaption', {}, h('h4', {}, d.title), d.caption ? h('p', { class: 'small muted' }, d.caption) : null),
    host, detail, tools, seqHost);
}

function sequenceChallenge(d, onDone) {
  const items = diagramItems(d);
  const order = shuffle(items.map((_, i) => i), mulberry32(newSeed()));
  const picked = [];
  let slips = 0;
  const out = h('ol', { class: 'seq-picked small' });
  const msg = h('p', { class: 'small', 'aria-live': 'polite' }, 'Tap the items in the correct order, first to last.');
  const buttons = order.map((i) => h('button', { type: 'button', class: 'chip', 'data-seq': i, onclick: (e) => {
    picked.push(i);
    const r = checkSequence(items, picked);
    if (r.wrongAt >= 0) {
      picked.pop(); slips++;
      e.currentTarget.classList.add('shake');
      setTimeout(() => e.currentTarget.classList.remove('shake'), 400);
      msg.textContent = `Not yet: that is not step ${picked.length + 1}. Slips so far: ${slips}.`;
      return;
    }
    e.currentTarget.disabled = true;
    out.append(h('li', {}, items[i].label));
    if (r.done) {
      msg.textContent = slips ? `Done, with ${slips} slip${slips === 1 ? '' : 's'}. Run it again until it is clean.` : 'Clean run. You have the order.';
      msg.className = `small strong ${slips ? '' : 'ok-text'}`;
      onDone?.(slips);
    } else msg.textContent = `Good. Now step ${picked.length + 1}.`;
  } }, items[i].label));
  return h('div', { class: 'seq' }, msg, h('div', { class: 'chips' }, ...buttons), out);
}

// ---------- Module parts ----------

function sectionsBlock(m, outlineId) {
  return h('div', { class: 'breakdown' }, ...m.sections.map((s, i) => h('details', { class: 'card section', open: i === 0, 'data-section': i },
    h('summary', {}, h('span', { class: 'strong' }, s.heading), ' ', ...(s.tags || []).map((t) => outlineBadge(t, outlineId))),
    ...s.body.map((p) => h('p', {}, p)),
    s.points?.length ? h('ul', { class: 'points' }, ...s.points.map((p) => h('li', {}, p))) : null,
    s.example ? h('p', { class: 'example small' }, h('b', {}, 'In the real world: '), s.example) : null)));
}

function examinerBlock(m) {
  const e = m.examiner;
  return h('div', { class: 'card examiner' },
    h('h3', {}, 'The examiner\'s lens'),
    h('p', { class: 'small muted' }, 'How the Board writes questions on this objective, and the traps it sets.'),
    h('h4', {}, 'What gets tested'),
    h('ul', { class: 'small' }, ...e.tests.map((t) => h('li', {}, t))),
    h('h4', {}, 'Traps'),
    ...e.traps.map((t) => h('details', { class: 'trap small' },
      h('summary', {}, h('span', { class: 'tag bad' }, 'Trap'), ' ', t.trap),
      h('p', {}, h('b', {}, 'Truth: '), t.truth))),
    e.mindset ? h('p', { class: 'mindset small' }, h('b', {}, 'Think like the Board: '), e.mindset) : null,
    m.memory ? h('p', { class: 'hook small' }, h('b', {}, 'Memory hook: '), m.memory) : null);
}

function recallBlock(ctx, m) {
  const { store } = ctx;
  const host = h('div', { class: 'card recall' });
  const start = () => {
    const qs = shuffle(m.recall, mulberry32(newSeed()));
    let i = 0;
    let knew = 0;
    const step = () => {
      if (i >= qs.length) {
        const share = knew / qs.length;
        updateRec(store, m.id, (r) => { r.recallKnew = knew; r.recallTotal = qs.length; });
        put(host, h('h3', {}, 'Quick-fire recall'),
          h('p', { class: `verdict ${share >= RECALL_PASS ? 'ok' : 'bad'}` }, `${knew} of ${qs.length} recalled`),
          h('p', { class: 'small muted' }, share >= RECALL_PASS ? 'At the bar for mastery.' : `Mastery needs ${Math.round(RECALL_PASS * 100)}%. Reread the breakdown, then go again.`),
          h('button', { type: 'button', class: 'btn', onclick: start }, 'Go again'));
        return;
      }
      const q = qs[i];
      const ans = h('div', { hidden: true },
        h('p', { class: 'answer' }, q.a),
        h('div', { class: 'conf-row two' },
          h('button', { type: 'button', class: 'btn rate wrong', 'data-recall': 'miss', onclick: () => { i++; step(); } }, 'Missed it'),
          h('button', { type: 'button', class: 'btn rate right', 'data-recall': 'knew', onclick: () => { knew++; i++; step(); } }, 'Knew it')));
      put(host, h('h3', {}, 'Quick-fire recall'),
        h('p', { class: 'small muted' }, `${i + 1} of ${qs.length}. Answer out loud before you reveal.`),
        h('p', { class: 'stem' }, q.q),
        h('button', { type: 'button', class: 'btn primary', 'data-reveal': '', onclick: (e) => { e.currentTarget.remove(); ans.hidden = false; } }, 'Reveal'),
        ans);
    };
    step();
  };
  const r = rec(store, m.id);
  put(host, h('h3', {}, 'Quick-fire recall'),
    h('p', { class: 'small muted' }, `${m.recall.length} prompts. Say the answer before you reveal it, then mark yourself honestly.`),
    r?.recallTotal ? h('p', { class: 'small' }, `Last run: ${r.recallKnew} of ${r.recallTotal}.`) : null,
    h('button', { type: 'button', class: 'btn', 'data-start-recall': '', onclick: start }, 'Start recall'));
  return host;
}

export function boardChallenge(ctx, m) {
  const { store } = ctx;
  const b = m.board;
  const host = h('div', { class: 'card board', 'data-board': m.id });
  const intro = () => {
    const r = rec(store, m.id);
    put(host, 
      h('p', { class: 'next-label small' }, 'Board challenge'),
      h('h3', {}, b.title),
      h('p', { class: 'small' }, b.brief),
      h('p', { class: 'small muted' }, `${b.stages.length} decisions. The Board scores each one: best answer 3, defensible 1, wrong 0. Pass mark ${Math.round(BOARD_PASS * 100)}% (this course's own bar, not ISC2's scaled score).`),
      r?.boardBest != null ? h('p', { class: 'small' }, `Your best: ${Math.round(r.boardBest * 100)}%.`) : null,
      h('button', { type: 'button', class: 'btn primary', 'data-start-board': '', onclick: run }, r?.boardBest != null ? 'Face the Board again' : 'Face the Board'));
  };
  const run = () => {
    const rng = mulberry32(newSeed());
    const answers = [];
    let i = 0;
    const stage = () => {
      if (i >= b.stages.length) return finish();
      const st = b.stages[i];
      const order = shuffle(st.options.map((_, k) => k), rng);
      const feedback = h('div', { 'aria-live': 'polite' });
      const opts = h('ol', { class: 'opts', type: 'A' }, ...order.map((k, pos) => h('li', {},
        h('button', { type: 'button', class: 'opt board-opt', 'data-verdict-key': st.options[k].verdict, onclick: () => {
          answers[i] = k;
          opts.querySelectorAll('button').forEach((btn) => { btn.disabled = true; });
          order.forEach((kk, p) => {
            const btn = opts.children[p].firstChild;
            btn.classList.add(`v-${st.options[kk].verdict}`);
          });
          opts.children[pos].firstChild.classList.add('picked');
          opts.children[pos].firstChild.prepend(h('span', { class: 'sr-only' }, 'Your choice: '));
          const o = st.options[k];
          const best = st.options.find((x) => x.verdict === 'best');
          put(feedback, 
            h('p', { class: `verdict ${o.verdict === 'best' ? 'ok' : 'bad'}` }, VERDICT_LABEL[o.verdict]),
            h('p', { class: 'small' }, o.feedback),
            o.verdict !== 'best' ? h('p', { class: 'small' }, h('b', {}, 'The Board wanted: '), best.text, '. ', best.feedback) : null,
            h('button', { type: 'button', class: 'btn primary', 'data-next-stage': '', onclick: () => { i++; stage(); } }, i + 1 < b.stages.length ? 'Next decision' : 'See the Board\'s ruling'));
        } }, h('span', { class: 'letter' }, String.fromCharCode(65 + pos)), ' ', st.options[k].text))));
      put(host, 
        h('p', { class: 'next-label small' }, `Board challenge · decision ${i + 1} of ${b.stages.length}`),
        st.situation ? h('p', { class: 'small situation' }, st.situation) : null,
        h('p', { class: 'stem' }, st.prompt),
        opts, feedback);
    };
    const finish = () => {
      const s = boardScore(b, answers);
      updateRec(store, m.id, (r) => { r.boardLast = s.share; r.boardBest = Math.max(r.boardBest ?? 0, s.share); });
      put(host, 
        h('p', { class: 'next-label small' }, 'The Board\'s ruling'),
        h('p', { class: `verdict ${s.passed ? 'ok' : 'bad'}`, 'data-ruling': s.passed ? 'pass' : 'fail' }, `${s.passed ? 'Pass' : 'Not yet'}: ${s.got} of ${s.max} points (${Math.round(s.share * 100)}%)`),
        h('p', { class: 'small' }, b.debrief),
        h('button', { type: 'button', class: 'btn', onclick: intro }, 'Back'));
    };
    stage();
  };
  intro();
  return host;
}

function practiceButton(ctx, objective, label) {
  const { questions } = bankFor(ctx);
  const n = questions.filter((q) => q.objective === objective).length;
  return h('button', { class: 'btn small-btn', type: 'button', disabled: !n, onclick: () => {
    const seed = newSeed();
    launch(ctx.store, { mode: 'practice', title: `Practice: ${objective} ${label}`, seed, items: buildPractice(questions, { objective }, 0, mulberry32(seed)) });
  } }, `Bank questions (${n})`);
}

function renderModule(ctx, dom, content, m, outline) {
  const { store } = ctx;
  if (!rec(store, m.id)?.opened) setTimeout(() => updateRec(store, m.id, (r) => { r.opened = true; }), 0);
  const idx = content.modules.findIndex((x) => x.id === m.id);
  const prev = content.modules[idx - 1];
  const next = content.modules[idx + 1];
  const status = moduleStatus(rec(store, m.id));
  return h('section', { class: 'module', 'data-module': m.id },
    h('a', { href: `#/course/${dom.n}`, class: 'back small' }, `‹ Domain ${dom.n}`),
    h('h2', {}, h('span', { class: 'oid' }, m.id), ' ', m.title),
    h('p', { class: 'small' }, h('span', { class: `tag status-${status}` }, STATUS_LABEL[status]), ' ', h('span', { class: 'muted' }, `${m.sections.length} sections · ${m.recall.length} recall prompts · ${m.board.stages.length}-step Board challenge`)),
    h('p', { class: 'lead' }, m.hook),
    h('nav', { class: 'jump small', 'aria-label': 'Module parts' },
      ...[['Breakdown', 'p-breakdown'], ['Diagram', 'p-diagram'], ['Examiner', 'p-examiner'], ['Recall', 'p-recall'], ['Board', 'p-board']]
        .map(([t, id]) => h('a', { href: `#/course/${dom.n}/${m.id}`, onclick: (e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }); } }, t))),
    h('h3', { id: 'p-breakdown' }, 'Breakdown'),
    sectionsBlock(m, outline.id),
    h('div', { id: 'p-diagram' }, ...(m.diagrams || [m.diagram]).map((d) => renderDiagram(d, { onSequenceDone: (slips) => updateRec(store, m.id, (r) => { r.seqClean = (r.seqClean || 0) + (slips ? 0 : 1); }) }))),
    h('div', { id: 'p-examiner' }, examinerBlock(m)),
    h('div', { id: 'p-recall' }, recallBlock(ctx, m)),
    h('div', { id: 'p-board' }, boardChallenge(ctx, m)),
    h('div', { class: 'btn-row' }, practiceButton(ctx, m.id, m.title)),
    h('div', { class: 'btn-row pager' },
      prev ? h('a', { class: 'btn small-btn', href: `#/course/${dom.n}/${prev.id}` }, `‹ ${prev.id}`) : null,
      next ? h('a', { class: 'btn small-btn primary', href: `#/course/${dom.n}/${next.id}` }, `${next.id} ›`) : null));
}

function progressBar(p) {
  const pct = p.total ? Math.round((p.mastered / p.total) * 100) : 0;
  return h('div', { class: 'bar', role: 'img', 'aria-label': `${p.mastered} of ${p.total} mastered` }, h('span', { class: 'fill', style: `width:${pct}%` }));
}

function renderDomainPage(ctx, dom, content, outline) {
  const { store } = ctx;
  const cs = store.get().course || {};
  const p = domainProgress(content.modules, cs);
  const { questions } = bankFor(ctx);
  const dq = questions.filter((q) => q.domain === dom.n);
  return h('section', {},
    h('a', { href: '#/course', class: 'back small' }, '‹ Deep Course'),
    h('h2', {}, `Domain ${dom.n}: ${dom.name}`),
    h('p', { class: 'small muted' }, `${formatWeight(dom.weight)} of the exam (${outline.id} outline) · ${p.mastered} of ${p.total} modules mastered`),
    progressBar(p),
    h('div', { class: 'card' },
      h('h3', {}, 'The big picture'),
      ...content.overview.summary.map((s) => h('p', { class: 'small' }, s)),
      h('p', { class: 'mindset small' }, h('b', {}, 'The Board\'s mindset for this domain: '), content.overview.mindset)),
    content.overview.map ? renderDiagram(content.overview.map) : null,
    h('h3', {}, 'Modules'),
    ...content.modules.map((m) => {
      const st = moduleStatus(cs[m.id]);
      return h('a', { class: `card domain-link module-link status-${st}`, href: `#/course/${dom.n}/${m.id}`, 'data-module-link': m.id },
        h('div', { class: 'row' },
          h('span', { class: 'dnum' }, st === 'mastered' ? '✓' : m.id),
          h('div', { class: 'grow' }, h('h3', {}, m.title), h('p', { class: 'small muted' }, m.hook)),
          null),
        h('p', { class: 'small' }, h('span', { class: `tag status-${st}` }, STATUS_LABEL[st])));
    }),
    h('div', { class: 'card next' },
      h('p', { class: 'next-label small' }, 'Domain examination'),
      h('h3', {}, `Sit the Domain ${dom.n} paper`),
      h('p', { class: 'small muted' }, `Every bank question for this domain (${dq.length}), shuffled, with confidence capture and the Error Ledger. Do it once all modules are mastered, then again a week later.`),
      h('button', { type: 'button', class: 'btn primary', disabled: !dq.length, 'data-domain-exam': dom.n, onclick: () => {
        const seed = newSeed();
        launch(store, { mode: 'practice', title: `Domain ${dom.n} paper`, seed, items: buildPractice(questions, { domain: dom.n }, 0, mulberry32(seed)) });
      } }, 'Start the paper')));
}

function renderIndex(ctx, domains, outline) {
  const cs = ctx.store.get().course || {};
  const avail = ctx.data.courseIndex?.domains || [];
  return h('section', {},
    h('a', { href: '#/study', class: 'back small' }, '‹ Study'),
    h('h2', {}, 'Deep Course'),
    h('p', { class: 'small' }, 'Every exam objective broken down to the detail, with diagrams you can click through, the examiner\'s traps, quick-fire recall and a Board challenge where you make the calls and get ruled on. A module is mastered when you pass its Board challenge and recall at least 80%.'),
    h('p', { class: 'small muted' }, `Tagged for both outlines. Your target date puts you on the ${outline.id} outline; topics outside it are marked.`),
    ...domains.map((d) => {
      const meta = avail.find((a) => a.n === d.n);
      const mods = meta ? meta.modules.map((id) => ({ id })) : [];
      const p = domainProgress(mods, cs);
      return h(meta ? 'a' : 'div', { class: `card domain-link ${meta ? '' : 'pending'}`, href: meta ? `#/course/${d.n}` : null, 'data-course-domain': d.n },
        h('div', { class: 'row' },
          h('span', { class: 'dnum' }, d.n),
          h('div', { class: 'grow' }, h('h3', {}, d.name),
            h('p', { class: 'small muted' }, meta ? `${p.mastered} of ${p.total} mastered` : 'Being written')),
          h('span', { class: 'weight' }, formatWeight(d.weight))),
        meta ? progressBar(p) : null);
    }));
}

export function renderCourse(ctx, params = []) {
  const { store, data } = ctx;
  if (!data.outlines || !data.domains) return h('section', {}, h('h2', {}, 'Deep Course'), h('div', { class: 'card' }, 'Domain data could not be loaded.'));
  const outline = activeOutline(data.outlines, store.get().settings.targetDate);
  const domains = domainsFor(data.domains, data.outlines, outline.id);
  const n = Number(params[0]);
  const dom = domains.find((x) => x.n === n);
  if (!dom) return renderIndex(ctx, domains, outline);
  const holder = h('section', { class: 'loading' }, h('p', { class: 'muted' }, 'Loading the module…'));
  loadDomain(n).then((content) => {
    const m = params[1] && content.modules.find((x) => x.id === params[1]);
    holder.replaceWith(m ? renderModule(ctx, dom, content, m, outline) : renderDomainPage(ctx, dom, content, outline));
  }).catch(() => {
    holder.replaceChildren(h('div', { class: 'card' }, 'This domain\'s course is not available yet, or you are offline and it has not been cached.'));
    toast('Could not load the course for this domain.');
  });
  return holder;
}
