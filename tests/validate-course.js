// Deep Course validator: schema, topic coverage against domains.json, diagram rules and
// give-away checks on Board challenges. Also rebuilds data/course/index.json.
// Usage: node tests/validate-course.js [--write-index]   (exit code 1 on any error)
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { SVG_TYPES, HTML_TYPES, diagramItems } from '../js/engine/course.js';

const VERDICTS = ['best', 'defensible', 'wrong'];
const MODULE_KEYS = ['id', 'title', 'hook', 'sections', 'diagram', 'diagrams', 'examiner', 'memory', 'recall', 'board'];
const LIMITS = { longestBestShare: 0.4, shortestBestShare: 0.4, minRecall: 5, minSections: 1, minStages: 3, minTraps: 3, minTests: 3 };

export function lintDiagram(d, where) {
  const errors = [];
  const e = (m) => errors.push(`${where}: ${m}`);
  if (!d || typeof d !== 'object') { e('diagram missing'); return errors; }
  if (!SVG_TYPES[d.type] && !HTML_TYPES.includes(d.type)) e(`unknown diagram type ${d.type}`);
  if (!d.title) e('diagram needs a title');
  if (d.type === 'matrix') {
    if (!d.cols?.length || !d.rows?.length) e('matrix needs cols and rows');
    d.rows?.forEach((r, i) => { if (r.cells?.length !== d.cols?.length) e(`matrix row ${i} has ${r.cells?.length} cells for ${d.cols?.length} columns`); });
  } else if (d.type === 'compare') {
    if (!d.columns?.length || d.columns.length < 2) e('compare needs at least two columns');
  } else if (d.type === 'quadrant') {
    if (d.cells?.length !== 4) e('quadrant needs exactly four cells');
    if (!d.x || !d.y) e('quadrant needs x and y axis labels');
  } else {
    const items = diagramItems(d);
    if (items.length < 2) e('diagram needs at least two items');
    if (d.type === 'cycle' && items.length > 8) e('cycle supports at most eight steps');
    if (d.type === 'hub' && (items.length > 8 || !d.centre)) e('hub needs a centre and at most eight spokes');
    if (d.type === 'tree' && !d.root) e('tree needs a root');
    items.forEach((it, i) => { if (!it.label) e(`item ${i} has no label`); if (!it.detail) e(`item ${i} (${it.label}) has no detail`); });
  }
  return errors;
}

export function lintModule(m, objective) {
  const errors = [];
  const warnings = [];
  const e = (msg) => errors.push(`${m.id || '?'}: ${msg}`);
  const extra = Object.keys(m).filter((k) => !MODULE_KEYS.includes(k));
  if (extra.length) e(`unknown field(s) ${extra.join(', ')}`);
  for (const k of ['id', 'title', 'hook', 'sections', 'examiner', 'recall', 'board']) if (!(k in m)) e(`missing ${k}`);
  if (!m.diagram && !m.diagrams) e('needs diagram or diagrams');
  if (!objective) { e('objective not found in domains.json'); return { errors, warnings }; }

  // Every outline topic must be covered by a section; tags must match domains.json.
  const sections = m.sections || [];
  if (sections.length < LIMITS.minSections) e('needs at least one section');
  const tagOf = new Map(objective.topics.map((t) => [t.name, t.outline]));
  for (const s of sections) {
    if (!s.heading || !Array.isArray(s.body) || !s.body.length) e(`section "${s.heading}" needs a heading and body`);
    const names = s.topics || (s.topic ? [s.topic] : []);
    for (const t of names) if (!tagOf.has(t)) e(`section "${s.heading}" names unknown topic "${t}"`);
    const tags = s.tags || [];
    for (const t of tags) if (!['2024', '2027'].includes(t)) e(`section "${s.heading}" has bad tag ${t}`);
    const wants = new Set(names.map((t) => tagOf.get(t)).filter((t) => t && t !== 'both'));
    if (wants.size && names.some((t) => tagOf.get(t) === 'both')) e(`section "${s.heading}" mixes outline-specific and shared topics; split it`);
    for (const w of wants) if (!tags.includes(w)) e(`section "${s.heading}" covers a ${w}-only topic but is not tagged ${w}`);
  }
  const covered = new Set(sections.flatMap((s) => s.topics || (s.topic ? [s.topic] : [])));
  for (const t of objective.topics) if (!covered.has(t.name)) e(`outline topic not covered: "${t.name}"`);

  for (const [i, d] of (m.diagrams || [m.diagram]).entries()) errors.push(...lintDiagram(d, `${m.id} diagram ${i}`));

  const ex = m.examiner || {};
  if ((ex.tests || []).length < LIMITS.minTests) e(`examiner needs ${LIMITS.minTests}+ tests`);
  if ((ex.traps || []).length < LIMITS.minTraps) e(`examiner needs ${LIMITS.minTraps}+ traps`);
  for (const t of ex.traps || []) if (!t.trap || !t.truth) e('each trap needs trap and truth');
  const exExtra = Object.keys(ex).filter((k) => !['tests', 'traps', 'mindset'].includes(k));
  if (exExtra.length) e(`examiner has unknown field(s) ${exExtra.join(', ')}`);

  if ((m.recall || []).length < LIMITS.minRecall) e(`needs ${LIMITS.minRecall}+ recall prompts`);
  for (const r of m.recall || []) if (!r.q || !r.a) e('each recall prompt needs q and a');

  const b = m.board || {};
  if (!b.title || !b.brief || !b.debrief) e('board needs title, brief and debrief');
  if ((b.stages || []).length < LIMITS.minStages) e(`board needs ${LIMITS.minStages}+ stages`);
  (b.stages || []).forEach((st, i) => {
    if (!st.prompt) e(`stage ${i} has no prompt`);
    const opts = st.options || [];
    if (opts.length < 3 || opts.length > 5) e(`stage ${i} needs 3 to 5 options`);
    const best = opts.filter((o) => o.verdict === 'best');
    if (best.length !== 1) e(`stage ${i} needs exactly one best option`);
    for (const o of opts) {
      if (!VERDICTS.includes(o.verdict)) e(`stage ${i} option has bad verdict ${o.verdict}`);
      if (!o.text || !o.feedback || o.feedback.length < 30) e(`stage ${i} option needs text and real feedback`);
    }
  });
  return { errors, warnings };
}

