import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceCandidateVersion, unavailableSourceReport, validateSourceReport } from '../lib/codex/source-validation.mjs';

const file = '四卧户型与双露台.png';
const sources = [{ name: file, kind: 'floor' }];

function candidate(width = 37200) {
  return {
    plan: {
      bounds: { x: -400, y: -400, w: 37200, h: 10600 },
      rooms: [{ id: 'floor', poly: [[-90, -90], [width - 90, -90], [width - 90, 10000], [-90, 10000]] }],
    },
    furniture: [],
  };
}

function baseCheck(domain, status, field) {
  return { domain, status, field, source: { file, location: '第 1 页户型平面' } };
}

function widthCheck(value = 37200) {
  return {
    ...baseCheck('structure', 'match', '户型总宽'),
    source: { file, location: '上方总宽尺寸链最左到最右两个界线端点' },
    dimension: { scope: 'exterior', axis: 'x', value },
    expected: value,
    actual: value,
  };
}

function completedReport(scene, extra = []) {
  return {
    candidateVersion: sourceCandidateVersion(scene),
    verdict: 'pass',
    summary: '已核对。',
    sources: [{ name: file, checked: true, evidence: '唯一一页已全幅核对。' }],
    checks: [
      { ...baseCheck('structure', 'match', '房间'), expected: '一个房间', actual: '一间房' },
      ...['openings', 'furniture', 'mep', 'ceiling'].map(domain => baseCheck(domain, 'absent', '未见本专业图例和对象')),
      ...extra,
    ],
  };
}

test('the annotated 37200 mm span rejects a 37410 mm model and ignores the padded viewport', () => {
  const scene = candidate(37410);
  const result = validateSourceReport(completedReport(scene, [widthCheck()]), { sources, candidate: scene });
  assert.equal(result.status, 'mismatch');
  assert.equal(result.candidateVersion, sourceCandidateVersion(scene));
  const measured = result.checks.find(check => check.dimension);
  assert.equal(measured.expected, 37200);
  assert.equal(measured.actual, 37410);
  assert.equal(measured.status, 'mismatch');
  assert.match(result.summary, /37200 mm.*37410 mm/);
});

test('the exterior measurement includes the extremum of curved room edges', () => {
  const scene = candidate();
  scene.plan.rooms[0].poly = [[0, 0], [100, 0], [100, 100], [0, 100]];
  scene.plan.rooms[0].arcs = [{ edge: 0, sweep: 180 }];
  const check = { ...widthCheck(150), field: '弧形进深', dimension: { scope: 'exterior', axis: 'y', value: 150 } };
  const result = validateSourceReport(completedReport(scene, [check]), { sources, candidate: scene });
  assert.equal(result.checks.at(-1).actual, 150);
  assert.equal(result.status, 'pass');
});

test('the exterior extent ignores sub-micrometre geometry noise without hiding measurable differences', () => {
  const scene = candidate(37200.000171);
  const result = validateSourceReport(completedReport(scene, [widthCheck()]), { sources, candidate: scene });
  assert.equal(result.checks.at(-1).actual, 37200);
  assert.equal(result.status, 'pass');

  const offset = candidate(37200.01);
  assert.equal(validateSourceReport(completedReport(offset, [widthCheck()]), {
    sources, candidate: offset,
  }).status, 'mismatch');
});

test('matching room outlines do not establish a match for the exterior walls', () => {
  const scene = candidate();
  scene.plan.rooms[0].poly = [[0, -91], [37200, -91], [37200, 16859], [0, 16859]];
  scene.plan.walls = [[1000, 16859, 2000, 17072, 'e'], [5, 16859, 15, 18000, 'n']];
  const depth = { ...widthCheck(16950), field: '房间轮廓总深', dimension: { scope: 'exterior', axis: 'y', value: 16950 } };
  const result = validateSourceReport(completedReport(scene, [depth]), { sources, candidate: scene });
  assert.equal(result.status, 'needs_review');
  assert.equal(result.checks.at(-2).actual, 16950);
  assert.equal(result.checks.at(-2).status, 'match');
  assert.match(result.checks.at(-1).field, /2D 外包总深/);
  assert.equal(result.checks.at(-1).actual, 17163);
  assert.equal(result.checks.at(-1).status, 'uncertain');

  const exterior = { ...depth, field: '外包总深', dimension: { ...depth.dimension, scope: 'model-envelope' } };
  const confirmed = validateSourceReport(completedReport(scene, [depth, exterior]), { sources, candidate: scene });
  assert.equal(confirmed.status, 'mismatch');
  assert.equal(confirmed.checks.length, result.checks.length);
  assert.equal(confirmed.checks.at(-1).actual, 17163);

  const separatelyLabeled = { ...exterior, dimension: { ...exterior.dimension, value: 17163 } };
  const matched = validateSourceReport(completedReport(scene, [depth, separatelyLabeled]), { sources, candidate: scene });
  assert.equal(matched.status, 'pass');
  assert.equal(matched.checks.length, result.checks.length);

  scene.plan.walls[0][3] = 16859;
  const revised = validateSourceReport(completedReport(scene, [depth]), { sources, candidate: scene, previousReport: result });
  assert.equal(revised.status, 'pass');
});

