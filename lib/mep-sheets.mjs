import '../js/ceiling-model.js';
import '../js/mep-catalog.js';
import '../js/mep-placement.js';
import '../js/mep-model.js';
import '../js/mep-network.js';
import '../js/mep-rules.js';
import { roomOutlinePoints } from './codex/plan.mjs';
import { drawMepSchematic, mepSchematicPageCount } from './mep-schematic.mjs';
import { drawMepIsometric, mepIsometricPageCount } from './mep-iso.mjs';

export const MEP_LAYERS = {
  'E-PANEL':1, 'E-CIRCUIT':1, 'E-LIGHT':30, 'E-POWER':1, 'E-WEAK':5,
  'E-DEVICE':7, 'E-DEVICE-TEXT':7, 'E-CONDUIT':1, 'E-CONDUIT-TEXT':8,
  'P-SUPPLY-COLD':4, 'P-SUPPLY-HOT':6, 'P-DRAIN':32, 'P-RISER':32, 'P-PIPE-TEXT':8,
  'G-GAS':34, 'S-FRAME':7, 'S-TITLE':7, 'S-LEGEND':7, 'S-NOTE':1, 'S-TABLE':7,
};

const DEFINITIONS = {
  points:{number:'核对-01', title:'水电点位核对图'},
  E01:{number:'电施-01', title:'图例与设计说明'},
  E02:{number:'电施-02', title:'配电系统图'},
  E03:{number:'电施-03', title:'照明平面', systems:['lighting']},
  E04:{number:'电施-04', title:'插座平面', systems:['power']},
  E05:{number:'电施-05', title:'弱电平面', systems:['weak']},
  P01:{number:'水施-01', title:'给排水平面', systems:['supplyCold','supplyHot','drain','gas']},
  P02:{number:'水施-02', title:'给排水系统图'},
  P03:{number:'水施-03', title:'设备与材料表'},
};
const DEFAULT_SHEETS = Object.keys(DEFINITIONS).filter(key => key !== 'points');
const PIPE_LAYERS = {lighting:'E-LIGHT', power:'E-CONDUIT', weak:'E-WEAK', supplyCold:'P-SUPPLY-COLD',
  supplyHot:'P-SUPPLY-HOT', drain:'P-DRAIN', gas:'G-GAS'};
const ANNOTATION_LAYERS = {wall:'E-DEVICE-TEXT', water:'P-PIPE-TEXT'};
const PANEL_KINDS = new Set(['panel','weakPanel']);
const JUNCTION_KINDS = new Set(['junction','tee']);
const SYSTEM_NAMES = {power:'强电', lighting:'照明', weak:'弱电', supplyCold:'冷水', supplyHot:'热水', drain:'排水', gas:'燃气点位'};
const finite = Number.isFinite;
const xy = p => [p.x, p.y];
const fmt = (value, digits = 1) => finite(value) ? String(Number(value.toFixed(digits))) : '待确认';
const chunks = (value, n = 26) => String(value ?? '').split(/[\r\n]+/).flatMap(line => {
  const chars = Array.from(line.trim());
  const lines = [];
  for (let i = 0; i < chars.length; i += n) lines.push(chars.slice(i, i + n).join(''));
  return lines;
});

function drawFrame(writer, planName, sheet) {
  const {width:w, height:h, scale:s, stage, number, title} = sheet;
  const pad = 10 * s;
  writer.polyline('S-FRAME', [[pad,pad],[w-pad,pad],[w-pad,h-pad],[pad,h-pad]]);
  writer.line('S-FRAME', [pad,h-28*s], [w-pad,h-28*s]);
  writer.line('S-FRAME', [w-158*s,h-28*s], [w-158*s,h-pad]);
  writer.line('S-FRAME', [w-64*s,h-28*s], [w-64*s,h-pad]);
  writer.text('S-TITLE',[w*.5,20*s],title,5*s);
  writer.text('S-TITLE',[w*.32,h-19*s],chunks(planName,32)[0] || '户型方案',3*s);
  writer.text('S-TITLE',[w-109*s,h-19*s],number,3*s);
  writer.text('S-TITLE',[w-37*s,h-19*s],sheet.isPlan ? 'A3  1:'+s : 'A3  示意',2.8*s);
  writer.text(stage === 'draft' ? 'S-NOTE' : 'S-TITLE', [w*.5,30*s],
    stage === 'draft' ? '草案 · 用于核对，不可施工' : '水电施工图', 3.4*s);
}

