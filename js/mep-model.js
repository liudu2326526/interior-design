/* Shared MEP snapshot validation. Editable references survive architectural revisions and undo. */
(() => {
  'use strict';
  const catalog=globalThis.MepCatalog, placement=globalThis.MepPlacement;
  const {devices:kinds,systems,roomTypes,circuitKinds,linkedKinds}=catalog;
  const record=value=>value!==null && typeof value==='object' && !Array.isArray(value);
  const prohibited=new Set(['__proto__','prototype','constructor']);
  const validId=value=>typeof value==='string' && value.trim().length>0 && value.length<=120 && !prohibited.has(value);
  const is=(n,min,max)=>Number.isFinite(n) && n>=min && n<=max;
  const list=(value,max)=>Array.isArray(value) ? value.slice(0,max) : [];
  const extents={coordinate:1e8,elevation:30000};
  const volumePoint=value=>record(value) && is(value.x,-1e8,1e8) && is(value.y,-1e8,1e8) && is(value.z,-30000,30000);
  const sourceKinds=['user','ai','rule','legacy'];
  const runKinds=['conduit','control','pipeCold','pipeHot','pipeDrain','pipeGas'];
  const routeModes=['ceiling','floor','wall'];
  const mountKinds=['wall','floor','ceiling','surface'];
  const mediums=['wireL','wireN','wirePE','control','cold','hot','drain','gas'];
  const fixtureKinds=new Set(Object.values(linkedKinds));
  const siteFlags=['panelConfirmed','riserConfirmed','supplyConfirmed','structureConfirmed'];
  const pendingKinds=['riser','panel','beam','site','concealed'];
  const nodeKinds=['junction','tee','elbow','valve'];
  const maximums={devices:1000,circuits:1000,runs:6000,nodes:6000,pending:6000};
  const amountDefaults=Object.freeze({strongWeak:300,waterPower:300,hotCold:150,gasPower:500});
  const num=(value,min,max,fallback)=>is(value,min,max) ? value : fallback;
  const cleanText=(value,max=240)=>typeof value==='string' ? value.trim().slice(0,max) : '';
  const identifiers=(value,cap=1000)=>Array.from(new Set(list(value,cap).filter(validId)));
  const xyz=({x,y,z})=>({x,y,z});
  const assignNum=(target,source,fields,min,max)=>{
    for (const key of fields) if (is(source?.[key],min,max)) target[key]=source[key];
  };
  const assignText=(target,source,fields,max=240)=>{
    for (const key of fields) if (cleanText(source?.[key],max)) target[key]=cleanText(source[key],max);
  };

  function roomType(room) {
    if (roomTypes.includes(room?.type)) return room.type;
    const name=room?.name || '';
    const patterns=[
      ['kitchen',/厨房|厨区|kitchen/i],['bathroom',/卫生间|卫浴|洗手间|客卫|主卫|浴室|bath|toilet/i],
      ['balcony',/阳台|balcony/i],['terrace',/露台|terrace/i],['bedroom',/卧|bedroom/i],
      ['dining',/餐厅|dining/i],['living',/客厅|起居|living/i],['hallway',/走廊|过道|玄关|hallway/i],
      ['storage',/储藏|杂物|储物|storage/i],['study',/书房|study/i],
    ];
    return patterns.find(([,pattern])=>pattern.test(name))?.[0] || 'other';
  }

  function settings(raw,report) {
    const saved=record(raw) ? raw : {};
    if (raw!==undefined && !record(raw)) report('水电参数格式无效');
    const supply=saved.supply || {};
    if (supply.phases!==undefined && supply.phases!==1 || supply.voltage!==undefined && supply.voltage!==220)
      report('本期水电供电仅支持单相 220 V');
    const defaults={};
    for (const [kind,value] of Object.entries(saved.defaults || {}))
      if (Object.hasOwn(kinds,kind) && is(value,0,30000)) defaults[kind]=value;
    const options={
      standard:'CN',supply:{phases:1,voltage:220,cosPhi:num(supply.cosPhi,.01,1,.9),mainBreakerA:num(supply.mainBreakerA,1,1000,63)},
      ceilingVoidMode:saved.ceilingVoidMode==='fixed' ? 'fixed' : 'derive',
      ceilingVoid:num(saved.ceilingVoid,0,30000,250),floorScreed:num(saved.floorScreed,0,30000,50),
      wallChase:{maxDepth:num(saved.wallChase?.maxDepth,0,40,40),maxHorizontal:num(saved.wallChase?.maxHorizontal,0,500,500)},
      clearances:Object.fromEntries(Object.entries(amountDefaults).map(([id,value])=>[id,num(saved.clearances?.[id],value,30000,value)])),
      defaults,
    };
    assignNum(options,saved,['reserveRate'],0,1);
    assignNum(options,saved,['inletPressureMPa','minimumPressureMPa'],0,10);
    assignNum(options,saved,['connectionAllowanceMm'],0,3000);
    assignNum(options,saved,['socketLimit'],1,10);
    assignNum(options,saved,['wetZoneDistance'],600,30000);
    assignNum(options,saved,['maxDrainHorizontal'],1,1e8);
    if (record(saved.minCableSection)) {
      options.minCableSection=Object.fromEntries(Object.entries(saved.minCableSection)
        .filter(([kind,value])=>circuitKinds.includes(kind) && is(value,.1,1000)));
    }
    if (record(saved.drainSlopes)) {
      options.drainSlopes=Object.fromEntries(Object.entries(saved.drainSlopes)
        .filter(([diameter,value])=>is(Number(diameter),1,2000) && is(value,0,1000)));
    }
    if (record(saved.site)) {
      options.site={};
      for (const key of siteFlags) if (typeof saved.site[key]==='boolean') options.site[key]=saved.site[key];
      assignText(options.site,saved.site,['reviewedBy','reviewedAt','notes'],240);
    }
    if (Array.isArray(saved.waivers)) {
      options.waivers=saved.waivers.slice(0,1000).filter(v=>validId(v?.code) && validId(v?.key) && cleanText(v.reason))
        .map(({code,key,reason})=>({code,key,reason:cleanText(reason)}));
    }
    if (record(saved.roomOverrides)) {
      options.roomOverrides=Object.fromEntries(Object.entries(saved.roomOverrides).filter(([room,value])=>validId(room) && record(value))
        .map(([room,value])=>{
          const adjusted={};
          assignNum(adjusted,value,['floorScreed','ceilingVoid'],0,30000);
          return [room,adjusted];
        }));
    }
    return options;
  }

  function records(raw,key,report,read) {
    const items=raw[key], used=new Set(), result=[];
    if (items!==undefined && (!Array.isArray(items) || items.length>maximums[key])) report('无效的水电列表：'+key);
    for (const item of list(items,maximums[key])) {
      if (!record(item) || !validId(item.id) || used.has(item.id)) { report('重复或无效的水电标识：'+key); continue; }
      used.add(item.id);
      const cleaned=read(item);
      if (cleaned) result.push(cleaned); else report('无效的水电数据：'+key+' / '+item.id);
    }
    return result;
  }

  function mountData(p) {
    if (!record(p)) return null;
    if (p.kind==='wall' && placement.wallId(p.hostId) && is(p.along,0,1e8) &&
        [1,-1].includes(p.side) && is(p.centerHeight,0,30000))
      return {kind:p.kind,hostId:p.hostId,along:p.along,side:p.side,centerHeight:p.centerHeight};
    if (p.kind==='ceiling' && validId(p.hostId) && (p.zoneId===undefined || validId(p.zoneId)))
      return {kind:p.kind,hostId:p.hostId,...(p.zoneId ? {zoneId:p.zoneId} : {})};
    if (p.kind==='floor' && validId(p.roomId) && is(p.x,-1e8,1e8) && is(p.y,-1e8,1e8))
      return {kind:p.kind,roomId:p.roomId,x:p.x,y:p.y};
    if (p.kind==='surface' && validId(p.hostId) && is(p.x,-1e8,1e8) && is(p.y,-1e8,1e8) && is(p.surfaceElevation,-30000,30000))
      return {kind:p.kind,hostId:p.hostId,x:p.x,y:p.y,surfaceElevation:p.surfaceElevation,rotation:num(p.rotation,-360,360,0)};
    return null;
  }

  function readPorts(value,report) {
    if (!Array.isArray(value) || value.length>32) { report('设备端口列表无效'); return []; }
    const ids=new Set();
    return value.flatMap(p=>{
      if (!volumePoint(p) || !validId(p.id) || ids.has(p.id) || !mediums.includes(p.medium)) {
        report('设备端口坐标、类别或标识无效'); return [];
      }
      ids.add(p.id);
      const port={id:p.id,medium:p.medium,...xyz(p)};
      assignNum(port,p,['diameter'],1,2000);
      if (typeof p.confirmed==='boolean') port.confirmed=p.confirmed;
      return [port];
    });
  }

  function readDevice(raw,report) {
    if (!Object.hasOwn(kinds,raw.kind)) return null;
    const entry=kinds[raw.kind];
    const device={id:raw.id,kind:raw.kind,system:entry.system,name:cleanText(raw.name,120) || entry.name,
      mount:raw.mount===undefined ? entry.mount : raw.mount,source:sourceKinds.includes(raw.source) ? raw.source : 'user'};
    if (!mountKinds.includes(device.mount) || raw.system!==undefined && raw.system!==entry.system) return null;
    if (raw.furnitureId!==undefined) {
      if (!validId(raw.furnitureId) || !fixtureKinds.has(raw.kind)) return null;
      device.furnitureId=raw.furnitureId;
      device.mount='ceiling';
    } else {
      if (!is(raw.x,-extents.coordinate,extents.coordinate) || !is(raw.y,-extents.coordinate,extents.coordinate) ||
          (raw.elevation!==undefined && !is(raw.elevation,0,extents.elevation))) return null;
      device.x=raw.x; device.y=raw.y; device.elevation=raw.elevation ?? entry.elevation;
      if (raw.placement!==undefined) {
        const p=mountData(raw.placement);
        if (!p || p.kind!==device.mount) return null;
        device.placement=p;
        if (p.kind==='wall') device.elevation=p.centerHeight;
      }
      if (validId(raw.hostId)) device.hostId=raw.hostId;
      if (validId(raw.roomId)) device.roomId=raw.roomId;
      if (['n','s','e','w'].includes(raw.face)) device.face=raw.face;
      assignNum(device,raw,['rot'],-360,360);
    }
    if (validId(raw.circuitId)) device.circuitId=raw.circuitId;
    if (raw.kind==='switch') {
      if (Array.isArray(raw.controls)) device.controls=identifiers(raw.controls);
      if (['single','double'].includes(raw.switchMode)) device.switchMode=raw.switchMode;
      if (validId(raw.pairedSwitchId)) device.pairedSwitchId=raw.pairedSwitchId;
    }
    if (record(raw.spec)) {
      const spec={};
      assignText(spec,raw.spec,['model','ip','controlMode'],120);
      assignNum(spec,raw.spec,['ratedA','ratedW','pressure','diameter'],0,1000000);
      for (const key of ['trap','flueConfirmed']) if (typeof raw.spec[key]==='boolean') spec[key]=raw.spec[key];
      if (Object.keys(spec).length) device.spec=spec;
    }
    if (raw.ports!==undefined) device.ports=readPorts(raw.ports,report);
    assignNum(device,raw,['loadW'],0,1000000);
    if (raw.pending===true) device.pending=true;
    if (raw.placementInvalid===true) device.placementInvalid=true;
    assignText(device,raw,['note']);
    return device;
  }

  function readCircuit(raw) {
    if (!circuitKinds.includes(raw.kind)) return null;
    const circuit={id:raw.id,kind:raw.kind,no:cleanText(raw.no,40) || raw.id,name:cleanText(raw.name,120) || raw.id,
      deviceIds:identifiers(raw.deviceIds),routeMode:routeModes.includes(raw.routeMode) ? raw.routeMode : 'wall',
      origin:raw.origin==='user' ? 'user' : 'auto'};
    if (raw.kind!=='weak') {
      const {breaker,cable,conduit}=raw;
      if (![breaker,cable,conduit].every(record) || ![1,2].includes(breaker.poles) ||
          !['B','C','D'].includes(breaker.curve) || !is(breaker.amp,1,1000) ||
          !['BV','BVR'].includes(cable.model) || !Number.isInteger(cable.cores) || !is(cable.cores,1,32) ||
          !is(cable.section,.1,1000) || !['PVC','JDG'].includes(conduit.material) || !is(conduit.diameter,1,2000)) return null;
      circuit.breaker={poles:breaker.poles,amp:breaker.amp,curve:breaker.curve,rcd:breaker.rcd===true};
      assignNum(circuit.breaker,breaker,['rcdMa'],1,1000);
      circuit.cable={model:cable.model,cores:cable.cores,section:cable.section,pe:cable.pe===true};
      assignNum(circuit.cable,cable,['ampacity','outerDiameter'],.1,1000);
      assignText(circuit.cable,cable,['basis']);
      circuit.conduit={material:conduit.material,diameter:conduit.diameter};
      assignNum(circuit.conduit,conduit,['innerDiameter','outerDiameter'],1,2000);
    }
    if (raw.stale===true) circuit.stale=true;
    if (record(raw.computed)) {
      circuit.computed={};
      assignNum(circuit.computed,raw.computed,['loadW','currentA','dropPercent'],0,10000000);
    }
    if (validId(raw.panelId)) circuit.panelId=raw.panelId;
    if (validId(raw.roomId)) circuit.roomId=raw.roomId;
    assignText(circuit,raw,['reason','basis']);
    return circuit;
  }

  function endpoint(raw,report) {
    if (raw===undefined) return undefined;
    if (!record(raw)) { report('管路端点无效'); return undefined; }
    const clean={};
    for (const key of ['deviceId','portId','nodeId','runId','stackId']) if (validId(raw[key])) clean[key]=raw[key];
    if (!(clean.deviceId || clean.nodeId || clean.runId || clean.stackId) || clean.portId && !(clean.deviceId || clean.stackId)) {
      report('管路端点缺少有效引用'); return undefined;
    }
    return clean;
  }

  function readRun(raw,report) {
    if (!runKinds.includes(raw.kind) || !Object.hasOwn(systems,raw.system) || !is(raw.diameter,1,2000) ||
        !Array.isArray(raw.nodes) || raw.nodes.length<2 || raw.nodes.length>1024 || !raw.nodes.every(volumePoint)) return null;
    if (!raw.nodes.some(p=>p.x!==raw.nodes[0].x || p.y!==raw.nodes[0].y || p.z!==raw.nodes[0].z)) return null;
    const run={id:raw.id,kind:raw.kind,system:raw.system,nodes:raw.nodes.map(xyz),diameter:raw.diameter,
      conductors:[],source:raw.source==='user' ? 'user' : 'auto'};
    if (validId(raw.circuitId)) run.circuitId=raw.circuitId;
    if (Array.isArray(raw.signals)) run.signals=identifiers(raw.signals);
    if (routeModes.includes(raw.routeMode)) run.routeMode=raw.routeMode;
    assignText(run,raw,['material','reason']);
    assignNum(run,raw,['innerDiameter','outerDiameter','slopePermille'],.01,2000);
    if (raw.conductors!==undefined && (!Array.isArray(raw.conductors) || raw.conductors.length>128)) report('管路导线列表无效');
    for (const c of list(raw.conductors,128)) {
      if (!validId(c?.circuitId) || !['L','N','PE','control'].includes(c.role) || !is(c.section,.1,1000)) {
        report('管路导线无效'); continue;
      }
      const conductor={circuitId:c.circuitId,role:c.role,section:c.section};
      assignNum(conductor,c,['outerDiameter'],.1,1000);
      assignText(conductor,c,['color','model'],40);
      if (validId(c.id)) conductor.id=c.id;
      if (validId(c.wireId)) conductor.wireId=c.wireId;
      run.conductors.push(conductor);
    }
    for (const key of ['from','to']) {
      const end=endpoint(raw[key],report);
      if (end) run[key]=end;
    }
    for (const key of ['pending','stale']) if (raw[key]===true) run[key]=true;
    return run;
  }

  function readNode(raw) {
    if (!volumePoint(raw) || !nodeKinds.includes(raw.kind)) return null;
    return {id:raw.id,kind:raw.kind,...xyz(raw),runIds:identifiers(raw.runIds,6000),
      ...(Object.hasOwn(systems,raw.system) ? {system:raw.system} : {})};
  }

  function readPending(raw) {
    const message=cleanText(raw.message,500);
    if (!message || !pendingKinds.includes(raw.kind)) return null;
    const pending={id:raw.id,kind:raw.kind,message};
    if (Array.isArray(raw.at) && raw.at.length===2 && raw.at.every(v=>is(v,-1e8,1e8))) pending.at=raw.at.slice();
    if (Array.isArray(raw.deviceIds)) pending.deviceIds=identifiers(raw.deviceIds);
    for (const key of ['resolved','blocksExport']) if (typeof raw[key]==='boolean') pending[key]=raw[key];
    if (validId(raw.runId)) pending.runId=raw.runId;
    for (const key of ['runIds','circuitIds']) if (Array.isArray(raw[key])) pending[key]=identifiers(raw[key],6000);
    assignText(pending,raw,['resolution','confirmedBy','confirmedAt']);
    return pending;
  }

  function syncLights(mep,furniture) {
    if (!Array.isArray(furniture)) return;
    const lights=new Map(furniture.filter(item=>item?.ceiling && validId(item.id) && Object.hasOwn(linkedKinds,item.type)).map(item=>[item.id,item]));
    const optedOut=new Set(mep.linkOptOut), attached=new Set();
    mep.devices=mep.devices.filter(device=>{
      if (!device.furnitureId) return true;
      const id=device.furnitureId;
      if (attached.has(id) || !lights.has(id) || optedOut.has(id)) return false;
      attached.add(id);
      device.kind=linkedKinds[lights.get(id).type];
      return true;
    });
    const used=new Set(mep.devices.map(device=>device.id));
    for (const [id,light] of lights) {
      if (attached.has(id) || optedOut.has(id)) continue;
      const key='mep-light-'+id.slice(0,100);
      let deviceId=key, suffix=1;
      while (used.has(deviceId)) deviceId=key+'-'+suffix++;
      used.add(deviceId);
      const kind=linkedKinds[light.type];
      mep.devices.push({id:deviceId,kind,system:'lighting',name:cleanText(light.name,120) || kinds[kind].name,
        mount:'ceiling',source:'legacy',furnitureId:id});
    }
  }

  function cleanReferences(mep,report) {
    const deviceMap=new Map(mep.devices.map(d=>[d.id,d])), circuitMap=new Map(mep.circuits.map(c=>[c.id,c]));
    for (const device of mep.devices) {
      if (device.circuitId && !circuitMap.has(device.circuitId)) delete device.circuitId;
      if (device.controls) device.controls=device.controls.filter(id=>id!==device.id && deviceMap.get(id)?.system==='lighting' && deviceMap.get(id).kind!=='switch');
      if (device.pairedSwitchId && deviceMap.get(device.pairedSwitchId)?.kind!=='switch') delete device.pairedSwitchId;
    }
    const claimed=new Map();
    for (const circuit of mep.circuits) {
      const declared=[...circuit.deviceIds,...mep.devices.filter(d=>d.circuitId===circuit.id).map(d=>d.id)];
      circuit.deviceIds=[...new Set(declared)].filter(id=>{
        const device=deviceMap.get(id);
        if (!device) { circuit.stale=true; return false; }
        if (device.circuitId && device.circuitId!==circuit.id || claimed.has(id) && claimed.get(id)!==circuit.id) {
          report('点位不能同时属于多个回路：'+id);
          return false;
        }
        claimed.set(id,circuit.id); device.circuitId=circuit.id; return true;
      });
    }
    const runIds=new Set(mep.runs.map(run=>run.id)), nodeIds=new Set(mep.nodes.map(node=>node.id));
    for (const run of mep.runs) {
      const invalidEnd=end=>end &&
        (end.deviceId && (!deviceMap.has(end.deviceId) || end.portId && !ports(deviceMap.get(end.deviceId)).some(p=>p.id===end.portId)) ||
          end.stackId && !deviceMap.has(end.stackId) || end.runId && (!runIds.has(end.runId) || end.runId===run.id) ||
          end.nodeId && !nodeIds.has(end.nodeId));
      if (invalidEnd(run.from) || invalidEnd(run.to) || run.circuitId && !circuitMap.has(run.circuitId) ||
          run.conductors.some(c=>!circuitMap.has(c.circuitId)) || run.signals?.some(id=>!deviceMap.has(id))) {
        run.stale=true; run.pending=true;
      }
    }
    for (const node of mep.nodes) node.runIds=node.runIds.filter(id=>runIds.has(id));
    for (const pending of mep.pending) {
      if (pending.deviceIds) pending.deviceIds=pending.deviceIds.filter(id=>deviceMap.has(id));
      if (pending.runIds) pending.runIds=pending.runIds.filter(id=>runIds.has(id));
      if (pending.circuitIds) pending.circuitIds=pending.circuitIds.filter(id=>circuitMap.has(id));
    }
  }

  function normalizeData(input,plan,state,report) {
    const raw=record(input) && (input.version===undefined || input.version===1) ? input : {};
    if (input!==undefined && raw!==input) report('水电数据版本或格式无效');
    let mep={
      version:1,settings:settings(raw.settings,report),
      devices:records(raw,'devices',report,value=>readDevice(value,report)),
      circuits:records(raw,'circuits',report,readCircuit),
      runs:records(raw,'runs',report,value=>readRun(value,report)),
      nodes:records(raw,'nodes',report,readNode),
      pending:records(raw,'pending',report,readPending),
      linkOptOut:identifiers(raw.linkOptOut),
    };
    if (record(raw.prices)) mep.prices=Object.fromEntries(Object.entries(raw.prices).filter(([key,value])=>validId(key) && is(value,0,1e8)));
    syncLights(mep,state.furniture);
    if (plan) mep=placement.resolveAll(plan,mep,state);
    cleanReferences(mep,report);
    return mep;
  }

  const normalize=(input,plan,state={})=>normalizeData(input,plan,state,()=>{});
  const validate=(input,plan,state={})=>normalizeData(input,plan,state,message=>{throw new Error(message);});
  const ports=device=>device?.ports || kinds[device?.kind]?.ports || [];
  function portPosition(device,id) {
    const port=ports(device).find(p=>p.id===id);
    if (!port || ![device.x,device.y,device.elevation].every(Number.isFinite)) return null;
    const rotation=(device.rot || 0)*Math.PI/180, c=Math.cos(rotation), s=Math.sin(rotation);
    return {x:device.x+port.x*c-port.y*s,y:device.y+port.x*s+port.y*c,z:device.elevation+port.z};
  }
  function projectedDevices(mep,plan,state={}) {
    if (!mep) return [];
    return mep.devices.flatMap(device=>{
      const projected=placement.resolveDevice(plan,state,device);
      if (projected) return [projected];
      return device.furnitureId ? [] : [{...device,pending:true,placementInvalid:true}];
    });
  }

  function lengths(run) {
    const result={total:0,horizontal:0,vertical:0};
    for (let i=1;i<run.nodes.length;i++) {
      const a=run.nodes[i-1], b=run.nodes[i], horizontal=Math.hypot(b.x-a.x,b.y-a.y), vertical=Math.abs(b.z-a.z);
      result.total+=Math.hypot(horizontal,vertical);
      result.horizontal+=horizontal;
      result.vertical+=vertical;
    }
    return result;
  }

  const signature=value=>JSON.stringify(value);
  const geometry=plan=>[plan?.walls,plan?.wins,plan?.windowHeights,plan?.doors,plan?.slides,plan?.rooms];
  const equipment=device=>device && [device.x,device.y,device.elevation,device.placement,device.kind,device.system,device.ports,device.spec,device.loadW,device.controls,device.switchMode,device.pairedSwitchId];
  // Only footprints in contact with the finished floor can obstruct a floor route.
  function floorFurniture(list) {
    return (list || []).filter(f=>{
      if (!f || f.ceiling || ![f.cx,f.cy,f.w,f.d,f.rot ?? 0].every(Number.isFinite) || f.w<=0 || f.d<=0) return false;
      const base = f.baseElevation ?? (f.placement ? 0 : globalThis.InteriorFurnitureHeight?.defaults(f).base);
      return !Number.isFinite(base) || base<=0;
    });
  }
  const furnitureGeometry=list=>floorFurniture(list).map(f=>[f.cx,f.cy,f.w,f.d,f.rot ?? 0]).sort();
  const ceilingGeometry=scene=>[scene?.baseHeight,Object.entries(scene?.rooms || {}).map(([id,room])=>[id,room.baseHeight,
    (room.zones || []).map(zone=>[zone.id,zone.poly,zone.arcs,zone.holes,zone.drop])])];
  const routeGeometry=(plan,state,settings)=>[geometry(plan),ceilingGeometry(state.ceiling),state.demolished,
    furnitureGeometry(state.furniture),settings.ceilingVoidMode,settings.ceilingVoid,settings.floorScreed,settings.roomOverrides,settings.clearances,settings.wallChase,settings.drainSlopes];
  function reconcile(before,plan,state) {
    if (typeof before==='string') before=JSON.parse(before);
    const oldState=before?.state;
    const saved=state.mep;
    if (!oldState?.mep || !saved) return normalize(saved,plan,state);
    const old=oldState.mep, oldLinks=old.devices.filter(d=>d.furnitureId), newLinks=new Set(saved.devices.map(d=>d.furnitureId));
    const linkOptOut=[...new Set([...(saved.linkOptOut || []),...oldLinks.filter(d=>!newLinks.has(d.furnitureId) &&
      state.furniture?.some(f=>f.id===d.furnitureId)).map(d=>d.furnitureId)])];
    const mep=normalize({...saved,linkOptOut},plan,state);
    const previous=new Map(projectedDevices(old,before.plan,oldState).map(d=>[d.id,d]));
    const current=new Map(projectedDevices(mep,plan,state).map(d=>[d.id,d]));
    const changed=new Set([...new Set([...previous.keys(),...current.keys()])].filter(id=>signature(equipment(previous.get(id)))!==signature(equipment(current.get(id)))));
    const obstaclesChanged=signature(routeGeometry(before.plan,oldState,old.settings))!==signature(routeGeometry(plan,state,mep.settings));
    const changedKind=kind=>[...changed].some(id=>previous.get(id)?.kind===kind || current.get(id)?.kind===kind);
    const panelChanged=changedKind('panel'), riserChanged=changedKind('stack');
    const supplyChanged=signature(old.settings.supply)!==signature(mep.settings.supply);
    if (mep.settings.site) {
      const site=mep.settings.site, priorSite=old.settings.site;
      if (priorSite?.structureConfirmed && obstaclesChanged) site.structureConfirmed=false;
      if (priorSite?.panelConfirmed && panelChanged) site.panelConfirmed=false;
      if (priorSite?.riserConfirmed && riserChanged) site.riserConfirmed=false;
      if (priorSite?.supplyConfirmed && (panelChanged || supplyChanged)) site.supplyConfirmed=false;
    }
    const oldCircuits=new Map(old.circuits.map(c=>[c.id,c]));
    const staleCircuits=new Set();
    for (const circuit of mep.circuits) {
      const previous=oldCircuits.get(circuit.id);
      if (previous && (circuit.deviceIds.some(id=>changed.has(id)) || previous.deviceIds.some(id=>changed.has(id)))) circuit.stale=true;
      if (circuit.stale || previous && signature([previous.routeMode,previous.deviceIds,previous.cable,previous.conduit,previous.panelId])!==
          signature([circuit.routeMode,circuit.deviceIds,circuit.cable,circuit.conduit,circuit.panelId])) staleCircuits.add(circuit.id);
    }
    const oldRuns=new Map(old.runs.map(r=>[r.id,r]));
    const invalid=new Set();
    const endpointMoved=end=>end && (changed.has(end.deviceId) || changed.has(end.stackId) || invalid.has(end.runId));
    for (const run of mep.runs) {
      const previous=oldRuns.get(run.id);
      if (previous && (run.stale || signature(previous.nodes)===signature(run.nodes) &&
          (obstaclesChanged || endpointMoved(run.from) || endpointMoved(run.to) || staleCircuits.has(run.circuitId)))) invalid.add(run.id);
    }
    const affectedNodes=new Set(mep.runs.filter(run=>invalid.has(run.id)).flatMap(run=>[run.from?.nodeId,run.to?.nodeId]).filter(Boolean));
    let count;
    do {
      count=invalid.size;
      for (const run of mep.runs) {
        if (invalid.has(run.id) || !oldRuns.has(run.id)) continue;
        if ([run.from,run.to].some(end=>end && (endpointMoved(end) || affectedNodes.has(end.nodeId)))) {
          invalid.add(run.id);
          if (run.from?.nodeId) affectedNodes.add(run.from.nodeId);
          if (run.to?.nodeId) affectedNodes.add(run.to.nodeId);
        }
      }
    } while (invalid.size!==count);
    for (const run of mep.runs) if (invalid.has(run.id)) { run.stale=true; run.pending=true; }
    for (const p of mep.pending) {
      const previouslyResolved=old.pending.some(item=>item.id===p.id && item.resolved);
      if (!p.resolved || !previouslyResolved) continue;
      if (invalid.has(p.runId) || p.runIds?.some(id=>invalid.has(id)) || p.deviceIds?.some(id=>changed.has(id)) ||
          obstaclesChanged && ['beam','concealed'].includes(p.kind) ||
          panelChanged && p.kind==='panel' || riserChanged && p.kind==='riser') p.resolved=false;
    }
    return mep;
  }

  const model=Object.freeze({normalize,validate,projectedDevices,ports,portPosition,roomType,lengths,reconcile,floorFurniture});
  globalThis.MepModel=model;
  if (globalThis.App) globalThis.App.mepModel=model;
})();
