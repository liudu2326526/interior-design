/* 平面图、尺寸标注和选择状态的绘制。
 * 依赖 App.core、App.store、App.geom、App.plan、App.panel。
 */
(() => {
  'use strict';
  const App = globalThis.App;

  /* ======================= 渲染 ======================= */
  const NOLABEL = ['plant','floorlamp','sidetable','barstool','beanbag','drape','wallart','walllamp','tablelamp'];
  const textMetrics = document.createElement('canvas').getContext('2d');
  const planFont = getComputedStyle(App.core.svg).fontFamily;

  function fitLabel(name, width, size, weight){
    if (width <= 0) return null;
    if (textMetrics) textMetrics.font = `${weight} ${size}px ${planFont}`;
    const measure = text => textMetrics ? textMetrics.measureText(text).width : Array.from(text).length * size;
    const fullWidth = measure(name);
    if (fullWidth <= width) return {text:name, width:fullWidth};
    if (measure('…') >= width) return null;
    const letters = Array.from(name);
    let lo = 0, hi = letters.length - 1;
    while (lo < hi){
      const mid = Math.ceil((lo + hi) / 2);
      if (measure(letters.slice(0, mid).join('') + '…') <= width) lo = mid;
      else hi = mid - 1;
    }
    if (!lo) return null;
    const text = letters.slice(0, lo).join('').trimEnd() + '…';
    return {text, width:measure(text)};
  }

  function svgArc(curve, end, offset = 0, reverse = false){
    const radius = curve.radius + offset, direction = (curve.sweep > 0) !== reverse ? 1 : 0;
    return `A${radius} ${radius} 0 0 ${direction} ${end.join(' ')}`;
  }
  function curveLinePath(curve, offset){
    return `M${App.geom.curvePoint(curve, 0, offset).join(' ')}${svgArc(curve, App.geom.curvePoint(curve, 1, offset), offset)}`;
  }
  function curveBandPath(curve){
    const half = curve.thickness / 2;
    return `${curveLinePath(curve, half)}L${App.geom.curvePoint(curve, 1, -half).join(' ')}${svgArc(curve, App.geom.curvePoint(curve, 0, -half), -half, true)}Z`;
  }
  function roomShape(room, attrs){
    if (!room.arcs?.length) return `<polygon points="${room.poly.map(p => p.join(',')).join(' ')}" ${attrs}/>`;
    const vertices = room.vertices || room.poly, curves = App.geom.roomCurves(room);
    let path = `M${vertices[0].join(' ')}`;
    vertices.forEach((_, i) => {
      const end = vertices[(i + 1) % vertices.length], curve = curves.get(i);
      path += curve ? svgArc(curve, end) : `L${end.join(' ')}`;
    });
    return `<path d="${path}Z" ${attrs}/>`;
  }
  function wallShape([x0,y0,x1,y1,,,curve], attrs){
    return curve ? `<path d="${curveBandPath(curve)}" ${attrs}/>`
      : `<rect x="${x0}" y="${y0}" width="${x1-x0}" height="${y1-y0}" ${attrs}/>`;
  }
  function renderRooms(){
    let s = '';
    const rooms = App.store.ROOMS;
    [...rooms.filter(room => room.outdoor), ...rooms.filter(room => !room.outdoor)].forEach(r => {
      const fill = r.outdoor ? '#d3e2c9' : App.geom.patURL(App.store.roomState(r.id).mat);
      const title = App.core.esc(`${App.core.roomName(r.id)} · ${App.geom.fmt(App.geom.roomArea(r))} m²`);
      const surface = App.placement.isSurface(r) ? ' data-support-surface' : '';
      const shape = roomShape(r, `class="room" data-room="${App.core.esc(r.id)}"${surface} fill="${fill}"`);
      s += `<g role="img" aria-label="${title}"><title>${title}</title>${shape}</g>`;
    });
    const sill = ([a,b,c,d]) => `<rect x="${a}" y="${b}" width="${c-a}" height="${d-b}" fill="#e2dacb" stroke="#b9b0a0" stroke-width="1" vector-effect="non-scaling-stroke" pointer-events="none"/>`;
    App.store.DOORS.forEach(d => s += sill(d.rect)); App.store.SLIDES.forEach(d => s += sill(d.rect));
    App.core.$('#gRooms').innerHTML = s;
    App.core.$('#gDuplex').innerHTML = App.duplex.floorMarkup(App.duplex.peek(), App.duplex.active()?.id);
  }

  function furnitureShape(f){
    if (f.type === 'component') return App.geom.componentSVG(f);
    const {type,w,d,color,modelId} = f;
    const model = App.openFurnitureModels?.get(modelId);
    if (!model) return App.geom.furnSVG(type,w,d,color,f);
    const x = -w/2, y = -d/2;
    // A type symbol can be smaller than the imported model's editable footprint.
    const symbol = App.geom.furnSVG(model.type,model.w,model.d,color,model);
    return `<rect data-model-footprint x="${x}" y="${y}" width="${w}" height="${d}" fill="transparent"/>
      <svg x="${x}" y="${y}" width="${w}" height="${d}" viewBox="${-model.w/2} ${-model.d/2} ${model.w} ${model.d}"
        preserveAspectRatio="none" overflow="hidden">${symbol}</svg>`;
  }
  function furnitureVisible(item){
    if (!item) return false;
    const {mode, layers, ceilingPreview} = App.store.ui;
    if (App.ceilingFurniture.is(item)){
      return !ceilingPreview && (mode === 'ceiling' || (mode === 'plan' && layers.furn));
    }
    return mode === 'plan' ? layers.furn : App.geom.isStructuralFurniture(item);
  }
  function furnitureSelectionVisible(item){
    if (!furnitureVisible(item)) return false;
    if (App.store.ui.mode === 'plan') return true;
    return App.ceilingFurniture.is(item) && App.ceilingEditor.context()?.tool === 'select';
  }
  function furnitureMarkup(items){
    const regular=[], mounted=[];
    const supports=items.map((item,index)=>({item,index})).filter(({item})=>App.placement.isSurface(item));
    for (const [index,f] of items.entries()){
      const top = App.ceilingFurniture.is(f);
      const name = App.core.furnitureName(f);
      const fs = Math.max(80, Math.min(170, Math.min(f.w,f.d)*.2));
      const angle = f.rot * Math.PI / 180;
      const span = Math.min(f.w / Math.abs(Math.cos(angle)), f.d / Math.abs(Math.sin(angle)));
      const shown = !top && Math.min(f.w,f.d) >= 380 && !NOLABEL.includes(f.type) && fitLabel(name, span - fs, fs, 400);
      const label = shown
        ? `<text aria-hidden="true" transform="rotate(${-f.rot})" font-size="${fs}" text-anchor="middle" dominant-baseline="central" fill="#4a443c" opacity=".8" pointer-events="none">${App.core.esc(shown.text)}</text>` : '';
      const title = App.core.esc(name);
      const shape = top
        ? `<g data-mounted-symbol="${App.core.esc(f.type)}" data-length="${f.w}" data-width="${f.d}" transform="${App.ceilingEditor.symbolScale(f.type,f.w,f.d,App.store.view.s)}"><rect x="-50" y="-50" width="100" height="100" fill="transparent"/>${App.ceilingEditor.fixtureSymbol(f.type,f.color)}</g>`
        : furnitureShape(f);
      const surface = App.placement.isSurface(f) ? ' data-support-surface' : '';
      const markup=`<g class="furn" data-fid="${App.core.esc(f.id)}"${surface} role="img" aria-label="${title}"
        transform="translate(${f.cx} ${f.cy}) rotate(${f.rot})"><title>${title}</title>${shape}${label}</g>`;
      if (top) mounted.push(markup);
      else {
        let order=index;
        if (f.type==='tv'){
          const tvTop=App.placement.elevation(f).top;
          for (const {item,index:hostIndex} of supports){
            if (hostIndex>index && (item.type==='tvstand' || f.placement?.hostId===item.id) &&
                App.placement.elevation(item).top<tvTop && App.placement.overlaps(f,item)) order=hostIndex+.5;
          }
        }
        regular.push({id:f.id,markup,order,hostId:f.placement?.surface === 'top' ? f.placement.hostId : undefined});
      }
    }
    // Keep the plan's draw order, with supported objects above their host.
    regular.sort((a,b)=>a.order-b.order);
    const pending = new Set(regular), byId = new Map(regular.map(item=>[item.id,item])), ordered = [];
    function draw(item){
      if (!pending.delete(item)) return;
      const host = byId.get(item.hostId);
      if (host) draw(host);
      ordered.push(item.markup);
    }
    regular.forEach(draw);
    return {floor:ordered.join(''), mounted:mounted.join('')};
  }

  // AI 试搭勾选的新增物件：虚线半透明轮廓，没有 data-fid，不响应指针，不能选中。
  function previewMarkup(){
    const preview = App.store.ui.furniturePreview, {esc} = App.core, out = {floor:'', mounted:''};
    if (!preview) return out;
    for (const f of [...(preview.floor || []), ...(preview.ceiling || [])].filter(furnitureVisible)){
      const top = App.ceilingFurniture.is(f), title = esc(App.core.tr('试搭（未应用）：', 'Try-on (not applied): ') + App.core.furnitureName(f));
      const shape = top
        ? `<g data-mounted-symbol="${esc(f.type)}" data-length="${f.w}" data-width="${f.d}" transform="${App.ceilingEditor.symbolScale(f.type,f.w,f.d,App.store.view.s)}">${App.ceilingEditor.fixtureSymbol(f.type,f.color)}</g>`
        : furnitureShape(f);
      const outline = `<rect x="${-f.w/2}" y="${-f.d/2}" width="${f.w}" height="${f.d}" fill="none" stroke="#b0874f" stroke-width="1.5" stroke-dasharray="6 4" vector-effect="non-scaling-stroke"/>`;
      out[top ? 'mounted' : 'floor'] += `<g class="furn-preview" data-preview-ref="${esc(f.id)}" pointer-events="none" opacity=".6"
        transform="translate(${f.cx} ${f.cy}) rotate(${f.rot || 0})"><title>${title}</title>${shape}${outline}</g>`;
    }
    return out;
  }
  function renderFurn(){
    const {floor,mounted} = furnitureMarkup(App.store.state.furniture.filter(furnitureVisible));
    const ghost = previewMarkup();
    App.core.$('#gFurn').innerHTML = floor + ghost.floor;
    App.core.$('#gMountedFurniture').innerHTML = mounted + ghost.mounted;
    mountedScale=App.store.view.s;
  }
  function floorFurnitureMarkup(){
    const floorObjects = App.store.state.furniture.filter(item => !App.ceilingFurniture.is(item));
    return furnitureMarkup(floorObjects).floor;
  }

  let mountedScale=0;
  function resizeMountedSymbols(){
    const scale=App.store.view.s;
    if(mountedScale===scale)return;
    mountedScale=scale;
    for(const symbol of App.core.$('#gMountedFurniture').querySelectorAll('[data-mounted-symbol]')){
      const {mountedSymbol,length,width}=symbol.dataset;
      symbol.setAttribute('transform',App.ceilingEditor.symbolScale(mountedSymbol,Number(length),Number(width),scale));
    }
  }

  function wallPaint(kind, demolished, bearing = false){
    if (demolished) return 'fill="rgba(198,91,58,.12)" stroke="#c65b3a" stroke-width="1.2" stroke-dasharray="5 3" vector-effect="non-scaling-stroke"';
    if (kind === 'low') return 'fill="#e9e3d8" stroke="#8f897d" stroke-width="1" vector-effect="non-scaling-stroke"';
    const fill = kind === 'b' ? (bearing ? '#b8412c' : '#26241f') : kind === 'e' ? '#8f897d' : '#a7a195';
    return `fill="${fill}"`;
  }

  function renderWalls(){
    const cuts = App.plan.wallOpeningRectangles(App.store.PLAN);
    App.core.$('#gWalls').innerHTML = App.store.WALLS.flatMap((wall, i) => {
      const id = 'w' + i;
      const paint = wallPaint(wall[4], App.store.state.demolished.includes(id), App.store.ui.layers.bearing);
      return App.plan.wallFootprints(wall, cuts).map(piece => wallShape(piece, `class="wall" data-wall="${id}" ${paint}`));
    }).join('');
  }

  function openingsMarkup(wins, doors, slides, bounds, showEntry = true, selectable = false){
    const WS = 'stroke="#4f7394" stroke-width="1" vector-effect="non-scaling-stroke"';
    let s = '';
    wins.forEach(([x0,y0,x1,y1,curve], index) => {
      if (selectable) s += `<g data-window-id="win${index}" class="window"><title>${App.core.tr('窗','Window')} ${index + 1}</title>`;
      if (curve){
        s += `<path d="${curveBandPath(curve)}" fill="#f7fbfd" ${WS}/>`;
        for (const t of [-1/6, 1/6]) s += `<path d="${curveLinePath(curve, curve.thickness * t)}" fill="none" ${WS}/>`;
      } else {
        const w = x1-x0, h = y1-y0;
        s += `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#f7fbfd" ${WS}/>`;
        if (w >= h) [1/3,2/3].forEach(t => s += `<line x1="${x0}" y1="${y0+h*t}" x2="${x1}" y2="${y0+h*t}" ${WS}/>`);
        else [1/3,2/3].forEach(t => s += `<line x1="${x0+w*t}" y1="${y0}" x2="${x0+w*t}" y2="${y1}" ${WS}/>`);
      }
      if (selectable) s += '</g>';
    });
    const DS = 'stroke="#3d3a34" stroke-width="1" vector-effect="non-scaling-stroke"';
    const hit = (id, name, [x0,y0,x1,y1]) => `<g data-opening-id="${id}"><title>${App.core.esc(name)}</title>` +
      `<rect x="${x0}" y="${y0}" width="${x1-x0}" height="${y1-y0}" fill="transparent"/>`;
    doors.forEach((d, index) => {
      if (selectable) s += hit(`door${index}`, App.core.nm(d.name), d.rect);
      const [hx,hy] = d.h, L = d.len, T = 40;
      const ox = hx + d.o[0]*L, oy = hy + d.o[1]*L, cx = hx + d.c[0]*L, cy = hy + d.c[1]*L;
      const sweep = d.o[0]*d.c[1] - d.o[1]*d.c[0] > 0 ? 1 : 0;
      const col = d.entry ? '#b5653a' : '#3d3a34';
      s += `<polygon points="${hx},${hy} ${ox},${oy} ${ox+d.c[0]*T},${oy+d.c[1]*T} ${hx+d.c[0]*T},${hy+d.c[1]*T}" fill="#fff" stroke="${col}" stroke-width="${d.entry?1.8:1}" vector-effect="non-scaling-stroke"/>`;
      s += `<path d="M${ox} ${oy}A${L} ${L} 0 0 ${sweep} ${cx} ${cy}" fill="none" ${DS} stroke-dasharray="5 3" opacity=".7"/>`;
      if (selectable) s += '</g>';
    });
    slides.forEach(({rect,v}, index) => {
      const [x0,y0,x1,y1] = rect;
      if (selectable) s += hit(`slide${index}`, App.core.tr('推拉门', 'Sliding door') + ` ${index + 1}`, rect);
      if (v){ const L = y1-y0, m = (x0+x1)/2; s += `<rect x="${m-45}" y="${y0}" width="40" height="${L*.55}" fill="#fff" ${DS}/><rect x="${m+5}" y="${y1-L*.55}" width="40" height="${L*.55}" fill="#fff" ${DS}/>`; }
      else { const L = x1-x0, m = (y0+y1)/2; s += `<rect x="${x0}" y="${m-45}" width="${L*.55}" height="40" fill="#fff" ${DS}/><rect x="${x1-L*.55}" y="${m+5}" width="${L*.55}" height="40" fill="#fff" ${DS}/>`; }
      if (selectable) s += '</g>';
    });
    // 入户标识：由带 entry 标记的门推导（门外 900mm 处画箭头与文字）
    const entry = showEntry && doors.find(d => d.entry);
    if (entry){
      const [x0,y0,x1,y1] = entry.rect, ex = (x0+x1)/2, ey = (y0+y1)/2;
      const thinX = (x1-x0) <= (y1-y0);                         // 门洞在竖墙里 → 法线沿 x
      const sgn = thinX ? (ex <= bounds.x + bounds.w/2 ? -1 : 1) : (ey <= bounds.y + bounds.h/2 ? -1 : 1);
      const dx = thinX ? sgn : 0, dy = thinX ? 0 : sgn, px = -dy, py = dx;
      const ax = ex + dx*900, ay = ey + dy*900, bx = ex + dx*200, by = ey + dy*200;
      s += `<path d="M${ax} ${ay}L${bx} ${by}M${bx+dx*220+px*150} ${by+dy*220+py*150}L${bx} ${by}L${bx+dx*220-px*150} ${by+dy*220-py*150}"
            fill="none" stroke="#b5653a" stroke-width="2" vector-effect="non-scaling-stroke"/>
          <text x="${ax+px*260}" y="${ay+py*260-60}" font-size="200" fill="#b5653a" text-anchor="middle">${App.core.tr('入户','Entry')}</text>`;
    }
    return s;
  }

  function renderOpenings(){
    const {WINS, DOORS, SLIDES, BOUNDS} = App.store;
    App.core.$('#gOpen').innerHTML = openingsMarkup(WINS, DOORS, SLIDES, BOUNDS, true, true);
  }

  function renderLabels(){
    const g = App.core.$('#gLabels');
    const visible = App.store.ui.layers.labels;
    g.setAttribute('display', visible ? 'inline' : 'none');
    if (visible) g.innerHTML = labelsMarkup();
  }

  function labelsMarkup(){
    const occupied = [], halo = 'stroke="#fbf9f4" stroke-width="40" paint-order="stroke" stroke-linejoin="round"';
    const rooms = App.store.ROOMS.filter(room => room.at)
      .sort((a,b) => Number(a.counted === false) - Number(b.counted === false));
    return rooms.map(room => {
      const spans = App.dimensionGeometry.roomSpans(room, room.at);
      if (!spans) return '';
      const left = spans.x[0].value + 25, right = spans.x[1].value - 25;
      const top = spans.y[0].value + 25, bottom = spans.y[1].value - 25;
      const [anchorX, anchorY] = [spans.y[0].across, spans.x[0].across];
      const size = Math.min(250, bottom - top - 40);
      if (size < 100) return '';
      const y = Math.min(Math.max(anchorY - size*.3, top + size/2), bottom - size/2);
      const line = (label, at, fs, weight, color) => {
        const measured = fitLabel(label, right-left, fs, weight);
        if (!measured || at - fs/2 < top || at + fs/2 > bottom) return '';
        const half = measured.width/2, x = Math.min(Math.max(anchorX, left+half), right-half);
        const box = {left:x-half-20, right:x+half+20, top:at-fs/2-20, bottom:at+fs/2+20};
        if (occupied.some(b => box.left < b.right && box.right > b.left && box.top < b.bottom && box.bottom > b.top)) return '';
        occupied.push(box);
        return `<text x="${x}" y="${at}" font-size="${fs}" font-weight="${weight}" text-anchor="middle"
          dominant-baseline="central" fill="${color}" ${halo}>${App.core.esc(measured.text)}</text>`;
      };
      const name = line(App.core.roomName(room.id), y, size, 600, '#2b2824');
      if (!name) return '';
      const area = line(`${App.geom.fmt(App.geom.roomArea(room))} m²`, y+size/2+130, 175, 400, '#7d7366');
      return `<g data-room-label="${App.core.esc(room.id)}" aria-hidden="true">${name}${area}</g>`;
    }).join('');
  }

  function renderDims(){ App.dimensions.render(); }

  function renderGrid(){
    const b = App.store.BOUNDS;
    App.core.$('#gGrid').innerHTML = `<rect x="${b.x-8000}" y="${b.y-8000}" width="${b.w+16000}" height="${b.h+16000}" fill="${App.store.ui.layers.grid ? 'url(#grid)' : 'transparent'}" data-bg="1"/>`;
  }

  function renderMeasure(){
    const layer = App.core.$('#gMeasure');
    const focused = layer.contains(document.activeElement) ? document.activeElement.dataset.measureIndex : undefined;
    const {sel, tool, mode} = App.store.ui;
    const editable = !App.io.is3D() && mode === 'plan' && ['select','measure'].includes(tool);
    const k = 1/App.store.view.s, fs = 12*k;
    const one = (a,b,index) => {
      const L = Math.hypot(b.x-a.x, b.y-a.y); if (L < 1) return '';
      let ang = Math.atan2(b.y-a.y, b.x-a.x)*180/Math.PI; if (ang > 90 || ang < -90) ang += 180;
      const mx = (a.x+b.x)/2, my = (a.y+b.y)/2, nx = -(b.y-a.y)/L*5*k, ny = (b.x-a.x)/L*5*k;
      const selected = editable && index != null && sel?.kind === 'measure' && sel.id === index;
      const canEdit = editable && index != null;
      const col = index == null || selected ? '#2f5d62' : '#a4542c';
      const S = `stroke="${col}" stroke-width="${selected ? 2.5 : 1.5}" vector-effect="non-scaling-stroke"`;
      const label = App.core.esc(App.core.tr(`测量线 ${index+1}，${Math.round(L)} 毫米。选择后可调整或删除`,
        `Measure ${index+1}, ${Math.round(L)} millimetres. Select to move or delete`));
      const interactive = canEdit ? ` data-measure-index="${index}" role="button" aria-label="${label}" aria-pressed="${selected}" tabindex="0"` : '';
      const hit = canEdit ? `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" cursor="move" pointer-events="stroke"
        stroke="transparent" stroke-width="${App.core.COARSE ? 24 : 16}" vector-effect="non-scaling-stroke"/>` : '';
      const handles = selected ? Object.entries({a,b}).map(([end,p]) =>
        `<circle data-measure-end="${end}" cx="${p.x}" cy="${p.y}" r="${(App.core.COARSE ? 14 : 9)*k}" fill="transparent" cursor="move" pointer-events="all"/>
         <circle cx="${p.x}" cy="${p.y}" r="${4.5*k}" fill="white" ${S} pointer-events="none"/>`).join('') : '';
      return `<g${interactive}>${hit}<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" ${S}/>
      <line x1="${a.x-nx}" y1="${a.y-ny}" x2="${a.x+nx}" y2="${a.y+ny}" ${S}/><line x1="${b.x-nx}" y1="${b.y-ny}" x2="${b.x+nx}" y2="${b.y+ny}" ${S}/>
      <text x="${mx}" y="${my-5*k}" font-size="${fs}" text-anchor="middle" fill="${col}" font-weight="600" transform="rotate(${ang} ${mx} ${my})"
        stroke="#fff" stroke-width="${3.5*k}" paint-order="stroke"${canEdit ? ' pointer-events="auto" cursor="move"' : ''}>${Math.round(L)} mm</text>${handles}</g>`;
    };
    let s = App.store.state.measures.map((m,i) => one(m.a,m.b,i)).join('');
    if (App.store.ui.mA && App.store.ui.mCur) s += one(App.store.ui.mA, App.store.ui.mCur);
    if (App.store.ui.mA) s += `<circle cx="${App.store.ui.mA.x}" cy="${App.store.ui.mA.y}" r="${3*k}" fill="#2f5d62"/>`;
    layer.innerHTML = s;
    if (focused !== undefined) layer.querySelector(`[data-measure-index="${focused}"]`)?.focus({preventScroll:true});
  }

  function renderSel(){
    const k = 1/App.store.view.s; let s = '';
    let mountedSelection = false;
    App.interact.syncMultiSelect();
    if (App.interact.layoutSelect() && App.store.ui.sel?.kind === 'furnGroup'){
      const p = 5*k;
      s += App.interact.groupedItems().filter(furnitureSelectionVisible).map(item => {
        const conflicts = App.interact.layoutCollisions(item), warning = conflicts.wall || conflicts.items.length > 0;
        const color = warning ? '#9c3630' : '#246167';
        const label = App.core.esc(warning ? App.core.tr('可能压墙或重叠','May cross a wall or overlap') : App.core.tr('已选家具','Selected furniture'));
        return `<rect data-layout-selection data-layout-warning="${warning}" transform="translate(${item.cx} ${item.cy}) rotate(${item.rot})"
          x="${-item.w/2-p}" y="${-item.d/2-p}" width="${item.w+2*p}" height="${item.d+2*p}" fill="${warning ? '#9c36301a' : 'none'}"
          stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-dasharray="5 3" pointer-events="none"><title>${label}</title></rect>`;
      }).join('');
    } else if (App.store.ui.sel?.kind === 'furn'){
      const f = App.store.getF(App.store.ui.sel.id);
      if (furnitureSelectionVisible(f)){
        mountedSelection = App.ceilingFurniture.is(f);
        const conflicts = App.interact.layoutSelect() && App.interact.layoutCollisions(f);
        const warning = Boolean(conflicts && (conflicts.wall || conflicts.items.length));
        // 触屏上手柄更大、离家具更远，并各带一圈透明的大热区
        const p = 5*k, A = `stroke="${warning ? '#9c3630' : '#b5653a'}" vector-effect="non-scaling-stroke"`, hs = App.core.COARSE ? 1.7 : 1, ro = (App.core.COARSE ? 40 : 26)*k, hit = (App.core.COARSE ? 24 : 11)*k;
        const cornerX = f.w/2+p, cornerY = f.d/2+p;
        // Keep the larger resize target off small ceiling symbols so their centres still drag the item.
        const resizeOffset = mountedSelection ? hit - p : 0;
        const sx = cornerX+resizeOffset, sy = cornerY+resizeOffset;
        s += `<g data-layout-warning="${warning}" transform="translate(${f.cx} ${f.cy}) rotate(${f.rot})">
        <rect x="${-f.w/2-p}" y="${-f.d/2-p}" width="${f.w+2*p}" height="${f.d+2*p}" fill="${warning ? '#9c36301a' : 'none'}" ${A} stroke-width="${warning ? 2.5 : 1.5}" stroke-dasharray="5 3" pointer-events="none"/>
        <line x1="0" y1="${-f.d/2-p}" x2="0" y2="${-f.d/2-ro}" ${A} stroke-width="1" pointer-events="none"/>
        <circle data-handle="rot" cx="0" cy="${-f.d/2-ro}" r="${hit}" fill="transparent"/>
        <circle data-handle="rot" cx="0" cy="${-f.d/2-ro}" r="${6*hs*k}" fill="#fff" ${A} stroke-width="1.5"><title>${App.core.tr('拖动旋转（Shift 自由角度）','Drag to rotate (Shift for free angle)')}</title></circle>
        ${resizeOffset ? `<line x1="${cornerX}" y1="${cornerY}" x2="${sx}" y2="${sy}" ${A} stroke-width="1" pointer-events="none"/>` : ''}
        <circle data-handle="size" cx="${sx}" cy="${sy}" r="${hit}" fill="transparent"/>
        <rect data-handle="size" x="${sx-5*hs*k}" y="${sy-5*hs*k}" width="${10*hs*k}" height="${10*hs*k}" fill="#b5653a"><title>${App.core.tr('拖动调整尺寸','Drag to resize')}</title></rect></g>`;

      }
    } else if (['window','opening'].includes(App.store.ui.sel?.kind)){
      const {id} = App.store.ui.sel;
      const win = App.store.ui.sel.kind === 'window' && App.store.WINS[Number(id.slice(3))];
      const opening = id.startsWith('door') ? App.store.DOORS[Number(id.slice(4))] : App.store.SLIDES[Number(id.slice(5))];
      const shape = win ? [...win.slice(0, 4), null, null, win[4]] : opening?.rect;
      if (shape) s += wallShape(shape, 'fill="none" stroke="#b5653a" stroke-width="2" vector-effect="non-scaling-stroke" pointer-events="none"');
    } else if (App.store.ui.sel?.kind === 'room'){
      const r = App.plan.roomDef(App.store.ui.sel.id);
      if (r) s += roomShape(r, 'fill="rgba(181,101,58,.08)" stroke="#b5653a" stroke-width="2" vector-effect="non-scaling-stroke" pointer-events="none"');
    } else if (App.store.ui.sel?.kind === 'wall'){
      const w = App.plan.wallOf(App.store.ui.sel.id);
      if (w) s += App.plan.wallFootprints(w, App.plan.wallOpeningRectangles(App.store.PLAN)).map(piece =>
        wallShape(piece, 'fill="none" stroke="#b5653a" stroke-width="2" stroke-dasharray="6 4" vector-effect="non-scaling-stroke" pointer-events="none"')).join('');
    }
    const selection=App.core.$('#gSel');
    selection.classList.toggle('has-ceiling-item',mountedSelection);
    selection.innerHTML = s;
    App.dimensions.renderSelection();
  }

  function renderAll(){
    App.ceilingShowcase?.sync();
    renderGrid(); renderRooms(); renderFurn(); renderWalls(); renderLabels(); renderMeasure(); renderSel(); renderDims(); App.ceilingEditor?.render(); App.mepEditor?.render(); App.panel.renderPanel(); updateHeader();
    App.view3d?.sync();
  }

  let renaming = false, renamingProjectId = '';
  const currentProjectName = () => App.projects.getActiveProject?.()?.name || App.store.PLAN.name;
  function updateHeader(){
    const tot = App.store.ROOMS.filter(r => r.counted !== false).reduce((a,r) => a + App.geom.roomArea(r), 0);
    const brand = App.core.$('#brandName');
    brand.title = App.core.tr('点击重命名项目', 'Click to rename the project');
    App.core.$('#brandEdit').setAttribute('aria-label', App.core.tr('项目名称', 'Project name'));
    if (!renaming) brand.textContent = currentProjectName();
    App.core.$('#subtitle').textContent = App.duplex.active()
      ? App.core.tr(`本层套内使用面积约 ${App.geom.fmt(tot)} m² · 尺寸单位 mm`, `Floor net area ≈ ${App.geom.fmt(tot)} m² · Units: mm`)
      : App.core.tr(`套内使用面积约 ${App.geom.fmt(tot)} m² · 尺寸单位 mm · 原图比例 1:60`, `Net floor area ≈ ${App.geom.fmt(tot)} m² · Units: mm · Original scale 1:60`);
    App.duplex.renderPicker();
    const components = App.geom.componentCount(App.store.state.furniture) > 0;
    const layoutLabel = components ? App.core.tr('家具 / 构件', 'Furniture / Components') : App.core.tr('家具', 'Furniture');
    document.querySelectorAll('[data-layer="furn"], [data-t="furn"]').forEach(b => { b.textContent = layoutLabel; });
    App.core.$('#clearAll').title = components ? App.core.tr('清空所有家具、家电和构件（可撤销）', 'Remove all furniture, appliances and components (undoable)')
      : App.core.tr('清空所有家具家电（可撤销）', 'Remove all furniture and appliances (undoable)');
    App.core.$('#undo').disabled = !App.store.undoStack.length; App.core.$('#redo').disabled = !App.store.redoStack.length;
    App.core.$('#undo').style.opacity = App.store.undoStack.length ? 1 : .4; App.core.$('#redo').style.opacity = App.store.redoStack.length ? 1 : .4;
  }

  /* ---------- 顶栏项目名 ---------- */
  function startRename(){
    if (renaming) return;
    renaming = true;
    renamingProjectId = App.projects.activeProjectId;
    const b = App.core.$('#brandName'), inp = App.core.$('#brandEdit');
    inp.value = currentProjectName() || '';
    b.hidden = true; inp.hidden = false;
    inp.focus(); inp.select();
  }
  async function endRename(save){
    if (!renaming) return;
    renaming = false;
    const b = App.core.$('#brandName'), inp = App.core.$('#brandEdit');
    const name = inp.value.trim();
    inp.hidden = true; b.hidden = false;
    if (save && name && name !== currentProjectName() && renamingProjectId === App.projects.activeProjectId){
      await App.projects.renameProject(name);
    }
    updateHeader();
  }
  App.core.$('#brandName').onclick = startRename;
  App.core.$('#brandName').onkeydown = e => { if (e.key === 'Enter' || e.key === ' '){ e.preventDefault(); startRename(); } };
  App.core.$('#brandEdit').onkeydown = e => {
    if (e.key === 'Enter'){ e.preventDefault(); endRename(true); }
    else if (e.key === 'Escape'){ e.preventDefault(); endRename(false); }
  };
  App.core.$('#brandEdit').onblur = () => endRename(true);

  Object.assign(App.draw2d, {
    curveBandPath, roomShape, wallShape, furnitureShape, furnitureVisible, furnitureSelectionVisible,
    renderFurn, resizeMountedSymbols, renderOpenings, renderDims,
    renderMeasure, renderSel, renderAll, fitLabel, wallPaint, openingsMarkup, floorFurnitureMarkup, labelsMarkup,
  });
})();
