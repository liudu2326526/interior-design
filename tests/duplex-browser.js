// Exercise the normal project preview, editor, storage, and 3D controls in the selftest iframe.
async function checkDuplexBrowser({w, studio, check, assert, waitFor}){
  const doc = w.document;
  const $ = selector => doc.querySelector(selector);
  const {projects, store, io} = w.App;
  const fixture = await (await fetch('./fixtures/duplex-sample.json')).json();
  const [lower, upper] = fixture.floors;
  const name = '复式验收 · 合成样本';
  const id = 'selftest-duplex-import';
  const now = Date.now();
  const chooseDuplexView = selector => {
    const control = $('#duplexFloorMenu');
    const summary = $('#duplexFloorSummary');
    assert(control && summary, '找不到楼层查看入口');
    if (selector !== '#duplexWholeView' && !control.open) summary.click();
    const option = $(selector);
    assert(option && !option.hidden && !option.disabled && option.getClientRects().length, '找不到可用的楼层查看选项');
    option.click();
  };
  const setFloor = async (floor, preview = false) => {
    if (preview){
      const control = $('#impFloorSelect');
      assert(control && [...control.options].some(option => option.value === floor.id), '预览未列出楼层 ' + floor.name);
      control.value = floor.id;
      control.dispatchEvent(new w.Event('change', {bubbles:true}));
      return;
    }
    chooseDuplexView('[data-duplex-floor-id="' + floor.id + '"]');
    assert(await waitFor(() => studio.getBuilding()?.activeFloorId === floor.id &&
      studio.getPlan().rooms.some(room => room.id === floor.plan.rooms[0].id), 3000), '楼层未成为编辑对象 ' + floor.name);
  };

  await check('duplex.recognitionPreviewCreatesOneProject', async () => {
    await io.setView('2d');
    const result = {plan:{...lower.plan,name},furniture:[],building:fixture,explanation:'上下层及楼梯已识别'};
    const row = {id, jobId:'import-selftest-duplex', name, phase:'done', result, createdAt:now, updatedAt:now};
    assert(await projects.putProject(row), '图纸任务未存入项目列表');
    projects.openProjects(id);
    $(`[data-project-id="${id}"] [data-project-action="preview"]`)?.click();
    try {
      assert(await waitFor(() => $('#impFloorSelect')?.value === 'lower', 3000), '复式识别任务没有显示楼层预览');
      await setFloor(upper, true);
      assert(await waitFor(() => $('#impReview [data-floor-void="living-void"]') &&
        $('#impReview [data-floor-stair="stair-1"]'), 3000), '识别预览未同时显示上空和楼梯');
      $('#impApply').click();
      assert(await waitFor(() => projects.activeProjectId === id && studio.getBuilding()?.floors.length === 2, 3000),
        '确认识别结果未在同一个项目中保存两层');
      assert(projects.getActiveProject().schemes.length === 1 &&
        projects.getActiveProject().baseline.building?.floors.length === 2, '项目底稿未保留两层');
    } finally { w.App.importer.impClose(); }
    return '项目列表预览两层，可核对挑空与楼梯，确认后保存为一个项目和一套方案';
  });

  await check('duplex.floorEditingAndFullProjectRoundTrip', async () => {
    assert(projects.activeProjectId === id, '复式识别项目未打开');
    const [lowerRoom] = lower.plan.rooms, [upperRoom] = upper.plan.rooms;
    const piece = {op:'addFurniture', id:'duplex-lower-seat', type:'chair', cx:6300, cy:2700, w:500, d:550};
    await setFloor(lower);
    assert($('#gRooms [data-room="lower-room"]') && !$('#gRooms [data-room="upper-room"]'), '2D 下层仍混入上层房间');
    assert(studio.applyOps([piece]).applied === 1, '下层编辑未生效');
    await setFloor(upper);
    assert($('#gRooms [data-room="upper-room"]') && !$('#gRooms [data-room="lower-room"]') &&
      $('[data-floor-void="living-void"]') && projects.activeProjectId === id, '2D 上层混层、缺少挑空或已切换项目');
    assert(!studio.getState().furniture.some(item => item.id === piece.id), '下层家具串入了上层');
    assert(studio.applyOps([{op:'setRoom', id:upperRoom.id, name:'已编辑的上层'}]).applied === 1, '上层房名未编辑');
    await setFloor(lower);
    assert(studio.getState().furniture.some(item => item.id === piece.id) &&
      studio.getState().rooms[lowerRoom.id].name === lowerRoom.name, '切回下层后编辑丢失或房名串层');
    await setFloor(upper);
    assert(studio.getState().rooms[upperRoom.id].name === '已编辑的上层', '切回上层后房名编辑丢失');
    await projects.flushActiveProject();

    const anchor = w.HTMLAnchorElement.prototype;
    const nativeClick = anchor.click;
    let download;
    anchor.click = function(){
      if (this.download.endsWith('.json')) download = w.fetch(this.href).then(response => response.json());
    };
    try { $('#exportProj').click(); }
    finally { anchor.click = nativeClick; }
    assert(download, '完整项目文件没有生成');
    const file = await download;
    const saved = file.schemes.find(scheme => scheme.id === file.activeSchemeId)?.snapshot;
    assert(file.baseline.building?.floors.length === 2 && saved?.building?.activeFloorId === 'upper' &&
      saved.building.floors.length === 2 && saved.building.stairs[0].id === 'stair-1', '完整项目备份未保留复式数据');
    assert(await projects.openImportedProject(file), '无法重新导入完整复式项目');
    assert(studio.getBuilding().activeFloorId === 'upper' && studio.getState().rooms[upperRoom.id].name === '已编辑的上层',
      '重开项目未恢复上层或该层编辑');
    await setFloor(lower);
    assert(studio.getState().furniture.some(item => item.id === piece.id), '重开项目丢失下层家具');
    return '2D 分层编辑互不影响，完整项目导出与重开保留上下层、楼梯和当前楼层';
  });

  await check('duplex.schemesCompareSameFloor', async () => {
    await setFloor(lower);
    const initial = projects.activeSchemeId;
    const copy = await projects.createScheme({from:'current',name:'复式同层对比副本'});
    assert(copy, '未能复制复式方案');
    await setFloor(upper);
    assert(studio.applyOps([{op:'setRoom',id:'upper-room',name:'仅修改副本上层'}]).applied === 1, '副本上层没有改动');
    assert(await projects.switchScheme(initial), '未能返回原方案');
    const before = JSON.stringify(studio.projectJSON());
    assert(studio.getBuilding().activeFloorId === lower.id &&
      projects.getActiveProject().schemes.find(scheme => scheme.id === copy.id)?.snapshot.building.activeFloorId === upper.id,
      '两套方案没有留在不同的当前楼层');

    $('#schemeCompare').click();
    const dialog = $('#schemeCompareDialog');
    assert(await waitFor(() => dialog.open, 3000), '方案对比未打开');
    try {
      const picker = $('#schemeCompareFloor'), a = $('#schemeComparePlanA'), b = $('#schemeComparePlanB');
      const bothShow = (room, absent) => [a,b].every(svg =>
        svg.querySelector('[data-room="' + room + '"]') && !svg.querySelector('[data-room="' + absent + '"]'));
      assert(picker?.value === lower.id && bothShow('lower-room','upper-room') &&
        $('#schemeCompareDifferences').textContent.includes('布置相同'), '对比没有按同一下层开场');
      picker.value = upper.id;
      picker.dispatchEvent(new w.Event('change',{bubbles:true}));
      assert(bothShow('upper-room','lower-room') && [a,b].every(svg => svg.querySelector('[data-floor-void="living-void"]')) &&
        b.textContent.includes('仅修改副本上层') && $('#schemeCompareDifferences').textContent.includes('房间与地面'),
      '上层的平面、挑空和差异没有按同一楼层展示');
      assert(a.getAttribute('viewBox') === b.getAttribute('viewBox'), '同层方案没有保持相同缩放范围');
    } finally { dialog.close(); }
    assert(projects.activeSchemeId === initial && JSON.stringify(studio.projectJSON()) === before,
      '切换对比楼层修改了原来的编辑范围或方案');
    return '显示同一楼层的原方案和副本，切到上层后才显示真实差异，编辑中的方案不变';
  });

  await check('duplex.floorScopedPrintAndCadExport', async () => {
    const anchors = w.HTMLAnchorElement.prototype, click = anchors.click, fetch = w.fetch, print = w.print;
    const captions = [], cadNames = [], cadPlans = [];
    anchors.click = function(){ if (this.download.endsWith('.dwg')) cadNames.push(this.download); };
    w.print = () => captions.push($('#print-report .print-heading').textContent);
    w.fetch = (url, options) => {
      if (!String(url).endsWith('/api/export/dwg')) return fetch.call(w,url,options);
      cadPlans.push(JSON.parse(options.body).plan);
      return Promise.resolve(new w.Response('AC1015'));
    };
    try {
      for (const floor of [lower,upper]){
        await setFloor(floor);
        $('#exportPrint').click();
        w.dispatchEvent(new w.Event('afterprint'));
        await $('#exportDwg').onclick();
      }
    } finally {
      anchors.click = click;
      w.print = print;
      w.fetch = fetch;
      await setFloor(lower);
    }
    assert(captions.length === 2 && captions[0].includes(lower.name) && captions[1].includes(upper.name) &&
      captions[1].includes('+3.200 m'), '打印页眉没有区分上下层及标高');
    assert(cadPlans.map(plan => plan.rooms[0].id).join(',') === 'lower-room,upper-room' &&
      cadNames.length === 2 && cadNames[0].includes(lower.name) && cadNames[1].includes(upper.name),
    'CAD 导出内容或文件名没有按当前楼层区分');
    return '上下层有各自的打印页眉和标高，CAD 导出内容及文件名与当前楼层一致';
  });

  await check('duplex.3dDisplayScopeRefitsCameraWithoutEditing', async () => {
    await io.setView('2d');
    await setFloor(lower);
    const summary = $('#duplexFloorSummary');
    assert(summary.textContent.includes(lower.name), '2D 查看入口未标明当前楼层');
    if (!$('#duplexFloorMenu').open) summary.click();
    assert(!$('#duplexWholeView').getClientRects().length, '2D 展开了 3D 整体查看选项');
    summary.click();

    const design = projects.sceneSignature(studio.projectJSON());
    await io.setView('3d');
    const {view3d} = w.App;
    const visibleFloors = inspections => inspections?.floors.filter(floor => floor.visible).map(floor => floor.id).join(',');
    const fit = async (mode, expected) => {
      assert(await waitFor(() => {
        const inspections = view3d.duplexInspection();
        return inspections?.displayMode === mode && visibleFloors(inspections) === expected && !view3d.flying();
      }, 6000), '3D 显示范围错误：' + JSON.stringify(view3d.duplexInspection()));
      const {position, target} = view3d.viewInfo();
      const height = position.y - target.y, horizontal = Math.hypot(position.x - target.x,position.z - target.z);
      const sceneWidth = Math.max(studio.getPlan().bounds.w,studio.getPlan().bounds.h) / 1000;
      const distance = Math.hypot(horizontal,height);
      assert(Number.isFinite(distance) && height > horizontal*.18 && distance > sceneWidth*.45 && distance < sceneWidth*4,
        '切换后 3D 鸟瞰贴地或缩放异常：' + JSON.stringify(view3d.viewInfo()));
    };
    try {
      chooseDuplexView('#duplexWholeView');
      await fit('building', 'lower,upper');
      assert($('#duplexWholeView').getAttribute('aria-pressed') === 'true', '整体查看选项没有呈现选中状态');
      // A user can orbit low before changing floor. Reframing must restore a useful diagonal camera.
      view3d.flyToWorld(1900,2700,1500,5500,2700,1500);
      assert(await waitFor(() => !view3d.flying(), 3000), '预置水平机位未完成');
      await setFloor(upper);
      await fit('floor','upper');
      const single = view3d.duplexInspection();
      assert(summary.textContent.includes(upper.name) && $('#duplexWholeView').getAttribute('aria-pressed') === 'false' &&
        single.stairs[0].visibleTreadCount > 0 && single.stairs[0].visibleTreadCount < single.stairs[0].treadCount &&
        single.floors.every(floor => floor.visibleSeamParts === 0), '单层查看没有明确标出上层，或仍绘制整栋楼梯和接缝');
      await setFloor(lower);
      await fit('floor','lower');
      chooseDuplexView('#duplexWholeView');
      await fit('building','lower,upper');
      assert(projects.sceneSignature(studio.projectJSON()) === design, '切换 3D 查看范围修改了方案数据');
    } finally { await io.setView('2d'); }
    assert(studio.getBuilding().activeFloorId === lower.id && $('#gRooms [data-room="lower-room"]') &&
      !$('#gRooms [data-room="upper-room"]'), '从整体视图返回后 2D 编辑范围错误');
    return '上下层与整体显式切换，水平机位后自动恢复合适的鸟瞰，方案及 2D 编辑范围保持';
  });

  await check('duplex.3dAssemblyVoidsAndBidirectionalStairs', async () => {
    await setFloor(lower);
    await io.setView('3d');
    const {view3d} = w.App;
    chooseDuplexView('#duplexWholeView');
    const key = (type,code) => doc.body.dispatchEvent(new w.KeyboardEvent(type,{code,bubbles:true}));
    const roundTrip = (code, until) => {
      key('keydown','ShiftLeft');
      key('keydown',code);
      return waitFor(until, 20000, 30).finally(() => {
        key('keyup',code);
        key('keyup','ShiftLeft');
      });
    };
    try {
      assert(await waitFor(() => view3d?.duplexInspection?.().floors.length === 2, 6500), '3D 未加载两层');
      const inspect = (x,y) => view3d.duplexInspection(x,y);
      const living = inspect(2100,1900), landing = inspect(6200,4500), stairHole = inspect(3100,4500);
      const byFloor = (value, id) => value.floors.find(floor => floor.id === id);
      assert(Math.abs(byFloor(landing,'upper').worldY - byFloor(landing,'lower').worldY - 3.2) < .02,
        '3D 楼层高差与识别标高不一致');
      assert(byFloor(living,'lower').slabAtPoint !== null && byFloor(living,'upper').slabAtPoint === null &&
        byFloor(living,'lower').ceilingAtPoint === null && byFloor(landing,'upper').slabAtPoint !== null &&
        byFloor(stairHole,'upper').slabAtPoint === null,
      '实际 3D 楼板、天花或挑空射线结果有误：' + JSON.stringify({living,landing,stairHole}));
      assert(byFloor(landing,'upper').slabTopFinish === 'floor' && byFloor(landing,'upper').slabBottomFinish === 'structure' &&
        byFloor(living,'upper').slabBottomAtPoint === null && byFloor(stairHole,'upper').slabBottomAtPoint === null,
      '楼面饰面、楼板底面或洞口剖面有误：' + JSON.stringify({living,landing,stairHole}));
      const change={action:'replace',path:['state','ceiling','baseHeight'],value:3100};
      assert(studio.applyOps([{op:'editScene',changes:[change]}]).applied === 1, '无法设置下层原顶标高');
      try {
        const section=inspect(6200,4500), top=byFloor(section,'upper'), bottom=byFloor(section,'lower');
        assert(Math.abs(bottom.ceilingAtPoint-3.1) < .001 && top.slabBottomAtPoint > bottom.ceilingAtPoint &&
          Math.abs(top.slabAtPoint-3.2) < .001, '楼板盖住下层天花或移动了二层完成面：' + JSON.stringify(section));
      } finally { studio.undo(); }
      const wall = byFloor(inspect(120,600),'upper');
      const curvedWall = byFloor(inspect(7661.4,561.4),'upper');
      assert(wall.seamAtPoint !== null && Math.abs(wall.seamAtPoint - wall.worldY) < .02 &&
        curvedWall.seamAtPoint !== null && Math.abs(curvedWall.seamAtPoint - curvedWall.worldY) < .02 &&
        byFloor(living,'upper').seamAtPoint === null && byFloor(stairHole,'upper').seamAtPoint === null,
      '叠层直墙或弧墙接缝未闭合，或填入了开口：' + JSON.stringify({wall,curvedWall,living,stairHole}));
      const stair = landing.stairs.find(item => item.id === 'stair-1');
      assert(stair?.treadCount > 1 && stair.minElevation > 0 && stair.minElevation < 250 && stair.maxElevation === 3200,
        '楼梯踏步未连接上下层标高');

      // Use the real walking controls with a deterministic standing point and the supported touch fallback.
      await setFloor(lower);
      assert(inspect().displayMode === 'floor', '漫游出发前未切单层查看');
      const [start, bend] = fixture.stairs[0].path;
      store.state.walk.recent = [{x:start[0],y:start[1]-130,height:1.55,yaw:0,pitch:0,roomId:null}];
      $('#modes3d [data-mode="walk"]').click();
      assert(view3d.walking() && inspect().walking?.floorId === 'lower' && inspect().displayMode === 'building',
        '从下层单层视图启动漫游后未自动显示完整楼梯');
      const coarse = w.App.core.COARSE;
      try { w.App.core.COARSE = true; $('#walkStart').click(); }
      finally { w.App.core.COARSE = coarse; }
      const move = async (key, reached, feedback) => {
        assert(await roundTrip(key, () => reached(inspect().walking)),
          feedback + '：' + JSON.stringify(inspect().walking));
      };
      // Turn inside the landing width rather than hitting its centerline exactly.
      await move('KeyS', pose => pose?.stairId === 'stair-1' && pose.y >= bend[1]-85 && pose.elevation > 400,
        '未走到楼梯的下段转角');
      await move('KeyD', pose => pose?.floorId === 'upper' && !pose.stairId, '从转角前进未走到上层');
      await move('KeyA', pose => pose?.stairId === 'stair-1' && pose.x <= bend[0]+85 && pose.elevation < 1000,
        '从上层未走回梯段转角');
      await move('KeyW', pose => pose?.floorId === 'lower' && !pose.stairId, '从转角未回到下层');
      $('#modes3d [data-mode="orbit"]').click();
      assert(await waitFor(() => !view3d.walking() && inspect().displayMode === 'floor',3000),
        '退出漫游没有恢复之前的单层查看范围');
    } finally { await io.setView('2d'); }
    return '实际 3D 楼面高差 3.20 m，挑空和楼梯洞口无遮挡，上下层可以往返漫游';
  });

  await check('duplex.3dCoveredVoidAndPassiveCeilingLights', async () => {
    const building=w.structuredClone(fixture);
    const [lowerFloor,upperFloor]=building.floors;
    lowerFloor.plan.rooms[0].at=[2400,2000];
    upperFloor.voids[0].name='客厅挑空区';
    upperFloor.plan.walls.push([3800,800,3900,3000,'n']);
    upperFloor.plan.rooms[0].poly=[
      [240,240],[7760,240],[7760,5760],[240,5760],
      [240,5100],[5200,5100],[5200,3850],[240,3850],
      [240,3000],[3900,3000],[3900,800],[240,800],
    ];
    upperFloor.voids.push({id:'open-court',name:'露天天井',poly:[[300,1250],[720,1250],[720,2550],[300,2550]]});
    upperFloor.voids.push({id:'sky-court',name:'Open-to-sky courtyard',poly:[[950,950],[1450,950],[1450,1500],[950,1500]]});
    assert(await projects.openNewProject({version:2,plan:lowerFloor.plan,state:lowerFloor.state,building}), '无法打开挑空顶面测试项目');
    await io.setView('3d');
    const {view3d}=w.App;
    const night=$('#toggles3d [data-t="night"]');
    try {
      await setFloor(upper);
      chooseDuplexView('#duplexWholeView');
      assert(await waitFor(() => !view3d.flying(), 4000), '无法适应整栋视图');
      const inspect=(x,y,id)=>view3d.duplexInspection(x,y).floors.find(floor=>floor.id===id);
      const upperRoof=inspect(2100,1900,'upper'), openCourt=inspect(450,1800,'upper');
      assert(upperRoof.slabAtPoint===null && inspect(2100,1900,'lower').ceilingAtPoint===null &&
        Math.abs(upperRoof.enclosureAtPoint-2.8)<.001 && upperRoof.enclosureSource==='estimated' &&
        openCourt.enclosureAtPoint===null && openCourt.ceilingAtPoint===null,
      '室内挑空未在顶层封顶、夹层被填实或露天天井被封闭：' + JSON.stringify({upperRoof,openCourt}));
      assert(Math.abs(inspect(3850,1800,'upper').enclosureAtPoint-2.8)<.001, '挑空顶面与相邻墙体之间留有缝隙');
      assert(inspect(1200,1200,'upper').enclosureAtPoint===null, '封顶覆盖了挑空内明确标示为露天的区域');
      const stairRoof=inspect(3100,4500,'upper');
      assert(stairRoof.slabAtPoint===null && Math.abs(stairRoof.enclosureAtPoint-2.8)<.001,
        '梯段穿过洞口但端点在洞外时，楼梯洞缺少最高顶面');
      assert(view3d.lightingDiagnostics().sources.some(site=>site.implicit && site.roomId==='lower-room' &&
        site.floorId==='upper' && site.elevation>5900), '无设计的挑空预览灯未挂在实际顶面');

      await setFloor(lower);
      const lamp={id:'lower-test-light',type:'downlight',name:'下层测试筒灯',cx:6200,cy:4500,w:90,d:90,rot:0,ceiling:{roomId:'lower-room'}};
      const change={action:'add',path:['state','furniture','-'],value:lamp};
      assert(studio.applyOps([{op:'editScene',changes:[change]}]).applied===1, '无法设置下层实际灯具');
      const isLamp=site=>site.fixtureId===lamp.id && site.floorId==='lower';
      const activeLight=view3d.lightingDiagnostics().sources.find(isLamp);
      await setFloor(upper);
      chooseDuplexView('#duplexWholeView');
      assert(await waitFor(() => !view3d.flying(), 4000), '无法适应整栋视图');
      if (!view3d.lightingDiagnostics().night) night.click();
      const passiveLight=view3d.lightingDiagnostics().assigned.find(isLamp);
      assert(activeLight && passiveLight && Math.abs(activeLight.elevation-passiveLight.elevation)<.1,
        '上层编辑时下层灯消失，或灯源没有沿用原标高');
      assert(!view3d.lightingDiagnostics().sources.some(site=>site.implicit && site.roomId==='lower-room'),
        '已布灯的下层房间重复生成了预览灯');
      await setFloor(upper);
      assert(!view3d.lightingDiagnostics().assigned.some(isLamp), '仅看上层时下层灯仍在照明');
    } finally {
      if (view3d.lightingDiagnostics().night) night.click();
      await io.setView('2d');
    }
    return '室内挑空的最高处有顶、层间洞口照常留空，露天天井与单层照明范围正确';
  });
}