export function offsetWriter(writer, dx, dy) {
  const move = ([x,y]) => [x+dx,y+dy];
  return {
    polyline:(layer, points, bulges, closed) => writer.polyline(layer,points.map(move),bulges,closed),
    line:(layer,start,end) => writer.line(layer,move(start),move(end)),
    ellipse:(layer,center,w,d,rotation) => writer.ellipse(layer,move(center),w,d,rotation),
    arc:(layer,center,radius,start,sweep) => writer.arc(layer,move(center),radius,start,sweep),
    text:(layer,point,value,height,rotation) => writer.text(layer,move(point),value,height,rotation),
  };
}

function deviceLayer(device) {
  if (device.kind === 'stack') return 'P-RISER';
  if (PANEL_KINDS.has(device.kind)) return 'E-PANEL';
  return device.system === 'power' ? 'E-POWER' : PIPE_LAYERS[device.system] || 'E-DEVICE';
}

function drawDeviceSymbol(writer, device, size) {
  const [x,y] = xy(device), layer = deviceLayer(device), half = size/2;
  if (PANEL_KINDS.has(device.kind) || /^switch/.test(device.kind)) {
    writer.polyline(layer,[[x-half,y-half],[x+half,y-half],[x+half,y+half],[x-half,y+half]]);
  } else {
    writer.ellipse(layer,[x,y],size,size);
    if (device.system === 'drain' || device.system === 'lighting'){
      writer.line(layer,[x-half*.55,y-half*.55],[x+half*.55,y+half*.55]);
      writer.line(layer,[x-half*.55,y+half*.55],[x+half*.55,y-half*.55]);
    }
  }
  if (device.pending){
    const mark = size*.78;
    writer.polyline('S-NOTE',[[x-mark,y-mark],[x+mark,y-mark],[x+mark,y+mark],[x-mark,y+mark]]);
  }
}

function rectDistance([x,y], [x0,y0,x1,y1]) {
  return Math.hypot(Math.max(x0-x,0,x-x1), Math.max(y0-y,0,y-y1));
}

function nearestBoundary(device, outline, axis) {
  const base = xy(device);
  const other = 1-axis;
  let closest;
  for (let i = 0; i < outline.length; i++){
    const a = outline[i], b = outline[(i+1)%outline.length];
    if ((a[other] <= base[other]) === (b[other] <= base[other])) continue;
    const t = (base[other]-a[other])/(b[other]-a[other]);
    const delta = a[axis]+t*(b[axis]-a[axis])-base[axis];
    if (closest === undefined || Math.abs(delta) < Math.abs(closest)) closest = delta;
  }
  return closest;
}

function locationNotes(device, plan) {
  if (device.pending) return [];
  const notes = [];
  const mount = device.placement;
  if (mount?.kind === 'wall') {
    notes.push('沿墙 ' + fmt(mount.along) + ' mm');
    const key = Object.keys(plan.wallMountIds || {}).find(key => plan.wallMountIds[key] === mount.hostId);
    const wall = key ? plan.walls[Number(key.slice(1))] : null;
    if (Array.isArray(wall)) {
      const openings = [...plan.doors, ...plan.slides].filter(({rect}) =>
        rect[0] <= wall[2] && rect[2] >= wall[0] && rect[1] <= wall[3] && rect[3] >= wall[1]);
      if (openings.length) {
        notes.push('距门洞 ' + fmt(Math.min(...openings.map(({rect}) => rectDistance(xy(device),rect)))) + ' mm');
      }
    }
  } else {
    const room = plan.rooms.find(room => room.id === (device.roomId || mount?.roomId));
    if (room){
      const outline = roomOutlinePoints(room.poly,room.arcs);
      const dx = nearestBoundary(device,outline,0), dy = nearestBoundary(device,outline,1);
      if (finite(dx)) notes.push('距图'+(dx < 0 ? '左' : '右')+'侧边界 '+fmt(Math.abs(dx)));
      if (finite(dy)) notes.push('距图'+(dy < 0 ? '上' : '下')+'侧边界 '+fmt(Math.abs(dy)));
    }
  }
  return notes;
}

function waterPortNote(device) {
  const model = globalThis.MepModel;
  return model.ports(device).filter(port => ['cold','hot','drain'].includes(port.medium)).map(port => {
    const position = model.portPosition(device,port.id);
    const name = {cold:'冷水',hot:'热水',drain:'排水'}[port.medium];
    return name + ' H=' + (position && !device.pending ? fmt(position.z) : '待确认') +
      (port.diameter ? ' Ø'+fmt(port.diameter) : '');
  });
}