test('a pass requires every uploaded source and all five professional domains', () => {
  const scene = candidate();
  const raw = completedReport(scene);
  const second = { name: '天花图.pdf', kind: 'ceiling' };
  const context = { sources: [...sources, second], candidate: scene };

  let result = validateSourceReport(raw, context);
  assert.equal(result.status, 'needs_review');
  assert.deepEqual(result.sources[1], { name: second.name, checked: false, evidence: '' });
  raw.sources.push({ name: second.name, checked: true, evidence: '' });
  raw.checks.at(-1).source.file = second.name;
  assert.equal(validateSourceReport(raw, context).status, 'needs_review');

  raw.sources.at(-1).evidence = '已完整核对原图。';
  assert.equal(validateSourceReport(raw, context).status, 'pass');
  raw.checks = raw.checks.filter(check => check.domain !== 'mep');
  assert.equal(validateSourceReport(raw, context).status, 'needs_review');
});

test('unknown checks and unsubstantiated absences do not authorize a pass', () => {
  const scene = { ...candidate(), mep: { devices: [{ id: 'socket1' }] } };
  const context = { sources, candidate: scene };
  const raw = completedReport(scene);
  assert.equal(validateSourceReport(raw, context).status, 'needs_review');

  const mep = raw.checks.find(check => check.domain === 'mep');
  Object.assign(mep, { status: 'match', expected: '一个插座', actual: '插座 1' });
  assert.equal(validateSourceReport(raw, context).status, 'pass');
  raw.checks.push({ ...baseCheck('structure', 'made_up', '未确认标注') });
  assert.equal(validateSourceReport(raw, context).status, 'needs_review');
  raw.checks.pop();
  raw.checks.push({ ...baseCheck('structure', 'match', '未知位置'), source: { file: '其它图纸.png', location: '任意' } });
  assert.equal(validateSourceReport(raw, context).status, 'needs_review');
});

test('an estimated ceiling can be present in the candidate without claiming recognition from the source', () => {
  const scene = { ...candidate(), ceiling: { rooms: { floor: { fixtures: ['lighting'] } } }, ceilingMeta: { source: 'generated' } };
  assert.equal(validateSourceReport(completedReport(scene), { sources, candidate: scene }).status, 'pass');
  scene.ceilingMeta.source = 'drawing';
  assert.equal(validateSourceReport(completedReport(scene), { sources, candidate: scene }).status, 'needs_review');
});

test('a generated MEP draft with documented source absence does not count as original recognition', () => {
  const scene = {
    ...candidate(),
    mep: { devices: [{ id: 'draft-socket' }] },
    mepMeta: { source: 'generated', recognitionSource: 'absent',
      evidence: [{ file, location: '平面图区', description: '未见专业符号。' }] },
  };
  const context = { sources, candidate: scene };
  const absent = completedReport(scene);
  assert.equal(validateSourceReport(absent, context).status, 'pass');

  const misattributed = completedReport(scene);
  Object.assign(misattributed.checks.find(check => check.domain === 'mep'), {
    status: 'match', modelId: 'draft-socket', expected: '一个图示插座', actual: '一个生成插座',
  });
  const result = validateSourceReport(misattributed, context);
  assert.equal(result.status, 'needs_review');
  assert.equal(result.checks.find(check => check.domain === 'mep').status, 'uncertain');
  assert.notEqual(sourceCandidateVersion({ ...scene, mep: { devices: [] } }), absent.candidateVersion);
  assert.notEqual(sourceCandidateVersion({ ...scene, mepMeta: { ...scene.mepMeta, recognitionSource: 'unavailable' } }),
    absent.candidateVersion);
});

