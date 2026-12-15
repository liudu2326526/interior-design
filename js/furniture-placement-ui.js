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
    const {sel,tool} = App.store.ui;
    if (picking && (!App.store.getF(picking.id) || sel?.kind !== 'furn' || sel.id !== picking.id ||
        tool !== 'select' || picking.sceneKey !== App.projects?.activeSceneKey)) cancelPick();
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
    picking = {id:f.id, kind, sceneKey:App.projects?.activeSceneKey};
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
  function change(id,fn){
    const furniture = App.store.getF(id);
    if (!furniture) return false;
    try {
      const before = App.store.snap();
      fn(furniture);
      App.placement.resolveAll();
      if (App.store.snap() !== before) App.store.commit(before);
      App.draw2d.renderAll();
      return true;
    } catch (error){
      App.core.toast(error.message);
      App.panel.renderPanel();
      return false;
    }
  }
  function place(target,wallSide,point){
    if (!activePick() || !target) return;
    const {id,kind} = picking;
    const changed = change(id,f => {
      if (kind === 'surface'){
        const host = Array.isArray(target.poly) ? App.plan.roomDef(target.id) : App.store.getF(target.id);
        App.placement.onSurface(f, host, point && [point.x,point.y]);
      } else App.placement.onWall(f, target, f.placement?.centerHeight ?? Number(App.core.$('#screenCentre')?.value || 1200), wallSide);
    });
    if (changed){
      cancelPick();
      App.panel.renderPanel();
    }
  }
  function pickTarget({furnId,roomId,wallId,wallSide,point} = {}){
    if (!activePick()) return false;
    const hosts = [furnId !== picking.id && App.store.getF(furnId), roomId && App.plan.roomDef(roomId)];
    const host = hosts.find(item => item && App.placement.isSurface(item));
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
  // 所挂洞口名称：窗 N 或推拉门 N。
  const openingName = id => App.placement.openingName?.(id) ?? tr('窗 ','Window ') + (Number(String(id).slice(3)) + 1);
  const isSlide = mount => String(mount?.windowId || '').startsWith('slide');
  // 挂墙中心离地的来源：手工设定、图纸或 AI 给定（估算）；未给时取类型默认值，标「默认 · 待确认」。
  function centreSource(f){
    if (f.placement?.kind !== 'wall') return '';
    const key = ['user','drawing','ai'].includes(f.baseSource) ? f.baseSource : 'default';
    const text = key === 'default' ? tr('默认 · 待确认','Default · to confirm') : key === 'ai' ? tr('估算 · 待确认','Estimated · to confirm') : sourceLabel(key);
    return `<small data-centre-source="${key}">${esc(text)}</small>`;
  }
  function heightFields(f){
    if (App.ceilingFurniture.is(f)) return '';
    const {base,top,height} = App.placement.elevation(f);
    const mount = f.placement, isTV = f.type === 'tv', wallType = App.placement.wallMountable(f);
    const center = mount?.centerHeight ?? top-height/2;
    if (mount?.kind === 'window'){
      // 窗帘的上下沿由窗洞、窗帘盒和落地方式计算，窗高未经图纸或手工确认时标「估算」。
      const note = f.heightSource === 'ai' ? (isSlide(mount) ? tr('估算 · 门高待确认','Estimated · door height unconfirmed') : tr('估算 · 窗高待确认','Estimated · window height unconfirmed')) :
        isSlide(mount) ? tr('按推拉门洞计算','From the sliding door opening') : tr('按窗洞计算','From the window opening');
      return `<div><label>${tr('底部离地','Bottom above floor')} (mm)<input id="fBaseElevation" type="number" value="${integer(base)}" readonly><small>${esc(tr('随','Follows ') + openingName(mount.windowId))}</small></label></div>
      <div><label>${tr('帘高','Curtain height')} (mm)<input id="fBodyHeight" type="number" value="${integer(height)}" readonly><small data-drape-height-source="${f.heightSource === 'ai' ? 'estimated' : 'computed'}">${note} · ${tr('顶部标高','Top elevation')} ${integer(top)} mm</small></label></div>`;
    }
    return `<div><label>${tr('底部离地','Bottom above floor')} (mm)<input id="fBaseElevation" type="number" min="0" max="30000" step="any" value="${integer(base)}" ${mount?'readonly':''}><small>${mount ? esc(tr('随','Follows ') + mountName(mount)) : sourceLabel(f.baseSource,f.baseElevation !== undefined)}</small></label>
      ${!mount && f.elevationOrigin?.base != null ? `<button type="button" class="restore-elevation" id="restoreFBase">${tr('恢复原离地','Restore original base')}</button>` : ''}</div>
      <div><label>${isTV ? tr('屏幕高度','Screen height') : App.geom.tableTopType(f.type) ? tr('台面离底','Tabletop above base') : tr('自身高度','Body height')} (mm)<input id="fBodyHeight" type="number" min="1" max="30000" step="any" value="${integer(height)}"><small>${sourceLabel(f.heightSource,f.bodyHeight !== undefined || f.height !== undefined)} · ${tr('顶部标高','Top elevation')} ${integer(top)} mm</small></label>
      ${f.elevationOrigin?.height != null ? `<button type="button" class="restore-elevation" id="restoreFHeight">${tr('恢复原高度','Restore original height')}</button>` : ''}</div>
      ${wallType ? `<label class="full">${isTV ? tr('屏幕中心离地','Screen centre above floor') : tr('中心离地','Centre above floor')} (mm)<input id="screenCentre" type="number" min="0" step="any" value="${integer(center)}" ${mount?.kind==='surface'?'readonly':''}>${centreSource(f)}</label>` : ''}`;
  }
  // 窗帘：开合度、两侧外延、落地或到窗台、层次，以及重新绑定窗。
  function drapeControls(f){
    const mount = f.placement?.kind === 'window' ? f.placement : null;
    const defaults = App.furnitureHeight.drapeDefaults;
    const value = key => mount?.[key] ?? defaults[key];
    const layer = f.layer || defaults.layer;
    const ids = App.placement.openingIds?.() ?? App.store.WINS.map((_,i) => 'win'+i);
    const windows = ids.map(id => `<option value="${id}" ${mount?.windowId===id?'selected':''}>${esc(openingName(id))}</option>`).join('');
    const status = mount ? tr('挂在','Hung at ') + openingName(mount.windowId) :
      f.placementLost ? tr('原窗户已移除','The window was removed') : tr('未绑定窗户','Not bound to a window');
    return `<div id="fDrapeControls" class="form" data-drape-window="${mount ? esc(mount.windowId) : ''}">
      <p class="muted full" style="margin:8px 0 0">${tr('窗帘','Curtain')} · ${esc(status)}</p>
      <label class="full">${tr('开合度','Opening')} <output id="fDrapeOpenValue">${Math.round(value('open')*100)}%</output>
        <input id="fDrapeOpen" type="range" min="0" max="100" step="5" value="${Math.round(value('open')*100)}" ${mount?'':'disabled'}></label>
      <label>${tr('两侧外延','Overhang each side')} (mm)<input id="fDrapeOverhang" type="number" min="0" max="600" step="10" value="${integer(value('overhang'))}" ${mount?'':'disabled'}></label>
      <label>${tr('下沿','Hem')}<select id="fDrapeDrop" ${mount?'':'disabled'}><option value="floor">${tr('落地','To the floor')}</option>
        <option value="sill" ${value('drop')==='sill' && !isSlide(mount)?'selected':''} ${isSlide(mount)?'disabled':''}>${tr('到窗台','To the sill')}</option></select></label>
      <label>${tr('层','Layers')}<select id="fDrapeLayer"><option value="double">${tr('双层（布帘＋纱帘）','Double (drape and sheer)')}</option>
        <option value="blackout" ${layer==='blackout'?'selected':''}>${tr('布帘','Drape')}</option>
        <option value="sheer" ${layer==='sheer'?'selected':''}>${tr('纱帘','Sheer')}</option></select></label>
      <label>${tr('所挂窗或推拉门','Window or sliding door')}<select id="fDrapeWindow"><option value="">${tr('重新绑定窗或推拉门…','Bind to a window or sliding door…')}</option>${windows}</select></label>
    </div>`;
  }
  function placementControls(f){
    if (App.ceilingFurniture.is(f)) return '';
    if (f.type === 'drape') return drapeControls(f);
    const mount = f.placement, isTV = f.type === 'tv', wallType = App.placement.wallMountable(f);
    const {mode,canRest} = App.surfaceRules.classify(f);
    return `<div id="fPlacementControls"><p class="muted" id="fPlacementMode" style="margin:8px 0 0">${tr('摆放方式','Placement')} · ${App.surfaceRules.label(mode)}</p>
      <div class="actions">${canRest ? `<button class="btn" id="placeSurface">${tr('放在台面','Place on surface')}</button>` : ''}
        ${wallType || mount?.kind==='wall' ? `<button class="btn" id="placeWall">${tr('挂到墙上','Mount on wall')}</button>` : ''}
        ${wallType && mount?.kind==='wall' ? `<button class="btn" id="flipWallSide">${tr('翻到墙另一侧','Move to opposite wall face')}</button>` : ''}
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
        if (node.reportValidity() && Number.isFinite(node.valueAsNumber)) change(f.id,item => fn(item,node.valueAsNumber));
        else App.panel.renderPanel();
      };
    };
    numberChange('#fBaseElevation', App.placement.setBase);
    numberChange('#fBodyHeight', App.placement.setHeight);
    handler('#restoreFBase', () => change(f.id,item => App.placement.restoreElevation(item,'base')));
    handler('#restoreFHeight', () => change(f.id,item => App.placement.restoreElevation(item,'height')));
    numberChange('#screenCentre', (item,n) => {
      if (item.placement?.kind === 'wall') App.placement.onWall(item, item.placement.hostId, n);
      else App.placement.setBase(item, n - App.placement.elevation(item).height/2);
    });
    handler('#placeSurface', () => startPick(f,'surface'));
    handler('#placeWall', () => startPick(f,'wall'));
    handler('#flipWallSide', () => change(f.id,item => {
      const mount = item.placement;
      App.placement.onWall(item,mount.hostId,mount.centerHeight,-mount.side);
    }));
    handler('#placeCancel', () => { cancelPick(); App.panel.renderPanel(); });
    bindDrape(f);
    handler('#placeDetach', () => change(f.id,App.placement.detach));
    const list = $('#placementHost');
    if (list) list.onchange = () => { if (list.value && activePick()) place(picking.kind === 'surface' ? findHost(list.value) : list.value); };
  }
  function bindDrape(f){
    const $ = App.core.$;
    const rebind = settings => change(f.id,item => App.placement.onWindow(item,item.placement?.windowId,settings));
    const open = $('#fDrapeOpen'), output = $('#fDrapeOpenValue');
    if (open){
      open.oninput = () => { if (output) output.textContent = open.value + '%'; };
      open.onchange = () => rebind({open:open.valueAsNumber/100});
    }
    const overhang = $('#fDrapeOverhang');
    if (overhang) overhang.onchange = () => {
      if (overhang.reportValidity() && Number.isFinite(overhang.valueAsNumber)) rebind({overhang:overhang.valueAsNumber});
      else App.panel.renderPanel();
    };
    const drop = $('#fDrapeDrop');
    if (drop) drop.onchange = () => rebind({drop:drop.value});
    const layer = $('#fDrapeLayer');
    if (layer) layer.onchange = () => change(f.id,item => { item.layer = layer.value; });
    const target = $('#fDrapeWindow');
    if (target) target.onchange = () => { if (target.value) change(f.id,item => App.placement.onWindow(item,target.value)); };
  }
  App.furniturePlacementUI = {placementControls,heightFields,overlapSelector,bind,activePick,cancelPick,pickTarget,rememberHits,setHits};
})();
