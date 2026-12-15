// AI 试搭新增软装验收（设计文档 §2）：回复里的 addDecor 逐件列成试搭行；勾选后 2D 显示虚线轮廓（不可选）、
// 3D 搭建不可拾取的物件（灯具带光源），方案不变；应用时换成真实编号写成一条编辑，一次撤销还原。
// 每条检查自行打开示例并发送回复（openTryon），一条失败不连带其他检查。
async function checkTryonBrowser({w, check, assert, waitFor}){
  // 经 w（WindowProxy）实时取被测页对象：某条检查超时后运行器会重载页面，旧引用随之失效。
  const live = get => new Proxy({}, {
    get(_, key){ const target = get(), value = target[key]; return typeof value === 'function' ? value.bind(target) : value; },
    set(_, key, value){ get()[key] = value; return true; },
  });
  const projects = live(() => w.App.projects), store = live(() => w.App.store), io = live(() => w.App.io), studio = live(() => w.Studio);
  const json = value => JSON.stringify(value);
  const scene = () => json({plan:store.PLAN, furniture:store.state.furniture, appearance:store.state.appearance ?? null});

  async function sendReply(reply){
    const {assistant} = w.App;
    const nativeFetch = w.fetch, online = assistant.chatState.online;
    const count = assistant.chatEls.msgs.querySelectorAll('.chat-tryon').length;
    w.fetch = (url, init) => String(url).includes('/api/chat')
      ? Promise.resolve(new w.Response(`data: ${json({type:'result', result:reply})}\n\n`, {headers:{'content-type':'text/event-stream'}}))
      : nativeFetch(url, init);
    assistant.chatState.online = true;
    try {
      // 没有在线 AI 时发送按钮禁用；回车走同一条发送路径。
      assistant.chatEls.in.value = '客厅暖一点，加窗帘、挂画和灯';
      assistant.chatEls.in.dispatchEvent(new w.KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true}));
      assert(await waitFor(() => assistant.chatEls.msgs.querySelectorAll('.chat-tryon').length > count, 8000),
        'AI 回复没有显示试搭清单：' + assistant.chatEls.msgs.textContent.slice(-200));
    } finally {
      w.fetch = nativeFetch;
      assistant.chatState.online = online;
    }
    return [...assistant.chatEls.msgs.querySelectorAll('.chat-tryon')].at(-1);
  }

  // 打开示例、在 2D 下发送试搭回复，返回清单与发送前的方案。
  async function openTryon(){
    const plan = await io.loadPlanFile('data/125c-plan.json');
    assert(plan && await projects.openNewProject({plan}), '无法打开 125-C 示例');
    if (studio.is3D()) await io.setView('2d');
    const living = store.ROOMS.find(r => r.id === 'living');
    assert(living, '示例缺少客厅');
    // 客厅南墙 w18 朝向客厅；小孩房西墙窗 win1。落地灯与吊灯取客厅标注点附近。
    const [lx, ly] = living.at || living.poly.reduce((s, [x, y]) => [s[0] + x / living.poly.length, s[1] + y / living.poly.length], [0, 0]);
    const context = w.App.decorPlacement.context();
    assert(context.windows.find(item => item.id === 'win1')?.room && context.walls.some(item => item.id === 'w18' && item.rooms.includes('living')),
      'context.decor 缺少窗或墙：' + json({win1:context.windows[1], w18:context.walls.find(item => item.id === 'w18')}));
    const reply = {reply:'客厅调暖：小孩房加双层窗帘，客厅挂画、落地灯和吊灯。尺寸为估算。', ops:[
      {op:'addDecor', ref:'new-curtain', kind:'drape', name:'米白双层窗帘', mount:{window:'win1'}},
      {op:'addDecor', ref:'new-art', kind:'wallart', name:'山景挂画', mount:{wall:'w18', room:'living'}},
      {op:'addDecor', ref:'new-lamp', kind:'floorlamp', name:'暖光落地灯', light:{kelvin:2700, intensity:80}, mount:{floor:{cx:Math.round(lx) - 600, cy:Math.round(ly)}}},
      {op:'addDecor', ref:'new-pendant', kind:'pendant', name:'客厅吊灯', light:{kelvin:3000, intensity:70}, mount:{ceiling:{cx:Math.round(lx), cy:Math.round(ly), hang:600}}},
      {op:'editScene', changes:[{action:'add', path:['state', 'appearance', 'furnitureSlots', 'new-curtain', 'fabric'], value:{assetId:'rough-linen', tint:'#e9e2d4'}}]},
    ]};
    const before = scene();
    const list = await sendReply(reply);
    const rows = [...list.querySelectorAll('.chat-tryon-row')];
    return {before, list, rows};
  }
  const applyButton = list => list.nextElementSibling?.querySelector('.btn.primary');

  await check('tryon.decorRowsAndGhosts', async () => {
    const doc = w.document;
    const {before, rows} = await openTryon();
    const refs = rows.map(row => row.dataset.tryonRef);
    assert(json(refs) === json(['new-curtain', 'new-art', 'new-lamp', 'new-pendant']), '每件新增物件应各占一行，饰面并入窗帘行：' + json(refs));
    const errors = rows.filter(row => row.querySelector('.err')).map(row => row.textContent.trim().replace(/\s+/g, ' '));
    assert(!errors.length, '试搭行不应报错：' + json(errors));
    const curtain = rows[0].textContent;
    assert(curtain.includes('新增') && curtain.includes('待询价') && curtain.includes('窗 2') && curtain.includes('帘布'), '窗帘行缺少新增、安装、待询价或并入的饰面：' + curtain);
    assert(rows[1].textContent.includes('估算') && rows[1].textContent.includes('挂墙 w18'), '挂画行缺少估算尺寸或安装说明：' + rows[1].textContent);
    assert(rows[2].textContent.includes('2700 K') && rows[2].textContent.includes('亮度为示意'), '落地灯行缺少灯光：' + rows[2].textContent);
    const preview = store.ui.furniturePreview;
    assert(preview?.floor?.length === 3 && preview.ceiling?.length === 1, '勾选后应预览 3 件落地或挂装物件和 1 盏吊灯：' + json(preview));
    assert(store.ui.appearancePreview?.furnitureSlots?.['new-curtain']?.fabric?.assetId === 'rough-linen', '窗帘饰面未进入预览');
    const ghosts = [...doc.querySelectorAll('.furn-preview')];
    assert(ghosts.length === 4 && ghosts.every(g => !g.hasAttribute('data-fid') && !g.closest('[data-fid]') && g.getAttribute('pointer-events') === 'none'),
      '2D 应有 4 个不可选中的虚线轮廓：' + ghosts.length);
    assert(scene() === before && !store.state.furniture.some(f => f.id.startsWith('new-')), '预览写入了方案');
    return `4 行新增物件，2D 虚线轮廓 ${ghosts.length} 个，方案未变`;
  });

  await check('tryon.preview3D', async () => {
    const {before, rows} = await openTryon();
    await io.setView('3d');
    assert(studio.is3D(), '3D 场景未启动');
    const diag = () => w.App.view3d.xrayDiagnostics();
    assert(await waitFor(() => diag().previewFurniture.length === 3 && diag().previewFixtures.includes('new-pendant'), 8000),
      '3D 缺少试搭物件：' + json({furniture:diag().previewFurniture, fixtures:diag().previewFixtures}));
    const lamp = diag().previewFurniture.find(item => item.fid === 'new-lamp');
    assert(lamp?.emitters >= 1, '预览落地灯应带光源：' + json(lamp));
    assert(!diag().visibleMountedFixtures.includes('new-pendant'), '预览吊灯不应成为可选中的顶装灯具');
    // 取消勾选落地灯，预览随之更新。
    const box = rows[2].querySelector('input');
    box.checked = false;
    box.dispatchEvent(new w.Event('change', {bubbles:true}));
    assert(store.ui.furniturePreview.floor.length === 2, '取消勾选后预览仍含落地灯');
    assert(await waitFor(() => diag().previewFurniture.length === 2, 5000), '3D 未移除取消勾选的物件');
    assert(scene() === before, '预览写入了方案');
    await io.setView('2d');
    return '3D 中预览 3 件物件和 1 盏吊灯，落地灯带光源；取消勾选后移除';
  });

  await check('tryon.applyThenUndo', async () => {
    const {before, list, rows} = await openTryon();
    // 只应用落地以外的三件（与 3D 检查里取消勾选落地灯一致）。
    const lampBox = rows[2].querySelector('input');
    lampBox.checked = false;
    lampBox.dispatchEvent(new w.Event('change', {bubbles:true}));
    const apply = applyButton(list);
    assert(apply && !apply.disabled, '缺少「应用所选」');
    const count = store.state.furniture.length, revision = store.revision;
    apply.click();
    const added = store.state.furniture.slice(count);
    assert(added.length === 3 && !added.some(f => f.id.startsWith('new-')), '应用后应新增 3 件真实编号的物件：' + json(added.map(f => f.id)));
    const drape = added.find(f => f.type === 'drape'), art = added.find(f => f.type === 'wallart'), pendant = added.find(f => f.type === 'pendant');
    assert(drape?.placement?.kind === 'window' && drape.placement.windowId === 'win1', '窗帘未挂到窗：' + json(drape));
    assert(art?.placement?.kind === 'wall' && Object.values(store.PLAN.wallMountIds || {}).includes(art.placement.hostId) && !art.placementLost,
      '挂画未挂到墙或挂装标识未写入：' + json(art));
    assert(pendant?.ceiling?.kelvin === 3000 && pendant.ceiling.intensity === 70, '吊灯灯光未写入：' + json(pendant));
    assert(store.state.appearance?.furnitureSlots?.[drape.id]?.fabric?.assetId === 'rough-linen', '窗帘饰面未按真实编号写入');
    assert(!json(store.state).includes('new-'), '临时编号残留在方案中');
    assert(store.ui.furniturePreview === null && store.ui.appearancePreview === null, '应用后未清除预览');
    assert(store.ui.sel?.kind === 'furn' && added.some(f => f.id === store.ui.sel.id), '应用后未选中新增物件');
    assert(store.revision !== revision, '应用未提交');
    studio.undo();
    assert(scene() === before, '一次撤销未还原试搭：' + json({after:scene().length, before:before.length}));
    return `新增 ${added.map(f => f.type).join('、')}，一次撤销还原`;
  });

  // 存机位、改路线输出只改 state.cameras，不改场景：未应用的试搭预览应保留，撤销这一步也不丢；改场景才作废。
  await check('tryon.cameraEditsKeepPreview', async () => {
    const {before, list, rows} = await openTryon();
    const M = w.App.cameraModel, preview = store.ui.furniturePreview, finishes = store.ui.appearancePreview;
    assert(preview && finishes, '试搭预览未建立');
    const living = store.ROOMS.find(r => r.id === 'living');
    const [x, y] = living.at;
    const pose = dx => ({x:x + dx, y, height:1.55, yaw:0, pitch:0, fov:45, roomId:null});
    const sceneRevision = store.sceneRevision, undoDepth = store.undoStack.length;
    let cameras = M.addShot(store.state.cameras, {name:'试搭 A', pose:pose(0)}).cameras;
    store.mutate(() => { store.state.cameras = cameras; });
    cameras = M.addShot(store.state.cameras, {name:'试搭 B', pose:pose(800)}).cameras;
    store.mutate(() => { store.state.cameras = cameras; });
    const {cameras:routed, route} = M.addRoute(store.state.cameras, {shotIds:store.state.cameras.shots.map(shot => shot.id)});
    store.mutate(() => { store.state.cameras = routed; });
    store.mutate(() => { store.state.cameras = M.updateRoute(store.state.cameras, route.id, {output:{size:'1080p', fps:24}}); });
    assert(store.undoStack.length === undoDepth + 4, '每次机位编辑应各占一个撤销步骤');
    assert(store.ui.furniturePreview === preview && store.ui.appearancePreview === finishes, '存机位或改路线输出清掉了试搭预览');
    assert(store.sceneRevision === sceneRevision, '只改机位不应推进场景修订号');
    studio.undo();
    assert(store.state.cameras.routes[0].output === undefined, '撤销未还原路线输出');
    assert(store.ui.furniturePreview === preview, '撤销机位编辑清掉了试搭预览');
    studio.redo();
    // 清单仍可用：取消勾选落地灯后更新预览（而不是提示方案已改变），再应用
    const lampBox = rows[2].querySelector('input');
    lampBox.checked = false;
    lampBox.dispatchEvent(new w.Event('change', {bubbles:true}));
    assert(store.ui.furniturePreview?.floor?.length === 2, '机位编辑后试搭清单被判为过期：' + list.parentElement.textContent.slice(-120));
    const count = store.state.furniture.length;
    applyButton(list).click();
    assert(store.state.furniture.length === count + 3, '机位编辑后应用试搭失败：' + list.parentElement.textContent.slice(-120));
    assert(store.state.cameras?.routes?.[0]?.output?.size === '1080p', '应用试搭改动了机位');
    studio.undo();
    assert(scene() === before, '撤销未还原试搭');
    // 对照：改场景（重命名客厅）后试搭预览作废
    const again = await openTryon();
    store.mutate(() => { store.roomState('living').name = '客厅（改）'; });
    assert(store.ui.furniturePreview === null && store.sceneRevision !== sceneRevision, '改场景后试搭预览未作废');
    const box = again.rows[1].querySelector('input');
    box.checked = false;
    box.dispatchEvent(new w.Event('change', {bubbles:true}));
    assert(/方案已改变/.test(again.list.parentElement.textContent), '改场景后试搭清单应提示重新生成');
    return '存机位、建路线、改输出及其撤销都保留试搭预览，清单仍可应用；改场景后作废';
  });

  await check('tryon.addDecorOpDirect', async () => {
    const plan = await io.loadPlanFile('data/125c-plan.json');
    assert(plan && await projects.openNewProject({plan}), '无法打开 125-C 示例');
    // 不经试搭清单时，Studio.applyOps 也能执行 addDecor：挂装标识与物件同批写入，一次撤销。
    const start = scene(), count = store.state.furniture.length;
    const result = studio.applyOps([{op:'addDecor', ref:'new-sconce', kind:'walllamp', light:{kelvin:3000, intensity:50}, mount:{wall:'w18', room:'living'}}]);
    assert(result.applied === 1, 'addDecor 未执行：' + result.errors.join('；'));
    const lamp = store.state.furniture[count];
    assert(lamp.type === 'walllamp' && !lamp.id.startsWith('new-') && lamp.placement?.kind === 'wall' &&
      store.PLAN.wallMountIds?.w18 === lamp.placement.hostId && json(lamp.light) === json({kelvin:3000, intensity:50}), '壁灯数据不符：' + json(lamp));
    assert(w.App.placement.warnings(lamp).length === 0, '壁灯挂装检查未通过：' + json(w.App.placement.warnings(lamp)));
    const bad = studio.applyOps([{op:'addDecor', ref:'new-x', kind:'drape', mount:{window:'win99'}}]);
    assert(bad.applied === 0 && /win99/.test(bad.errors[0]), '无效窗应报错：' + json(bad));
    studio.undo();
    assert(scene() === start, '撤销未还原 addDecor');
    return `壁灯挂到 w18 沿墙 ${Math.round(lamp.placement.along)} mm，中心 ${lamp.placement.centerHeight} mm`;
  });
}
