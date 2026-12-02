import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildCadDxf, buildMepSheetPreviews } from '../lib/cad-dxf.mjs';
import { validatePlan } from '../lib/codex/plan.mjs';

const {plan} = validatePlan(JSON.parse(readFileSync(new URL('../data/125c-plan.json', import.meta.url),'utf8')));
const kitchen = plan.rooms.find(room => room.id === 'kitchen');
const [x,y] = kitchen.at;
const point = {id:'md1',kind:'floorSocket',name:'厨房 <核对> & 地插',x,y,elevation:0,mount:'floor',
  placement:{kind:'floor',roomId:kitchen.id,x,y},source:'user'};
const run = {id:'mr1',kind:'conduit',system:'power',diameter:20,material:'PVC',
  nodes:[{x,y,z:300},{x,y,z:20},{x:x+400,y,z:20},{x:x+400,y:y+300,z:20}],
  conductors:[],source:'user'};
const pending = {id:'pending1',kind:'panel',message:'复测配电箱及进线',at:[x,y]};
const snapshot = {plan,state:{mep:{version:1,devices:[point],runs:[run],pending:[pending]}}};
const exportMep = args => buildCadDxf({...snapshot,scope:'mep',...args});

function entities(dxf){
  const rows = dxf.split('\r\n');
  const begin = rows.indexOf('ENTITIES');
  assert.ok(begin >= 0);
  const out = [];
  for (let i = begin+1; i < rows.length-1; i += 2){
    const pair = [Number(rows[i]),rows[i+1]];
    if (pair[0] === 0){
      if (pair[1] === 'ENDSEC') break;
      out.push({kind:pair[1],groups:[]});
    } else out.at(-1).groups.push(pair);
  }
  return out;
}

const group = (entity, code) => entity.groups.find(row => row[0] === code)?.[1];
const drawn = (dxf, kind, layer) => entities(dxf).filter(entity => entity.kind === kind && group(entity,8) === layer);

test('125-C points export includes a draft frame, model-space dimensions and only point symbols', () => {
  const dxf = exportMep({sheets:['points']});
  assert.equal(drawn(dxf,'LWPOLYLINE','S-FRAME').length,1);
  assert.equal(drawn(dxf,'CIRCLE','E-POWER').length,1);
  assert.equal(drawn(dxf,'LWPOLYLINE','E-CONDUIT').length,0);
  assert.match(dxf,/\\U\+8349\\U\+6848/); // 草案
  const [oldSymbol] = drawn(dxf,'CIRCLE','E-POWER');
  const moved = {...point,x:x+100,y:y+50,placement:{kind:'floor',roomId:kitchen.id,x:x+100,y:y+50}};
  const [newSymbol] = drawn(exportMep({sheets:['points'],state:{mep:{version:1,devices:[moved]}}}),'CIRCLE','E-POWER');
  assert.equal(Number(group(newSymbol,10))-Number(group(oldSymbol,10)),100);
  assert.equal(Number(group(newSymbol,20))-Number(group(oldSymbol,20)),-50);
});

test('MEP plan projects a rise with markers and preserves the other pipe vertices as an open polyline', () => {
  const dxf = exportMep({sheets:['E04']});
  const [line] = drawn(dxf,'LWPOLYLINE','E-CONDUIT');
  assert.ok(line);
  assert.equal(group(line,70),'0');
  assert.equal(group(line,90),'3');
  assert.equal(drawn(dxf,'CIRCLE','E-CONDUIT').length,2);
  assert.ok(entities(buildCadDxf({plan})).filter(entity => entity.kind === 'LWPOLYLINE').every(entity => group(entity,70) === '1'));
});

