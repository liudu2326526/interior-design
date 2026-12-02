const water = new Map([
  ['supplyCold', {layer:'P-SUPPLY-COLD', label:'冷水'}],
  ['supplyHot', {layer:'P-SUPPLY-HOT', label:'热水'}],
  ['drain', {layer:'P-DRAIN', label:'排水'}],
]);
const pointIsFinite = point => point && [point.x, point.y, point.z].every(Number.isFinite);
const cos30 = Math.sqrt(3) / 2;
const project = ({x, y, z}) => [(x - y) * cos30, (x + y) / 2 - z];
const rounded = number => String(Math.round(number * 10) / 10);
const elevation = height => `H=${height > 0 ? '+' : ''}${rounded(height)}`;

function waterRuns(mep) {
  return mep.runs.filter(run => water.has(run.system) && run.nodes?.length >= 2 && run.nodes.every(pointIsFinite));
}

function rowsPerPage(area) {
  return Math.max(1, Math.floor((area.h / area.textSize - 13) / 3.45));
}

export function mepIsometricPageCount(mep, area) {
  return Math.max(1, Math.ceil(waterRuns(mep).length / rowsPerPage(area)));
}

function slopeLabel(run) {
  if (run.system !== 'drain') return '';
  const slopes = [];
  for (let i = 1; i < run.nodes.length; i++) {
    const from = run.nodes[i - 1], to = run.nodes[i];
    const horizontal = Math.hypot(to.x - from.x, to.y - from.y);
    if (horizontal > 0) slopes.push((from.z - to.z) / horizontal * 1000);
  }
  if (!slopes.length) return ' · 竖向';
  const min = rounded(Math.min(...slopes)), max = rounded(Math.max(...slopes));
  return ` · ${min === max ? min : `${min}~${max}`}‰`;
}

function projectToArea(runs, origin, width, height) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const run of runs) {
    for (const node of run.nodes) {
      const [x, y] = project(node);
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
  }
  const dx = maxX - minX, dy = maxY - minY;
  const scale = Math.min(width / Math.max(1, dx), height / Math.max(1, dy));
  const [left, top] = [origin[0] + (width - dx * scale) / 2, origin[1] + (height - dy * scale) / 2];
  return node => {
    const [x, y] = project(node);
    return [left + (x - minX) * scale, top + (y - minY) * scale];
  };
}

function longestProjection(points) {
  let segment = {from:points[0], to:points[1], length:0};
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1], to = points[i];
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    if (length > segment.length) segment = {from, to, length};
  }
  return segment;
}

function markSegment(writer, layer, segment, size, text, arrows) {
  const {from, to, length} = segment;
  const center = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
  if (arrows && length > size * 2) {
    const dx = (to[0] - from[0]) / length, dy = (to[1] - from[1]) / length;
    for (const side of [-1, 1]) {
      writer.line(layer, center, [center[0] - (dx + side * 0.5 * dy) * size * 0.65,
        center[1] - (dy - side * 0.5 * dx) * size * 0.65]);
    }
  }
  return {point:center, text};
}

function drawReferences(writer, references, size, area) {
  const [left, top, right, bottom] = area;
  const placed = [];
  for (const {point, text} of references) {
    const labelWidth = Math.max(2.5, text.length * 0.75) * size;
    const safe = ([x, y]) => x - labelWidth / 2 >= left && x + labelWidth / 2 <= right &&
      y - size >= top && y + size <= bottom &&
      placed.every(label => Math.abs(label.y - y) >= 1.6 * size || Math.abs(label.x - x) >= (label.width + labelWidth) / 2);
    const offsets = [[0,-1.2],[0,1.5],[2.2,-1.6],[-2.2,-1.6],[2.2,1.7],[-2.2,1.7],[4.4,-2.1],[-4.4,-2.1]];
    const label = offsets.map(([dx, dy]) => [point[0] + dx * size, point[1] + dy * size]).find(safe) || [point[0], point[1] - 1.2 * size];
    placed.push({x:label[0], y:label[1], width:labelWidth});
    const leader = [label[0], label[1] + (point[1] >= label[1] ? 0.55 : -0.55) * size];
    writer.line('P-PIPE-TEXT', point, leader);
    writer.text('P-PIPE-TEXT', label, text, size);
  }
}

