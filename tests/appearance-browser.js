// 弧墙墙面饰面（spec 2026-12-14 §5）：房间面板能列出半径小、采样段短于 100 mm 的弧墙，
// 饰面只写到朝向本房间的一侧；用 editScene 反向描述弧墙后左右互换，wallSide 与 3D 的分侧随之改变，
// 撤销能还原。只走公开接口和面板按钮，结束时撤回到进入前的方案。
async function checkAppearanceBrowser({w, studio, check, assert, waitFor}){
  const doc = w.document;

  const pointInPoly = ([x, y], poly) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++){
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };

  await check('appearance.arcWallFacesSwapOnReversal', async () => {
    const {store, io, placement, appearanceUI} = w.App, S = studio;
    const view3d = () => w.App.view3d;
    const original = JSON.stringify(S.projectJSON());
    const undoDepth = store.undoStack.length, redo = [...store.redoStack];
    // 弦长 2000、90° 的弧墙：半径约 1414 mm，房间轮廓的弧形采样段约 74 mm（修复前整段被丢弃）。
    const arc = {from:[0,0], to:[2000,0], sweep:90, thickness:180, kind:'n', height:2700};
    const room = {id:'curved', name:'弧形测试房', poly:[[0,0],[2000,0],[2000,2000],[0,2000]], arcs:[{edge:0, sweep:90}], mat:'wood'};
    const plan = {name:'弧墙饰面', walls:[[0,2000,2000,2180,'e'], [-180,0,0,2000,'e'], [2000,0,2180,2000,'e'], arc],
      wins:[], doors:[], slides:[], rooms:[room]};
    // 圆心 (1000,1000) 在房间内，弧向 -y 凸出；(1000,-300) 位于弧墙内侧、朝房间一侧。
    const roomSide = [1000, -300];
    const faces = () => {
      const mountId = store.PLAN.wallMountIds?.w3;
      return mountId ? store.state.appearance?.wallFaces?.[mountId] : undefined;
    };
    const wallRecords = () => {
      const mountId = store.PLAN.wallMountIds?.w3;
      return view3d().appearanceDiagnostics().applied.filter(r => r.kind === 'wallFace' && r.target === mountId && !r.floorId);
    };
    const outline = () => store.ROOMS.find(r => r.id === 'curved').poly;
    // 3D 分侧：只有指定一侧带饰面，且该侧三角形面外的取样点落在房间里、wallSide 与侧别一致。
    const sideIn3d = slot => {
      const records = wallRecords();
      const hit = records.find(r => r.slot === slot && r.source === 'explicit');
      return records.length === 1 && hit && hit.triangles > 0 && Array.isArray(hit.probeMm) &&
        pointInPoly(hit.probeMm, outline()) && placement.wallSide('w3', ...hit.probeMm) === (slot === 'right' ? 1 : -1);
    };
    const describe3d = () => JSON.stringify(wallRecords().map(r => ({slot:r.slot, source:r.source, triangles:r.triangles, probeMm:r.probeMm})));

    assert(S.applyPlan(plan, {freshState:true, clearFurniture:true}).ok, '弧墙底图未载入');
    try {
      assert(placement.wallSide('w3', ...roomSide) === 1, '弧墙朝房间一侧应为 right（+1）');
      const listed = appearanceUI.roomWallFaces('curved');
      assert(listed.some(face => face.wallKey === 'w3' && face.side === 'right'),
        '房间面板漏掉了弧墙：' + JSON.stringify(listed));
      assert(!listed.some(face => face.wallKey === 'w3' && face.side === 'left'), '弧墙外侧不应算作本房间的墙面');

      S.select({kind:'room', id:'curved'});
      const card = doc.querySelector('#panel [data-ap-body="wall"] [data-ap-asset="grey-plaster"]');
      assert(card, '房间面板缺少墙面饰面选项');
      card.click();
      assert(store.PLAN.wallMountIds?.w3, '应用饰面时未给弧墙分配持久墙标识');
      assert(faces()?.right?.assetId === 'grey-plaster' && !faces().left, '饰面未写到弧墙朝房间的一侧：' + JSON.stringify(faces()));

      await io.setView('3d');
      assert(S.is3D(), '3D 场景未启动');
      assert(await waitFor(() => sideIn3d('right'), 8000, 50), '3D 弧墙未在朝房间一侧（right）应用饰面：' + describe3d());

      const reversed = {...arc, from:arc.to, to:arc.from, sweep:-arc.sweep};
      const result = S.applyOps([{op:'editScene', changes:[{action:'replace', path:['plan','walls',3], value:reversed}]}]);
      assert(result.applied === 1, '反向描述未应用：' + (result.errors || []).join('；'));
      assert(faces()?.left?.assetId === 'grey-plaster' && !faces().right, '反向后左右未互换：' + JSON.stringify(faces()));
      assert(placement.wallSide('w3', ...roomSide) === -1, '反向后朝房间一侧应为 left（-1）');
      assert(appearanceUI.roomWallFaces('curved').some(face => face.wallKey === 'w3' && face.side === 'left'), '反向后面板未改列左侧');
      assert(await waitFor(() => sideIn3d('left'), 8000, 50), '3D 未随反向改为 left：' + describe3d());

      S.undo();
      assert(faces()?.right?.assetId === 'grey-plaster' && !faces().left, '撤销未恢复 right：' + JSON.stringify(faces()));
      assert(await waitFor(() => sideIn3d('right'), 8000, 50), '撤销后 3D 未恢复 right：' + describe3d());
    } finally {
      if (S.is3D()) await io.setView('2d');
      while (store.undoStack.length > undoDepth) S.undo();
      store.redoStack.splice(0, store.redoStack.length, ...redo);
      S.renderAll();
    }
    const now = S.projectJSON(), before = JSON.parse(original);
    const changed = [...new Set([...Object.keys(before), ...Object.keys(now)])].flatMap(part =>
      [...new Set([...Object.keys(before[part] || {}), ...Object.keys(now[part] || {})])]
        .filter(key => JSON.stringify(before[part]?.[key]) !== JSON.stringify(now[part]?.[key])).map(key => part + '.' + key));
    assert(!changed.length, '撤销未恢复原方案：' + changed.join(', '));
    return '短采样段弧墙进入面板，饰面只上朝房间一侧，反向描述后左右、wallSide 与 3D 分侧一起互换，可撤销';
  });
}