function drawPlanSheet(writer, context, sheet) {
  const {plan,state,mep,devices,takeoff,drawBase} = context;
  const systems = DEFINITIONS[sheet.key].systems;
  const visibleDevice = device => !systems || systems.includes(device.system);
  const visibleRun = run => !systems || systems.includes(run.system);
  const {w,h,x,y} = plan.bounds;
  const t = 2.15 * sheet.scale;
  const offsetX = (sheet.width-w)/2 - x, offsetY = (sheet.height-16*sheet.scale-h)/2-y;
  const design = offsetWriter(writer,offsetX,offsetY);
  const furniture = (state.furniture || []).filter(device => !device?.ceiling);
  drawBase(design,plan,{...state,furniture},[]);
  const circuitNumbers = new Map(takeoff.circuits.map(circuit => [circuit.id,circuit.no]));
  const labels = new Map(takeoff.devices.map(device => [device.id,device.circuitNo]));
  const deviceMap = new Map(devices.map(device => [device.id,device]));

  if (sheet.key !== 'points') {
    const runs = mep.runs.filter(visibleRun);
    const visibleIds = new Set(runs.map(run => run.id));
    for (const run of runs) {
      const layer = PIPE_LAYERS[run.system] || 'E-CONDUIT';
      const annotation = ['supplyCold','supplyHot','drain'].includes(run.system) ? ANNOTATION_LAYERS.water : 'E-CONDUIT-TEXT';
      const points = [];
      let longest = null;
      for (let i = 0; i < run.nodes.length; i++) {
        const current = run.nodes[i], prior = run.nodes[i-1];
        if (prior && current.x === prior.x && current.y === prior.y){
          // A rise or drop can share the plan coordinates of its preceding horizontal segment.
          if (current.z !== prior.z) {
            design.ellipse(layer,xy(current),t*.68,t*.68);
            design.ellipse(layer,xy(current),t*.25,t*.25);
          }
          continue;
        }
        points.push(xy(current));
        if (prior) {
          const length = Math.hypot(current.x-prior.x,current.y-prior.y);
          if (!longest || length > longest.length) longest = {length,x:(current.x+prior.x)/2,y:(current.y+prior.y)/2};
        }
      }
      if (points.length >= 2) design.polyline(layer,points,[],false);
      if (longest && longest.length > t*5) {
        let caption = [circuitNumbers.get(run.circuitId),run.diameter ? 'Ø'+fmt(run.diameter) : null,
          run.slopePermille !== undefined ? fmt(run.slopePermille)+'‰' : null].filter(Boolean).join('  ');
        if (run.pending || run.stale) caption += ' 待复核';
        design.text(annotation,[longest.x,longest.y-t*.72],caption,t*.8);
      }
    }

    for (const node of mep.nodes) {
      if (!JUNCTION_KINDS.has(node.kind) || !node.runIds.some(id => visibleIds.has(id))) continue;
      design.ellipse(node.kind === 'junction' ? 'E-DEVICE' : 'P-PIPE-TEXT',xy(node),t*.52,t*.52);
    }
    if (sheet.key === 'E03') {
      for (const from of devices.filter(visibleDevice)) for (const target of from.controls || []) {
        const to = deviceMap.get(target);
        if (!to || !visibleDevice(to)) continue;
        const length = Math.hypot(to.x-from.x,to.y-from.y);
        const period = Math.max(t*2,length/85);
        for (let at = t; at+t < length; at += period){
          const p = d => [from.x+(to.x-from.x)*d/length,from.y+(to.y-from.y)*d/length];
          design.line('E-CIRCUIT',p(at),p(Math.min(at+period*.47,length)));
        }
      }
    }
  }

  for (const device of devices.filter(visibleDevice)) {
    drawDeviceSymbol(design,device,t*.94);
    const textLayer = device.system.startsWith('supply') || device.system === 'drain'
      ? ANNOTATION_LAYERS.water : ANNOTATION_LAYERS.wall;
    const name = [device.name || device.kind, labels.get(device.id), device.pending ? '待确认' : 'H='+fmt(device.elevation)].filter(Boolean).join(' ');
    const notes = [...chunks(name,23),...chunks(locationNotes(device,plan).join('  '),23),...waterPortNote(device)];
    const dx = t*2.2, dy = -t*1.25;
    const right = device.x-x > w*.76 ? -1 : 1;
    const origin = [device.x+dx*right,device.y+dy];
    design.line(textLayer,xy(device),origin);
    notes.forEach((line,index) => {
      const extent = Array.from(line).length*t*.62;
      design.text(textLayer,[origin[0]+extent/2*right,origin[1]+index*t*1.38],line,t*.77);
    });
  }
  writer.text('S-LEGEND',[sheet.width*.5,sheet.height-34*sheet.scale],
    sheet.key === 'E03' ? '虚线表示灯控关系 · H 为设备中心标高（mm）' : '定位基准为墙、完成地面及设备中心 · 单位 mm',2.45*sheet.scale);
  if (sheet.stage === 'draft'){
    const pendingRows = mep.pending.filter(item => !item.resolved);
    pendingRows.slice(0,2).forEach((item,index) => {
      const value = chunks(item.message,26)[0];
      const remaining = index === 1 && pendingRows.length > 2 ? ' 等'+pendingRows.length+'项' : '';
      writer.text('S-NOTE',[sheet.width*.5,sheet.height-(44-4*index)*sheet.scale],
        '待确认 '+value+remaining,2.4*sheet.scale);
    });
  }
}

