import assert from 'node:assert/strict';
import test from 'node:test';
import { drawMepSchematic, mepSchematicPageCount } from '../lib/mep-schematic.mjs';
import { drawMepIsometric, mepIsometricPageCount } from '../lib/mep-iso.mjs';

function recordingWriter() {
  const result = {entities:[]};
  for (const type of ['line', 'polyline', 'ellipse', 'text']) {
    result[type] = (layer, ...args) => result.entities.push({type, layer, args});
  }
  return result;
}

const textOf = writer => writer.entities.filter(entity => entity.type === 'text').map(entity => entity.args[1]);
const area = {x:100, y:200, w:6000, h:1150, textSize:50};
const circuit = (id, no, kind = 'socketGeneral') => ({id,no,kind,name:`回路 ${no}`,
  breaker:{poles:2,amp:16,curve:'C',rcd:true,rcdMa:30}, cable:{model:'BV',cores:3,section:2.5,pe:true},
  conduit:{material:'PVC',diameter:20}});

test('distribution diagram orders power circuits, repeats totals on continuation pages and excludes weak circuits', () => {
  const mep = {settings:{supply:{voltage:220, mainBreakerA:40}}, devices:[{kind:'panel'}],
    circuits:[circuit('c10','K10'), circuit('weak','W1','weak'), circuit('c2','K2'), circuit('c1','K1')]};
  const takeoff = {circuits:[{id:'c1',loadW:200,currentA:1,deviceCount:2}, {id:'c2',loadW:300,currentA:1.5,deviceCount:1},
    {id:'c10',loadW:500,currentA:2.5,deviceCount:3}, {id:'weak',loadW:2000,currentA:10,deviceCount:2}]};
  assert.equal(mepSchematicPageCount(mep, area, takeoff), 2);
  const first = recordingWriter();
  drawMepSchematic(first, mep, area, takeoff);
  const labels = textOf(first);
  assert.ok(labels[0].includes('进线 220 V / 户内总开 40 A'));
  assert.deepEqual(labels.filter(text => /K\d 回路/.test(text)).map(text => text.split(' ')[0]), ['K1','K2']);
  assert.ok(labels.some(text => text.includes('负荷合计 1000 W · 回路计算电流合计 5 A')));
  assert.ok(labels.some(text => text.includes('C16 A 2P · RCD 30 mA / BV 3×2.5 mm² 含PE / PVC Φ20')));
  assert.ok(!labels.some(text => text.includes('W1') || text.includes('K10')));

  const second = recordingWriter();
  drawMepSchematic(second, mep, {...area, pageIndex:1}, takeoff);
  assert.ok(textOf(second).some(text => text.startsWith('K10 ')));
  assert.ok(textOf(second).some(text => text.includes('负荷合计 1000 W')));
});

test('unknown currents and provisional board are called out without fabricated values', () => {
  const writer = recordingWriter();
  const mep = {settings:{supply:{voltage:220,mainBreakerA:63}}, devices:[{kind:'panel',pending:true}],
    circuits:[{...circuit('c1','K1'), stale:true, computed:{loadW:500,currentA:2.5}}]};
  drawMepSchematic(writer, mep, area, {circuits:[{id:'c1',loadW:null,currentA:null}]});
  const labels = textOf(writer);
  assert.ok(labels.some(text => text.includes('户内总开待现场确认')));
  assert.ok(labels.some(text => text.includes('（待更新） · 待核 W')));
  assert.ok(labels.some(text => text.includes('回路计算电流合计 待核 A')));
  assert.ok(!labels.some(text => text.includes('63 A') || text.includes('500 W')));
});

test('isometric uses real water run XYZ and exposes reversals in drainage slope', () => {
  const mep = {devices:[{id:'stack',kind:'stack',pending:true}], nodes:[], runs:[
    {id:'electric',system:'power',nodes:[{x:0,y:0,z:0},{x:2000,y:0,z:0}]},
    {id:'drain',system:'drain',diameter:50,from:{deviceId:'floorDrain'},to:{stackId:'stack'},nodes:[
      {x:0,y:0,z:-25},{x:1000,y:0,z:-50},{x:1000,y:0,z:-100},{x:2000,y:0,z:-90},
    ]},
    {id:'water',system:'supplyHot',diameter:20,pending:true,nodes:[{x:0,y:1000,z:1000},{x:0,y:1000,z:2000}]},
  ]};
  const writer = recordingWriter();
  assert.equal(mepIsometricPageCount(mep, area), 1);
  drawMepIsometric(writer, mep, area);
  const polylines = writer.entities.filter(entity => entity.type === 'polyline');
  assert.deepEqual(polylines.map(entity => entity.layer), ['P-DRAIN', 'P-SUPPLY-HOT']);
  assert.ok(polylines.every(entity => entity.args[2] === false));
  const [, endOfFall, endOfDrop] = polylines[0].args[0];
  assert.equal(endOfFall[0], endOfDrop[0]);
  assert.ok(endOfDrop[1] > endOfFall[1]);
  const labels = textOf(writer);
  assert.ok(labels.includes('P1 排水 DN50'));
  assert.ok(labels.includes('H=-25 → H=-90 · -10~25‰'));
  assert.ok(labels.includes('P2 热水 DN20（待核）'));
  assert.ok(labels.includes('立管待核'));
});

test('isometric partitions pipe labels across pages without dropping runs', () => {
  const mep = {devices:[], nodes:[], runs:Array.from({length:6}, (_, i) => ({id:`r${i}`,system:'supplyCold',diameter:15,
    nodes:[{x:i * 100,y:i * 100,z:0},{x:i * 100 + 100,y:i * 100,z:0}]}))};
  assert.equal(mepIsometricPageCount(mep, area), 3);
  const tags = [];
  for (let pageIndex = 0; pageIndex < 3; pageIndex++) {
    const writer = recordingWriter();
    drawMepIsometric(writer, mep, {...area,pageIndex});
    tags.push(...textOf(writer).filter(text => text.endsWith('冷水 DN15')).map(text => text.split(' ')[0]));
  }
  assert.deepEqual(tags, ['P1','P2','P3','P4','P5','P6']);
});
