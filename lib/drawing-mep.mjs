import '../js/ceiling-model.js';
import '../js/furniture-height.js';
import '../js/mep-catalog.js';
import '../js/mep-placement.js';
import '../js/mep-model.js';

const catalog = globalThis.MepCatalog;
const placement = globalThis.MepPlacement;
const model = globalThis.MepModel;
const collections = ['devices', 'runs', 'circuits', 'nodes'];
const linkedKinds = new Set(Object.values(catalog.linkedKinds));
const wallIndex = /^w(?:0|[1-9]\d*)$/;
const routeModes = ['floor', 'wall', 'ceiling'];
const runSystems = {
  conduit:['power', 'lighting', 'weak'], control:['lighting', 'weak'], pipeCold:['supplyCold'],
  pipeHot:['supplyHot'], pipeDrain:['drain'], pipeGas:['gas'],
};
const rows = value => Array.isArray(value) ? value : [];
const clean = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const validId = value => typeof value === 'string' && Boolean(value.trim()) && value.length <= 120 &&
  !['__proto__', 'prototype', 'constructor'].includes(value);
const uniq = values => [...new Set(values.filter(Boolean))];

function drawingEvidence(values, sources) {
  const names = sources && new Set(sources.map(source => typeof source === 'string' ? source : source.name));
  return rows(values).flatMap(value => {
    const file = clean(value?.file, 240);
    const location = clean(value?.location, 300);
    const description = clean(value?.description, 500);
    if (!file || names && !names.has(file) || !location || !description) return [];
    return [{file, location, description, ...(validId(value.objectId) ? {objectId:value.objectId} : {})}];
  });
}

function drawingLights(furniture, ceiling, ceilingMeta) {
  const items = [];
  const occupied = new Set(furniture.map(item => item.id));
  if (ceilingMeta && !['project', 'drawing'].includes(ceilingMeta.source)) return items;
  for (const [roomId, room] of Object.entries(ceiling?.rooms ?? {})) {
    for (const fixture of rows(room.fixtures)) {
      if (!validId(fixture?.id) || !Object.hasOwn(catalog.linkedKinds, fixture.type) || occupied.has(fixture.id)) continue;
      items.push({id:fixture.id, type:fixture.type, cx:fixture.x, cy:fixture.y, rot:fixture.rotation || 0,
        ceiling:{roomId, zoneId:fixture.zoneId}});
    }
  }
  return items;
}

function wallAddress(plan, reference) {
  if (typeof reference !== 'string') return undefined;
  if (wallIndex.test(reference) && plan.walls[Number(reference.slice(1))]) return reference;
  return Object.keys(plan.wallMountIds).find(key => plan.wallMountIds[key] === reference);
}

function wallAnchor(plan, state, device, entry, elevation) {
  const wall = wallAddress(plan, device.placement?.hostId ?? device.hostId);
  if (!wall) throw new Error('墙面点位缺少可定位的宿主墙段。');
  const geometry = placement.wallGeometry(plan.walls[Number(wall.slice(1))]);
  if (!geometry) throw new Error('宿主墙段几何无效。');
  const point = geometry.at(geometry.project(device.x, device.y));
  const reach = (geometry.thickness + entry.depth + entry.width) / 2;
  if (Math.hypot(point.x - device.x, point.y - device.y) > reach) throw new Error('图示点位与宿主墙段不相邻。');

  const saved = plan.wallMountIds[wall];
  let hostId = saved ?? `wall-drawing-${wall}`;
  for (let i = 1; !saved && Object.values(plan.wallMountIds).includes(hostId); i++) hostId = `wall-drawing-${wall}-${i}`;
  plan.wallMountIds[wall] = hostId;
  try {
    const old = device.placement?.kind === 'wall' ? {...device.placement, hostId} : undefined;
    if (old?.side !== undefined && ![1, -1].includes(old.side)) throw new Error('图示点位的安装面方向无效。');
    const fitted = placement.place(plan, state, {...device, elevation, hostId, placement:old});
    if (device.roomId && fitted.roomId !== device.roomId) throw new Error('图示点位与标注房间不一致。');
    return fitted;
  } catch (error) {
    if (!saved) delete plan.wallMountIds[wall];
    throw error;
  }
}

