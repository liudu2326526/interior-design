/* 水电校核。浏览器面板与服务端出图共用同一套只读规则。 */
(() => {
  'use strict';

  const RESIDENTIAL = {
    label: 'GB 55038-2025 §7.4',
    url: 'https://www.beijing.gov.cn/zhengce/zhengcefagui/202604/W020260402394649987660.pdf#page=141',
  };
  const CONDUIT = {
    label: 'GB 55024-2022 §6.1.2',
    url: 'https://jw.shenyang.gov.cn/zwgk/fdzdgknr/bmwj/202401/P020240619027348386057.pdf#page=62',
  };
  const DRAIN_SLOPE = {
    label: 'GB 55020-2021 §8.2.2',
    url: 'https://www.shanwei.gov.cn/attachment/0/61/61040/1050585.pdf#page=98',
  };
  const TRAP = {
    label: 'GB 55020-2021 §4.2.1',
    url: 'https://www.hengqin.gov.cn/attachment/0/410/410529/3820105.pdf#page=106',
  };
  const SUPPLY = {
    label: '《供电营业规则》第七条',
    url: 'https://zfxxgk.ndrc.gov.cn/wap/iteminfo.jsp?id=20347',
  };
  const PROTECTION = {
    label:'GB 50054-2011 §6.3 · 按实际敷设条件核对',
    url:'https://jsj.yueyang.gov.cn/uploadfiles/201901/20190118094941987.pdf#page=84',
  };
  const PROJECT = {label:'本项目水电设计规则 · 实测和经确认的项目参数优先'};
  const CONSTRAINTS = {label:'本项目图纸及现场可施工空间确认值'};
  const ELECTRIC = new Set(['power', 'lighting']);
  const WATER = new Set(['supplyCold', 'supplyHot', 'drain']);
  const SOCKETS = new Set(['socket', 'socket16', 'socketKitchen', 'socketWater', 'floorSocket',
    'acWall', 'acFloor', 'heaterSocket']);
  const COLD_SOURCES = new Set(['waterMeter', 'mainValve']);
  const HOT_SOURCES = new Set(['heaterGas', 'heaterElec']);
  const WATER_MEDIUM = {supplyCold:'cold',supplyHot:'hot',drain:'drain',gas:'gas'};
  const DRAIN_OUTLETS = new Set(['floorDrain', 'washerDrain', 'basinDrain', 'sinkDrain',
    'toiletTrap', 'showerDrain']);
  const DRAIN_DEFAULTS = new Map([[50, 25], [75, 15], [110, 12]]);
  const CIRCUIT_MINIMUM = {
    lighting:1.5, socketGeneral:2.5, kitchen:4, bathroom:4, ac:2.5, waterHeater:4, floorHeat:4,
  };
  const asList = value => Array.isArray(value) ? value : [];
  const number = Number.isFinite;
  const positive = value => number(value) && value > 0;
  const midpoint = (a, b) => [(a.x + b.x) / 2, (a.y + b.y) / 2];
  const point = d => number(d?.x) && number(d?.y) ? [d.x, d.y] : undefined;
  const point3 = d => point(d) && number(d.z);
  const linearLength = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const length = (a, b) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  const within = (a, b) => point3(a) && point3(b) && length(a,b) <= 1;
  const knownNumber = (candidate, fallback) => positive(candidate) ? candidate : fallback;

  function normalizeSettings(input = {}) {
    const supply = input.supply || {};
    return {
      ...input,
      supply:{...supply, phases:1, voltage:220,
        cosPhi:positive(supply.cosPhi) && supply.cosPhi <= 1 ? supply.cosPhi : .9,
        mainBreakerA:knownNumber(supply.mainBreakerA, 63)},
      clearances:{...input.clearances, strongWeak:Math.max(300,knownNumber(input.clearances?.strongWeak,300)),
        waterPower:Math.max(300,knownNumber(input.clearances?.waterPower,300)),
        hotCold:Math.max(150,knownNumber(input.clearances?.hotCold,150)),
        gasPower:Math.max(500,knownNumber(input.clearances?.gasPower,500))},
      socketLimit:Math.max(1, Math.min(10, Math.floor(knownNumber(input.socketLimit,10)))),
      wetZoneDistance:Math.max(600, knownNumber(input.wetZoneDistance,600)),
      floorScreed:number(input.floorScreed) && input.floorScreed>=0 ? input.floorScreed : 50,
      roomOverrides:input.roomOverrides || {},
      site:input.site || {},
    };
  }

  const definitions = {
    'E-DEVICE-NO-CIRCUIT':['error','设备未分配回路',PROJECT],
    'E-LIGHT-SOCKET-SHARED':['error','照明和插座共用回路',RESIDENTIAL],
    'E-WET-ROOM-RCD':['error','卫生间插座缺少合适的漏保',RESIDENTIAL],
    'E-SOCKET-RCD':['error','插座回路缺少合适的漏保',RESIDENTIAL],
    'E-KITCHEN-SEPARATE':['error','厨房插座回路未独立',RESIDENTIAL],
    'E-BATH-SEPARATE':['error','卫生间插座回路未独立',PROJECT],
    'E-AC-SEPARATE':['error','空调回路未独立',RESIDENTIAL],
    'E-HEATER-SEPARATE':['error','电热水器回路未独立',RESIDENTIAL],
    'E-HIGH-LOAD-SEPARATE':['error','大功率设备回路未独立',RESIDENTIAL],
    'E-SOCKET-COUNT':['error','回路插座位过多',PROJECT],
    'E-BREAKER-MISMATCH':['error','断路器额定电流超过敷设载流量',PROTECTION],
    'E-CABLE-UNDERSIZE':['error','导线截面低于项目下限',PROJECT],
    'E-CONDUIT-FILL':['error','导管填充超过 40%',CONDUIT],
    'E-LOAD-OVER':['error','回路电流超过保护器额定电流',PROTECTION],
    'E-HEIGHT':['warn','安装高度需复核',PROJECT],
    'E-WET-ZONE-SOCKET':['error','插座位于淋浴设备预留防护区',PROJECT],
    'E-DOOR-SWITCH':['warn','开关距门洞需复核',PROJECT],
    'E-WALL-PENETRATION':['error','管线穿越受限墙体',CONSTRAINTS],
    'E-CHASE-DEPTH':['error','开槽超出项目限制',CONSTRAINTS],
    'E-CEILING-VOID':['error','走顶管线净空不足',CONSTRAINTS],
    'E-STRONG-WEAK':['error','强弱电平行间距不足',PROJECT],
    'E-WATER-POWER':['error','水管与电管间距不足',PROJECT],
    'E-GAS-CLEARANCE':['error','燃气点位与电气间距不足',PROJECT],
    'E-PANEL-POSITION':['warn','配电箱操作空间需复核',PROJECT],
    'E-OUTSIDE-ROOM':['error','点位不在可用房间或墙面',CONSTRAINTS],
    'E-CIRCUIT-EMPTY':['warn','回路没有成员',PROJECT],
    'E-DOOR-HEAD':['error','管线标高超出门洞范围',CONSTRAINTS],
    'E-CEILING-ZONE':['error','走顶管线超出吊顶分区',CONSTRAINTS],
    'E-OFFICIAL-PENDING':['error','正式出图的现场或设计条件未确认',PROJECT],
    'E-ROUTE-DISCONNECTED':['error','管线端点与设备端口或节点脱开',CONSTRAINTS],
    'E-ROUTE-DUPLICATE':['error','存在重复物理管段',PROJECT],
    'E-CIRCUIT-CONDUIT':['error','回路配线与管段规格不一致',PROJECT],
    'E-CONTROL-TOPOLOGY':['error','开关控制关系与照明回路不一致',PROJECT],
    'I-LIGHTING-UNCONNECTED':['info','灯具接线尚未连通',PROJECT],
    'W-STACK-PENDING':['info','排水立管待现场确认',CONSTRAINTS],
    'W-DRAIN-SLOPE':['error','排水横段低于设计坡度',DRAIN_SLOPE],
    'W-DRAIN-LENGTH':['warn','排水横管较长，需核对净空与通气',PROJECT],
    'W-TRAP':['error','生活排水口缺水封或存水弯',TRAP],
    'W-FLOOR-DRAIN':['error','所设计的卫生间缺少地漏',PROJECT],
    'W-SUPPLY-PRESSURE':['warn','估算末端水压偏低',PROJECT],
    'W-HOT-COLD':['warn','冷热水管间距需要复核',PROJECT],
    'W-FLOOR-THICKNESS':['error','排水段超出找平层',CONSTRAINTS],
    'W-WET-WALL':['info','穿越防水围护位置待确认',CONSTRAINTS],
    'W-HEATER-GAS':['warn','燃气热水器排烟与安装条件待确认',CONSTRAINTS],
    'W-MAIN-VALVE':['warn','给水系统缺入户总阀点位',PROJECT],
    'W-DRAIN-BACKFALL':['error','排水横段平坡或倒坡',DRAIN_SLOPE],
    'I-ESTIMATE':['info','算量中的暂定值',PROJECT],
    'I-PENDING':['info','存在待现场或专业确认项',PROJECT],
    'I-ROOM-TYPE-UNKNOWN':['info','房间类型待确认',PROJECT],
  };

  function findingKey(code, groups) {
    // The stored key stays short even for findings that reference a whole circuit.
    let hash=2166136261;
    for (const char of JSON.stringify(groups)) hash=Math.imul(hash^char.codePointAt(0),16777619);
    return code+'-'+(hash>>>0).toString(36);
  }

  function buildFinding(code, details) {
    const [severity, title, source] = definitions[code] || ['info', code, PROJECT];
    const {at, ids, ...values} = details || {};
    const deviceIds = [...new Set(asList(values.deviceIds))].sort();
    const runIds = [...new Set(asList(values.runIds))].sort();
    const circuitIds = [...new Set(asList(values.circuitIds))].sort();
    const roomIds = [...new Set(asList(values.roomIds))].sort();
    const key = findingKey(code,[deviceIds,runIds,circuitIds,roomIds,asList(ids)]);
    return {
      key, code, severity, title, message:title, basis:source.label,
      ...(source.url ? {sourceUrl:source.url} : {}), ...values,
      deviceIds, runIds, circuitIds, roomIds,
      objectIds:[...deviceIds, ...runIds, ...circuitIds, ...roomIds],
      ...(Array.isArray(at) && at.length === 2 && at.every(number) ? {at} : {}),
    };
  }

  function polygonIncludes(poly, x, y) {
    if (poly.length < 3) return false;
    if (globalThis.CeilingModel?.pointIn) return globalThis.CeilingModel.pointIn(poly,[x,y]);
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [ax, ay] = poly[i], [bx, by] = poly[j];
      const cross = (x - ax) * (by - ay) - (y - ay) * (bx - ax);
      if (Math.abs(cross) <= 1e-6 && x >= Math.min(ax,bx) && x <= Math.max(ax,bx) &&
          y >= Math.min(ay,by) && y <= Math.max(ay,by)) return true;
      if ((ay > y) !== (by > y) && x < ax + (y - ay) * (bx - ax) / (by - ay)) inside = !inside;
    }
    return inside;
  }

  function roomType(room) {
    if (!room) return undefined;
    const type = globalThis.MepModel?.roomType?.(room);
    if (type) return type;
    if (room.type) return room.type;
    const name = room.name || '';
    if (/厨/.test(name)) return 'kitchen';
    if (/卫|浴|厕/.test(name)) return 'bathroom';
    return undefined;
  }

  function rectangleDistance(furniture, p) {
    const angle = (furniture.rot || 0) * Math.PI/180;
    const dx = p.x - furniture.cx, dy = p.y - furniture.cy;
    const x = Math.cos(angle)*dx + Math.sin(angle)*dy;
    const y = -Math.sin(angle)*dx + Math.cos(angle)*dy;
    return Math.hypot(Math.max(0, Math.abs(x)-furniture.w/2),
      Math.max(0, Math.abs(y)-furniture.d/2));
  }

  function buildContext(input, plan, state) {
    const mep = input || {};
    const devices = Array.isArray(mep.devices) ?
      globalThis.MepModel?.projectedDevices?.(mep,plan,state) || mep.devices : [];
    const rooms = asList(plan?.rooms);
    const roomPolys = rooms.map(room=>[room,globalThis.CeilingModel?.outline?.(room) || asList(room.poly)]);
    const findRoom = (x,y) => roomPolys.find(([,p])=>polygonIncludes(p,x,y))?.[0];
    const settings = normalizeSettings(mep.settings);
    const roomById = new Map(rooms.map(r=>[r.id,r]));
    const roomsByDevice = new Map(devices.map(d=>[d.id,roomById.get(d.roomId || d.placement?.roomId ||
      (d.mount==='ceiling' && d.placement?.hostId)) || findRoom(d.x,d.y)]));
    const circuits = asList(mep.circuits), runs = asList(mep.runs);
    const nodes = new Map(asList(mep.nodes).map(n=>[n.id,n]));
    const byId = new Map(devices.map(device=>[device.id,device]));
    const circuitsByDevice = new Map(), circuitsById = new Map(circuits.map(c=>[c.id,c]));
    for (const circuit of circuits) {
      for (const id of asList(circuit.deviceIds)) {
        const group = circuitsByDevice.get(id) || [];
        group.push(circuit);
        circuitsByDevice.set(id,group);
      }
    }
    const portsByDevice = new Map(devices.map(d=>[d.id,new Map(
      (globalThis.MepModel?.ports?.(d) || asList(d.ports)).map(port=>[port.id,port]))]));
    return {mep,plan,state,settings,rooms,roomPolys,findRoom,roomsByDevice,devices,circuits,runs,nodes,byId,
      circuitsByDevice,circuitsById,portsByDevice,furniture:asList(state?.furniture)};
  }

  function circuitFindings(ctx, add) {
    const {circuits, byId, roomsByDevice, settings} = ctx;
    for (const circuit of circuits) {
      const members = asList(circuit.deviceIds).map(id=>byId.get(id)).filter(Boolean);
      const sockets = members.filter(d=>SOCKETS.has(d.kind));
      const kinds = new Set(members.map(d=>d.system));
      const loc = {deviceIds:members.map(d=>d.id), circuitIds:[circuit.id], at:point(members[0])};
      const report = (code,message) => add(code,{...loc,message});
      const pending = (id,message) => add('I-PENDING',{...loc,ids:[id],message,blocking:true});
      if (!members.length) report('E-CIRCUIT-EMPTY','这个回路还没有设备。');
      if (circuit.stale) pending('stale','回路成员或位置有改动，需重新核对回路。');
      if (circuit.kind === 'weak') {
        if ([...kinds].some(system=>system!=='weak')) report('E-DEVICE-NO-CIRCUIT','弱电回路含有非弱电设备。');
        continue;
      }
      if (kinds.has('weak')) report('E-DEVICE-NO-CIRCUIT','供电回路含有弱电设备。');
      if ((kinds.has('lighting') || circuit.kind==='lighting') && sockets.length) {
        report('E-LIGHT-SOCKET-SHARED','照明与插座需各自分路。');
      }
      if (sockets.length && !(circuit.breaker?.rcd === true && positive(circuit.breaker.rcdMa) && circuit.breaker.rcdMa<=30)) {
        const wet = sockets.some(d=>roomType(roomsByDevice.get(d.id))==='bathroom' || d.kind==='socketWater');
        report(wet?'E-WET-ROOM-RCD':'E-SOCKET-RCD','插座回路需核对不大于 30 mA 的剩余电流保护。');
      }
      const kitchenSockets = sockets.filter(d=>d.kind==='socketKitchen' || roomType(roomsByDevice.get(d.id))==='kitchen');
      if (kitchenSockets.length && circuit.kind!=='ac' && circuit.kind!=='waterHeater' &&
          (circuit.kind!=='kitchen' || kitchenSockets.length!==members.length)) {
        report('E-KITCHEN-SEPARATE','厨房插座与其他用途插座混编。');
      }
      const bathSockets = sockets.filter(d=>d.kind==='socketWater' || roomType(roomsByDevice.get(d.id))==='bathroom');
      if (bathSockets.length && circuit.kind!=='waterHeater' && circuit.kind!=='ac' &&
          (circuit.kind!=='bathroom' || bathSockets.length!==members.length)) {
        report('E-BATH-SEPARATE','卫生间插座与其他用途插座混编。');
      }
      if (members.some(d=>d.kind==='acWall' || d.kind==='acFloor') &&
          (circuit.kind!=='ac' || members.length!==1)) report('E-AC-SEPARATE','每台空调需有独立回路。');
      if (members.some(d=>d.kind==='heaterSocket') &&
          (circuit.kind!=='waterHeater' || members.length!==1)) {
        report('E-HEATER-SEPARATE','电热水器插座需有独立回路。');
      }
      if (members.length>1 && members.some(d=>d.kind==='floorHeatPanel' || (d.loadW ?? d.spec?.ratedW)>=2000)) {
        report('E-HIGH-LOAD-SEPARATE','大功率设备或地暖电源需核对独立回路。');
      }
      if (sockets.length>settings.socketLimit) {
        report('E-SOCKET-COUNT',`本回路有 ${sockets.length} 个插座位，项目上限为 ${settings.socketLimit} 个。`);
      }
      const minSection = Math.max(CIRCUIT_MINIMUM[circuit.kind] || 0,
        positive(settings.minCableSection?.[circuit.kind]) ? settings.minCableSection[circuit.kind] : 0);
      if (minSection && (!positive(circuit.cable?.section) || circuit.cable.section<minSection)) {
        report('E-CABLE-UNDERSIZE',`导线截面低于本项目回路下限 ${minSection} mm²。`);
      }
      const amp = circuit.breaker?.amp, ampacity = circuit.cable?.ampacity;
      if (!positive(amp) || !positive(ampacity)) {
        pending('protection','补录断路器额定值及实际敷设条件下的导线载流量。');
      } else if (amp>ampacity) {
        report('E-BREAKER-MISMATCH',`断路器 ${amp} A 超过已录入的允许载流量 ${ampacity} A。`);
      } else if (!(circuit.cable?.basis || circuit.cable?.ampacityBasis)) {
        pending('ampacity-basis','补录用于核对允许载流量的敷设和修正条件。');
      }
      const consumers = members.filter(d=>d.kind!=='switch');
      const loads = consumers.map(d=>d.loadW ?? d.spec?.ratedW);
      if (loads.some(w=>!number(w) || w<0)) pending('load','部分用电设备的设计负荷待核对。');
      const load = loads.reduce((sum,w)=>sum+(number(w) && w>0 ? w : 0),0);
      const current = load/(settings.supply.voltage*settings.supply.cosPhi);
      if (positive(amp) && current>amp+1e-6) {
        report('E-LOAD-OVER',`按已录入负荷计算 ${current.toFixed(2)} A，超过保护器额定 ${amp} A。`);
      }
    }
  }

  function deviceFindings(ctx,add) {
    const {devices,roomsByDevice,settings,circuitsByDevice,plan,state,furniture,portsByDevice,byId} = ctx;
    const demol = new Set(asList(state?.demolished));
    const activeWalls = new Set(Object.entries(plan?.wallMountIds || {}).filter(([key])=>!demol.has(key)).map(([,id])=>id));
    const gas = devices.filter(d=>d.system==='gas');
    const supply = devices.filter(d=>d.system==='supplyCold' || d.system==='supplyHot');
    for (const d of devices) {
      const room = roomsByDevice.get(d.id), type = roomType(room);
      const here = {deviceIds:[d.id],at:point(d),...(room ? {roomIds:[room.id]} : {})};
      const report = (code,message,extra)=>add(code,{...here,message,...extra});
      if (d.pending) report('I-PENDING','设备的位置、标高或宿主待确认。',{ids:['device'],blocking:true});
      if (d.placementInvalid || (!room && !activeWalls.has(d.placement?.hostId || d.hostId) && point(d))) {
        report('E-OUTSIDE-ROOM','点位所在房间或墙面无效。');
      } else if (room && (!type || type==='other') && ELECTRIC.has(d.system) && d.kind!=='panel') {
        report('I-ROOM-TYPE-UNKNOWN','请确认该房间的用途，便于校核专用回路。');
      }
      const circuit = circuitsByDevice.get(d.id) || [];
      if ((ELECTRIC.has(d.system) || d.system==='weak') && d.kind!=='panel' && d.kind!=='weakPanel' &&
        (circuit.length!==1 || (circuit[0].kind==='weak')!==(d.system==='weak') ||
          (d.circuitId && d.circuitId!==circuit[0].id))) {
        report('E-DEVICE-NO-CIRCUIT','设备需要一条与所属系统一致的回路或弱电连接。');
      }
      const elevation = d.elevation ?? d.placement?.centerHeight;
      const suggested = settings.defaults?.[d.kind] ?? globalThis.MepCatalog?.devices?.[d.kind]?.elevation;
      if (d.kind!=='stack' && number(elevation) && (elevation<0 ||
          (d.mount==='wall' && (elevation>3000 || (number(suggested) && Math.abs(elevation-suggested)>600))))) {
        report('E-HEIGHT','安装中心标高偏离常用范围，请核对现场尺寸。');
      }
      if (SOCKETS.has(d.kind) && type==='bathroom') {
        const showers = furniture.filter(f=>(f.type==='shower' || f.type==='bathtub') &&
          ctx.findRoom(f.cx,f.cy)?.id===room?.id);
        if (showers.some(f=>rectangleDistance(f,d)<settings.wetZoneDistance)) {
          report('E-WET-ZONE-SOCKET','与已布置的淋浴设备距离低于项目防护区设定。');
        } else if (!showers.length) {
          report('I-PENDING','未记录卫生间淋浴范围，现有插座位置需按实际湿区确认。',
            {ids:['wet-zone'],blocking:true});
        }
      }
      if (d.kind==='switch') {
        const controls=asList(d.controls);
        const candidates=controls.map(id=>byId.get(id));
        if (candidates.some(target=>!target || target.kind==='switch' || target.system!=='lighting' ||
            !circuit[0] || !asList(circuit[0].deviceIds).includes(target.id))) {
          report('E-CONTROL-TOPOLOGY','被控灯具需要与开关在同一照明回路。');
        }
        if (!controls.length) report('I-PENDING','请补充开关对应的灯具或预留用途。',
          {ids:['unbound-switch'],blocking:true});
        if (d.switchMode==='double') {
          const paired=byId.get(d.pairedSwitchId);
          if (paired?.pairedSwitchId!==d.id || paired.switchMode!=='double' ||
              paired.controls?.length!==controls.length || !controls.every(id=>paired.controls.includes(id))) {
            report('E-CONTROL-TOPOLOGY','双控开关需要互相关联，并控制同一组灯具。');
          }
        }
        const distances = [...asList(plan?.doors),...asList(plan?.slides)].map(opening=>opening.rect)
          .filter(rect=>Array.isArray(rect) && rect.length>=4).map(([x0,y0,x1,y1])=>
            Math.hypot(Math.max(0,x0-d.x,d.x-x1),Math.max(0,y0-d.y,d.y-y1)));
        const nearest = Math.min(...distances);
        if (number(nearest) && (nearest<50 || nearest>600)) {
          report('E-DOOR-SWITCH',`开关距最近门洞平面约 ${Math.round(nearest)} mm，请核对使用动线。`);
        }
      }
      if (d.kind==='panel' && furniture.some(f=>[f.cx,f.cy,f.w,f.d].every(number) &&
          f.type!=='rug' && (!room || ctx.findRoom(f.cx,f.cy)?.id===room.id) && rectangleDistance(f,d)<300)) {
        report('E-PANEL-POSITION','配电箱附近存在家具，请预留开启和检修空间。');
      }
      if (ELECTRIC.has(d.system) && point(d)) {
        for (const g of gas) {
          if (point(g) && Math.hypot(d.x-g.x,d.y-g.y,(elevation || 0)-(g.elevation || 0))<settings.clearances.gasPower) {
            report('E-GAS-CLEARANCE','电气点位与已标注燃气点位距离小于项目预留值。',{
              deviceIds:[d.id,g.id],
            });
          }
        }
      }
      if (DRAIN_OUTLETS.has(d.kind)) {
        if (d.spec?.trap===false) report('W-TRAP','该器具或地漏的排水口需要明确水封或存水弯。');
        if (d.spec?.trap!==true && d.spec?.trap!==false) {
          report('I-PENDING','以器具样本或现场记录核实自带水封或外接存水弯。',
            {ids:['trap'],blocking:true});
        }
      }
      if (d.kind==='stack' && (d.pending || !settings.site.riserConfirmed ||
          ![...portsByDevice.get(d.id).values()].some(p=>p.medium==='drain' && p.confirmed))) {
        report('W-STACK-PENDING','请确认立管位置和实际接入标高。',{blocking:true});
      }
      if (d.kind==='heaterGas' && !(d.spec?.flueConfirmed)) {
        report('W-HEATER-GAS','按设备资料和现场条件确认安装位置及排烟方式。',{blocking:true});
      }
    }
    const outlets=supply.filter(d=>!COLD_SOURCES.has(d.kind));
    if (outlets.length && !supply.some(d=>d.kind==='mainValve')) {
      add('W-MAIN-VALVE',{deviceIds:outlets.map(d=>d.id),at:point(outlets[0]),
        message:'已布置给水点位，请补录现状入户总阀。'});
    }
    for (const room of ctx.rooms.filter(r=>roomType(r)==='bathroom')) {
      const roomDevices = devices.filter(d=>roomsByDevice.get(d.id)?.id===room.id);
      if (roomDevices.some(d=>WATER.has(d.system) && d.kind!=='stack') &&
          !roomDevices.some(d=>d.kind==='floorDrain' || d.kind==='showerDrain')) {
        add('W-FLOOR-DRAIN',{roomIds:[room.id],deviceIds:roomDevices.map(d=>d.id),at:room.at,
          message:`${room.name || '卫生间'}尚未标注地漏。`});
      }
    }
  }

  function endpoint(ref, ctx) {
    if (!ref) return undefined;
    if (ref.nodeId) {
      const node = ctx.nodes.get(ref.nodeId);
      return node ? {key:'node:'+node.id, point:node} : undefined;
    }
    const device = ctx.byId.get(ref.deviceId || ref.stackId);
    const port = ctx.portsByDevice.get(device?.id)?.get(ref.portId);
    if (!device || !port || !point(device)) return undefined;
    const actual = globalThis.MepModel?.portPosition?.(device,port.id);
    if (!point3(actual)) return undefined;
    return {key:'device:'+device.id+':'+port.id,device,port,point:actual};
  }

  function recordSegment(lines,run,a,b) {
    const magnitude=length(a,b);
    if (magnitude<=1) return;
    const orientation=(b.x-a.x || b.y-a.y || b.z-a.z)>0 ? 1 : -1;
    const dx=orientation*(b.x-a.x)/magnitude, dy=orientation*(b.y-a.y)/magnitude;
    const dz=orientation*(b.z-a.z)/magnitude;
    const direction=[dx,dy,dz].map(component=>Math.round(component*1e6));
    const moment=[a.y*dz-a.z*dy,a.z*dx-a.x*dz,a.x*dy-a.y*dx].map(component=>Math.round(component*100));
    const key=[...direction,...moment].join(',');
    const u=a.x*dx+a.y*dy+a.z*dz, v=b.x*dx+b.y*dy+b.z*dz;
    const entries=lines.get(key) || [];
    entries.push({runId:run.id,from:Math.min(u,v),to:Math.max(u,v),at:midpoint(a,b)});
    lines.set(key,entries);
  }

  function overlappingSegments(lines,add) {
    for (const entries of lines.values()) {
      entries.sort((a,b)=>a.from-b.from || b.to-a.to);
      let occupied;
      for (const segment of entries) {
        if (occupied && segment.from<occupied.to-.01) {
          add('E-ROUTE-DUPLICATE',{
            message:'同一位置存在重叠的实体管段，请按实际共用关系合并后再算量。',
            runIds:[occupied.runId,segment.runId],at:segment.at,
          });
        }
        if (!occupied || segment.to>occupied.to) occupied=segment;
      }
    }
  }

  function networkFindings(ctx,add) {
    const {runs,settings,circuitsById,plan,state,mep,findRoom} = ctx;
    const lines = new Map();
    const edges = [];
    const network = globalThis.MepNetwork;
    for (const run of runs) {
      const nodes = asList(run.nodes);
      const from = endpoint(run.from,ctx), to = endpoint(run.to,ctx);
      const here = {runIds:[run.id],deviceIds:[from?.device?.id,to?.device?.id].filter(Boolean),
        circuitIds:run.circuitId ? [run.circuitId] : [], at:point(nodes[0])};
      const report = (code,message,extra)=>add(code,{...here,message,...extra});
      const pending = (id,message)=>report('I-PENDING',message,{ids:[id],blocking:true});
      if (run.pending || run.stale) pending('run','这段管线的现场条件或关联点位已变化，请复核。');
      if (nodes.length<2 || !nodes.every(point3)) {
        report('E-ROUTE-DISCONNECTED','管线至少需要两个有效的三维节点。');
        continue;
      }
      const medium=WATER_MEDIUM[run.system];
      const wrongMedium=[from,to].some(end=>end?.port && (medium ? end.port.medium!==medium :
        end.port.medium!=='control' && (run.system==='weak' || !end.port.medium.startsWith('wire'))));
      if (wrongMedium) {
        report('E-ROUTE-DISCONNECTED','管路和相连设备端口所属系统不一致。');
      } else if (!(from && to && within(from.point,nodes[0]) && within(to.point,nodes.at(-1)))) {
        if (from && to) report('E-ROUTE-DISCONNECTED','管线的起点或终点与所连接的端口或分叉脱开。');
        else pending('endpoints','确认这段管线实际连接的设备端口或分叉节点。');
      } else if (!run.stale) {
        edges.push({from,to,run});
      }
      if (network?.validateRoute) {
        for (const issue of asList(network.validateRoute(run,plan,state,{...mep,settings}))) {
          if (issue.code==='W-DRAIN-BACKFALL') continue; // Drain policy below distinguishes grade and reverse fall.
          const message = issue.message || issue.title || '管线几何需复核。';
          const {code='I-PENDING',id,key,at,basis,severity,blocking,runIds,deviceIds,circuitIds} = issue;
          report(code,message,{
            ...(severity ? {severity} : {}), ...(basis ? {basis} : {}), ...(at ? {at} : {}),
            ...(runIds ? {runIds} : {}), ...(deviceIds ? {deviceIds} : {}), ...(circuitIds ? {circuitIds} : {}),
            ...(blocking===true || severity==='pending' ? {blocking:true} : {}),
            ids:[key || id || 'geometry'],
          });
        }
      }
      for (let i=1; i<nodes.length; i++) {
        recordSegment(lines,run,nodes[i-1],nodes[i]);
      }

      if (run.kind==='conduit' || (run.kind==='control' && asList(run.conductors).length)) {
        conduitFindings(run,circuitsById,report,pending);
      }
      if (run.system==='drain' || run.kind==='pipeDrain') {
        drainFindings(run,ctx,report,pending);
      }
      if (run.system==='supplyCold' || run.system==='supplyHot') {
        const crossing=nodes.slice(1).findIndex((b,i)=>{
          const a=nodes[i], before=findRoom(a.x,a.y), after=findRoom(b.x,b.y);
          return before?.id!==after?.id && (roomType(before)==='bathroom' || roomType(after)==='bathroom');
        });
        if (crossing>=0) report('W-WET-WALL','给水管跨出或进入湿区，需现场核对防水和穿管处理。',
          {at:midpoint(nodes[crossing],nodes[crossing+1])});
      }
    }
    overlappingSegments(lines,add);
    return edges;
  }

  function conduitFindings(run,circuits,report,pending) {
    const conductors = asList(run.conductors);
    const circuit = circuits.get(run.circuitId);
    const inner = run.innerDiameter ?? circuit?.conduit?.innerDiameter;
    if (!conductors.length && run.system!=='weak') {
      pending('conductors','该线管的导线种类、根数或路径待核对。');
    }
    const missing = conductors.some(conductor=>!positive(conductor.outerDiameter));
    if ((!positive(inner) || missing) && run.system!=='weak') {
      pending('fill','按实选产品补录线管净内径和各导线绝缘成品外径。');
    } else if (positive(inner) && !missing) {
      const ratio = conductors.reduce((sum,c)=>sum+c.outerDiameter**2,0)/inner**2;
      if (ratio>0.4+1e-9) report('E-CONDUIT-FILL',
        `按线管净内径和成品导线外径核得填充 ${(ratio*100).toFixed(1)}%，上限为 40%。`);
    }
    if (conductors.some(c=>!circuits.has(c.circuitId) || c.section<circuits.get(c.circuitId)?.cable?.section)) {
      report('E-CIRCUIT-CONDUIT','管段导线的回路引用无效，或导线截面低于所属回路的设计值。');
    }
  }

  function drainFindings(run,ctx,report,pending) {
    const {settings,findRoom} = ctx;
    const nodes = run.nodes;
    const defaultSlope = DRAIN_DEFAULTS.get(run.diameter);
    const selected = settings.drainSlopes?.[run.diameter];
    const minimum = Math.max(positive(selected) ? selected : 0, defaultSlope || 0,
      positive(run.slopePermille) ? run.slopePermille : 0);
    let horizontalLength = 0;
    for (let i=1; i<nodes.length; i++) {
      const a=nodes[i-1], b=nodes[i];
      if (!point3(a) || !point3(b)) continue;
      const h=linearLength(a,b);
      const fall=a.z-b.z;
      horizontalLength+=h;
      if ((h>1 && fall<=0) || (h<=1 && fall<-.1)) {
        report('W-DRAIN-BACKFALL',`自上游起第 ${i} 段为平坡或倒坡。`,{at:midpoint(a,b)});
      } else if (h>1 && minimum && fall/h*1000+1e-5<minimum) {
        report('W-DRAIN-SLOPE',`自上游起第 ${i} 段坡度低于本项目 ${minimum}‰ 的设计值。`,{at:midpoint(a,b)});
      }
      if (h>1 && Math.min(a.z,b.z)<0) {
        const at=midpoint(a,b), room=findRoom(...at), radius=(run.outerDiameter ?? run.diameter ?? 0)/2;
        const depth=settings.roomOverrides?.[room?.id]?.floorScreed ?? settings.floorScreed;
        if (Math.min(a.z,b.z)-radius < -depth && run.routeMode==='floor') {
          report('W-FLOOR-THICKNESS','排水段外缘低于当前确认或预留的垫层。',{at});
        }
      }
    }
    if (horizontalLength>(settings.maxDrainHorizontal ?? 4000)) {
      report('W-DRAIN-LENGTH','需结合管径、落差和现场可用空间复核横管。');
    }
    if (horizontalLength>1 && !positive(run.slopePermille) && !positive(selected)) {
      pending('slope-basis','当前坡度仅使用设计草案默认值，请补录采用的坡度和管径。');
    }
  }

  function walkEdges(graph, starts) {
    const seen = new Map(), queue = [...starts];
    for (let i=0; i<queue.length; i++) {
      const vertex = queue[i];
      if (seen.has(vertex.key)) continue;
      seen.set(vertex.key,vertex.metres);
      for (const next of graph.get(vertex.key) || []) {
        if (!seen.has(next.key)) queue.push({key:next.key,metres:vertex.metres+next.metres});
      }
    }
    return seen;
  }

  function endsFor(device, ports, medium) {
    return [...(ports.get(device.id)?.values() || [])].filter(p=>!medium || p.medium===medium)
      .map(p=>'device:'+device.id+':'+p.id);
  }

  function checkConnectivity(ctx,edges,add,formal) {
    const {devices, circuits, portsByDevice, settings} = ctx;
    const checkPressure=positive(settings.inletPressureMPa) && positive(settings.minimumPressureMPa);
    const plans = [
      ...circuits.filter(c=>asList(c.deviceIds).length>0).map(c=>({
        id:c.id, filter:r=>r.circuitId===c.id || asList(r.conductors).some(w=>w.circuitId===c.id),
        lighting:c.kind==='lighting',
        roots:devices.filter(d=>d.kind===(c.kind==='weak'?'weakPanel':'panel') && (!c.panelId || c.panelId===d.id)),
        terminals:devices.filter(d=>asList(c.deviceIds).includes(d.id)),
      })),
      {id:'supplyCold',filter:r=>r.system==='supplyCold',medium:'cold',roots:devices.filter(d=>COLD_SOURCES.has(d.kind)),
        terminals:devices.filter(d=>!COLD_SOURCES.has(d.kind) &&
          [...(portsByDevice.get(d.id)?.values() || [])].some(p=>p.medium==='cold'))},
      {id:'supplyHot',filter:r=>r.system==='supplyHot',medium:'hot',roots:devices.filter(d=>HOT_SOURCES.has(d.kind)),
        terminals:devices.filter(d=>!HOT_SOURCES.has(d.kind) &&
          [...(portsByDevice.get(d.id)?.values() || [])].some(p=>p.medium==='hot'))},
      {id:'drain',filter:r=>r.system==='drain',medium:'drain',reverse:true,
        roots:devices.filter(d=>d.kind==='stack'),terminals:devices.filter(d=>DRAIN_OUTLETS.has(d.kind))},
    ];
    for (const network of plans) {
      if (!network.terminals.length) continue;
      const inspectLighting = !formal && network.lighting && ctx.runs.some(run=>run.system==='lighting' && network.filter(run));
      if (!formal && !inspectLighting && !(checkPressure && ['cold','hot'].includes(network.medium))) continue;
      const starts = network.roots.flatMap(d=>endsFor(d,portsByDevice,network.medium));
      const adj = new Map();
      const connect = (a,b,metres) => {
        const entries = adj.get(a) || [];
        entries.push({key:b,metres});
        adj.set(a,entries);
      };
      for (const {from,to,run} of edges.filter(e=>network.filter(e.run) && (inspectLighting || !e.run.pending))) {
        if (network.medium && [from,to].some(e=>e.port && e.port.medium!==network.medium)) continue;
        const metres=asList(run.nodes).slice(1).reduce((sum,b,i)=>sum+length(run.nodes[i],b),0)/1000;
        if (network.reverse) connect(to.key,from.key,metres);
        else {
          connect(from.key,to.key,metres);
          if (!network.medium) connect(to.key,from.key,metres);
        }
      }
      const connected = walkEdges(adj,starts.map(key=>({key,metres:0})));
      for (const d of network.terminals) {
        const ends=endsFor(d,portsByDevice,network.medium);
        if (ends.some(key=>connected.has(key))) continue;
        if (formal) {
          add('I-PENDING',{blocking:true,ids:['connection',network.id],deviceIds:[d.id],at:point(d),
            message:'设备尚无从已确认起点或立管到端口的完整实体管线路径。'});
        } else if (inspectLighting && d.kind!=='switch') {
          add('I-LIGHTING-UNCONNECTED',{deviceIds:[d.id],circuitIds:[network.id],at:point(d),
            message:ends.some(key=>adj.has(key)) ? '灯具已有局部接线，尚未接通配电箱。' : '灯具已分配照明回路，尚未接线。'});
        }
      }
      if (network.medium==='cold' || network.medium==='hot') {
        checkSupplyPressure(ctx,network,adj,add);
      }
    }
  }

  function checkSupplyPressure(ctx,network,graph,add) {
    const inlet=ctx.settings.inletPressureMPa*1000, required=ctx.settings.minimumPressureMPa*1000;
    if (!positive(inlet) || !positive(required)) return;
    const {medium,roots,terminals}=network;
    for (const root of roots) {
      const starts=endsFor(root,ctx.portsByDevice,medium).map(key=>({key,metres:0}));
      const connected=walkEdges(graph,starts);
      for (const device of terminals) {
        const distances=endsFor(device,ctx.portsByDevice,medium).map(key=>connected.get(key)).filter(number);
        if (!distances.length) continue;
        const loss=Math.max(...distances)*.1;
        const pressure=inlet-loss-(device.elevation-root.elevation)*.00980665;
        if (pressure<required) add('W-SUPPLY-PRESSURE',{ids:[medium],deviceIds:[device.id,root.id],at:point(device),
          message:`按已填入口压力与管线估算约 ${Math.round(pressure)} kPa，低于项目末端参考值。`});
      }
    }
  }

  function formalFindings(ctx,add) {
    const {devices,runs,settings,mep,plan} = ctx;
    const request = (id,message,extra)=>add('E-OFFICIAL-PENDING',{message,ids:[id],blocking:true,...extra});
    if (!devices.length || !runs.length) request('empty','正式出图需要已完成的设备、回路或管线。');
    if (devices.some(d=>ELECTRIC.has(d.system))) {
      if (!settings.site.panelConfirmed || !devices.some(d=>d.kind==='panel' && !d.pending && point(d))) {
        request('panel','请先核实配电箱位置及可操作空间。');
      }
      if (!settings.site.supplyConfirmed) {
        request('supply','请确认现状的进线、总开容量和供电条件。',{basis:SUPPLY.label,sourceUrl:SUPPLY.url});
      }
    }
    if (devices.some(d=>d.system==='drain') && !settings.site.riserConfirmed) {
      request('riser','请录入实际排水立管位置和接入标高。');
    }
    if (runs.length && (!settings.site.structureConfirmed || !globalThis.MepNetwork?.validateRoute)) {
      request('structure','请确认实际敷设空间、结构和穿越位置。');
    }
    const recordedSupply = mep.settings?.supply;
    if (recordedSupply && (recordedSupply.phases!==1 || recordedSupply.voltage!==220)) {
      request('voltage','本方案的正式出图范围为单相 220 V。',{basis:SUPPLY.label,sourceUrl:SUPPLY.url});
    }
    if (asList(plan?.rooms).length===0) request('plan','请先录入有效的房间轮廓。');
  }

  function evaluate(mep,plan={},state={},options={}) {
    const ctx = buildContext(mep,plan,state);
    const findings = new Map();
    const add = (code,details) => {
      const row=buildFinding(code,details);
      if (!findings.has(row.key)) findings.set(row.key,row);
    };
    circuitFindings(ctx,add);
    deviceFindings(ctx,add);
    const edges = networkFindings(ctx,add);
    for (const p of asList(ctx.mep.pending)) {
      if (p.resolved!==true) add(options.formal?'E-OFFICIAL-PENDING':'I-PENDING',{
        ids:[p.id],message:p.message || '该项现场条件待确认。',at:p.at,
        deviceIds:p.deviceIds,runIds:p.runIds || (p.runId ? [p.runId] : []),circuitIds:p.circuitIds,blocking:true,
      });
    }
    if (options.formal) formalFindings(ctx,add);
    if (options.formal || ctx.runs.some(run=>run.system==='lighting') ||
        (positive(ctx.settings.inletPressureMPa) && positive(ctx.settings.minimumPressureMPa))) {
      checkConnectivity(ctx,edges,add,options.formal);
    }
    if (ctx.runs.length) add('I-ESTIMATE',{message:'材料预留、导线接线余量与暂定管件请按实选和实测另核。'});
    return [...findings.values()].map(row=>{
      const waiver=asList(ctx.settings.waivers).find(w=>w.key===row.key && w.code===row.code && w.reason?.trim());
      return waiver && row.severity==='warn' && !row.blocking ? {...row,waived:true,waiverReason:waiver.reason.trim()} : row;
    });
  }

  const check = (mep,plan,state) => evaluate(mep,plan,state);
  function readiness(mep,plan,state) {
    const findings = evaluate(mep,plan,state,{formal:true});
    const blocking = findings.filter(row=>row.severity==='error' || row.blocking===true);
    return {ok:blocking.length===0,findings,blocking};
  }

  const rules = Object.entries(definitions).map(([code,[severity,title,source]])=>({
    code,severity,title,basis:source.label,sourceUrl:source.url,
    check:(mep,plan,ctx={})=>evaluate(mep,plan,ctx.state||ctx,{formal:ctx.formal===true}).filter(row=>row.code===code),
  }));
  const api = {rules,check,evaluate,readiness,normalizeSettings};
  globalThis.MepRules = api;
  if (globalThis.App) globalThis.App.mepRules = api;
})();
