// Acceptance flow for fine preview and design finishes on 125-C (spec §1, §6): the quality switch
// leaves the design untouched, one sofa's fabric changes alone, edits undo, finishes survive
// saving, reopening and scheme copies, and an AI try-on applies only the rows the user keeps.
// 第二版（2026-12-14 §3）：接触阴影在 Worker 中计算、fine.pending() 可等待、窗外景色只在房间视角出现并标「示意」、
// 布面哑光、按房间标定。每条检查自行准备状态（打开示例、进入客厅、开启精细预览），一条变慢不会连带其他检查失败。
async function checkFinePreviewBrowser({w, studio, check, assert, waitFor}){
  const doc = w.document;
  const $ = selector => doc.querySelector(selector);
  const {projects, store, io} = w.App;
  const view3d = () => w.App.view3d;
  const ids = {sofa:'fine-sofa-living', otherSofa:'fine-sofa-master', table:'fine-coffee-table'};
  const json = value => JSON.stringify(value);
  const lighting = () => view3d().fineDiagnostics().lighting;
  const applied = (target, slot) => view3d().appearanceDiagnostics().applied.filter(item =>
    item.kind === 'furnitureSlot' && item.target === target && (!slot || item.slot === slot) && !item.floorId);
  const aoSettled = () => lighting()?.ao.state === 'ready' && lighting().ao.scope?.key === 'room:living' && !lighting().pending;
  const texturesSettled = () => view3d().appearanceDiagnostics().textures.loading === 0;
  // 软件渲染（SwiftShader）且多个浏览器并行时，体素化与贴图解码会慢数倍；未知时按慢的算。
  const budget = ms => ms*(lighting()?.ao?.lowEnd === false ? 1 : 3);
  const slowCheck = {timeoutMs:180000};
  const fineState = () => json({notes:view3d().fineDiagnostics().notes, ao:lighting()?.ao && {state:lighting().ao.state,
    scope:lighting().ao.scope?.key, builds:lighting().ao.builds, engine:lighting().ao.engine, fallback:lighting().ao.fallback}});

  const enterLiving = async () => {
    if (!studio.is3D()) await io.setView('3d');
    assert(studio.is3D(), '3D 场景未启动');
    if (view3d().roomId() !== 'living' || !view3d().roomViewing()) assert(view3d().enterRoom('living', {instant:true}), '无法进入客厅');
    assert(await waitFor(() => !view3d().flying() && view3d().roomId() === 'living' && view3d().clipCount() > 0, budget(5000)),
      '客厅机位未稳定');
  };

  const openSample = async () => {
    const plan = await io.loadPlanFile('data/125c-plan.json');
    assert(plan && await projects.openNewProject({plan}), '无法打开 125-C 示例');
    const result = studio.applyOps([
      {op:'addFurniture', id:ids.sofa, type:'sofa', cx:7600, cy:10000, w:2200, d:900},
      {op:'addFurniture', id:ids.otherSofa, type:'sofa', cx:8400, cy:2200, w:2200, d:900},
      {op:'addFurniture', id:ids.table, type:'coffeetable', cx:7600, cy:8900, w:1200, d:600},
    ]);
    assert(result.applied === 3, '客厅家具未布置：' + result.errors.join('；'));
  };

  // 每条检查的前置：示例与家具在、客厅机位、精细预览已开且光影就绪。
  const setup = async () => {
    if (!store.getF(ids.sofa) || !store.getF(ids.otherSofa) || !store.getF(ids.table)) await openSample();
    await enterLiving();
    if (!view3d().finePreview()) $('#finePreview').click();
    assert(view3d().finePreview(), '精细预览未开启');
    assert(await waitFor(() => view3d().fineDiagnostics().module === 'ready' && aoSettled() && texturesSettled(), budget(20000)),
      '精细预览未完成光影与贴图：' + fineState());
  };

  await check('finePreview.toggleKeepsDesignAndCamera', async () => {
    if (view3d()?.finePreview()) view3d().setFinePreview(false);
    await openSample();
    await enterLiving();
    const project = json(studio.projectJSON());
    const camera = json(view3d().viewInfo());
    const button = $('#finePreview');
    assert(button?.getAttribute('aria-pressed') === 'false', '缺少精细预览开关');
    button.click();
    assert(button.getAttribute('aria-pressed') === 'true' && view3d().finePreview(), '精细预览开关未生效');
    assert(json(studio.projectJSON()) === project && json(view3d().viewInfo()) === camera, '切换画质改变了方案数据或机位');
    assert(await waitFor(() => view3d().fineDiagnostics().module === 'ready' && aoSettled() && texturesSettled(), budget(20000)),
      '精细预览未完成光影与贴图：' + fineState());
    const diagnostics = view3d().fineDiagnostics();
    assert(diagnostics.enabled && diagnostics.textures.failed === 0 && $('#fineStatus') && !$('#fineStatus').hidden &&
      $('#fineStatus').textContent.includes('不改动方案'), '精细预览状态条缺少说明，或贴图加载失败');
    assert(diagnostics.lighting.portals.length && diagnostics.lighting.portals.every(portal => portal.estimated),
      '窗洞补光未标为估算');
    assert(diagnostics.pending === false, '光影就绪后仍报告计算中');
    assert(json(studio.projectJSON()) === project && json(view3d().viewInfo()) === camera, '精细预览计算改变了方案数据或机位');
    return `方案与机位不变，${diagnostics.textures.ready} 张贴图就绪，接触阴影 ${diagnostics.lighting.ao.dims?.join('×')}`;
  }, slowCheck);

  await check('finePreview.contactShadowsInWorker', async () => {
    await setup();
    const ao = lighting().ao;
    assert(ao.engine === 'worker' && ao.worker === true && !ao.fallback, '接触阴影未在后台线程计算：' + json(ao));
    const builds = ao.builds, start = store.getF(ids.table).cx;
    assert(studio.applyOps([{op:'moveFurniture', id:ids.table, dx:300}]).applied === 1, '茶几未移动');
    try {
      // 重建计时器或任务未完成时 pending 为 true，完成后回到 false，导出视频据此等待。
      assert(await waitFor(() => lighting().pending, budget(3000), 10), '移动家具后 pending 未变为 true');
      assert(await waitFor(() => lighting().ao.builds > builds && aoSettled(), budget(10000)), '移动茶几后接触阴影未重建：' + fineState());
      const after = lighting().ao;
      assert(after.engine === 'worker' && after.staticHit, '只动家具时应复用墙体的静态体素场：' + json(after));
      assert(view3d().fineDiagnostics().pending === false, '重建完成后仍报告计算中');
    } finally {
      studio.undo();
    }
    assert(store.getF(ids.table).cx === start, '撤销未恢复茶几');
    assert(await waitFor(() => lighting().ao.builds > builds + 1 && aoSettled(), budget(10000)), '撤销后接触阴影停在计算中：' + fineState());
    return `Worker 体素化 ${after2(lighting().ao)}；移动家具只重画家具层，pending 随重建变化`;
  }, slowCheck);

  await check('finePreview.windowSceneryIllustrative', async () => {
    await setup();
    const fine = view3d().fineDiagnostics();
    const scenery = fine.lighting.scenery;
    assert(scenery?.visible && scenery.cards > 0 && scenery.estimated, '客厅视角下窗外缺少景色：' + json(scenery));
    assert(fine.notes.some(note => note.includes('窗外景色为示意')) && $('#fineStatus').textContent.includes('窗外景色为示意'),
      '状态条未注明窗外景色为示意：' + json(fine.notes));
    assert(fine.notes.some(note => note.includes('示意') || note.includes('估算')), '状态条缺少示意/估算说明');
    const living = fine.lighting.calibration?.find(item => item.roomId === 'living');
    assert(living && living.gain >= .85 && living.gain <= 1.15 && living.estimated, '客厅标定增益偏离参考：' + json(fine.lighting.calibration));
    assert(fine.lighting.calibration.every(item => item.gain >= .6 && item.gain <= 1.7 && item.ambient >= .3 && item.ambient <= .65),
      '房间标定超出范围：' + json(fine.lighting.calibration));
    const nightButton = $('#toggles3d .btn[data-t="night"]');
    assert(nightButton, '缺少夜景开关');
    nightButton.click();
    try {
      assert(await waitFor(() => lighting().scenery.visible && lighting().scenery.night === 1, budget(3000)),
        '夜景下窗外景色未换成夜色：' + json(lighting().scenery));
    } finally {
      nightButton.click();
    }
    assert(await waitFor(() => lighting().scenery.night === 0, budget(3000)), '关闭夜景后窗外景色未回到白天');
    view3d().exitRoom({instant:true});
    try {
      assert(await waitFor(() => !view3d().roomViewing() && lighting()?.scenery && !lighting().scenery.visible, budget(4000)),
        '离开房间视角后窗外景色仍显示：' + json(lighting()?.scenery));
      assert(!view3d().fineDiagnostics().notes.some(note => note.includes('窗外景色')), '鸟瞰时状态条仍写窗外景色');
    } finally {
      await enterLiving();
    }
    assert(await waitFor(() => lighting().scenery.visible, budget(4000)), '回到客厅后窗外景色未恢复');
    return `客厅 ${scenery.cards} 张景色卡片，状态条注明示意；客厅补光增益 ${living.gain}，鸟瞰时景色隐藏`;
  }, slowCheck);

  await check('finePreview.clothStaysMatte', async () => {
    await setup();
    const cloth = applied(ids.otherSofa, 'upholstery');
    assert(cloth.length && cloth.every(item => item.specular < .5 && item.sheen > 0),
      '默认布面仍是高镜面材质：' + json(cloth.map(item => ({assetId:item.assetId, specular:item.specular, sheen:item.sheen}))));
    return `布面镜面强度 ${cloth[0].specular}，绒光 ${cloth[0].sheen}`;
  }, slowCheck);

  await check('finePreview.sofaFabricIsolatedAndUndoable', async () => {
    await setup();
    assert(store.state.appearance === undefined, '前置状态已有外观绑定：' + json(store.state.appearance));
    studio.select({kind:'furn', id:ids.sofa});
    const card = $(`#fAppearance[data-fid="${ids.sofa}"] [data-ap-body="slot:upholstery"] [data-ap-asset="velvet"]`);
    assert(card, '沙发材质面板缺少布面卡片');
    card.click();
    assert(json(store.state.appearance) === json({version:1, furnitureSlots:{[ids.sofa]:{upholstery:{assetId:'velvet'}}}}),
      '面板写入的外观不是唯一的沙发布面绑定：' + json(store.state.appearance));
    assert(await waitFor(() => applied(ids.sofa, 'upholstery').some(item => item.assetId === 'velvet' && item.source === 'explicit'), budget(3000)),
      '沙发布面未应用到 3D');
    const mine = new Set(applied(ids.sofa, 'upholstery').map(item => item.materialId));
    // In fine preview the other sofa keeps the automatic fabric, so only its upholstery is compared.
    const other = applied(ids.otherSofa, 'upholstery');
    assert(other.length && other.every(item => item.assetId !== 'velvet' && item.source === 'default' && !mine.has(item.materialId)),
      '同款另一张沙发也被换了布料：' + json(other));
    const builds = lighting().ao.builds;
    assert(studio.applyOps([{op:'moveFurniture', id:ids.table, dx:400}]).applied === 1, '茶几未移动');
    assert(await waitFor(() => lighting().ao.builds > builds && aoSettled(), budget(10000)), '移动茶几后接触阴影未重建：' + fineState());
    const moved = lighting().ao.builds;
    studio.undo();
    assert(store.getF(ids.table).cx === 7600 && store.state.appearance?.furnitureSlots?.[ids.sofa]?.upholstery?.assetId === 'velvet',
      '撤销移动没有恢复茶几，或丢失了沙发布面');
    assert(await waitFor(() => lighting().ao.builds > moved && aoSettled(), budget(10000)), '撤销后接触阴影停在计算中：' + fineState());
    assert(applied(ids.sofa, 'upholstery').some(item => item.assetId === 'velvet' && item.source === 'explicit'), '重建后沙发布面未重新应用');
    const appearance = json(store.state.appearance);
    assert(studio.applyOps([{op:'deleteFurniture', id:ids.sofa}]).applied === 1 && store.state.appearance === undefined,
      '删除沙发后仍留着它的布面绑定');
    studio.undo();
    assert(store.getF(ids.sofa) && json(store.state.appearance) === appearance, '撤销删除未恢复沙发及布面');
    return '只改了客厅沙发的布面，另一张同款沙发不变；移动茶几并撤销后布面保留，接触阴影随之重建；删除沙发同步移除布面';
  }, slowCheck);

  await check('finePreview.saveReopenAndSameCameraShot', async () => {
    await setup();
    const appearance = json(store.state.appearance), camera = json(view3d().viewInfo());
    const velvet = store.state.appearance?.furnitureSlots?.[ids.sofa]?.upholstery?.assetId;
    const saved = await projects.flushActiveProject();
    assert(json(saved?.schemes.find(scheme => scheme.id === saved.activeSchemeId)?.snapshot.state.appearance) === appearance,
      '保存的方案缺少外观');
    assert(await projects.openImportedProject(projects.projectSchemesJSON()), '无法重新打开项目');
    assert(json(store.state.appearance) === appearance, '重开后外观改变');
    await enterLiving();
    assert(await waitFor(() => aoSettled() && texturesSettled() &&
      (!velvet || applied(ids.sofa, 'upholstery').some(item => item.assetId === velvet)), budget(12000)), '重开后沙发布面或光影未恢复：' + fineState());
    assert(json(view3d().viewInfo()) === camera, '重开后客厅机位不同：' + json(view3d().viewInfo()));
    const shot = view3d().shotURL({scale:.25, clean:true, preserveView:true});
    assert(shot?.startsWith('data:image/png') && json(view3d().viewInfo()) === camera, '同机位截图失败或改变了机位');
    return '保存并重开后外观相同，客厅机位一致，截图不动机位';
  }, slowCheck);

  await check('finePreview.roomFloorFinishSyncsBudget', async () => {
    await setup();
    studio.select({kind:'room', id:'living'});
    const before = json(store.state.appearance), mat = store.state.rooms.living.mat;
    const card = $('#panel [data-ap-body="floor"] [data-ap-asset="walnut-floor"]');
    assert(card && mat === 'tile800', '房间面板缺少地面贴图，或客厅初始材料不是 800 地砖');
    card.click();
    assert(store.state.rooms.living.mat === 'walnut' && store.state.appearance.roomFloors?.living?.assetId === 'walnut-floor',
      '地面贴图未同步计价材料');
    assert(await waitFor(() => view3d().appearanceDiagnostics().applied.some(item =>
      item.kind === 'roomFloor' && item.target === 'living' && item.assetId === 'walnut-floor' && item.source === 'explicit'), budget(3000)),
    '客厅地面贴图未应用到 3D');
    studio.undo();
    assert(store.state.rooms.living.mat === mat && json(store.state.appearance) === before, '一次撤销未同时恢复地面贴图和计价材料');
    return '黑胡桃地板同步为胡桃木计价，一次撤销全部还原';
  }, slowCheck);

  await check('finePreview.schemeCopyKeepsAppearance', async () => {
    await setup();
    const appearance = json(store.state.appearance);
    assert(await projects.createScheme({from:'current', name:'精细预览副本'}), '无法复制方案');
    assert(json(store.state.appearance) === appearance, '复制的方案丢失外观');
    return '复制方案保留部位材质';
  }, slowCheck);

  await check('finePreview.aiTryOnPartialApply', async () => {
    await setup();
    const {assistant} = w.App;
    const changes = [
      {action:'replace', path:['state', 'appearance', 'furnitureSlots', ids.sofa, 'upholstery'], value:{assetId:'herringbone-wool'}},
      {action:'add', path:['state', 'appearance', 'furnitureSlots', ids.table, 'top'], value:{assetId:'walnut-veneer'}},
    ];
    const rows = assistant.appearanceProposal(store.PLAN, store.state, changes);
    const sofaRow = rows.findIndex(row => row.item?.target === ids.sofa);
    assert(rows.length === 2 && sofaRow >= 0 && rows.every(row => !row.error), '试搭清单行不正确：' + json(rows));
    const before = json(store.state.appearance), sofaBefore = store.state.appearance?.furnitureSlots?.[ids.sofa]?.upholstery?.assetId;
    const reply = {reply:'客厅试搭两项材质。', ops:[{op:'editScene', changes}]};
    const nativeFetch = w.fetch, online = assistant.chatState.online;
    w.fetch = (url, init) => String(url).includes('/api/chat')
      ? Promise.resolve(new w.Response(`data: ${json({type:'result', result:reply})}\n\n`, {headers:{'content-type':'text/event-stream'}}))
      : nativeFetch(url, init);
    assistant.chatState.online = true;
    try {
      // The send button stays disabled without a live AI service; Enter reaches the same send path.
      assistant.chatEls.in.value = '客厅暖一点，保留沙发尺寸';
      assistant.chatEls.in.dispatchEvent(new w.KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true}));
      assert(await waitFor(() => assistant.chatEls.msgs.querySelectorAll('.chat-tryon input[data-tryon-row]').length === 2, budget(8000)),
        'AI 回复没有显示逐项试搭清单：' + assistant.chatEls.msgs.textContent.slice(-160));
    } finally {
      w.fetch = nativeFetch;
      assistant.chatState.online = online;
    }
    const list = [...assistant.chatEls.msgs.querySelectorAll('.chat-tryon')].at(-1);
    const boxes = [...list.querySelectorAll('input[data-tryon-row]')];
    const preview = () => store.ui.appearancePreview?.furnitureSlots || {};
    assert(boxes.every(box => box.checked) && preview()[ids.sofa] && preview()[ids.table], '试搭默认未全选并预览');
    assert(json(store.state.appearance) === before, '预览写入了方案');
    const box = boxes.find(item => Number(item.dataset.tryonRow) === sofaRow);
    box.checked = false;
    box.dispatchEvent(new w.Event('change', {bubbles:true}));
    assert(!preview()[ids.sofa] && preview()[ids.table], '取消勾选后预览仍含沙发');
    const apply = list.nextElementSibling?.querySelector('.btn.primary');
    assert(apply && !apply.disabled, '缺少「应用所选」');
    apply.click();
    const slots = store.state.appearance?.furnitureSlots || {};
    assert(slots[ids.sofa]?.upholstery?.assetId === sofaBefore && slots[ids.table]?.top?.assetId === 'walnut-veneer' &&
      store.ui.appearancePreview === null, '部分应用写入了未勾选的项，或未清除预览');
    assert(await waitFor(() => applied(ids.table, 'top').some(item => item.assetId === 'walnut-veneer' && item.source === 'explicit'), budget(3000)),
      '应用的台面未显示在 3D');
    studio.undo();
    assert(json(store.state.appearance) === before, '一次撤销未还原 AI 试搭');
    return '两项试搭只应用勾选的茶几台面，预览清除，一次撤销还原';
  }, slowCheck);

  await check('finePreview.mainThreadFallback', async () => {
    await setup();
    // 没有 Worker（或 file:、Worker 启动失败）时回到主线程分片计算，结果字段语义不变。
    const nativeWorker = w.Worker;
    let dims = '';
    view3d().setFinePreview(false);
    w.Worker = undefined;
    try {
      view3d().setFinePreview(true);
      assert(await waitFor(() => view3d().fineDiagnostics().module === 'ready' && aoSettled(), budget(20000)),
        '主线程回退未完成接触阴影：' + fineState());
      const ao = lighting().ao;
      assert(ao.engine === 'main' && ao.fallback === 'unsupported' && ao.worker === false && ao.builds >= 1,
        '无 Worker 时未回退到主线程：' + json(ao));
      dims = ao.dims?.join('×') ?? '';
    } finally {
      w.Worker = nativeWorker;
      view3d().setFinePreview(false);
      view3d().setFinePreview(true);
    }
    return `无 Worker 时主线程计算 ${dims}，恢复后重新使用 Worker`;
  }, slowCheck);

  await check('finePreview.turnOffRestoresDesignView', async () => {
    try {
      if (view3d()?.finePreview()){
        $('#finePreview').click();
        assert(!view3d().finePreview() && view3d().fineDiagnostics().lighting === null && $('#fineStatus').hidden &&
          view3d().fineDiagnostics().pending === false, '关闭精细预览后光影模块未释放');
      }
    } finally {
      if (view3d()?.roomViewing()) view3d().exitRoom({instant:true});
      await io.setView('2d');
    }
    assert(!studio.is3D(), '未回到 2D');
    return '关闭后释放光影模块并回到 2D';
  });

  function after2(ao){
    return `${ao.dims?.join('×')}，${ao.ms} ms（主线程 ${ao.mainMs} ms）`;
  }
}