function drawingDevice(raw, plan, state, lights, claimedLights) {
  const entry = Object.hasOwn(catalog.devices, raw.kind) && catalog.devices[raw.kind];
  if (!entry || raw.system !== undefined && raw.system !== entry.system) throw new Error('点位种类或所属系统无法对应。');
  const {placementInvalid, ports, spec, ...device} = {...raw, source:'ai'};
  if (Array.isArray(ports)) device.ports = ports.map(port => ({...port, confirmed:false}));
  if (spec && typeof spec === 'object') {
    const {flueConfirmed, ...drawingSpec} = spec;
    device.spec = drawingSpec;
  }
  const mount = device.mount ?? entry.mount;
  if (device.furnitureId !== undefined || entry.linkOnly || linkedKinds.has(device.kind) && mount === 'ceiling') {
    const positioned = Number.isFinite(device.x) && Number.isFinite(device.y);
    const matches = lights.filter(fixture => catalog.linkedKinds[fixture.type] === device.kind &&
      (device.roomId === undefined || device.roomId === fixture.ceiling.roomId) &&
      (device.furnitureId !== undefined ? fixture.id === device.furnitureId &&
        (!positioned || Math.hypot(fixture.cx - device.x, fixture.cy - device.y) <= 1) :
        positioned && Math.hypot(fixture.cx - device.x, fixture.cy - device.y) <= 1));
    if (matches.length !== 1 || claimedLights.has(matches[0].id) || !placement.resolveDevice(plan, state,
      {...device, furnitureId:matches[0].id})) throw new Error('图示灯位无法唯一关联到有图面依据的天花灯具。');
    return {...device, mount:'ceiling', furnitureId:matches[0].id};
  }
  if (!Number.isFinite(device.x) || !Number.isFinite(device.y)) throw new Error('点位缺少明确的平面坐标。');
  if (mount === 'ceiling' || mount === 'surface') throw new Error('安装面的对应关系需要核对。');
  const elevation = device.placement?.centerHeight ?? device.elevation ?? (mount === 'floor' && entry.elevation === 0 ? 0 : undefined);
  if (!Number.isFinite(elevation) || elevation < 0 || elevation > 30000) throw new Error('点位缺少明确的标高。');
  if (device.elevation !== undefined && device.elevation !== elevation) throw new Error('点位标高读数相互矛盾。');
  if (mount === 'wall') return wallAnchor(plan, state, {...device, mount}, entry, elevation);
  const fitted = placement.place(plan, state, {...device, mount, elevation});
  if (device.roomId && fitted.roomId !== device.roomId) throw new Error('图示点位与标注房间不一致。');
  return fitted;
}

function drawingRun(run) {
  if (!Object.hasOwn(runSystems, run.kind) || !runSystems[run.kind].includes(run.system)) {
    throw new Error('管线类别与系统不一致。');
  }
  return {...run, source:'auto', pending:run.pending === true || !run.from || !run.to};
}

function drawingCircuit(circuit) {
  if (!routeModes.includes(circuit.routeMode) || circuit.kind !== 'weak' &&
      (typeof circuit.breaker?.rcd !== 'boolean' || typeof circuit.cable?.pe !== 'boolean')) {
    throw new Error('回路敷设方式或保护参数尚未标清。');
  }
  const {computed, ...record} = circuit;
  return {...record, origin:'auto'};
}