test('sheet previews share the A3 frame, draft labels and device coordinates, and escape user text', () => {
  const [page] = buildMepSheetPreviews({...snapshot,sheets:['points']});
  assert.equal(page.id,'points');
  assert.equal(page.width,42000);
  assert.equal(page.height,29700);
  assert.match(page.svg,/草案/);
  assert.match(page.svg,/厨房 &lt;核对&gt; &amp; 地插/);
  assert.doesNotMatch(page.svg,/<核对>/);
  const [plot] = drawn(exportMep({sheets:['points'],scale:100}),'CIRCLE','E-POWER');
  assert.match(page.svg,new RegExp('cx="'+group(plot,10)+'" cy="'+(-Number(group(plot,20)))+'"'));
});

test('draft drawing supports all requested sheets; formal exports repeat the gate on file and preview', () => {
  const pages = buildMepSheetPreviews(snapshot);
  for (const key of ['E01','E02','E03','E04','E05','P01','P02','P03']) {
    assert.ok(pages.some(page => page.id === key));
  }
  assert.equal(drawn(exportMep({}),'LWPOLYLINE','S-FRAME').length,pages.length);
  assert.throws(() => exportMep({sheets:['E04'],stage:'formal'}), error => {
    assert.match(error.message,/正式图纸不可导出/);
    assert.ok(error.findings.some(item => item.blocking || item.severity === 'error'));
    return true;
  });
  assert.throws(() => buildMepSheetPreviews({...snapshot,sheets:['E04'],stage:'formal'}),/正式图纸不可导出/);
  assert.throws(() => exportMep({sheets:['bad']}),/请选择有效的水电图纸/);
  assert.throws(() => exportMep({sheets:['E04','E04']}),/请选择有效的水电图纸/);
});

test('a synthetic fully verified plan can produce a formal sheet with its real connection', () => {
  const poly = [[0,0],[1000,0],[1000,1000],[0,1000]];
  const verifiedPlan = {...plan,name:'供电校核样例',bounds:{x:0,y:0,w:1000,h:1000},
    walls:[],wins:[],doors:[],slides:[],rooms:[{id:'living',name:'客厅',type:'living',poly,mat:'wood',at:[500,500]}]};
  const base = {system:'power',mount:'surface',y:200,elevation:300,source:'user'};
  const board = {...base,id:'board',kind:'panel',x:200};
  const socket = {...base,id:'socket',kind:'socket',x:800,circuitId:'c',loadW:800};
  const circuit = {id:'c',no:'WL1',name:'插座回路',kind:'socketGeneral',routeMode:'wall',origin:'user',
    breaker:{amp:16,rcd:true,rcdMa:30,poles:1,curve:'C'},
    cable:{model:'BV',section:2.5,cores:3,pe:true,ampacity:20,basis:'样例已核实的导线资料'},
    conduit:{material:'PVC',diameter:20,innerDiameter:17},deviceIds:[socket.id]};
  const checkedRun = {...run,id:'checked',routeMode:'wall',outerDiameter:20,innerDiameter:17,circuitId:'c',
    from:{deviceId:board.id,portId:'L'},to:{deviceId:socket.id,portId:'L'},
    nodes:[{x:200,y:200,z:300},{x:800,y:200,z:300}],
    conductors:['L','N','PE'].map(role=>({role,circuitId:'c',outerDiameter:3.9,section:2.5}))};
  const mep = {version:1,devices:[board,socket],circuits:[circuit],runs:[checkedRun],pending:[],
    settings:{site:{panelConfirmed:true,supplyConfirmed:true,structureConfirmed:true}}};
  const options = {plan:verifiedPlan,state:{mep},scope:'mep',stage:'formal',sheets:['E04']};
  const [page] = buildMepSheetPreviews(options);
  assert.match(page.svg,/水电施工图/);
  assert.doesNotMatch(page.svg,/草案/);
  assert.equal(drawn(buildCadDxf(options),'LWPOLYLINE','E-CONDUIT').length,1);
  mep.settings.site.structureConfirmed = false;
  assert.throws(() => buildCadDxf(options),/正式图纸不可导出/);
});
