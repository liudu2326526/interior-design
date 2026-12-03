/* Height controls and guided selection of supporting surfaces. */
(() => {
  'use strict';
  const App = globalThis.App;
  const {tr, esc} = App.core;
  let picking = null;
  let overlaps = [];

  const styles = document.createElement('style');
  styles.textContent = `
    #plan.tool-select [data-window-id], #plan[data-placement-pick=surface] [data-support-surface]{cursor:pointer}
    #plan[data-placement-pick=surface] [data-support-surface]{filter:drop-shadow(0 0 4px var(--teal))}
    #plan[data-placement-pick=wall] .wall:hover{fill:var(--teal)}
    #plan[data-placement-pick="wall"] .wall{pointer-events:all;cursor:crosshair}
    #plan[data-placement-pick] #gSel,#plan[data-placement-pick] #gDims *,#plan[data-placement-pick="wall"] #gOpen{pointer-events:none}
    #panel .placement-picker{margin-top:8px}
    #panel .restore-elevation{display:inline-block;border:0;padding:4px 0;background:none;color:var(--teal);font:inherit;font-size:12px;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
    #panel .placement-picker select{width:100%}`;
  document.head.append(styles);

  function cancelPick(){
    picking = null;
    delete App.core.svg.dataset.placementPick;
    App.interact.syncModeHint?.();
  }
  function activePick(){
    if (picking && (App.store.getF(picking.f.id) !== picking.f || App.store.ui.sel?.id !== picking.f.id || App.store.ui.tool !== 'select')) cancelPick();
    return picking;
  }
  function startPick(f, kind){
    if (kind==='surface' && !surfaceHosts(f).length){
      App.core.toast(tr('当前方案没有可用台面。可先添加电视柜或桌子。','Add a console or table to provide a support surface.'));
      return;
    }
    if (kind==='wall' && App.store.WALLS.every((w,i)=>App.store.state.demolished.includes('w'+i))){
      App.core.toast(tr('当前方案没有可用墙面','There are no available walls in this design'));
      return;
    }
    if (App.store.ui.tool !== 'select') App.interact.setTool('select');
    picking = {f, kind};
    App.core.svg.dataset.placementPick = kind;
    const hint = hintText(kind);
    const el = App.core.$('#modehint');
    el.textContent = hint; el.classList.add('show');
    App.panel.renderPanel();
    App.panel.closeDrawers();
    if (App.io.is3D()) App.core.toast(hint);
  }
  function hintText(kind){
    return kind === 'surface' ? tr('点选要放置的柜面、桌面或飘窗台', 'Pick the console, table or bay sill to use') : tr('点选要安装的墙面', 'Pick the wall to mount on');
  }
  function findHost(key){
    const bay = key.startsWith('bay:');
    return bay ? App.plan.roomDef(key.slice(4)) : App.store.getF(key.slice(5));
  }
  function surfaceHosts(f){
    const role = App.surfaceRules.classify(f);
    if (!role.canRest) return [];
    const candidates = role.mode === 'bay' ? App.store.ROOMS : [...App.store.state.furniture, ...App.store.ROOMS];
    return candidates.filter(item => item !== f && App.placement.isSurface(item));
  }
  function surfaceOptions(f){
    return surfaceHosts(f).map(host => {
      const bay = Array.isArray(host.poly);
      const name = bay ? App.core.roomName(host.id) : App.core.furnitureName(host);
      const height = bay ? App.windowHeight.bayValues(host).sillHeight : App.placement.elevation(host).top;
      return `<option value="${esc((bay ? 'bay:' : 'item:') + host.id)}">${esc(name)} · ${Math.round(height)} mm</option>`;
    }).join('');
  }
  function wallOptions(){
    return App.store.WALLS.map((w,i) => App.store.state.demolished.includes('w'+i) ? '' :
      `<option value="w${i}">${tr('墙','Wall')} ${i+1} · ${Math.round(App.geom.wallLength(w))} mm</option>`).join('');
  }
  function picker(f){
    if (!activePick()) return '';
    const kind = picking.kind;
    const options = kind === 'surface' ? surfaceOptions(f) : wallOptions();
    return `<div class="placement-picker form"><label class="full">${hintText(kind)}<select id="placementHost"><option value="">${tr('或从列表中选择','Or choose from the list')}</option>${options}</select></label></div><div class="actions"><button id="placeCancel" class="btn">${tr('取消选取','Cancel selection')}</button></div>`;
  }
  function change(fn){
    try {
      const before = App.store.snap();
      fn();
      App.placement.resolveAll();
      if (App.store.snap() !== before) App.store.commit(before);
      App.draw2d.renderAll();
      return true;
    } catch (error){ App.core.toast(error.message); App.panel.renderPanel(); return false; }
  }
  function place(target,wallSide,point){
    if (!activePick() || !target) return;
    const {f,kind} = picking;
    change(() => {
      if (kind === 'surface') App.placement.onSurface(f, target, point && [point.x,point.y]);
      else App.placement.onWall(f, target, f.placement?.centerHeight ?? Number(App.core.$('#screenCentre')?.value || 1200), wallSide);
      cancelPick();
    });
  }
  function pickTarget({furnId,roomId,wallId,wallSide,point} = {}){
    if (!activePick()) return false;
    const host = [App.store.getF(furnId), roomId && App.plan.roomDef(roomId)].find(item => item && item !== picking.f && App.placement.isSurface(item));
    const target = picking.kind === 'surface' ? host : wallId;
    if (target) place(target,wallSide,point);
    else App.core.toast(hintText(picking.kind));
    return true;
  }
  function setHits(ids){
    overlaps = [...new Set(ids)].filter(id => App.store.getF(id));
    return overlaps;
  }
  function rememberHits(x,y){
    return setHits(document.elementsFromPoint(x,y).map(el => el.closest('#plan [data-fid]')?.dataset.fid));
  }
  function overlapSelector(f){
    if (overlaps.length < 2 || !overlaps.includes(f.id)) return '';
    const items = overlaps.map(id => App.store.getF(id)).filter(Boolean);
    if (items.length < 2) return '';
    return `<label class="full">${tr('选取重叠家具','Select overlapping item')}<select id="fOverlap">${items.map(item => `<option value="${esc(item.id)}" ${item.id===f.id?'selected':''}>${esc(App.core.furnitureName(item))}</option>`).join('')}</select></label>`;
  }
  const integer = value => Number.isFinite(value) ? Math.round(value) : '—';
  function sourceLabel(key, hasValue){
    return {drawing:tr('图纸标注','Drawing'),user:tr('手工设定','User'),ai:tr('估算','Estimated'),spec:tr('家具规格','Specification')}[key] ||
      (hasValue ? tr('来源待确认','Source unconfirmed') : tr('模型默认','Model default'));
  }
  function surfaceHost(mount){
    if (mount?.kind !== 'surface') return null;
    return mount.surface === 'bay' ? App.plan.roomDef(mount.hostId) : App.store.getF(mount.hostId);
  }
  function mountName(mount){
    const host = surfaceHost(mount);
    if (host) return mount.surface === 'bay' ? App.core.roomName(host.id) : App.core.furnitureName(host);
    const wall = Object.entries(App.store.PLAN.wallMountIds || {}).find(([,id]) => id === mount.hostId)?.[0];
    return wall ? tr('墙','Wall ') + (Number(wall.slice(1))+1) : tr('安装面','Mount');
  }
  function heightFields(f){
    if (App.ceilingFurniture.is(f)) return '';
    const {base,top,height} = App.placement.elevation(f);
    const mount = f.placement, isTV = f.type === 'tv';
    const center = mount?.centerHeight ?? top-height/2;
    return `<div><label>${tr('底部离地','Bottom above floor')} (mm)<input id="fBaseElevation" type="number" min="0" max="30000" step="any" value="${integer(base)}" ${mount?'readonly':''}><small>${mount ? esc(tr('随','Follows ') + mountName(mount)) : sourceLabel(f.baseSource,f.baseElevation !== undefined)}</small></label>
      ${!mount && f.elevationOrigin?.base != null ? `<button type="button" class="restore-elevation" id="restoreFBase">${tr('恢复原离地','Restore original base')}</button>` : ''}</div>
      <div><label>${isTV ? tr('屏幕高度','Screen height') : App.geom.tableTopType(f.type) ? tr('台面离底','Tabletop above base') : tr('自身高度','Body height')} (mm)<input id="fBodyHeight" type="number" min="1" max="30000" step="any" value="${integer(height)}"><small>${sourceLabel(f.heightSource,f.bodyHeight !== undefined || f.height !== undefined)} · ${tr('顶部标高','Top elevation')} ${integer(top)} mm</small></label>
      ${f.elevationOrigin?.height != null ? `<button type="button" class="restore-elevation" id="restoreFHeight">${tr('恢复原高度','Restore original height')}</button>` : ''}</div>
      ${isTV ? `<label class="full">${tr('屏幕中心离地','Screen centre above floor')} (mm)<input id="screenCentre" type="number" min="0" step="any" value="${integer(center)}" ${mount?.kind==='surface'?'readonly':''}></label>` : ''}`;
  }
  function placementControls(f){
    if (App.ceilingFurniture.is(f)) return '';
    const mount = f.placement, isTV = f.type === 'tv';
    const {mode,canRest} = App.surfaceRules.classify(f);
    return `<div id="fPlacementControls"><p class="muted" id="fPlacementMode" style="margin:8px 0 0">${tr('摆放方式','Placement')} · ${App.surfaceRules.label(mode)}</p>
      <div class="actions">${canRest ? `<button class="btn" id="placeSurface">${tr('放在台面','Place on surface')}</button>` : ''}
        ${isTV || mount?.kind==='wall' ? `<button class="btn" id="placeWall">${tr('挂到墙上','Mount on wall')}</button>` : ''}
        ${isTV && mount?.kind==='wall' ? `<button class="btn" id="flipWallSide">${tr('翻到墙另一侧','Move to opposite wall face')}</button>` : ''}
        ${mount ? `<button class="btn" id="placeDetach">${tr('解除关联','Detach')}</button>` : ''}</div>
      ${picker(f)}</div>`;
  }
  function bind(f){
    const $ = App.core.$;
    const choose = $('#fOverlap');
    if (choose) choose.onchange = () => App.interact.select({kind:'furn',id:choose.value});
    if (App.ceilingFurniture.is(f)) return;
    const handler = (selector, fn) => { const node = $(selector); if (node) node.onclick = fn; };
    const numberChange = (selector, fn) => {
      const node = $(selector);
      if (node && !node.readOnly) node.onchange = () => {
        if (node.reportValidity() && Number.isFinite(node.valueAsNumber)) change(() => fn(node.valueAsNumber));
        else App.panel.renderPanel();
      };
    };
    numberChange('#fBaseElevation', n => App.placement.setBase(f,n));
    numberChange('#fBodyHeight', n => App.placement.setHeight(f,n));
    handler('#restoreFBase', () => change(() => App.placement.restoreElevation(f,'base')));
    handler('#restoreFHeight', () => change(() => App.placement.restoreElevation(f,'height')));
    numberChange('#screenCentre', n => {
      if (f.placement?.kind === 'wall') App.placement.onWall(f, f.placement.hostId, n);
      else App.placement.setBase(f, n - App.placement.elevation(f).height/2);
    });
    handler('#placeSurface', () => startPick(f,'surface'));
    handler('#placeWall', () => startPick(f,'wall'));
    handler('#flipWallSide', () => change(() => {
      const mount = f.placement;
      App.placement.onWall(f,mount.hostId,mount.centerHeight,-mount.side);
    }));
    handler('#placeCancel', () => { cancelPick(); App.panel.renderPanel(); });
    handler('#placeDetach', () => change(() => App.placement.detach(f)));
    const list = $('#placementHost');
    if (list) list.onchange = () => { if (list.value && activePick()) place(picking.kind === 'surface' ? findHost(list.value) : list.value); };
  }
  App.furniturePlacementUI = {placementControls,heightFields,overlapSelector,bind,activePick,cancelPick,pickTarget,rememberHits,setHits};
})();
