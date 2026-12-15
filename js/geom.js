/* 几何计算、材质图案和家具图例。
 * 依赖 App.store、App.plan、App.core。
 */
(() => {
  'use strict';
  const App = globalThis.App;

  let matPat = {};                     // 材料 key → SVG pattern id（buildDefs 生成）
  function clearMaterialPatterns(){ matPat = {}; }
  function normRect(r){
    if (Array.isArray(r)) r = r.slice(0, 4);
    else if (r && typeof r === 'object') r = [r.x0, r.y0, r.x1, r.y1];
    else return null;
    const v = r.map(Number);
    if (v.length < 4 || v.some(x => !Number.isFinite(x))) return null;
    return [Math.min(v[0], v[2]), Math.min(v[1], v[3]), Math.max(v[0], v[2]), Math.max(v[1], v[3])];
  }
  function normPoint(p){
    if (!Array.isArray(p) || p.length < 2) return null;
    const v = p.slice(0, 2).map(Number);
    return v.every(Number.isFinite) ? v : null;
  }
  function normPoly(p){
    if (!Array.isArray(p)) return null;
    const out = p.map(normPoint).filter(Boolean);
    while (out.length > 3 && out[0][0] === out.at(-1)[0] && out[0][1] === out.at(-1)[1]) out.pop();
    return out.length >= 3 ? out : null;
  }
  const polyCenter = poly => [Math.round(poly.reduce((a,p) => a + p[0], 0)/poly.length), Math.round(poly.reduce((a,p) => a + p[1], 0)/poly.length)];

  // 在 x 向右、y 向下的平面内，正角度沿顺时针方向。
  function arcGeometry(from, to, degrees, thickness = 0){
    if (![from, to].every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) ||
        !Number.isFinite(degrees) || Math.abs(degrees) < .5 || Math.abs(degrees) > 180) return null;
    const dx = to[0] - from[0], dy = to[1] - from[1], chord = Math.hypot(dx, dy);
    const sweep = degrees * Math.PI / 180, half = sweep / 2;
    const radius = chord / (2 * Math.sin(Math.abs(half)));
    const offset = Math.abs(degrees) === 180 ? 0 : .5 / Math.tan(half);
    const cx = from[0] / 2 + to[0] / 2 - dy * offset;
    const cy = from[1] / 2 + to[1] / 2 + dx * offset;
    const outer = radius + thickness / 2;
    if (!(radius > thickness / 2) || ![cx - outer, cx + outer, cy - outer, cy + outer].every(Number.isFinite)) return null;
    return {cx, cy, radius, start:Math.atan2(from[1] - cy, from[0] - cx), sweep, thickness};
  }

  function curvePoint(curve, fraction, offset = 0){
    const angle = curve.start + curve.sweep * fraction, radius = curve.radius + offset;
    return [curve.cx + radius * Math.cos(angle), curve.cy + radius * Math.sin(angle)];
  }
  function curveFraction(curve, angle){
    const turn = 2 * Math.PI, delta = (angle - curve.start) * Math.sign(curve.sweep);
    const fraction = ((delta % turn + turn) % turn) / Math.abs(curve.sweep);
    return fraction <= 1 ? fraction : null;
  }
  function closestCurvePoint(curve, x, y, offset = 0){
    const fraction = curveFraction(curve, Math.atan2(y - curve.cy, x - curve.cx));
    if (fraction !== null) return curvePoint(curve, fraction, offset);
    const a = curvePoint(curve, 0, offset), b = curvePoint(curve, 1, offset);
    return Math.hypot(x - a[0], y - a[1]) <= Math.hypot(x - b[0], y - b[1]) ? a : b;
  }
  function curveDistance(curve, x, y){
    const [px, py] = closestCurvePoint(curve, x, y);
    return Math.hypot(x - px, y - py);
  }
  function curveBounds(curve){
    const samples = [0, 1];
    for (let n = 0; n < 4; n++){
      const fraction = curveFraction(curve, n * Math.PI / 2);
      if (fraction !== null) samples.push(fraction);
    }
    const points = samples.flatMap(t => [curvePoint(curve, t, -curve.thickness / 2), curvePoint(curve, t, curve.thickness / 2)]);
    return [Math.min(...points.map(p => p[0])), Math.min(...points.map(p => p[1])),
            Math.max(...points.map(p => p[0])), Math.max(...points.map(p => p[1]))];
  }
  function curveSamples(curve, offset = 0){
    // 把 3D 弦与圆弧间的偏差控制在约 0.5mm，限制单段网格规模。
    const maxStep = 2 * Math.acos(1 - Math.min(1, .5 / (curve.radius + curve.thickness / 2)));
    const steps = Math.min(128, Math.max(2, Math.ceil(Math.abs(curve.sweep) / maxStep)));
    return Array.from({length:steps + 1}, (_, i) => curvePoint(curve, i / steps, offset));
  }
  function curveOutline(curve, width = curve.thickness){
    return [...curveSamples(curve, width / 2), ...curveSamples(curve, -width / 2).reverse()];
  }
  function curvedSpan(raw){
    if (!Number.isFinite(raw?.thickness) || raw.thickness <= 0) return null;
    return arcGeometry(raw.from, raw.to, raw.sweep, raw.thickness);
  }
  const arcFields = raw => ({from:[...raw.from], to:[...raw.to], sweep:raw.sweep, thickness:raw.thickness});
  const isCurvedSpan = raw => raw && typeof raw === 'object' && !Array.isArray(raw) &&
    ['from', 'to', 'sweep', 'thickness'].some(key => Object.hasOwn(raw, key));

  function roomCurves(room){
    if (!room.arcs?.length) return new Map();
    const poly = room.vertices || room.poly;
    return new Map(room.arcs.map(({edge, sweep}) => [edge, arcGeometry(poly[edge], poly[(edge + 1) % poly.length], sweep)]));
  }
  function roomOutline(room){
    if (!room.arcs?.length) return room.poly;
    const curves = roomCurves(room);
    return room.poly.flatMap((p, i) => {
      const curve = curves.get(i);
      return curve ? [p, ...curveSamples(curve).slice(1, -1)] : [p];
    });
  }

  const patURL = k => `url(#${matPat[App.plan.matKey(k)] || 'm-tile800'})`;
  const { FURNITURE_CATALOG, LIB, types, typeColor } = globalThis.InteriorFurnitureCatalog;
  const drawingItemTypes = new Set(types);
  const componentCount = items => items.filter(f => f.type === 'component').length;
  function isStructuralFurniture(item){
    const model = App.openFurnitureModels?.get(item?.modelId);
    if (model?.kind === 'architecture' || model?.category === '建筑构件') return true;
    if (item?.type !== 'component') return false;
    if (item.parts?.some(part => part.shape === 'stairs' || part.shape === 'winder')) return true;
    // Older drawing imports also use component for seating and decorative pieces.
    const name = item.name?.trim() || '';
    return /(?:楼梯(?:构件|梯段|平台|及中间平台)?|梯段|电梯(?:井|轿厢)?|井体|竖井|梯井|管井|管道井|风井|烟道|结构柱|承重柱|结构梁|承重梁|过梁|女儿墙|栏杆|门垛)$/.test(name) ||
      /\b(?:stairs?|staircase|stairway|stair landing|elevator|lift shaft|(?:elevator|service|duct) shaft|structural (?:column|beam)|parapet|guardrail)$/i.test(name);
  }

  let _n = 1;
  const uid = () => 'f' + Date.now().toString(36) + (_n++);
  const F = (type,name,cx,cy,w,d,rot=0,color) => ({id:uid(),type,name,cx,cy,w,d,rot,color:color||typeColor(type)});

  function wrapRotation(angle){
    const rot = Number.isFinite(angle) ? angle % 360 : 0;
    return rot < 0 ? rot + 360 : rot;
  }
  function winderPoints(pivot, edges, steps){
    const inFootprint = point => Array.isArray(point) && point.length === 2 &&
      Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[0]) <= .5 && Math.abs(point[1]) <= .5;
    if (!inFootprint(pivot) || !Array.isArray(edges) || edges.length !== steps + 1 ||
        !Array.from(edges).every(inFootprint)) return null;
    const [px, pz] = pivot;
    let direction = 0, sweep = 0;
    for (let i = 0; i < steps; i++){
      const ax = edges[i][0] - px, az = edges[i][1] - pz;
      const bx = edges[i + 1][0] - px, bz = edges[i + 1][1] - pz;
      const cross = ax * bz - az * bx;
      if (Math.abs(cross) <= 1e-9 || (direction && Math.sign(cross) !== direction)) return null;
      direction = Math.sign(cross);
      sweep += Math.abs(Math.atan2(cross, ax * bx + az * bz));
    }
    if (sweep >= 2 * Math.PI - 1e-8) return null;
    return {pivot: [...pivot], edges: edges.map(point => [...point])};
  }
  function normalizeComponentParts(input){
    const parts = [];
    if (!Array.isArray(input)) return parts;
    for (const p of input.slice(0, 48)){
      if (!p || !['box', 'cylinder', 'stairs', 'winder'].includes(p.shape)) continue;
      const {shape, x, z, w, d, y, h, steps} = p;
      if (![x, z, w, d, y, h].every(Number.isFinite) || Math.abs(x) > .5 || Math.abs(z) > .5 ||
          w <= 0 || w > 1 || d <= 0 || d > 1 || y < 0 || h <= 0 || y + h > 10000) continue;
      const part = {shape, x, z, w, d, y, h};
      if (shape === 'stairs' || shape === 'winder'){
        if (!Number.isInteger(steps) || steps < (shape === 'winder' ? 2 : 1) || steps > 32) continue;
        part.steps = steps;
      }
      if (shape === 'winder'){
        const points = winderPoints(p.pivot, p.edges, steps);
        if (!points) continue;
        Object.assign(part, points);
      }
      if (Number.isFinite(p.rot)) part.rot = wrapRotation(p.rot);
      if (typeof p.color === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(p.color)) part.color = p.color;
      parts.push(part);
    }
    return parts;
  }
  const tableTopType = type => type === 'coffeetable' || type === 'sidetable';
  const tableTopShapes = ['rect', 'round', 'oval'];
  const tableTopShape = f => f.topShape || (f.type === 'sidetable' ? 'oval' : 'rect');
  const tableHeight = f => f.height ?? (f.type === 'sidetable' ? 545 : 400);
  const sofaCushions = (type,w) => type === 'armchair' ? 1 : w >= 2900 ? 4 : w > 2200 ? 3 : 2;
  const sinkBasins = w => w >= 750 ? 2 : 1;
  const vanityBasins = w => w >= 1100 ? 2 : 1;
  const roundTablePlaces = w => w >= 1500 ? 8 : w >= 1200 ? 6 : 4;
  function normalizeFurn(f){
    if (!f || typeof f !== 'object') return null;
    const cx = +f.cx, cy = +f.cy, w = +f.w, d = +f.d;
    if (![cx, cy, w, d].every(Number.isFinite) || w <= 0 || d <= 0) return null;
    const type = String(f.type || 'box');
    const parts = type === 'component' ? normalizeComponentParts(f.parts) : null;
    if (parts && !parts.length) return null;
    const item = {
      id: String(f.id || uid()), type, name: String(f.name || type), cx, cy, w, d,
      ...(f.nameCustomized === true ? {nameCustomized:true} : {}),
      rot: wrapRotation(+f.rot),
      color: /^#[0-9a-f]{3,8}$/i.test(f.color || '') ? f.color : (App.ceilingFurniture?.is({type}) ? App.ceilingFurniture.defaults(type).color : typeColor(type)),
      ...(parts ? {parts} : {}),
    };
    const model = App.openFurnitureModels?.get(f.modelId);
    const ceilingModel = model?.ceilingMount === type;
    if (model && (model.type === type || model.legacyType === type || ceilingModel)){
      item.modelId = model.id;
      if (!item.nameCustomized && model.legacyNames?.includes(item.name)) item.name = model.name;
    }
    if (App.ceilingFurniture?.is(item)){
      item.ceiling = App.ceilingFurniture.normalizeMount(f);
      if (ceilingModel){
        item.ceiling.hang ??= 0;
        item.bodyHeight = App.furnitureHeight.normalize(f).bodyHeight ?? model.h;
      }
    } else Object.assign(item, App.furnitureHeight.normalize(f));
    // 落地灯、台灯、壁灯的亮度与色温（吊顶灯具仍在 ceiling 里）。
    const light = App.lampModel?.isLightType(type) && App.lampModel.normalizeLight(f.light);
    if (light) item.light = light;
    if (type === 'cornersofa' && ['left', 'right'].includes(f.handedness)) item.handedness = f.handedness;
    if (tableTopType(type)){
      if (tableTopShapes.includes(f.topShape)) item.topShape = f.topShape;
      if (Number.isFinite(f.height) && f.height >= 200 && f.height <= 800) item.height = f.height;
    }
    return item;
  }
  function catalogItemDetails(entry){
    if (!Array.isArray(entry)) return entry;
    const [type,name,w,d,color,options] = entry;
    return {...options,type,name,w,d,color};
  }
  function placeCatalogItem(entry,cx,cy){
    const item = catalogItemDetails(entry);
    if (!item) return null;
    return normalizeFurn({...item,id:uid(),cx,cy,rot:item.rot ?? 0});
  }
  /* ======================= 几何工具 ======================= */
  function roomArea(room){
    const poly = room.vertices || room.poly, curves = roomCurves(room), [ox, oy] = poly[0];
    let twiceArea = 0;
    poly.forEach(([x, y], i) => {
      const [nx, ny] = poly[(i + 1) % poly.length], curve = curves.get(i);
      twiceArea += (x - ox) * (ny - oy) - (nx - ox) * (y - oy);
      if (curve) twiceArea += curve.radius ** 2 * (curve.sweep - Math.sin(curve.sweep));
    });
    return Math.abs(twiceArea) / 2e6;
  }
  function roomPerimeter(room){
    const poly = room.vertices || room.poly, curves = roomCurves(room);
    return poly.reduce((sum, p, i) => {
      const q = poly[(i + 1) % poly.length], curve = curves.get(i);
      return sum + (curve ? curve.radius * Math.abs(curve.sweep) : Math.hypot(q[0] - p[0], q[1] - p[1]));
    }, 0) / 1000;
  }
  const bbox = poly => { const xs = poly.map(p=>p[0]), ys = poly.map(p=>p[1]); return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)]; };
  function aabb(f){ const a = f.rot*Math.PI/180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)); return {hw:f.w/2*c + f.d/2*s, hh:f.w/2*s + f.d/2*c}; }
  const fmt = (n, d=2) => n.toFixed(d);
  const norm = a => ((Math.round(a) % 360) + 360) % 360;
  const wallLength = w => w[6] ? w[6].radius * Math.abs(w[6].sweep) : Math.max(w[2]-w[0], w[3]-w[1]);
  function snapRects(){ return App.store.WALLS.filter((w,i) => !w[6] && !App.store.state.demolished.includes('w'+i)).concat(App.store.WINS.filter(w => !w[4])); }
  function snapCurves(){ return App.store.WALLS.filter((w,i) => w[6] && !App.store.state.demolished.includes('w'+i)).map(w => w[6]).concat(App.store.WINS.map(w => w[4]).filter(Boolean)); }

  /* ======================= 颜色 / 材质图案 ======================= */
  function hex2rgb(h){ h = h.replace('#',''); if (h.length===3) h = h.split('').map(c=>c+c).join(''); const n = parseInt(h,16); return [(n>>16)&255,(n>>8)&255,n&255]; }
  function shade(h,k){ const f = v => Math.max(0,Math.min(255,Math.round(k>1 ? v+(255-v)*(k-1)*2 : v*k))); return '#'+hex2rgb(h).map(v=>f(v).toString(16).padStart(2,'0')).join(''); }

  function buildDefs(){
    const plank = (id,base,line) => `<pattern id="m-${id}" patternUnits="userSpaceOnUse" width="1800" height="360">
      <rect width="1800" height="360" fill="${base}"/>
      <path d="M0 0H1800M0 180H1800M1200 0V180M600 180V360" stroke="${line}" stroke-width="10"/>
      <path d="M100 70Q500 60 900 85T1700 75M200 260Q700 250 1100 275T1750 262" stroke="${line}" stroke-width="5" fill="none" opacity=".45"/></pattern>`;
    const tile = (id,size,base,line) => `<pattern id="m-${id}" patternUnits="userSpaceOnUse" width="${size}" height="${size}">
      <rect width="${size}" height="${size}" fill="${base}"/><path d="M0 0H${size}M0 0V${size}" stroke="${line}" stroke-width="10"/></pattern>`;
    // 内置图案固定成默认样式；方案里自定义的材料按 sw 生成纯色地砖图案
    const BUILTIN = ['wood','walnut','tile800','tile600','antislip','marble','terrazzo','carpet'];
    clearMaterialPatterns();
    BUILTIN.forEach(k => matPat[k] = 'm-' + k);
    const extra = Object.keys(App.store.MATS).filter(k => !BUILTIN.includes(k)).map((k, i) => {
      const base = /^#[0-9a-f]{3,8}$/i.test(App.store.MATS[k].sw) ? App.store.MATS[k].sw : '#e5e0d6';
      matPat[k] = 'mx' + i;
      return `<pattern id="mx${i}" patternUnits="userSpaceOnUse" width="600" height="600">
      <rect width="600" height="600" fill="${base}"/><path d="M0 0H600M0 0V600" stroke="${shade(base,.92)}" stroke-width="8"/></pattern>`;
    }).join('');
    App.core.$('#defs').innerHTML =
      plank('wood','#dcc09a','#bf9d70') + plank('walnut','#a57c56','#80593a') +
      tile('tile800',800,'#ece7de','#d3cabb') + tile('tile600',600,'#e2e6e3','#c4cbc6') + tile('antislip',300,'#d6dbd7','#b3bab4') +
      `<pattern id="m-marble" patternUnits="userSpaceOnUse" width="1200" height="1200">
      <rect width="1200" height="1200" fill="#f3f0ea"/><path d="M0 0H1200M0 0V1200" stroke="#dcd5c8" stroke-width="10"/>
      <path d="M-50 300C250 260 380 520 700 470S1100 640 1260 600M200 1200C300 950 520 980 640 820" stroke="#d6cfc2" stroke-width="12" fill="none"/></pattern>
    <pattern id="m-terrazzo" patternUnits="userSpaceOnUse" width="500" height="500">
      <rect width="500" height="500" fill="#e8e1d5"/>
      <circle cx="60" cy="80" r="22" fill="#b9a58c"/><circle cx="310" cy="140" r="16" fill="#8fa3a0"/><circle cx="190" cy="330" r="26" fill="#c9b7a2"/>
      <circle cx="420" cy="400" r="18" fill="#a88f76"/><circle cx="90" cy="440" r="12" fill="#8fa3a0"/><circle cx="440" cy="40" r="10" fill="#b9a58c"/></pattern>
    <pattern id="m-carpet" patternUnits="userSpaceOnUse" width="120" height="120">
      <rect width="120" height="120" fill="#c9c3d3"/><circle cx="30" cy="30" r="8" fill="#bab3c6"/><circle cx="90" cy="90" r="8" fill="#bab3c6"/></pattern>
    <pattern id="grid" patternUnits="userSpaceOnUse" width="1000" height="1000">
      <path d="M500 0V1000M0 500H1000" stroke="#e5dfd3" stroke-width="8"/><path d="M0 0V1000M0 0H1000" stroke="#d8d0c1" stroke-width="14"/></pattern>` + extra;
  }

  /* ======================= 家具图例 ======================= */
  const ST = 'stroke="#3d3a34" stroke-width="1" vector-effect="non-scaling-stroke"';
  const rc = (x,y,w,h,f,ex='') => `<rect x="${x}" y="${y}" width="${Math.max(0,w)}" height="${Math.max(0,h)}" fill="${f}" ${ST} ${ex}/>`;
  const ec = (cx,cy,rx,ry,f,ex='') => `<ellipse cx="${cx}" cy="${cy}" rx="${Math.max(0,rx)}" ry="${Math.max(0,ry)}" fill="${f}" ${ST} ${ex}/>`;
  const ln = (x1,y1,x2,y2,ex='') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" ${ST} ${ex}/>`;
  const pa = (d,f='none',ex='') => `<path d="${d}" fill="${f}" ${ST} ${ex}/>`;
  const DASH = 'stroke-dasharray="4 3"';

  // 折线上按弧长取点和室内侧法线（窗帘平面图例与三维共用同一局部坐标：+y 指向室内）。
  function pathSampler(points){
    const segments = [];
    let length = 0;
    for (let i = 1; i < points.length; i++){
      const [x, y] = points[i - 1], dx = points[i][0] - x, dy = points[i][1] - y, len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      segments.push({x, y, ux:dx / len, uy:dy / len, len, start:length});
      length += len;
    }
    // 局部 +y 为室内：轨道总体沿 +x 时取 (−uy,ux)，沿 −x 时取反，弧线两端也保持同一侧。
    const flip = points.length > 1 && points.at(-1)[0] < points[0][0] ? -1 : 1;
    const at = distance => {
      const s = segments.find(item => item.start + item.len >= distance - 1e-9) || segments.at(-1);
      const t = Math.max(0, Math.min(s.len, distance - s.start));
      return {x:s.x + s.ux * t, y:s.y + s.uy * t, nx:-s.uy * flip, ny:s.ux * flip};
    };
    return segments.length ? {length, at} : null;
  }
  function drapeTrack(f, w){
    const frame = f?.placement?.kind === 'window' && App.placement?.drapeFrame?.(f);
    return frame?.points?.length >= 2 ? frame.points : [[-w / 2, 0], [w / 2, 0]];
  }
  function drapeSVG(w, d, c, f){
    const track = pathSampler(drapeTrack(f, w));
    if (!track) return rc(-w / 2, -d / 2, w, d, c);
    const half = track.length / 2;
    const line = points => points.map(([x, y], i) => (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)).join('');
    const wave = (from, to, offset, amp, pitch) => {
      const points = [], n = Math.max(2, Math.round((to - from) / (pitch / 2)));
      for (let i = 0; i <= n; i++){
        const p = track.at(from + (to - from) * i / n), k = offset + (i % 2 ? amp : -amp);
        points.push([p.x + p.nx * k, p.y + p.ny * k]);
      }
      return line(points);
    };
    const railCount = Math.max(2, Math.ceil(track.length / 200) + 1);
    const rail = Array.from({length:railCount}, (_, i) => {
      const p = track.at(track.length * i / (railCount - 1)); return [p.x, p.y];
    });
    let svg = `<path d="${line(rail)}" fill="none" stroke="transparent" stroke-width="${Math.max(d, 120)}" pointer-events="stroke"/>`;
    svg += pa(line(rail), 'none', 'stroke-opacity=".55"');
    const layers = App.furnitureHeight.drapeLayers(f?.type === 'drape' ? f : {layer:'double'});
    for (const {name, open} of layers){
      const offset = layers.length > 1 ? (name === 'sheer' ? -d * .25 : d * .22) : 0;
      const stack = half * (.15 + .85 * (1 - open));
      const sheer = name === 'sheer', amp = sheer ? Math.min(14, d * .12) : Math.min(28, d * .2);
      const colour = sheer ? '#9aa9ae' : shade(c, .8), extra = `stroke="${colour}" stroke-width="${sheer ? 1 : 1.6}" vector-effect="non-scaling-stroke"${sheer ? ' stroke-dasharray="3 2"' : ''}`;
      for (const [from, to] of [[0, stack], [track.length - stack, track.length]]){
        svg += `<path data-drape-layer="${name}" d="${wave(from, to, offset, amp, sheer ? 90 : 120)}" fill="none" ${extra}/>`;
      }
    }
    return svg;
  }

  function winderSVG(part, w, d, color){
    const pivot = [part.pivot[0] * w, part.pivot[1] * d];
    const edges = part.edges.map(([x, z]) => [x * w, z * d]);
    const centers = [];
    const treads = edges.slice(1).map((end, i) => {
      const start = edges[i];
      centers.push(pivot.map((axis, j) => axis + ((start[j] + end[j]) / 2 - axis) * .62));
      return `<polygon points="${[pivot, start, end].map(point => point.join(',')).join(' ')}" fill="${color}" ${ST}/>`;
    }).join('');
    const [x, z] = centers.at(-1), [prevX, prevZ] = centers.at(-2);
    const angle = Math.atan2(z - prevZ, x - prevX);
    const tip = Math.min(Math.min(w, d) * .085, Math.hypot(x - prevX, z - prevZ) / 2);
    const head = [-.65, .65].map(offset => [x - tip * Math.cos(angle + offset), z - tip * Math.sin(angle + offset)].join(' '));
    return treads + pa(`M${centers.map(point => point.join(' ')).join('L')}M${head[0]}L${x} ${z}L${head[1]}`,
      'none', 'pointer-events="none"');
  }

  function componentSVG(f){
    // 顶面较高的部件盖在较低的部件之上；局部 +Z 对应平面向下。
    const parts = [...f.parts].sort((a, b) => (a.y + a.h) - (b.y + b.h));
    return parts.map(p => {
      const w = p.w * f.w, d = p.d * f.d, color = p.color || f.color;
      let shape;
      if (p.shape === 'winder') shape = winderSVG(p, w, d, color);
      else if (p.shape === 'cylinder') shape = ec(0, 0, w/2, d/2, color);
      else shape = rc(-w/2, -d/2, w, d, color);
      if (p.shape === 'stairs'){
        for (let i = 1; i < p.steps; i++){
          const z = -d/2 + i * d/p.steps;
          shape += ln(-w/2, z, w/2, z, 'opacity=".65" pointer-events="none"');
        }
        const x = w * .24, z = d * .36, head = Math.min(w, d) * .11;
        shape += pa(`M${x} ${-z}V${z}M${x-head} ${z-head}L${x} ${z}L${x+head} ${z-head}`, 'none', 'opacity=".95" pointer-events="none"');
      }
      return `<g data-part-shape="${p.shape}" transform="translate(${p.x*f.w} ${p.z*f.d}) rotate(${p.rot || 0})">${shape}</g>`;
    }).join('');
  }

  function furnSVG(t,w,d,c,details = {}){
    if (App.ceilingFurniture?.is({type:t}) && App.ceilingEditor?.fixtureSymbol){
      return `<g transform="scale(${w/100} ${d/100})">${App.ceilingEditor.fixtureSymbol(t,c)}</g>`;
    }
    const x = -w/2, y = -d/2, m = Math.min(w,d);
    switch (t){
      case 'bed': {
        let s = rc(x,y,w,d,'#fbf8f2','rx="30"') + rc(x,y,w,Math.min(90,d*.05),shade(c,.62),'rx="20"');
        const ph = Math.min(360,d*.18), py = y+150;
        if (w >= 1300){ const pw = (w-240)/2; s += rc(x+80,py,pw,ph,'#fff','rx="70"') + rc(x+160+pw,py,pw,ph,'#fff','rx="70"'); }
        else s += rc(x+80,py,w-160,ph,'#fff','rx="70"');
        const by = py+ph+110, bh = y+d-15-by;
        s += rc(x+15,by,w-30,bh,c,'rx="40"') + pa(`M${x+15} ${by+300}H${x+w-15}`,'none',DASH);
        s += pa(`M${x+w-15-Math.min(420,w*.3)} ${by}L${x+w-15} ${by}L${x+w-15} ${by+Math.min(420,w*.3)}Z`, shade(c,1.12));
        return s;
      }
      case 'sofa': case 'armchair': {
        const b = d*.24, a = Math.min(200,w*.13), n = sofaCushions(t,w), cw = (w-2*a)/n, dk = shade(c,.85);
        let s = rc(x,y,w,d,dk,'rx="60"');
        for (let i=0;i<n;i++) s += rc(x+a+i*cw,y+b,cw,d-b-40,c,'rx="40"');
        return s + rc(x,y,w,b,dk,'rx="50"') + rc(x,y,a,d,dk,'rx="50"') + rc(x+w-a,y,a,d,dk,'rx="50"');
      }
      case 'cornersofa': {
        const k = Math.min(950,d*.56,w*.4), b = 220, dk = shade(c,.85);
        let s = pa(`M${x} ${y}H${x+w}V${y+k}H${x+k}V${y+d}H${x}Z`, dk);
        const cw = (w-b-200)/2;
        s += rc(x+b,y+b,cw,k-b-30,c,'rx="40"') + rc(x+b+cw,y+b,cw,k-b-30,c,'rx="40"') + rc(x+b,y+k,k-b-30,d-k-200,c,'rx="40"');
        s += rc(x,y,w,b,dk,'rx="50"') + rc(x,y,b,d,dk,'rx="50"') + rc(x+w-200,y,200,k,dk,'rx="50"') + rc(x,y+d-200,k,200,dk,'rx="50"');
        return details.handedness === 'right' ? `<g transform="scale(-1 1)">${s}</g>` : s;
      }
      case 'nightstand': return rc(x,y,w,d,c,'rx="30"') + `<circle r="${m*.24}" fill="#fff6dd" ${ST}/>` + `<circle r="${m*.08}" fill="${shade(c,.8)}" ${ST}/>`;
      case 'wardrobe': {
        let s = rc(x,y,w,d,c) + ln(x+50,0,x+w-50,0);
        for (let hx = x+160; hx < x+w-100; hx += 180) s += ln(hx-45,-d*.28,hx+45,d*.28,'opacity=".6"');
        return s;
      }
      case 'cabinet': case 'shoecab': return rc(x,y,w,d,c) + ln(x,y+d,x+w,y);
      case 'dresser': return rc(x,y,w,d,c,'rx="20"') + rc(x+w*.2,y,w*.6,55,'#dfe9ee') + ec(0,d/2+180,160,140,shade(c,.9));
      case 'desk': return rc(x,y,w,d,c,'rx="20"') + rc(-w*.18,y+50,w*.36,45,'#555') + rc(-w*.14,y+d*.45,w*.28,d*.28,'#f4f4f4','rx="10"');
      case 'chair': return rc(x+25,y+d*.16,w-50,d*.84-10,c,'rx="60"') + rc(x,y,w,d*.2,shade(c,.78),'rx="40"');
      case 'bookshelf': { let s = rc(x,y,w,d,c); for (let bx = x+400; bx < x+w-50; bx += 400) s += ln(bx,y,bx,y+d); return s; }
      case 'baycushion': return rc(x,y,w,d,c,'rx="60"') + rc(x+60,y+80,w-120,Math.min(300,d*.2),'#fff','rx="60"') + rc(x+60,y+d-80-Math.min(300,d*.2),w-120,Math.min(300,d*.2),'#fff','rx="60"');
      case 'coffeetable': return details.topShape === 'round' || details.topShape === 'oval' ? ec(0,0,w/2,d/2,c)
        : rc(x,y,w,d,c,'rx="80"') + rc(x+60,y+60,w-120,d-120,shade(c,1.06),'rx="50"');
      case 'tvstand': return rc(x,y,w,d,c);
      case 'rug': return rc(x,y,w,d,c,'rx="40" fill-opacity=".6"') + rc(x+90,y+90,w-180,d-180,'none','rx="30" stroke-dasharray="3 3" opacity=".6"');
      case 'plant': {
        let s = `<circle r="${m/2}" fill="${c}" fill-opacity=".85" ${ST}/>`;
        for (let k=0;k<8;k++) s += `<ellipse cx="0" cy="${-m*.27}" rx="${m*.1}" ry="${m*.21}" transform="rotate(${k*45})" fill="${shade(c,.8)}" ${ST}/>`;
        return s + `<circle r="${m*.1}" fill="#8a6a4a" ${ST}/>`;
      }
      case 'table': return rc(x,y,w,d,c,'rx="30"') + rc(x+50,y+50,w-100,d-100,'none','rx="20" opacity=".4"');
      case 'roundtable': {
        let s = ec(0,0,w/2,d/2,c);
        const places = roundTablePlaces(w), plate = Math.min(100,m*.125);
        for (let i=0;i<places;i++){
          const angle = i*Math.PI*2/places+.4;
          s += ec(Math.cos(angle)*w*.32,Math.sin(angle)*d*.32,plate,plate,'#fbf8f2','opacity=".7"');
        }
        return s;
      }
      case 'counter': return rc(x,y,w,d,c) + ln(x,y+d-40,x+w,y+d-40,DASH);
      case 'stove': {
        let s = rc(x,y,w,d,'#2f2f2f','rx="20"'); const r = m*.26;
        const pts = w/d > 1.4 ? [[-w/4,0],[w/4,0]] : [[-w/4,-d/4],[w/4,-d/4],[-w/4,d/4],[w/4,d/4]];
        pts.forEach(([px,py]) => s += `<circle cx="${px}" cy="${py}" r="${r}" fill="none" stroke="#bbb" stroke-width="1" vector-effect="non-scaling-stroke"/><circle cx="${px}" cy="${py}" r="${r*.45}" fill="#666"/>`);
        return s;
      }
      case 'ksink': {
        const two = sinkBasins(w) === 2, width = w*(two ? .42 : .7);
        const centers = two ? [-w*.23,w*.23] : [0];
        let s = rc(x,y,w,d,c,'rx="20"');
        for (const cx of centers) s += rc(cx-width/2,y+d*.18,width,d*.66,'#fff','rx="50"');
        return s + `<circle cx="${two ? 0 : w*.3}" cy="${y+d*.09}" r="22" fill="#999"/>`;
      }
      case 'fridge': {
        const s = rc(x,y,w,d,c,'rx="30"') + ln(x,y+d*.14,x+w,y+d*.14);
        return s + (w > 850
          ? ln(0,y+d*.14,0,y+d) + rc(-70,y+d*.5,40,d*.25,'#aab') + rc(30,y+d*.5,40,d*.25,'#aab')
          : rc(x+w*.18,y+d*.64,40,d*.2,'#aab'));
      }
      case 'toilet': return rc(x+w*.04,y,w*.92,d*.27,c,'rx="30"') + ec(0,y+d*.27+d*.36,w*.47,d*.36,c) + ec(0,y+d*.27+d*.4,w*.3,d*.24,'#eef4f7');
      case 'vanity': {
        const count = vanityBasins(w), width = Math.min(w/count*.32,260);
        let s = rc(x,y,w,d,c,'rx="20"');
        for (const cx of count === 2 ? [-w/4,w/4] : [0]){
          s += ec(cx,y+d*.57,width,d*.28,'#fff') + `<circle cx="${cx}" cy="${y+d*.17}" r="26" fill="#999"/>`;
        }
        return s;
      }
      case 'shower': return rc(x,y,w,d,c) + ln(x,y,x+w,y+d,DASH) + ln(x+w,y,x,y+d,DASH) + `<circle r="45" fill="#fff" ${ST}/>`;
      case 'bathtub': return rc(x,y,w,d,c,'rx="40"') + rc(x+80,y+80,w-160,d-160,'#fff',`rx="${m*.33}"`) + `<circle cx="${x+w-260}" cy="0" r="35" fill="#ccc" ${ST}/>`;
      case 'washer': case 'dryer': return rc(x,y,w,d,c,'rx="30"') + rc(x,y,w,d*.14,shade(c,.9)) + `<circle cy="${d*.06}" r="${m*.34}" fill="#fff" ${ST}/><circle cy="${d*.06}" r="${m*.24}" fill="${t==='dryer'?'#e9dccb':'#cfdde4'}" ${ST}/>`;
      case 'crib': {
        let s = rc(x,y,w,d,c,'rx="20"') + rc(x+45,y+45,w-90,d-90,'#fff','rx="20"');
        for (let sx = x+90; sx < x+w-60; sx += 90) s += ln(sx,y,sx,y+45,'opacity=".5"') + ln(sx,y+d-45,sx,y+d,'opacity=".5"');
        return s;
      }
      case 'beanbag': return ec(0,0,w/2,d/2,c) + ec(-w*.04,-d*.06,w*.3,d*.28,shade(c,1.12),'opacity=".9"');
      case 'sidetable': return details.topShape === 'rect' ? rc(x,y,w,d,c,'rx="18"')
        : ec(0,0,w/2,d/2,c) + (details.topShape ? '' : ec(0,0,w*.12,d*.12,'none','opacity=".5"'));
      case 'drape': return drapeSVG(w, d, c, details);
      case 'wallart': {
        const inset = Math.min(w * .08, 60);
        return rc(x, y, w, d, shade(c, .9)) + ln(x + inset, y + d, x + w - inset, y + d, 'stroke-width="2.2" stroke-opacity=".75"');
      }
      case 'walllamp': {
        const r = Math.min(w / 2, d);
        return rc(-w * .3, y, w * .6, Math.min(30, d * .25), shade(c, .85)) +
          pa(`M${-r} ${y}A${r} ${r} 0 0 0 ${r} ${y}Z`, '#f6e7c8') + `<circle cx="0" cy="${y + r * .45}" r="${r * .18}" fill="#fff4d6" ${ST}/>`;
      }
      case 'tablelamp':
        return `<circle r="${m * .48}" fill="#efe3c8" ${ST}/><circle r="${m * .3}" fill="#f9efd6" ${ST}/><circle r="${m * .1}" fill="${c}" ${ST}/>`;
      case 'floorlamp': {
        const shadePanels=Array.from({length:12},(_,i)=>{
          const fill=['#f4ead5','#eee1c7','#e5d5b8','#eddfc4'][i%4];
          return `<path transform="rotate(${i*30})" d="M0 -48A48 48 0 0 1 24 -41.57L15 -25.98A30 30 0 0 0 0 -30Z" fill="${fill}"/>`;
        }).join('');
        const spokes=[0,120,240].map(angle=>`<path transform="rotate(${angle})" d="M0 -28L0 -5" fill="none" stroke="${c}" stroke-width=".85" vector-effect="non-scaling-stroke"/>`).join('');
        return `<g transform="scale(${m/100})"><circle r="48.5" fill="#e6d8bf" ${ST}/>${shadePanels}
          <circle r="30" fill="#e1d0aa" stroke="#62594b" stroke-width=".8" vector-effect="non-scaling-stroke"/>
          <circle r="26" fill="#f9efd6"/>${spokes}<circle r="7" fill="${c}"/><circle r="4.5" fill="#fff7db"/>
          <path d="M-43 -14A45 45 0 0 1 -15 -42" fill="none" stroke="#fff8ea" stroke-width=".65" vector-effect="non-scaling-stroke"/></g>`;
      }
      case 'island': return rc(x,y,w,d,c) + ln(x,y+d-250,x+w,y+d-250,DASH);
      case 'barstool': return `<circle r="${m/2}" fill="${c}" ${ST}/><circle r="${m*.3}" fill="${shade(c,1.15)}" ${ST}/>`;
      case 'waterheater': return rc(x,y,w,d,c,`rx="${d/2}" ${DASH}`) + ln(x+w*.2,0,x+w*.8,0,DASH);
      case 'tv': {
        const screen = rc(x,y,w,d,c,'rx="10"');
        if (details.placement?.kind === 'wall') return screen;
        if (details.placement?.kind === 'surface'){
          const foot = App.furnitureHeight.standFootprint({w,d});
          return rc(-foot.w/2,-foot.d/2,foot.w,foot.d,'#666','rx="8"') + screen;
        }
        return screen + rc(x+w*.3,y+d,w*.4,Math.min(40,d),'#666');
      }
      case 'aircon': return rc(x,y,w,d,c,'rx="30"') + ln(x+40,y+d*.72,x+w-40,y+d*.72) + ln(x+40,y+d*.86,x+w-40,y+d*.86);
      case 'acwall': {
        let s = rc(x,y,w,d,c,`rx="30" ${DASH}`);
        [.25,.5,.75].forEach(k => s += ln(x+w*k,y+d,x+w*k,y+d+200,`${DASH} opacity=".6"`));
        return s;
      }
      case 'dishwasher': return rc(x,y,w,d,c,'rx="15"') + ln(x,y+d-70,x+w,y+d-70) + rc(x+w*.3,y+d-45,w*.4,25,'#888');
      case 'ovencol': return rc(x,y,w,d,c) + ln(x,y,x+w,y+d) + ln(x+w,y,x,y+d);
      case 'purifier': return rc(x,y,w,d,c,'rx="60"') + rc(x+45,y+45,w-90,d-90,'none',`rx="40" ${DASH}`);
      case 'officechair': {
        let s = '';
        for (let k = 0; k < 5; k++) s += `<line x1="0" y1="0" x2="0" y2="${m*.48}" transform="rotate(${k*72+36})" stroke="#555" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
        return s + rc(x+w*.12,y+d*.22,w*.76,d*.66,c,'rx="80"') + rc(x+w*.15,y+d*.04,w*.7,d*.16,shade(c,.78),'rx="40"')
          + rc(x+w*.02,y+d*.3,w*.1,d*.45,shade(c,.7),'rx="30"') + rc(x+w*.88,y+d*.3,w*.1,d*.45,shade(c,.7),'rx="30"');
      }
      case 'piano': {
        let s = rc(x,y,w,d*.55,c,'rx="10"') + rc(x+40,y+d*.55,w-80,d*.4,shade(c,1.4),'rx="10"');
        const kx = x+90, kw = w-180, kd = d*.2;
        s += rc(kx,y+d*.55,kw,kd,'#faf8f3');
        for (let i = 1; i < 26; i++) s += ln(kx+kw*i/26,y+d*.55,kx+kw*i/26,y+d*.55+kd,'opacity=".5"');
        return s;
      }
      case 'treadmill': return rc(x,y,w,d,c,'rx="50"') + rc(x+90,y+320,w-180,d-400,'#1c1c1e','rx="25"') + rc(x,y,w,230,shade(c,1.4),'rx="40"');
      default: return rc(x,y,w,d,c);
    }
  }

  Object.assign(App.geom, {
    normRect, normPoint, normPoly, polyCenter, arcGeometry, curvePoint, curveFraction, closestCurvePoint,
    curveDistance, curveBounds, curveOutline, curvedSpan, arcFields, isCurvedSpan, roomCurves,
    roomOutline, patURL, LIB, FURNITURE_CATALOG, catalogItemDetails, placeCatalogItem, pathSampler,
    drawingItemTypes, componentCount, isStructuralFurniture, uid, F, normalizeComponentParts,
    tableTopType, tableTopShape, tableHeight, sofaCushions, sinkBasins, vanityBasins, roundTablePlaces,
    normalizeFurn, roomArea, roomPerimeter, bbox, aabb, fmt,
    norm, wallLength, snapRects, snapCurves, shade, buildDefs, componentSVG, furnSVG,
  });
  App.geom.clearMaterialPatterns = clearMaterialPatterns;
})();
