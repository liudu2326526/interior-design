import { createHash } from 'node:crypto';
import { arcGeometry, growArcBounds } from './plan.mjs';

const candidateFields = ['plan', 'furniture', 'ceiling', 'ceilingMeta', 'mep', 'mepMeta'];
const domains = ['structure', 'openings', 'furniture', 'mep', 'ceiling'];
const mepCollections = ['devices', 'runs', 'circuits', 'nodes'];
const checkStatuses = new Set(['match', 'mismatch', 'uncertain', 'absent']);
const verdicts = new Set(['pass', 'match', 'mismatch', 'differ', 'uncertain', 'needs_review', 'unavailable']);
const maxChecks = 1024;
const spanScopes = new Set(['exterior', 'model-envelope']);
// Prevent floating-point round-off on computed curved extrema from turning equal dimensions into a mismatch.
const roundOffMm = 1e-7;

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const rows = value => Array.isArray(value) ? value : [];
const safeText = (value, limit = 240) => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, limit)
  : '';
const basename = value => safeText(value).split(/[\\/]/).at(-1);
const scalar = value => typeof value === 'boolean' || Number.isFinite(value) ? value : safeText(value) || undefined;

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

/** Bind the report to the exact normalized candidate, independent of property order and report contents. */
export function sourceCandidateVersion(candidate) {
  const payload = Object.fromEntries(candidateFields.map(key => [key, candidate?.[key]]));
  return createHash('sha256').update(JSON.stringify(canonical(payload))).digest('hex');
}

export function unavailableSourceReport(candidate, message) {
  return {
    status: 'needs_review',
    candidateVersion: sourceCandidateVersion(candidate),
    summary: safeText(message, 400) || '原图一致性校验尚未完成。',
    sources: [],
    checks: [],
  };
}

function modelSpans(plan) {
  const lo = [Infinity, Infinity];
  const hi = [-Infinity, -Infinity];
  function grow(x, y) {
    lo[0] = Math.min(lo[0], x);
    lo[1] = Math.min(lo[1], y);
    hi[0] = Math.max(hi[0], x);
    hi[1] = Math.max(hi[1], y);
  }
  // These are physical room-outline extents (including outdoor rooms), not the padded viewport.
  for (const room of rows(plan?.rooms)) {
    const points = rows(room?.poly);
    if (points.length < 3) return {};
    for (const p of points) {
      if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return {};
      grow(p[0], p[1]);
    }
    for (const arc of rows(room.arcs)) {
      const { edge, sweep } = arc ?? {};
      if (!Number.isInteger(edge) || edge < 0 || edge >= points.length) return {};
      const from = points[edge], to = points[(edge + 1) % points.length];
      if (!arcGeometry(from, to, sweep)) return {};
      growArcBounds(grow, from, to, sweep);
    }
  }
  const roomOutline = { x: hi[0] - lo[0], y: hi[1] - lo[1] };
  const walls = rows(plan?.walls);
  const exterior = walls.filter(wall => (Array.isArray(wall) ? wall[4] : wall?.kind) === 'e');
  // Match the 2D total dimensions: the extent of the room footprint and exterior wall faces.
  for (const wall of exterior.length ? exterior : walls) {
    if (Array.isArray(wall)) {
      if (wall.length < 4 || !wall.slice(0, 4).every(Number.isFinite)) continue;
      grow(wall[0], wall[1]);
      grow(wall[2], wall[3]);
    } else if (wall && Number.isFinite(wall.thickness) && arcGeometry(wall.from, wall.to, wall.sweep)) {
      growArcBounds(grow, wall.from, wall.to, wall.sweep, wall.thickness);
    }
  }
  return { exterior: roomOutline, 'model-envelope': { x: hi[0] - lo[0], y: hi[1] - lo[1] } };
}

