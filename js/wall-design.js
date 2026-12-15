/* Model-backed door and window placement in the native Plan opening arrays. */
(() => {
  'use strict';
  const App = globalThis.App;
  const {tr,esc,$} = App.core;
  const uses = ['swing','double','sliding','rectangular'];
  const label = use => ({swing:tr('平开门','Swing doors'),double:tr('对开门','Double doors'),
    sliding:tr('推拉门','Sliding doors'),rectangular:tr('窗','Windows')})[use];
  const prefixFor = use => use === 'rectangular' ? 'win' : use === 'sliding' ? 'slide' : 'door';
  const fieldFor = {win:'wins',door:'doors',slide:'slides'};
  let wallPoint, preferredModel;

  function styles(){
    const library = App.openFurnitureModels;
    return (library?.category.groups || []).flatMap(group => group.items.flatMap(item => {
      const model = library.get(item[5].modelId);
      return model.opening ? [model] : [];
    }));
  }

  function opening(key){
    const parsed = /^(win|door|slide)(0|[1-9]\d*)$/.exec(key);
    if (!parsed) return null;
    const [,prefix,n] = parsed, index = Number(n), field = fieldFor[prefix];
    const source = App.store.PLAN[field][index];
    if (!source) return null;
    if (prefix === 'win'){
      const {sill,head} = App.windowHeight.values(index);
      return {key,prefix,field,index,indices:[index],rect:source,head,sill,use:'rectangular'};
    }
    if (prefix === 'slide'){
      return {key,prefix,field,index,indices:[index],rect:source.rect,head:App.plan.doorHead(source),sill:0,use:'sliding'};
    }
    const doors = App.store.DOORS;
    const {leaves,rect} = App.plan.groupSwingDoors(doors).find(group => group.leaves.includes(source));
    const indices = leaves.map(leaf => doors.indexOf(leaf)).sort((a,b)=>a-b);
    return {key:'door'+indices[0],prefix,field,index:indices[0],indices,rect,head:App.plan.doorHead(source),sill:0,
      use:leaves.length === 2 ? 'double' : 'swing'};
  }

  const axis = rect => rect[2]-rect[0] >= rect[3]-rect[1] ? 0 : 1;
  const widthOf = rect => rect[axis(rect)+2]-rect[axis(rect)];
  const fits = (outer,inner) => [0,1].every(k => inner[k] >= outer[k]-.01 && inner[k+2] <= outer[k+2]+.01);
  const overlaps = (a,b) => [0,1].every(k => Math.min(a[k+2],b[k+2])-Math.max(a[k],b[k]) > .01);
  const editableWall = (wall,id) => wall && !wall[6] && wall[4] === 'n' && !App.store.state.demolished.includes(id);
  const hostOf = rect => App.store.WALLS.findIndex((wall,i) => editableWall(wall,'w'+i) &&
    App.plan.wallOpeningSpans(wall,[rect]).length);
  const isActive = () => App.store.ui.tool === 'wall';

  function pick(target, point){
    const old = target.closest('[data-window-id],[data-opening-id]');
    const windowId = old?.dataset.windowId;
    const item = opening(windowId || old?.dataset.openingId || '');
    const wall = target.closest('[data-wall]')?.dataset.wall;
    if (!item && !wall) return false;
    wallPoint = wall ? {id:wall,coords:[point.x,point.y]} : null;
    App.assistant.chatPane?.('props');
    App.panel.drawer('panel',true);
    App.interact.select(item ? {kind:windowId?'window':'opening',id:item.key} : {kind:'wall',id:wall});
    return true;
  }

  async function activate(modelId){
    if (App.io.is3D()) await App.io.setView('2d');
    if (App.io.is3D()) return;
    preferredModel = typeof modelId === 'string' ? modelId : null;
    App.interact.setTool('wall');
  }

  function toolChanged(active){
    wallPoint = null;
    if (active){
      if (App.ceilingEditor?.active()) App.ceilingEditor.close();
      App.assistant.chatPane?.('props');
      if (!App.core.narrow()) App.panel.drawer('panel',true);
    } else preferredModel = null;
  }

  // updateState：与换方案同一步改写状态（例如删洞后窗帘的洞口编号），随方案一起进入撤销。
  function installPlan(draft, selection, updateState){
    const result = App.plan.sanitizePlan(draft);
    if (!result.ok) throw new Error(result.errors.join(' · '));
    App.windowHeight.validateScene(result.plan,App.store.state.ceiling,App.store.state.demolished);
    if (JSON.stringify(result.plan) === JSON.stringify(App.store.PLAN)) return;
    const before = App.store.snap();
    App.store.installPlan(result.plan);
    updateState?.(App.store.state);
    App.store.ui.sel = selection;
    App.store.commit(before);
    App.geom.buildDefs();
    App.draw2d.renderOpenings();
    App.draw2d.renderAll();
  }

  function wallRect(wall,width,offset){
    const a = axis(wall), rect = wall.slice(0,4);
    rect[a] = wall[a]+offset;
    rect[a+2] = rect[a]+width;
    if (!fits(wall,rect) || offset < 0 || rect[a+2] > wall[a+2]+.01) throw new Error(tr('门窗洞口须完整落在墙段内。','The opening must fit completely within the wall.'));
    return rect;
  }

  function swingLeaves(rect,head,name,double,prior){
    const a = axis(rect), b = 1-a, jamb = (rect[b]+rect[b+2])/2;
    const total = widthOf(rect);
    return (double?[1,-1]:[Math.sign(prior?.c[a]) || 1]).map(close => {
      const h = [], c = [0,0], o = [0,0];
      h[a] = rect[a+(close<0?2:0)]; h[b] = jamb;
      c[a] = close;
      o[b] = Math.sign(prior?.o[b]) || (a===0?-1:1);
      return {name,rect,h,c,o,len:total/(double?2:1),head};
    });
  }

  function author(wallId, model, dims, current){
    const wall = App.plan.wallOf(wallId), n = Number(wallId.slice(1));
    if (!editableWall(wall,wallId)) throw new Error(tr('请选未标拆的直线非承重墙。','Choose a straight partition that is not marked for removal.'));
    const {width,height,offset} = dims;
    const sill = model.opening.use === 'rectangular' ? dims.sill : 0;
    const head = sill+height;
    if (![width,height,sill,offset].every(Number.isInteger) || width <= 0 || height <= 0 || sill < 0 || head > App.plan.wallHeight(wall))
      throw new Error(tr('请核对整数尺寸，洞口顶不得高于墙顶。','Check the dimensions. The opening head must be within the wall height.'));
    const cross = 1-axis(wall);
    if (width <= wall[cross+2]-wall[cross]) throw new Error(tr('洞口宽度须大于墙体厚度。','The opening must be wider than the wall thickness.'));
    const rect = wallRect(wall,width,offset);
    if (App.store.WALLS.some((other,i)=>i!==n && !App.store.state.demolished.includes('w'+i) && overlaps(other,rect)))
      throw new Error(tr('洞口与另一段墙交叠，请移开。','Move the opening away from the intersecting wall.'));
    for (const [prefix,rows] of Object.entries({win:App.store.WINS,door:App.store.DOORS,slide:App.store.SLIDES})){
      if (rows.some((row,i)=>!(current?.prefix===prefix && current.indices.includes(i)) && overlaps(row.rect || row,rect)))
        throw new Error(tr('此处已有门窗，请调整位置或宽度。','An opening already occupies this position. Change the offset or width.'));
    }
    const draft = App.core.deepCopy(App.store.PLAN);
    const use = model.opening.use, prefix = prefixFor(use), field = fieldFor[prefix];
    const index = current?.index ?? draft[field].length, key = prefix+index;
    const values = use === 'rectangular' ? [rect] : use === 'sliding' ? [{rect,v:axis(wall)===1,head}]
      : swingLeaves(rect,head,model.name,use==='double',current && draft.doors[index]);
    const indices = current?.indices || [];
    if (indices.length) indices.forEach((id,i) => {draft[field][id]=values[i];});
    else draft[field].push(...values);
    if (prefix === 'win'){
      const windowHeights = draft.windowHeights ??= {};
      const kept = windowHeights[key];
      windowHeights[key] = {sill,head,sillSource:'user',headSource:'user',...(kept?.origin ? {origin:kept.origin} : {})};
    }
    (draft.openingModels ??= {})[key]={modelId:model.id,cut:true};
    installPlan(draft,{kind:prefix==='win'?'window':'opening',id:key});
  }

  function finishChange(fn){
    try { fn(); } catch (error) { App.core.toast(error.message); }
  }

  function setStyle(current,model){
    const draft = App.core.deepCopy(App.store.PLAN);
    if (model) (draft.openingModels ??= {})[current.key] = {modelId:model.id,...(draft.openingModels?.[current.key]?.cut ? {cut:true} : {})};
    else delete draft.openingModels?.[current.key];
    installPlan(draft,App.store.ui.sel);
  }

  function removeOpening(current,wallId){
    const draft = App.core.deepCopy(App.store.PLAN);
    const seen = new Set(current.indices);
    draft[current.field] = draft[current.field].filter((_,i)=>!seen.has(i));
    const shift = id => {
      if (!id.startsWith(current.prefix)) return id;
      const n = +id.slice(current.prefix.length);
      return seen.has(n) ? null : current.prefix+(n-current.indices.filter(i=>i<n).length);
    };
    for (const key of ['openingModels',...(current.prefix==='win'?['windowHeights']:[])]){
      draft[key] = Object.fromEntries(Object.entries(draft[key] || {}).flatMap(([id,value])=>{
        const next = shift(id);
        return next ? [[next,value]] : [];
      }));
    }
    // 窗帘按洞口编号绑定：后面的洞口前移，挂在被删洞口上的窗帘解除绑定并提示重新绑定。
    const drapes = App.placement.openingShift(current.prefix,current.indices);
    installPlan(draft,wallId ? {kind:'wall',id:wallId} : null,state => App.placement.remapWindowMounts(state.furniture,drapes));
  }

  function menu(options,selected){
    return `<select id="wallOpeningModel">${uses.map(use=>{
      const group = options.filter(model=>model.opening.use===use);
      return group.length ? `<optgroup label="${esc(label(use))}">${group.map(model=>
        `<option value="${esc(model.id)}"${model.id===selected?' selected':''}>${esc(tr(model.name,model.en))}</option>`).join('')}</optgroup>` : '';
    }).join('')}</select>`;
  }

  function panel(content,sel){
    if (!isActive()) return false;
    const current = sel?.kind === 'window' || sel?.kind === 'opening' ? opening(sel.id) : null;
    const wallId = sel?.kind === 'wall' ? sel.id : current && App.store.PLAN.openingModels?.[current.key]?.cut && (()=>{
      const index = hostOf(current.rect);
      return index < 0 ? null : 'w'+index;
    })();
    const wall = wallId && App.plan.wallOf(wallId);
    const canAuthor = editableWall(wall,wallId);
    let options = styles();
    if (current) options = options.filter(model=>model.opening.use===current.use);
    const existing = current && App.store.PLAN.openingModels?.[current.key];
    const initial = options.find(model=>model.id===(existing?.modelId || preferredModel)) || options[0];
    const start = `<section><h3>${tr('墙面设计','Wall design')}</h3>`;
    if (current && !Array.isArray(current.rect)){
      content.innerHTML = start+`<p>${tr('当前为弧形洞口，保留现有窗体。','This curved opening keeps its existing window.')}</p></section>`;
      return true;
    }
    if ((!current && !canAuthor) || !initial){
      const message = wall ? tr('新增开洞请选未标拆的直线非承重墙。现有门窗可以换款。','Choose an intact straight partition for new openings. Existing doors and windows can be restyled.')
        : tr('点击墙体新增门窗，或点击现有门窗换款。','Click a wall to add an opening, or select an existing door or window to change its style.');
      content.innerHTML = start+`<p>${message}</p></section>`;
      return true;
    }
    const input = (id,title) => `<label>${title} (mm)<input id="${id}" type="number" step="1" min="0" required></label>`;
    content.innerHTML = start+`<form id="wallOpeningForm"><div class="form"><label class="full">${tr('门窗款式','Style')}${menu(options,initial.id)}</label>
      ${canAuthor ? input('openingWidth',tr('洞口宽','Opening width'))+input('openingHeight',tr('洞口高','Opening height'))+
        input('openingOffset',tr('距墙段起点','Offset from wall start'))+`<div id="openingSillField">${input('openingSill',tr('窗台离地','Sill height'))}</div>` : ''}</div>
      <div id="wallModelPreview" class="wall-model-choice"><img alt="" width="70" height="70"><div class="muted"></div></div>
      <div class="actions"><button class="btn primary" type="submit">${current ? canAuthor ? tr('应用修改','Apply changes') : tr('应用款式','Apply style') : tr('添加门窗','Add opening')}</button>
      ${existing?.cut ? `<button class="btn danger" type="button" id="removeWallOpening">${tr('移除新洞口','Remove added opening')}</button>` : existing ? `<button class="btn" type="button" id="restoreWallOpening">${tr('恢复默认外观','Restore default style')}</button>` : ''}</div></form></section>`;
    const select = $('#wallOpeningModel'), form = $('#wallOpeningForm');
    const selected = () => App.openFurnitureModels.get(select.value);
    const assign = (id,value) => { $(id).value = value; };
    function update(reset){
      const model = selected(), preset = model.opening, preview = $('#wallModelPreview');
      const image = preview.querySelector('img');
      if (model.previewUrl) image.src = model.previewUrl;
      image.hidden = !model.previewUrl;
      preview.querySelector('div').textContent = `${model.source} · ${tr('模型参考尺寸','Model reference size')} ${preset.width} × ${preset.height} mm`;
      if (!canAuthor) return;
      $('#openingSillField').hidden = preset.use!=='rectangular';
      if (!reset) return;
      const a = axis(wall), length = wall[a+2]-wall[a], width = current ? widthOf(current.rect) : preset.width;
      const point = wallPoint?.id===wallId ? wallPoint.coords[a]-wall[a] : length/2;
      assign('#openingWidth',width);
      assign('#openingHeight',current ? current.head-current.sill : preset.height);
      assign('#openingSill',current?.sill ?? preset.sill);
      assign('#openingOffset',Math.round(current ? current.rect[a]-wall[a] : Math.max(0,Math.min(length-width,point-width/2))));
    }
    update(true);
    select.onchange = () => update(!current);
    form.onsubmit = event => {
      event.preventDefault();
      finishChange(()=>canAuthor ? author(wallId,selected(),{width:$('#openingWidth').valueAsNumber,height:$('#openingHeight').valueAsNumber,
        offset:$('#openingOffset').valueAsNumber,sill:$('#openingSill').valueAsNumber},current) : setStyle(current,selected()));
    };
    const remove = $('#removeWallOpening'), restore = $('#restoreWallOpening');
    if (remove) remove.onclick = () => finishChange(()=>removeOpening(current,wallId));
    if (restore) restore.onclick = () => finishChange(()=>setStyle(current,null));
    return true;
  }

  App.wallDesign = {activate,isActive,panel,pick,toolChanged,opening};
})();
