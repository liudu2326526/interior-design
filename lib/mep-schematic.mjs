const circuitOrder = new Intl.Collator('zh-CN', { numeric:true });
const isPowerCircuit = circuit => circuit.kind !== 'weak';
const value = (number, digits = 1) => Number.isFinite(number) ? number.toFixed(digits).replace(/\.0+$/, '') : '待核';

function layout(area) {
  const columns = area.w >= area.textSize * 138 ? 2 : 1;
  const rows = Math.max(1, Math.floor((area.h / area.textSize - 14) / 4.5));
  return {columns, rows, perPage:columns * rows};
}

export function mepSchematicPageCount(mep, area) {
  return Math.max(1, Math.ceil(mep.circuits.filter(isPowerCircuit).length / layout(area).perPage));
}

function breakerLabel(breaker) {
  if (!Number.isFinite(breaker?.amp)) return '断路器待核';
  const pole = breaker.poles ? ` ${breaker.poles}P` : '';
  const rcd = breaker.rcd ? ` · RCD ${value(breaker.rcdMa, 0)} mA` : '';
  return `${breaker.curve || ''}${value(breaker.amp, 0)} A${pole}${rcd}`;
}

function wiringLabel(cable, conduit) {
  const wire = cable?.model && Number.isFinite(cable.cores) && Number.isFinite(cable.section)
    ? `${cable.model} ${cable.cores}×${value(cable.section)} mm²${cable.pe ? ' 含PE' : ''}` : '导线待核';
  const tube = conduit?.material && Number.isFinite(conduit.diameter)
    ? `${conduit.material} Φ${value(conduit.diameter)}` : '线管待核';
  return `${wire} / ${tube}`;
}

function sumKnown(circuits, key) {
  if (!circuits.length || circuits.some(circuit => !Number.isFinite(circuit[key]))) return null;
  return circuits.reduce((sum, circuit) => sum + circuit[key], 0);
}

export function drawMepSchematic(writer, mep, area, takeoff) {
  const {x, y, w, h, textSize:t, pageIndex = 0} = area;
  const {rows, columns, perPage} = layout(area);
  const reported = new Map((takeoff?.circuits || []).map(row => [row.id, row]));
  const circuits = mep.circuits.filter(isPowerCircuit)
    .sort((a, b) => circuitOrder.compare(a.no, b.no) || circuitOrder.compare(a.id, b.id))
    .map(circuit => {
      const row = reported.get(circuit.id);
      return {...circuit, loadW:row ? row.loadW : circuit.computed?.loadW,
        currentA:row ? row.currentA : circuit.computed?.currentA};
    });
  const first = pageIndex * perPage;
  const visible = circuits.slice(first, first + perPage);
  const supply = mep.settings?.supply;
  const panel = mep.devices.find(device => device.kind === 'panel');
  const pending = !panel || panel.pending || mep.pending?.some(item => item.kind === 'panel' && !item.resolved);
  const main = pending ? '户内总开待现场确认' : `户内总开 ${value(supply?.mainBreakerA, 0)} A`;

  const busStart = x + 3 * t;
  const busY = y + 6 * t;
  writer.text('E-PANEL', [x + w / 2, y + 2.5 * t], `进线 ${value(supply?.voltage, 0)} V / ${main}`, 1.2 * t);
  if (!visible.length) {
    writer.text('S-NOTE', [x + w / 2, y + 11 * t], circuits.length ? '本页无配电回路' : '暂无配电回路', t);
    return;
  }

  const columnWidth = w / columns;
  const lastBus = busStart + (Math.ceil(visible.length / rows) - 1) * columnWidth;
  writer.line('E-PANEL', [x + 0.8 * t, busY], [x + 2 * t, busY]);
  writer.polyline('E-PANEL', [[x + 2 * t, busY - 0.6 * t], [busStart, busY - 0.6 * t],
    [busStart, busY + 0.6 * t], [x + 2 * t, busY + 0.6 * t]]);
  if (lastBus > busStart) writer.line('E-PANEL', [busStart, busY], [lastBus, busY]);

  for (let offset = 0; offset < visible.length; offset += rows) {
    const column = visible.slice(offset, offset + rows);
    const busX = busStart + offset / rows * columnWidth;
    const rowY = busY + 3.1 * t;
    writer.line('E-CIRCUIT', [busX, busY], [busX, rowY + (column.length - 1) * 4.5 * t]);
    column.forEach((circuit, index) => {
      const at = rowY + index * 4.5 * t;
      const labelX = busX + columnWidth / 2;
      writer.line('E-CIRCUIT', [busX, at], [busX + 3 * t, at]);
      writer.line('E-CIRCUIT', [busX + 3 * t, at], [busX + 4 * t, at - 0.7 * t]);
      writer.line('E-CIRCUIT', [busX + 4.3 * t, at], [busX + 6 * t, at]);
      const status = circuit.stale ? '（待更新）' : '';
      writer.text('E-CIRCUIT', [labelX, at - 0.8 * t],
        `${circuit.no} ${circuit.name.slice(0, 18)}${status} · ${value(circuit.loadW, 0)} W`, t);
      writer.text('E-CIRCUIT', [labelX, at + 0.75 * t],
        `${breakerLabel(circuit.breaker)} / ${wiringLabel(circuit.cable, circuit.conduit)}`, t);
    });
  }

  const totalLoad = sumKnown(circuits, 'loadW');
  const totalCurrent = sumKnown(circuits, 'currentA');
  writer.text('S-NOTE', [x + w / 2, y + h - 3.2 * t],
    `负荷合计 ${value(totalLoad, 0)} W · 回路计算电流合计 ${value(totalCurrent)} A · 需要系数待核`, t);
  writer.text('S-NOTE', [x + w / 2, y + h - 1.3 * t],
    `配电回路 ${first + 1}–${first + visible.length} / ${circuits.length} · 电气参数以现场复核结果为准`, t);
}
