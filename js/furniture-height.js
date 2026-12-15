// Furniture dimensions and placement data are in millimetres, relative to finished floor.
(() => {
  'use strict';
  const bodyHeights = {
    bed:1080, crib:998, nightstand:500, wardrobe:2200, dresser:750, desk:745,
    chair:860, bookshelf:1800, baycushion:80, sofa:850, armchair:850, cornersofa:820,
    beanbag:720, coffeetable:400, sidetable:545, tvstand:500, rug:13.5, shoecab:865,
    floorlamp:1580, table:750, roundtable:750, island:890, barstool:775, counter:860,
    stove:34, ksink:20, fridge:1800, cabinet:850, toilet:790, vanity:480,
    shower:2000, bathtub:560, washer:850, dryer:850, aircon:1800, acwall:300,
    dishwasher:840, ovencol:2100, purifier:720, officechair:1320, piano:1280, treadmill:1310,
    drape:2500, wallart:600, walllamp:300, tablelamp:550,
  };
  const bottomOffsets = {baycushion:450, shoecab:160, vanity:330, stove:862, ksink:862, acwall:2200,
    drape:15, wallart:1150, walllamp:1550};
  // 软装：可挂墙的类型、默认中心高度（mm），以及窗帘层次与遮光系数。
  const WALL_TYPES = new Set(['tv','wallart','walllamp']);
  const wallCenters = {tv:1200, wallart:1450, walllamp:1700};
  const DRAPE_LAYERS = ['blackout','sheer','double'];
  const drapeDefaults = {open:.85, overhang:150, drop:'floor', layer:'double'};
  const layerOpacity = {blackout:.95, sheer:.45};
  // 窗帘不参与家具重叠提示：挂在墙面或窗前，与地面家具上下错开。
  const decorTypes = new Set(['drape','wallart','walllamp']);
  const maxHeight = 30000;
  const standHeight = 60;
  const sources = new Set(['drawing','ai','spec','user']);
  const inRange = (value,min,max) => Number.isFinite(value) && value >= min && value <= max;
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  const safeId = value => typeof value === 'string' && value.trim() === value && value.length > 0 &&
    value.length <= 120 && !['constructor','prototype','__proto__'].includes(value);

  // Datum and height of the original model body, excluding decorative objects on top.
  function defaults(f){
    if (f.type === 'tv'){
      const height = f.w * 9 / 16;
      return {base:1200 - height / 2, height};
    }
    if (f.type === 'component' && f.parts?.length){
      const base = Math.min(...f.parts.map(part => part.y));
      return {base,height:Math.max(...f.parts.map(part => part.y + part.h)) - base};
    }
    if (f.type === 'waterheater'){
      const radius = Math.min(f.d/2,230);
      return {base:1950-radius,height:radius*2};
    }
    if (f.type === 'plant') return {base:0,height:900 + Math.min(f.w,f.d)*.8};
    const table = f.type === 'coffeetable' || f.type === 'sidetable';
    const height = Object.hasOwn(bodyHeights,f.type) ? bodyHeights[f.type] : 800;
    return {base:Object.hasOwn(bottomOffsets,f.type) ? bottomOffsets[f.type] : 0, height:(table ? f.height : undefined) ?? height};
  }
  const standFootprint = f => ({w:Math.min(f.w*.45,700),d:Math.max(180,f.d)});

  // Historical tvstand geometry had a fixed 1450 × 840 screen, independently of cabinet width.
  // With an 80 mm deep standalone TV its screen plane lies precisely at the object's XY center.
  const planGeometry = item => item && [item.cx,item.cy,item.w,item.d,item.rot ?? 0].every(Number.isFinite) &&
    item.w > 0 && item.d > 0 && (item.bodyHeight == null || inRange(item.bodyHeight,1,maxHeight)) &&
    (item.baseElevation == null || inRange(item.baseElevation,0,maxHeight));
  function legacyScreen(host){
    const rot=host.rot ?? 0, radians=rot*Math.PI/180;
    const offset=30-host.d/2;
    const top=(host.baseElevation ?? 0)+(host.bodyHeight ?? bodyHeights.tvstand);
    return {type:'tv',name:'电视',w:1450,d:80,rot,color:'#1d1d1f',
      cx:host.cx-Math.sin(radians)*offset,cy:host.cy+Math.cos(radians)*offset,
      bodyHeight:840,baseElevation:top+450,heightSource:'spec',baseSource:'spec'};
  }

  // Compare the actual display planes. An opposing TV through a wall, or a TV at another
  // level, can have the same XY footprint. Preserve an existing mount and any user edits.
  function screenMatch(host,screen,tv){
    const radians=(tv.rot ?? 0)*Math.PI/180, cabinetAngle=screen.rot*Math.PI/180;
    const angle=radians-cabinetAngle;
    if (Math.cos(angle)<Math.cos(15*Math.PI/180)) return null;
    const mounted=tv.placement?.kind==='surface';
    const sameHost=mounted && tv.placement.surface==='top' && host.id && tv.placement.hostId===host.id;
    if (mounted && !sameHost) return null;
    const offset=mounted ? 0 : 40-tv.d/2;
    const dx=tv.cx-Math.sin(radians)*offset-screen.cx, dy=tv.cy+Math.cos(radians)*offset-screen.cy;
    const along=Math.abs(dx*Math.cos(cabinetAngle)+dy*Math.sin(cabinetAngle));
    const depth=Math.abs(dy*Math.cos(cabinetAngle)-dx*Math.sin(cabinetAngle));
    const height=tv.bodyHeight ?? defaults(tv).height;
    const widthRatio=Math.min(tv.w,screen.w)/Math.max(tv.w,screen.w);
    const heightRatio=Math.min(height,screen.bodyHeight)/Math.max(height,screen.bodyHeight);
    if (widthRatio<.60 || heightRatio<.60 || along>Math.min(320,.25*Math.min(tv.w,screen.w))) return null;
    // A TV explicitly seated on this console uses its foot, not the old wall-height screen plane.
    if (sameHost) return depth<=host.d ? along+depth : null;
    const center=tv.placement?.kind==='wall' && inRange(tv.placement.centerHeight,0,maxHeight) ? tv.placement.centerHeight :
      (tv.baseElevation ?? defaults(tv).base)+height/2;
    const vertical=Math.abs(center-(screen.baseElevation+screen.bodyHeight/2));
    if (depth>140 || vertical>Math.min(260,.35*Math.min(height,screen.bodyHeight))) return null;
    return 1000+along+depth+vertical;
  }

  function migrateLegacyTVStands(items){
    if (!Array.isArray(items)) return items;
    const hosts=items.filter(item=>item?.type==='tvstand' && item.cabinetOnly!==true && planGeometry(item));
    if (!hosts.length) return items;
    const screens=new Map(hosts.map(host=>[host,legacyScreen(host)]));
    const televisions=items.filter(item=>item?.type==='tv' && planGeometry(item));
    const matches=[];
    for (const [host,screen] of screens){
      for (const tv of televisions){
        const distance=screenMatch(host,screen,tv);
        if (distance!==null) matches.push({host,tv,distance});
      }
    }
    // A shared XY overlap between neighbouring consoles may only explain one television.
    const matched=new Set(), used=new Set();
    for (const {host,tv} of matches.sort((a,b)=>a.distance-b.distance)){
      if (!matched.has(host) && !used.has(tv)){ matched.add(host); used.add(tv); }
    }
    const ids=new Set(items.map(item=>item?.id));
    function uniqueId(prefix){
      let id=prefix.slice(0,120);
      for (let i=2;ids.has(id);i++){
        const suffix='-'+i;
        id=prefix.slice(0,120-suffix.length)+suffix;
      }
      ids.add(id);
      return id;
    }
    return items.flatMap(host=>{
      if (!screens.has(host)) return [host];
      const id=host.id || uniqueId(['console',host.cx,host.cy,host.w,host.d,host.rot ?? 0].join('-'));
      const cabinet={...host,id,cabinetOnly:true};
      if (matched.has(host)) return [cabinet];
      return [cabinet,{...screens.get(host),id:uniqueId('tv-'+id)}];
    });
  }

  function normalizePlacement(raw){
    if (record(raw) && raw.kind === 'window'){
      const {windowId,open,overhang,drop} = raw;
      if (typeof windowId !== 'string' || !/^(?:win|slide)(?:0|[1-9]\d{0,4})$/.test(windowId)) return null;   // 窗 winN 或推拉门 slideN
      return {kind:'window',windowId,
        open:inRange(open,0,1) ? open : drapeDefaults.open,
        overhang:inRange(overhang,0,600) ? overhang : drapeDefaults.overhang,
        drop:['floor','sill'].includes(drop) ? drop : drapeDefaults.drop};
    }
    if (!record(raw) || !safeId(raw.hostId)) return null;
    const {kind,hostId} = raw;
    if (kind === 'wall'){
      const {side,along,centerHeight} = raw;
      if (!/^wall-[a-zA-Z0-9_-]{1,80}$/.test(hostId) || ![1,-1].includes(side) ||
          !inRange(along,0,1e8) || !inRange(centerHeight,0,maxHeight)) return null;
      return {kind,hostId,side,along,centerHeight};
    }
    if (kind === 'surface'){
      const {surface,x,y,rotation} = raw;
      if (!['top','bay'].includes(surface) || !inRange(x,-1e8,1e8) || !inRange(y,-1e8,1e8) ||
          !Number.isFinite(rotation)) return null;
      return {kind,hostId,surface,x,y,rotation:((rotation % 360) + 360) % 360};
    }
    return null;
  }

  // A malformed optional value is omitted. Strict edit callers detect losses before applying it.
  function normalize(raw){
    const fields = {};
    if (inRange(raw.bodyHeight,1,maxHeight)) fields.bodyHeight = raw.bodyHeight;
    if (inRange(raw.baseElevation,0,maxHeight)) fields.baseElevation = raw.baseElevation;
    if (sources.has(raw.heightSource)) fields.heightSource = raw.heightSource;
    if (sources.has(raw.baseSource)) fields.baseSource = raw.baseSource;
    if (record(raw.elevationOrigin)){
      const origin = {};
      for (const key of ['height','base']){
        const entry = raw.elevationOrigin[key];
        if (!record(entry) || (entry.value !== null && !inRange(entry.value,key === 'height' ? 1 : 0,maxHeight))) continue;
        origin[key] = {value:entry.value};
        if (sources.has(entry.source)) origin[key].source = entry.source;
      }
      if (Object.keys(origin).length) fields.elevationOrigin = origin;
    }
    if (raw.type === 'tvstand' && raw.cabinetOnly === true) fields.cabinetOnly = true;
    const placement = normalizePlacement(raw.placement);
    const allowed = placement && (placement.kind === 'wall' ? WALL_TYPES.has(raw.type) :
      placement.kind === 'window' ? raw.type === 'drape' : true);
    if (allowed) fields.placement = placement;
    else if (raw.placementLost === true) fields.placementLost = true;
    if (raw.type === 'drape' && DRAPE_LAYERS.includes(raw.layer)) fields.layer = raw.layer;
    return fields;
  }

  // A reusable asset carries its body dimensions. Its next placement supplies the floor datum.
  function clearInstallation(asset){
    delete asset.placement;
    delete asset.placementLost;
    delete asset.baseSource;
    delete asset.baseElevation;
    if (asset.elevationOrigin?.height) asset.elevationOrigin = {height:asset.elevationOrigin.height};
    else delete asset.elevationOrigin;
  }

  function normalizeWallIds(raw,count){
    if (!record(raw)) return undefined;
    const ids = {}, seen = new Set();
    for (const [index,id] of Object.entries(raw)){
      if (!/^w(?:0|[1-9]\d*)$/.test(index) || Number(index.slice(1)) >= count ||
          typeof id !== 'string' || !/^wall-[a-zA-Z0-9_-]{1,80}$/.test(id) || seen.has(id)) continue;
      seen.add(id); ids[index] = id;
    }
    return seen.size ? ids : undefined;
  }

  // 各层帘片及其开合度。双层时布帘按 open 收拢，纱帘白天常拉上：取 open×0.4，全开时一起收起。
  function drapeLayers(f){
    const open = inRange(f?.placement?.open,0,1) ? f.placement.open : drapeDefaults.open;
    const layer = DRAPE_LAYERS.includes(f?.layer) ? f.layer : drapeDefaults.layer;
    if (layer !== 'double') return [{name:layer,open}];
    return [{name:'sheer',open:open >= 1 ? 1 : open*.4},{name:'blackout',open}];
  }
  // 窗帘对窗洞补光的保留系数：1 为不遮挡。每层按 (1−开合度)×遮光系数遮挡，双层相乘。
  function drapeCover(f){
    if (f?.type !== 'drape' || f.placement?.kind !== 'window' || f.placementLost) return 1;
    return drapeLayers(f).reduce((keep,{name,open}) => keep*(1-layerOpacity[name]*(1-open)),1);
  }

  const api = {defaults, normalize, drapeCover, drapeLayers, WALL_TYPES, wallCenters, decorTypes, DRAPE_LAYERS, drapeDefaults, clearInstallation, normalizePlacement, normalizeWallIds, safeId, standHeight, standFootprint, migrateLegacyTVStands};
  globalThis.InteriorFurnitureHeight = api;
  if (globalThis.App) globalThis.App.furnitureHeight = api;
})();
