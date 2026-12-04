/* Window and bay elevations are in millimetres above the finished floor. */
(() => {
  'use strict';
  const App = globalThis.App;
  const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
  function source(value){
    if (value === undefined) return 'ai';
    if (['ai','drawing','user'].includes(value)) return value;
    throw new Error('标高来源无效');
  }
  function windowFields(raw){
    if (!record(raw) || !Number.isInteger(raw.sill) || !Number.isInteger(raw.head) ||
        raw.sill < 0 || raw.head <= raw.sill || raw.head > 30000) throw new Error('窗顶标高须大于窗台标高（0–30000 mm）');
    return {sill:raw.sill,head:raw.head,sillSource:source(raw.sillSource),headSource:source(raw.headSource)};
  }
  function normalizeWindow(raw){
    const values = windowFields(raw);
    return {...values,origin:raw.origin === undefined ? {...values} : windowFields(raw.origin)};
  }
  function normalizeMap(raw, count){
    if (raw === undefined) return undefined;
    if (!record(raw)) throw new Error('窗标高数据无效');
    const map = {};
    for (const [id,values] of Object.entries(raw)){
      if (!/^win(0|[1-9]\d*)$/.test(id) || +id.slice(3) >= count) throw new Error('窗标高对应的窗不存在');
      map[id] = normalizeWindow(values);
    }
    return Object.keys(map).length ? map : undefined;
  }
  function bayFields(raw){
    if (!record(raw) || !Number.isFinite(raw.sillHeight) || raw.sillHeight <= 0 || raw.sillHeight > 2500)
      throw new Error('飘窗台面标高须大于 0 且不高于 2500 mm');
    return {sillHeight:raw.sillHeight,sillSource:source(raw.sillSource)};
  }
  function normalizeBay(raw){
    if (raw.sillHeight === undefined && raw.sillSource === undefined && raw.origin === undefined) return {};
    const values = bayFields(raw);
    if (raw.sillSource === undefined && raw.origin === undefined) return {sillHeight:values.sillHeight};
    return {...values,origin:raw.origin === undefined ? {...values} : bayFields(raw.origin)};
  }

  const contact = 20; // mm，容纳识别图上的端点误差
  const turn = 2 * Math.PI;
  const wrapped = angle => ((angle % turn) + turn) % turn;
  const alongAxis = r => r[2] - r[0] >= r[3] - r[1] ? 0 : 1;
  const outdoors = room => room.outdoor === true || (!room.bay && room.counted === false &&
    /露[台臺]|庭院|花[园園]|天井|室外|\b(?:terrace|garden|courtyard|patio)\b/i.test(room.name));
  // 不计面积也可能是公共前室或楼梯间。旧方案只有明确的窗台名称才沿用抬高表现。
  const isBay = room => !outdoors(room) && (Boolean(room.bay) || (room.counted === false &&
    /[飘飄凸]窗|窗[台臺]|^bay$|\bbay[- ]window\b|\bwindow[- ](?:seat|sill)\b/i.test(room.name)));
  const baySill = room => room.bay?.sillHeight ?? 450;

  function roomEdges(room){
    const vertices = room.vertices || room.poly, curves = App.geom.roomCurves(room);
    const area = vertices.reduce((sum, a, i) => {
      const b = vertices[(i + 1) % vertices.length];
      return sum + a[0]*b[1] - a[1]*b[0];
    }, 0);
    const direction = Math.sign(area) || 1;
    return vertices.flatMap((a, i) => {
      const b = vertices[(i + 1) % vertices.length], dx = b[0]-a[0], dy = b[1]-a[1], length = Math.hypot(dx,dy);
      if (!length) return [];
      const u = [dx/length,dy/length], normal = [-u[1]*direction,u[0]*direction];
      return [{a, b, u, normal, length, i, direction, curve:curves.get(i)}];
    });
  }

  const projection = (point, origin, direction) =>
    (point[0] - origin[0]) * direction[0] + (point[1] - origin[1]) * direction[1];
  const alongEdge = (edge, distance) => [edge.a[0] + edge.u[0]*distance, edge.a[1] + edge.u[1]*distance];
  function segmentDistance(a, b, x, y){
    const dx = b[0]-a[0], dy = b[1]-a[1], squared = dx*dx + dy*dy;
    const t = squared ? Math.max(0, Math.min(1, ((x-a[0])*dx + (y-a[1])*dy) / squared)) : 0;
    return Math.hypot(x-a[0]-t*dx, y-a[1]-t*dy);
  }

  // 飘窗洞口从与室内相接的轮廓段确定，窗台进深与长短边无关。
  function sharedBayEdge(edge, roomEdge){
    if (edge.curve || roomEdge.curve){
      if (!edge.curve || !roomEdge.curve ||
          edge.direction*Math.sign(edge.curve.sweep)===roomEdge.direction*Math.sign(roomEdge.curve.sweep)) return null;
      const range = arcOverlap(edge.curve,roomEdge.curve);
      return range && {from:range[0]*edge.length,to:range[1]*edge.length};
    }
    if (edge.normal[0]*roomEdge.normal[0] + edge.normal[1]*roomEdge.normal[1] > -.97) return null;
    if ([roomEdge.a,roomEdge.b].some(point => Math.abs(projection(point,edge.a,edge.normal)) > contact)) return null;
    const a = projection(roomEdge.a,edge.a,edge.u), b = projection(roomEdge.b,edge.a,edge.u);
    const from = Math.max(0,Math.min(a,b)), to = Math.min(edge.length,Math.max(a,b));
    return to - from > contact ? {from,to} : null;
  }

  function bayOpenings(edges, room, indoorEdges){
    const explicit = room.bay?.openingEdges;
    const selected = explicit?.length ? edges.filter(edge => explicit.includes(edge.i)) : edges;
    const candidates = room.bay?.roomId ? indoorEdges.filter(entry => entry.id === room.bay.roomId) : indoorEdges;
    const shared = selected.flatMap(edge => candidates.flatMap(({id,edges:boundary}) => {
      const ranges = boundary.flatMap(side => {
        const range = sharedBayEdge(edge,side);
        return range ? [range] : [];
      }).sort((a,b) => a.from-b.from);
      const runs = [];
      for (const range of ranges){
        const previous = runs.at(-1);
        if (previous && range.from <= previous.to+contact) previous.to = Math.max(previous.to,range.to);
        else runs.push({edge,roomId:id,...range});
      }
      return runs;
    })).sort((a,b) => (b.to-b.from) - (a.to-a.from));
    if (explicit?.length) return selected.map(edge => ({
      ...edge,roomId:room.bay.roomId || shared.find(run => run.edge === edge)?.roomId,
    }));
    const best = shared[0];
    if (!best) return [];
    const {edge,roomId,from,to} = best;
    if (edge.curve){
      const t0 = from/edge.length, t1 = to/edge.length, curve = edge.curve;
      return [{...edge,roomId,a:App.geom.curvePoint(curve,t0),b:App.geom.curvePoint(curve,t1),
        curve:{...curve,start:curve.start+curve.sweep*t0,sweep:curve.sweep*(t1-t0)},length:to-from}];
    }
    return [{...edge,roomId,a:alongEdge(edge,from),b:alongEdge(edge,to),length:to-from}];
  }

  function bayLintel(edge, walls){
    if (edge.curve){
      const wall = walls.find(w => w[6] && arcOverlap(edge.curve,w[6],w[6].thickness/2+contact));
      if (!wall) return null;
      const curve = {...edge.curve,radius:wall[6].radius,thickness:wall[6].thickness};
      return [...App.geom.curveBounds(curve),curve];
    }
    if (Math.min(Math.abs(edge.u[0]),Math.abs(edge.u[1])) > 1e-6) return null;
    const along = Math.abs(edge.u[0]) > .5 ? 0 : 1, across = 1 - along;
    const face = edge.a[across], side = edge.normal[across];
    const start = Math.min(edge.a[along],edge.b[along]), end = Math.max(edge.a[along],edge.b[along]);
    const adjacent = walls.filter(w => {
      if (w[6] || alongAxis(w) !== along) return false;
      const near = side > 0 ? w[across] : w[across+2];
      const touches = [start,end].some(at => at >= w[along]-contact && at <= w[along+2]+contact);
      return touches && Math.abs(near-face) <= contact;
    });
    if (!adjacent.length) return null;
    const depth = Math.min(...adjacent.map(w => w[across+2] - w[across]));
    const far = face + side * depth, rect = [];
    rect[along] = start; rect[along+2] = end;
    rect[across] = Math.min(face,far); rect[across+2] = Math.max(face,far);
    return rect;
  }
  function arcOverlap(a,b,radialTolerance=contact){
    if (Math.hypot(a.cx-b.cx,a.cy-b.cy) > contact ||
        Math.abs(a.radius-b.radius) > radialTolerance) return null;
    const sign = Math.sign(a.sweep), length = Math.abs(a.sweep), extent = Math.abs(b.sweep);
    const start = sign === Math.sign(b.sweep) ? b.start : b.start + b.sweep;
    const delta = wrapped((start-a.start)*sign);
    for (const candidate of [delta-turn,delta]){
      const from = Math.max(0,candidate), to = Math.min(length,candidate+extent);
      if ((to-from)*a.radius > 1e-4) return [from/length,to/length];
    }
    return null;
  }
  function openingRange(span, opening){
    if (Boolean(span.curve) !== Boolean(opening.curve)) return null;
    if (span.curve) return arcOverlap(span.curve,opening.curve,(span.curve.thickness+opening.curve.thickness)/2);
    const a = span.rect, b = opening.rect, along = alongAxis(a), across = 1-along;
    if (along !== alongAxis(b)) return null;
    const breadth = Math.min(a[across+2],b[across+2])-Math.max(a[across],b[across]);
    const depth = Math.min(a[across+2]-a[across],b[across+2]-b[across]);
    const from = Math.max(a[along],b[along]), to = Math.min(a[along+2],b[along+2]);
    if (breadth <= 0 || breadth < depth*.5 || to <= from) return null;
    const length = a[along+2]-a[along];
    return [(from-a[along])/length,(to-a[along])/length];
  }

  function modelWindowEnds([x0,y0,x1,y1,curve]){
    if (curve) return [App.geom.curvePoint(curve,0),App.geom.curvePoint(curve,1)];
    if (x1-x0 >= y1-y0) return [[x0,(y0+y1)/2],[x1,(y0+y1)/2]];
    return [[(x0+x1)/2,y0],[(x0+x1)/2,y1]];
  }

  function matchingBay(window, bays){
    const curve = window[4], [a,b] = modelWindowEnds(window);
    const across = 1-alongAxis(window);
    const thickness = curve?.thickness ?? window[across+2]-window[across];
    const samples = [.2,.5,.8].map(t => curve ? App.geom.curvePoint(curve,t) :
      [a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]);
    const tolerance = thickness/2 + contact;
    // Two adjacent bays can both lie within a thick window band. Prefer the nearest
    // continuous façade and leave an equally plausible link unresolved.
    const matches=bays.map(bay=>{
      const distances=samples.map(([x,y])=>Math.min(...bay.facade.map(edge=>edge.curve ?
        App.geom.curveDistance(edge.curve,x,y) : segmentDistance(edge.a,edge.b,x,y))));
      return {bay,distance:Math.max(...distances)};
    }).filter(entry=>entry.distance<=tolerance).sort((a,b)=>a.distance-b.distance);
    if (matches.length>1 && matches[1].distance-matches[0].distance < 1) return undefined;
    return matches[0]?.bay;
  }

  function defaultWindowSills(windows, baySills, topY){
    // 同一排相接的直窗与转角弧窗统一下沿；明确的飘窗台面优先。
    const sills = windows.map((r,i) => baySills[i] ?? (Math.abs(r[1] - topY) < 60 ? 1400 : 900));
    if (!windows.some(r => r[4])) return sills;

    const tolerance = 20, buckets = new Map();
    const bucketKey = (x, y) => `${x}:${y}`;
    const ends = windows.map((window, index) => {
      return modelWindowEnds(window).map(([x,y]) => {
        const col = Math.floor(x / tolerance), row = Math.floor(y / tolerance);
        const point = {x, y, col, row, index}, key = bucketKey(col, row);
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(point);
        return point;
      });
    });

    const visited = new Set();
    windows.forEach((window, index) => {
      if (!window[4] || visited.has(index)) return;
      const run = [index];
      visited.add(index);
      for (let queue = 0; queue < run.length; queue++){
        for (const {x,y,col,row} of ends[run[queue]]){
          for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++){
            for (const point of buckets.get(bucketKey(col + dx, row + dy)) || []){
              if (visited.has(point.index) || baySills[point.index] !== baySills[index] ||
                  Math.hypot(x - point.x, y - point.y) > tolerance) continue;
              visited.add(point.index);
              run.push(point.index);
            }
          }
        }
      }
      const sill = run.reduce((height, i) => Math.min(height, sills[i]), Infinity);
      run.forEach(i => { sills[i] = sill; });
    });
    return sills;
  }

  function bayStructures(rooms, walls){
    const interiors = rooms.filter(room => !isBay(room) && !outdoors(room))
      .map(room => ({id:room.id,edges:roomEdges(room)}));
    return rooms.filter(isBay).map(room => {
      const edges = roomEdges(room), mouths = bayOpenings(edges,room,interiors);
      const facade = edges.filter(edge => !mouths.some(mouth => mouth.i === edge.i));
      return {id:room.id,roomId:mouths.find(edge => edge.roomId)?.roomId,
        bounds:App.geom.bbox(room.poly),sill:baySill(room),sillSource:room.bay?.sillSource ?? 'ai',mouths,facade,
        lintels:mouths.map(edge => bayLintel(edge,walls)).filter(Boolean)};
    });
  }

  // An unspecified full wall follows its adjacent rooms. A measured wall and a parapet
  // retain their own height. Mesh generation uses a derived span, never edits the Plan.
  function ceilingWallHeights(walls,scene,rooms){
    if (!scene || (scene.baseHeight===2800 && !Object.values(scene.rooms).some(r=>r.baseHeight))) return walls;
    const boundaries=rooms.filter(r=>!outdoors(r)).map(r=>({height:App.ceilingModel.baseHeight(scene,r.id),outline:r.poly}));
    return walls.map(w=>{
      if (w[5]!==undefined || w[4]==='low') return w;
      const along=alongAxis(w), across=1-along, curve=w[6];
      const tolerance=(curve ? curve.thickness : w[across+2]-w[across])/2+contact;
      const nearby=boundaries.filter(({outline})=>outline.some((a,i)=>{
        const b=outline[(i+1)%outline.length];
        if (curve) return App.geom.curveDistance(curve,(a[0]+b[0])/2,(a[1]+b[1])/2)<=tolerance;
        const overlap=Math.min(w[along+2],Math.max(a[along],b[along]))-Math.max(w[along],Math.min(a[along],b[along]));
        return overlap>contact && Math.abs(b[across]-a[across])<contact &&
          Math.abs((a[across]+b[across]-w[across]-w[across+2])/2)<=tolerance;
      }));
      const span=[...w];
      span[5]=nearby.length ? Math.max(...nearby.map(r=>r.height)) : scene.baseHeight;
      return span;
    });
  }

  function wallLimit(opening,walls,defaultHeight,measuredOnly){
    let limit=Infinity;
    for (const wall of walls){
      if (wall.kind==='low' || (measuredOnly && wall.height===undefined)) continue;
      let attached=Boolean(openingRange(opening,wall));
      if (!attached && !opening.curve && !wall.curve){
        const win=opening.rect, rect=wall.rect, along=alongAxis(win), across=1-along;
        attached=alongAxis(rect)===along &&
          (Math.abs(rect[along+2]-win[along])<=contact || Math.abs(rect[along]-win[along+2])<=contact) &&
          rect[across]<win[across+2] && rect[across+2]>win[across];
      }
      if (attached) limit=Math.min(limit,wall.height ?? defaultHeight);
    }
    return Math.floor(Number.isFinite(limit) ? limit : defaultHeight);
  }

  globalThis.InteriorWindowHeights={normalizeWindow,normalizeBay,normalizeMap,wallLimit};
  if (!App) return;

  // The plan editor and Three.js resolve the same millimetre values, independent of the view cut.
  function resolveLayout(plan,allWalls,wins,rooms,scene,demolished,ignoreUnmeasured=false){
    const ids=[], active=[];
    allWalls.forEach((wall,i) => {
      if (!demolished.includes('w'+i)){ active.push(wall); ids.push('w'+i); }
    });
    const walls=ceilingWallHeights(active,scene,rooms);
    const bays=bayStructures(rooms,walls), matches=wins.map(win=>matchingBay(win,bays));
    const topY=Math.min(...walls.map(w=>w[1]),...wins.map(w=>w[1]));
    const sills=defaultWindowSills(wins,matches.map(b=>b?.sill),topY);
    const heightWalls=walls.map(rect=>({rect,curve:rect[6],height:rect[5],kind:rect[4]}));
    const heights=wins.map((win,index)=>{
      const saved=plan.windowHeights?.['win'+index], bay=matches[index];
      const limit=wallLimit({rect:win,curve:win[4]},heightWalls,scene?.baseHeight ?? (ignoreUnmeasured ? 30000 : App.plan.DEFAULT_WALL_HEIGHT),ignoreUnmeasured);
      const head=saved?.head ?? Math.min(2400,limit);
      const sill=bay?.sill ?? saved?.sill ?? Math.max(0,Math.min(sills[index],head-1));
      const sillSource=bay ? bay.sillSource : saved?.sillSource ?? 'ai';
      const headSource=saved?.headSource ?? 'ai';
      return {sill,head,sillSource,headSource,limit,bayId:bay?.id,
        origin:saved?.origin ?? {sill:Math.round(sill),head,sillSource,headSource}};
    });
    return {walls,wallIds:ids,bays,heights};
  }
  function layout(scene = App.store.ui.ceilingPreview ?? App.store.state?.ceiling){
    return resolveLayout(App.store.PLAN,App.store.WALLS,App.store.WINS,App.store.ROOMS,scene,App.store.state?.demolished ?? []);
  }
  function validateScene(plan,ceiling,demolished=[],ignoreUnmeasured=false){
    if (!plan.windowHeights && !plan.rooms.some(room=>room.bay?.sillHeight!==undefined)) return;
    const walls=plan.walls.map(wall=>{
      if (Array.isArray(wall)) return wall;
      const curve=App.geom.curvedSpan(wall);
      return [...App.geom.curveBounds(curve),wall.kind,wall.height,curve];
    });
    const wins=plan.wins.map(win=>{
      if (Array.isArray(win)) return win;
      const curve=App.geom.curvedSpan(win);
      return [...App.geom.curveBounds(curve),curve];
    });
    const rooms=plan.rooms.map(r=>r.arcs?.length ? {...r,vertices:r.poly,poly:App.geom.roomOutline(r)} : r);
    const {heights}=resolveLayout(plan,walls,wins,rooms,ceiling,demolished,ignoreUnmeasured);
    const editedBays=new Set(plan.rooms.filter(r=>r.bay?.origin || r.bay?.sillSource).map(r=>r.id));
    heights.forEach(({sill,head,limit,bayId},i)=>{
      if (!plan.windowHeights?.['win'+i] && !editedBays.has(bayId)) return;
      if (head>limit || sill>=head) throw new Error(App.core.tr(
        `窗 ${i+1} 标高无效。窗顶须高于窗台且不超过墙高 ${limit} mm`,
        `Invalid elevations for window ${i+1}. The head must be above the sill and within the ${limit} mm wall.`));
    });
  }
  function syncBaySills(plan){
    if (!plan.windowHeights || !App.store.ROOMS.some(isBay)) return;
    const bays=bayStructures(App.store.ROOMS,App.store.WALLS);
    for (const [id,window] of Object.entries(plan.windowHeights)){
      const match=matchingBay(App.store.WINS[+id.slice(3)],bays);
      if (!match) continue;
      // The stored fallback also represents the installed plan for JSON/CAD consumers.
      window.sill=Math.min(window.head-1,Math.round(match.sill));
      window.sillSource=match.sillSource;
    }
  }
  let lastPlan,lastContext,lastHeights;
  function values(index){
    const scene=App.store.ui.ceilingPreview ?? App.store.state?.ceiling;
    const context=JSON.stringify([App.store.state?.demolished,scene?.baseHeight,
      Object.entries(scene?.rooms ?? {}).map(([id,room])=>[id,room.baseHeight])]);
    if (App.store.planRev!==lastPlan || context!==lastContext){
      lastHeights=layout(scene).heights;
      lastPlan=App.store.planRev; lastContext=context;
    }
    return lastHeights[index];
  }
  function bayValues(room){
    if (!room || !isBay(room)) return null;
    const sillHeight=baySill(room), sillSource=room.bay?.sillSource ?? 'ai';
    return {sillHeight,sillSource,origin:room.bay?.origin ?? {sillHeight,sillSource}};
  }
  function install(plan){
    const result=App.plan.sanitizePlan(plan);
    if (!result.ok || result.errors.length) throw new Error(result.errors.join(' · '));
    App.store.mutate(()=>{
      App.store.installPlan(result.plan);
      App.draw2d.renderOpenings();
    });
  }
  function setWindow(index, changes, restore=false){
    const current=values(index);
    if (!current) throw new Error(App.core.tr('窗户不存在','Window not found'));
    const {origin,bayId,limit}=current;
    const next={sill:Math.round(current.sill),head:current.head,
      sillSource:current.sillSource,headSource:current.headSource};
    for (const field of ['sill','head']){
      if (restore===true || restore===field){
        next[field]=origin[field]; next[field+'Source']=origin[field+'Source'];
      } else if (Object.hasOwn(changes,field) && (field!=='sill' || !bayId)){
        next[field]=changes[field]; next[field+'Source']='user';
      }
    }
    if (bayId){next.sill=Math.round(current.sill); next.sillSource=current.sillSource;}
    const saved=normalizeWindow({...next,origin});
    if (next.head>limit || (bayId && next.head<=current.sill))
      throw new Error(App.core.tr(`窗顶标高应高于窗台且不超过墙高 ${limit} mm`,`The head must be above the sill and at or below the wall height of ${limit} mm`));
    const plan=App.store.PLAN, id='win'+index;
    if (restore && next.sill===Math.round(current.sill) && next.head===current.head &&
        next.sillSource===current.sillSource && next.headSource===current.headSource) return;
    install({...plan,windowHeights:{...plan.windowHeights,[id]:saved}});
  }
  function setBay(id,height,restore=false){
    const plan=App.store.PLAN, room=plan.rooms.find(r=>r.id===id), current=bayValues(room);
    if (!current) throw new Error(App.core.tr('飘窗台不存在','Bay window not found'));
    const next=restore ? current.origin : {sillHeight:height,sillSource:'user'};
    if (restore && next.sillHeight===current.sillHeight && next.sillSource===current.sillSource) return;
    const changed=normalizeBay({...next,origin:current.origin});
    if (layout().heights.some(w=>w.bayId===id && changed.sillHeight>=Math.min(w.head,w.limit)))
      throw new Error(App.core.tr('台面须低于相接窗户的窗顶','The platform must remain below each adjoining window head'));
    install({...plan,rooms:plan.rooms.map(r=>r===room ? {...r,bay:{...r.bay,...changed}} : r)});
  }

  function panel(sel){
    const tr=App.core.tr, room=sel?.kind==='room' && App.plan.roomDef(sel.id);
    const bay=bayValues(room);
    const win=sel?.kind==='window' && /^win(0|[1-9]\d*)$/.test(sel.id) && values(+sel.id.slice(3));
    if (!win && !bay) return null;
    const label=s=>s==='drawing' ? tr('图纸标注','Drawing') : s==='user' ? tr('手工设定','Manual') : tr('估算','Estimated');
    const input=(id,name,value,src,min,max,disabled=false)=>
      `<label>${name} (mm) · ${label(src)}<input type="number" id="${id}" step="1" min="${min}" max="${max}" value="${value}" ${disabled?'disabled':''}></label>`;
    const inputs=bay ? input('baySillHeight',tr('台面标高','Platform elevation'),bay.sillHeight,bay.sillSource,1,2500) :
      input('windowSill',win.bayId ? tr('窗台标高（随台面）','Sill elevation (from platform)') : tr('窗台标高','Sill elevation'),
        win.sill,win.sillSource,0,win.head-1,!!win.bayId)+
      input('windowHead',tr('窗顶标高','Head elevation'),win.head,win.headSource,Math.floor(win.sill)+1,win.limit);
    const presets=win && !win.bayId ? [['900',tr('普通窗','Standard')],['0',tr('落地窗','Floor level')],['1200',tr('高窗','High sill')]]
      .map(([s,name])=>`<button class="btn" data-sill-preset="${s}" type="button">${name}</button>`).join('') : '';
    const resets=win ? ['sill','head'].filter(field=>(!win.bayId || field!=='sill') &&
      (win[field]!==win.origin[field] || win[field+'Source']!==win.origin[field+'Source'])) : [];
    const restoreButtons=win ? resets.map(field=>`<button type="button" class="btn" data-restore-height="${field}">${field==='sill' ?
      tr('恢复窗台原值','Restore original sill') : tr('恢复窗顶原值','Restore original head')}</button>`).join('') :
      '<button class="btn" id="restoreWindowHeight" type="button">'+tr('恢复识别值','Restore original')+'</button>';
    const go=win?.bayId ? `<button class="btn" id="editBayPlatform" type="button">${tr('调整台面','Edit platform')}</button>` : '';
    return `<section id="windowHeightPanel"><h3>${bay?tr('飘窗台','Bay platform'):tr('窗户','Window')+' '+(+sel.id.slice(3)+1)}</h3>
      <div class="form">${inputs}</div>${win ? `<p class="muted">${tr('窗洞净高','Opening height')} ${Math.round(win.head-win.sill)} mm · ${tr('墙高','Wall height')} ${win.limit} mm</p>` : ''}
      <div class="actions">${presets}${go}${restoreButtons}</div></section>`;
  }
  function bind(sel){
    const el=App.core.$('#windowHeightPanel');
    if (!el) return;
    const index=sel.kind==='window' ? +sel.id.slice(3) : -1;
    function apply(fn){
      try{fn();}catch(err){ App.core.toast(err.message); App.panel.renderPanel(); }
    }
    for (const [id,field] of [['windowSill','sill'],['windowHead','head'],['baySillHeight','sillHeight']]){
      const input=el.querySelector('#'+id);
      if (!input || input.disabled) continue;
      input.onchange=()=>{
        if(!input.reportValidity() || !Number.isFinite(input.valueAsNumber)) return;
        apply(()=>field==='sillHeight' ? setBay(sel.id,input.valueAsNumber) : setWindow(index,{[field]:input.valueAsNumber}));
      };
    }
    for (const preset of el.querySelectorAll('[data-sill-preset]')){
      preset.onclick=()=>apply(()=>setWindow(index,{sill:+preset.dataset.sillPreset,head:Math.min(2400,values(index).limit)}));
    }
    for (const button of el.querySelectorAll('[data-restore-height]')){
      button.onclick=()=>apply(()=>setWindow(index,{},button.dataset.restoreHeight));
    }
    const restoreBay=el.querySelector('#restoreWindowHeight');
    if (restoreBay) restoreBay.onclick=()=>apply(()=>setBay(sel.id,null,true));
    const go=el.querySelector('#editBayPlatform');
    if (go) go.onclick=()=>App.interact.select({kind:'room',id:values(index).bayId});
  }
  App.windowHeight={...globalThis.InteriorWindowHeights,layout,resolveLayout,validateScene,syncBaySills,values,bayValues,setWindow,setBay,panel,bind,
    outdoors,isBay,segmentDistance,alongAxis,openingRange,wrapped};
})();
