/* 属性面板、构件编辑和侧栏。
 * 依赖 App.core、App.store、App.plan、App.geom、App.interact、App.io、App.assistant。
 */
(() => {
  'use strict';
  const App = globalThis.App;
  const flooringCost = (area, price) => area * price * 1.05;
  const formatYuan = cost => `¥${Math.round(cost).toLocaleString()}`;
  const formatFloorPrice = price => `¥${price}/m²`;
  const flooringScope = () => App.core.tr('含 5% 损耗，不含人工、辅料和踢脚线。',
    'Includes 5% waste. Labor, auxiliary materials, and baseboards are excluded.');

  function flooringEstimate(){
    const byMaterial = new Map();
    for (const room of App.store.ROOMS){
      const key = App.store.roomState(room.id).mat;
      byMaterial.set(key, (byMaterial.get(key) || 0) + App.geom.roomArea(room));
    }
    const rows = [...byMaterial].map(([key, area]) => {
      const {name, price, sw} = App.plan.matInfo(key);
      return {key, name, price, sw, area, subtotal:flooringCost(area, price)};
    });
    return {rows, total:rows.reduce((sum, row) => sum + row.subtotal, 0)};
  }

  // Keep the card layout with its renderer so a cached editor page can load a newer panel safely.
  const floorCardStyles = document.createElement('style');
  floorCardStyles.textContent = `
    #panel .mats{grid-template-columns:repeat(2,minmax(0,1fr))}
    #panel .floor-card{position:relative;display:flex;align-items:center;gap:8px;padding:6px;cursor:default}
    #panel .floor-card > i{width:26px;height:26px;flex:none}
    #panel .floor-copy{flex:1;min-width:0;font-size:12px;line-height:1.3}
    #panel :is(.floor-pick,.floor-price){display:block;max-width:100%;border:0;padding:0;background:none;font:inherit;text-align:left;cursor:pointer}
    #panel .floor-pick{overflow-wrap:anywhere}
    #panel .floor-pick::after{content:"";position:absolute;inset:0;border-radius:8px}
    #panel .floor-pick:focus-visible{outline:0}
    #panel .floor-pick:focus-visible::after,#panel .floor-price:focus-visible,#panel .floor-price-editor input:focus-visible{outline:2px solid var(--teal);outline-offset:1px}
    #panel .floor-price-slot{position:relative;z-index:1;display:block;height:13px;color:var(--muted);font-size:10px;line-height:13px;pointer-events:none}
    #panel .floor-price{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:inherit;pointer-events:auto}
    #panel .floor-price:hover{text-decoration:underline}
    #panel .flooring-estimate th{text-align:start;font-weight:600}
    #panel .flooring-estimate :is(th,td).r{text-align:end;white-space:nowrap}
    #panel .flooring-estimate .floor-price-slot{height:20px;font-size:inherit;line-height:20px}
    #panel .flooring-estimate .floor-price{margin-inline-start:auto;text-decoration:underline;text-underline-offset:2px}
    #panel .flooring-estimate .floor-price-editor input{height:20px}
    #panel .room-table-button{width:100%;border:0;background:none;color:var(--ink);padding:0;text-align:start;font:inherit;cursor:pointer}
    #panel .room-table-button:hover{text-decoration:underline}
    #panel .room-table-button:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
    .lib #toggle3dLibrary{display:block;width:calc(100% - 20px);margin:8px 10px;text-align:start;border:1px solid var(--line)}
    .lib #toggle3dLibrary::before{content:"";display:inline-block;width:5px;height:5px;border-inline-end:1px solid currentColor;border-bottom:1px solid currentColor;margin:0 8px 2px 2px;transform:rotate(-45deg)}
    .lib #toggle3dLibrary[aria-expanded="true"]::before{transform:rotate(45deg)}
    body.m3d #lib:not(.show-in-3d),body.mep-edit #toggle3dLibrary{display:none}
    #panel .floor-price-editor{position:absolute;inset-inline:0;top:0;display:flex;align-items:center;gap:3px;white-space:nowrap;font:inherit;pointer-events:auto}
    #panel .floor-price-editor span{font:inherit}
    #panel .floor-price-editor input{flex:1;min-width:0;height:13px;padding:0 2px;border:1px solid var(--line);border-radius:3px;background:#fff;font:inherit;appearance:textfield}
    #panel .floor-price-editor input::-webkit-inner-spin-button,#panel .floor-price-editor input::-webkit-outer-spin-button{appearance:none;margin:0}
    @media (pointer:coarse){
      #panel .floor-card{padding:9px 8px}
      #panel .floor-price-editor{top:-2px}
      #panel .floor-price-editor input{height:18px;font-size:16px;line-height:16px}
    }`;
  document.head.append(floorCardStyles);

  /* ======================= 右侧面板 ======================= */

  function renderPanel(){
    if (App.mepEditor?.active()){ App.mepEditor.renderInspector(); return; }
    App.furniturePlacementUI?.activePick();
    renderFab();
    const p = App.core.$('#panel');
    if (App.ceilingEditor?.active() && App.store.ui.ceilingPreview){ App.ceilingEditor.renderPanel(); return; }
    if (App.wallDesign?.panel(p,App.store.ui.sel)) return;
    if (App.interact.multiActive()){ renderGroupPanel(p); return; }
    if (!App.io.is3D() && App.store.ui.mode === 'plan' && App.store.ui.sel?.kind === 'measure'){
      renderMeasurePanel(p,App.store.ui.sel.id);
      return;
    }
    if (App.store.ui.sel?.kind === 'furn'){ const f = App.store.getF(App.store.ui.sel.id); if (f){ p.innerHTML = furnPanel(f); bindFurnPanel(f); return; } }
    if (App.ceilingEditor?.active()){ App.ceilingEditor.renderPanel(); return; }
    if (App.store.ui.sel?.kind === 'window'){
      const content = App.windowHeight?.panel(App.store.ui.sel);
      if (content){ p.innerHTML = content; App.windowHeight.bind(App.store.ui.sel); return; }
    }
    if (App.store.ui.sel?.kind === 'room'){ const r = App.plan.roomDef(App.store.ui.sel.id); if (r){ p.innerHTML = roomPanel(r); bindRoomPanel(); return; } }
    if (App.store.ui.sel?.kind === 'wall'){ const w = App.plan.wallOf(App.store.ui.sel.id); if (w){ p.innerHTML = wallPanel(App.store.ui.sel.id); bindWallPanel(App.store.ui.sel.id); return; } }
    p.innerHTML = overviewPanel(); bindOverview();
  }

  function renderGroupPanel(panel){
    const {tr,esc} = App.core;
    const chosen = App.interact.groupedItems(), ids = new Set(chosen.map(item => item.id));
    const items = App.store.state.furniture.filter(App.interact.groupableItem).map(item =>
      `<label><input type="checkbox" data-group-item="${esc(item.id)}"${ids.has(item.id) ? ' checked' : ''}> ${esc(App.core.furnitureName?.(item) ?? item.name)}</label>`).join('');
    const disabled = chosen.length ? '' : ' disabled';
    const warnings = chosen.filter(item => {
      const issues = App.interact.layoutCollisions(item);
      return issues.wall || issues.items.length;
    }).length;
    panel.innerHTML = `<section><h3 id="groupPanelTitle">${tr('多选家具','Select multiple items')}</h3>
      <p class="muted" role="status">${tr(`已选 ${chosen.length} 件家具`,`${chosen.length} items selected`)}
      ${warnings ? ' · ' + tr(`${warnings} 件可能压墙或重叠`,`${warnings} may cross a wall or overlap`) : ''}</p>
      <div class="layout-multi-items" role="group" aria-labelledby="groupPanelTitle">${items || tr('还没有可移动的家具','No movable furniture yet')}</div>
      <form id="groupMoveForm"><div class="form">
        <label>${tr('水平移动','Move horizontally')} (mm)<input name="dx" type="number" step="any" value="0"${disabled}></label>
        <label>${tr('垂直移动','Move vertically')} (mm)<input name="dy" type="number" step="any" value="0"${disabled}></label></div>
        <div class="actions"><button class="btn" type="submit"${disabled}>${tr('一起移动','Move selected')}</button>
        <button class="btn danger" type="button" id="groupDelete"${disabled}>${tr('删除所选','Delete selected')}</button>
        <button class="btn" type="button" id="groupDone">${tr('结束多选','Finish multi-select')}</button></div></form>
      </section>`;
    panel.querySelectorAll('[data-group-item]').forEach(box => box.onchange = () => {
      const {groupItem} = box.dataset;
      App.interact.toggleGroupedItem(groupItem);
      [...panel.querySelectorAll('[data-group-item]')].find(row => row.dataset.groupItem === groupItem)?.focus({preventScroll:true});
    });
    const move = panel.querySelector('#groupMoveForm');
    move.onsubmit = event => {
      event.preventDefault();
      App.interact.nudgeGroup(move.elements.dx.valueAsNumber,move.elements.dy.valueAsNumber);
      panel.querySelector('#groupMoveForm button[type=submit]')?.focus({preventScroll:true});
    };
    panel.querySelector('#groupDelete').onclick = App.interact.deleteSel;
    panel.querySelector('#groupDone').onclick = () => App.interact.setMultiSelect(false);
  }

  function renderMeasurePanel(panel,index){
    const measure = App.store.state.measures[index];
    if (!measure) return;
    const {tr} = App.core;
    const length = Math.round(Math.hypot(measure.a.x-measure.b.x,measure.a.y-measure.b.y));
    const fields = Object.entries({a:measure.a,b:measure.b}).flatMap(([point,{x,y}]) => {
      const label = point === 'a' ? tr('起点','Start') : tr('终点','End');
      return [['x',x,tr('横坐标','X')],['y',y,tr('纵坐标','Y')]].map(([axis,value,title]) =>
        `<label>${label} ${title} (mm)<input name="${point}${axis}" type="number" step="any" required value="${value}"></label>`);
    }).join('');
    panel.innerHTML = `<section><h3>${tr('测量线','Measurement')} · ${length} mm</h3>
      <p class="muted">${tr('拖动线身可整体移动，拖动圆点可调整起点或终点。','Drag the line to move it. Drag a dot to adjust an endpoint.')}</p>
      <form id="measureEditForm"><div class="form">${fields}</div>
      <div class="actions"><button class="btn" type="submit">${tr('更新测量线','Update measurement')}</button>
      <button class="btn danger" type="button" id="measureDelete">${tr('删除这条线','Delete this line')}</button>
      <button class="btn" type="button" id="measureDone">${tr('完成','Done')}</button></div>
      <p role="status" id="measureStatus"></p></form></section>`;
    const form = panel.querySelector('#measureEditForm');
    form.onsubmit = event => {
      event.preventDefault();
      const {ax,ay,bx,by} = form.elements;
      if (App.interact.updateMeasure(index,{a:{x:ax.valueAsNumber,y:ay.valueAsNumber},b:{x:bx.valueAsNumber,y:by.valueAsNumber}})){
        panel.querySelector('#measureEditForm button[type=submit]')?.focus({preventScroll:true});
      } else {
        form.querySelector('#measureStatus').textContent = tr('起点和终点至少相距 1 mm。','The endpoints must be at least 1 mm apart.');
      }
    };
    panel.querySelector('#measureDelete').onclick = App.interact.deleteSel;
    panel.querySelector('#measureDone').onclick = () => App.interact.select(null);
  }

  function wallPanel(id){
    const w = App.plan.wallOf(id), dem = App.store.state.demolished.includes(id);
    const KINDS = {e:App.core.tr('外墙','Exterior'), b:App.core.tr('承重墙','Load-bearing'), n:App.core.tr('非承重墙','Partition'), low:App.core.tr('矮墙','Low wall')};
    const canDem = w[4] === 'n' || w[4] === 'low';
    return `<section><h3>${App.core.tr('墙体','Wall')} <small>${App.core.esc(id)}</small></h3>
    <div class="stats">
      <div><small>${App.core.tr('类型','Kind')}</small><span class="big" style="font-size:15px">${App.core.esc(KINDS[w[4]] || w[4])}</span></div>
      <div><small>${App.core.tr('长度','Length')}</small><span class="big">${App.geom.fmt(App.geom.wallLength(w)/1000, 1)}</span> m</div></div>
    <div class="muted" style="font-size:12px;margin-top:6px">${App.core.tr('厚度','Thickness')} ${Math.round(w[6]?.thickness ?? Math.min(w[2]-w[0], w[3]-w[1]))} mm · ${App.core.tr('高度','Height')} ${App.plan.wallHeight(w)} mm</div>
    <div class="actions">
      ${canDem ? `<button class="btn ${dem ? '' : 'danger'}" id="wToggle">${dem ? App.core.tr('恢复墙体','Restore wall') : App.core.tr('标记拆除','Mark for removal')}</button>`
                 : `<span class="muted">${App.core.tr('承重墙与外墙不可拆除','Bearing and exterior walls cannot be removed')}</span>`}
      <button class="btn" id="back">${App.core.tr('← 返回','← Back')}</button></div></section>`;
  }
  function bindWallPanel(id){
    if (App.core.$('#wToggle')) App.core.$('#wToggle').onclick = () => App.interact.toggleWall(id);
    App.core.$('#back').onclick = () => App.interact.select(null);
  }

  function overviewPanel(){
    const rows = App.store.ROOMS.map(r => {
      const st = App.store.roomState(r.id), m = App.plan.matInfo(st.mat);
      const id = App.core.esc(r.id), name = App.core.esc(App.core.roomName(r, st));
      return `<tr class="click" data-room="${id}"><td><button class="room-table-button" type="button" aria-describedby="room-area-${id}">
        <span class="sw" style="background:${m.sw}" aria-hidden="true"></span>${name}${r.counted===false?' <span class="muted">*</span>':''}</button></td>
      <td class="r" id="room-area-${id}">${App.geom.fmt(App.geom.roomArea(r))} m²</td></tr>`;
    }).join('');
    const tot = App.store.ROOMS.filter(r => r.counted !== false).reduce((a,r) => a + App.geom.roomArea(r), 0);
    const {rows:materials, total:cost} = flooringEstimate();
    const {tr,esc,nm} = App.core;
    const matRows = materials.map(({key, name, price, area, subtotal, sw}) => `<tr>
      <td><span class="sw" style="background:${sw}" aria-hidden="true"></span>${esc(nm(name))}</td>
      <td class="r">${App.geom.fmt(area,1)} m²</td>
      <td class="r"><span class="floor-price-slot"><button type="button" class="floor-price" data-edit-mat-price="${esc(key)}"
        aria-label="${esc(floorPriceLabel(nm(name), price))}">${formatFloorPrice(price)}</button></span></td>
      <td class="r" data-floor-subtotal>${formatYuan(subtotal)}</td></tr>`).join('');
    const dem = App.store.state.demolished.map(App.plan.wallOf).filter(Boolean);
    const demLen = dem.reduce((a,w) => a + App.geom.wallLength(w), 0) / 1000;
    const components = App.geom.componentCount(App.store.state.furniture);
    return `
  <section><h3>${App.core.tr('房间面积','Room Areas')} <small>${App.core.tr('点击编辑地面与天花','Edit flooring and ceilings')}</small></h3>
    <table>${rows}</table>
    <div class="total"><span>${App.core.tr('套内使用面积','Net floor area')}</span><b>${App.geom.fmt(tot)} m²</b></div>
    <div class="muted" style="font-size:11px;margin-top:4px">${App.core.tr('带 * 的区域不计入套内使用面积，面积按墙体内净尺寸计算。','Areas marked * are excluded from the net interior area. Room areas use inner wall dimensions.')}</div></section>
  <section><h3>${tr('地面材料估算','Flooring Materials Estimate')} <small>${tr('点击单价可修改','Select a unit price to edit')}</small></h3>
    <table class="flooring-estimate"><thead><tr><th scope="col">${tr('材料','Material')}</th><th scope="col" class="r">${tr('净面积','Net area')}</th>
      <th scope="col" class="r">${tr('单价','Unit price')}</th><th scope="col" class="r">${tr('小计','Subtotal')}</th></tr></thead><tbody>${matRows}</tbody></table>
    <div class="total"><span>${tr('地面材料合计','Flooring materials total')}</span><b data-floor-total aria-live="polite">${formatYuan(cost)}</b></div>
    <p class="muted" style="font-size:12px;margin:6px 0 0">${flooringScope()}</p></section>
  <section><h3>${App.core.tr('方案统计','Plan Stats')}</h3>
    <div class="stats"><div><small>${App.core.tr('家具数量','Furniture')}</small><span class="big">${App.store.state.furniture.length - components}</span></div>
      ${components ? `<div><small>${App.core.tr('构件数量','Components')}</small><span class="big">${components}</span></div>` : ''}
      <div><small>${App.core.tr('拆除墙体','Walls removed')}</small><span class="big">${App.geom.fmt(demLen,1)}</span> m</div></div>
    <div class="actions"><button class="btn" id="clearMeasure">${App.core.tr('清除测量','Clear measures')} (${App.store.state.measures.length})</button></div></section>
  ${App.core.COARSE ? App.core.tr(`<details class="quick-controls"><summary>触屏操作</summary><div class="kbd">
    <kbd>单指拖动</kbd><span>空白处平移画面</span><kbd>双指</kbd><span>捏合缩放、拖动平移</span>
    <kbd>家具库</kbd><span>点一下放到画面中央，或按住向右拖到指定位置</span>
    <kbd>点家具</kbd><span>选中后拖动移动；拖顶部圆点旋转、右下方块改尺寸</span>
    <kbd>工具条</kbd><span>选中后底部可旋转 / 复制 / 删除</span>
    <kbd>测量</kbd><span>按住拖出一条线，或依次点两点</span>
    <kbd>3D 漫游</kbd><span>左下摇杆移动，拖动屏幕转向，点按附近的门扇</span>
  </div></details>`, `<details class="quick-controls"><summary>Touch Controls</summary><div class="kbd">
    <kbd>1-finger drag</kbd><span>Pan on empty space</span><kbd>2 fingers</kbd><span>Pinch to zoom, drag to pan</span>
    <kbd>Library</kbd><span>Tap to place at center, or hold and drag right to a spot</span>
    <kbd>Tap item</kbd><span>Drag to move; top dot rotates, bottom-right square resizes</span>
    <kbd>Toolbar</kbd><span>Bottom bar can rotate / duplicate / delete</span>
    <kbd>Measure</kbd><span>Hold and drag a line, or tap two points</span>
    <kbd>3D walk</kbd><span>Joystick moves, drag to look, tap a nearby door leaf</span>
  </div></details>`) : ''}
  ${App.core.tr(`<details class="quick-controls keyboard"><summary>键盘快捷键</summary><div class="kbd">
    <kbd>拖拽</kbd><span>左侧家具拖入平面图</span><kbd>V</kbd><span>选择 / 移动</span><kbd>M</kbd><span>测量（Shift 水平/垂直）</span>
    <kbd>X</kbd><span>拆改非承重墙（黑色为承重墙）</span><kbd>R</kbd><span>旋转 90°（Shift 反向）</span><kbd>方向键</kbd><span>微调 10mm（Shift 100mm）</span>
    <kbd>⌘/Ctrl D</kbd><span>复制</span><kbd>Delete</kbd><span>删除</span><kbd>⌘/Ctrl Z</kbd><span>撤销</span><kbd>T</kbd><span>切换 2D / 3D</span><kbd>F</kbd><span>适应窗口</span><kbd>Esc</kbd><span>取消选择</span>
  </div></details>`, `<details class="quick-controls keyboard"><summary>Keyboard Shortcuts</summary><div class="kbd">
    <kbd>Drag</kbd><span>Drag furniture onto the plan</span><kbd>V</kbd><span>Select / move</span><kbd>M</kbd><span>Measure (Shift: horizontal/vertical)</span>
    <kbd>X</kbd><span>Demolish non-bearing walls (black = bearing)</span><kbd>R</kbd><span>Rotate 90° (Shift reverses)</span><kbd>Arrows</kbd><span>Nudge 10mm (Shift 100mm)</span>
    <kbd>⌘/Ctrl D</kbd><span>Duplicate</span><kbd>Delete</kbd><span>Delete</span><kbd>⌘/Ctrl Z</kbd><span>Undo</span><kbd>T</kbd><span>Toggle 2D / 3D</span><kbd>F</kbd><span>Fit to window</span><kbd>Esc</kbd><span>Deselect</span>
  </div></details>`)}`;
  }
  function bindOverview(){
    document.querySelectorAll('#panel tr[data-room]').forEach(row => row.onclick = () => {
      const id = row.dataset.room;
      const restoreFocus = row.contains(document.activeElement);
      App.interact.select({kind:'room', id});
      if (restoreFocus) App.core.$('#roomPropertiesTitle')?.focus({preventScroll:true});
      if (!App.io.is3D()) return;
      // 已在室内时点总览里的房间 = 平滑飞到那个房间，而不是飞到鸟瞰机位（裁切会错位）
      if (App.view3d?.roomViewing?.()) App.view3d.enterRoom(id);
      else App.view3d.flyToRoom(id);
    });
    App.core.$('#clearMeasure').onclick = () => App.store.state.measures.length && App.store.mutate(() => App.store.state.measures = []);
    document.querySelectorAll('#panel .flooring-estimate [data-edit-mat-price]').forEach(button => {
      const key = button.dataset.editMatPrice, subtotal = button.closest('tr').querySelector('[data-floor-subtotal]');
      button.onclick = () => editFloorPrice(button, () => {
        const summary = flooringEstimate();
        subtotal.textContent = formatYuan(summary.rows.find(row => row.key === key).subtotal);
        App.core.$('[data-floor-total]').textContent = formatYuan(summary.total);
      });
    });
  }

  // 底部浮动工具条：触屏没有键盘，旋转 / 复制 / 删除都放在这里
  function renderFab(){
    const {sel,mode} = App.store.ui, {tr} = App.core, fab = App.core.$('#fab');
    const f = sel?.kind === 'furn' && App.store.getF(sel.id), r = sel?.kind === 'room' && App.plan.roomDef(sel.id);
    fab.classList.toggle('has-ceiling-item',App.ceilingFurniture.is(f) && !App.store.ui.ceilingPreview);
    const windowSelected = sel?.kind === 'window';
    const multi = App.interact.multiActive();
    const measure = !App.io.is3D() && mode === 'plan' && sel?.kind === 'measure' && App.store.state.measures[sel.id];
    if (!f && !r && !windowSelected && !multi && !measure){ fab.classList.remove('show'); return; }
    const chosen = multi ? App.interact.groupedItems().length : 0;
    if (multi || measure){
      const name = multi ? tr(`已选 ${chosen} 件`,`${chosen} selected`)
        : tr('测量线','Measurement') + ' · ' + Math.round(Math.hypot(measure.a.x-measure.b.x,measure.a.y-measure.b.y)) + ' mm';
      fab.innerHTML = `<span class="name">${name}</span>
        <button class="btn narrow-only" data-a="prop">${multi ? tr('选择家具','Select items') : tr('编辑测量线','Edit measurement')}</button>
        <button class="btn danger" data-a="del"${multi && !chosen ? ' disabled' : ''}>${multi ? tr('删除所选','Delete selected') : tr('删除这条线','Delete this line')}</button>
        <button class="btn" data-a="done">${tr('完成','Done')}</button>`;
    } else if (f){
      fab.innerHTML = `<span class="name">${App.core.esc(App.core.furnitureName(f))}</span><button class="btn" data-a="rotL" aria-label="${tr('逆时针旋转 90°','Rotate counter-clockwise by 90 degrees')}">↺</button><button class="btn" data-a="rotR">↻ ${App.core.tr('旋转','Rotate')}</button>
       <button class="btn" data-a="dup">${App.core.tr('复制','Duplicate')}</button><button class="btn danger" data-a="del">${App.core.tr('删除','Delete')}</button><span class="sep"></span>
       <button class="btn narrow-only" data-a="prop">${App.core.tr('属性','Properties')}</button><button class="btn" data-a="done">${App.core.tr('完成','Done')}</button>`;
    } else {
      fab.innerHTML = `<span class="name">${windowSelected ? App.core.tr('窗','Window') : App.core.esc(App.core.roomName(r.id))}</span><button class="btn narrow-only" data-a="prop">${windowSelected ? App.core.tr('窗属性','Window properties') : App.core.tr('房间属性','Room properties')}</button><button class="btn" data-a="done">${App.core.tr('完成','Done')}</button>`;
    }
    fab.classList.add('show');
    fab.querySelectorAll('[data-a]').forEach(b => b.onclick = () => ({
      rotL:() => App.interact.rotateSel(-90), rotR:() => App.interact.rotateSel(90), dup:App.interact.duplicateSel, del:App.interact.deleteSel,
      prop:() => drawer('panel', true),
      done:() => { if (multi) App.interact.setMultiSelect(false); else App.interact.select(null); closeDrawers(); },
    })[b.dataset.a]());
  }

  function clearLayout(){
    const n = App.store.state.furniture.length;
    if (!n) return App.core.toast(App.core.tr('当前没有布置任何家具', 'There is no furniture to clear'));
    const prompt = App.geom.componentCount(App.store.state.furniture)
      ? App.core.tr(`确定清空全部 ${n} 件家具、家电和构件吗？`, `Remove all ${n} furniture, appliance and component items?`)
      : App.core.tr(`确定清空全部 ${n} 件家具 / 家电吗？`, `Remove all ${n} furniture / appliance items?`);
    if (!confirm(prompt + '\n' + App.core.tr('墙体、地面材料和测量线会保留，可点「撤销」恢复。', 'Walls, flooring and measurements are kept. You can Undo this.'))) return;
    App.store.ui.sel = null; App.store.mutate(() => App.store.state.furniture = []);
    App.core.toast(App.core.tr('已清空布置，可点「撤销」恢复', 'Layout cleared — Undo to restore'));
  }

  /* 侧栏开合：which = 'lib' | 'panel' | null，open 不传则切换。
   * 宽屏：侧栏在布局中收起 / 展开（记住选择）；窄屏：侧栏是浮层抽屉，一次只开一个，which = null 表示全部关闭 */
  const PANES = 'huxing-panes';
  const panes = (() => { try { return JSON.parse(localStorage.getItem(PANES)) || {}; } catch(e) { return {}; } })();
  function drawer(which, open){
    const app = App.core.$('.app'), els = {lib:App.core.$('aside.lib'), panel:App.core.$('aside.right')}, n = App.core.narrow();
    if (n){
      Object.entries(els).forEach(([k, el]) => el.classList.toggle('open', k === which && (open ?? !el.classList.contains('open'))));
    } else {
      Object.values(els).forEach(el => el.classList.remove('open'));
      if (which){
        const k = which === 'lib' ? 'hideLib' : 'hidePanel';
        panes[k] = open === undefined ? !panes[k] : !open;
        try { localStorage.setItem(PANES, JSON.stringify(panes)); } catch(e) {}
      }
    }
    app.classList.toggle('hide-lib', !!panes.hideLib); app.classList.toggle('hide-panel', !!panes.hidePanel);
    syncPaneBtns();
  }
  function syncPaneBtns(){
    const els = {lib:App.core.$('aside.lib'), panel:App.core.$('aside.right')}, n = App.core.narrow();
    const vis = k => n ? els[k].classList.contains('open') : !panes[k === 'lib' ? 'hideLib' : 'hidePanel'];
    const lib = App.core.$('#tgLib'), panel = App.core.$('#tgPanel');
    const libOpen = vis('lib'), panelOpen = vis('panel');
    lib.classList.toggle('on', libOpen); panel.classList.toggle('on', panelOpen);
    lib.setAttribute('aria-expanded', String(libOpen)); panel.setAttribute('aria-expanded', String(panelOpen));
    const libLabel = libOpen ? App.core.tr('收起左侧工具', 'Hide tools') : App.core.tr('展开左侧工具', 'Show tools');
    const panelLabel = panelOpen ? App.core.tr('收起属性面板', 'Hide properties') : App.core.tr('展开属性面板', 'Show properties');
    lib.setAttribute('aria-label', libLabel); lib.title = libLabel + ' ( [ )';
    panel.setAttribute('aria-label', panelLabel); panel.title = panelLabel + ' ( ] )';
    App.core.$('#stage').classList.toggle('drawer-panel', n && panelOpen);   // 属性抽屉盖住画面时让出底部工具条
  }
  function closeDrawers(){ if (App.core.narrow()) drawer(null); }

  const paints = [
    {color:'#ffffff', label:['哑光白','Matte white'],finish:['哑光乳胶漆','Matte emulsion paint']},
    {color:'#f6f1e8', label:['暖白','Warm white'],finish:['哑光乳胶漆','Matte emulsion paint']},
    {color:'#e4e5e3', label:['浅灰','Light grey'],finish:['矿物涂料','Mineral paint']},
    {color:'#d9c5ab', label:['米杏色','Soft beige'],finish:['艺术涂料','Decorative paint']},
  ];
  function ceilingRoomSection(r){
    if(r.bay)return '';
    const {tr,esc}=App.core, ceiling=App.ceilingFurniture.view();
    const data=App.ceilingModel.room(ceiling,r.id),height=App.ceilingModel.baseHeight(ceiling,r.id);
    const lowest=r.outdoor && !data.zones.length?null:height-Math.max(0,...data.zones.map(zone=>zone.drop));
    const color=data.color||App.ceilingModel.defaultColor, finish=data.finish||paints[0].finish[0];
    const preset=paints.find(paint=>paint.finish.includes(finish));
    const paintButtons=paints.map((paint,i)=>{
      const on=paint.color.toLowerCase()===color.toLowerCase() && paint.finish.includes(finish);
      return `<button type="button" class="mat ${on?'on':''}" aria-pressed="${on}" data-ceiling-paint="${i}"><i style="background:${paint.color}"></i><span>${tr(...paint.label)}<small>${tr(...paint.finish)}</small></span></button>`;
    }).join('');
    const actions=App.ceilingEditor.active()?'':`<button class="btn" id="roomCeilingDesign">${tr('编辑吊顶造型','Edit ceiling shapes')}</button><button class="btn" id="roomCeilingLibrary">${tr('添加顶装家具','Add a ceiling fixture')}</button>`;
    return `<section id="roomCeilingProps"><h3>${tr('天花','Ceiling')}</h3>
      <div class="stats">
        <div><small>${r.outdoor?tr('房间投影面积','Room plan area'):tr('顶面投影面积','Ceiling plan area')}</small><span class="big">${App.geom.fmt(App.geom.roomArea(r))}</span> m²</div>
        <div><small>${tr('吊顶分区 / 顶装件','Ceiling zones / fixtures')}</small><span class="big">${data.zones.length} / ${data.fixtures.length}</span></div>
        <div style="grid-column:1/-1"><small>${tr('最低完成面净高','Lowest finished ceiling')}</small><span class="big" id="roomCeilingClear">${lowest===null?'—':App.geom.fmt(lowest,1)}</span>${lowest===null?'':' mm'}</div>
      </div>
      <div class="form"><label>${tr('原顶净高','Base height')} (mm)<input type="number" id="roomCeilingHeight" min="1" max="30000" step="1" value="${height}"></label>
      ${r.outdoor?'':`<label>${tr('原顶颜色','Base color')}<input type="color" id="roomCeilingColor" value="${esc(color)}"></label>`}</div>
      ${r.outdoor?`<p class="ceiling-note">${tr('露台仅在已绘制的吊顶范围内显示顶面。','Outdoor ceilings appear within the shapes you draw.')}</p>`:
        `<h4>${tr('原顶饰面','Base finish')}</h4><div class="mats">${paintButtons}</div>
        <div class="form" style="margin-top:8px"><label class="full">${tr('饰面名称','Finish name')}<input id="roomCeilingFinish" maxlength="120" value="${esc(preset?tr(...preset.finish):finish)}"></label></div>`}
      <div class="actions">${data.baseHeight===undefined?'':`<button class="btn" id="roomCeilingInherit">${tr('沿用全屋高度','Use project height')}</button>`}${actions}</div></section>`;
  }
  function bindCeilingRoom(r){
    const section=App.core.$('#roomCeilingProps');
    if(!section)return;
    if(App.store.ui.ceilingPreview){
      section.querySelectorAll('button,input').forEach(el=>{el.disabled=true;});
      return;
    }
    const apply=patch=>{
      try{App.ceilingFurniture.applyRoom(r.id,patch);}
      catch(error){App.core.toast(error.message);renderPanel();}
    };
    const height=section.querySelector('#roomCeilingHeight');
    height.onchange=()=>{if(height.reportValidity() && Number.isFinite(height.valueAsNumber))apply({baseHeight:height.valueAsNumber});else renderPanel();};
    const color=section.querySelector('#roomCeilingColor');
    if(color)color.onchange=()=>apply({color:color.value});
    const finish=section.querySelector('#roomCeilingFinish');
    if(finish)finish.onchange=()=>{
      const label=finish.value.trim(), paint=paints.find(p=>p.finish.includes(label));
      apply({finish:paint?.finish[0]||label||null});
    };
    section.querySelectorAll('[data-ceiling-paint]').forEach(b=>b.onclick=()=>{
      const paint=paints[Number(b.dataset.ceilingPaint)];
      apply({finish:paint.finish[0],color:paint.color});
    });
    const inherit=section.querySelector('#roomCeilingInherit');
    if(inherit)inherit.onclick=()=>apply({baseHeight:null});
    const library=section.querySelector('#roomCeilingLibrary');
    if(library)library.onclick=App.interact.openCeilingLibrary;
    const edit=section.querySelector('#roomCeilingDesign');
    if(edit)edit.onclick=()=>{App.ceilingEditor.open(r.id);if(App.core.narrow())drawer('lib',true);};
  }

  function roomPanel(r){
    const st = App.store.roomState(r.id), info = App.plan.matInfo(st.mat);
    const a = App.geom.roomArea(r), height=App.ceilingModel.baseHeight(App.store.state.ceiling,r.id)/1000;
    const inside = App.store.state.furniture.filter(f => App.ceilingFurniture.is(f) ? f.ceiling.roomId===r.id : App.assistant.pointInPoly(f.cx,f.cy,r.poly));
    const spans = App.dimensionGeometry.roomSpans(r, App.store.ui.dimensionRoomPoint);
    const clear = axis => spans ? Math.round((spans[axis][1].value - spans[axis][0].value) * 10) / 10 : '—';
    const {tr,esc,nm} = App.core;
    const mats = Object.entries(App.store.MATS).map(([key,material]) => {
      const name = nm(material.name), selected = key === st.mat;
      return `<div class="mat floor-card ${selected ? 'on' : ''}">
        <i style="background:${material.sw}" aria-hidden="true"></i>
        <div class="floor-copy">
          <button type="button" class="floor-pick" data-mat="${esc(key)}" aria-pressed="${selected}">${esc(name)}</button>
          <span class="floor-price-slot"><button type="button" class="floor-price" data-edit-mat-price="${esc(key)}"
            aria-label="${esc(floorPriceLabel(name, material.price))}">${formatFloorPrice(material.price)}</button></span>
        </div></div>`;
    }).join('');
    // 房间效果图：显示该房间最近一张（标题条 / 效果图页签生成的都算）
    const latest = App.assistant.roomLatestRender(r.id);
    const shotHtml = latest
      ? `<button class="roomshot" id="roomThumb" title="${App.core.esc(App.core.tr('点击放大','Click to enlarge'))}"><img src="${App.core.esc(App.core.renderAssetUrl(latest.url))}" alt=""><span>${App.core.esc(App.assistant.rRecTitle(latest))}</span></button>`
      : `<div class="muted" style="font-size:12px">${App.core.tr('进入房间后可在顶部标题条生成房间效果图','Enter the room, then generate a room render from the top bar')}</div>`;
    return `<section><h3 id="roomPropertiesTitle" tabindex="-1">${App.core.tr('房间','Room')}</h3>
    <div class="form"><label class="full">${App.core.tr('名称','Name')}<input id="rName" value="${App.core.esc(st.name)}"></label></div>
    <div class="stats" style="margin-top:10px">
      <div><small>${App.core.tr('使用面积','Floor area')}</small><span class="big">${App.geom.fmt(a)}</span> m²</div>
      <div><small>${App.core.tr('周长','Perimeter')}</small><span class="big">${App.geom.fmt(App.geom.roomPerimeter(r),1)}</span> m</div>
      <div><small>${App.core.tr('截面净宽','Section clear width')}</small><span class="big">${clear('x')}</span> mm</div>
      <div><small>${App.core.tr('截面净深','Section clear depth')}</small><span class="big">${clear('y')}</span> mm</div></div>
    <div class="muted">${App.core.tr(`墙面面积（原顶高 ${height} m，未扣门窗）约 ${App.geom.fmt(App.geom.roomPerimeter(r)*height,1)} m²`, `Wall area (${height} m base ceiling, openings not deducted) ≈ ${App.geom.fmt(App.geom.roomPerimeter(r)*height,1)} m²`)}</div>
    <div class="actions"><button class="btn primary" id="enterRoomBtn">${App.core.tr('进入房间','Enter room')}</button></div></section>
  <section><h3>${tr('地面材料','Flooring')} <small>${tr('点击价格修改','Click a price to edit')}</small></h3><div class="mats">${mats}</div>
    <div class="total"><span>${tr('地面材料估价','Estimated flooring materials')}</span><b data-room-floor-estimate aria-live="polite">${formatYuan(flooringCost(a, info.price))}</b></div>
    <p class="muted" style="font-size:12px;margin:6px 0 0">${flooringScope()}</p></section>
  ${App.appearanceUI?.roomSections(r) || ''}
  ${App.windowHeight?.panel({kind:'room',id:r.id}) || ''}
  ${ceilingRoomSection(r)}
  <section><h3>${App.core.tr('房间效果图','Room render')} ${latest ? `<small>${App.core.tr('最近一张','Latest')}</small>` : ''}</h3>${shotHtml}</section>
  <section><h3>${App.geom.componentCount(inside) ? App.core.tr('房间内家具和构件','Furniture and components in room') : App.core.tr('房间内家具','Furniture in room')} <small>${App.core.tr(`${inside.length} 件`, `${inside.length} items`)}</small></h3>
    <table>${inside.map(f => `<tr class="click" data-fid="${App.core.esc(f.id)}"><td>${App.core.esc(App.core.furnitureName(f))}</td><td class="r muted">${f.w}×${f.d}</td></tr>`).join('') || `<tr><td class="muted">${App.core.tr('暂无','None')}</td></tr>`}</table>
    <div class="actions"><button class="btn" id="back">${App.core.tr('← 返回总览','← Back to overview')}</button></div></section>`;
  }
  function floorPriceLabel(name, price){
    return App.core.tr(`修改${name}单价，当前${price}元每平方米`, `Edit ${name} unit price, currently ${price} CNY per square metre`);
  }

  function editFloorPrice(button, updateEstimate){
    const {tr,nm} = App.core, key = button.dataset.editMatPrice;
    const material = App.store.MATS[key], name = nm(material.name);
    const editor = document.createElement('span');
    editor.className = 'floor-price-editor';
    editor.innerHTML = `<span aria-hidden="true">¥</span><input type="number" min="0" step="0.01" required inputmode="decimal"><span aria-hidden="true">/m²</span>`;
    const input = editor.querySelector('input');
    input.value = material.price;
    input.dataset.matPrice = key;
    input.setAttribute('aria-label', tr(`${name}单价（元/平方米）`, `${name} unit price (CNY per square metre)`));

    function finish(save, refocus){
      if (!editor.isConnected) return;
      input.onblur = null;
      if (save){
        const cents = Math.round(input.valueAsNumber * 100);
        if (!input.validity.valid || !Number.isSafeInteger(cents)){
          App.core.toast(tr('请输入非负单价，最多两位小数。','Enter a non-negative unit price with up to two decimal places.'));
        } else if (cents / 100 !== material.price){
          const before = App.store.snap();
          material.price = cents / 100;
          App.store.commit(before);
          updateEstimate(material.price);
        }
      }
      button.textContent = formatFloorPrice(material.price);
      button.setAttribute('aria-label', floorPriceLabel(name, material.price));
      editor.replaceWith(button);
      if (refocus) button.focus({preventScroll:true});
    }

    input.onblur = () => finish(true, false);
    input.onkeydown = event => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      finish(event.key === 'Enter', true);
    };
    button.replaceWith(editor);
    input.focus({preventScroll:true});
    input.select();
  }

  function bindRoomPanel(){
    const id = App.store.ui.sel.id;
    const room = App.plan.roomDef(id);
    bindCeilingRoom(room);
    App.windowHeight?.bind({kind:'room',id});
    App.core.$('#rName').onchange = e => {
      const state = App.store.roomState(id), name = e.target.value.trim();
      if (!name || name === state.name){ e.target.value = state.name; return; }
      App.store.mutate(() => { state.name = name; state.nameCustomized = true; });
    };
    document.querySelectorAll('#panel [data-mat]').forEach(b => b.onclick = () => App.store.mutate(() => {
      const key = App.plan.matKey(b.dataset.mat);
      App.store.roomState(id).mat = key;
      App.appearanceUI?.matchFloorMaterial(id, key);
    }));
    App.appearanceUI?.bindRoom(id);
    const estimate = App.core.$('[data-room-floor-estimate]');
    document.querySelectorAll('#panel [data-edit-mat-price]').forEach(button => {
      const key = button.dataset.editMatPrice;
      button.onclick = () => editFloorPrice(button, price => {
        if (App.store.roomState(id).mat === key){
          estimate.textContent = formatYuan(flooringCost(App.geom.roomArea(room), price));
        }
      });
    });
    document.querySelectorAll('#panel tr[data-fid]').forEach(tr => tr.onclick = () => App.interact.select({kind:'furn', id:tr.dataset.fid}));
    if (App.core.$('#enterRoomBtn')) App.core.$('#enterRoomBtn').onclick = () => { closeDrawers(); App.io.studioEnterRoom(id); };
    if (App.core.$('#roomThumb')) App.core.$('#roomThumb').onclick = () => { const rec = App.assistant.roomLatestRender(id); if (rec) App.assistant.openLightbox(rec.url, App.assistant.rRecTitle(rec), rec); };
    App.core.$('#back').onclick = () => {
      const restoreFocus = document.activeElement === App.core.$('#back');
      App.interact.select(null);
      if (restoreFocus){
        [...document.querySelectorAll('#panel [data-room]')].find(row => row.dataset.room === id)
          ?.querySelector('.room-table-button')?.focus({preventScroll:true});
      }
    };
  }

  function mountingPanel(f){
    if(!App.ceilingFurniture.is(f))return '';
    const {tr,esc}=App.core,fixture=App.ceilingFurniture.toFixture(f), ceiling=App.ceilingFurniture.view();
    const room=App.plan.roomDef(f.ceiling.roomId);
    if(!room)return '';
    const height=Math.round(App.ceilingModel.fixtureHeight(ceiling,room,fixture));
    const options=App.ceilingModel.room(ceiling,room.id).zones.map(zone=>
      `<option value="${esc(zone.id)}" ${zone.id===fixture.zoneId?'selected':''}>${esc(zone.name)}</option>`).join('');
    const model = App.openFurnitureModels?.get(f.modelId);
    const modelHeight = model?.ceilingMount === f.type ? f.bodyHeight : null;
    return `<section><h3>${tr('顶面安装','Ceiling mounting')} <small>${esc(App.core.roomName(room.id))}</small></h3>
      <div class="form"><label class="full">${tr('安装面','Mounting surface')}<select id="fMountZone"><option value="">${tr('随所在顶面','Automatic at this position')}</option>${options}</select></label>
        ${modelHeight ? `<label>${tr('模型高度','Model height')} (mm)<input id="fModelBodyHeight" type="number" min="1" max="${height-(fixture.hang ?? 0)}" step="any" value="${modelHeight}"></label>` : ''}
        ${fixture.type==='pendant'?`<label>${modelHeight ? tr('额外吊长','Extra suspension drop') : tr('吊长','Pendant drop')} (mm)<input id="fHang" type="number" min="0" max="${height-(modelHeight || 1)}" step="any" value="${fixture.hang??Math.min(480,height*.35)}"></label>`:''}
        ${!modelHeight && ['spot','track'].includes(fixture.type)?`<label>${tr('倾角','Tilt')} (°)<input id="fTilt" type="number" min="-85" max="85" step="any" value="${fixture.tilt??0}"></label>`:''}
      </div>
      <p class="ceiling-note">${tr('安装面标高','Mount elevation')} ${height} mm · ${tr('移至另一房间时自动更新安装位置。','Moving to another room updates the mount.')}</p></section>`;
  }
  function openModelCredit(model){
    const {tr,esc} = App.core;
    const source = `<a href="${esc(model.sourceUrl)}" target="_blank" rel="noopener">${esc(model.source)}</a>`;
    const license = model.licenseUrl
      ? `<a href="${esc(model.licenseUrl)}" target="_blank" rel="noopener">${esc(model.license)}</a>` : esc(model.license);
    const author = Array.isArray(model.author) ? model.author.join(', ') : model.author;
    const format = model.source === 'Sweet Home 3D' && model.file ? tr('转换为 GLB','Converted to GLB') : '';
    const dimensions = model.estimatedDimensions
      ? tr('按比例估算尺寸','Proportionally estimated dimensions')
      : tr('原始尺寸为模型参考值','Original dimensions are from the reference model');
    const note = model.referenceNote ? `<p class="muted">${esc(model.referenceNote)}</p>` : '';
    return `<p class="muted" style="margin:8px 0 0">${[source,author && esc(author),license,format,dimensions].filter(Boolean).join(' · ')}</p>${note}`;
  }
  function updateFurnitureModelStatus(modelId){
    const region = App.core.$('[data-furniture-model-status]');
    if (!region || (modelId && modelId !== region.dataset.modelId)) return;
    const status = App.io.is3D() && App.view3d?.furnitureModelStatus(region.dataset.modelId);
    const {tr} = App.core;
    const message = status === 'loading' ? tr('正在加载 3D 模型…','Loading 3D model…')
      : status === 'failed' ? tr('3D 模型加载失败。当前显示尺寸占位。','The 3D model failed to load. The outline shows its size.') : '';
    const live = region.querySelector('[role="status"]');
    if (live.textContent !== message) live.textContent = message;
    region.dataset.furnitureModelStatus = status || '';
    region.querySelector('[data-retry-furniture-model]').hidden = status !== 'failed';
    region.hidden = !status;
    App.appearanceUI?.refreshHints();
  }

  function furnPanel(f){
    const component = f.type === 'component', mounted=App.ceilingFurniture.is(f);
    const model = App.openFurnitureModels?.get(f.modelId);
    const table = App.geom.tableTopType(f.type), top = App.geom.tableTopShape(f);
    const circular = table && top !== 'rect';
    const cornerDepth = Math.min(950, f.d*.56, f.w*.4);
    const footprint = f.type === 'cornersofa' ? cornerDepth * (f.w + f.d - cornerDepth)
      : f.w*f.d * (circular ? Math.PI/4 : 1);
    // 挂在窗或推拉门上的窗帘：宽、深、中心和朝向每次提交都按洞口重算，只读并写明来源，不产生无效的撤销步骤。
    const hung = f.type === 'drape' && f.placement?.kind === 'window';
    const fixed = hung ? ' readonly' : '';
    const opening = hung ? App.placement.openingName(f.placement.windowId) : '';
    const hungNote = (key, zh, en) => hung ? `<small data-drape-geometry="${key}">${App.core.esc(App.core.tr(zh, en))}</small>` : '';
    return `<section><h3>${component ? App.core.tr('构件属性','Component') : App.core.tr('家具属性','Furniture')}</h3>
    <div class="form">
      ${App.furniturePlacementUI?.overlapSelector(f) || ''}
      <label class="full">${App.core.tr('名称','Name')}<input id="fName" value="${App.core.esc(f.name)}"></label>
      <label>${App.core.tr('宽','Width')} (mm)<input type="number" id="fW" value="${f.w}" min="${mounted?1:50}" step="${mounted?'any':10}"${fixed}>${hungNote('w',`宽度随${opening} 自动计算，改两侧外延或重新绑定`,`Width follows ${opening}; change the overhang or rebind`)}</label>
      <label>${App.core.tr('深','Depth')} (mm)<input type="number" id="fD" value="${f.d}" min="${mounted?1:50}" step="${mounted?'any':10}"${fixed}>${hungNote('d','深度按窗帘层自动计算','Depth follows the curtain layers')}</label>
      ${App.furniturePlacementUI?.heightFields(f) || ''}
      <label>${App.core.tr('中心','Center')} X (mm)<input type="number" id="fX" value="${mounted?f.cx:Math.round(f.cx)}" step="${mounted?'any':10}"${fixed}>${hungNote('x',`位置随${opening}`,`Follows ${opening}`)}</label>
      <label>${App.core.tr('中心','Center')} Y (mm)<input type="number" id="fY" value="${mounted?f.cy:Math.round(f.cy)}" step="${mounted?'any':10}"${fixed}>${hungNote('y',`位置随${opening}`,`Follows ${opening}`)}</label>
      <label>${App.core.tr('旋转','Rotation')} (°)<input type="number" id="fR" value="${f.rot}" step="${mounted?'any':15}"${fixed}>${hungNote('rot','朝向由所挂窗户决定','Faces the room from its opening')}</label>
      <label>${model ? App.core.tr('平面颜色','Plan color') : component ? App.core.tr('默认颜色','Default color') : App.core.tr('颜色','Color')}<input type="color" id="fC" value="${f.color}"></label>
      ${f.type === 'cornersofa' ? `<label class="full">${App.core.tr('转角所在侧（未旋转时）','Return side at 0°')}
        <select id="fHandedness"><option value="left">${App.core.tr('左侧','Left')}</option>
          <option value="right" ${f.handedness === 'right' ? 'selected' : ''}>${App.core.tr('右侧','Right')}</option></select></label>` : ''}
      ${table && !model ? `<label>${App.core.tr('台面形状','Top shape')}<select id="fTopShape">
        <option value="">${App.core.tr('家具库默认','Library default')}</option>
        <option value="rect" ${f.topShape === 'rect' ? 'selected' : ''}>${App.core.tr('矩形','Rectangle')}</option>
        <option value="round" ${f.topShape === 'round' ? 'selected' : ''}>${App.core.tr('圆形','Round')}</option>
        <option value="oval" ${f.topShape === 'oval' ? 'selected' : ''}>${App.core.tr('椭圆','Oval')}</option></select></label>` : ''}
    </div>
    ${model ? openModelCredit(model) : ''}
    ${model && !mounted ? `<div class="furniture-model-status" data-furniture-model-status data-model-id="${App.core.esc(model.id)}" hidden>
      <span role="status" aria-atomic="true"></span>
      <button type="button" class="btn" data-retry-furniture-model hidden>${App.core.tr('重试加载','Retry')}</button>
    </div>` : ''}
    <div class="muted" style="margin-top:8px">${mounted?App.core.tr('顶面投影面积','Ceiling footprint'):App.core.tr('占地面积','Footprint')} ${App.geom.fmt(footprint/1e6)} m²${component
        ? App.core.tr(` · ${f.parts.length} 个部件`,` · ${f.parts.length} parts`) : ''}</div>
    ${App.interact.furnitureWarnings(f).map(message => `<p class="muted" role="status" style="margin:6px 0 0">${App.core.esc(message)}</p>`).join('')}
    ${App.furniturePlacementUI.placementControls(f)}
    <div class="actions">
      ${!mounted && model?.ceilingMount ? `<button class="btn primary" id="fCeilingMount">${App.core.tr('安装到顶面','Mount on ceiling')}</button>` : ''}
      <button class="btn" id="aRot">${App.core.tr('旋转 90°','Rotate 90°')}</button><button class="btn" id="aDup">${App.core.tr('复制','Duplicate')}</button>
      <button class="btn" id="aTop">${App.core.tr('置于顶层','Bring to front')}</button><button class="btn" id="aBot">${App.core.tr('置于底层','Send to back')}</button>
      <button class="btn danger" id="aDel">${App.core.tr('删除','Delete')}</button><button class="btn" id="back">${App.core.tr('← 返回','← Back')}</button>
    </div></section>
  ${App.appearanceUI?.furnitureSection(f) || ''}
  <section id="fPlacement"><h3>${model ? App.core.tr('正面示意','Front schematic') : App.core.tr('正面视图','Front view')}</h3>
    ${App.furnitureElevation.render(f)}
  </section>
  ${mountingPanel(f)}
  ${App.lampUI?.section(f) || ''}
  <section class="muted" style="font-size:12px">${App.core.tr('拖动移动；拖动上方圆点旋转；拖动右下角方块调整尺寸。开启「贴墙吸附」后靠近墙面会自动贴齐。', 'Drag to move; drag the top dot to rotate; drag the bottom-right square to resize. With "Wall snap" on, items snap flush to nearby walls.')}</section>`;
  }
  function bindFurnPanel(f){
    App.furniturePlacementUI?.bind(f);
    const mounted=App.ceilingFurniture.is(f);
    const upd=(fn,move=false)=>{
      const current=App.store.getF(f.id);
      if(!current)return;
      try{
        if(!mounted){App.store.mutate(()=>fn(current));return;}
        let next={...current,ceiling:{...current.ceiling}};
        fn(next);
        if(move){
          next=App.ceilingFurniture.placeEdited(next);
          if(!next)throw new Error(App.core.tr('顶装件需完整落在安装面内','The entire fixture must fit within the mounting surface'));
        }
        App.ceilingFurniture.update(next);
      }catch(error){App.core.toast(error.message);renderPanel();}
    };
    const num=(id,fn,move=false)=>{
      const input=App.core.$(id);
      if(!input||input.readOnly)return;
      input.onchange=()=>{
        if(!Number.isFinite(input.valueAsNumber) || (mounted&&!input.reportValidity())){renderPanel();return;}
        upd(g=>fn(g,input.valueAsNumber),move);
      };
    };
    App.core.$('#fName').onchange = e => {
      const name = e.target.value.trim();
      if (!name || name === f.name){ e.target.value = f.name; return; }
      upd(g => { g.name = name; g.nameCustomized = true; });
    };
    num('#fW',(g,v)=>g.w=mounted?v:Math.max(50,Math.round(v)));
    num('#fD',(g,v)=>g.d=mounted?v:Math.max(50,Math.round(v)));
    num('#fX',(g,v)=>{if(mounted)g.cx=v;else App.placement.move(g,v,g.cy);},true);
    num('#fY',(g,v)=>{if(mounted)g.cy=v;else App.placement.move(g,g.cx,v);},true);
    num('#fR',(g,v)=>{if(mounted)g.rot=App.geom.norm(v);else App.placement.rotate(g,App.geom.norm(v));});
    const mountZone=App.core.$('#fMountZone');
    if(mountZone)mountZone.onchange=()=>upd(g=>{if(mountZone.value)g.ceiling.zoneId=mountZone.value;else delete g.ceiling.zoneId;});
    num('#fModelBodyHeight',(g,v)=>g.bodyHeight=v);
    // 色温、亮度由 lamp-ui.js 的灯光面板负责（滑杆实时预览，松手写入）。
    App.lampUI?.bind(f,upd);
    for(const [id,key] of [['#fHang','hang'],['#fTilt','tilt']]){
      num(id,(g,v)=>g.ceiling[key]=v);
    }
    App.core.$('#fC').onchange = e => upd(g => g.color = e.target.value);
    if (App.core.$('#fHandedness')) App.core.$('#fHandedness').onchange = e => upd(g => { g.handedness = e.target.value; });
    if (App.core.$('#fTopShape')) App.core.$('#fTopShape').onchange = e => upd(g => {
      if (e.target.value) g.topShape = e.target.value;
      else delete g.topShape;
    });
    App.core.$('#aRot').onclick = () => App.interact.rotateSel(90);
    App.core.$('#aDup').onclick = App.interact.duplicateSel;
    App.core.$('#aDel').onclick = App.interact.deleteSel;
    const retry = App.core.$('[data-retry-furniture-model]');
    if (retry) retry.onclick = () => App.view3d?.retryFurnitureModel(f.modelId);
    updateFurnitureModelStatus();
    const install = App.core.$('#fCeilingMount');
    if (install) install.onclick = () => App.interact.mountCeilingModel(App.store.getF(f.id));
    App.core.$('#aTop').onclick = () => App.store.mutate(() => { const i = App.store.state.furniture.findIndex(g => g.id===f.id); App.store.state.furniture.push(...App.store.state.furniture.splice(i,1)); });
    App.core.$('#aBot').onclick = () => App.store.mutate(() => { const i = App.store.state.furniture.findIndex(g => g.id===f.id); App.store.state.furniture.unshift(...App.store.state.furniture.splice(i,1)); });
    App.core.$('#back').onclick = () => App.interact.select(null);
    App.appearanceUI?.bindFurniture(f);
  }

  const libraryToggle = App.core.$('#toggle3dLibrary');
  if (libraryToggle){
    libraryToggle.onclick = () => {
      const open = libraryToggle.getAttribute('aria-expanded') !== 'true';
      libraryToggle.setAttribute('aria-expanded', String(open));
      App.core.$('#lib').classList.toggle('show-in-3d', open);
    };
  }

  Object.assign(App.panel, {
    flooringEstimate, renderPanel, clearLayout, drawer, syncPaneBtns, closeDrawers, ceilingRoomSection, bindCeilingRoom,
    updateFurnitureModelStatus,
  });
})();