export function drawMepIsometric(writer, mep, area) {
  const {x, y, w, h, textSize:t, pageIndex = 0} = area;
  const runs = waterRuns(mep);
  const perPage = rowsPerPage(area), start = perPage * pageIndex;
  const visible = runs.slice(start, start + perPage);
  const legendXs = [x + w * 0.15, x + w * 0.28, x + w * 0.41];
  Array.from(water.values()).forEach(({layer, label}, index) => {
    const legendX = legendXs[index];
    writer.line(layer, [legendX - 4 * t, y + 2.1 * t], [legendX - 1.8 * t, y + 2.1 * t]);
    writer.text('P-PIPE-TEXT', [legendX, y + 2.1 * t], label, t);
  });
  writer.text('S-NOTE', [x + w / 2, y + h - 1.15 * t], '轴测示意 / 管中心标高单位 mm / 排水坡度为按图实算', t);
  if (!visible.length) {
    writer.text('S-NOTE', [x + w / 2, y + h / 2], runs.length ? '本页无给排水管段' : '暂无给排水管段', t);
    return;
  }

  const diagramRight = x + w * 0.62;
  const tableCenter = x + w * 0.81;
  const diagram = [x + 2 * t, y + 6 * t, diagramRight - 2 * t, y + h - 5 * t];
  const transform = projectToArea(runs, [diagram[0] + 3 * t, diagram[1] + 3 * t],
    diagram[2] - diagram[0] - 6 * t, diagram[3] - diagram[1] - 6 * t);
  writer.line('S-TABLE', [diagramRight, y + 4 * t], [diagramRight, y + h - 3 * t]);
  writer.text('S-TABLE', [tableCenter, y + 2.1 * t], `管段标注 ${start + 1}–${start + visible.length} / ${runs.length}`, t);

  const visibleIds = new Set(visible.map(run => run.id));
  const stacks = new Map(mep.devices.filter(device => device.kind === 'stack').map(device => [device.id, device]));
  const shownStackPorts = new Set();
  const references = [];
  visible.forEach((run, index) => {
    const {layer, label} = water.get(run.system);
    const nodes = run.nodes.map(transform);
    const tag = `P${start + index + 1}`;
    writer.polyline(layer, nodes, [], false);
    references.push(markSegment(writer, layer, longestProjection(nodes), t, tag, Boolean(run.from && run.to)));
    const at = y + (6 + 3.45 * index) * t;
    const diameter = Number.isFinite(run.diameter) ? `DN${rounded(run.diameter)}` : '管径待核';
    const pending = run.pending || run.stale ? '（待核）' : '';
    writer.text('P-PIPE-TEXT', [tableCenter, at], `${tag} ${label} ${diameter}${pending}`, t);
    writer.text('P-PIPE-TEXT', [tableCenter, at + 1.45 * t],
      `${elevation(run.nodes[0].z)} → ${elevation(run.nodes.at(-1).z)}${slopeLabel(run)}`, t);
    const stack = stacks.get(run.to?.stackId || run.to?.deviceId);
    if (run.system === 'drain' && stack) {
      const port = nodes.at(-1);
      const endpoint = run.nodes.at(-1);
      const key = JSON.stringify([stack.id, endpoint.x, endpoint.y, endpoint.z]);
      if (!shownStackPorts.has(key)) {
        shownStackPorts.add(key);
        writer.ellipse('P-RISER', port, 1.5 * t, 1.5 * t);
        references.push({point:port, text:stack.pending ? '立管待核' : '立管'});
      }
    }
  });
  for (const node of mep.nodes || []) {
    if (pointIsFinite(node) && node.runIds?.some(id => visibleIds.has(id))) {
      writer.ellipse('P-PIPE-TEXT', transform(node), 0.85 * t, 0.85 * t);
    }
  }
  drawReferences(writer, references, t, diagram);
}