test('generated MEP keeps unresolved source signals visible even without editable recognized items', () => {
  const scene = {
    ...candidate(),
    mep: { devices: [{ id: 'draft-socket' }] },
    mepMeta: { source: 'generated', recognitionSource: 'unavailable',
      evidence: [{ file, location: '厨房', description: '可见管线符号，含义未对齐。' }] },
  };
  const find = candidate => validateSourceReport(completedReport(candidate), { sources, candidate });
  assert.equal(find(scene).status, 'needs_review');
  assert.match(find(scene).summary, /原图水电信息仍需核对/);

  scene.mepMeta.recognitionSource = 'absent';
  scene.mepMeta.evidence[0].objectId = 'source-run';
  assert.equal(find(scene).status, 'needs_review');

  delete scene.mepMeta.evidence[0].objectId;
  scene.mepMeta.unresolved = [{ objectId: 'source-run', reason: '缺少标高' }];
  assert.equal(find(scene).status, 'needs_review');
  delete scene.mepMeta.unresolved;

  const mep = { name: '专业水电图.png', kind: 'mep' };
  const raw = completedReport(scene);
  raw.sources.push({ name: mep.name, checked: true, evidence: '已看过专业图纸。' });
  raw.checks.find(check => check.domain === 'mep').source.file = mep.name;
  assert.equal(validateSourceReport(raw, { sources: [...sources, mep], candidate: scene }).status, 'needs_review');
});

test('only reports that echo the correct candidate version can pass', () => {
  const scene = candidate();
  const raw = completedReport(scene);
  const originalVersion = sourceCandidateVersion(scene);
  const reordered = { furniture: [], plan: { rooms: scene.plan.rooms, bounds: scene.plan.bounds } };
  assert.equal(sourceCandidateVersion(reordered), originalVersion);
  assert.equal(sourceCandidateVersion({ ...reordered, sourceValidation: { status: 'pass' } }), originalVersion);
  assert.match(originalVersion, /^[a-f0-9]{64}$/);
  assert.equal(validateSourceReport(raw, { sources, candidate: scene }).status, 'pass');

  const changed = candidate(37410);
  assert.notEqual(sourceCandidateVersion(changed), originalVersion);
  assert.equal(validateSourceReport(raw, { sources, candidate: changed }).status, 'needs_review');
  assert.equal(validateSourceReport({ ...raw, candidateVersion: undefined }, { sources, candidate: scene }).status, 'needs_review');
  assert.equal(unavailableSourceReport(scene, '识别结果待核验').candidateVersion, originalVersion);
});

test('an incomplete model cannot pass just because the validator declared it matched', () => {
  const scene = { plan: { rooms: [] }, furniture: [] };
  assert.equal(validateSourceReport(completedReport(scene), { sources, candidate: scene }).status, 'needs_review');
});

test('a new verifier cannot omit an earlier exterior dimension to pass a mismatched revision', () => {
  const initial = candidate(37410);
  const previousReport = validateSourceReport(completedReport(initial, [widthCheck()]), { sources, candidate: initial });

  const wrong = candidate(37210);
  const bad = validateSourceReport(completedReport(wrong), { sources, candidate: wrong, previousReport });
  assert.equal(bad.status, 'mismatch');
  assert.equal(bad.checks.at(-1).actual, 37210);

  const corrected = candidate(37200);
  const fixed = validateSourceReport(completedReport(corrected), { sources, candidate: corrected, previousReport });
  assert.equal(fixed.status, 'pass');
  assert.equal(fixed.checks.at(-1).actual, 37200);
  assert.notEqual(fixed.candidateVersion, previousReport.candidateVersion);
});

test('explicit direct dimensions require numeric equality and rechecking if omitted', () => {
  const scene = candidate();
  const direct = { ...baseCheck('structure', 'match', '窗台高度'), dimension: { scope: 'direct' }, expected: 900, actual: 950 };
  const previousReport = validateSourceReport(completedReport(scene, [direct]), { sources, candidate: scene });
  assert.equal(previousReport.status, 'mismatch');
  assert.equal(validateSourceReport(completedReport(scene), { sources, candidate: scene, previousReport }).status, 'needs_review');
  assert.equal(validateSourceReport(completedReport(scene, [{ ...direct, actual: '900' }]), { sources, candidate: scene }).status, 'needs_review');
  assert.equal(validateSourceReport(completedReport(scene, [{ ...direct, actual: 900 }]), { sources, candidate: scene, previousReport }).status, 'pass');
});
