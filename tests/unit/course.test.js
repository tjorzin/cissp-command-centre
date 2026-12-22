import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  wrap, layoutFlow, layoutCycle, layoutLayers, layoutHub, layoutTree, layoutQuadrant,
  checkSequence, boardScore, moduleStatus, domainProgress, topicApplies, BOARD_PASS
} from '../../js/engine/course.js';
import { validateCourse, lintDiagram, lintModule } from '../validate-course.js';

test('wrap keeps lines within the limit and loses no words', () => {
  const text = 'Protect society, the common good, necessary public trust and confidence, and the infrastructure';
  const lines = wrap(text, 20);
  assert.ok(lines.every((l) => l.length <= 20 || !l.includes(' ')));
  assert.equal(lines.join(' '), text);
  assert.deepEqual(wrap('', 10), ['']);
});

test('every SVG layout stays inside its viewBox', () => {
  const items = (n) => Array.from({ length: n }, (_, i) => ({ label: `Step number ${i + 1} with a longer label`, sub: 'sub text here', detail: 'd' }));
  const layouts = [
    layoutFlow({ steps: items(7) }), layoutCycle({ steps: items(8), centre: 'Centre' }), layoutCycle({ steps: items(4) }),
    layoutLayers({ layers: items(5), pyramid: true }), layoutHub({ centre: 'Hub', spokes: items(8) }),
    layoutTree({ root: 'Root', children: items(6) }), layoutQuadrant({ x: 'X', y: 'Y', cells: items(4) })
  ];
  for (const lay of layouts) {
    for (const s of lay.shapes.filter((x) => x.kind === 'box' || x.kind === 'cell')) {
      assert.ok(s.x >= 0 && s.x + s.w <= lay.w + 0.5, `x overflow ${s.x}+${s.w} > ${lay.w}`);
      assert.ok(s.y >= 0 && s.y + s.h <= lay.h + 0.5, `y overflow ${s.y}+${s.h} > ${lay.h}`);
    }
  }
});

test('sequence check reports the first slip and completion', () => {
  const items = [{}, {}, {}];
  assert.deepEqual(checkSequence(items, [0, 1]), { done: false, correct: false, wrongAt: -1 });
  assert.equal(checkSequence(items, [0, 2]).wrongAt, 1);
  assert.deepEqual(checkSequence(items, [0, 1, 2]), { done: true, correct: true, wrongAt: -1 });
});

test('board scoring: best 3, defensible 1, wrong 0, pass at 70%', () => {
  const st = { options: [{ verdict: 'wrong' }, { verdict: 'best' }, { verdict: 'defensible' }] };
  const board = { stages: [st, st, st] };
  assert.deepEqual(boardScore(board, [1, 1, 1]), { got: 9, max: 9, share: 1, passed: true });
  const r = boardScore(board, [1, 1, 2]);
  assert.equal(r.got, 7);
  assert.equal(r.passed, 7 / 9 >= BOARD_PASS);
  assert.equal(boardScore(board, [0, 2, 2]).passed, false);
});

test('module status needs both a Board pass and recall at the bar', () => {
  assert.equal(moduleStatus(null), 'new');
  assert.equal(moduleStatus({ opened: true }), 'started');
  assert.equal(moduleStatus({ boardBest: 1, recallKnew: 5, recallTotal: 7 }), 'started');
  assert.equal(moduleStatus({ boardBest: 0.7, recallKnew: 6, recallTotal: 7 }), 'mastered');
  assert.deepEqual(domainProgress([{ id: 'a' }, { id: 'b' }], { a: { boardBest: 1, recallKnew: 5, recallTotal: 5 } }), { new: 1, started: 0, mastered: 1, total: 2 });
});

test('outline tags apply to the right outline', () => {
  assert.ok(topicApplies('both', '2024'));
  assert.ok(topicApplies('2027', '2027'));
  assert.ok(!topicApplies('2027', '2024'));
});

test('the linter catches uncovered topics, a missing best answer and bad diagrams', () => {
  const objective = { id: '9.9', topics: [{ name: 'A', outline: 'both' }, { name: 'B', outline: '2027' }] };
  const stage = { prompt: 'p', options: [{ text: 'x', verdict: 'wrong', feedback: 'f'.repeat(40) }, { text: 'y', verdict: 'wrong', feedback: 'f'.repeat(40) }, { text: 'z', verdict: 'defensible', feedback: 'f'.repeat(40) }] };
  const m = { id: '9.9', title: 't', hook: 'h', sections: [{ heading: 'A', topic: 'A', body: ['x'] }, { heading: 'B', topic: 'B', body: ['x'] }],
    diagram: { type: 'flow', title: 't', steps: [{ label: 'a', detail: 'd' }] }, examiner: { tests: [], traps: [] }, recall: [], board: { stages: [stage] } };
  const errs = lintModule(m, objective).errors.join('\n');
  assert.match(errs, /2027-only topic but is not tagged/);
  assert.match(errs, /exactly one best/);
  assert.match(errs, /at least two items/);
  assert.match(lintDiagram({ type: 'quadrant', title: 't', cells: [] }, 'q').join(), /four cells/);
});

test('the shipped course passes validation and the index matches', () => {
  const r = validateCourse();
  assert.deepEqual(r.errors, []);
  const idx = JSON.parse(readFileSync(new URL('../../data/course/index.json', import.meta.url)));
  assert.deepEqual(idx, r.index);
});