function parseCheck(raw, sourceNames) {
  if (!domains.includes(raw?.domain) || !checkStatuses.has(raw?.status)) return null;
  const file = basename(raw.source?.file);
  const location = safeText(raw.source?.location);
  const field = safeText(raw.field);
  if (!sourceNames.has(file) || !location || !field) return null;
  const check = { domain: raw.domain, status: raw.status, source: { file, location }, field };
  const modelId = safeText(raw.modelId);
  if (modelId) check.modelId = modelId;
  for (const key of ['expected', 'actual']) {
    const value = scalar(raw[key]);
    if (value !== undefined) check[key] = value;
  }
  if (raw.dimension !== undefined) {
    const { scope, axis, value } = raw.dimension ?? {};
    if (spanScopes.has(scope) && raw.domain === 'structure' && ['x', 'y'].includes(axis) &&
        Number.isFinite(value) && value > 0 && raw.status !== 'absent') {
      check.dimension = { scope, axis, value };
    } else if (scope === 'direct' && Number.isFinite(check.expected) && raw.status !== 'absent') {
      check.dimension = { scope };
    } else return null;
  }
  if (check.status === 'match' && !spanScopes.has(check.dimension?.scope) &&
      (check.expected === undefined || check.actual === undefined)) return null;
  return check;
}

function evaluateDimension(check, extents) {
  if (spanScopes.has(check.dimension?.scope)) {
    check.expected = check.dimension.value;
    const actual = extents[check.dimension.scope]?.[check.dimension.axis];
    delete check.actual;
    if (!Number.isFinite(actual) || actual <= 0) {
      if (check.status === 'match') check.status = 'uncertain';
      return check;
    }
    // Arc parameters may be serialized with limited precision. Report the resulting extent in millimetres to 0.001 mm.
    check.actual = Number(actual.toFixed(3));
  }
  if (check.status === 'match' && check.dimension?.scope === 'direct' && !Number.isFinite(check.actual)) {
    check.status = 'uncertain';
  }
  if (check.status === 'match' && Number.isFinite(check.expected) && Number.isFinite(check.actual) &&
      Math.abs(check.expected - check.actual) > roundOffMm) {
    check.status = 'mismatch';
  }
  return check;
}

function dimensionEvidenceKey({ dimension, source, domain, field, modelId, expected }) {
  if (spanScopes.has(dimension?.scope)) return JSON.stringify([source.file, dimension.scope, dimension.axis, dimension.value]);
  if (dimension?.scope === 'direct') return JSON.stringify([source.file, source.location, domain, field, modelId, expected]);
  return undefined;
}

function carryDimensions(checks, previousReport, sourceNames, extents) {
  const current = new Set(checks.map(dimensionEvidenceKey));
  for (const raw of rows(previousReport?.checks).slice(0, maxChecks)) {
    const previous = parseCheck(raw, sourceNames);
    if (!previous?.dimension) continue;
    const key = dimensionEvidenceKey(previous);
    if (current.has(key)) continue;
    const canRecalculate = spanScopes.has(previous.dimension.scope) && previous.status !== 'uncertain';
    const check = { ...previous, status: canRecalculate ? 'match' : 'uncertain' };
    delete check.actual;
    checks.push(evaluateDimension(check, extents));
    current.add(key);
  }
}

function flagEnvelopeDifferences(checks, extents) {
  const envelopeAxis = check => JSON.stringify([check.source.file, check.dimension.axis]);
  const checked = new Set(checks.filter(check => check.dimension?.scope === 'model-envelope').map(envelopeAxis));
  for (const check of [...checks]) {
    if (check.dimension?.scope !== 'exterior' || !Number.isFinite(check.actual)) continue;
    const { axis, value } = check.dimension;
    const actual = extents['model-envelope']?.[axis];
    if (!Number.isFinite(actual) || Number(actual.toFixed(3)) === check.actual) continue;
    const key = envelopeAxis(check);
    if (checked.has(key)) continue;
    // This comparison is derived anew for each candidate; only confirmed scope evidence is carried forward.
    checks.push({ domain: check.domain, source: check.source, status: 'uncertain', expected: value,
      actual: Number(actual.toFixed(3)), field: `2D 外包总${axis === 'x' ? '宽' : '深'}与房间轮廓跨度不同，需核对原图尺寸界线` });
    checked.add(key);
  }
}

function originalMepPresent(meta, sources) {
  const source = meta?.source === 'generated' ? meta.recognitionSource : meta?.source;
  return rows(sources).some(item => item?.kind === 'mep') ||
    (meta?.source === 'generated' ? source !== 'absent' : ['drawing', 'unavailable'].includes(source)) ||
    rows(meta?.evidence).some(item => Boolean(safeText(item?.objectId))) || rows(meta?.unresolved).length > 0;
}

function permitsAbsence(domain, candidate, mepAbsent) {
  const hasItems = value => rows(value).length > 0;
  switch (domain) {
    case 'openings': return ['wins', 'doors', 'slides'].every(key => !hasItems(candidate?.plan?.[key]));
    case 'furniture': return !hasItems(candidate?.furniture);
    case 'mep': return mepAbsent;
    case 'ceiling': return !candidate?.ceiling || candidate.ceilingMeta?.source === 'generated';
    default: return false;
  }
}

