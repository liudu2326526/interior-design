// 软装验收（设计文档 §1.1、§3「窗帘对采光」）：在 125-C 上把窗帘挂到窗、随窗洞编辑变化、
// 窗被删除时标记失效；挂画挂墙并通过墙面检查；改动可撤销；3D 中能看到窗帘、纱帘层、挂画和灯具。
async function checkDecorBrowser({w, studio, check, assert, waitFor}){
  const doc = w.document;
  const $ = selector => doc.querySelector(selector);
  const {projects, store, io} = w.App;
  const json = value => JSON.stringify(value);
  const ids = {drape:'decor-drape', bay:'decor-drape-bay', art:'decor-art', sconce:'decor-sconce', lamp:'decor-lamp', table:'decor-side'};
  const F = id => store.getF(id);
  const near = (a, b, tolerance = 2) => Math.abs(a - b) <= tolerance;
  let ready = false;

  await check('decor.drapeFitsWindow', async () => {
    const plan = await io.loadPlanFile('data/125c-plan.json');
    assert(plan && await projects.openNewProject({plan}), '无法打开 125-C 示例');
    const result = studio.applyOps([
      {op:'addFurniture', id:ids.drape, type:'drape', name:'小孩房窗帘', cx:2200, cy:1800, w:1800, d:180, layer:'double'},
      {op:'placeFurniture', id:ids.drape, mode:'window', windowId:'win1'},
    ]);
    assert(result.applied === 2, '窗帘未挂到窗：' + result.errors.join('；'));
    const f = F(ids.drape);
    // 窗 2（win1）为小孩房西墙竖窗，玻璃带中心线 x=1700、厚 240、y 300–3370。室内在 +x 一侧。
    assert(f.placement?.kind === 'window' && f.placement.windowId === 'win1', '窗帘未记录所挂的窗：' + json(f.placement));
    assert(near(f.cx, 1700 + 120 + 30 + 90) && near(f.rot, 270, .01) && f.d === 180, '窗帘未贴在窗的室内侧：' + json(f));
    assert(f.w === 3070 + 150, '两侧外延应在房间端墙处收短：' + f.w);
    assert(f.baseElevation === 15 && f.bodyHeight === 2400 + 150 - 15, '窗帘标高不符：' + json({base:f.baseElevation, height:f.bodyHeight}));
    assert(f.heightSource === 'ai', '窗高未确认时窗帘高度应标为估算');
    studio.select({kind:'furn', id:ids.drape});
    assert($('#fDrapeControls')?.dataset.drapeWindow === 'win1', '属性栏缺少窗帘控制');
    assert($('[data-drape-height-source="estimated"]')?.textContent.includes('估算'), '属性栏未标出估算高度');
    assert($('#fDrapeOpen') && $('#fDrapeOverhang') && $('#fDrapeDrop') && $('#fDrapeLayer') && $('#fDrapeWindow'), '窗帘控制不完整');
    assert(App().interact.layoutCollisions(f).items.length === 0, '窗帘不应参与家具重叠提示');
    ready = true;
    return `宽 ${f.w} mm、帘高 ${f.bodyHeight} mm（估算），中心 ${f.cx},${f.cy}`;
  });

  function App(){ return w.App; }

  await check('decor.drapeFollowsWindowEdit', async () => {
    assert(ready, '窗帘未就绪');
    const edit = studio.applyOps([{op:'editScene', changes:[{action:'replace', path:['plan','wins',1], value:[1580,800,1820,3000]}]}]);
    assert(edit.applied === 1, '窗洞编辑未应用：' + edit.errors.join('；'));
    const f = F(ids.drape);
    assert(f.w === 2200 + 300 && near(f.cy, 1900) && f.placement?.windowId === 'win1', '窗帘未随窗洞变化：' + json(f));
    studio.undo();
    // 北端外延 150 mm，南端到房间端墙收短为 0：帘子覆盖 y 150–3370。
    assert(F(ids.drape).w === 3220 && near(F(ids.drape).cy, 150 + 3220 / 2), '撤销后窗帘未恢复：' + json(F(ids.drape)));
    // 开合度和落地方式走面板，写入方案并一步撤销。
    studio.select({kind:'furn', id:ids.drape});
    const open = $('#fDrapeOpen');
    open.value = '0';
    open.dispatchEvent(new w.Event('change'));
    assert(F(ids.drape).placement.open === 0, '开合度未写入方案');
    const cover = App().placement.windowCover('win1');
    assert(Math.abs(cover - .05 * .55) < 1e-6, '双层窗帘全闭时补光系数不符：' + cover);
    studio.undo();
    // 双层缺省开合度 0.85：布帘收在两侧，纱帘按 0.85×0.4 拉上大半。
    const expected = (1 - .95 * .15) * (1 - .45 * (1 - .85 * .4));
    assert(F(ids.drape).placement.open === .85 && Math.abs(App().placement.windowCover('win1') - expected) < 1e-6, '撤销开合度失败');
    return `窗洞缩短后宽 2500 mm，全闭补光系数 ${cover.toFixed(4)}`;
  });

  await check('decor.drapeLostWhenWindowRemoved', async () => {
    assert(ready, '窗帘未就绪');
    const before = json(F(ids.drape));
    const removal = studio.applyOps([{op:'editScene', changes:[{action:'remove', path:['plan','wins',1]}]}]);
    assert(removal.applied === 1, '删除窗未应用：' + removal.errors.join('；'));
    const f = F(ids.drape);
    assert(!f.placement && f.placementLost === true, '窗被删除后窗帘应标记失效：' + json(f));
    assert(f.w === JSON.parse(before).w && f.cx === JSON.parse(before).cx, '失效后应保留上次几何');
    studio.select({kind:'furn', id:ids.drape});
    assert($('#fDrapeControls')?.textContent.includes('原窗户已移除'), '属性栏未提示重新绑定窗');
    studio.undo();
    assert(json(F(ids.drape)) === before, '撤销删除窗后窗帘未恢复绑定');
    return '删除窗后保留几何并提示重新绑定，撤销恢复';
  });

  // 评审 ux#3：挂在窗上的窗帘，宽、深、中心和朝向随洞口计算，属性栏只读并写明来源，输入不产生撤销步骤。
  await check('decor.hungDrapeGeometryReadOnly', async () => {
    assert(ready, '窗帘未就绪');
    studio.select({kind:'furn', id:ids.drape});
    for (const id of ['#fW', '#fD', '#fX', '#fY', '#fR']) assert($(id)?.readOnly, `${id} 应只读`);
    assert($('[data-drape-geometry="w"]')?.textContent.includes('宽度随窗 2 自动计算'), '属性栏未说明宽度随窗计算');
    const undo = store.undoStack.length, input = $('#fW');
    input.value = '2000';
    input.dispatchEvent(new w.Event('change'));
    assert(store.undoStack.length === undo && F(ids.drape).w === 3220, '只读宽度不应写入方案或产生撤销步骤');
    return '宽、深、中心、朝向只读，说明「宽度随窗 2 自动计算」';
  });

  // 评审 data#0：窗列表重排（setPlan 换方案、墙面设计删洞）时窗帘跟随原来的窗，而不是按旧编号换到别的窗。
  await check('decor.drapeFollowsWindowRenumbering', async () => {
    assert(ready, '窗帘未就绪');
    const before = json(F(ids.drape)), pose = f => json({cx:f.cx, cy:f.cy, w:f.w, rot:f.rot, base:f.baseElevation, height:f.bodyHeight});
    const start = pose(F(ids.drape));
    const shiftKeys = map => map && Object.fromEntries(Object.entries(map).flatMap(([key, value]) => {
      const m = /^win(\d+)$/.exec(key);
      return !m ? [[key, value]] : +m[1] === 0 ? [] : [['win' + (m[1] - 1), value]];
    }));
    const plan = JSON.parse(json(store.PLAN));
    plan.wins.splice(0, 1);
    plan.windowHeights = shiftKeys(plan.windowHeights);
    plan.openingModels = shiftKeys(plan.openingModels);
    const replaced = studio.applyOps([{op:'setPlan', plan}]);
    assert(replaced.applied === 1, 'setPlan 未应用：' + replaced.errors.join('；'));
    assert(F(ids.drape).placement?.windowId === 'win0' && pose(F(ids.drape)) === start, 'setPlan 后窗帘应跟随原来的窗：' + json(F(ids.drape)));
    studio.undo();
    assert(json(F(ids.drape)) === before, '撤销 setPlan 后窗帘未恢复');
    // 墙面设计删除新开的窗 win0（标为 cut 才能移除）。
    const library = App().openFurnitureModels;
    const model = (library?.category.groups || []).flatMap(group => group.items).map(item => library.get(item[5].modelId))
      .find(item => item?.opening?.use === 'rectangular');
    assert(model, '缺少窗款式');
    store.PLAN.openingModels = {...(store.PLAN.openingModels || {}), win0:{modelId:model.id, cut:true}};
    await App().wallDesign.activate();
    studio.select({kind:'window', id:'win0'});
    App().panel.renderPanel();
    const remove = $('#removeWallOpening');
    assert(remove, '墙面设计面板缺少「移除新洞口」');
    remove.click();
    assert(store.WINS.length === JSON.parse(json(plan.wins)).length, '墙面设计未删除窗');
    assert(F(ids.drape).placement?.windowId === 'win0' && pose(F(ids.drape)) === start, '删洞后窗帘应跟随原来的窗：' + json(F(ids.drape)));
    studio.undo();
    assert(json(F(ids.drape)) === before, '撤销删洞后窗帘未恢复');
    delete store.PLAN.openingModels.win0;
    App().interact.setTool('select');
    return 'setPlan 与墙面设计删洞后窗帘仍挂在窗 2（编号改为 win0），撤销恢复';
  });

  await check('decor.bayDrapeAtMouth', async () => {
    const result = studio.applyOps([
      {op:'addFurniture', id:ids.bay, type:'drape', cx:9800, cy:1700, w:1800, d:180, layer:'sheer'},
      {op:'placeFurniture', id:ids.bay, mode:'window', windowId:'win7'},
    ]);
    assert(result.applied === 2, '飘窗窗帘未挂上：' + result.errors.join('；'));
    const f = F(ids.bay), frame = App().placement.drapeFrame(f);
    assert(frame?.bay && f.cx < 10270 && f.cx > 10000 && near(f.rot, 90, .01), '飘窗窗帘应挂在飘窗口的卧室一侧：' + json(f));
    return `飘窗口宽 ${f.w} mm`;
  });

  await check('decor.wallArtMountsOnWall', async () => {
    const result = studio.applyOps([
      {op:'addFurniture', id:ids.art, type:'wallart', cx:7600, cy:10300, w:900, d:30, bodyHeight:600},
      {op:'placeFurniture', id:ids.art, mode:'wall', hostId:'w18', centerHeight:1450},
      {op:'addFurniture', id:ids.sconce, type:'walllamp', cx:9000, cy:6800, w:200, d:150},
      {op:'placeFurniture', id:ids.sconce, mode:'wall', hostId:'w47', centerHeight:1700},
      {op:'addFurniture', id:ids.table, type:'sidetable', cx:5400, cy:9800, w:500, d:500},
      {op:'addFurniture', id:ids.lamp, type:'tablelamp', cx:5400, cy:9800, w:350, d:350},
      {op:'placeFurniture', id:ids.lamp, mode:'surface', hostId:ids.table},
    ]);
    assert(result.applied === 7, '挂画、壁灯或台灯未布置：' + result.errors.join('；'));
    const art = F(ids.art), sconce = F(ids.sconce), lamp = F(ids.lamp);
    // 客厅南墙 w18：中心线 y=10680、厚 240，挂画背面贴墙。
    assert(art.placement?.kind === 'wall' && near(art.cy, 10680 - (240 + art.d) / 2) && near(art.rot, 180, .01), '挂画未贴墙：' + json(art));
    assert(art.baseElevation === 1450 - 300, '挂画中心高度不符：' + art.baseElevation);
    assert(App().placement.warnings(art).length === 0 && App().placement.warnings(sconce).length === 0,
      '挂墙检查报错：' + App().placement.warnings(art).concat(App().placement.warnings(sconce)).join('；'));
    assert(lamp.placement?.kind === 'surface' && lamp.baseElevation > 400, '台灯未放到边几上：' + json(lamp));
    const tooHigh = studio.applyOps([{op:'placeFurniture', id:ids.art, mode:'wall', hostId:'w18', centerHeight:2700}]);
    assert(tooHigh.applied === 0 && F(ids.art).placement.centerHeight === 1450, '超出墙顶的挂画应被拒绝');
    studio.select({kind:'furn', id:ids.art});
    assert($('#screenCentre') && $('#placeWall') && $('#flipWallSide'), '挂画属性栏缺少挂墙控制');
    // 评审 ux#9：中心离地写明来源（AI 给定为估算，未给时为默认），不当作已确认值。
    assert($('[data-centre-source="ai"]')?.textContent.includes('估算'), '挂画中心离地未标出估算来源');
    const moved = studio.applyOps([{op:'moveFurniture', id:ids.art, dx:600}]);
    assert(moved.applied === 1 && near(F(ids.art).cx, 8200) && near(F(ids.art).cy, art.cy), '挂画沿墙移动失败');
    studio.undo();
    assert(near(F(ids.art).cx, 7600), '撤销挂画移动失败');
    return `挂画底 ${art.baseElevation} mm，壁灯中心 ${sconce.placement.centerHeight} mm，台灯底 ${Math.round(lamp.baseElevation)} mm`;
  });

  await check('decor.objectsIn3D', async () => {
    if (!studio.is3D()) await io.setView('3d');
    assert(studio.is3D(), '3D 场景未启动');
    const decor = () => w.App.view3d.decorDiagnostics?.() || [];
    assert(await waitFor(() => decor().length >= 5, 8000), '3D 中缺少软装：' + json(decor()));
    const by = Object.fromEntries(decor().map(item => [item.id, item]));
    const drape = by[ids.drape], bay = by[ids.bay];
    assert(drape?.meshes >= 5 && drape.sheer >= 2 && drape.fabric >= 2, '双层窗帘应有布帘、纱帘和轨道：' + json(drape));
    // 褶皱布帘自身投影会在夜间点光阴影图上整片发黑，帘片只投影、不接收投影。
    assert(drape.fabricReceive === 0, '布帘帘片不应接收投影（夜景发黑）：' + json(drape));
    assert(bay?.sheer >= 2 && bay.fabric === 0, '纱帘应只有透明帘片：' + json(bay));
    assert(drape.x0 > 1580 && drape.x1 < 2200 && drape.top > 2300 && drape.bottom < 100, '窗帘在 3D 中的位置不符：' + json(drape));
    assert(by[ids.art]?.meshes >= 6 && by[ids.art].bottom > 1100 && by[ids.art].top < 1800, '挂画在 3D 中缺失或位置不符：' + json(by[ids.art]));
    assert(by[ids.sconce]?.emitters === 1 && by[ids.lamp]?.emitters === 1, '壁灯和台灯应各有一个光源');
    // 改开合度后重建；撤销恢复。
    const width = drape.x1 - drape.x0;
    studio.applyOps([{op:'placeFurniture', id:ids.drape, mode:'window', windowId:'win1', open:0}]);
    assert(await waitFor(() => (decor().find(item => item.id === ids.drape)?.meshes ?? 0) >= 5 && F(ids.drape).placement.open === 0, 3000), '合上窗帘后 3D 未重建');
    studio.undo();
    await io.setView('2d');
    return `3D 软装 ${decor().length} 件，窗帘包围宽 ${width} mm`;
  });

  // ---- 推拉门挂窗帘（windowId 为 slideN）：125-C 客厅唯一的外开口是通阳台的推拉门 slide0 ----
  let slideReady = false;
  const slideDrape = 'new-slide-drape';
  await check('decor.drapeOnSlide', async () => {
    if (studio.is3D()) await io.setView('2d');
    const plan = await io.loadPlanFile('data/125c-plan.json');
    assert(plan && await projects.openNewProject({plan}), '无法打开 125-C 示例');
    // 推拉门 slide0：x 10270–10510（厚 240）、y 7400–9770，竖向；客厅在西侧（−x）。
    const ctx = App().decorPlacement.context();
    const listed = ctx.windows.find(item => item.id === 'slide0');
    assert(listed?.slide && listed.room === 'living' && listed.sill === 0 && listed.width === 2370, '对话上下文缺少客厅推拉门：' + json(listed));
    // AI 风格的 addDecor：直接执行，一步撤销。
    const result = studio.applyOps([{op:'addDecor', ref:slideDrape, kind:'drape', name:'客厅推拉门双层窗帘', layer:'double', mount:{window:'slide0', room:'living'}}]);
    assert(result.applied === 1, '推拉门窗帘未挂上：' + result.errors.join('；'));
    const f = store.state.furniture.find(item => item.type === 'drape' && item.placement?.windowId === 'slide0');
    assert(f, '方案中缺少挂在推拉门上的窗帘：' + json(store.state.furniture.filter(item => item.type === 'drape')));
    ids.slide = f.id;
    const frame = App().placement.drapeFrame(f);
    assert(frame.roomId === 'living' && frame.slide, '窗帘应挂在推拉门的客厅一侧：' + json(frame && {roomId:frame.roomId, slide:frame.slide}));
    assert(near(f.cx, 10390 - 120 - 30 - 90) && near(f.rot, 90, .01) && f.w === 2370 + 300, '推拉门窗帘位姿不符：' + json(f));
    const ceiling = App().ceilingModel.baseHeight(store.state.ceiling, 'living');
    assert(f.baseElevation === 15 && f.baseElevation + f.bodyHeight === Math.min(App().plan.doorHead(store.SLIDES[0]) + 150, ceiling - 20),
      '推拉门窗帘应落地、上沿在门顶上方 150 mm：' + json({base:f.baseElevation, height:f.bodyHeight, ceiling}));
    assert(f.heightSource === 'ai', '门高未经图纸确认时窗帘高度应标估算');
    studio.select({kind:'furn', id:f.id});
    assert($('#fDrapeControls')?.dataset.drapeWindow === 'slide0' && $('#fDrapeControls').textContent.includes('挂在推拉门 1'), '属性栏未写明挂在推拉门');
    const options = [...$('#fDrapeWindow').options].map(option => option.textContent);
    assert(options.includes('推拉门 1') && options.includes('窗 1'), '重新绑定列表应同时列出窗和推拉门：' + json(options));
    assert($('#fDrapeDrop option[value="sill"]')?.disabled, '推拉门没有窗台，「到窗台」应不可选');
    assert($('[data-drape-height-source="estimated"]')?.textContent.includes('门高待确认'), '属性栏未标出门高待确认');
    // 已挂窗帘的推拉门不再新增；库里拖到推拉门附近自动挂上。
    const again = studio.applyOps([{op:'addDecor', ref:'new-slide-2', kind:'drape', mount:{window:'slide0'}}]);
    assert(again.applied === 0 && again.errors.join('').includes('推拉门 1 已挂窗帘'), '同一扇推拉门不应再新增窗帘：' + json(again));
    const probe = {id:'probe', type:'drape', name:'窗帘', cx:9900, cy:8500, w:1800, d:180, rot:0, layer:'sheer'};
    assert(App().placement.autoMount(probe) && probe.placement.windowId === 'slide0', '从家具库放到推拉门旁应自动挂上：' + json(probe.placement));
    slideReady = true;
    return `宽 ${f.w} mm、帘高 ${f.bodyHeight} mm（估算），中心 ${f.cx},${f.cy}`;
  });

  await check('decor.slideDrapeFollowsEdits', async () => {
    assert(slideReady, '推拉门窗帘未就绪');
    const id = ids.slide, before = json(F(id));
    const edit = studio.applyOps([{op:'editScene', changes:[{action:'replace', path:['plan','slides',0], value:{rect:[10270,7800,10510,9770], v:true}}]}]);
    assert(edit.applied === 1, '推拉门编辑未应用：' + edit.errors.join('；'));
    assert(F(id).w === 1970 + 300 && near(F(id).cy, (7800 + 9770) / 2) && F(id).placement?.windowId === 'slide0', '窗帘未随推拉门变化：' + json(F(id)));
    studio.undo();
    assert(json(F(id)) === before, '撤销后推拉门窗帘未恢复');
    const removal = studio.applyOps([{op:'editScene', changes:[{action:'remove', path:['plan','slides',0]}]}]);
    assert(removal.applied === 1, '删除推拉门未应用：' + removal.errors.join('；'));
    assert(!F(id).placement && F(id).placementLost === true, '推拉门删除后窗帘应标记失效：' + json(F(id)));
    studio.undo();
    assert(json(F(id)) === before, '撤销删除推拉门后窗帘未恢复绑定');
    return '推拉门变短后窗帘宽 2270 mm；删除后标记失效，撤销恢复';
  });

  await check('decor.slideDrapeDimsPortal', async () => {
    assert(slideReady, '推拉门窗帘未就绪');
    const view3d = () => w.App.view3d;
    if (!studio.is3D()) await io.setView('3d');
    if (view3d().roomId() !== 'living' || !view3d().roomViewing()) assert(view3d().enterRoom('living', {instant:true}), '无法进入客厅');
    assert(await waitFor(() => !view3d().flying() && view3d().roomId() === 'living', 8000), '客厅机位未稳定');
    if (!view3d().finePreview()) view3d().setFinePreview(true);
    const portal = () => view3d().fineDiagnostics().lighting?.portals?.find(p => p.roomId === 'living' && p.windowId === 'slide0');
    assert(await waitFor(() => view3d().fineDiagnostics().module === 'ready' && portal(), 30000), '客厅缺少推拉门补光口：' + json(view3d().fineDiagnostics().lighting?.portals));
    const open = portal();
    assert(open.cover > 0 && open.cover < 1, '缺省开合度的双层窗帘应部分遮挡推拉门补光：' + json(open));
    studio.applyOps([{op:'placeFurniture', id:ids.slide, mode:'window', windowId:'slide0', open:0}]);
    assert(await waitFor(() => (portal()?.cover ?? 1) < .05, 8000), '合上窗帘后推拉门补光未降低：' + json(portal()));
    const closed = portal();
    assert(closed.weight < open.weight, '合上窗帘后补光权重应下降');
    studio.undo();
    assert(await waitFor(() => Math.abs((portal()?.cover ?? 0) - open.cover) < .01, 8000), '撤销后补光未恢复');
    view3d().setFinePreview(false);
    await io.setView('2d');
    return `推拉门补光遮挡系数 ${open.cover} → 合上 ${closed.cover}`;
  }, {timeoutMs:180000});

  // 契约 §4：混用批次中的 new-… 换成真实 ID，饰面随物件应用；含 addDecor 的批次原子，任一条失败整批还原。
  await check('decor.mixedBatchRefs', async () => {
    if (studio.is3D()) await io.setView('2d');
    const plan = await io.loadPlanFile('data/125c-plan.json');
    assert(plan && await projects.openNewProject({plan}), '无法打开 125-C 示例');
    const win = App().decorPlacement.context().windows.find(item => !item.slide && !item.drape && item.room);
    assert(win, '缺少可挂窗帘的窗');
    assert(studio.applyOps([{op:'addFurniture', id:'mixed-chair', type:'chair', name:'单椅', w:500, d:500}]).applied === 1, '无法放入单椅');
    const other = F('mixed-chair');
    const scene = () => json({plan:store.PLAN, furniture:store.state.furniture, appearance:store.state.appearance});
    const before = scene(), depth = store.undoStack.length;
    const decor = {op:'addDecor', ref:'new-1', kind:'drape', mount:{window:win.id}};
    const fabric = {op:'editScene', changes:[{action:'add', path:['state','appearance','furnitureSlots','new-1','fabric'], value:{assetId:'rough-linen', tint:'#e9e2d4'}}]};
    const failed = studio.applyOps([decor, {op:'moveFurniture', id:'no-such-item', dx:100}]);
    assert(failed.applied === 0 && scene() === before && store.undoStack.length === depth, '含 addDecor 的批次部分失败时应整批还原：' + json(failed));
    const early = studio.applyOps([fabric, decor]);
    assert(early.applied === 0 && early.errors.join('').includes('new-1 未添加') && scene() === before, '饰面排在 addDecor 之前时应整批失败：' + json(early));
    const ok = studio.applyOps([decor, fabric, {op:'moveFurniture', id:other.id, dx:10}]);
    assert(ok.applied === 3, '混用批次未全部应用：' + ok.errors.join('；'));
    const drape = store.state.furniture.find(item => item.type === 'drape' && item.placement?.windowId === win.id);
    assert(drape && drape.id !== 'new-1', '新增窗帘应换成真实 ID：' + json(drape));
    const slots = store.state.appearance?.furnitureSlots || {};
    assert(slots[drape.id]?.fabric?.assetId === 'rough-linen' && !slots['new-1'], '同批饰面未落到新窗帘上：' + json(slots));
    assert(store.undoStack.length === depth + 1, '混用批次应为一步撤销');
    studio.undo();
    assert(scene() === before, '撤销后方案未恢复');
    return `new-1 → ${drape.id}，布料 rough-linen；部分失败整批还原`;
  });

  // 挂装标识只能追加：删除或改写已有条目的 editScene 整条不应用。
  await check('decor.wallMountIdsAppendOnly', async () => {
    const edit = change => studio.applyOps([{op:'editScene', changes:[change]}]);
    const table = () => json(store.PLAN.wallMountIds || {});
    const seeded = edit({action:'add', path:['plan','wallMountIds'], value:{...store.PLAN.wallMountIds, w0:'wall-append-a'}});
    assert(seeded.applied === 1, '无法给墙建立挂装标识：' + seeded.errors.join('；'));
    const start = table();
    for (const change of [
      {action:'replace', path:['plan','wallMountIds'], value:{w1:'wall-append-b'}},
      {action:'add', path:['plan','wallMountIds','w0'], value:'wall-append-z'},
      {action:'replace', path:['plan','wallMountIds','w0'], value:'wall-append-z'},
      {action:'remove', path:['plan','wallMountIds','w0']},
      {action:'remove', path:['plan','wallMountIds']},
    ]){
      const result = edit(change);
      assert(result.applied === 0 && table() === start, '已有挂装标识被删除或改写：' + json({change, result, table:table()}));
    }
    const added = edit({action:'add', path:['plan','wallMountIds','w1'], value:'wall-append-b'});
    assert(added.applied === 1 && store.PLAN.wallMountIds.w0 === 'wall-append-a' && store.PLAN.wallMountIds.w1 === 'wall-append-b',
      '应允许为尚无标识的墙追加：' + json({added, table:table()}));
    return '删除、改写和漏掉已有条目均被拒绝，追加新墙成功';
  });
}