function noteRows(mep, findings) {
  const notes = [
    '尺寸单位 mm，标高基准为本层完成地面。',
    '按各系统图层核对点位、编号、管路和材料。',
    '虚线灯控表示控制关系，导线以管段清单为准。',
    '预留与工艺估算单列，现场工程量按实复核。',
    '符号  ○设备  □开关及配电箱  ⊙竖向管段',
    '待核对的设备外加方框。',
  ];
  for (const item of mep.pending.filter(item => !item.resolved)){
    notes.push('待现场确认 · ' + item.message);
  }
  for (const item of findings) {
    if (item.severity === 'error' || item.severity === 'warn' || item.severity === 'pending'){
      notes.push([item.code,item.message || item.title].filter(Boolean).join(' '));
      if (item.waived && item.waiverReason) notes.push('已记录判断依据 · '+item.waiverReason);
    }
  }
  return notes.flatMap(line => chunks(line,28));
}

function reportRows(takeoff,stage) {
  const label = stage === 'formal' ? '按图' : '估算';
  return [
    ['设备','系统','中心标高 mm','回路 / 状态'],
    ...takeoff.devices.map(d => [d.name,SYSTEM_NAMES[d.system], 'H='+fmt(d.elevation), d.pending ? '待确认' : d.circuitNo ?? '—']),
    ['回路','用途','负荷 W','线管 m'],
    ...takeoff.circuits.map(c => [c.no,c.name,fmt(c.loadW),c.stale ? '待复核' : fmt(c.lengthM,3)]),
    ['管段','系统 / 规格','长度 m','口径'],
    ...takeoff.runs.map(r => [r.id,(SYSTEM_NAMES[r.system] || '')+(r.diameter ? ' Ø'+r.diameter : ''),fmt(r.lengthM,3),r.pending ? '待复核' : label]),
    ['材料','规格','数量','口径'],
    ...takeoff.materials.map(m => [m.name,m.spec ?? '—',fmt(m.quantity,3)+' '+m.unit,m.estimated || stage === 'draft' ? '估算' : '按图']),
  ];
}

function drawTable(writer, area, rows) {
  const widths = [.30,.32,.20,.18].map(fraction => area.w*fraction);
  const step = area.textSize*1.9;
  rows.forEach((row,rowIndex) => {
    const y = area.y + (rowIndex+.5)*step;
    let x = area.x;
    row.forEach((cell,col) => {
      const w = widths[col];
      const text = chunks(cell,Math.min(30,Math.floor(w/area.textSize/1.02)))[0] || '—';
      writer.text('S-TABLE',[x+w/2,y],text,area.textSize);
      x += w;
    });
    writer.line('S-TABLE',[area.x,y+step/2],[area.x+area.w,y+step/2]);
  });
  const bottom = area.y+rows.length*step;
  let x = area.x;
  writer.line('S-TABLE',[x,area.y],[x+area.w,area.y]);
  for (const width of widths){
    writer.line('S-TABLE',[x,area.y],[x,bottom]);
    x += width;
  }
  writer.line('S-TABLE',[x,area.y],[x,bottom]);
}

