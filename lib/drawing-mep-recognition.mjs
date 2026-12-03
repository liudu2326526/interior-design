import '../js/mep-catalog.js';

const { devices: catalogDevices, circuitKinds } = globalThis.MepCatalog;
const disciplines = {
  electrical: {role:'electrical_recognition', label:'电气', systems:new Set(['power', 'lighting', 'weak'])},
  plumbing: {role:'plumbing_recognition', label:'给排水', systems:new Set(['supplyCold', 'supplyHot', 'drain', 'gas'])},
};
export const DRAWING_MEP_ROLES = Object.freeze(Object.values(disciplines).map(({ role }) => role));

const collections = ['devices', 'runs', 'circuits', 'nodes'];
const statuses = ['found', 'unaligned', 'uncertain', 'absent'];
const rows = value => Array.isArray(value) ? value : [];
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const clean = value => typeof value === 'string' ? value.trim() : '';
const reservedIds = new Set(['__proto__', 'prototype', 'constructor']);
const validId = value => typeof value === 'string' && Boolean(value.trim()) && value.length <= 120 &&
  !reservedIds.has(value);

function withinDiscipline(key, row, discipline) {
  if (key === 'devices') {
    return Object.hasOwn(catalogDevices, row.kind) && discipline.systems.has(catalogDevices[row.kind].system);
  }
  if (key === 'circuits') return discipline.role === 'electrical_recognition' && circuitKinds.includes(row.kind);
  return key === 'nodes' && row.system === undefined || discipline.systems.has(row.system);
}

function references(key, row) {
  if (key === 'devices') return [row.circuitId, row.pairedSwitchId, ...rows(row.controls)];
  if (key === 'circuits') return [row.panelId, ...rows(row.deviceIds)];
  if (key === 'nodes') return rows(row.runIds);
  const endpoints = [row.from, row.to].flatMap(end => [end?.deviceId, end?.stackId, end?.runId, end?.nodeId]);
  return [...endpoints, row.circuitId, ...rows(row.signals), ...rows(row.conductors).map(conductor => conductor?.circuitId)];
}

/**
 * Combine independent recognition drafts without letting one discipline author the
 * other's objects. The existing source, placement and geometry checks run after this.
 */
export function combineDrawingMepRecognition(input) {
  if (!isRecord(input)) return null;
  const groups = Object.entries(disciplines).map(([name, discipline]) => ({discipline, result:input[name]}));
  if (!groups.every(({ result }) => isRecord(result) && statuses.includes(result.status))) return null;

  const evidence = [];
  const warnings = new Set();
  const objects = [];
  const owners = new Map();
  const alignment = [];
  const report = (discipline, reason) => warnings.add(`${discipline.label}：${reason}`);
  const state = new Set();

  for (const { discipline, result } of groups) {
    for (const item of rows(result.evidence)) evidence.push({discipline, item});
    for (const warning of rows(result.warnings).map(clean).filter(Boolean)) report(discipline, warning);
    const basis = clean(result.alignment);
    if (result.status !== 'found') {
      state.add(result.status);
      if (result.status === 'unaligned') report(discipline, '资料暂未与当前户型对齐。' + basis);
      if (result.status === 'uncertain') report(discipline, '图示信息仍待核。' + basis);
      continue;
    }
    if (!basis || !isRecord(result.mep) || result.mep.version !== 1) {
      state.add('uncertain');
      report(discipline, '缺少对齐依据或可读取的水电识别结果。');
      continue;
    }
    state.add('found');
    alignment.push(`${discipline.label}：${basis.slice(0, 230)}`);
    for (const key of collections) {
      for (const row of rows(result.mep[key])) {
        if (!validId(row?.id)) {
          report(discipline, '存在缺少有效编号的图示对象，相关证据保留待核。');
          continue;
        }
        if (!withinDiscipline(key, row, discipline)) {
          report(discipline, `对象「${row.id}」超出该专业范围，相关证据保留待核。`);
          continue;
        }
        const item = {discipline, key, row};
        objects.push(item);
        if (!owners.has(row.id)) owners.set(row.id, []);
        owners.get(row.id).push(item);
      }
    }
  }

  const mep = {version:1, devices:[], runs:[], circuits:[], nodes:[]};
  const acceptedOwners = new Map();
  for (const { discipline, key, row } of objects) {
    if (owners.get(row.id).length > 1) {
      report(discipline, `对象编号「${row.id}」重复，避免误连，相关证据保留待核。`);
      continue;
    }
    const ambiguous = references(key, row).find(id => {
      const targets = owners.get(id);
      return targets && (targets.length !== 1 || targets[0].discipline !== discipline);
    });
    if (ambiguous !== undefined) {
      report(discipline, `对象「${row.id}」引用了跨专业或重复的编号「${ambiguous}」，相关证据保留待核。`);
      continue;
    }
    mep[key].push(row);
    acceptedOwners.set(row.id, discipline);
  }

  // Keep each source observation, but only let the originating discipline prove
  // the identity of an editable object. A document label may occur on both layers.
  const sourceEvidence = evidence.map(({ discipline, item }) => {
    const owner = acceptedOwners.get(item?.objectId);
    if (!owner || owner === discipline) return item;
    const { objectId, description, ...source } = item;
    const basis = clean(description);
    return {...source, description:basis ? `图示编号 ${objectId}。 ${basis}` : ''};
  });
  const status = statuses.find(value => state.has(value));
  return {status, evidence:sourceEvidence, warnings:[...warnings],
    ...(status === 'found' ? {alignment:alignment.join('；'), mep} : {})};
}