/** Validate an independent verifier's report. A previous report must refer to the same original files. */
export function validateSourceReport(raw, { sources, candidate, previousReport } = {}) {
  const version = sourceCandidateVersion(candidate);
  if (raw?.candidateVersion !== version) {
    return unavailableSourceReport(candidate, '原图校验缺少匹配的方案版本，需要重新核对当前稿。');
  }
  const sourceNames = new Set(rows(sources).map(value => basename(typeof value === 'string' ? value : value?.name)).filter(Boolean));
  const listed = new Map();
  let incomplete = !sourceNames.size || !Array.isArray(raw.sources) || !Array.isArray(raw.checks) ||
    (raw.verdict !== undefined && !verdicts.has(raw.verdict));
  for (const item of rows(raw.sources).slice(0, sourceNames.size)) {
    const name = basename(item?.name);
    if (!sourceNames.has(name) || listed.has(name)) {
      incomplete = true;
      continue;
    }
    const evidence = safeText(item.evidence);
    listed.set(name, { name, checked: item.checked === true && Boolean(evidence), evidence });
  }
  const checkedSources = [...sourceNames].map(name => listed.get(name) ?? { name, checked: false, evidence: '' });
  if (rows(raw.sources).length !== sourceNames.size || checkedSources.some(source => !source.checked) ||
      rows(raw.checks).length > maxChecks) incomplete = true;

  const extents = modelSpans(candidate?.plan);
  if (!['x', 'y'].every(axis => Number.isFinite(extents.exterior?.[axis]) && extents.exterior[axis] > 0)) incomplete = true;
  const generatedMep = candidate?.mepMeta?.source === 'generated';
  const hasOriginalMep = originalMepPresent(candidate?.mepMeta, sources);
  const hasMepItems = mepCollections.some(key => rows(candidate?.mep?.[key]).length > 0);
  const mepAbsent = !hasOriginalMep && (generatedMep || !hasMepItems);
  const mepNeedsReview = rows(candidate?.mepMeta?.unresolved).length > 0 ||
    (hasOriginalMep && (generatedMep || !hasMepItems));
  const checks = [];
  for (const entry of rows(raw.checks).slice(0, maxChecks)) {
    const check = parseCheck(entry, sourceNames);
    if (!check) {
      incomplete = true;
      continue;
    }
    if (generatedMep && check.domain === 'mep' && check.status === 'match') check.status = 'uncertain';
    checks.push(evaluateDimension(check, extents));
  }
  const coveredFiles = new Set(checks.map(check => check.source.file));
  const coveredDomains = new Set(checks.filter(check => check.status !== 'absent' || permitsAbsence(check.domain, candidate, mepAbsent))
    .map(check => check.domain));
  if (coveredFiles.size !== sourceNames.size || coveredDomains.size !== domains.length) incomplete = true;
  carryDimensions(checks, previousReport, sourceNames, extents);
  flagEnvelopeDifferences(checks, extents);

  const mismatch = checks.filter(check => check.status === 'mismatch');
  let status, summary;
  if (mismatch.length || ['mismatch', 'differ'].includes(raw.verdict)) {
    status = 'mismatch';
    const size = mismatch.find(check => check.dimension && Number.isFinite(check.actual) && Number.isFinite(check.expected));
    summary = size ? `${size.field}不一致。原图 ${size.expected} mm，模型 ${Math.round(size.actual * 1000) / 1000} mm。` :
      mismatch.length ? `原图校验发现 ${mismatch.length} 项差异。` : '原图校验发现差异，需补充逐项记录。';
  } else if (incomplete || mepNeedsReview || checks.some(check => check.status === 'uncertain') ||
    ['uncertain', 'needs_review', 'unavailable'].includes(raw.verdict)) {
    status = 'needs_review';
    summary = mepNeedsReview ? '原图水电信息仍需核对。' : incomplete
      ? '原图、专业范围或逐项校验记录不完整，需要补充核对。' : '原图校验仍有待确认项。';
  } else {
    status = 'pass';
    summary = safeText(raw.summary, 400) || '原图已逐项核对一致。';
  }
  return { status, candidateVersion: version, summary, sources: checkedSources, checks };
}