export function buildDrawingMep({plan, furniture = [], ceiling, ceilingMeta, recognition, hasExplicitMep = false, sources}) {
  const evidence = drawingEvidence(recognition?.evidence, sources);
  const warnings = rows(recognition?.warnings).map(value => clean(value, 500));
  const metadata = {warnings:uniq(warnings), evidence};
  if (recognition?.status === 'absent' && !hasExplicitMep && !evidence.some(item => item.objectId) &&
      collections.every(key => !rows(recognition.mep?.[key]).length)) {
    return {mepMeta:{source:'absent', ...metadata}};
  }
  const alignment = clean(recognition?.alignment, 500);
  if (recognition?.status !== 'found' || !alignment || recognition.mep?.version !== 1) {
    return {mepMeta:{source:'unavailable', ...metadata,
      warnings:uniq([...warnings, '水电资料尚未形成可与户型对齐的识别结果。'])}};
  }

  const draftPlan = {...plan, wallMountIds:{...plan.wallMountIds}};
  const lights = drawingLights(furniture, ceiling, ceilingMeta);
  const state = {furniture:[...furniture, ...lights], ceiling};
  const evidenced = new Set(evidence.map(item => item.objectId));
  const used = new Set(), claimedLights = new Set(), unresolved = [];
  const picked = {version:1};
  const unplaced = (key, record, reason) => {
    const objectId = validId(record?.id) ? record.id : `${key}-${unresolved.length + 1}`;
    const located = Number.isFinite(record?.x) && Number.isFinite(record?.y);
    const trace = key === 'runs' ? rows(record?.nodes).slice(0,1024).flatMap(point =>
      Number.isFinite(point?.x) && Number.isFinite(point?.y)
        ? [{x:point.x,y:point.y,...(Number.isFinite(point.z) ? {z:point.z} : {})}] : []) : [];
    unresolved.push({objectId, kind:key, reason, ...(located ? {at:[record.x, record.y]} : {}),
      ...(trace.length ? {trace} : {}), ...(Number.isFinite(record?.elevation) ? {elevation:record.elevation} : {}),
      ...(Number.isFinite(record?.diameter) ? {diameter:record.diameter} : {})});
  };

  for (const key of collections) {
    picked[key] = [];
    for (const raw of rows(recognition.mep[key])) {
      if (!validId(raw?.id) || used.has(raw.id) || !evidenced.has(raw.id)) {
        unplaced(key, raw, '缺少可定位的原图证据或对象编号无效。');
        continue;
      }
      try {
        const candidate = key === 'devices' ? drawingDevice(raw, draftPlan, state, lights, claimedLights) :
          key === 'runs' ? drawingRun(raw) : key === 'circuits' ? drawingCircuit(raw) : raw;
        model.validate({[key]:[candidate]}, undefined, state);
        picked[key].push(candidate);
        used.add(raw.id);
        if (candidate.furnitureId) claimedLights.add(candidate.furnitureId);
      } catch (error) {
        unplaced(key, raw, error.message);
      }
    }
  }

  const mapped = model.normalize(picked, draftPlan, state);
  mapped.devices = mapped.devices.filter(device => used.has(device.id));
  for (const key of collections) {
    const byId = new Map(mapped[key].map(value => [value.id, value]));
    for (const original of picked[key]) {
      const value = byId.get(original.id);
      if (!value || value.placementInvalid || value.stale ||
        (key === 'circuits' && rows(original.deviceIds).some(id => !value.deviceIds.includes(id))) ||
        (key === 'devices' && (original.circuitId && value.circuitId !== original.circuitId ||
          rows(original.controls).some(id => !value.controls?.includes(id))))) {
        unplaced(key, original, '部分宿主或关联对象无法与当前方案匹配，需核对。');
      }
    }
  }
  const mounted = mapped.devices.some(device => device.placement?.kind === 'wall');
  if (mounted) plan.wallMountIds = draftPlan.wallMountIds;

  const imported = collections.some(key => mapped[key].length);
  return {
    ...(imported ? {mep:mapped} : {}),
    mepMeta:{source:imported ? 'drawing' : 'unavailable', alignment, evidence, unresolved,
      warnings:uniq([...warnings, ...(!imported ? ['原图未形成可编辑的水电对象。'] : []),
        ...(unresolved.length ? ['部分图示水电信息需要核对，详情见原图证据。'] : [])])},
  };
}