// Give-away: is the best option the longest more often than chance would allow?
export function boardStats(modules) {
  let stages = 0;
  let longestBest = 0;
  let shortestBest = 0;
  const positions = [0, 0, 0, 0, 0];
  for (const m of modules) for (const st of m.board?.stages || []) {
    stages++;
    const lens = st.options.map((o) => o.text.length);
    const bi = st.options.findIndex((o) => o.verdict === 'best');
    if (lens[bi] === Math.max(...lens)) longestBest++;
    if (lens[bi] === Math.min(...lens)) shortestBest++;
    positions[bi]++;
  }
  return { stages, longestBest, longestBestShare: stages ? longestBest / stages : 0, shortestBestShare: stages ? shortestBest / stages : 0, positions };
}

export function validateCourse(root = new URL('..', import.meta.url)) {
  const domains = JSON.parse(readFileSync(new URL('data/domains.json', root))).domains;
  const errors = [];
  const warnings = [];
  const index = { version: 1, domains: [] };
  const all = [];
  for (const dom of domains) {
    const file = new URL(`data/course/d${dom.n}.json`, root);
    if (!existsSync(file)) continue;
    const c = JSON.parse(readFileSync(file));
    if (c.domain !== dom.n) errors.push(`d${dom.n}: domain field is ${c.domain}`);
    if (!c.overview?.summary?.length || !c.overview?.mindset) errors.push(`d${dom.n}: overview needs summary and mindset`);
    if (c.overview?.map) errors.push(...lintDiagram(c.overview.map, `d${dom.n} map`));
    const ids = c.modules.map((m) => m.id);
    const want = dom.objectives.map((o) => o.id);
    const missing = want.filter((id) => !ids.includes(id));
    if (missing.length) warnings.push(`d${dom.n}: modules not written yet: ${missing.join(', ')}`);
    if (ids.join() !== want.filter((id) => ids.includes(id)).join()) errors.push(`d${dom.n}: modules out of outline order`);
    for (const m of c.modules) {
      const r = lintModule(m, dom.objectives.find((o) => o.id === m.id));
      errors.push(...r.errors);
      warnings.push(...r.warnings);
      all.push(m);
    }
    index.domains.push({ n: dom.n, modules: ids });
  }
  const stats = boardStats(all);
  if (stats.stages >= 10 && stats.longestBestShare > LIMITS.longestBestShare) {
    errors.push(`Board give-away: the best option is the longest in ${Math.round(stats.longestBestShare * 100)}% of stages (limit ${LIMITS.longestBestShare * 100}%)`);
  }
  if (stats.stages >= 10 && stats.shortestBestShare > LIMITS.shortestBestShare) {
    errors.push(`Board give-away: the best option is the shortest in ${Math.round(stats.shortestBestShare * 100)}% of stages (limit ${LIMITS.shortestBestShare * 100}%)`);
  }
  return { errors, warnings, stats, index, modules: all.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = validateCourse();
  for (const w of r.warnings) console.warn(`warn: ${w}`);
  for (const e of r.errors) console.error(`error: ${e}`);
  console.log(`${r.modules} modules, ${r.stats.stages} Board stages; best option longest in ${Math.round(r.stats.longestBestShare * 100)}%, shortest in ${Math.round(r.stats.shortestBestShare * 100)}%; authored best positions ${r.stats.positions.join('/')} (shuffled at display).`);
  if (process.argv.includes('--write-index')) {
    writeFileSync(new URL('../data/course/index.json', import.meta.url), JSON.stringify(r.index, null, 2) + '\n');
    console.log('index.json written');
  }
  process.exit(r.errors.length ? 1 : 0);
}
