import assert from 'node:assert/strict';
import {test} from 'node:test';
import '../js/ceiling-model.js';
import '../js/furniture-height.js';
import '../js/mep-catalog.js';
import '../js/mep-placement.js';
import '../js/mep-model.js';
import '../js/mep-network.js';

const {MepModel, MepNetwork, MepPlacement}=globalThis;
const plan={rooms:[{id:'living',name:'客厅',poly:[[0,0],[2000,0],[2000,2000],[0,2000]]}],
  walls:[],wins:[],doors:[],slides:[]};
const cabinet={id:'cabinet',type:'cabinet',cx:800,cy:500,w:450,d:400};
const bayProp={id:'prop',type:'component',cx:800,cy:500,w:180,d:120,baseElevation:1100,
  placement:{kind:'surface',surface:'bay',hostId:'bay',x:0,y:0,rotation:0}};
const floorRun={id:'floor',kind:'conduit',system:'power',routeMode:'floor',diameter:20,source:'user',
  nodes:[{x:300,y:500,z:-25},{x:1300,y:500,z:-25}]};
const floorFindings=furniture=>MepNetwork.validateRoute(floorRun,plan,{furniture}).map(issue=>issue.code);

test('只在家具底面接触地面时阻挡走地管线',()=>{
  assert.deepEqual(floorFindings([bayProp]),[]);
  assert.deepEqual(floorFindings([{...bayProp,placement:undefined,baseElevation:800}]),[]);
  assert.deepEqual(floorFindings([{...cabinet,type:'vanity'}]),[],'沿用旧数据的默认底标高');
  assert.deepEqual(floorFindings([{...cabinet,type:'vanity',baseElevation:0}]),['E-ROUTE-FURNITURE']);
  assert.deepEqual(floorFindings([cabinet,bayProp]),['E-ROUTE-FURNITURE'],'台上的物件不清除落地承托物的占地');
  assert.deepEqual(floorFindings([{...bayProp,baseElevation:undefined}]),['E-ROUTE-FURNITURE'],'安装标高未解析时保守校核');
});

test('叠放摆件和台面高度编辑保留有效管段与现场确认',()=>{
  const initial={furniture:[cabinet],demolished:[]};
  initial.mep=MepModel.normalize({settings:{site:{structureConfirmed:true}},
    runs:[{...floorRun,nodes:floorRun.nodes.map(node=>({...node,y:950}))}],
    pending:[{id:'review',kind:'concealed',message:'现场确认',resolved:true}]},plan,initial);
  const before={plan,state:initial};
  const updated={...initial,furniture:[{...cabinet,bodyHeight:910},bayProp]};
  const outcome=MepModel.reconcile(before,plan,updated);
  assert.deepEqual(outcome,initial.mep);

  const lowered={...bayProp,placement:undefined,baseElevation:0};
  const revised=MepModel.reconcile(before,plan,{...initial,furniture:[cabinet,lowered]});
  assert.equal(revised.settings.site.structureConfirmed,false);
  assert.equal(revised.runs[0].pending,true);
  assert.equal(revised.runs[0].stale,true);
  assert.equal(revised.pending[0].resolved,false);
});

test('有水电点位连接的台面改变高度仍会触发管段复核',()=>{
  const initial={furniture:[cabinet],demolished:[]};
  const socket=MepPlacement.place(plan,initial,{id:'s',kind:'socket',mount:'surface',hostId:'cabinet',x:800,y:500});
  initial.mep=MepModel.normalize({settings:{site:{structureConfirmed:true}},devices:[socket],
    runs:[{...floorRun,from:{deviceId:'s',portId:'L'}}]},plan,initial);
  const outcome=MepModel.reconcile({plan,state:initial},plan,{...initial,furniture:[{...cabinet,bodyHeight:910}]});
  assert.equal(outcome.settings.site.structureConfirmed,true);
  assert.deepEqual(outcome.runs[0].nodes,initial.mep.runs[0].nodes);
  assert.equal(outcome.runs[0].stale,true);
  assert.equal(outcome.runs[0].pending,true);
});