function drawNotes(writer,area,rows,legend) {
  rows.forEach((line,index) => writer.text(line.startsWith('待') ? 'S-NOTE' : 'S-LEGEND',
    [area.x+area.w*.32,area.y+(index+.5)*area.textSize*1.9],line,area.textSize));
  if (!legend) return;
  Object.entries(SYSTEM_NAMES).forEach(([id,name],index) => {
    const x = area.x+area.w*.7, y = area.y+(index+1)*area.textSize*2.8;
    writer.line(PIPE_LAYERS[id],[x,y],[x+area.textSize*12,y]);
    writer.text('S-LEGEND',[x+area.textSize*19,y],name,area.textSize);
  });
}

function pages(values, limit) {
  const result = [];
  for (let offset = 0; offset < values.length; offset += limit) result.push(values.slice(offset,offset+limit));
  return result.length ? result : [[]];
}

export function prepareMepSheets({plan,state,stage = 'draft',sheets,scale,drawBase}) {
  if (!['draft','formal'].includes(stage)) throw new TypeError('无效的水电出图阶段。');
  const selected = sheets ?? DEFAULT_SHEETS;
  if (!Array.isArray(selected) || !selected.length || selected.length > Object.keys(DEFINITIONS).length ||
      new Set(selected).size !== selected.length || selected.some(key => !Object.hasOwn(DEFINITIONS,key))) {
    throw new TypeError('请选择有效的水电图纸。');
  }
  if (stage === 'formal' && selected.includes('points')) throw new TypeError('点位核对图只作为草案。');
  const mep = globalThis.MepModel.validate(state?.mep,plan,state);
  const devices = globalThis.MepModel.projectedDevices(mep,plan,state);
  if (scale !== undefined && ![50,100].includes(scale)) throw new TypeError('图纸比例只支持 1:50 或 1:100。');
  const includesPlan = selected.some(key => key === 'points' || DEFINITIONS[key].systems);
  const fits = s => plan.bounds.w <= 385*s && plan.bounds.h <= 207*s;
  const selectedScale = scale ?? (!includesPlan || fits(50) ? 50 : 100);
  if (includesPlan && !fits(selectedScale)) throw new TypeError('户型超出当前 A3 图框范围，可尝试 1:100。');

  let findings;
  if (stage === 'formal'){
    const readiness = globalThis.MepRules.readiness(mep,plan,state);
    if (!readiness.ok){
      const error = new Error('正式图纸不可导出 · '+readiness.blocking.slice(0,3).map(
        item => item.title || item.message || item.code).join('、'));
      error.findings = readiness.blocking;
      throw error;
    }
    findings = readiness.findings;
  } else findings = globalThis.MepRules.check(mep,plan,state);
  const takeoff = globalThis.MepNetwork.takeoff(mep,{plan,state});
  const width = 420*selectedScale, height = 297*selectedScale;
  const area = {x:17*selectedScale,y:41*selectedScale,w:386*selectedScale,h:222*selectedScale,textSize:2.7*selectedScale,stage};
  const rowsPerPage = Math.floor(area.h / (area.textSize*1.9));
  const context = {plan,state,mep,devices,takeoff,drawBase};
  const definitions = [];
  for (const key of selected){
    const isPlan = key === 'points' || Boolean(DEFINITIONS[key].systems);
    let pageContents = [null];
    if (key === 'E01') pageContents = pages(noteRows(mep,findings),rowsPerPage);
    if (key === 'P03') pageContents = pages(reportRows(takeoff,stage),rowsPerPage);
    if (key === 'E02') pageContents = Array(mepSchematicPageCount(mep,area)).fill(null);
    if (key === 'P02') pageContents = Array(mepIsometricPageCount(mep,area)).fill(null);
    pageContents.forEach((content,index) => {
      const suffix = index ? '-'+(index+1) : '';
      const meta = DEFINITIONS[key];
      const info = {id:key+suffix,key,width,height,scale:selectedScale,stage,isPlan,
        number:meta.number+suffix,title:meta.title+(suffix ? '（续）' : '')};
      definitions.push({...info,draw(writer){
        drawFrame(writer,plan.name,info);
        if (isPlan) drawPlanSheet(writer,context,info);
        else if (key === 'E01') drawNotes(writer,area,content,index === 0);
        else if (key === 'E02') drawMepSchematic(writer,mep,{...area,pageIndex:index},takeoff);
        else if (key === 'P02') drawMepIsometric(writer,mep,{...area,pageIndex:index});
        else drawTable(writer,area,content);
      }});
    });
  }
  if (definitions.length > 80) throw new TypeError('本次生成的图纸过多，请缩小出图范围。');
  return definitions;
}
