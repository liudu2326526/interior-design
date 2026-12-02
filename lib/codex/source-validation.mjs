import { createHash } from 'node:crypto';
import { arcGeometry, growArcBounds } from './plan.mjs';

const candidateFields = ['plan', 'furniture', 'ceiling', 'ceilingMeta', 'mep', 'mepMeta'];
const domains = ['structure', 'openings', 'furniture', 'mep', 'ceiling'];
const checkStatuses = new Set(['match', 'mismatch', 'uncertain', 'absent']);
const verdicts = new Set(['pass', 'match', 'mismatch', 'differ', 'uncertain', 'needs_review', 'unavailable']);
const maxChecks = 1024;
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

function roomExtents(plan) {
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
  return { x: hi[0] - lo[0], y: hi[1] - lo[1] };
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
    if (scope === 'exterior' && raw.domain === 'structure' && ['x', 'y'].includes(axis) &&
        Number.isFinite(value) && value > 0 && raw.status !== 'absent') {
      check.dimension = { scope, axis, value };
    } else if (scope === 'direct' && Number.isFinite(check.expected) && raw.status !== 'absent') {
      check.dimension = { scope };
    } else return null;
  }
  if (check.status === 'match' && check.dimension?.scope !== 'exterior' &&
      (check.expected === undefined || check.actual === undefined)) return null;
  return check;
}

function evaluateDimension(check, extents) {
  if (check.dimension?.scope === 'exterior') {
    check.expected = check.dimension.value;
    const actual = extents[check.dimension.axis];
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
  if (dimension?.scope === 'exterior') return JSON.stringify([source.file, dimension.axis, dimension.value]);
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
    const canRecalculate = previous.dimension.scope === 'exterior' && previous.status !== 'uncertain';
    const check = { ...previous, status: canRecalculate ? 'match' : 'uncertain' };
    delete check.actual;
    checks.push(evaluateDimension(check, extents));
    current.add(key);
  }
}

function permitsAbsence(domain, candidate) {
  const hasItems = value => rows(value).length > 0;
  switch (domain) {
    case 'openings': return ['wins', 'doors', 'slides'].every(key => !hasItems(candidate?.plan?.[key]));
    case 'furniture': return !hasItems(candidate?.furniture);
    case 'mep': return ['devices', 'runs', 'circuits', 'nodes'].every(key => !hasItems(candidate?.mep?.[key]));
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

  const extents = roomExtents(candidate?.plan);
  if (![extents.x, extents.y].every(value => Number.isFinite(value) && value > 0)) incomplete = true;
  const checks = [];
  for (const entry of rows(raw.checks).slice(0, maxChecks)) {
    const check = parseCheck(entry, sourceNames);
    if (!check) {
      incomplete = true;
      continue;
    }
    checks.push(evaluateDimension(check, extents));
  }
  const coveredFiles = new Set(checks.map(check => check.source.file));
  const coveredDomains = new Set(checks.filter(check => check.status !== 'absent' || permitsAbsence(check.domain, candidate))
    .map(check => check.domain));
  if (coveredFiles.size !== sourceNames.size || coveredDomains.size !== domains.length) incomplete = true;
  carryDimensions(checks, previousReport, sourceNames, extents);

  const mismatch = checks.filter(check => check.status === 'mismatch');
  let status, summary;
  if (mismatch.length || ['mismatch', 'differ'].includes(raw.verdict)) {
    status = 'mismatch';
    const size = mismatch.find(check => check.dimension && Number.isFinite(check.actual) && Number.isFinite(check.expected));
    summary = size ? `${size.field}不一致。原图 ${size.expected} mm，模型 ${Math.round(size.actual * 1000) / 1000} mm。` :
      mismatch.length ? `原图校验发现 ${mismatch.length} 项差异。` : '原图校验发现差异，需补充逐项记录。';
  } else if (incomplete || checks.some(check => check.status === 'uncertain') ||
    ['uncertain', 'needs_review', 'unavailable'].includes(raw.verdict)) {
    status = 'needs_review';
    summary = incomplete ? '原图、专业范围或逐项校验记录不完整，需要补充核对。' : '原图校验仍有待确认项。';
  } else {
    status = 'pass';
    summary = safeText(raw.summary, 400) || '原图已逐项核对一致。';
  }
  return { status, candidateVersion: version, summary, sources: checkedSources, checks };
}
