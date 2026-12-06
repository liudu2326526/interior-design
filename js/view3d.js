/* Three.js 场景、相机和室内交互。
 * 依赖 App.core、App.store、App.geom、App.plan、App.draw2d、App.interact、App.assistant、App.view3dModels。
 */
globalThis.App.initializeView3d = async function(){
  'use strict';
  const App = globalThis.App;
  // 外置经典脚本支持 file://。首次打开 3D 时才按 importmap 加载 Three.js。
  const [THREE, {OrbitControls}, {PointerLockControls}, {RoundedBoxGeometry}, {RoomEnvironment}, {CSS2DRenderer, CSS2DObject}] = await Promise.all([
    import('three'),
    import('three/addons/controls/OrbitControls.js'),
    import('three/addons/controls/PointerLockControls.js'),
    import('three/addons/geometries/RoundedBoxGeometry.js'),
    import('three/addons/environments/RoomEnvironment.js'),
    import('three/addons/renderers/CSS2DRenderer.js'),
  ]);

  /* ============================================================
   *  3D 场景（three.js）—— 与 2D 共用 state / ui，切换时带过渡动画：
   *  2D → 3D：3D 相机先以正俯视对齐当前 2D 视口（比例、位置一致），
   *           交叉淡入后镜头倾斜环绕、墙体从地面升起、家具随后立起；
   *  3D → 2D：反向——家具收起、墙体下沉、镜头回到正俯视并淡出到平面图。
   * ============================================================ */

  const stage = App.core.$('#stage'), host = App.core.$('#view3d');
  const FULL_WALL_MODE = 2.8, FOV = 45;   // 全高按钮的值；实际顶面标高来自项目
  const ceilingModel = App.ceilingModel;
  const duplex3d = globalThis.InteriorDuplex3d;
  const slabThickness = .16;  // Display thickness when the drawing has no structural slab detail.
  let building, buildFloorContext, walkingSurface;
  let duplexMode = 'building';
  const renderedFloors = new Map();
  let stackedFloors, connectedStairs;
  const buildingFloor = id => building?.floors.find(floor => floor.id === id);
  const activeBuildingFloor = () => buildingFloor(building?.activeFloorId);
  const duplexDisplayMode = () => opt.mode === 'walk' ? 'building' : duplexMode;
  let ceilingSnapshot;
  const mountedFixtures=new Map();
  const isCeilingFurniture=f=>Boolean(f && App.ceilingFurniture?.is(f));
  const ceiling = () => ceilingSnapshot ?? App.store.ui.ceilingPreview ?? App.store.state.ceiling;
  const ceilingY = id => ceilingModel.baseHeight(ceiling(),id) / 1000;
  // 世界原点跟着方案范围中心走，换户型时 2D / 3D 坐标系仍然对齐
  const PC = () => App.store.PLAN ? {x: App.store.PLAN.bounds.x + App.store.PLAN.bounds.w/2, y: App.store.PLAN.bounds.y + App.store.PLAN.bounds.h/2} : {x:6000, y:5300};
  const wx = x => (x - PC().x) / 1000, wz = y => (y - PC().y) / 1000, M = v => v / 1000;
  const SW = () => stage.clientWidth, SH = () => stage.clientHeight;
  const opt = {cut:2.8, furn:true, labels:true, night:false, hour:10, mode:'orbit', transparency:0,
    ceiling:null, mepDevices:false, mepRuns:false};
  const layoutWorkspace = () => App.store.ui.mode === 'plan';
  const ceilingWorkspace = () => App.store.ui.mode === 'ceiling';
  const mepWorkspace = () => App.store.ui.mode === 'mep';
  const ordinaryFurnitureVisible = () => layoutWorkspace() && opt.furn;
  const mountedFurnitureVisible = () => ceilingWorkspace() || ordinaryFurnitureVisible();
  let ceilingWorkspaceLayer = null;
  let mepWorkspaceTransparency = null;
  let mepWorkspaceDevices = true;
  const mepLayerVisible = layer => !mepWorkspace() ? opt[layer] : layer === 'mepRuns'
    ? App.mepEditor?.runsVisible() ?? true : mepWorkspaceDevices;

  let inited = false, active = false, raf = 0, anim = null, fly = null, wholeView = null;
  let renderer, labelRenderer, scene, camera, orbit, walkCtl, hemi, sun, ground, glassMat, wallMat, capMat, frameMat;
  let archFloor, archUp, furnG, labelG, lampG, ceilingG, mepG, colliders = [], selKey = null, selHelper = null;
  let attachedBays = [];
  let sigArch = '', sigFurn = '', sigLabels = '', sigMep = '', syncedWorkspace, grow = 1, furnGrow = 1;
  const xrayMats = new Map(), xrayMeshes = new Map();
  const mepGroups = new Map();
  let mepCircuit = null, captureView = false, archBuilds = 0;
  const doors = [], keys = {};
  let doorPlanRev = -1;
  const WALK_DOOR_REACH=.9;

  /* ======================= 初始化 ======================= */
  function init(){
    if (inited) return;
    renderer = new THREE.WebGLRenderer({antialias:true, preserveDrawingBuffer:true});
    clipDefault = renderer.clippingPlanes ?? null;      // 室内裁切退出时恢复到该值（r160 为 null）
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(SW(), SH());
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
    host.prepend(renderer.domElement);
    labelRenderer = new CSS2DRenderer();
    labelRenderer.setSize(SW(), SH());
    Object.assign(labelRenderer.domElement.style, {position:'absolute', inset:'0', pointerEvents:'none'});
    host.appendChild(labelRenderer.domElement);

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(FOV, SW()/SH(), .05, 300);
    orbit = new OrbitControls(camera, renderer.domElement);
    orbit.enableDamping = true; orbit.maxPolarAngle = Math.PI*.495; orbit.minDistance = 1.5; orbit.maxDistance = 45;
    orbit.addEventListener('start', () => { wholeView = null; });
    walkCtl = new PointerLockControls(camera, document.body);
    walkCtl.pointerSpeed = 0;
    walkCtl.addEventListener('lock', () => {
      resetWalkLook();
      App.core.$('#walkOverlay').style.display = 'none'; App.core.$('#cross').style.display = 'block';
    });
    walkCtl.addEventListener('unlock', () => {
      clearWalkKeys();
      if (opt.mode !== 'walk') return;
      App.core.$('#walkOverlay').style.display = 'flex'; App.core.$('#cross').style.display = 'none';
    });
    document.addEventListener('mousemove', e => {
      if (!active || opt.mode !== 'walk' || !walkCtl.isLocked) return;
      const dx = e.movementX || e.mozMovementX || e.webkitMovementX || 0;
      const dy = e.movementY || e.mozMovementY || e.webkitMovementY || 0;
      lookBy(dx,dy,-.002,Math.PI/2);
    });

    hemi = new THREE.HemisphereLight(0xfffcf7, 0xf0efeb, 2.1);
    sun = new THREE.DirectionalLight(0xfff1dd, 2.6);
    sun.castShadow = true; sun.shadow.mapSize.setScalar(App.core.COARSE ? 2048 : 4096);   // 平板 GPU 用小一点的阴影贴图
    Object.assign(sun.shadow.camera, {left:-11, right:11, top:11, bottom:-11, near:1, far:60});
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
    ground = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), new THREE.MeshStandardMaterial({color:0xf2eee7, roughness:1}));
    ground.rotation.x = -Math.PI/2; ground.position.y = -0.015; ground.receiveShadow = true;
    scene.add(hemi, sun, sun.target, ground);

    const pm = new THREE.PMREMGenerator(renderer); envTex = pm.fromScene(new RoomEnvironment(), .04).texture; pm.dispose();
    glassMat = new THREE.MeshPhysicalMaterial({color:0xcfe6ef, roughness:.05, transparent:true, opacity:.28, depthWrite:false, side:THREE.DoubleSide});
    wallMat = mat('#ffffff', {roughness:.93}, 'wall'); capMat = mat('#34312d', {roughness:.9}, 'wall');
    frameMat = mat('#5d6166', {roughness:.5, metalness:.4});

    archFloor = new THREE.Group(); archUp = new THREE.Group(); furnG = new THREE.Group(); labelG = new THREE.Group();
    lampG = new THREE.Group(); ceilingG = new THREE.Group(); mepG = new THREE.Group();
    mepG.visible = false;
    stackedFloors = new THREE.Group(); connectedStairs = new THREE.Group();
    scene.add(archFloor, archUp, furnG, labelG, lampG, ceilingG, mepG, stackedFloors, connectedStairs);

    const cv = renderer.domElement; let downAt = null, look = null;
    cv.addEventListener('pointerdown', e => {
      if (e.isPrimary) downAt = {id:e.pointerId,x:e.clientX,y:e.clientY};
      App.panel.closeDrawers();
      if (touchWalk && !look && e.isPrimary && e.button === 0){ look = {id:e.pointerId, x:e.clientX, y:e.clientY}; cv.setPointerCapture(e.pointerId); }
    });
    cv.addEventListener('pointermove', e => {
      if (downAt?.id === e.pointerId && Math.hypot(e.clientX-downAt.x,e.clientY-downAt.y) > App.core.TAP) downAt = null;
      if (!touchWalk || !look || e.pointerId !== look.id) return;
      lookBy(e.clientX - look.x, e.clientY - look.y); look.x = e.clientX; look.y = e.clientY;
    });
    cv.addEventListener('pointercancel', e => {
      if (look?.id === e.pointerId) look = null;
      if (downAt?.id === e.pointerId) downAt = null;
    });

    // 沿首次命中的标高拖动家具；顶装件继续沿可见安装面移动。
    // 在父元素上用捕获阶段监听，赶在 OrbitControls 之前关掉它，避免同时旋转镜头
    let fdrag = null;
    function showFurnitureDrag(furniture){
      const byId = new Map(furniture.map(item => [item.id,item]));
      for (const model of furnG.children){
        const item = byId.get(model.userData.fid);
        if (!item) continue;
        model.position.set(wx(item.cx),M(App.placement.elevation(item).base),wz(item.cy));
        model.rotation.y = -item.rot*Math.PI/180;
      }
    }
    function previewFurnitureDrag(drag, f, point){
      const state = App.store.state, current = state.furniture;
      const furniture = current.map(item => ({...item}));
      const candidate = furniture.find(item => item.id === f.id);
      if (f.placement) candidate.placement = {...f.placement};
      const [cx,cy] = App.interact.snapMove(f,point.x-drag.ox,point.y-drag.oy);
      App.placement.move(candidate,cx,cy);
      App.placement.resolveAll({...state,furniture});
      // The shared validation reads the active store. Restore it before returning from the pointer event.
      state.furniture = furniture;
      try {
        drag.conflict = App.interact.furnitureConflict(current,[f.id]);
        drag.supportProblem = App.interact.furnitureSupportProblem(current,[f.id]);
        const blocked = drag.conflict || drag.supportProblem;
        selHelper?.material.color.setHex(blocked || App.interact.layoutCollisions(candidate).wall ? 0x9c3630 : 0xb5653a);
        if (blocked) return;
        drag.preview = furniture;
        drag.moved = true;
      } finally {
        state.furniture = current;
      }
      showFurnitureDrag(furniture);
    }
    host.addEventListener('pointerdown', e => {
      if (e.target !== cv || !e.isPrimary || anim || opt.mode !== 'orbit' || App.store.ui.sel?.kind !== 'furn' || App.furniturePlacementUI?.activePick()) return;
      const h=pick(e,true)?.furnitureHits?.find(hit=>hit.fid===App.store.ui.sel.id);
      const f=h && App.store.getF(h.fid);
      const mounted=isCeilingFurniture(f);
      const g=f && (mounted ? ceilingAt(e.clientX,e.clientY) : dragAt(e.clientX,e.clientY,h.pickY));
      if (!g) return;
      fdrag = {id:f.id, mounted, pickY:h.pickY, orbitEnabled:orbit.enabled, pid:e.pointerId, sx:e.clientX, sy:e.clientY,
        ox:g.x-f.cx, oy:g.y-f.cy, before:App.store.snap(), revision:App.store.revision, moved:false};
      orbit.enabled = false; fly = null; cv.setPointerCapture(e.pointerId);
    }, true);
    cv.addEventListener('pointermove', e => {
      if (!fdrag || e.pointerId !== fdrag.pid) return;
      if (fdrag.revision !== App.store.revision){ endF(e); return; }
      if (!fdrag.attempted && Math.hypot(e.clientX - fdrag.sx, e.clientY - fdrag.sy) < App.core.TAP) return;
      fdrag.attempted = true;
      const f = App.store.getF(fdrag.id);
      const g=fdrag.mounted ? ceilingAt(e.clientX,e.clientY) : dragAt(e.clientX,e.clientY,fdrag.pickY);
      if (!f || !g) return;
      if (fdrag.mounted){
        const proposed=App.ceilingFurniture.placeEdited({...f,cx:g.x-fdrag.ox,cy:g.y-fdrag.oy,
          ceiling:{...f.ceiling,roomId:g.roomId}}, {snap:true});
        if (!proposed) return;
        const def=App.plan.roomDef(proposed.ceiling.roomId), mounting=App.ceilingFurniture.toFixture(proposed);
        const height=ceilingModel.fixtureHeight(ceiling(),def,mounting);
        mountedFixtures.get(f.id)?.position.set(wx(proposed.cx),M(height),wz(proposed.cy));
        fdrag.proposed=proposed;fdrag.moved=true;cv.style.cursor='grabbing';
        return;
      }
      cv.style.cursor = 'grabbing';
      previewFurnitureDrag(fdrag,f,g);
    });
    const endF = e => {
      if (!fdrag || e.pointerId !== fdrag.pid) return;
      const d = fdrag; fdrag = null; orbit.enabled = d.orbitEnabled; cv.style.cursor = '';
      if (d.revision !== App.store.revision || e.type!=='pointerup'){
        selHelper?.material.color.setHex(0xb5653a);
        if (d.mounted && d.moved) sync(true);
        if (!d.mounted && d.moved) showFurnitureDrag(App.store.state.furniture);
        return;
      }
      if (d.mounted){
        if (!d.moved){
          if (d.attempted) App.core.toast(App.core.tr('顶装件需完整落在安装面内','The entire fixture must fit within the mounting surface'));
          return;
        }
        try {App.ceilingFurniture.update(d.proposed);}
        catch(error){sync(true);App.core.toast(error.message);}
        return;
      }
      selHelper?.material.color.setHex(0xb5653a);
      if (d.moved){
        const state = App.store.state, current = state.furniture;
        state.furniture = d.preview;
        if (App.store.snap() !== d.before) App.store.commit(d.before);
        else state.furniture = current;
        App.draw2d.renderAll();
      }
      if (d.conflict) App.interact.reportFurnitureConflict(d.conflict);
      else if (d.supportProblem) App.core.toast(d.supportProblem);
      else if (d.moved){
        const messages = App.interact.furnitureWarnings(App.store.getF(d.id));
        if (messages.length) App.core.toast(messages.join(' · '));
      }
    };
    cv.addEventListener('pointerup', endF);
    cv.addEventListener('pointercancel', endF);
    cv.addEventListener('lostpointercapture', endF);

    cv.addEventListener('pointerup', e => {
      const startedHere = downAt?.id === e.pointerId;
      const tap = startedHere && Math.hypot(e.clientX-downAt.x,e.clientY-downAt.y) <= App.core.TAP;
      if (startedHere) downAt = null;
      if (look?.id === e.pointerId) look = null;
      if (opt.mode === 'walk'){
        if (tap && e.button === 0 && !walkCtl.isLocked) toggleWalkDoor(pick(e)?.door);
        return;
      }
      if (anim || opt.mode !== 'orbit' || !tap) return;
      const placementPick = App.furniturePlacementUI.activePick();
      if (placementPick?.kind==='surface'){
        const hit=surfaceAt(e.clientX,e.clientY,undefined,placementPick.f.id);
        const target=hit?.host;
        const info=target ? {...(target.poly ? {roomId:target.id} : {furnId:target.id}),point:{x:hit.x,y:hit.y}} : {};
        if (App.furniturePlacementUI.pickTarget(info)) return;
      }
      const h=pick(e,true), ids=h?.furnitureHits?.map(hit=>hit.fid) || [];
      if (App.furniturePlacementUI.pickTarget({furnId:h?.fid,roomId:h?.room,wallId:h?.wallId,wallSide:h?.wallSide,point:h?.point})) return;
      App.furniturePlacementUI.setHits(ids);
      if (h?.door){ if (e.button === 0) toggleDoor(h.door); }
      else if (h?.windowId) App.interact.select({kind:'window',id:h.windowId});
      else if (h?.fid) App.interact.select({kind:'furn', id:h.fid});
      else if (h?.room) App.interact.select({kind:'room', id:h.room});
      else App.interact.select(null);
    });
    new ResizeObserver(() => {
      const width = SW(), height = SH();
      if (!width || !height) return;
      renderer.setSize(width, height); labelRenderer.setSize(width, height);
      camera.aspect = width/height; camera.updateProjectionMatrix();
      if (active && wholeView && !anim){
        const fitted = fitWholePose(wholeView);
        if (fly) fly.B = fitted;
        else setPose(fitted);
      }
      if (active){
        renderer.render(scene, camera);
        labelRenderer.render(scene, camera);
      }
    }).observe(stage);
    bindUI();
    inited = true;
  }

  /* ======================= 材质 ======================= */
  const matCache = new Map();
  let envTex = null, envK = 1;
  function mat(color, o = {}, scope = ''){
    const key = scope + ':' + color + JSON.stringify(o);
    if (!matCache.has(key)){
      const m = new THREE.MeshStandardMaterial({color, roughness:.7, ...o});
      // 金属 / 光滑表面挂环境反射，墙面等哑光材质不挂，避免整体变亮
      if (envTex && (m.metalness > 0 || m.roughness < .4)){ m.envMap = envTex; m.userData.env = m.metalness > .5 ? 1 : .5; m.envMapIntensity = m.userData.env*envK; }
      matCache.set(key, m);
    }
    return matCache.get(key);
  }
  function rng(seed){ return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const rgbK = (hex, k) => { const n = parseInt(hex.slice(1), 16); const f = v => Math.max(0, Math.min(255, Math.round(v*k))); return `rgb(${f(n>>16&255)},${f(n>>8&255)},${f(n&255)})`; };
  // 地面贴图按真实尺寸平铺（UV 单位 = 米）
  const TEX = {
    wood:{sx:1.8, sy:.36, base:'#d6b58a', rough:.55}, walnut:{sx:1.8, sy:.36, base:'#9a6f4b', rough:.5},
    tile800:{sx:.8, sy:.8, base:'#ebe6dd', grout:'#cfc6b7', rough:.3}, tile600:{sx:.6, sy:.6, base:'#dfe3e0', grout:'#bfc6c1', rough:.35},
    antislip:{sx:.3, sy:.3, base:'#d3d8d4', grout:'#aab2ac', rough:.8}, marble:{sx:1.2, sy:1.2, base:'#f2efe9', grout:'#d9d2c4', rough:.18},
    terrazzo:{sx:.5, sy:.5, base:'#e6dfd3', rough:.4}, carpet:{sx:.3, sy:.3, base:'#c6bfd2', rough:1},
  };
  const floorMats = {};
  function floorMat(kind, sw = App.plan.matInfo(kind).sw){
    const key = TEX[kind] ? kind : kind + ':' + sw;
    if (floorMats[key]) return floorMats[key];
    // 方案里自定义的材料没有贴图参数时，按它的色板生成一块素色地砖
    const s = TEX[kind] || {sx:.6, sy:.6, base:/^#[0-9a-f]{3,8}$/i.test(sw) ? sw : '#dfe3e0', grout:App.geom.shade(/^#[0-9a-f]{3,8}$/i.test(sw) ? sw : '#dfe3e0', .88), rough:.35}, R = rng(kind.length*977 + 13), cv = document.createElement('canvas');
    const wood = kind === 'wood' || kind === 'walnut';
    cv.width = wood ? 1024 : 512; cv.height = wood ? 205 : 512;
    const g = cv.getContext('2d'), W = cv.width, Hh = cv.height;
    g.fillStyle = s.base; g.fillRect(0, 0, W, Hh);
    if (wood){
      const rowH = Hh/2, joints = [[W*2/3], [W/3]];
      for (let r = 0; r < 2; r++){
        let x0 = 0;
        [...joints[r], W].forEach(x1 => {
          g.fillStyle = rgbK(s.base, .9 + R()*.2); g.fillRect(x0, r*rowH, x1-x0, rowH);
          g.strokeStyle = rgbK(s.base, .8); g.globalAlpha = .35; g.lineWidth = 1.2;
          for (let k = 0; k < 7; k++){ const y = r*rowH + 6 + R()*(rowH-12); g.beginPath(); g.moveTo(x0, y);
            for (let x = x0; x <= x1; x += 40) g.lineTo(x, y + Math.sin(x*.02 + k)*2.5); g.stroke(); }
          g.globalAlpha = 1; g.fillStyle = rgbK(s.base, .62); g.fillRect(x1-1.5, r*rowH, 3, rowH); x0 = x1;
        });
        g.fillStyle = rgbK(s.base, .62); g.fillRect(0, r*rowH, W, 2.5);
      }
    } else if (kind === 'marble'){
      g.strokeStyle = 'rgba(160,150,135,.35)';
      for (let k = 0; k < 6; k++){ g.lineWidth = 1 + R()*3; g.beginPath(); g.moveTo(R()*W, 0); g.bezierCurveTo(R()*W, R()*Hh, R()*W, R()*Hh, R()*W, Hh); g.stroke(); }
    } else if (kind === 'terrazzo'){
      const cs = ['#b9a58c','#8fa3a0','#c9b7a2','#a88f76','#7e8a86'];
      for (let k = 0; k < 160; k++){ g.fillStyle = cs[k%5]; g.beginPath(); g.arc(R()*W, R()*Hh, 2 + R()*7, 0, 7); g.fill(); }
    } else {
      for (let k = 0; k < 1500; k++){ g.fillStyle = `rgba(0,0,0,${R()*.04})`; g.fillRect(R()*W, R()*Hh, 2, 2); }
    }
    if (s.grout){ g.fillStyle = s.grout; g.fillRect(0, 0, W, 3); g.fillRect(0, 0, 3, Hh); }
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1/s.sx, 1/s.sy);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return floorMats[key] = new THREE.MeshStandardMaterial({map:t, roughness:s.rough});
  }

  const {box, metal, buildFurniture} = App.view3dModels.create({THREE, RoundedBoxGeometry, wx, wz, M, mat, rng,
    materials:{get glassMat(){ return glassMat; }, get frameMat(){ return frameMat; }},
  });

  /* ======================= 外部家具模型 ======================= */
  const MAX_IDLE_FURNITURE_MODELS = 24;
  const MODEL_EXTENT_EPSILON = 1e-7; // metres, to ignore round-off on planar meshes
  const furnitureModels = new Map();
  const sceneModelIds = new Set(), passiveModelIds = new Set();
  const openingModelIds = new Set();
  const fixtureModelIds = new Set();
  const sharedModelGeometries = new WeakSet();
  const reflectiveModelMaterials = new Set();
  let furnitureModelLoader;
  const placeholderMaterials = {
    loading: {
      fill:new THREE.MeshBasicMaterial({color:0x697988,transparent:true,opacity:.16,depthWrite:false}),
      outline:new THREE.LineDashedMaterial({color:0x5d6d7b,dashSize:.07,gapSize:.04}),
    },
    failed: {
      fill:new THREE.MeshBasicMaterial({color:0xa0613c,transparent:true,opacity:.17,depthWrite:false}),
      outline:new THREE.LineDashedMaterial({color:0xa0613c,dashSize:.07,gapSize:.04}),
    },
  };

  function addFurnitureModelPlaceholder(group, item){
    const height = M(App.placement.elevation(item).height);
    const geometry = new THREE.BoxGeometry(M(item.w),height,M(item.d));
    const mesh = new THREE.Mesh(geometry,placeholderMaterials.loading.fill);
    mesh.position.y = height/2;
    mesh.userData.furnitureModelPlaceholder = true;
    const outline = new THREE.LineSegments(new THREE.EdgesGeometry(geometry),placeholderMaterials.loading.outline);
    outline.computeLineDistances();
    mesh.add(outline);
    clearGroup(group);
    group.add(mesh);
  }

  function setFurniturePlaceholderState(group, state){
    const mesh = group.children.find(child => child.userData.furnitureModelPlaceholder);
    if (!mesh) return;
    const {fill,outline} = placeholderMaterials[state];
    mesh.material = fill;
    mesh.children[0].material = outline;
  }

  function addFurnitureToScene(item, hasPlacedItems, owner, usedIds){
    const group = buildFurniture(item,hasPlacedItems);
    group.userData.component = App.geom.isStructuralFurniture(item);
    owner.add(group);
    const asset = item.modelId && location.protocol !== 'file:' && App.openFurnitureModels?.get(item.modelId);
    if (asset){
      if (!furnitureModels.get(asset.id)?.template) addFurnitureModelPlaceholder(group,item);
      useSceneModel(asset,group,item,owner,usedIds);
    }
    return group;
  }

  function furnitureModelStatus(id){
    if (!active || location.protocol === 'file:') return null;
    const entry = furnitureModels.get(id);
    return entry?.template ? null : entry?.error ? 'failed' : 'loading';
  }

  function retryFurnitureModel(id){
    const entry = furnitureModels.get(id);
    const asset = App.openFurnitureModels?.get(id);
    if (!active || !asset || !entry?.error || entry.template) return;
    for (const group of entry.pending.keys()) setFurniturePlaceholderState(group,'loading');
    startFurnitureModelLoad(asset,entry);
    App.panel.updateFurnitureModelStatus(id);
  }

  function disposeFurnitureModel(model){
    const geometries = new Set(), materials = new Set(), textures = new Set(), bitmaps = new Set();
    model.traverse(object => {
      if (object.geometry) geometries.add(object.geometry);
      if (Array.isArray(object.material)) object.material.forEach(m => materials.add(m));
      else if (object.material) materials.add(object.material);
    });
    for (const material of materials){
      reflectiveModelMaterials.delete(material);
      for (const value of Object.values(material)){
        if (value?.isTexture && value !== envTex) textures.add(value);
      }
      material.dispose();
    }
    for (const texture of textures){
      const image = texture.source.data;
      if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) bitmaps.add(image);
      texture.dispose();
    }
    for (const bitmap of bitmaps) bitmap.close();
    for (const geometry of geometries) geometry.dispose();
  }

  function trimFurnitureModels(){
    const idle = [...furnitureModels].filter(([id, entry]) =>
      !entry.loading && !sceneModelIds.has(id) && !passiveModelIds.has(id) && !openingModelIds.has(id) && !fixtureModelIds.has(id));
    for (const [id, entry] of idle.slice(0, Math.max(0, idle.length - MAX_IDLE_FURNITURE_MODELS))){
      furnitureModels.delete(id);
      if (entry.template) disposeFurnitureModel(entry.template.model);
    }
  }

  function fitFurnitureModel(group, f, template){
    const {model, clone, size, origin, id} = template;
    const scaled = new THREE.Group();
    scaled.userData.modelId = id;
    const scale = (length, extent) => extent > MODEL_EXTENT_EPSILON ? M(length) / extent : 1;
    scaled.scale.set(scale(f.w, size.x), scale(App.placement.elevation(f).height, size.y), scale(f.d, size.z));
    const instance = clone ? clone(model) : model.clone(true);
    instance.position.sub(origin);
    scaled.add(instance);
    // Keep the furniture root and its placement, pick target and emitters.
    clearGroup(group);
    group.add(scaled);
  }

  function resetSceneModels(owner, usedIds){
    usedIds.clear();
    for (const entry of furnitureModels.values()){
      for (const [group, task] of entry.pending) if (task.owner === owner) entry.pending.delete(group);
    }
  }

  function useSceneModel(asset, group, size, owner, usedIds, done){
    usedIds.add(asset.id);
    const entry = loadFurnitureModel(asset);
    if (!entry.template){
      entry.pending.set(group,{size,owner,done});
      if (entry.error) setFurniturePlaceholderState(group,'failed');
      return;
    }
    fitFurnitureModel(group, size, entry.template);
    done?.(group);
  }

  function loadFurnitureModel(asset){
    const cached = furnitureModels.get(asset.id);
    if (cached){
      furnitureModels.delete(asset.id);
      furnitureModels.set(asset.id, cached);
      return cached;
    }

    const entry = {pending:new Map()};
    furnitureModels.set(asset.id, entry);
    startFurnitureModelLoad(asset,entry);
    return entry;
  }

  function startFurnitureModelLoad(asset, entry){
    const {pending} = entry;
    entry.loading = true;
    entry.error = null;
    furnitureModelLoader ??= import('three/addons/loaders/GLTFLoader.js').then(({GLTFLoader}) => new GLTFLoader()).catch(error => {
      furnitureModelLoader = null;
      throw error;
    });
    entry.ready = furnitureModelLoader.then(loader => loader.loadAsync(asset.url)).then(async ({scene: model}) => {
      if (asset.yaw) model.rotation.y += THREE.MathUtils.degToRad(asset.yaw);
      model.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(model, true);
      const size = bounds.getSize(new THREE.Vector3());
      const extents = size.toArray();
      if (!extents.every(Number.isFinite) || extents.filter(value => value > MODEL_EXTENT_EPSILON).length < 2){
        disposeFurnitureModel(model);
        throw new Error('Furniture model has invalid bounds');
      }
      const origin = bounds.getCenter(new THREE.Vector3());
      origin.y = bounds.min.y;
      let rigged = false;
      model.traverse(mesh => {
        if (mesh.isSkinnedMesh) rigged = true;
        if (mesh.geometry) sharedModelGeometries.add(mesh.geometry);
        if (!mesh.isMesh) return;
        mesh.castShadow = mesh.receiveShadow = true;
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]){
          if (!material.isMeshStandardMaterial || (material.metalness <= 0 && material.roughness >= .4)) continue;
          material.envMap = envTex;
          material.userData.env = material.metalness > .5 ? 1 : .5;
          material.envMapIntensity = material.userData.env*envK;
          reflectiveModelMaterials.add(material);
        }
      });
      const clone = rigged ? (await import('three/addons/utils/SkeletonUtils.js')).clone : null;
      entry.template = {model, clone, size, origin, id:asset.id};
      for (const [group, {size, done}] of pending){
        fitFurnitureModel(group, size, entry.template);
        done?.(group);
      }
      if (pending.size && active && opt.night) updateRoomLights(true);
    }).catch(error => {
      entry.error = error;
      for (const group of pending.keys()) setFurniturePlaceholderState(group,'failed');
      console.warn('Could not load furniture model', asset.id, error);
    }).finally(() => {
      if (entry.template) pending.clear();
      entry.loading = false;
      trimFurnitureModels();
      App.panel.updateFurnitureModelStatus(asset.id);
    });
  }

  let furniturePreview;
  async function previewFurnitureModel(id, {canvas, size=144, direction=[1,.72,1]} = {}){
    const asset = App.openFurnitureModels?.get(id);
    if (!asset) throw new Error(`Unknown furniture model: ${id}`);
    init();
    const entry = loadFurnitureModel(asset);
    await entry.ready;
    if (!entry.template) throw entry.error || new Error(`Furniture model unavailable: ${id}`);

    if (!furniturePreview){
      const scene = new THREE.Scene();
      const light = new THREE.DirectionalLight(0xfff9f1, 1.35);
      light.position.set(3, 5, 4);
      scene.add(light, new THREE.HemisphereLight(0xf8fbff, 0xdad0bd, .8));
      const target = new THREE.WebGLRenderTarget(size, size, {colorSpace:THREE.SRGBColorSpace});
      furniturePreview = {scene, target, camera:new THREE.OrthographicCamera(), group:new THREE.Group()};
      scene.add(furniturePreview.group);
    }
    const {scene:previewScene, camera:previewCamera, group, target} = furniturePreview;
    fitFurnitureModel(group, {w:asset.w,d:asset.d,bodyHeight:asset.h,type:asset.type}, entry.template);
    group.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(group, true);
    const extent = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const range = extent.length();
    const look = new THREE.Vector3(...direction).normalize();
    previewCamera.position.copy(center).addScaledVector(look, range * 2);
    previewCamera.lookAt(center);
    previewCamera.updateMatrixWorld();
    const span = axis => Math.abs(axis.x)*extent.x + Math.abs(axis.y)*extent.y + Math.abs(axis.z)*extent.z;
    const frame = .59 * Math.max(span(new THREE.Vector3().setFromMatrixColumn(previewCamera.matrixWorld,0)),
      span(new THREE.Vector3().setFromMatrixColumn(previewCamera.matrixWorld,1)));
    Object.assign(previewCamera,{left:-frame,right:frame,top:frame,bottom:-frame,near:range*.01,far:range*4});
    previewCamera.updateProjectionMatrix();

    const previous = renderer.getRenderTarget();
    const clearColor = renderer.getClearColor(new THREE.Color()), clearAlpha = renderer.getClearAlpha();
    target.setSize(size,size);
    const pixels = new Uint8Array(size*size*4);
    try {
      renderer.setRenderTarget(target);
      renderer.setClearColor(0,0);
      renderer.render(previewScene,previewCamera);
      const {triangles,calls} = renderer.info.render;
      renderer.readRenderTargetPixels(target,0,0,size,size,pixels);
      if (canvas){
        canvas.width = canvas.height = size;
        const context = canvas.getContext('2d');
        const image = context.createImageData(size,size);
        for (let y=0; y<size; y++){
          const offset = (size-y-1)*size*4;
          image.data.set(pixels.subarray(offset,offset+size*4),y*size*4);
        }
        context.putImageData(image,0,0);
      }
      return {id:asset.id,size:extent.toArray(),nativeSize:entry.template.size.toArray(),triangles,calls};
    } finally {
      clearGroup(group);
      renderer.setRenderTarget(previous);
      renderer.setClearColor(clearColor,clearAlpha);
    }
  }

  /* ======================= 建筑 ======================= */
  function clearGroup(g){
    g.traverse(o => {
      if (o.geometry && !sharedModelGeometries.has(o.geometry)) o.geometry.dispose();
      if (o.isSkinnedMesh) o.skeleton?.dispose();
    });
    g.clear();
  }
  function watchXray(mesh, kind){
    const {material} = mesh;
    for (const m of Array.isArray(material) ? material : [material]){
      if (!xrayMats.has(m)) xrayMats.set(m, {kind, transparent:m.transparent, opacity:m.opacity, depthWrite:m.depthWrite, side:m.side});
    }
    xrayMeshes.set(mesh, {kind, castShadow:mesh.castShadow});
    return mesh;
  }

  function workspaceTransparency(){
    return mepWorkspace() ? mepWorkspaceTransparency ?? (mepLayerVisible('mepRuns') && currentMep()?.runs?.length ? 58 : 0) : opt.transparency;
  }

  function activeTransparency(){
    return !captureView && opt.mode === 'orbit' && !roomView.id ? workspaceTransparency() : 0;
  }

  function applyTransparency(transparency = activeTransparency()){
    if (!inited) return;
    const throughFloor = transparency > 0 && [...mepGroups.values()].some(layer => layer.belowFloor);
    // 有地面下管段时，由透明度揭开完成层，保持管段的原标高。
    const usesXray = kind => kind === 'floor' ? throughFloor : transparency > 0;
    const ceilingOpacity = 100 - transparency;
    for (const [material, original] of xrayMats){
      const through = usesXray(original.kind);
      const transparent = through || original.transparent;
      const side = through && original.kind === 'ceiling' ? THREE.DoubleSide : original.side;
      if (material.transparent !== transparent || material.side !== side){
        material.transparent = transparent;
        material.side = side;
        material.needsUpdate = true;
      }
      const opacity = original.kind === 'ceiling' ? ceilingOpacity : ceilingOpacity + 4;
      material.opacity = through ? Math.min(opacity,100) / 100 : original.opacity;
      material.depthWrite = through ? false : original.depthWrite;
    }
    for (const [mesh, original] of xrayMeshes) mesh.castShadow = !usesXray(original.kind) && original.castShadow;
    ground.visible = !throughFloor;
    updateCeilingVisibility();
    updateMepVisibility();
    if (opt.night) updateRoomLights(true);
  }

  function wallBox([x0, y0, x1, y1], yb, yt, m){
    if (yt <= yb) return;
    const o = new THREE.Mesh(new THREE.BoxGeometry(M(x1-x0), yt-yb, M(y1-y0)), m || [wallMat, wallMat, capMat, wallMat, wallMat, wallMat]);
    o.position.set(wx((x0+x1)/2), (yb+yt)/2, wz((y0+y1)/2)); o.castShadow = o.receiveShadow = true; archUp.add(watchXray(o, 'wall'));
    // 漫游辅助：墙体棱线 + 踢脚线，让相邻墙面、墙角一眼可分（仅漫游模式显示）
    const ln = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry), edgeMat); ln.position.copy(o.position); ln.userData.walkOnly = true; ln.visible = opt.mode === 'walk'; archUp.add(watchXray(ln, 'wall'));
    if (yb <= .001){
      const p = o.geometry.parameters, sh = Math.min(.12, yt), sk = new THREE.Mesh(new THREE.BoxGeometry(p.width + .02, sh, p.depth + .02), skirtMat);
      sk.position.set(o.position.x, sh/2, o.position.z); sk.userData.walkOnly = true; sk.visible = opt.mode === 'walk'; archUp.add(watchXray(sk, 'wall'));
    }
    return o;
  }
  const edgeMat = new THREE.LineBasicMaterial({color:0x6f675b}), skirtMat = new THREE.MeshStandardMaterial({color:'#8b7f6e', roughness:.6});
  function shapeOf(poly, flip){ const s = new THREE.Shape(); poly.forEach(([x, y], i) => s[i ? 'lineTo' : 'moveTo'](wx(x), flip ? wz(y) : -wz(y))); return s; }
  function crossingVoids(poly, voids){
    if (!voids?.length) return [];
    const [x0,y0,x1,y1] = App.geom.bbox(poly);
    return voids.filter(({poly:ring}) => {
      const [a,b,c,d] = App.geom.bbox(ring);
      return a<x1 && c>x0 && b<y1 && d>y0;
    });
  }
  const triangulatePlanRing = ring => THREE.ShapeUtils.triangulateShape(ring.map(([x,y])=>new THREE.Vector2(x,y)),[]);
  function levelGeometry(poly, voids, thickness = 0, faceDown = false, separateTop = false){
    if (!voids.length && !thickness){
      const geometry = new THREE.ShapeGeometry(shapeOf(poly,faceDown));
      geometry.rotateX(faceDown ? Math.PI/2 : -Math.PI/2);
      return geometry;
    }
    if (!voids.length && !separateTop){
      const geometry = new THREE.ExtrudeGeometry(shapeOf(poly), {depth:thickness,bevelEnabled:false});
      geometry.rotateX(-Math.PI/2);
      return geometry;
    }
    const triangles = duplex3d.cutFloorRing(poly,voids,triangulatePlanRing);
    const positions=[], uv=[];
    const push = ([x,y], h) => {
      const X=wx(x), Z=wz(y);
      positions.push(X,h,Z);
      uv.push(X,-Z);
    };
    if (thickness || !faceDown) for (const [a,b,c] of triangles){
      push(a,thickness); push(c,thickness); push(b,thickness);
    }
    const topCount=positions.length/3;
    if (thickness || faceDown) for (const [a,b,c] of triangles){
      push(a,0); push(b,0); push(c,0);
    }
    if (thickness) for (const [a,b] of duplex3d.cutBoundarySegments(poly,voids)){
      push(a,0); push(a,thickness); push(b,thickness);
      push(a,0); push(b,thickness); push(b,0);
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    geometry.computeVertexNormals();
    if (separateTop && topCount){
      geometry.addGroup(0,topCount,0);
      geometry.addGroup(topCount,positions.length/3-topCount,1);
    }
    return geometry;
  }

  function curvedSolid(curve, width, bottom, top, material){
    const outline = App.geom.curveOutline(curve, Math.min(width, curve.radius * 1.999));
    const geometry = new THREE.ExtrudeGeometry(shapeOf(outline), {depth:top-bottom, bevelEnabled:false});
    geometry.rotateX(-Math.PI/2);
    const solid = new THREE.Mesh(geometry, material);
    solid.position.y = bottom;
    archUp.add(solid);
    return solid;
  }
  function curvedWall(curve, bottom, top){
    if (top <= bottom) return;
    const solid = curvedSolid(curve, curve.thickness, bottom, top, [capMat, wallMat]);
    solid.castShadow = solid.receiveShadow = true;
    watchXray(solid, 'wall');
    // 圆弧采样之间的细小折线不作为漫游时的墙体棱线。
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(solid.geometry, 30), edgeMat);
    edges.position.copy(solid.position);
    edges.userData.walkOnly = true; edges.visible = opt.mode === 'walk';
    archUp.add(watchXray(edges, 'wall'));
    if (bottom <= .001){
      const skirt = curvedSolid(curve, curve.thickness + 20, 0, Math.min(.12, top), skirtMat);
      skirt.userData.walkOnly = true; skirt.visible = opt.mode === 'walk';
      watchXray(skirt, 'wall');
    }
  }
  function curvedWindow(curve, sill, head, top){
    const glassTop = Math.min(head, top), height = glassTop - sill;
    if (height <= 0) return;
    curvedSolid(curve, Math.min(10, curve.thickness), sill, glassTop, glassMat);
    const frameWidth = Math.min(60, curve.thickness), frameHeight = Math.min(.04, height / 2);
    curvedSolid(curve, frameWidth, sill, sill + frameHeight, frameMat).castShadow = true;
    curvedSolid(curve, frameWidth, glassTop - frameHeight, glassTop, frameMat).castShadow = true;
    const segments = Math.min(96, Math.max(1, Math.round(M(curve.radius * Math.abs(curve.sweep)) / .9)));
    for (let i = 0; i <= segments; i++){
      const t = i / segments, [x, y] = App.geom.curvePoint(curve, t);
      const mullion = box(.04, height, M(frameWidth), frameMat, wx(x), sill, wz(y));
      mullion.rotation.y = -(curve.start + curve.sweep * t + Math.PI/2);
      archUp.add(mullion);
    }
  }

  const {outdoors,isBay,segmentDistance,alongAxis,openingRange,wrapped} = App.windowHeight;
  function visibleWallHeight(wall, cut){
    const height = M(App.plan.wallHeight(wall));
    return opt.cut === FULL_WALL_MODE ? height : Math.min(height,cut);
  }
  function openingTop(rect, walls, cut){
    // 洞口与相邻墙段的端点相接。有实测高度时，过梁与较低的一侧对齐。
    const along = rect[2] - rect[0] >= rect[3] - rect[1] ? 0 : 1, across = 1 - along;
    const adjacent = walls.filter(w => !w[6] && (w[along + 2] === rect[along] || w[along] === rect[along + 2])
      && w[across] < rect[across + 2] && w[across + 2] > rect[across]);
    return adjacent.some(w => w[5] !== undefined) ? Math.min(...adjacent.map(w => visibleWallHeight(w, cut))) : cut;
  }

  function spanPart(span, from, to){
    if (span.curve){
      const {curve} = span;
      return {curve:{...curve,start:curve.start+curve.sweep*from,sweep:curve.sweep*(to-from)}};
    }
    const rect = [...span.rect], along = alongAxis(rect), start = rect[along], length = rect[along+2]-start;
    rect[along] = start + length*from;
    rect[along+2] = start + length*to;
    return {rect};
  }

  function openingSections(cuts){
    const limits = [...new Set([0,1,...cuts.flatMap(({range}) => range)])].sort((a,b) => a-b);
    return limits.slice(1).flatMap((to,i) => {
      const from = limits[i], mid = (from+to)/2;
      if (to-from < 1e-8) return [];
      return [{from,to,cuts:cuts.filter(({range:[a,b]}) => a < mid && mid < b)}];
    });
  }

  function recordWalkSolid({rect,curve,edge},bottom,top){
    if (top<=bottom || !buildFloorContext) return;
    const bounds=rect ?? App.geom.curveBounds(curve);
    buildFloorContext.solids.push({rect:bounds,curve,edge,bottom,top});
  }

  function wallOutline({rect,curve}){
    if (curve) return App.geom.curveOutline(curve,Math.min(curve.thickness,curve.radius*1.999));
    const [x0,y0,x1,y1]=rect;
    return [[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
  }

  function recordWallFace(span,bottom,top){
    if (buildFloorContext?.id && top>bottom){
      buildFloorContext.wallFaces.push({poly:wallOutline(span),bottom:bottom*1000,top:top*1000});
    }
  }

  function wallSpan(span, bottom, top, wallId, doorLintelIds=[]){
    recordWalkSolid(span,bottom,top);
    recordWallFace(span,bottom,top);
    const begin=archUp.children.length;
    if (span.curve) curvedWall(span.curve,bottom,top);
    else wallBox(span.rect,bottom,top);
    for (let i=begin;i<archUp.children.length;i++){
      const {userData}=archUp.children[i];
      if (wallId) userData.wallId=wallId;
      if (doorLintelIds.length) userData.doorLintelIds=doorLintelIds;
    }
  }

  function buildOpenings({walls,wallIds,bays,heights}, windows, floorOpenings, models, cut){
    const wallSpans = walls.map((wall,i) => ({
      wallId:wallIds[i],
      rect:wall,curve:wall[6],top:visibleWallHeight(wall,cut),wall,cuts:[],
    }));
    const glazing = windows.map((rect,i) => {
      const {sill,head,limit,bayId}=heights[i];
      const windowId='win'+i;
      return {rect,curve:rect[4],sill:M(sill),head:M(head),bayId,windowId,cut:models[windowId]?.cut,
        top:opt.cut===FULL_WALL_MODE ? M(limit) : Math.min(M(limit),cut)};
    });
    const mouths = bays.flatMap(bay => {
      const attached=glazing.filter(win=>win.bayId===bay.id);
      const head=attached.length ? Math.max(...attached.map(win=>win.head)) : 2.4;
      return bay.lintels.map(rect => ({
        rect,curve:rect[4],sill:M(bay.sill),head,top:openingTop(rect,walls,cut),bay:true,
      }));
    });
    const openings = [...glazing,...mouths,...floorOpenings.values()];
    for (const opening of openings){
      opening.supports = wallSpans.flatMap(span => {
        if (opening.cut){
          const [bounds]=App.plan.wallOpeningSpans(span.wall,[opening.rect]);
          if (!bounds) return [];
          const axis=alongAxis(span.rect), start=span.rect[axis], length=span.rect[axis+2]-start;
          span.cuts.push({range:bounds.map(p=>(p-start)/length),opening});
          return [{range:[0,1],span}];
        }
        const range = openingRange(opening,span);
        if (!range) return [];
        const wallRange = openingRange(span,opening);
        if (wallRange) span.cuts.push({range:wallRange,opening});
        return [{range,span}];
      });
      const heights = opening.supports.filter(({span}) => opening.cut || span.wall[4] !== 'low' && span.wall[5] !== undefined)
        .map(({span}) => span.top);
      if (heights.length) opening.top = Math.min(opening.top,...heights);
    }
    for (const span of wallSpans){
      const leavesFloorGap=span.cuts.some(({opening}) => opening.doorId);
      for (const {from,to,cuts:part} of openingSections(span.cuts)){
        const piece = spanPart(span,from,to);
        const doorLintelIds=part.map(({opening})=>opening.doorId).filter(Boolean);
        if (leavesFloorGap && !doorLintelIds.length) colliders.push(piece);
        // A transom may overlap a lower window in plan with a solid band between them.
        const intervals=part.map(({opening})=>[opening.bay ? 0 : opening.sill,opening.head])
          .sort((a,b)=>a[0]-b[0]);
        let bottom=0;
        for (const [sill,head] of intervals){
          if (sill>bottom) wallSpan(piece,bottom,Math.min(sill,span.top),span.wallId,doorLintelIds);
          bottom=Math.max(bottom,head);
        }
        wallSpan(piece,bottom,span.top,span.wallId,doorLintelIds);
      }
      if (!leavesFloorGap) colliders.push({rect:span.rect,curve:span.curve});
    }
    // 旧方案将墙在洞口处断开；仅在没有宿主墙的区段补窗台和过梁。
    for (const opening of openings){
      if (opening.cut) continue;
      for (const {from,to,cuts} of openingSections(opening.supports)){
        if (cuts.length) continue;
        const piece = spanPart(opening,from,to);
        if (!opening.bay) wallSpan(piece,0,Math.min(opening.sill,opening.top));
        wallSpan(piece,opening.head,opening.top);
      }
    }
    return glazing.filter(opening=>!opening.cut || opening.supports.length);
  }

  function mountOpeningModel(style, rect, base, height, pickData, ready){
    const asset=style?.modelId && location.protocol!=='file:' && App.openFurnitureModels?.get(style.modelId);
    if (!asset || !(height > 0)) return null;
    const axis=alongAxis(rect), depth=1-axis;
    const group=new THREE.Group();
    group.visible=false;
    group.position.set(wx((rect[0]+rect[2])/2),base,wz((rect[1]+rect[3])/2));
    group.rotation.y=axis ? -Math.PI/2 : 0;
    archUp.add(group);
    const size={type:'box',w:rect[axis+2]-rect[axis],d:Math.min(asset.d,rect[depth+2]-rect[depth]),bodyHeight:height*1000};
    useSceneModel(asset,group,size,archUp,openingModelIds,loaded=>{
      loaded.traverse(part=>Object.assign(part.userData,pickData));
      ready(loaded);
      selKey=null;
    });
    return group;
  }

  function showClosedOpening(model, fallback, progress){
    if (!model?.children.length) return;
    model.visible=progress < .012;
    for (const part of fallback) part.visible=!model.visible;
  }

  function toggleDoor(door){ door.open = !door.open; }

  function addDoor({key, open, rect, height, move, blocks}){
    const x0=wx(rect[0]),x1=wx(rect[2]),z0=wz(rect[1]),z1=wz(rect[3]);
    const horizontal=x1-x0>=z1-z0, start=horizontal ? x0 : z0, end=horizontal ? x1 : z1;
    const across=horizontal ? (z0+z1)/2 : (x0+x1)/2;
    const base = buildFloorContext?.worldY ?? 0;
    const opening={horizontal,start,end,across,height,base};
    const anchors=[], y=base+Math.max(.05,Math.min(1.45,height-.08));
    const point=along=>new THREE.Vector3(horizontal ? along : across,y,horizontal ? across : along);
    const center=(start+end)/2;
    anchors.push(point(center));
    const count=Math.min(24,Math.ceil((end-start)/.7));
    for (let i=1;i<=count;i++){
      const offset=(end-start)*.47*i/count;
      anchors.push(point(center-offset),point(center+offset));
    }
    const door = {key, floorId:buildFloorContext?.id, open, opening, anchors, progress:Number(open), move, blocks};
    move(door.progress);
    doors.push(door);
    return door;
  }

  const lightSites=[], furnitureLightSites=[], fixtureIndicators=[], lensMaterials=new Map();
  const pointPool=[], spotPool=[];
  const upAxis=new THREE.Vector3(0,1,0);
  const isClockwise=poly=>poly.reduce((sum,p,i)=>{
    const q=poly[(i+1)%poly.length]; return sum+p[0]*q[1]-p[1]*q[0];
  },0)>0; // in plan coordinates, Y points down
  const ceilingJointMat = new THREE.MeshBasicMaterial({
    vertexColors:true, transparent:true, depthWrite:false, side:THREE.DoubleSide,
    polygonOffset:true, polygonOffsetFactor:-2, polygonOffsetUnits:-3,
  });
  // A narrow ambient-occlusion gradient follows the actual junction: on the slab just
  // outside an exposed return, or on the soffit where a perimeter drop meets the wall.
  function ceilingJoints(panel, loop, hole, footprint, rise, floating){
    const positions=[], colors=[], indices=[];
    const sign=(isClockwise(loop)?1:-1)*(hole?-1:1);
    const width=Math.min(80,Math.max(18,rise*280));
    const add=(p,y,alpha)=>{
      positions.push(wx(p[0]),y,wz(p[1])); colors.push(.035,.04,.045,alpha);
    };
    const normals=loop.map((p,i)=>{
      const q=loop[(i+1)%loop.length], dx=q[0]-p[0], dz=q[1]-p[1], len=Math.hypot(dx,dz)||1;
      return [sign*dz/len,-sign*dx/len];
    });
    const offsets=normals.map((n,i)=>{
      const prev=normals[(i+normals.length-1)%normals.length];
      const k=1/Math.max(.4,1+n[0]*prev[0]+n[1]*prev[1]);
      return [(n[0]+prev[0])*k,(n[1]+prev[1])*k];
    });
    for(let i=0;i<loop.length;i++){
      const j=(i+1)%loop.length, a=loop[i], b=loop[j], n=normals[i];
      const open=App.assistant.pointInPoly((a[0]+b[0])/2+n[0]*width,(a[1]+b[1])/2+n[1]*width,footprint);
      const w=open?width:-Math.min(32,width), y=open?rise-.0015:-.0015;
      const offset=(p,v)=>[p[0]+w*v[0],p[1]+w*v[1]];
      const idx=positions.length/3, alpha=open ? (floating ? .13 : .19) : .11;
      add(a,y,alpha);add(b,y,alpha);add(offset(b,offsets[j]),y,0);add(offset(a,offsets[i]),y,0);
      indices.push(idx,idx+1,idx+2,idx,idx+2,idx+3);
    }
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,4));geo.setIndex(indices);
    const wash=new THREE.Mesh(geo,ceilingJointMat);wash.renderOrder=panel.renderOrder+1;panel.add(watchXray(wash, 'ceiling'));
  }
  function surfaceMesh(zone,top,room,index,openings=[]){
    const {poly,holes,color}=zone, bottom=M(zone.height), rise=Math.max(.001,top-bottom);
    const floating=zone.preset?.type==='island' && rise>.03;
    const thickness=floating?Math.min(.085,Math.max(.023,rise*.42)):rise;
    let geometry;
    if (openings.length) geometry=levelGeometry(poly,[...holes.map(poly=>({poly})),...openings],thickness);
    else {
      const outer=isClockwise(poly)?poly:poly.slice().reverse();
      const shape=shapeOf(outer);
      for (const h of holes) shape.holes.push(shapeOf(isClockwise(h)?h.slice().reverse():h));
      geometry=new THREE.ExtrudeGeometry(shape,{depth:thickness,bevelEnabled:false});
      geometry.rotateX(-Math.PI/2);
    }
    const pos=geometry.getAttribute('position'), normal=geometry.getAttribute('normal');
    const shades=new Float32Array(pos.count*3);
    const soffitLight=1-.14*Math.min(1,rise/.16);
    for(let i=0;i<pos.count;i++){
      const along=THREE.MathUtils.clamp(pos.getY(i)/thickness,0,1);
      // Recessed vertical returns and the underside receive less indirect skylight.
      const ny=normal.getY(i);
      let shade=.92-along*(floating ? .18 : .27);
      if(ny<-.85) shade=soffitLight;
      else if(ny>.85) shade=1;
      shades.fill(shade,i*3,i*3+3);
    }
    geometry.setAttribute('color',new THREE.BufferAttribute(shades,3));
    const panel=new THREE.Mesh(geometry,mat(color,{vertexColors:true,roughness:.91,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-index-1}, 'ceiling'));
    panel.position.y=bottom; panel.receiveShadow=true; panel.renderOrder=index+1;
    if(rise>.004 && !openings.length){
      ceilingJoints(panel,poly,false,room.poly,rise,floating);
      for(const h of holes)ceilingJoints(panel,h,true,room.poly,rise,floating);
    }
    if(floating){
      const [x0,y0,x1,y1]=App.geom.bbox(poly), gap=rise-thickness;
      const stem=mat('#858b8b',{roughness:.57,metalness:.4}, 'ceiling');
      for(const u of [.24,.76]) for(const v of [.24,.76]){
        const x=x0+(x1-x0)*u, y=y0+(y1-y0)*v;
        if(!App.assistant.pointInPoly(x,y,poly)||holes.some(h=>App.assistant.pointInPoly(x,y,h))||duplex3d?.pointInVoid({voids:openings},x,y))continue;
        const hanger=new THREE.Mesh(new THREE.CylinderGeometry(.006,.006,gap,8),stem);
        hanger.position.set(wx(x),thickness+gap/2,wz(y)); panel.add(watchXray(hanger, 'ceiling'));
      }
    }
    return watchXray(panel, 'ceiling');
  }
  function warmLight(kelvin){
    // Visual white balance anchors for warm, neutral daylight and cool-white lamps.
    const k=kelvin??3000;
    return k<=5000 ? new THREE.Color('#ffac61').lerp(new THREE.Color('#fff6e8'),(k-1800)/3200)
      : new THREE.Color('#fff6e8').lerp(new THREE.Color('#c4d9ff'),(k-5000)/5000);
  }
  function lens(color,brightness=1,scope=''){
    const key=scope+':'+color+':'+brightness;
    if (!lensMaterials.has(key)){
      const m=new THREE.MeshStandardMaterial({color,emissive:color,roughness:.45});
      m.userData.brightness=brightness;
      lensMaterials.set(key,m);
    }
    return lensMaterials.get(key);
  }
  function mountFixtureModel(root,fixture,mount,sites,worldY){
    const asset=fixture.modelId && location.protocol!=='file:' && App.openFurnitureModels?.get(fixture.modelId);
    if (!asset?.ceilingMount) return;
    const bodyHeight=fixture.bodyHeight ?? asset.h;
    const hang=M(fixture.hang ?? 0), depth=hang+M(bodyHeight);
    const builtIn=root.children.slice(), model=new THREE.Group();
    // Open models are floor-centered. Use the top of the scaled model as the fixture's mount point.
    model.position.y=-depth;
    root.add(model);
    const size={type:fixture.type,w:fixture.length ?? asset.w,d:fixture.width ?? asset.d,bodyHeight};
    useSceneModel(asset,model,size,ceilingG,fixtureModelIds,loaded=>{
      for (const part of builtIn){ clearGroup(part); root.remove(part); }
      // Match the built-in fixtures: their fittings do not shadow nearby room light sources.
      loaded.traverse(part=>{ if (part.isMesh) part.castShadow=false; });
      if (hang > 0){
        const hanger=new THREE.Mesh(new THREE.CylinderGeometry(.003,.003,hang,12),mat('#454545',{roughness:.6}));
        hanger.position.y=-hang/2;
        root.add(hanger);
      }
      for (const site of sites) site.position.y=worldY+Math.max(.002,mount-depth-.018);
      selKey=null;
    });
  }
  function fixtureMesh(room,group,f,mount,implicit=false,context=buildFloorContext){
    const type=f.type, root=new THREE.Group(), pitch=(f.tilt??0)*Math.PI/180;
    root.position.set(wx(f.x),mount,wz(f.y)); root.rotation.y=-(f.rotation??0)*Math.PI/180;
    root.userData.fixtureType=type; group.add(root);
    if (!implicit && context?.id===building?.activeFloorId && !App.store.ui.ceilingPreview &&
        f.id && isCeilingFurniture(App.store.getF(f.id))){
      root.userData.fid=f.id;
      mountedFixtures.set(f.id,root);
    }
    const width=M(f.width ?? ({vent:160,curtain:180,access:400,pendant:240,track:37,linear:48,ceilingac:840,ductac:310}[type] || 90));
    const length=M(f.length ?? ({linear:1000,track:1200,vent:600,curtain:1800,access:400,ceilingac:840,ductac:1100}[type] || 240));
    const power=(f.intensity??100)/100, lightColor='#'+warmLight(f.kelvin).getHexString();
    const painted=f.color || (['track','spot'].includes(type)?'#303437':'#f8f9f7');
    const body=mat(painted,{roughness:.56,metalness:.13});
    const luminous=lens(lightColor,power), dark=mat('#282c2d',{roughness:.87});
    const alloy=mat('#b6bcbe',{roughness:.38,metalness:.64}), reflector=mat('#939b9c',{roughness:.25,metalness:.72});
    const mesh=(geo,m,x,y,z,parent=root)=>{
      const obj=new THREE.Mesh(geo,m);
      obj.position.set(x,y,z);obj.receiveShadow=true;parent.add(obj);return obj;
    };
    const solid=(w,h,d,x,y,z,m=body,parent=root)=>mesh(new THREE.BoxGeometry(w,h,d),m,x,y,z,parent);
    const cylinder=(r,h,x,y,m=body,parent=root,z=0)=>mesh(new THREE.CylinderGeometry(r,r,h,32),m,x,y,z,parent);
    const ring=(inner,outer,x,y,m,parent=root)=>{
      const rim=mesh(new THREE.RingGeometry(inner,outer,40),m,x,y,0,parent);
      rim.rotation.x=Math.PI/2;
    };
    const cone=(top,bottom,h,x,y,m,parent=root)=>mesh(new THREE.CylinderGeometry(top,bottom,h,40),m,x,y,0,parent);
    let offset=.05;
    if (type==='linear'){
      const depth=Math.min(.038,width*.72), trim=Math.min(.012,length*.035);
      solid(length,depth,width,0,-depth/2,0,f.color ? body : alloy);
      solid(length-2*trim,depth*.26,width*.83,0,-depth,0,luminous);
      for(const end of [-1,1]) solid(trim,depth*1.04,width*1.015,end*(length-trim)/2,-depth/2,0);
      offset=depth*1.3;
    } else if(type==='track' || type==='spot'){
      const centers=type==='track'?[-.33*length,0,.33*length]:[0];
      if(type==='track'){
        solid(length,.016,width,0,-.008,0,dark);
        for(const side of [-1,1]) solid(length,.032,width*.17,0,-.02,side*width*.41);
      }else{
        cylinder(width*.55,.016,0,-.008);
        cylinder(width*.22,.035,0,-.028,alloy);
      }
      for(const x of centers){
        const r=type==='track'?Math.min(.047,Math.max(.022,width*.86)):width*.47;
        if(type==='track') solid(r*2.1,.021,width*.74,x,-.03,0);
        const pivotY=-.047-r*.37, len=Math.max(.031,r*1.94);
        for(const side of [-1,1]) solid(r*.27,r*.63,r*.32,x+side*r*.91,pivotY+r*.19,0,alloy);
        const head=new THREE.Group();
        head.position.set(x,pivotY,0);head.rotation.z=pitch;root.add(head);
        cylinder(r,len,0,-len*.34,body,head);
        const face=-len*.84;
        cylinder(r*.87,.004,0,face-.001,dark,head);
        ring(r*.67,r*.8,0,face-.0032,reflector,head);
        cylinder(r*.61,.004,0,face-.004,luminous,head);
        const pin=cylinder(r*.16,r*2.04,0,0,alloy,head);
        pin.rotation.z=Math.PI/2;
        offset=Math.max(offset,-(pivotY+face)+.012);
      }
    } else if(type==='pendant'){
      const hang=M(f.hang??Math.min(480,mount*1000*.35)),radius=width/2,shadeH=Math.min(.32,radius*.87);
      cylinder(Math.min(.055,radius*.45),.028,0,-.014);
      cylinder(.0028,Math.max(.001,hang-.025),0,-(hang+.025)/2,dark);
      cylinder(Math.min(.027,radius*.2),.025,0,-hang,alloy);
      const shade=new THREE.CylinderGeometry(radius*.32,radius,shadeH,96), p=shade.getAttribute('position');
      for(let i=0;i<p.count;i++){
        const x=p.getX(i),z=p.getZ(i),flute=1+.013*Math.cos(24*Math.atan2(z,x));
        p.setXYZ(i,x*flute,p.getY(i),z*flute);
      }
      shade.computeVertexNormals();mesh(shade,body,0,-hang-shadeH/2,0);
      const base=-hang-shadeH;
      cylinder(radius,.009,0,base,alloy);cylinder(radius*.92,.008,0,base-.005,luminous);
      offset=hang+shadeH+.018;
    } else if(type==='ceilingac' || type==='ductac'){
      // The service enclosure sits above the finished face. Only the fascia, directional
      // vanes and return grille project into the room.
      const cassette=type==='ceilingac', size=Math.min(width,length);
      const depth=Math.min(cassette ? .27 : .20,size*.47), lip=Math.min(.031,size*.057);
      const cabinet=solid(length*.80,depth,width*.80,0,depth/2,0,alloy);
      cabinet.userData.concealed=true;
      const port=solid(length*.24,depth*.61,width*.14,-length*.19,depth*.46,width*.43,dark);
      port.userData.concealed=true;
      solid(length,lip,width,0,-lip/2,0);
      const y=-lip;
      if(cassette){
        const w=width*.62, l=length*.62;
        solid(l,.004,w,0,y-.001,0,dark);
        const n=Math.max(4,Math.min(24,Math.round(w/.029)));
        for(let i=0;i<n;i++) solid(l*.98,.006,w*.55/n,0,y-.006,w*((i+.5)/n-.5),body);
        for(const side of [-1,1]){
          solid(length*.74,.004,width*.082,0,y-.001,side*width*.412,dark);
          const blade=solid(length*.70,.005,width*.052,0,y-.007,side*width*.412,alloy);
          blade.rotation.x=side*.28;
          solid(length*.082,.004,width*.74,side*length*.412,y-.001,0,dark);
          const other=solid(length*.052,.005,width*.70,side*length*.412,y-.007,0,alloy);
          other.rotation.z=side*.28;
        }
        solid(length*.047,.004,width*.019,length*.419,y-.004,width*.443,mat('#6a847c'));
      }else{
        solid(length*.91,.005,width*.29,0,y-.001,-width*.21,dark);
        for(const side of [-1,1]){
          const blade=solid(length*.88,.004,width*.075,0,y-.008,-width*.21+side*width*.07,alloy);
          blade.rotation.x=.32;
        }
        solid(length*.73,.005,width*.34,-length*.085,y-.001,width*.20,dark);
        const n=Math.max(5,Math.min(32,Math.round(length/.042)));
        for(let i=0;i<n;i++){
          const x=length*(.73*((i+.5)/n-.5)-.085);
          solid(length*.40/n,.006,width*.34,x,y-.006,width*.20,body);
        }
        solid(length*.12,.005,width*.34,length*.375,y-.002,width*.20,alloy);
      }
    } else if(type==='vent'){
      const rim=Math.min(.012,width*.085,length*.055), inner=width-rim*2, run=length-rim*2;
      solid(length,.009,width,0,-.0045,0,dark);
      for(const side of [-1,1]){
        solid(length,.016,rim,0,-.008,side*(width-rim)/2);
        solid(rim,.016,inner,side*(length-rim)/2,-.008,0);
      }
      const n=Math.max(2,Math.min(12,Math.round(inner/.022)));
      for(let i=0;i<n;i++){
        const blade=solid(run,.003,inner*.68/n,0,-.016,inner*((i+.5)/n-.5),alloy);
        blade.rotation.x=-.40;
      }
    } else if(type==='access'){
      const frame=Math.min(length,width)*.022, latchRadius=Math.min(.009,frame);
      solid(length,.009,width,0,-.0045,0,alloy);
      solid(length-frame,.004,width-frame,0,-.01,0,dark);
      solid(length-2*frame,.005,width-2*frame,0,-.014,0);
      for(const side of [-1,1]) solid(length*.08,.003,frame*.65,side*length*.27,-.017,-width*.47,alloy);
      cylinder(latchRadius,.004,0,-.018,alloy,root,width*.40);
      solid(latchRadius,.0015,Math.min(.002,frame*.2),0,-.020,width*.40,dark);
    } else if(type==='curtain'){
      const depth=Math.min(.07,width*.28), lip=width*.055;
      solid(length,.006,width,0,-.003,0,mat('#4e5456',{roughness:.85}));
      for(const side of [-1,1]){
        solid(length,depth,lip,0,-depth/2,side*(width-lip)/2);
        solid(length*.98,depth*.21,lip*.94,0,-depth*.19,side*width*.20,alloy);
      }
      const count=Math.max(2,Math.min(18,Math.round(length/.16)));
      for(let i=0;i<count;i++) solid(lip,depth*.15,lip,length*((i+.5)/count-.5),-depth*.32,width*.20);
    } else {
      const radius=width/2,depth=Math.min(.022,radius*.32);
      cone(radius,radius*.98,depth,0,-depth/2,body);
      ring(radius*.71,radius*.95,0,-depth-.001,alloy);
      cylinder(radius*.72,.004,0,-depth-.0013,dark);
      cone(radius*.48,radius*.60,.005,0,-depth-.0038,reflector);
      cylinder(radius*.44,.003,0,-depth-.006,luminous);
      offset=depth+.011;
    }
    const sites=registerFixtureLights(room,root,f,mount,offset,length,implicit,context);
    mountFixtureModel(root,f,mount,sites,context?.worldY ?? 0);
    if (!implicit && sites.length){
      // From above the mount, the housing obscures the lens that faces the room.
      const geometry=['linear','track'].includes(type)
        ? new THREE.PlaneGeometry(length*.72,width*.52)
        : new THREE.CircleGeometry(Math.min(.046,width*.36),24);
      const indicator=mesh(geometry,luminous,0,.002,0);
      indicator.rotation.x=-Math.PI/2;
      indicator.receiveShadow=false;
      indicator.userData.fixtureId=f.id;
      indicator.visible=opt.night;
      fixtureIndicators.push(indicator);
    }
  }
  function registerFixtureLights(room, root, fixture, mount, offset, length, implicit, context){
    const type=fixture.type, level=(fixture.intensity??100)/100;
    if (!level || !['downlight','spot','pendant','linear','track'].includes(type)) return [];
    const color='#'+warmLight(fixture.kelvin).getHexString();
    const pitch=(fixture.tilt??0)*Math.PI/180, rotation=root.rotation.y;
    const directed=!implicit && ['track','spot','downlight'].includes(type);
    const direction=directed ? new THREE.Vector3(Math.sin(pitch),-Math.cos(pitch),0).applyAxisAngle(upAxis,rotation) : null;
    let positions=[];
    if (type==='track'||type==='spot'){
      // Derive the origin from the visible lens, including its head pivot, tilt and rotation.
      root.updateWorldMatrix(true,true);
      root.traverse(part=>{
        if (part.isMesh && part.material.userData.brightness!==undefined){
          positions.push(part.getWorldPosition(new THREE.Vector3()).addScaledVector(direction,.008));
        }
      });
    } else {
      const offsets=type==='linear' && length>.55 ? [-length*.28,length*.28] : [0];
      positions=offsets.map(x=>{
        const position=new THREE.Vector3(x,0,0).applyAxisAngle(upAxis,rotation).add(root.position);
        position.y=(context?.worldY ?? 0)+mount-offset;
        return position;
      });
    }
    const power=implicit ? 10 : ({spot:20,track:14,downlight:16,pendant:9,linear:8})[type];
    const sites=positions.map(position=>({floorId:context?.id,roomId:room.id,position,direction,color,fixtureId:fixture.id,fixtureType:type,implicit,
      power:level*power/(type==='linear'?positions.length:1),range:directed?9:7,angle:type==='downlight'?.67:.39}));
    lightSites.push(...sites);
    return sites;
  }
  function ceilingEdge(group,def,zones,edge,base,openings=[]){
    const zone=zones.find(z=>z.id===edge.zoneId);
    const surface=edge.hole!=null ? {poly:zone.holes[edge.hole]} : (zone||def);
    const points=ceilingModel.edgePoints(surface,edge.edge);
    const width=M(edge.width), depth=M(edge.depth), mount=base-M(zone?.drop||0);
    const sign=(isClockwise(ceilingModel.outline(surface)) ? 1 : -1)*(edge.hole!=null ? -1 : 1);
    const cove=edge.type==='cove', material=cove ? lens(edge.color,.65,'ceiling') : mat(edge.color,{roughness:.75}, 'ceiling');
    const spans=[]; let totalLength=0;
    for (let i=1;i<points.length;i++){
      const [a,b]=[points[i-1],points[i]], dx=M(b[0]-a[0]), dz=M(b[1]-a[1]);
      if (duplex3d?.pointInVoid({voids:openings},(a[0]+b[0])/2,(a[1]+b[1])/2)) continue;
      const len=Math.hypot(dx,dz); if (!len) continue;
      const strip=new THREE.Group();
      strip.position.set(wx((a[0]+b[0])/2)-sign*dz/len*width/2,mount,wz((a[1]+b[1])/2)+sign*dx/len*width/2);
      strip.rotation.y=-Math.atan2(dz,dx); group.add(strip);
      if (cove){
        const liner=mat('#c3b9a6', {}, 'ceiling');
        for (const side of [-1,1]){
          const lip=new THREE.Mesh(new THREE.BoxGeometry(len,depth,width*.12),liner);
          lip.position.set(0,-depth/2,side*width*.44); strip.add(watchXray(lip, 'ceiling'));
        }
        const led=new THREE.Mesh(new THREE.BoxGeometry(len,.003,width*.70),material);
        led.position.y=-Math.max(.003,depth*.22); strip.add(watchXray(led, 'ceiling'));
        spans.push({a,b,len,start:totalLength}); totalLength+=len;
      }else{
        const trim=new THREE.Mesh(new THREE.BoxGeometry(len,depth,width),material);
        trim.position.y=-depth/2; strip.add(watchXray(trim, 'ceiling'));
      }
    }
    // Sample by arclength so curved and long coves wash the wall along their length.
    const samples=Math.min(6,Math.ceil(totalLength/1.65));
    for(let i=0;i<samples;i++){
      const along=totalLength*(i+.5)/samples;
      const span=spans.find(s=>along<=s.start+s.len);
      const t=(along-span.start)/span.len, dx=span.b[0]-span.a[0], dz=span.b[1]-span.a[1];
      const inset=width*.5+.035;
      const position=new THREE.Vector3(wx(span.a[0]+t*dx)-sign*M(dz)/span.len*inset,(buildFloorContext?.worldY ?? 0)+mount-depth-.042,
        wz(span.a[1]+t*dz)+sign*M(dx)/span.len*inset);
      lightSites.push({floorId:buildFloorContext?.id,roomId:def.id,position,color:edge.color,
        power:Math.min(2.4,1.25*totalLength/samples),range:2.6,direction:null});
    }
  }
  function buildCeiling(def,openAir,bay,{data=ceiling(),aboveVoids=[]}={}){
    const design=ceilingModel.room(data,def.id), h=M(ceilingModel.baseHeight(data,def.id));
    const openings = crossingVoids(def.poly,aboveVoids);
    const throughOpening = (x,y) => duplex3d?.pointInVoid({voids:openings},x,y);
    const group=new THREE.Group();
    group.userData.room=def.id; group.userData.height=h; group.userData.footprint=def.poly; ceilingG.add(group);
    if (!openAir){
      const geom=levelGeometry(def.poly,openings,0,true);
      const original=new THREE.Mesh(geom,mat(design.color || ceilingModel.defaultColor,{roughness:.97}, 'ceiling'));
      original.userData.baseCeiling=true;
      if(design.finish) original.userData.finish=design.finish;
      original.position.y=h; group.add(watchXray(original, 'ceiling'));
    }
    ceilingModel.shapes(data,def).forEach((shape,i)=>{
      const mesh=surfaceMesh(shape,h,def,i,crossingVoids(shape.poly,openings));
      mesh.userData.zone=shape.id; group.add(mesh);
    });
    for(const edge of design.edges) ceilingEdge(group,def,design.zones,edge,h,openings);
    if (design.fixtures.length){
      const fixtures=new THREE.Group();
      group.userData.fixtures=fixtures;group.add(fixtures);
      for(const f of design.fixtures) if (!throughOpening(f.x,f.y)) fixtureMesh(def,fixtures,f,M(ceilingModel.fixtureHeight(data,def,f)));
    }
    // Previously saved designs did not store lamps. Retain their implied room light until edited.
    if (!openAir && !bay && def.at && !throughOpening(...def.at) && !Object.hasOwn(data?.rooms||{},def.id)){
      const fixture = new THREE.Group();
      group.userData.implicitFixture = fixture;
      group.add(fixture);
      fixtureMesh(def,fixture,{type:'downlight',width:440,x:def.at[0],y:def.at[1]},h,true);
    }
  }
  const ceilingLayerChoice = () => ceilingWorkspace() ? ceilingWorkspaceLayer : opt.ceiling;
  function ceilingLayerVisible(){ return ceilingLayerChoice() ?? (ceilingWorkspace() || opt.mode === 'walk' || Boolean(roomView.id)); }

  function updateCeilingVisibility(){
    const full=opt.cut===FULL_WALL_MODE && grow>.99;
    ceilingG.visible=full && (captureView || ceilingLayerVisible());
    lampG.visible=opt.night && grow>.99;
    for (const {ceilings} of renderedFloors.values()) if (ceilings!==ceilingG){
      const showWholeFloor=!roomView.id || opt.mode==='walk';
      const showEnclosure=Boolean(roomView.id) && duplexDisplayMode()==='building' &&
        ceilings.children.some(group=>enclosureRoom(group,roomView.id));
      ceilings.visible=ceilingG.visible && (showWholeFloor || showEnclosure);
      for (const group of ceilings.children) group.visible=showWholeFloor || enclosureRoom(group,roomView.id);
    }
    if (!ceilingG.visible) return;
    const wholeCeiling=!captureView && ceilingLayerVisible() && opt.mode==='orbit' && !roomView.id;
    const planOrigin=PC(), px=planOrigin.x+camera.position.x*1000, py=planOrigin.y+camera.position.z*1000;
    for(const group of ceilingG.children){
      const {room,footprint,height}=group.userData;
      const selected=roomView.id===room || attachedBays.some(b=>b.roomId===roomView.id && b.id===room);
      group.visible=wholeCeiling || opt.mode==='walk' || (camera.position.y<height+.05 &&
        (roomView.id ? selected : App.assistant.pointInPoly(px,py,footprint)));
    }
  }
  function resizeLightPool(pool, count, spot){
    while (pool.length>count){
      const light=pool.pop();
      lampG.remove(light);
      light.shadow.dispose();
    }
    while (pool.length<count){
      const light=spot ? new THREE.SpotLight(0xffffff,0,8,.6,.42,2) : new THREE.PointLight(0xffffff,0,8,2);
      // Only the nearest light of each kind gets a shadow map. Shadow maps are reused between edits.
      light.castShadow=pool.length===0 && (spot || !App.core.COARSE);
      if (light.castShadow){
        light.shadow.mapSize.setScalar(spot ? 512 : 256);
        light.shadow.camera.near=.035;
        light.shadow.bias=-.00035; light.shadow.normalBias=.012;
        light.shadow.autoUpdate=false; light.shadow.needsUpdate=true;
      }
      pool.push(light); lampG.add(light);
    }
  }

  function activeLightSites(showFurniture){
    return showFurniture ? lightSites.concat(furnitureLightSites) : lightSites;
  }
  function lightInRoom(site){
    if (site.floorId && site.floorId!==building?.activeFloorId && duplexDisplayMode()!=='building') return false;
    return !roomView.id || site.roomId===roomView.id || attachedBays.some(bay=>bay.id===site.roomId && bay.roomId===roomView.id);
  }
  const lastLightPosition=new THREE.Vector3(Infinity,Infinity,Infinity);
  let lastLightUpdate=-Infinity, lastLightRoom, furnitureWasLit=false;
  function updateRoomLights(force, now=performance.now()){
    lampG.visible=opt.night && grow>.99;
    if (!force && (!lampG.visible || now-lastLightUpdate<160)) return;
    lastLightUpdate=now;
    const focus=opt.mode==='walk' || roomView.id ? camera.position : orbit.target;
    const includeFurniture=ordinaryFurnitureVisible() && furnGrow>.99;
    const doorsMoving=doors.some(d=>Math.abs(Number(d.open)-d.progress)>.003);
    if (!force && !doorsMoving && lastLightRoom===roomView.id && includeFurniture===furnitureWasLit &&
        focus.distanceToSquared(lastLightPosition)<.015) return;
    lastLightRoom=roomView.id;
    furnitureWasLit=includeFurniture;
    if (lampG.visible) lastLightPosition.copy(focus);
    else lastLightPosition.set(Infinity,Infinity,Infinity);
    const visible=lampG.visible ? activeLightSites(includeFurniture).filter(site=>site.power>0 && lightInRoom(site)) : [];
    let nearRoom=roomView.id;
    if (!nearRoom && opt.mode==='walk'){
      const origin=PC(), x=origin.x+focus.x*1000, y=origin.y+focus.z*1000;
      const floor=buildingFloor(walkingSurface?.floorId);
      const rooms=floor && floor.id!==building.activeFloorId ? floor.plan.rooms : App.store.ROOMS;
      nearRoom=rooms.find(r=>App.assistant.pointInPoly(x,y,ceilingModel.outline(r)))?.id;
    }
    const score=site=>site.position.distanceToSquared(focus)+(nearRoom && site.roomId!==nearRoom ? 64 : 0);
    const ranked=visible.map(site=>({site,score:score(site)})).sort((a,b)=>a.score-b.score);
    const rooms=new Set(), fixtures=new Set(), roomLights=[], fixtureLights=[], extraLights=[];
    for (const {site} of ranked){
      const firstInRoom=opt.mode==='orbit' && !roomView.id && site.roomId && !rooms.has(site.roomId);
      const firstForFixture=site.fixtureId && !fixtures.has(site.fixtureId);
      if (firstInRoom) roomLights.push(site);
      else if (firstForFixture) fixtureLights.push(site);
      else extraLights.push(site);
      if (site.roomId) rooms.add(site.roomId);
      if (site.fixtureId) fixtures.add(site.fixtureId);
    }
    const selected=roomLights.concat(fixtureLights,extraLights).slice(0,App.core.COARSE ? 12 : 16);
    const points=selected.filter(site=>!site.direction), spots=selected.filter(site=>site.direction);
    if (lampG.visible){
      resizeLightPool(pointPool,points.length,false);
      resizeLightPool(spotPool,spots.length,true);
    }
    function assign(pool,list){
      pool.forEach((light,i)=>{
        const site=list[i];
        light.intensity=site?.power??0;
        if (!site){ light.userData.site=null; return; }
        const changed=light.userData.site!==site;
        light.userData.site=site;
        light.position.copy(site.position); light.color.set(site.color); light.distance=site.range;
        if (light.isSpotLight){
          light.angle=site.angle;
          light.target.position.copy(site.position).add(site.direction); light.target.updateMatrixWorld();
        }
        if (light.castShadow && (force || changed || doorsMoving)) light.shadow.needsUpdate=true;
      });
    }
    assign(pointPool,points); assign(spotPool,spots);
  }

  function lightingDiagnostics(){
    const describe = site => ({roomId:site.roomId, fixtureId:site.fixtureId, fixtureType:site.fixtureType,
      ...(site.floorId ? {floorId:site.floorId, elevation:site.position.y*1000+(activeBuildingFloor()?.elevation ?? 0)} : {}),
      implicit:Boolean(site.implicit), kind:site.direction ? 'spot' : 'point', intensity:site.power});
    return {
      night:opt.night,
      sources:lightSites.map(describe),
      visibleIndicators:fixtureIndicators.filter(visibleInScene).map(indicator=>indicator.userData.fixtureId),
      assigned:[...pointPool,...spotPool].flatMap(light => light.userData.site
        ? [{...describe(light.userData.site), shadow:light.castShadow}] : []),
    };
  }

  function buildArch(){
    archBuilds++;
    const previousDoors = new Map(doorPlanRev === App.store.planRev
      ? doors.map(d => [JSON.stringify([d.floorId,d.key]), d.open]) : []);
    doorPlanRev = App.store.planRev;
    resetSceneModels(archUp,openingModelIds);
    resetSceneModels(ceilingG,fixtureModelIds);
    for (const {up,furniture,ceilings} of renderedFloors.values()) if (up!==archUp){
      resetSceneModels(up,openingModelIds);
      resetSceneModels(furniture,passiveModelIds);
      resetSceneModels(ceilings,fixtureModelIds);
    }
    applyTransparency(0);
    xrayMats.clear(); xrayMeshes.clear();
    clearGroup(archFloor); clearGroup(archUp); clearGroup(ceilingG);
    clearGroup(stackedFloors); clearGroup(connectedStairs);
    renderedFloors.clear();
    mountedFixtures.clear();selKey=null;
    lensMaterials.forEach(m=>m.dispose()); lensMaterials.clear(); lightSites.length = 0; fixtureIndicators.length = 0;
    doors.length = 0; colliders = [];

    const activeFloor = activeBuildingFloor();
    const activeContext = {
      id:activeFloor?.id,worldY:0,up:archUp,slab:archFloor,ceilings:ceilingG,ceilingData:ceiling(),colliders,solids:[],wallFaces:[],
    };
    const activePlan = App.store.PLAN, layout = App.windowHeight.layout(ceiling());
    attachedBays = layout.bays;
    if (activeFloor) renderedFloors.set(activeFloor.id,activeContext);
    buildFloorContext = activeContext;
    try {
      buildFloor({
        plan:activePlan,rooms:App.store.ROOMS,wins:App.store.WINS,data:ceiling(),layout,
        floor:activeFloor,roomState:App.store.roomState,previousDoors,
      });
    } finally { buildFloorContext = null; }
    ground.position.y = -.015;
    if (activeFloor){
      for (const floor of building.floors){
        if (floor.id===activeFloor.id) continue;
        buildPassiveFloor(floor,previousDoors);
      }
      buildWallSeams();
      buildTopEnclosures();
      buildStairFlights(activeFloor);
      ground.position.y += M(Math.min(...building.floors.map(floor=>floor.elevation))-activeFloor.elevation);
    }
    const sceneBounds = buildingBounds();
    // 阴影相机跟着方案大小走，换大户型也不会被裁掉。
    const ext = Math.max(sceneBounds.x,sceneBounds.z) + 3;
    Object.assign(sun.shadow.camera, {left:-ext, right:ext, top:ext, bottom:-ext, near:1, far:ext*4});
    sun.shadow.camera.updateProjectionMatrix();
    trimFurnitureModels();
    applyGrow();
  }

  function buildPassiveFloor(floor,previousDoors){
    const {plan,state} = floor;
    const rooms = plan.rooms.map(r=>r.arcs?.length ? {...r,vertices:r.poly,poly:App.geom.roomOutline(r)} : r);
    const furnitureItems=(Array.isArray(state.furniture) ? state.furniture : []).map(App.geom.normalizeFurn).filter(Boolean);
    const savedCeiling=ceilingModel.normalize(state.ceiling,plan.rooms);
    const {ceiling:normalizedCeiling,furniture:items}=App.ceilingFurniture.split(savedCeiling,furnitureItems);
    const data=App.ceilingFurniture.project(normalizedCeiling,items,rooms);
    const walls = plan.walls.map(w=>{
      if (Array.isArray(w)) return w;
      const curve=App.geom.curvedSpan(w);
      return [...App.geom.curveBounds(curve),w.kind,w.height,curve];
    });
    const wins = plan.wins.map(w=>{
      if (Array.isArray(w)) return w;
      const curve=App.geom.curvedSpan(w);
      return [...App.geom.curveBounds(curve),curve];
    });
    const demolished=Array.isArray(state.demolished) ? state.demolished : [];
    const layout=App.windowHeight.resolveLayout(plan,walls,wins,rooms,data,demolished);
    const root=new THREE.Group(), up=new THREE.Group(), slab=new THREE.Group(), ceilings=new THREE.Group(), furniture=new THREE.Group();
    const worldY=M(floor.elevation-activeBuildingFloor().elevation);
    root.position.y=worldY;
    root.add(up,slab,ceilings,furniture); stackedFloors.add(root);
    const context={id:floor.id,worldY,up,slab,ceilings,ceilingData:data,furniture,colliders:[],solids:[],wallFaces:[]};
    renderedFloors.set(floor.id,context);
    // The shared mesh builders work in floor-relative coordinates. The parent group
    // applies the elevation after windows, clipping and mounting geometry are resolved.
    const previous=[archUp,archFloor,ceilingG,colliders];
    [archUp,archFloor,ceilingG,colliders]=[up,slab,ceilings,context.colliders];
    buildFloorContext=context;
    try {
      buildFloor({
        plan,rooms,wins,data,layout,floor,previousDoors,
        roomState:id=>state.rooms?.[id],
      });
    } finally {
      [archUp,archFloor,ceilingG,colliders]=previous;
      buildFloorContext=null;
    }
    const usedTops=new Set(items.flatMap(({placement:p})=>p?.kind==='surface' && p.surface==='top' ? [p.hostId] : []));
    for (const item of items){
      if (isCeilingFurniture(item) || stairRepresented(item,floor.id)) continue;
      addFurnitureToScene(item,usedTops.has(item.id),furniture,passiveModelIds);
    }
  }

  function buildWallSeams(){
    // The cap touches the wall at both levels; prefer it where the contact faces share the same depth.
    const material=mat('#ffffff',{roughness:.93,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1},'wall');
    const levels=building.floors.slice().sort((a,b)=>a.elevation-b.elevation);
    for (let index=1;index<levels.length;index++){
      const lower=levels[index-1], upper=levels[index];
      const lowerScene=renderedFloors.get(lower.id), upperScene=renderedFloors.get(upper.id);
      const patches=duplex3d.wallSeamPatches(lowerScene.wallFaces,upperScene.wallFaces,upper.elevation-lower.elevation,
        slabThickness*1000,triangulatePlanRing);
      const positions=[];
      let patchCount=0;
      for (const {poly,depth} of patches){
        const thickness=M(depth), openings=crossingVoids(poly,upper.voids);
        const patch=levelGeometry(poly,openings,thickness);
        const triangles=patch.index ? patch.toNonIndexed() : patch;
        const vertices=triangles.getAttribute('position');
        if (vertices.count) patchCount++;
        for (let vertex=0;vertex<vertices.count;vertex++){
          positions.push(vertices.getX(vertex),vertices.getY(vertex)-thickness,vertices.getZ(vertex));
        }
        if (triangles!==patch) triangles.dispose();
        patch.dispose();
      }
      if (!patchCount) continue;
      // A continuous façade can have many curved wall pieces. Submit their shared
      // material and level as one mesh instead of one draw call per clipped patch.
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
      geometry.computeVertexNormals();
      const seam=new THREE.Mesh(geometry,material);
      seam.castShadow=seam.receiveShadow=true;
      seam.userData.floorSeam=true;
      seam.userData.seamPatches=patchCount;
      upperScene.slab.add(watchXray(seam,'wall'));
    }
  }

  const indoorOpeningName=/^(?:(?:客餐?[厅廳]|起居室|餐[厅廳]|[门門][厅廳]|大堂|室[内內](?:中庭)?)(?:上空|挑空)(?:区(?:域)?|洞口)?|(?:living(?: room)?|dining(?: room)?|entry hall|(?:indoor|interior)(?: atrium)?)\s+(?:void|open to below|double[- ]height))$/i;
  const stairOpeningName=/^(?:楼梯(?:洞口|开口|上空|井)|樓梯(?:洞口|開口|上空|井)|stair(?:well)?\s+(?:void|opening))$/i;
  const openSkyLabel=/露天|天井|露[台臺]|庭院|室外|无顶|無頂|\b(?:open[ -]?to[ -]?sky|roofless|uncovered|courtyard|outdoor|sky[ -]void|sky[ -]opening)\b/i;
  const openSkyOpening=opening=>openSkyLabel.test(opening.name) || openSkyLabel.test(opening.id.replaceAll('_',' '));
  const ceilingEnclosureUnavailable=room=>outdoors(room) || isBay(room) || openSkyLabel.test(room.name);
  const enclosureRoom=(group,id)=>Boolean(group.userData.openingEnclosure && group.userData.sourceFloorId===building?.activeFloorId &&
    group.userData.sourceRooms.includes(id));
  const enclosureRooms=floor=>floor.id===building.activeFloorId ? App.store.ROOMS :
    floor.plan.rooms.map(room=>room.arcs?.length ? {...room,poly:App.geom.roomOutline(room)} : room);
  const areaOfFaces=faces=>faces.reduce((sum,[[ax,ay],[bx,by],[cx,cy]])=>sum+((bx-ax)*(cy-ay)-(by-ay)*(cx-ax))/2,0);

  function buildTopEnclosures(){
    const floors=building.floors.slice().sort((a,b)=>a.elevation-b.elevation);
    const [below,top]=floors.slice(-2);
    if (!below || !top.voids.length) return;
    const topContext=renderedFloors.get(top.id);
    const lower=enclosureRooms(below), upper=enclosureRooms(top);
    const interior=lower.filter(room=>!ceilingEnclosureUnavailable(room));
    if (!interior.length) return;
    const lowerCeiling=renderedFloors.get(below.id).ceilingData;
    const upperCeiling=topContext.ceilingData;
    const h=M(ceilingModel.baseHeight(upperCeiling));
    const material=mat(ceilingModel.defaultColor,{roughness:.97},'ceiling');
    const sky=[...upper.filter(ceilingEnclosureUnavailable),...lower.filter(ceilingEnclosureUnavailable),
      ...top.voids.filter(openSkyOpening)];
    const excluded=[...upper,...sky];
    const covered=[];
    const sourceRooms=new Set();
    const stairs=building.stairs.filter(stair=>stair.fromFloorId===below.id && stair.toFloorId===top.id);
    for (const opening of top.voids){
      if (openSkyOpening(opening)) continue;
      const label=opening.name.trim();
      if (!indoorOpeningName.test(label) &&
          !(stairOpeningName.test(label) && stairs.some(stair=>duplex3d.stairCrossesOpening(stair.path,opening)))) continue;
      const relevant=interior.flatMap(room=>{
        const overlap=duplex3d.intersectRings(opening.poly,room.poly,triangulatePlanRing);
        return overlap.length ? [{room,overlap}] : [];
      });
      if (!relevant.length) continue;
      const total=areaOfFaces(duplex3d.cutFloorRing(opening.poly,[],triangulatePlanRing));
      const unmatched=areaOfFaces(duplex3d.cutFloorRing(opening.poly,relevant.map(({room})=>room),triangulatePlanRing));
      // The slab drawing supplies the wall-side edge. Use it when discrepancies
      // with the net room outlines are small, otherwise only cap confirmed overlap.
      const regions=unmatched<=total*.1 ? [opening.poly] : relevant.flatMap(({overlap})=>overlap);
      const group=new THREE.Group();
      group.userData={room:null,height:h,footprint:opening.poly,openingEnclosure:opening.id,
        sourceFloorId:below.id,sourceRooms:relevant.map(({room})=>room.id)};
      const initialExclusions=excluded.slice(), drawn=[];
      for (const poly of regions){
        const masks=crossingVoids(poly,excluded);
        const geometry=levelGeometry(poly,masks,0,true);
        if (!geometry.getAttribute('position').count){ geometry.dispose(); continue; }
        const enclosure=new THREE.Mesh(geometry,material);
        enclosure.position.y=h;
        enclosure.userData.openingEnclosure=opening.id;
        group.add(watchXray(enclosure,'ceiling'));
        drawn.push({poly});
        excluded.push({poly});
      }
      if (!drawn.length) continue;
      covered.push(...drawn);
      for (const id of group.userData.sourceRooms) sourceRooms.add(id);
      topContext.ceilings.add(group);
      const mounts=relevant.map(({room})=>room).filter(room=>room.at && !Object.hasOwn(lowerCeiling?.rooms ?? {},room.id) &&
        duplex3d.pointInVoid({voids:drawn},...room.at) && !duplex3d.pointInVoid({voids:initialExclusions},...room.at));
      if (mounts.length){
        const fixtures=new THREE.Group();
        group.userData.implicitFixture=fixtures;
        group.add(fixtures);
        for (const room of mounts) fixtureMesh(room,fixtures,{type:'downlight',width:440,x:room.at[0],y:room.at[1]},h,true,topContext);
      }
    }
    if (!covered.length) return;
    const ordinary=upper.filter(room=>!ceilingEnclosureUnavailable(room));
    const current=top.id===building.activeFloorId;
    const plan=current ? App.store.PLAN : top.plan;
    const demolished=(current ? App.store.state : top.state).demolished ?? [];
    const walls=plan.walls.filter((wall,index)=>Array.isArray(wall) && !demolished.includes('w'+index));
    // A join can meet another partition at right angles. The second pass only
    // uses already proven closures to resolve those short intersections.
    for (let pass=0;pass<2;pass++){
      const strips=walls.flatMap(wall=>enclosureWallStrips(wall,ordinary,covered,sky));
      const joins=[];
      for (const poly of strips){
        const masks=crossingVoids(poly,excluded);
        const geometry=levelGeometry(poly,masks,0,true);
        if (!geometry.getAttribute('position').count){ geometry.dispose(); continue; }
        const group=new THREE.Group();
        group.userData={room:null,height:h,footprint:poly,openingEnclosure:'partition',
          sourceFloorId:below.id,sourceRooms:[...sourceRooms]};
        const mesh=new THREE.Mesh(geometry,material);
        mesh.position.y=h;
        mesh.userData.openingEnclosure='partition';
        group.add(watchXray(mesh,'ceiling'));
        topContext.ceilings.add(group);
        joins.push({poly});
        excluded.push({poly});
      }
      if (!joins.length) break;
      covered.push(...joins);
    }
  }

  function enclosureWallStrips(wall,ordinary,covered,sky){
    const along=alongAxis(wall), across=1-along, from=wall[along], to=wall[along+2];
    // Probe just beyond both wall faces to distinguish interior partitions from
    // parapets and the borders of patios or explicit open-to-sky shafts.
    const sides=[wall[across]-.5,wall[across+2]+.5];
    const cuts=new Set([from,to]);
    for (const {poly} of [...ordinary,...covered,...sky]) for (const side of sides){
      for (let i=0;i<poly.length;i++){
        const a=poly[i], b=poly[(i+1)%poly.length];
        if ((a[across]>side)===(b[across]>side)) continue;
        const at=a[along]+(b[along]-a[along])*(side-a[across])/(b[across]-a[across]);
        if (at>from && at<to) cuts.add(at);
      }
    }
    const boundary=[...cuts].sort((a,b)=>a-b);
    const point=(alongValue,acrossValue)=>along===0 ? [alongValue,acrossValue] : [acrossValue,alongValue];
    const classify=coordinates=>{
      if (duplex3d.pointInVoid({voids:sky},...coordinates)) return 0;
      if (duplex3d.pointInVoid({voids:covered},...coordinates)) return 2;
      return duplex3d.pointInVoid({voids:ordinary},...coordinates) ? 1 : 0;
    };
    return boundary.slice(1).flatMap((end,index)=>{
      const start=boundary[index], mid=(start+end)/2;
      const [left,right]=sides.map(side=>classify(point(mid,side)));
      if (!left || !right || (left!==2 && right!==2) || end-start<.01) return [];
      const rect=wall.slice(0,4);
      rect[along]=start;
      rect[along+2]=end;
      return [wallOutline({rect})];
    });
  }

  function stairRepresented(item,floorId){
    if (!building || !item.parts?.some(part=>part.shape==='stairs' || part.shape==='winder')) return false;
    return building.stairs.some(stair=>(stair.fromFloorId===floorId || stair.toFloorId===floorId) &&
      stair.path.some(([x,y])=>Math.abs(x-item.cx)<=item.w/2+stair.width/2 && Math.abs(y-item.cy)<=item.d/2+stair.width/2));
  }

  function buildStairFlights(activeFloor){
    const treadMaterial=mat('#ae815e',{roughness:.68},'wall');
    for (const stair of building.stairs){
      const flight=new THREE.Group();
      flight.userData.stairId=stair.id;
      connectedStairs.add(flight);
      for (const tread of duplex3d.stairTreads(stair)){
        const top=M(tread.elevation-activeFloor.elevation), height=M(tread.height);
        const mesh=box(M(tread.depth),height,M(tread.width),treadMaterial,wx(tread.x),top-height,wz(tread.y));
        mesh.rotation.y=-tread.heading;
        mesh.userData.elevation=tread.elevation;
        flight.add(watchXray(mesh,'wall'));
      }
    }
  }

  function floorSlabDepth(floor,rooms){
    if (!floor) return 0;
    const below=building.floors.filter(candidate=>candidate.elevation<floor.elevation).at(-1);
    if (!below) return 0;
    const activeBelow=below.id===building.activeFloorId;
    const lowerRooms=activeBelow ? App.store.ROOMS : below.plan.rooms;
    const lowerCeiling=activeBelow ? ceiling() : ceilingModel.normalize(below.state.ceiling,lowerRooms);
    const rise=floor.elevation-below.elevation;
    const footprints=rooms.filter(room=>!isBay(room)).map(room=>room.poly);
    let depth=slabThickness;
    for (const room of lowerRooms){
      if (outdoors(room) || isBay(room)) continue;
      // Keep this estimated slab above any known interior ceiling it covers.
      // A small gap keeps the authored ceiling finish clear of the structural face.
      const available=M(rise-ceilingModel.baseHeight(lowerCeiling,room.id)-2);
      if (available<=0 || available>=depth) continue;
      const outline=!activeBelow && room.arcs?.length ? App.geom.roomOutline(room) : room.poly;
      const covered=footprints.some(poly=>duplex3d.intersectRings(outline,poly,triangulatePlanRing).some(overlap=>{
        const openings=crossingVoids(overlap,floor.voids);
        return !openings.length || duplex3d.cutFloorRing(overlap,openings,triangulatePlanRing).length>0;
      }));
      if (covered) depth=available;
    }
    return depth;
  }

  function buildFloor({plan,rooms,wins,data,layout,floor,roomState,previousDoors}){
    const {walls,bays}=layout;
    const top=opt.cut === FULL_WALL_MODE ? M(ceilingModel.baseHeight(data)) : opt.cut;
    const nextFloor = floor && building.floors
      .filter(candidate=>candidate.elevation>floor.elevation)
      .sort((a,b)=>a.elevation-b.elevation)[0];
    const aboveVoids = nextFloor?.voids ?? [];
    const depth=floorSlabDepth(floor,rooms);
    const soffit=depth ? mat(ceilingModel.defaultColor,{roughness:.97},'slab') : null;
    const bayById = new Map(bays.map(bay => [bay.id,bay]));
    for (const r of rooms){
      const savedMaterial=roomState(r.id)?.mat;
      const kind=plan.materials?.[savedMaterial] ? savedMaterial : r.mat;
      const m=floorMat(kind,plan.materials?.[kind]?.sw);
      const bay=bayById.get(r.id), openAir=outdoors(r);
      const structuralSlab=Boolean(depth && !bay);
      const thickness=bay ? M(bay.sill) : depth;
      const voids=crossingVoids(r.poly,floor?.voids);
      const geo=levelGeometry(r.poly,voids,thickness,false,structuralSlab);
      let materials=m;
      if (structuralSlab) materials=[m,soffit];
      else if (bay && thickness && !voids.length) materials=[m,mat('#e9e4da',{},'floor')];
      const fl=new THREE.Mesh(geo,materials);
      fl.receiveShadow=true; fl.userData.room=r.id; fl.userData.slab=!bay;
      if (bay){ fl.castShadow=true; archUp.add(fl); }
      else {
        if (structuralSlab) { fl.position.y=-thickness; fl.castShadow=true; }
        archFloor.add(fl);
      }
      watchXray(fl,'floor');
      buildCeiling(r,openAir,bay,{data,aboveVoids});
    }
    const models=plan.openingModels ?? {}, floorOpenings=new Map();
    const floorEntries=[...plan.doors.map((opening,i)=>[`door${i}`,opening]),
      ...plan.slides.map((opening,i)=>[`slide${i}`,opening])];
    for (const [doorId,opening] of floorEntries){
      if (models[doorId]?.cut !== true) continue;
      const {rect}=opening;
      floorOpenings.set(doorId,{doorId,rect,cut:true,sill:0,head:M(App.plan.doorHead(opening)),
        top:opt.cut===FULL_WALL_MODE ? Infinity : top});
    }
    const glazing = buildOpenings(layout,wins,floorOpenings,models,top);
    for (const [id,{rect:[x0,y0,x1,y1]}] of floorEntries){
      if (floorOpenings.get(id)?.supports.length === 0) continue;
      const outline=[[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
      const voids=crossingVoids(outline,floor?.voids), material=mat('#d8d0c0',{roughness:.3});
      const threshold=voids.length ? new THREE.Mesh(levelGeometry(outline,voids,.012),material) :
        box(M(x1-x0),.012,M(y1-y0),material,wx((x0+x1)/2),0,wz((y0+y1)/2));
      threshold.castShadow=false; archFloor.add(threshold);
      if (floor) buildFloorContext.wallFaces.push({poly:outline,bottom:0,top:0});
    }
    bays.forEach(bay => bay.mouths.forEach(edge => {
      const rect = edge.curve ? App.geom.curveBounds(edge.curve) : App.geom.bbox([edge.a,edge.b]);
      colliders.push({rect,edge});
      recordWalkSolid({rect,edge},0,M(bay.sill));
    }));
    glazing.forEach(({rect:r,curve,sill,head,top:windowTop,windowId}) => {
      const first=archUp.children.length;
      const markWindow=()=>{
        const parts=archUp.children.slice(first);
        if (!parts.length) return;
        const group=new THREE.Group(); group.userData.windowId=windowId;
        for (const part of parts){ part.userData.windowId=windowId; group.add(part); }
        archUp.add(group);
        return group;
      };
      colliders.push({rect:r,curve});
      const gTop=Math.min(head,windowTop);
      recordWalkSolid({rect:r,curve},sill,gTop);
      if (curve){ curvedWindow(curve,sill,head,windowTop); markWindow(); return; }
      if (gTop<=sill) return;
      const [x0, y0, x1, y1] = r, hz = (x1-x0) >= (y1-y0), L = M(hz ? x1-x0 : y1-y0), gh = gTop - sill, cx = wx((x0+x1)/2), cz = wz((y0+y1)/2);
      const pane = new THREE.Mesh(new THREE.BoxGeometry(hz ? L : .01, gh, hz ? .01 : L), glassMat); pane.position.set(cx, sill + gh/2, cz); archUp.add(pane);
      const n = Math.max(1, Math.round(L/.9));
      for (let k = 0; k <= n; k++){ const t = -L/2 + k*L/n, mu = new THREE.Mesh(new THREE.BoxGeometry(hz ? .04 : .06, gh, hz ? .06 : .04), frameMat);
        mu.position.set(cx + (hz ? t : 0), sill + gh/2, cz + (hz ? 0 : t)); mu.castShadow = true; archUp.add(mu); }
      const rail=Math.min(.04,gh/2);
      [sill + rail/2, gTop - rail/2].forEach(y => { const tr = new THREE.Mesh(new THREE.BoxGeometry(hz ? L : .06, rail, hz ? .06 : L), frameMat); tr.position.set(cx, y, cz); archUp.add(tr); });
      const fallback=markWindow();
      if (gTop === head) mountOpeningModel(models[windowId],r,sill,gh,{windowId},model=>{
        model.visible=true;
        fallback.visible=false;
      });
    });
    App.plan.groupSwingDoors(plan.doors).forEach(({index, rect, leaves}) => {
      const openingIds=leaves.map(d=>`door${plan.doors.indexOf(d)}`);
      const hostedOpenings=openingIds.map(id=>floorOpenings.get(id)).filter(Boolean);
      if (hostedOpenings.some(opening=>!opening.supports.length)) return;
      const style=openingIds.map(id=>models[id]).find(model=>model?.modelId);
      const doorTop=hostedOpenings.length ? Math.min(...hostedOpenings.map(opening=>opening.top)) : openingTop(rect,walls,top);
      const head=M(App.plan.doorHead(leaves[0]));
      const dh=Math.min(style || leaves[0].head!==undefined ? head : 2.05,doorTop), key=`swing-${index}`;
      let styled;
      const pivots = leaves.map(d => {
        const pivot = new THREE.Group(), length = M(d.len);
        pivot.position.set(wx(d.h[0]), 0, wz(d.h[1]));
        const start = Math.atan2(-d.c[1], d.c[0]), end = Math.atan2(-d.o[1], d.o[0]);
        const turn = Math.atan2(Math.sin(end - start), Math.cos(end - start));
        pivot.add(box(length, dh, .04, mat(d.entry ? '#6b4f3a' : '#efe6d8', {roughness:.5}), length/2));
        if (dh > .05){
          const knob = new THREE.Mesh(new THREE.SphereGeometry(.03, 12, 8), metal());
          knob.position.set(length - .07, Math.min(1, dh - .05), 0); knob.scale.z = 2.2;
          pivot.add(knob);
        }
        return {pivot, length, start, turn};
      });
      const fallback=pivots.map(({pivot})=>pivot);
      const door = addDoor({key, open:previousDoors.get(JSON.stringify([floor?.id,key])) ?? !style, rect, height:dh,
        move(t){
          for (const {pivot, start, turn} of pivots) pivot.rotation.y = start + turn*t;
          showClosedOpening(styled,fallback,t);
        },
        blocks(x, z, r){
          return pivots.some(({pivot, length}) => {
            const a = pivot.rotation.y, px = pivot.position.x, pz = pivot.position.z;
            const dx = Math.cos(a)*length, dz = -Math.sin(a)*length;
            const t = clamp01(((x-px)*dx + (z-pz)*dz)/(length*length));
            return Math.hypot(x - px - t*dx, z - pz - t*dz) < r*.8;
          });
        }});
      door.openingIds=openingIds;
      if (!hostedOpenings.length){
        door.lintel=wallBox(rect,head,doorTop);
        recordWallFace({rect},head,doorTop);
      }
      for (const {pivot} of pivots){
        for (const part of pivot.children) part.userData.door = door;
        archUp.add(pivot);
      }
      if (dh === head) styled=mountOpeningModel(style,rect,0,head,{door},model=>showClosedOpening(model,fallback,door.progress));
    });
    plan.slides.forEach((slide,i) => {
      const {rect,v}=slide, id=`slide${i}`, opening=floorOpenings.get(id);
      if (opening?.supports.length === 0) return;
      const [x0,y0,x1,y1]=rect, head=M(App.plan.doorHead(slide)), slideTop=opening?.top ?? openingTop(rect,walls,top);
      const lintel=opening ? null : wallBox(rect,head,slideTop);
      if (lintel) recordWallFace({rect},head,slideTop);
      const L = M(v ? y1-y0 : x1-x0), ph = Math.min(head, slideTop), pl = L*.55;
      const start = v ? wz(y0) : wx(x0), across = v ? wx((x0+x1)/2) : wz((y0+y1)/2);
      const axis = v ? 'z' : 'x', travel = L - pl, key = `slide-${i}`;
      const panels = [-.02, .02].map(off => {
        const group = new THREE.Group();
        group.position[v ? 'x' : 'z'] = across + off;
        const pane = new THREE.Mesh(new THREE.BoxGeometry(v ? .02 : pl, ph, v ? pl : .02), glassMat);
        pane.position.y = ph/2; group.add(pane);
        if (ph > .06) [ph - .03, .03].forEach(y => {
          const frame = new THREE.Mesh(new THREE.BoxGeometry(v ? .04 : pl, .05, v ? pl : .04), frameMat);
          frame.position.y = y; group.add(frame);
        });
        [-pl/2, pl/2].forEach(at => {
          const frame = new THREE.Mesh(new THREE.BoxGeometry(.04, ph, .04), frameMat);
          frame.position.y = ph/2; frame.position[axis] = at; group.add(frame);
        });
        archUp.add(group);
        return group;
      });
      panels[0].position[axis] = start + pl/2;
      let styled;
      const door = addDoor({key, open:previousDoors.get(JSON.stringify([floor?.id,key])) ?? false, rect, height:ph,
        move(t){
          panels[1].position[axis] = start + pl/2 + travel*(1-t);
          showClosedOpening(styled,panels,t);
        },
        blocks(x, z, r){
          const along = v ? z : x, distance = Math.abs((v ? x : z) - across);
          return distance < r*.8 && along > start - r*.65 && along < panels[1].position[axis] + pl/2 + r*.65;
        }});
      door.lintel = lintel;
      door.openingIds=[id];
      panels.forEach(p => p.children.forEach(mesh => { mesh.userData.door = door; }));
      if (ph === head) styled=mountOpeningModel(models[id],rect,0,head,{door},model=>showClosedOpening(model,panels,door.progress));
    });
  }

  function buildFurn(){
    resetSceneModels(furnG,sceneModelIds);
    clearGroup(furnG);
    furnitureLightSites.length=0;
    const origin=PC();
    const usedTops=new Set(App.store.state.furniture.flatMap(({placement:p})=>p?.kind==='surface' && p.surface==='top' ? [p.hostId] : []));
    for (const f of App.store.state.furniture){
      if (isCeilingFurniture(f) || stairRepresented(f,building?.activeFloorId)) continue;
      const group = addFurnitureToScene(f,usedTops.has(f.id),furnG,sceneModelIds);
      if (!group.userData.emitters) continue;
      group.updateMatrix();
      for (const source of group.userData.emitters){
        const position=source.position.clone().applyMatrix4(group.matrix);
        const x=origin.x+position.x*1000, y=origin.y+position.z*1000;
        const room=App.store.ROOMS.find(r=>App.assistant.pointInPoly(x,y,r.poly));
        const direction=source.direction?.clone().transformDirection(group.matrix);
        furnitureLightSites.push({...source,position,direction,roomId:room?.id});
      }
    }
    trimFurnitureModels();
    selKey = null; applyGrow();
  }

  function syncFurnitureVisibility(){
    const layout = layoutWorkspace();
    furnG.visible = !layout || ordinaryFurnitureVisible();
    for (const item of furnG.children) item.visible = layout || item.userData.component;
    for (const {furniture} of renderedFloors.values()){
      if (!furniture) continue;
      furniture.visible=furnG.visible;
      for (const item of furniture.children) item.visible=layout || item.userData.component;
    }
    const ceilingGroups=building ? [...renderedFloors.values()].map(({ceilings})=>ceilings) : [ceilingG];
    for (const group of ceilingGroups) for (const room of group.children){
      const {fixtures, implicitFixture} = room.userData;
      if (fixtures) fixtures.visible = mountedFurnitureVisible();
      if (implicitFixture) implicitFixture.visible = App.store.ui.mode !== 'mep';
    }
    const button = App.core.$('#toggles3d [data-t="furn"]');
    button.hidden = !layout;
    button.setAttribute('aria-pressed', String(ordinaryFurnitureVisible()));
  }

  function visibleFloorFurnitureRoots(){
    if (!furnG.visible) return [];
    return layoutWorkspace() ? [furnG] : furnG.children.filter(item => item.visible);
  }

  function buildLabels(){
    labelG.children.slice().forEach(o => { o.element.remove(); labelG.remove(o); });
    App.store.ROOMS.filter(r => r.at).forEach(r => {
      const el = document.createElement('div'); el.className = 'rlabel';
      el.innerHTML = `${App.core.esc(App.core.roomName(r.id))}<small>${App.geom.roomArea(r).toFixed(1)}m²</small>`;
      const o = new CSS2DObject(el); o.position.set(wx(r.at[0]), (opt.cut === FULL_WALL_MODE ? ceilingY(r.id) : opt.cut) + .15, wz(r.at[1])); o.visible = labelG.visible; labelG.add(o);
    });
    const counted = App.store.ROOMS.filter(r => r.counted !== false);
    const {$,tr} = App.core;
    const list = $('#roomList');
    const heading = list.previousElementSibling;
    heading.textContent = building
      ? tr('本层房间 · ', 'Rooms · ') + activeBuildingFloor().name
      : tr('房间 · 点击飞到 · 再点当前房间退出', 'Rooms · click to fly · click the current room to exit');
    const overview = building
      ? `<span>${tr('适应视图', 'Fit view')}</span>`
      : `<span>${tr('全屋', 'Whole home')}</span><small>${counted.reduce((a, r) => a + App.geom.roomArea(r), 0).toFixed(2)} m²</small>`;
    list.innerHTML = counted.map(r => `<div class="rrow">
      <button data-room="${App.core.esc(r.id)}"><span>${App.core.esc(App.core.roomName(r.id))}</span><small>${App.geom.roomArea(r).toFixed(2)} m²</small></button>
      <button class="rent" data-enter="${App.core.esc(r.id)}"></button></div>`).join('')
      + `<div class="rrow"><button data-room="__all">${overview}</button></div>`;
    syncRoomListSel();
    document.querySelectorAll('#roomList button[data-room]').forEach(b => b.onclick = () => {
      const id = b.dataset.room;
      if (id === roomView.id){ exitRoom(); return; }
      if (id === '__all'){
        if (building && opt.mode === 'walk') setMode('orbit');
        if (roomView.id) exitRoom();
        else if (opt.mode !== 'walk') flyTo(isoWhole());
        syncRoomListSel(id);
        return;
      }
      if (opt.mode === 'walk') setMode('orbit');
      if (roomView.id){
        enterRoom(id);
      } else {
        flyToRoom(id);
        syncRoomListSel(id);
      }
    });
    document.querySelectorAll('#roomList button[data-enter]').forEach(b => b.onclick = () => {
      const id = b.dataset.enter;
      if (id === roomView.id) exitRoom();
      else enterRoom(id);
    });
  }

  /* ======================= 水电三维 ======================= */
  const mepFilterKey = system => system === 'supplyCold' || system === 'supplyHot' ? 'water' : system;
  const mepSystemVisible = system => App.mepEditor?.systemVisible?.(mepFilterKey(system)) ?? true;
  const editorRoutePreview = () => App.mepEditor?.routePreview();
  const currentMep = () => App.store.ui.mepPreview?.state?.mep ?? App.store.ui.mepPreview?.mep ??
    editorRoutePreview()?.previewMep ?? App.store.state.mep;
  const canSeeMep = () => opt.mode === 'orbit' || mepWorkspace();
  const mepCylinder = new THREE.CylinderGeometry(1, 1, 1, 8);
  const mepMarker = new THREE.BoxGeometry(1, 1, 1);
  const mepUp = new THREE.Vector3(0, 1, 0);
  const mepMaterials = new Map();
  let mepProposalHighlight = null;

  function mepGroup(system){
    const color = globalThis.MepCatalog?.systems?.[system]?.color;
    if (!color) return null;
    if (!mepGroups.has(system)){
      const root = new THREE.Group(), devices = new THREE.Group(), runs = new THREE.Group();
      root.name = system;
      root.add(devices, runs);
      mepGroups.set(system, {root,devices,runs,belowFloor:false});
      mepG.add(root);
    }
    if (!mepMaterials.has(system)) mepMaterials.set(system, {
      normal:new THREE.MeshBasicMaterial({color, toneMapped:false}),
      preview:new THREE.MeshBasicMaterial({color, toneMapped:false, transparent:true, opacity:.85}),
      dimmed:new THREE.MeshBasicMaterial({color, toneMapped:false, transparent:true, opacity:.25, depthWrite:false}),
    });
    return mepGroups.get(system);
  }

  function addMepPipes(runs, candidateIds){
    for (const run of runs){
      const group = mepGroup(run.system);
      if (!group) continue;
      const candidate = candidateIds.has(run.id);
      const radius = M(Math.max(candidate ? 28 : 1, run.diameter || 16)) / 2;
      const circuits = [run.circuitId, ...(run.conductors || []).map(item=>item.circuitId)].filter(Boolean);
      for (let i = 1; i < run.nodes.length; i++){
        const a = run.nodes[i - 1], b = run.nodes[i];
        if (![a.x,a.y,a.z,b.x,b.y,b.z].every(Number.isFinite)) continue;
        const start = new THREE.Vector3(wx(a.x), M(a.z), wz(a.y));
        const end = new THREE.Vector3(wx(b.x), M(b.z), wz(b.y));
        const direction = end.clone().sub(start), length = direction.length();
        if (length < 1e-5) continue;
        const pipe = new THREE.Mesh(mepCylinder, mepMaterials.get(run.system).normal);
        pipe.position.copy(start).addScaledVector(direction, .5);
        pipe.quaternion.setFromUnitVectors(mepUp, direction.divideScalar(length));
        pipe.scale.set(radius,length,radius);
        pipe.userData = {mepRun:run.id, radius, circuits, candidate};
        group.belowFloor ||= Math.min(a.z,b.z) < 0;
        group.runs.add(pipe);
      }
    }
  }

  function buildMep(){
    mepG.clear();
    mepGroups.clear();
    const state = App.store.state, mep = currentMep();
    if (!mep) return;
    const preview = editorRoutePreview();
    const estimatedDevices = new Set(preview?.estimatedDeviceIds);
    const devices = globalThis.MepModel?.projectedDevices(mep, preview?.previewPlan ?? App.store.PLAN, state) ?? mep.devices;
    for (const device of devices || []){
      if (device.placementInvalid) continue;
      const group = mepGroup(device.system);
      if (!group || ![device.x,device.y,device.elevation].every(Number.isFinite)) continue;
      const marker = new THREE.Mesh(mepMarker, mepMaterials.get(device.system).normal);
      marker.position.set(wx(device.x), M(device.elevation), wz(device.y));
      marker.rotation.y = -(device.rot || 0) * Math.PI / 180;
      const size = globalThis.MepCatalog.devices?.[device.kind];
      if (device.furnitureId) marker.scale.setScalar(M(55));
      else marker.scale.set(M(size?.width || 55), M(size?.height || 55), M(size?.depth || 55));
      marker.userData = {mepDevice:device.id, baseScale:marker.scale.clone(), candidate:estimatedDevices.has(device.id),
        circuits:device.circuitId ? [device.circuitId] : []};
      group.devices.add(marker);
    }
    addMepPipes(mep.runs || [], new Set(preview?.value.generatedRunIds));
  }

  function updateMepVisibility(){
    const showDevices = mepLayerVisible('mepDevices'), showRuns = mepLayerVisible('mepRuns');
    const hasVisibleContent = [...mepGroups.values()].some(({devices,runs}) =>
      showDevices && devices.children.length || showRuns && runs.children.length);
    mepG.visible = !captureView && canSeeMep() && hasVisibleContent;
    for (const [system, layer] of mepGroups){
      layer.root.visible = mepSystemVisible(system);
      layer.devices.visible = showDevices;
      layer.runs.visible = showRuns;
    }
  }

  function updateMepEmphasis(){
    for (const [system, {root}] of mepGroups){
      const materials = mepMaterials.get(system);
      root.traverse(object => {
        if (!object.isMesh) return;
        const {candidate,mepRun,mepDevice,radius,baseScale,circuits} = object.userData;
        const matched = mepCircuit && circuits.includes(mepCircuit) || candidate && mepProposalHighlight &&
          mepProposalHighlight.id === (mepProposalHighlight.type === 'run' ? mepRun : mepDevice);
        object.material = matched ? materials.normal : mepCircuit || mepProposalHighlight ? materials.dimmed :
          candidate ? materials.preview : materials.normal;
        if (radius !== undefined) object.scale.x = object.scale.z = radius * (matched ? 1.7 : 1);
        else if (baseScale) object.scale.copy(baseScale).multiplyScalar(matched ? 1.35 : 1);
      });
    }
  }

  function syncLayerControls(){
    const {$} = App.core;
    const orbitMode = opt.mode === 'orbit';
    const hasRuns = Boolean(currentMep()?.runs?.length);
    const fullWalls = opt.cut===FULL_WALL_MODE;
    for (const [id, pressed, enabled] of [
      ['#showCeiling',fullWalls && ceilingLayerVisible(),fullWalls],
      ['#showMepDevices',canSeeMep() && mepLayerVisible('mepDevices'),canSeeMep()],
      ['#showMepRuns',canSeeMep() && hasRuns && mepLayerVisible('mepRuns'),canSeeMep() && hasRuns],
    ]){
      const button = $(id);
      if (!button) continue;
      button.classList.toggle('on', pressed);
      button.setAttribute('aria-pressed', String(pressed));
      button.disabled = !enabled;
    }
    const percent = workspaceTransparency();
    const transparency = $('#ceilingXrayTransparency'), value = `${percent}%`;
    transparency.disabled = !orbitMode;
    transparency.value = percent;
    transparency.setAttribute('aria-valuetext', value);
    $('#ceilingXrayValue').textContent = value;
    const filters = $('#mep3dSystems');
    if (filters) filters.hidden = !mepG?.visible;
    syncMepSystemControls();
    const picker = $('#mep3dCircuit');
    if (picker) picker.hidden = !mepG?.visible || picker.options.length < 2;
  }

  function syncMepCircuits(){
    const select = App.core.$('#mep3dCircuit');
    if (!select) return;
    const circuits = currentMep()?.circuits || [];
    select.replaceChildren(new Option(App.core.tr('全部回路', 'All circuits'), ''));
    for (const circuit of circuits) select.add(new Option([circuit.no,circuit.name].filter(Boolean).join(' · '), circuit.id));
    if (!circuits.some(circuit => circuit.id === mepCircuit)) mepCircuit = null;
    select.value = mepCircuit || '';
  }

  function setTransparency(percent){
    if (!inited || opt.mode !== 'orbit' || !Number.isFinite(percent)) return false;
    const value = Math.min(100,Math.max(0,Math.round(percent)));
    if (mepWorkspace()) mepWorkspaceTransparency = value;
    else opt.transparency = value;
    if (roomView.id && value > 0) exitRoom();
    else {
      applyTransparency();
      syncLayerControls();
    }
    return true;
  }

  function setLayerVisible(layer,visible){
    if (!inited || !['ceiling','mepDevices','mepRuns'].includes(layer)) return false;
    if (layer !== 'ceiling' && !canSeeMep()) return false;
    if (layer === 'ceiling' && ceilingWorkspace()) ceilingWorkspaceLayer = Boolean(visible);
    else if (layer === 'mepRuns' && mepWorkspace()) App.mepEditor?.sync3DSystem('runs',Boolean(visible));
    else if (layer === 'mepDevices' && mepWorkspace()) mepWorkspaceDevices = Boolean(visible);
    else opt[layer] = Boolean(visible);
    if (layer === 'ceiling') updateCeilingVisibility();
    else if (layer === 'mepRuns' && mepWorkspace()) applyTransparency();
    else updateMepVisibility();
    syncLayerControls();
    return true;
  }

  function syncMepSystemControls(){
    for (const button of document.querySelectorAll('#mep3dSystems [data-mep3d-system]')){
      const selected = mepSystemVisible(button.dataset.mep3dSystem);
      button.classList.toggle('on', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
  }

  function setMepSystem(system,visible){
    App.mepEditor?.sync3DSystem(mepFilterKey(system),Boolean(visible));
    syncMepSystemControls();
    if (inited) updateMepVisibility();
  }

  function setMepProposalHighlight(item){
    mepProposalHighlight = item ? {type:item.type,id:item.id} : null;
    if (inited) updateMepEmphasis();
  }

  function setMepCircuit(id){
    mepCircuit = id || null;
    const select = App.core.$('#mep3dCircuit');
    if (select) select.value = mepCircuit || '';
    if (inited) updateMepEmphasis();
  }

  // 只重建变化的部分（换方案也算变化：planRev）
  function sync(force, refitDuplex = false){
    if (!inited || (!active && !force)) return;
    const previousFloorId = building?.activeFloorId;
    building = duplex3d ? (App.duplex?.peek?.() ?? App.duplex?.current?.()) : null;
    const floorChanged = previousFloorId !== building?.activeFloorId;
    const nextMode = building && App.duplex?.displayMode?.() === 'floor' ? 'floor' : 'building';
    const scopeChanged = nextMode !== duplexMode;
    duplexMode = nextMode;
    const reframe = !force && !anim && !stage.classList.contains('animating') &&
      (floorChanged || Boolean(building && (scopeChanged || refitDuplex)));
    if (reframe){
      if (!floorChanged) rememberWalkExit();
      resetWalk();
    }
    const workspace = App.store.ui.mode;
    const workspaceChanged = workspace !== syncedWorkspace;
    syncedWorkspace = workspace;
    ceilingSnapshot=App.ceilingFurniture?.view() ?? App.store.ui.ceilingPreview ?? App.store.state.ceiling;
    // 家具的 3D 坐标由 PLAN.bounds 中心换算（wx/wz），换方案时必须一起重建
    const duplexGeometry = building && [
      building.activeFloorId,building.stairs,building.floors.map(({id,elevation,voids,plan,state})=>
        [id,elevation,voids,...(id===building.activeFloorId ? [] : [plan,state])]),
    ];
    const a = JSON.stringify([App.store.planRev, App.store.PLAN.name, App.store.state.rooms, App.store.state.demolished,
      ceilingSnapshot, Boolean(App.store.ui.ceilingPreview), opt.cut, duplexGeometry]);
    const f = JSON.stringify([App.store.planRev,building?.stairs,App.store.state.furniture.filter(item=>!isCeilingFurniture(item))]);
    const l = JSON.stringify([App.store.planRev,App.store.state.rooms,opt.cut,App.store.ROOMS.map(r=>ceilingY(r.id))]);
    const m = JSON.stringify([App.store.planRev,currentMep(),editorRoutePreview()?.value.generatedRunIds]);
    const sourcesChanged=force || a!==sigArch || f!==sigFurn;
    const archChanged=force || a !== sigArch;
    if (archChanged){ sigArch = a; buildArch(); }
    if (force || f !== sigFurn){ sigFurn = f; buildFurn(); }
    syncFurnitureVisibility();
    if (scopeChanged || refitDuplex){
      updateDuplexVisibility();
      if (opt.night) updateRoomLights(true);
    }
    if (sourcesChanged || workspaceChanged) applyLight();
    if (force || l !== sigLabels){ sigLabels = l; buildLabels(); }
    const mepChanged = archChanged || m !== sigMep;
    if (mepChanged){
      sigMep = m;
      buildMep();
      syncMepCircuits();
      updateMepEmphasis();
      applyTransparency();
    } else if (workspaceChanged){
      applyTransparency();
    }
    if (workspaceChanged) syncHint3d();
    if (mepChanged || workspaceChanged){
      syncLayerControls();
    }
    // 室内视角：面积 / 地面材质 / 名称变化后标题条实时更新，房间轮廓变了就重算裁切面
    if (roomView.id){
      if (!App.plan.roomDef(roomView.id)) exitRoom({silent: true});
      else {
        renderRoomBar();
        if (roomView.arrived && !roomView.fallback) applyRoomClip(roomView.id);
      }
    }
    if (reframe){
      // Flush drag inertia before fitting so a prior near-horizontal orbit cannot pull the new view off target.
      const damping = orbit.enableDamping;
      orbit.enableDamping = false;
      orbit.update();
      orbit.enableDamping = damping;
      const fitted = isoWhole();
      wholeView = fitted.wholeView;
      setPose(fitted);
    }
  }

  // CSS2DRenderer 只看标签自身的 visible，不继承父级，所以逐个设置
  function showLabels(v){ labelG.visible = v; labelG.children.forEach(o => o.visible = v); }
  function updateDuplexVisibility(){
    const floor = activeBuildingFloor();
    const showBuilding = duplexDisplayMode() === 'building';
    const expanded = grow > .95;
    stackedFloors.visible = expanded && showBuilding;
    connectedStairs.visible = expanded;
    ground.visible = showBuilding || !floor || !building.floors.some(item => item.elevation < floor.elevation);
    for (const {slab} of renderedFloors.values()){
      for (const part of slab.children){
        if (part.userData.floorSeam) part.visible = showBuilding;
      }
    }
    for (const flight of connectedStairs.children){
      const stair = building?.stairs.find(item => item.id === flight.userData.stairId);
      const fromFloor = stair && buildingFloor(stair.fromFloorId);
      const toFloor = stair && buildingFloor(stair.toFloorId);
      flight.visible = Boolean(fromFloor && toFloor && (showBuilding || floor === fromFloor || floor === toFloor));
      if (!flight.visible) continue;
      // A single-level view shows the half of an adjoining stair nearest that level.
      const halfway = (fromFloor.elevation + toFloor.elevation) / 2;
      for (const tread of flight.children){
        tread.visible = showBuilding || (floor === fromFloor
          ? tread.userData.elevation <= halfway : tread.userData.elevation > halfway);
      }
    }
  }
  function applyGrow(){
    if (!inited) return;
    archUp.scale.y = Math.max(grow, .001);
    furnG.scale.y = Math.max(furnGrow, .001);
    updateDuplexVisibility();
    updateCeilingVisibility();
  }

  /* ======================= 日照 / 夜景 ======================= */
  function applyLight(){
    const t = (opt.hour - 6) / 12, az = Math.PI * (.15 + t*.7), el = Math.sin(Math.PI*t) * 1.05 + .15, warm = 1 - Math.sin(Math.PI*t);
    sun.position.set(Math.cos(az)*18, Math.sin(el)*20 + 3, -Math.sin(az)*10 + 8); sun.target.position.set(0, 0, 0);
    sun.color.setHSL(.095, .42 + warm*.36, .97 - warm*.13);
    sun.intensity = opt.night ? .05 : 1.4 + Math.sin(Math.PI*t)*1.6;
    sun.castShadow=!opt.night;
    hemi.color.set(opt.night ? 0xdce7ff : 0xfffcf7);
    hemi.groundColor.set(opt.night ? 0xb8bfd1 : 0xf0efeb);
    hemi.intensity = opt.night ? .14 : 2.1;
    scene.background = new THREE.Color(opt.night ? 0x1c2130 : 0xf7f4ee);
    ground.material.color.set(opt.night ? 0x2a2e38 : 0xf2eee7);
    for (const m of lensMaterials.values()) m.emissiveIntensity=m.userData.brightness*(opt.night ? 2 : .22);
    for (const indicator of fixtureIndicators) indicator.visible=opt.night;
    for (const m of matCache.values()){
      if (m.userData.lampGlow) m.emissiveIntensity=m.userData.lampGlow*(opt.night ? 1.8 : .22);
    }
    updateRoomLights(true);
    renderer.toneMappingExposure = opt.night ? 1.25 : 1.05;
    envK = opt.night ? .15 : 1; matCache.forEach(m => { if (m.envMap) m.envMapIntensity = m.userData.env*envK; });
    reflectiveModelMaterials.forEach(m => { m.envMapIntensity = m.userData.env*envK; });
    const h = Math.floor(opt.hour), m = Math.round((opt.hour - h)*60);
    App.core.$('#sunT').textContent = `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
  }

  /* ======================= 相机位姿 / 动画 ======================= */
  const ease = t => t < .5 ? 4*t*t*t : 1 - (-2*t + 2)**3/2;
  const clamp01 = t => Math.max(0, Math.min(1, t));
  const pose = (t, p) => ({t, p});
  // 与当前 2D 视口完全重合的正俯视位姿：透视相机在该高度下，地面可视高度 = 2D 视口高度
  function planPose(){
    const cx = App.store.view.x0 + SW()/2/App.store.view.s, cy = App.store.view.y0 + SH()/2/App.store.view.s, visH = SH()/App.store.view.s/1000;
    const dist = visH / 2 / Math.tan(FOV/2*Math.PI/180), t = new THREE.Vector3(wx(cx), 0, wz(cy));
    return pose(t, new THREE.Vector3(t.x, dist, t.z + 1e-4));
  }
  function buildingBounds(){
    const center=PC(), activeFloor=activeBuildingFloor();
    const bounds=App.store.BOUNDS;
    let x0=bounds.x, y0=bounds.y, x1=x0+bounds.w, y1=y0+bounds.h;
    let bottom=0, top=App.store.ROOMS.reduce((height,room)=>Math.max(height,ceilingY(room.id)),2.8);
    const fitFloors = duplexDisplayMode() === 'building' ? building?.floors ?? [] : [];
    for (const floor of fitFloors){
      if (floor.id===activeFloor.id) continue;
      const {x,y,w,h}=floor.plan.bounds, data=floor.state.ceiling;
      const base=M(floor.elevation-activeFloor.elevation);
      x0=Math.min(x0,x); y0=Math.min(y0,y); x1=Math.max(x1,x+w); y1=Math.max(y1,y+h);
      bottom=Math.min(bottom,base);
      const roomHeight=floor.plan.rooms.reduce((height,room)=>Math.max(height,ceilingModel.baseHeight(data,room.id)),2800);
      top=Math.max(top,base+M(roomHeight));
    }
    return {x:Math.max(center.x-x0,x1-center.x)/1000,z:Math.max(center.y-y0,y1-center.y)/1000,
      halfHeight:(top-bottom)/2,cx:wx((x0+x1)/2),cy:(bottom+top)/2,cz:wz((y0+y1)/2),
      halfWidth:M(x1-x0)/2,halfDepth:M(y1-y0)/2};
  }
  function fitWholePose(view){
    const dir = view === 'top' ? new THREE.Vector3(0, 1, 1e-4) : new THREE.Vector3(.29, .80, .52);
    dir.normalize();
    const right = new THREE.Vector3(dir.z, 0, -dir.x).normalize();
    const up = dir.clone().cross(right);
    const {halfWidth,halfHeight,halfDepth,cx,cy,cz}=buildingBounds();
    const target=new THREE.Vector3(cx,cy,cz);
    const tanY = Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * .86;
    const tanX = tanY * Math.max(.05, SW() / Math.max(1, SH()));
    const corner = new THREE.Vector3();
    let distance = 7;
    // 在相机横纵轴上分别把户型边界留在视口内，透视深度也随每个角点计算。
    for (const x of [-halfWidth, halfWidth]) for (const y of [-halfHeight, halfHeight]) for (const z of [-halfDepth, halfDepth]){
      corner.set(x, y, z);
      distance = Math.max(distance, corner.dot(dir) +
        Math.max(Math.abs(corner.dot(right)) / tanX, Math.abs(corner.dot(up)) / tanY));
    }
    orbit.maxDistance = Math.max(45, distance * 1.2);
    const far = Math.max(300, orbit.maxDistance + Math.hypot(halfWidth, halfHeight, halfDepth) + 10);
    if (camera.far !== far){ camera.far = far; camera.updateProjectionMatrix(); }
    return { ...pose(target, target.clone().addScaledVector(dir, distance)), wholeView:view };
  }
  const isoWhole = () => fitWholePose('iso');
  const topWhole = () => fitWholePose('top');
  const curPose = () => pose(orbit.target.clone(), camera.position.clone());
  // 以目标点为中心做球坐标插值：镜头沿弧线倾斜环绕，而不是直线穿越
  function camTween(A, B, e){
    const t = A.t.clone().lerp(B.t, e);
    const sa = new THREE.Spherical().setFromVector3(A.p.clone().sub(A.t)), sb = new THREE.Spherical().setFromVector3(B.p.clone().sub(B.t));
    let dth = sb.theta - sa.theta; dth = Math.atan2(Math.sin(dth), Math.cos(dth));
    const s = new THREE.Spherical(sa.radius + (sb.radius - sa.radius)*e, sa.phi + (sb.phi - sa.phi)*e, sa.theta + dth*e);
    camera.position.copy(t).add(new THREE.Vector3().setFromSpherical(s)); camera.lookAt(t); orbit.target.copy(t);
  }
  function setPose(P){ camera.position.copy(P.p); orbit.target.copy(P.t); camera.lookAt(P.t); }
  function animate(dur, fn){ return new Promise(res => { anim = {t0:performance.now(), dur, fn, res}; }); }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  function flyTo(B, dur = 900, done = null){
    wholeView = B.wholeView ?? null;
    fly = {t0:performance.now(), dur, A:curPose(), B, done};
  }
  function flyToRoom(id){
    const r = App.plan.roomDef(id); if (!r) return;
    const xs = r.poly.map(p => p[0]), ys = r.poly.map(p => p[1]);
    const t = new THREE.Vector3(wx((Math.min(...xs)+Math.max(...xs))/2), .6, wz((Math.min(...ys)+Math.max(...ys))/2));
    const size = M(Math.max(Math.max(...xs)-Math.min(...xs), Math.max(...ys)-Math.min(...ys)));
    const dir = camera.position.clone().sub(orbit.target).setY(0); if (dir.lengthSq() < .01) dir.set(.6, 0, .8); dir.normalize();
    const dist = size*1.3 + 2.2;
    flyTo(pose(t, new THREE.Vector3(t.x + dir.x*dist*.7, dist*1.05, t.z + dir.z*dist*.7)));
  }
  // 效果图机位（任务 4）：目标 / 相机都用 2D 世界坐标 mm（y 轴向下，高度另给 mm）
  function flyToWorld(tx, ty, th, cx, cy, ch){
    const t = new THREE.Vector3(wx(tx), Math.max(0, (Number(th) || 0)/1000), wz(ty));
    const p = new THREE.Vector3(wx(cx), Math.max(.3, (Number.isFinite(+ch) ? +ch : 1500)/1000), wz(cy));
    flyTo(pose(t, p));
  }

  /* ======================= 房间内部视角（任务 5） =======================
   * 进房 → 眼高 1.55m 站在房间一端朝长轴看；室内用 renderer.clippingPlanes
   * 六面按房间 AABB 裁切，退出 / 换 2D 时恢复默认（null = 无全局裁切面）。
   * 材质 / 驱动不支持裁切时退回「剖切墙」（opt.cut = 1.2）。
   * ===================================================================== */
  const ROOM_EYE = 1.55, ROOM_LOOK = 1.18, ROOM_PAD = .2;   // 眼高 / 视线高 / 裁切外扩（米）
  const roomView = {id: null, arrived: false, fallback: false, planes: null};
  let clipDefault = null;                                   // renderer.clippingPlanes 的出厂值（r160 为 null）

  // 房间 AABB（世界米）
  function roomBox(id){
    const r = App.plan.roomDef(id); if (!r) return null;
    const [x0, y0, x1, y1] = App.geom.bbox(r.poly);
    return {X0: wx(x0), X1: wx(x1), Z0: wz(y0), Z1: wz(y1)};
  }
  // 进房位姿：站在长轴一端，沿长轴看向房间另一侧；AABB 落在异形房间里时回退到多边形重心
  function interiorPose(id){
    const r = App.plan.roomDef(id); if (!r) return null;
    const [x0, y0, x1, y1] = App.geom.bbox(r.poly), w = x1 - x0, d = y1 - y0;
    if (!(w > 0) || !(d > 0)) return null;
    const longX = w >= d, len = longX ? w : d;
    const end = Math.min(Math.max(len * .1, 260), Math.min(750, len * .34));   // 离开短边一点，避免穿墙
    let cx = longX ? x0 + end : x0 + w / 2;
    let cy = longX ? y0 + d / 2 : y0 + end;
    if (!App.assistant.pointInPoly(cx, cy, r.poly)){ const c = App.geom.polyCenter(r.poly); cx = c[0]; cy = c[1]; }
    const tx = longX ? x0 + w * .64 : cx, ty = longX ? cy : y0 + d * .64;
    return pose(new THREE.Vector3(wx(tx), ROOM_LOOK, wz(ty)), new THREE.Vector3(wx(cx), ROOM_EYE, wz(cy)));
  }
  function ceilingPose(id){
    const def=App.plan.roomDef(id), poly=def.poly, h=ceilingY(id);
    const [x0,y0,x1,y1]=App.geom.bbox(poly), w=x1-x0, d=y1-y0;
    const at=(u,v)=>[x0+w*u,y0+d*v];
    const inside=p=>App.assistant.pointInPoly(p[0],p[1],poly);
    const xMargin=Math.min(.18,650/w), yMargin=Math.min(.18,650/d);
    // A diagonal catches two walls, the ceiling's depth and the opposite corner in one view.
    // Additional points accommodate concave or curved rooms with inaccessible AABB corners.
    const corners=[[xMargin,yMargin],[1-xMargin,1-yMargin],[xMargin,1-yMargin],[1-xMargin,yMargin]];
    const candidates=corners.map(([u,v])=>at(u,v)).filter(inside);
    for(const u of [.14,.5,.86]) for(const v of [.14,.5,.86]){
      const p=at(u,v); if(inside(p)) candidates.push(p);
    }
    let best;
    for(const from of candidates) for(const to of candidates){
      const dx=to[0]-from[0], dy=to[1]-from[1], span=dx*dx+dy*dy;
      if (span<1 || (best && best.span>=span)) continue;
      if ([.2,.4,.6,.8].every(t=>inside([from[0]+dx*t,from[1]+dy*t]))) best={from,dx,dy,span};
    }
    if (!best) return interiorPose(id);
    const {from,dx,dy}=best;
    const eye=Math.min(1.12,h*.39), targetHeight=h*.88;
    return pose(new THREE.Vector3(wx(from[0]+dx*.62),targetHeight,wz(from[1]+dy*.62)),
      new THREE.Vector3(wx(from[0]),eye,wz(from[1])));
  }
  function roomLens(wide){
    const fov=wide ? 68 : FOV;
    if(camera.fov!==fov){camera.fov=fov;camera.updateProjectionMatrix();}
  }
  function interiorWalkPose(id){
    const P = interiorPose(id); if (!P) return entryPose();
    return [P.p.x, P.p.y, P.p.z, P.t.x, P.t.y, P.t.z];
  }
  // 室内裁切保留与此房间有洞口连接的飘窗及其外侧窗框。
  function roomClipBox(id){
    const b = roomBox(id); if (!b) return null;
    const out = {...b};
    for (const bay of attachedBays){
      if (bay.roomId !== id) continue;
      const [x0,y0,x1,y1] = bay.bounds;
      out.X0 = Math.min(out.X0,wx(x0)); out.X1 = Math.max(out.X1,wx(x1));
      out.Z0 = Math.min(out.Z0,wz(y0)); out.Z1 = Math.max(out.Z1,wz(y1));
    }
    return out;
  }
  // 六面裁切：AABB 外扩 ROOM_PAD，让贴墙的墙体内表面 / 窗框留下来；
  // 地面 y=0 与天花 y=H 正好落在裁切面上会产生条纹，所以上下各留 5cm 余量
  function roomClipPlanes(id){
    const b = roomClipBox(id); if (!b) return null;
    const N = THREE.Plane, V = THREE.Vector3;
    const X0 = b.X0 - ROOM_PAD, X1 = b.X1 + ROOM_PAD, Z0 = b.Z0 - ROOM_PAD, Z1 = b.Z1 + ROOM_PAD;
    let top=ceilingY(id);
    if (duplexDisplayMode()==='building'){
      for (const {worldY,ceilings} of renderedFloors.values()) for (const group of ceilings.children){
        if (enclosureRoom(group,id)) top=Math.max(top,worldY+group.userData.height);
      }
    }
    return [
      new N(new V(1, 0, 0), -X0),  new N(new V(-1, 0, 0), X1),
      new N(new V(0, 0, 1), -Z0),  new N(new V(0, 0, -1), Z1),
      new N(new V(0, 1, 0), .05),  new N(new V(0, -1, 0), top + .05),
    ];
  }
  // 应用 / 清除裁切；出错时退回剖切墙
  function applyRoomClip(id){
    if (!renderer) return false;
    if (!id){
      renderer.clippingPlanes = clipDefault ?? null;
      roomView.planes = null;
      return false;
    }
    try {
      if (!('clippingPlanes' in renderer)) throw new Error('clipping unsupported');
      const planes = roomClipPlanes(id);
      if (!planes) throw new Error('room not found');
      renderer.clippingPlanes = planes;
      roomView.planes = planes;
      return true;
    } catch(e){
      roomView.fallback = true;
      roomView.planes = null;
      try { renderer.clippingPlanes = clipDefault ?? null; } catch(_) {}
      if (opt.cut === FULL_WALL_MODE){
        opt.cut = 1.2; syncCutBtns(); sync(true);             // 退回剖切墙：墙切到 1.2m，仍能看见室内
        App.core.toast(App.core.tr('当前环境不支持室内裁切，已退回剖切墙视图', 'Interior clipping is not supported here — using the cut-wall view'));
      }
      return false;
    }
  }
  function clipCount(){ return renderer && Array.isArray(renderer.clippingPlanes) ? renderer.clippingPlanes.length : 0; }
  // 左侧列表保留相机目标的高亮，只有当前室内房间提供退出按钮。
  function syncRoomListSel(id = roomView.id ?? (opt.mode === 'walk' ? '__all' : null)){
    document.querySelectorAll('#roomList button[data-room]').forEach(b => b.classList.toggle('on', !!id && b.dataset.room === id));
    document.querySelectorAll('#roomList button[data-enter]').forEach(b => {
      const inside = b.dataset.enter === roomView.id;
      b.textContent = inside ? App.core.tr('退出房间', 'Exit room') : App.core.tr('进入房间', 'Enter room');
      b.title = inside ? App.core.tr('退出当前房间', 'Exit the current room')
        : App.core.tr('进入房间，从室内查看', 'Enter the room and look around from inside');
    });
  }

  // 标题条：房间名 / 面积 / 地面材质，随 state 变化实时刷新
  function renderRoomBar(){
    const bar = App.core.$('#roomBar'); if (!bar) return;
    const id = roomView.id, def = id && App.plan.roomDef(id);
    if (!def || !active || opt.mode === 'walk'){
      bar.hidden = true;
      return;
    }
    const st = App.store.roomState(id), m = App.plan.matInfo(st.mat);
    bar.hidden = false;
    App.core.$('#rbName').textContent = App.core.roomName(def, st);
    App.core.$('#rbMeta').innerHTML = `<i class="sw" style="background:${App.core.esc(m.sw)}"></i><span>${App.geom.fmt(App.geom.roomArea(def))} m² · ${App.core.esc(App.core.nm(m.name))}</span>`;
    const btn = App.core.$('#rbRender');
    if (btn) btn.disabled = !!(App.assistant.renderState && App.assistant.renderState.busy);
  }

  function enterRoom(id, opts = {}){
    if (!inited || !active || !App.plan.roomDef(id)) return false;
    // 3D 入场 / 退场动画期间收到请求：等动画结束再进，避免和 animate() 抢相机
    if (anim){ setTimeout(() => { if (active && App.plan.roomDef(id)) enterRoom(id, opts); }, 140); return true; }
    if (App.ceilingShowcase?.roomChanged(id)) sync();
    const P = opts.ceiling ? ceilingPose(id) : interiorPose(id);
    if (!P) return false;
    if (opt.mode === 'walk') setMode('orbit');
    roomLens(Boolean(opts.ceiling));
    if (opt.cut !== FULL_WALL_MODE){ opt.cut = FULL_WALL_MODE; syncCutBtns(); sync(); }   // 室内需要整墙与天花
    roomView.id = id; roomView.arrived = false; roomView.fallback = false;
    applyTransparency(); syncLayerControls();
    stage.classList.add('roomview');
    orbit.enabled = false; fly = null;
    syncRoomListSel(id);
    applyRoomClip(null);                                      // 飞行途中先不裁，落地再按目标房间裁
    showLabels(false);
    renderRoomBar();
    const msg = App.core.$('#rbMsg'); if (msg) msg.textContent = '';
    App.interact.select?.({kind: 'room', id});                      // 右侧面板同步到该房间
    flyTo(P, opts.instant ? 1 : 950, () => {
      roomView.arrived = true;
      applyRoomClip(roomView.id);
      orbit.enabled = false;
      showLabels(false);
      renderRoomBar();
    });
    return true;
  }

  function exitRoom(opts = {}){
    if (!roomView.id) return;
    if (App.ceilingShowcase?.roomChanged(null)) sync();
    roomLens(false);
    roomView.id = null; roomView.arrived = false; roomView.fallback = false;
    applyTransparency(); syncLayerControls();
    stage.classList.remove('roomview');
    syncRoomListSel();
    applyRoomClip(null);                                      // 清除裁切（恢复默认 null）
    const msg = App.core.$('#rbMsg'); if (msg) msg.textContent = '';
    renderRoomBar();
    if (!active) return;
    orbit.enabled = opt.mode === 'orbit';
    showLabels(opt.labels && opt.mode === 'orbit');
    if (!opts.silent){
      if (opt.mode === 'walk') rememberWalkExit();       // 原地解除房间限制，保存全屋漫游的站立点
      else flyTo(isoWhole(), 900);
    }
  }

  /* ======================= 进入 / 退出 3D ======================= */
  function abandonView(){
    active = false;
    App.panel.updateFurnitureModelStatus();
    cancelAnimationFrame(raf);
    raf = 0;
    anim = fly = wholeView = null;
    opt.mode = 'orbit';
    if (walkCtl?.isLocked) walkCtl.unlock();
    stopTouchWalk();
    clearWalkKeys();
    App.core.$('#walkOverlay').style.display = 'none';
    App.core.$('#cross').style.display = 'none';
    stage.classList.remove('is3d','animating','roomview');
    if (!inited){
      orbit?.dispose();
      walkCtl?.dispose();
      renderer?.dispose();
      renderer?.domElement.remove();
      labelRenderer?.domElement.remove();
    }
  }
  async function enter(){
    init(); active = true;
    renderer.setSize(SW(), SH()); labelRenderer.setSize(SW(), SH()); camera.aspect = SW()/SH(); camera.updateProjectionMatrix();
    roomView.id = null; roomView.arrived = false; roomView.fallback = false;
    stage.classList.remove('roomview'); renderRoomBar();
    opt.mode = 'orbit'; orbit.enabled = false;
    sync(true); syncModeBtns(); showLabels(false);
    App.panel.updateFurnitureModelStatus();
    const A = planPose(), B = isoWhole();
    wholeView = B.wholeView;
    grow = 0; furnGrow = 0; applyGrow(); setPose(A);
    stage.classList.add('animating');
    startLoop(); renderer.render(scene, camera);
    stage.classList.add('is3d');                       // 交叉淡入：此刻 3D 画面与 2D 平面完全重合
    await wait(420);
    await animate(1700, t => {
      camTween(A, B, ease(clamp01(t/.85)));
      grow = ease(clamp01((t - .1)/.55));
      furnGrow = ease(clamp01((t - .45)/.5));
      applyGrow();
    });
    if (wholeView) setPose(fitWholePose(wholeView));
    orbit.enabled = true; showLabels(opt.labels);
    stage.classList.remove('animating');
  }
  async function exit(){
    App.panel.updateFurnitureModelStatus();
    if (opt.mode === 'walk'){ rememberWalkExit(); walkCtl.unlock(); stopTouchWalk(); clearWalkKeys(); App.core.$('#walkOverlay').style.display = 'none'; App.core.$('#cross').style.display = 'none';
      const dir = new THREE.Vector3(); camera.getWorldDirection(dir); orbit.target.copy(camera.position).addScaledVector(dir, 3).setY(0); opt.mode = 'orbit'; walkingSurface=null; syncModeBtns(); syncHint3d(); }
    exitRoom({silent: true});                             // 清室内裁切 / 标题条，再走 3D → 2D 动画
    fly = null; wholeView = null; orbit.enabled = false; showLabels(false); stage.classList.add('animating');
    const A = curPose(), B = planPose();
    await animate(1300, t => {
      camTween(A, B, ease(clamp01((t - .1)/.9)));
      furnGrow = 1 - ease(clamp01(t/.45));
      grow = 1 - ease(clamp01((t - .2)/.6));
      applyGrow();
    });
    stage.classList.remove('is3d');                    // 此刻 3D 已压平为正俯视，与 2D 重合后淡出
    await wait(450);
    active = false; cancelAnimationFrame(raf); raf = 0;
    stage.classList.remove('animating');
    grow = furnGrow = 1; applyGrow();
  }

  /* ======================= 选择 / 拾取 ======================= */
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
  const doorRay = new THREE.Raycaster(), doorDirection = new THREE.Vector3(), doorScreen = new THREE.Vector3();
  const clipped = p => roomView.planes?.some(plane => plane.distanceToPoint(p) < -.005);

  const doorPoint=new THREE.Vector3(), walkLookDirection=new THREE.Vector3();
  function canReachDoorPoint(door,at){
    if (clipped(at)) return false;
    doorDirection.copy(at).sub(camera.position);
    const distance=doorDirection.length();
    if (distance<=.07) return true;
    doorRay.far=distance-.07;
    doorRay.set(camera.position,doorDirection.divideScalar(distance));
    return !doorRay.intersectObjects([archUp,stackedFloors,...visibleFloorFurnitureRoots()],true).some(hit=>hit.object.isMesh &&
      visibleInScene(hit.object) && hit.object!==door.lintel && hit.object.userData.door!==door &&
      !hit.object.userData.doorLintelIds?.some(id=>door.openingIds.includes(id)) && !clipped(hit.point));
  }

  function walkPortalHit(door){
    const {horizontal,start,end,across,height,base}=door.opening;
    const origin=camera.position, axis=horizontal ? 'z' : 'x', along=horizontal ? 'x' : 'z';
    const t=(across-origin[axis])/walkLookDirection[axis];
    if (!Number.isFinite(t) || t<camera.near) return false;
    doorPoint.copy(origin).addScaledVector(walkLookDirection,t);
    return doorPoint[along]>=start && doorPoint[along]<=end && doorPoint.y>=base && doorPoint.y<=base+height;
  }

  function walkDoorDistance(door){
    if (walkingSurface && door.floorId!==walkingSurface.floorId) return Infinity;
    const {horizontal,start,end,across}=door.opening;
    const along=horizontal ? camera.position.x : camera.position.z;
    return Math.hypot(Math.max(start-along,0,along-end),(horizontal ? camera.position.z : camera.position.x)-across);
  }

  function toggleWalkDoor(door){
    if (door && active && !fly && !anim && walkDoorDistance(door)<=WALK_DOOR_REACH) toggleDoor(door);
  }

  function nearbyWalkDoor(){
    if (fly || anim) return null;
    const hit=pick()?.door;
    if (hit && walkDoorDistance(hit)<=WALK_DOOR_REACH) return hit;
    camera.getWorldDirection(walkLookDirection);
    const nearby=doors.map(door=>({door,distance:walkDoorDistance(door)}))
      .filter(({distance})=>distance<=WALK_DOOR_REACH).sort((a,b)=>a.distance-b.distance);
    // Keyboard activation can still target the opening after the leaf swings aside.
    for (const {door} of nearby){
      if (walkPortalHit(door) && canReachDoorPoint(door,doorPoint)) return door;
    }
    return nearby.find(({door})=>door.anchors.some(point=>{
      doorScreen.copy(point).project(camera);
      return Math.abs(doorScreen.x)<=1 && Math.abs(doorScreen.y)<=1 && Math.abs(doorScreen.z)<=1 && canReachDoorPoint(door,point);
    }))?.door;
  }

  function wallHitSide(id,hit){
    if (!hit.face) return undefined;
    const normal=hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    if (Math.abs(normal.y)>.5) return undefined;
    const {x,y}=planCoordinates(hit.point);
    return App.placement.wallSide(id,x,y);
  }
  function furnitureHitId(object){
    for (let owner=object;owner && owner!==scene;owner=owner.parent){
      if (owner.userData.fid) return owner.userData.fid;
    }
  }
  function pick(e,collectFurniture=false){
    if (!e) ptr.set(0, 0);
    else { const r = renderer.domElement.getBoundingClientRect(); ptr.set((e.clientX - r.left)/r.width*2 - 1, -(e.clientY - r.top)/r.height*2 + 1); }
    ray.setFromCamera(ptr, camera);
    const pickable=visibleFloorFurnitureRoots().concat([...mountedFixtures.values()].filter(visibleInScene));
    const hits=ray.intersectObjects([...pickable,archUp,archFloor,stackedFloors,connectedStairs],true);
    const furnitureHits=[];
    for (const h of hits){
      const o = h.object;
      if (!o.isMesh || !visibleInScene(o) || o.userData.concealed || clipped(h.point)) continue;
      let owner=o;
      while (owner.parent && owner.parent!==scene && owner.parent!==stackedFloors) owner=owner.parent;
      if (owner.parent===stackedFloors || owner===connectedStairs){
        if (!furnitureHits.length && opt.mode==='walk' && o.userData.door && o.userData.door.floorId===walkingSurface?.floorId){
          return {door:o.userData.door,dist:h.distance};
        }
        break;
      }
      // Collect each furniture ID only until the first architectural surface.
      // Meshes behind a wall or window never enter the selection menu.
      const fid=furnitureHitId(o);
      if (fid){
        if (o.material===glassMat) continue;
        if (!collectFurniture) return {fid,pickY:h.point.y};
        if (!furnitureHits.some(item=>item.fid===fid)) furnitureHits.push({fid,pickY:h.point.y});
        continue;
      }
      if (furnitureHits.length) break;
      if (o.userData.door) return {door:o.userData.door, dist:h.distance};
      if (o.userData.windowId) return {windowId:o.userData.windowId};
      if (o.userData.wallId) return {wallId:o.userData.wallId,wallSide:wallHitSide(o.userData.wallId,h),point:planCoordinates(h.point)};
      if (o.material === glassMat) continue;
      if (o.userData.room) return {room:o.userData.room,point:planCoordinates(h.point)};
      return null;                                     // 被墙体挡住
    }
    return furnitureHits.length ? {...furnitureHits[0],furnitureHits} : null;
  }
  // 屏幕点 → 地面（y = 0）上的户型坐标 mm；s = 该处每 mm 对应的屏幕像素，用于拖放时的幽灵图大小
  const ground0 = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  function visibleInScene(object){
    for(let o=object;o;o=o.parent) if(!o.visible) return false;
    return true;
  }
  function setScreenRay(x,y){
    const r=renderer.domElement.getBoundingClientRect();
    ptr.set((x-r.left)/r.width*2-1,-(y-r.top)/r.height*2+1);
    ray.setFromCamera(ptr,camera);
    return r;
  }
  function planCoordinates(hit){
    const center=PC();
    return {x:hit.x*1000+center.x,y:hit.z*1000+center.y};
  }
  function planHit(hit,r){
    const px = v => new THREE.Vector2(v.x*r.width/2, v.y*r.height/2), a = px(hit.clone().project(camera));
    const s = Math.max(a.distanceTo(px(hit.clone().add(new THREE.Vector3(1, 0, 0)).project(camera))),
                       a.distanceTo(px(hit.clone().add(new THREE.Vector3(0, 0, 1)).project(camera)))) / 1000;
    return {...planCoordinates(hit),s};
  }
  function visibleMeshHit(hit){
    const {object,face,point}=hit;
    if (!object.isMesh || object.userData.concealed || !visibleInScene(object) || clipped(point)) return false;
    const material=Array.isArray(object.material) ? object.material[face?.materialIndex] : object.material;
    return material?.visible && material.opacity>0;
  }
  const faceNormalMatrix=new THREE.Matrix3();
  const supportHeight = host => host.poly ? App.windowHeight.bayValues(host)?.sillHeight : App.placement.elevation(host).top;
  function surfaceAt(clientX,clientY,item,ignoreId=item?.id){
    if (!active || anim) return null;
    const r=setScreenRay(clientX,clientY);
    const roots=[archUp,archFloor,ceilingG,...visibleFloorFurnitureRoots()].filter(root=>root.visible);
    // The first visible face owns the point. Tables behind a wall or a nearby object are occluded.
    const hit=ray.intersectObjects(roots,true).find(hit=>visibleMeshHit(hit) &&
      (!ignoreId || furnitureHitId(hit.object)!==ignoreId));
    if (!hit?.face) return null;
    const {object,face,point}=hit;
    const fid=furnitureHitId(object), roomId=object.userData.room;
    const picked=fid ? App.store.getF(fid) : roomId && App.plan.roomDef(roomId);
    let host=picked, target=point;
    const top=App.placement.isSurface(picked) ? supportHeight(picked) : NaN;
    const normal=face.normal.clone().applyNormalMatrix(faceNormalMatrix.getNormalMatrix(object.matrixWorld));
    if (normal.y<.98 || !Number.isFinite(top) || Math.abs(point.y-M(top))>.006){
      // An object already attached to a top can occlude it. Keep the drop on that top.
      const mount=picked?.placement;
      if (mount?.kind!=='surface') return null;
      host=mount.surface==='bay' ? App.plan.roomDef(mount.hostId) : App.store.getF(mount.hostId);
      if (!App.placement.isSurface(host) || host.id===ignoreId) return null;
      const level=supportHeight(host);
      if (!Number.isFinite(level) || point.y+.006<M(level)) return null;
      target=point.clone();
      target.y=M(level);
    }
    const at=planHit(target,r);
    if (!App.placement.surfaceContains(host,[at.x,at.y])) return null;
    if (item && !App.placement.surfaceCandidate(item,host,[at.x,at.y])) return null;
    return {...at,host};
  }
  // Use the actual picked underside, including holes and dropped levels, for placement.
  function ceilingAt(x,y){
    if(!active || anim || !ceilingG.visible)return null;
    const r=setScreenRay(x,y);
    const surfaces=ceilingG.children.filter(g=>g.visible).flatMap(g=>g.children.filter(o=>o.userData.baseCeiling || o.userData.zone));
    const hit=ray.intersectObjects(surfaces,false).find(h=>!clipped(h.point));
    if(!hit || hit.face.normal.y>-.9)return null;
    const blocked=ray.intersectObjects(archUp.children,true).some(h=>h.distance<hit.distance-.005 && h.object.isMesh &&
      h.object.material!==glassMat && visibleInScene(h.object) && !clipped(h.point));
    if(blocked)return null;
    const origin=planHit(hit.point,r);
    return {...origin,roomId:hit.object.parent.userData.room,...(hit.object.userData.zone ? {zoneId:hit.object.userData.zone} : {})};
  }
  function dragAt(x,y,height){
    const r=setScreenRay(x,y), hit=new THREE.Vector3();
    const plane=new THREE.Plane(ground0.normal,-height);
    return ray.ray.intersectPlane(plane,hit) ? planHit(hit,r) : null;
  }
  function groundAt(x, y){
    if (!active || anim) return null;
    const r = setScreenRay(x,y), hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(ground0, hit) || hit.distanceTo(camera.position) > 60) return null;
    // 视线先碰到墙体（或飘窗台）时，落点取碰到的位置，而不是穿过墙落到看不见的墙后
    const wall = ray.intersectObjects([archUp, archFloor], true).find(h => h.object.material !== glassMat && visibleInScene(h.object));
    if (wall && wall.distance < hit.distanceTo(camera.position) - .01) hit.set(wall.point.x, 0, wall.point.z);
    return planHit(hit,r);
  }
  function updateSel(){
    const selected=App.store.ui.sel;
    const key=selected && ['furn','window','room'].includes(selected.kind) ? selected.kind+'-'+selected.id : '';
    if (key !== selKey){
      selKey = key;
      if (selHelper){ scene.remove(selHelper); selHelper.geometry.dispose(); selHelper = null; }
      const id=selected?.id;
      const g=selected?.kind==='window' ? archUp.children.find(g=>g.visible && g.userData.windowId===id) :
        selected?.kind==='room' ? archUp.children.find(g=>g.userData.room===id) :
        key && (mountedFixtures.get(id) || furnG.children.find(g=>g.userData.fid===id));
      if (g){ selHelper = new THREE.BoxHelper(g, 0xb5653a); scene.add(selHelper); }
    }
    if (selHelper){selHelper.visible=visibleInScene(selHelper.object);if(selHelper.visible)selHelper.update();}
  }

  /* ======================= 漫游 ======================= */
  // 触屏漫游：左下虚拟摇杆移动，在画面上拖动转向（iPad 不支持鼠标指针锁定）
  const HINT_ORBIT = () => {
    const nav = App.core.COARSE ? App.core.tr('单指旋转 · 双指缩放 / 平移 · 点按门扇', '1 finger orbits · 2 fingers zoom / pan · tap a door leaf')
      : App.core.tr('左键旋转 · 右键平移 · 滚轮缩放 · 点击门扇', 'Left-drag orbits · right-drag pans · scroll zooms · click a door leaf');
    return ordinaryFurnitureVisible() ? nav + App.core.tr(' · 选中家具后可拖动', ' · drag selected furniture') : nav;
  };
  const HINT_TOUCHWALK = () => App.core.tr('左下摇杆移动 · 拖动转向 · 点按附近的门扇', 'Joystick moves · drag to look · tap a nearby door leaf');
  const HINT_WALK = () => App.core.tr('WASD 移动 · 对准门扇点击或按 E · P 设为效果参考图 · Esc 暂停', 'WASD moves · aim and click a door leaf or press E · P captures a render reference · Esc pauses');
  function syncHint3d(){
    const floor=walkingSurface && buildingFloor(walkingSurface.floorId);
    const position=walkingSurface?.stairId ? App.core.tr('楼梯','Stairs') : floor?.name;
    const hint=opt.mode==='orbit' ? HINT_ORBIT() : touchWalk ? HINT_TOUCHWALK() : HINT_WALK();
    App.core.$('#hint3d').textContent=opt.mode==='walk' && position ? `${position} · ${hint}` : hint;
  }
  let touchWalk = false;
  const joy = {x:0, y:0, id:null}, walkLook = new THREE.Euler(0, 0, 0, 'YXZ');
  let targetYaw = 0, targetPitch = 0;
  function resetWalkLook(){
    walkLook.setFromQuaternion(camera.quaternion);
    targetYaw = walkLook.y;
    targetPitch = walkLook.x;
  }
  function lookBy(dx, dy, sensitivity = .005, pitchLimit = 1.35){
    targetYaw += dx * sensitivity;
    targetPitch = THREE.MathUtils.clamp(targetPitch + dy * sensitivity, -pitchLimit, pitchLimit);
  }
  function stepWalkLook(dt){
    if (walkLook.y === targetYaw && walkLook.x === targetPitch) return;
    // 输入累计到目标角度，按实际帧间隔追踪，避免鼠标高速采样或不同刷新率改变手感。
    const alpha = -Math.expm1(-dt/.045);
    const approach = (angle, target) => Math.abs(target-angle) < 1e-4 ? target : angle + (target-angle)*alpha;
    walkLook.set(approach(walkLook.x,targetPitch),approach(walkLook.y,targetYaw),0);
    camera.quaternion.setFromEuler(walkLook);
  }
  const clearWalkKeys = () => { for (const key of Object.keys(keys)) keys[key] = false; };

  function currentWalkPose(){
    const center = PC(), angle = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
    return {x:camera.position.x*1000 + center.x, y:camera.position.z*1000 + center.y,
      height:camera.position.y, yaw:angle.y, pitch:angle.x, roomId:roomView.id};
  }
  function validWalkPoint(point){
    if (point.height < .3 || point.height > 3 || blocked(wx(point.x),wz(point.y),null,building?.activeFloorId) ||
        duplex3d?.pointInVoid(activeBuildingFloor(),point.x,point.y)) return false;
    if (point.roomId){
      const room = App.plan.roomDef(point.roomId);
      return !!room && !isBay(room) && App.assistant.pointInPoly(point.x, point.y, room.poly);
    }
    const b = App.store.BOUNDS;
    return point.x >= b.x - 2000 && point.x <= b.x + b.w + 2000 &&
      point.y >= b.y - 2000 && point.y <= b.y + b.h + 2000;
  }
  function lastWalkExit(roomId){
    for (const saved of App.store.state.walk.recent){
      if (saved.roomId && saved.roomId !== roomId) continue; // 全屋漫游只恢复全屋站立点
      const point = roomId && !saved.roomId ? {...saved, roomId} : saved;
      if (validWalkPoint(point)) return point;
    }
    return null;
  }
  function rememberWalkExit(){
    if (!active || opt.mode !== 'walk' || walkingSurface?.stairId ||
        walkingSurface && walkingSurface.floorId!==building?.activeFloorId) return;
    const point = currentWalkPose(), recent = App.store.state.walk.recent, previous = recent[0];
    if (!validWalkPoint(point) || (previous?.roomId === point.roomId && previous.x === point.x && previous.y === point.y &&
        previous.height === point.height && previous.yaw === point.yaw && previous.pitch === point.pitch)) return;
    App.store.state.walk.recent = [point, ...recent.filter(item => item.roomId !== point.roomId)].slice(0, 30);
    App.store.save();
  }
  function showWalkArchitecture(visible){
    for (const root of [archUp,stackedFloors]) root.traverse(object=>{
      if (object.userData.walkOnly) object.visible=visible;
    });
  }
  function resetWalk(){
    const {$} = App.core;
    if ($('#walkPicker').open) $('#walkPicker').close();
    if (!inited) return;
    opt.mode = 'orbit'; walkingSurface=null; walkCtl.unlock(); stopTouchWalk(); clearWalkKeys();
    fly = null; orbit.enabled = active;
    $('#walkOverlay').style.display = 'none'; $('#cross').style.display = 'none';
    exitRoom({silent:true});
    showWalkArchitecture(false);
    showLabels(opt.labels);
    syncModeBtns(); syncHint3d();
  }
  function pauseWalkForDialog(){
    if (opt.mode !== 'walk') return;
    if (walkCtl.isLocked) walkCtl.unlock();
    stopTouchWalk(); clearWalkKeys();
    App.core.$('#walkOverlay').style.display = 'flex';
  }
  function walkRooms(){
    return App.store.ROOMS.filter(room => (!roomView.id || room.id === roomView.id) && !isBay(room));
  }
  function openWalkPicker(){
    if (!active || anim || stage.classList.contains('animating')) return;
    const {$, esc, roomName} = App.core, rooms = walkRooms(), map = $('#walkMap');
    const bounds = App.store.BOUNDS;
    const lastExit = lastWalkExit(roomView.id);
    const base = roomView.id && rooms[0] ? App.geom.bbox(rooms[0].poly) : [bounds.x,bounds.y,bounds.x+bounds.w,bounds.y+bounds.h];
    const [x0,y0,x1,y1] = lastExit ? [Math.min(base[0],lastExit.x), Math.min(base[1],lastExit.y),
      Math.max(base[2],lastExit.x), Math.max(base[3],lastExit.y)] : base;
    const pad = Math.max(160, Math.max(x1-x0,y1-y0)*.035);
    const labelSize = Math.max(90, Math.max(x1-x0,y1-y0)*.017);
    map.setAttribute('viewBox', `${x0-pad} ${y0-pad} ${x1-x0+2*pad} ${y1-y0+2*pad}`);
    const names = rooms.map(room => roomName(room.id));
    const floor = rooms.map((room,i) => App.draw2d.roomShape(room,
      `class="walk-map-room" fill="${outdoors(room) ? '#dce8d5' : '#ece0ce'}" stroke="#b8aa97" vector-effect="non-scaling-stroke" data-walk-room="${esc(room.id)}" tabindex="0" role="button" aria-label="${esc(names[i])}"`)).join('');
    const walls = App.store.WALLS.map((wall,i) => App.store.state.demolished.includes('w'+i) ? '' : App.draw2d.wallShape(wall, 'fill="#8b8579"')).join('');
    const labels = rooms.map((room,i) => `<text x="${room.at[0]}" y="${room.at[1]}" text-anchor="middle" dominant-baseline="middle" fill="#403831" font-size="${labelSize}">${esc(names[i])}</text>`).join('');
    const voids=(activeBuildingFloor()?.voids ?? []).map(({poly})=>
      `<polygon points="${poly.map(p=>p.join(',')).join(' ')}" fill="#f9f6ef" stroke="#8a775f" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>`).join('');
    const marker = lastExit ? `<circle data-walk-last cx="${lastExit.x}" cy="${lastExit.y}" r="${labelSize*.52}" fill="#a95732" stroke="#fff" vector-effect="non-scaling-stroke"/>` : '';
    map.innerHTML = `${floor}<g pointer-events="none">${voids}${walls}${labels}</g>${marker}`;
    $('#walkLastPoint').hidden = !lastExit;
    $('#walkPointStatus').textContent = '';
    pauseWalkForDialog(); $('#walkPicker').showModal(); map.focus();
  }
  function chooseWalkPoint(x, y){
    const {$, tr} = App.core;
    const room = walkRooms().find(item => App.assistant.pointInPoly(x, y, item.poly));
    if (!room || blocked(wx(x),wz(y),null,building?.activeFloorId) || duplex3d?.pointInVoid(activeBuildingFloor(),x,y)){
      $('#walkPointStatus').textContent = tr('请选择房间内避开墙和门的位置。', 'Choose a spot inside a room, clear of walls and doors.');
      return;
    }
    const dir = camera.getWorldDirection(new THREE.Vector3());
    const dx = room.at[0] - x, dy = room.at[1] - y;
    const yaw = Math.hypot(dx, dy) > 30 ? Math.atan2(-dx, -dy) : Math.atan2(-dir.x, -dir.z);
    if (setMode('walk', {x, y, height:ROOM_EYE, yaw, pitch:0, roomId:roomView.id})) $('#walkPicker').close();
  }
  function chooseLastWalkExit(){
    const point = lastWalkExit(roomView.id);
    if (point && setMode('walk', point)) App.core.$('#walkPicker').close();
  }
  function startTouchWalk(){
    touchWalk = true;
    resetWalkLook();
    App.core.$('#walkOverlay').style.display = 'none'; App.core.$('#joy').style.display = 'block'; App.core.$('#walkExit').style.display = 'block';
    syncHint3d();
  }
  function stopTouchWalk(){
    touchWalk = false; joy.x = joy.y = 0; joy.id = null; App.core.$('#joy i').style.transform = '';
    App.core.$('#joy').style.display = 'none'; App.core.$('#walkExit').style.display = 'none';
  }
  function bindJoystick(){
    const el = App.core.$('#joy'), knob = App.core.$('#joy i'), R = 50;
    const upd = e => {
      const r = el.getBoundingClientRect();
      let dx = e.clientX - (r.left + r.width/2), dy = e.clientY - (r.top + r.height/2);
      const L = Math.hypot(dx, dy); if (L > R){ dx *= R/L; dy *= R/L; }
      joy.x = dx/R; joy.y = dy/R; knob.style.transform = `translate(${dx}px,${dy}px)`;
    };
    el.addEventListener('pointerdown', e => { e.preventDefault(); joy.id = e.pointerId; el.setPointerCapture(e.pointerId); upd(e); });
    el.addEventListener('pointermove', e => { if (e.pointerId === joy.id) upd(e); });
    const end = e => { if (e.pointerId !== joy.id) return; joy.id = null; joy.x = joy.y = 0; knob.style.transform = ''; };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  }
  function entryPose(){
    // 漫游起点：入户门（没有 entry 标记时取第一扇门）外 0.6m，朝门内看
    const d = App.store.DOORS.find(x => x.entry) || App.store.DOORS[0];
    const [x0, y0, x1, y1] = d ? d.rect : [0, 0, 0, 0];
    const cx = (x0 + x1)/2, cy = (y0 + y1)/2, c = PC();
    if (!d) return [wx(c.x), 1.6, wz(c.y), wx(c.x), 1.5, wz(c.y) - 1];
    const thinX = (x1 - x0) <= (y1 - y0);                 // 门洞在竖墙里 → 从 x 方向进出
    const s = thinX ? (cx <= c.x ? -1 : 1) : (cy <= c.y ? -1 : 1);
    const off = (thinX ? (x1 - x0) : (y1 - y0))/2 + 600;
    const px = cx + (thinX ? s*off : 0), py = cy + (thinX ? 0 : s*off);
    return [wx(px), 1.6, wz(py), wx(cx), 1.5, wz(cy)];
  }
  function setMode(m, requestedPoint){
    if (!active || anim || stage.classList.contains('animating') || (m === opt.mode && !requestedPoint)) return false;
    const currentRoom = roomView.id;
    if (requestedPoint && !validWalkPoint(requestedPoint)){
      App.core.toast(App.core.tr('这个站立点已不可用，请重新选点。', 'This standing point is unavailable. Pick another spot.'));
      return false;
    }
    if (opt.mode === 'walk' && m === 'orbit') rememberWalkExit();
    walkingSurface=null;
    opt.mode = m; roomLens(false); syncModeBtns();
    if (m === 'walk'){
      App.interact.select(null);
      if (opt.cut !== FULL_WALL_MODE){ opt.cut = FULL_WALL_MODE; syncCutBtns(); sync(); }
      orbit.enabled = false; fly = null; wholeView = null;
      const roomId = requestedPoint ? requestedPoint.roomId : currentRoom;
      const start = requestedPoint || lastWalkExit(roomId);
      roomView.id = roomId; roomView.arrived = !!roomId; roomView.fallback = false;
      stage.classList.toggle('roomview', !!roomId);
      syncRoomListSel();
      if (start){
        camera.position.set(wx(start.x), start.height, wz(start.y));
        camera.quaternion.setFromEuler(new THREE.Euler(start.pitch, start.yaw, 0, 'YXZ'));
      } else {
        const e = roomId ? interiorWalkPose(roomId) : entryPose();
        camera.position.set(e[0], e[1], e[2]); camera.lookAt(e[3], e[4], e[5]);
      }
      const floor=activeBuildingFloor();
      if (floor){
        let point=planCoordinates(camera.position);
        if (duplex3d.pointInVoid(floor,point.x,point.y) || !raisedFloorSupport(floor,point)){
          const safe=walkRooms().flatMap(room=>{
            const [x0,y0,x1,y1]=App.geom.bbox(room.poly);
            const candidates=[room.at];
            for (const u of [.2,.5,.8]) for (const v of [.2,.5,.8]){
              candidates.push([x0+(x1-x0)*u,y0+(y1-y0)*v]);
            }
            return candidates.filter(([x,y])=>App.assistant.pointInPoly(x,y,room.poly));
          }).find(([x,y])=>!blocked(wx(x),wz(y),null,floor.id) && !duplex3d.pointInVoid(floor,x,y));
          if (safe){
            point={x:safe[0],y:safe[1]};
            camera.position.set(wx(point.x),ROOM_EYE,wz(point.y));
          }
        }
        walkingSurface={...point,floorId:floor.id,elevation:floor.elevation};
      }
      resetWalkLook();
      applyRoomClip(roomId);
      App.core.$('#walkOverlay').style.display = walkCtl.isLocked || touchWalk ? 'none' : 'flex';
      clearWalkKeys();
      syncHint3d();
    } else {
      walkCtl.unlock(); stopTouchWalk(); clearWalkKeys(); orbit.enabled = true;
      App.core.$('#walkOverlay').style.display = 'none'; App.core.$('#cross').style.display = 'none';
      syncHint3d();
      if (roomView.id && App.plan.roomDef(roomView.id)){
        // 室内漫游结束：回到该房间的进房机位，重新裁切
        orbit.enabled = false; fly = null;
        roomView.arrived = false; applyRoomClip(null);
        App.interact.select?.({kind: 'room', id: roomView.id});
        const P = interiorPose(roomView.id);
        if (P) flyTo(P, 800, () => { roomView.arrived = true; applyRoomClip(roomView.id); renderRoomBar(); });
      } else {
        syncRoomListSel();
        orbit.target.set(0, 0, 0); flyTo(isoWhole());
      }
    }
    showLabels(opt.labels && m === 'orbit' && !roomView.id);
    renderRoomBar();
    showWalkArchitecture(m==='walk');
    if (mepWorkspace()) App.mepEditor?.render();
    return true;
  }
  function curveBandDistance(curve,x,y){
    const half = curve.thickness/2;
    const angle = Math.atan2(y-curve.cy,x-curve.cx);
    const offset = wrapped((angle-curve.start)*Math.sign(curve.sweep));
    if (offset <= Math.abs(curve.sweep)){
      const radial = Math.hypot(x-curve.cx,y-curve.cy);
      return Math.max(0,Math.abs(radial-curve.radius)-half);
    }
    // 弧带端面沿半径平切；圆弧外侧只与实际端面比较。
    return Math.min(...[0,1].map(t => segmentDistance(
      App.geom.curvePoint(curve,t,-half),App.geom.curvePoint(curve,t,half),x,y)));
  }
  function blocked(x,z,from=null,floorId=walkingSurface?.floorId ?? building?.activeFloorId,foot){
    const center=PC(), px=x*1000+center.x, py=z*1000+center.y, radius=220;
    const collides=({rect:[x0,y0,x1,y1],curve,edge},reach)=>{
      if (!reach || Math.hypot(Math.max(x0-px,0,px-x1),Math.max(y0-py,0,py-y1))>=reach) return false;
      if (edge){
        const distance=edge.curve ? curveBandDistance(edge.curve,px,py) : segmentDistance(edge.a,edge.b,px,py);
        return distance<reach;
      }
      return !curve || curveBandDistance(curve,px,py)<reach;
    };
    const volumetric=Number.isFinite(foot);
    if (volumetric){
      for (const {worldY,solids} of renderedFloors.values()){
        const base=worldY*1000;
        if (solids.some(solid=>collides(solid,duplex3d.walkCollisionRadius(foot,base+solid.bottom*1000,base+solid.top*1000)))) return true;
      }
    } else {
      const floorColliders=renderedFloors.get(floorId)?.colliders ?? colliders;
      if (floorColliders.some(collider=>collides(collider,radius))) return true;
    }
    // A closing leaf can overlap a standing walker. Let them step clear of that
    // leaf while keeping all walls and every other door solid.
    return doors.some(door=>{
      const {base,height}=door.opening;
      const reach=volumetric ? M(duplex3d.walkCollisionRadius(foot,base*1000,(base+height)*1000)) :
        door.floorId===floorId ? M(radius) : 0;
      return reach>0 && door.blocks(x,z,reach) && !(from && door.blocks(from.x,from.z,reach));
    });
  }
  function raisedFloorSupport(floor,{x,y}){
    if (!building.floors.some(candidate=>candidate.elevation<floor.elevation)) return true;
    const {plan}=floor;
    const rooms=floor.id===building.activeFloorId ? App.store.ROOMS : plan.rooms;
    return rooms.some(room=>!isBay(room) && App.assistant.pointInPoly(x,y,room.arcs?.length && !room.vertices ? App.geom.roomOutline(room) : room.poly)) ||
      [...plan.doors,...plan.slides].some(({rect:[a,b,c,d]})=>x>=a && x<=c && y>=b && y<=d);
  }
  function stepAcrossFloors(dx,dz){
    const position=camera.position, next=planCoordinates({x:position.x+dx,z:position.z+dz});
    const previous=walkingSurface, surface=duplex3d.walkSurface(building,previous,next);
    if (!surface || (!surface.stairId && !raisedFloorSupport(buildingFloor(surface.floorId),next)) ||
        blocked(position.x+dx,position.z+dz,position,surface.floorId,
          surface.elevation-activeBuildingFloor().elevation)) return false;
    if (surface.stairId && roomView.id) exitRoom({silent:true});
    walkingSurface={...surface,...next};
    position.x+=dx;
    position.z+=dz;
    position.y=ROOM_EYE+M(surface.elevation-activeBuildingFloor().elevation);
    if (previous.floorId!==surface.floorId || previous.stairId!==surface.stairId) syncHint3d();
    return true;
  }
  function stepWalk(dt){
    if (!walkCtl.isLocked && !touchWalk) return;
    stepWalkLook(dt);
    const sp = (keys.ShiftLeft || keys.ShiftRight ? 2.6 : 1.4) * dt, fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x), mv = new THREE.Vector3();
    if (keys.KeyW || keys.ArrowUp) mv.add(fwd); if (keys.KeyS || keys.ArrowDown) mv.sub(fwd);
    if (keys.KeyD || keys.ArrowRight) mv.add(right); if (keys.KeyA || keys.ArrowLeft) mv.sub(right);
    if (touchWalk){ mv.addScaledVector(fwd, -joy.y).addScaledVector(right, joy.x); }
    const mag = Math.min(1, mv.length());        // 摇杆推得越远走得越快
    if (mag < .05) return;
    mv.normalize().multiplyScalar(sp * mag);
    const p = camera.position;
    if (walkingSurface){
      if (roomView.id){
        const b=roomBox(roomView.id), margin=.18;
        if (b && b.X1-b.X0>2*margin) mv.x=THREE.MathUtils.clamp(p.x+mv.x,b.X0+margin,b.X1-margin)-p.x;
        if (b && b.Z1-b.Z0>2*margin) mv.z=THREE.MathUtils.clamp(p.z+mv.z,b.Z0+margin,b.Z1-margin)-p.z;
      }
      // Keep each step short enough to detect a stair landing even at low frame rates.
      const steps = Math.max(1, Math.ceil(Math.hypot(mv.x, mv.z) / .05));
      const stepX = mv.x / steps, stepZ = mv.z / steps;
      for (let i = 0; i < steps; i++){
        if (stepAcrossFloors(stepX, stepZ)) continue;
        const alongX = stepX !== 0 && stepAcrossFloors(stepX, 0);
        const alongZ = stepZ !== 0 && stepAcrossFloors(0, stepZ);
        if (!alongX && !alongZ) break;
      }
      return;
    }
    if (!blocked(p.x + mv.x, p.z, p)) p.x += mv.x;
    if (!blocked(p.x, p.z + mv.z, p)) p.z += mv.z;
    // 室内漫游：限制在房间 AABB 内，裁切之外不会出现「走出墙外」的空白
    if (roomView.id){
      const b = roomBox(roomView.id); if (b){
        const m = .18;
        if (b.X1 - b.X0 > m*2) p.x = THREE.MathUtils.clamp(p.x, b.X0 + m, b.X1 - m);
        if (b.Z1 - b.Z0 > m*2) p.z = THREE.MathUtils.clamp(p.z, b.Z0 + m, b.Z1 - m);
      }
    }
  }
  addEventListener('pointerup', e => {
    if (active && opt.mode === 'walk' && walkCtl.isLocked && e.isPrimary && e.button === 0) toggleWalkDoor(pick()?.door);
  });
  addEventListener('keydown', e => {
    if (!active || opt.mode !== 'walk' || e.defaultPrevented || e.isComposing ||
        e.target.closest?.('input,select,textarea,[contenteditable],dialog[open]')) return;
    if (e.code === 'KeyP' && !e.metaKey && !e.ctrlKey && !e.altKey && App.core.PUBLIC_ACCESS !== 'guest'){
      e.preventDefault();
      if (!e.repeat) void App.assistant.captureWalkReference();
      return;
    }
    keys[e.code] = true;
    if (e.code === 'KeyE' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) toggleWalkDoor(nearbyWalkDoor());
  });
  addEventListener('keyup', e => keys[e.code] = false);
  addEventListener('blur', clearWalkKeys);
  addEventListener('pagehide', rememberWalkExit);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearWalkKeys(); });

  /* ======================= 工具栏 ======================= */
  function syncModeBtns(){
    document.querySelectorAll('#modes3d .btn').forEach(b => b.classList.toggle('on', b.dataset.mode === opt.mode));
    App.core.$('#walkShot').hidden = opt.mode !== 'walk' || App.core.PUBLIC_ACCESS === 'guest';
    updateDuplexVisibility();
    App.duplex?.renderPicker?.();
    applyTransparency(); syncLayerControls();
  }
  function syncCutBtns(){ document.querySelectorAll('[data-cut]').forEach(b => b.classList.toggle('on', +b.dataset.cut === opt.cut)); }
  function syncWalkTexts(){
    const t = App.core.COARSE
      ? [App.core.tr('从当前站立点继续', 'Continue from the current standing point'), App.core.tr('左下摇杆移动 · 在画面上拖动转向', 'Joystick moves · drag on screen to look'),
         App.core.tr('点按附近的门扇 · 点「退出漫游」回到鸟瞰', 'Tap a nearby door leaf · "Exit walk" returns to orbit')]
      : [App.core.tr('从当前站立点继续', 'Continue from the current standing point'),
         App.core.tr('<kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> 移动 · 鼠标转向 · <kbd>Shift</kbd> 快走', '<kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> move · mouse looks · <kbd>Shift</kbd> runs'),
         App.core.tr('对准门扇点击或按 <kbd>E</kbd> · <kbd>P</kbd> 设为效果参考图 · <kbd>Esc</kbd> 暂停', 'Aim and click a door leaf or press <kbd>E</kbd> · <kbd>P</kbd> captures a render reference · <kbd>Esc</kbd> pauses')];
    t.forEach((h, i) => App.core.$('#wo' + (i + 1)).innerHTML = h);
    syncHint3d();
  }
  function bindUI(){
    const {$} = App.core;
    document.querySelectorAll('#modes3d .btn').forEach(b => b.onclick = () => setMode(b.dataset.mode));
    const transparency = $('#ceilingXrayTransparency');
    transparency.addEventListener('input', () => setTransparency(transparency.valueAsNumber));
    $('#showCeiling').onclick = () => setLayerVisible('ceiling',!ceilingLayerVisible());
    $('#showMepDevices').onclick = () => setLayerVisible('mepDevices',!mepLayerVisible('mepDevices'));
    $('#showMepRuns').onclick = () => setLayerVisible('mepRuns',!mepLayerVisible('mepRuns'));
    $('#mep3dSystems')?.addEventListener('click', e => {
      const system = e.target.closest('[data-mep3d-system]')?.dataset.mep3dSystem;
      if (system) setMepSystem(system, !mepSystemVisible(system));
    });
    $('#mep3dCircuit')?.addEventListener('change', e => setMepCircuit(e.target.value));
    $('#walkChoose').onclick = $('#rbStand').onclick = openWalkPicker;
    $('#walkLastPoint').onclick = chooseLastWalkExit;
    const map = $('#walkMap');
    map.onclick = e => {
      if (e.target.closest('[data-walk-last]')) return chooseLastWalkExit();
      const transform = map.getScreenCTM(); if (!transform) return;
      const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(transform.inverse());
      chooseWalkPoint(point.x, point.y);
    };
    map.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const room = App.plan.roomDef(e.target.dataset.walkRoom);
      if (room){ e.preventDefault(); chooseWalkPoint(...room.at); }
    });
    $('#walkShot').onclick = () => void App.assistant.captureWalkReference();
    // 触屏设备用摇杆漫游；桌面端锁定鼠标，锁定失败时也退回到摇杆
    $('#walkStart').onclick = () => App.core.COARSE ? startTouchWalk() : walkCtl.lock();
    document.addEventListener('pointerlockerror', () => {
      if (active && opt.mode === 'walk' && !$('#walkPicker').open) startTouchWalk();
    });
    App.core.$('#walkExit').onclick = () => setMode('orbit');
    bindJoystick();
    syncModeBtns();
    syncWalkTexts();
    App.core.$('#vIso').onclick = () => { if (opt.mode === 'walk') setMode('orbit'); if (roomView.id) exitRoom({silent: true}); flyTo(isoWhole()); };
    App.core.$('#vTop').onclick = () => { if (opt.mode === 'walk') setMode('orbit'); if (roomView.id) exitRoom({silent: true}); flyTo(topWhole()); };
    document.querySelectorAll('[data-cut]').forEach(b => b.onclick = () => { if (opt.mode === 'walk') return; opt.cut = +b.dataset.cut; syncCutBtns(); sync(); });
    document.querySelectorAll('#toggles3d .btn').forEach(b => b.onclick = () => {
      const k = b.dataset.t;
      if (k === 'furn' && !layoutWorkspace()) return;
      opt[k] = !opt[k]; b.classList.toggle('on', opt[k]);
      if (k === 'furn'){
        syncFurnitureVisibility();
        updateRoomLights(true);
        syncHint3d();
        if (!opt.furn && App.store.ui.sel?.kind==='furn') App.interact.select(null);
      }
      if (k === 'labels') showLabels(opt.labels && opt.mode === 'orbit' && !roomView.id);
      if (k === 'night') applyLight();
    });
    App.core.$('#sun').oninput = e => { opt.hour = +e.target.value; applyLight(); };
    // 室内标题条：返回鸟瞰 / 室内漫游 / 房间效果图
    App.core.$('#rbBack').onclick = () => exitRoom();
    App.core.$('#rbWalk').onclick = () => { if (roomView.id && opt.mode !== 'walk') setMode('walk'); };
    App.core.$('#rbRender').onclick = async () => {
      const id = roomView.id; if (!id || !App.assistant.renderGenerate) return;
      if (App.assistant.renderState && App.assistant.renderState.busy) return;
      if (App.assistant.renderState && App.assistant.renderState.online === false){
        App.core.toast(App.core.PUBLIC_ACCESS === 'owner' ? App.assistant.publicAiOffline() :
          App.core.tr('本地服务未连接：请先在项目根运行 node server.mjs', 'Local service is not running — start node server.mjs in the project root'));
        return;
      }
      const msg = App.core.$('#rbMsg');
      if (msg) msg.textContent = App.core.tr('正在截图…', 'Capturing…');
      const rec = await App.assistant.renderGenerate({kind: 'room', roomId: id});
      if (msg) msg.textContent = rec ? App.core.tr('已生成', 'Done') : '';
      if (!rec) App.core.toast(App.core.tr('房间效果图生成失败，详情见右侧「效果图」页签', 'Room render failed — see the Renders tab for details'));
    };
  }

  /* ======================= 主循环 ======================= */
  const clock = new THREE.Clock();
  function startLoop(){ if (!raf){ clock.getDelta(); raf = requestAnimationFrame(loop); } }
  function loop(){
    raf = requestAnimationFrame(loop);
    const dt = Math.min(clock.getDelta(), .05), now = performance.now();
    if (anim){ const t = clamp01((now - anim.t0)/anim.dur); anim.fn(t); if (t >= 1){ const r = anim.res; anim = null; r(); } }
    else if (fly){ const t = clamp01((now - fly.t0)/fly.dur); camTween(fly.A, fly.B, ease(t)); if (t >= 1){ const f = fly; fly = null; f.done && f.done(); } }
    else if (opt.mode === 'walk') stepWalk(dt);
    else if (orbit.enabled) orbit.update();
    doors.forEach(d => {
      d.progress += (Number(d.open) - d.progress) * Math.min(1, dt*6);
      d.move(d.progress);
    });
    updateSel(); updateCeilingVisibility(); updateRoomLights(false,now);
    renderer.render(scene, camera);
    labelRenderer.render(scene, camera);
  }

  // 截图：scale 放大时按比例改渲染尺寸离屏渲染，再恢复；clean 隐藏房间标签与选中框
  function shotURL(opts = {}){
    if (!inited) return null;
    if (opts.preserveView || (!activeTransparency() && !mepG.visible && ceilingLayerChoice() === null)) return renderShot(opts);
    captureView = true;
    try {
      applyTransparency();
      return renderShot(opts);
    } finally {
      captureView = false;
      applyTransparency();
      renderer.render(scene,camera);
    }
  }

  function hasVisibleMepDraft(){
    if (!mepG.visible) return false;
    const assistantPreview = Boolean(App.store.ui.mepPreview);
    if (!assistantPreview && !editorRoutePreview()) return false;
    const savedDevices = new Set(App.store.state.mep?.devices?.map(device => device.id));
    return [...mepGroups.values()].some(({root,devices,runs}) => root.visible &&
      (runs.visible && runs.children.some(run => assistantPreview || run.userData.candidate) ||
       devices.visible && devices.children.some(device => assistantPreview || !savedDevices.has(device.userData.mepDevice))));
  }

  function paintVisibleRoomLabels(context, width, height){
    if (!labelG.visible) return;
    const origin = labelRenderer.domElement.getBoundingClientRect();
    context.save();
    context.scale(context.canvas.width / width, context.canvas.height / height);
    context.textBaseline = 'middle';
    for (const {element,visible} of labelG.children){
      if (!visible || !element?.isConnected || getComputedStyle(element).display === 'none') continue;
      const box = element.getBoundingClientRect();
      const x = box.left - origin.left, y = box.top - origin.top;
      if (!box.width || !box.height || x >= width || x + box.width <= 0 || y >= height || y + box.height <= 0) continue;
      const labelStyle = getComputedStyle(element);
      context.beginPath();
      if (context.roundRect) context.roundRect(x, y, box.width, box.height, parseFloat(labelStyle.borderTopLeftRadius));
      else context.rect(x, y, box.width, box.height);
      context.fillStyle = labelStyle.backgroundColor;
      context.strokeStyle = labelStyle.borderTopColor;
      context.lineWidth = 1;
      context.fill();
      context.stroke();
      let textX = x + parseFloat(labelStyle.paddingLeft) + 1;
      const textY = y + box.height / 2;
      for (const [text,style] of [[element.firstChild?.textContent,labelStyle],
        [element.lastElementChild?.textContent,element.lastElementChild && getComputedStyle(element.lastElementChild)]]){
        if (!text || !style) continue;
        textX += style === labelStyle ? 0 : parseFloat(style.marginLeft) || 0;
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        context.fillStyle = style.color;
        context.fillText(text, textX, textY);
        textX += context.measureText(text).width;
      }
    }
    context.restore();
  }

  function currentViewPng(source, width, height, showRoomLabels){
    const includesDraft = hasVisibleMepDraft();
    if ((!showRoomLabels || !labelG.visible) && !includesDraft) return source.toDataURL('image/png');

    // Three renders the design while CSS2D renders labels in a separate layer.
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    const context = canvas.getContext('2d');
    context.drawImage(source, 0, 0);
    if (showRoomLabels) paintVisibleRoomLabels(context, width, height);
    if (includesDraft) App.io.paintMepDraftBadge(context);
    return canvas.toDataURL('image/png');
  }

  function renderShot(opts){
    const scale = Math.max(.25, Math.min(4, Number(opts.scale) || 1));
    const clean = !!opts.clean;
    const preserveView = !!opts.preserveView;
    const width = SW(), height = SH();
    if (!(width > 0 && height > 0)) return null;
    const pixelRatio = renderer.getPixelRatio();
    const screenshotScale = preserveView
      ? Math.min(scale, 8192 / (pixelRatio * Math.max(width,height)), Math.sqrt(24e6 / (width*height)) / pixelRatio)
      : scale;
    if (opt.night) updateRoomLights(true);
    const labelVis = labelG.children.map(o => o.visible), labelsOn = labelG.visible;
    labelRenderer.render(scene, camera);
    if (!preserveView && !clean && scale === 1){ renderer.render(scene,camera); return renderer.domElement.toDataURL('image/png'); }
    try {
      if (selHelper){ scene.remove(selHelper); selHelper.geometry.dispose(); selHelper = null; selKey = null; }
      if (clean){ labelG.children.forEach(o => { o.visible = false; }); labelG.visible = false; }
      renderer.setSize(Math.max(1,Math.round(width*screenshotScale)), Math.max(1,Math.round(height*screenshotScale)), false);
      camera.aspect = width/height; camera.updateProjectionMatrix();
      renderer.render(scene, camera);
      return preserveView ? currentViewPng(renderer.domElement, width, height, !clean) : renderer.domElement.toDataURL('image/png');
    } finally {
      if (clean){ labelG.children.forEach((o, i) => { o.visible = labelVis[i]; }); labelG.visible = labelsOn; }
      renderer.setSize(SW(), SH(), false);
      camera.aspect = SW()/SH(); camera.updateProjectionMatrix();
      updateSel();
      renderer.render(scene, camera);
    }
  }

  function xrayDiagnostics(){
    const count = group => {
      let total = 0;
      group?.traverse(() => total++);
      return total;
    };
    return {
      transparency:activeTransparency(),
      archBuilds, archObjectCount:count(archUp) + count(ceilingG), sceneObjectCount:count(scene),
      materials:[...xrayMats].map(([m, {kind}]) => ({
        kind,id:m.id,transparent:m.transparent,opacity:m.opacity,depthWrite:m.depthWrite,side:m.side,
      })),
      castShadows:[...xrayMeshes].map(([mesh, {kind}]) => ({id:mesh.id,kind,castShadow:mesh.castShadow})),
      ceilingRooms:(ceilingG?.children || []).map(group => ({
        id:group.userData.room, visible:ceilingG.visible && group.visible,
      })),
      visibleFurniture: (furnG?.children || []).filter(visibleInScene).map(item=>item.userData.fid),
      visibleMountedFixtures: [...mountedFixtures].filter(([, item])=>visibleInScene(item)).map(([id])=>id),
      groups:[...mepGroups].map(([system, {root,devices,runs}]) => ({
        system,devices:devices.children.length,runs:runs.children.length,
        devicesVisible:Boolean(mepG.visible && root.visible && devices.visible && devices.children.length),
        runsVisible:Boolean(mepG.visible && root.visible && runs.visible && runs.children.length),
      })),
      mepVisible:Boolean(mepG?.visible),
    };
  }

  function duplexInspection(x,y){
    if (!active || !building) return null;
    const hasPoint=Number.isFinite(x) && Number.isFinite(y);
    if (hasPoint) scene.updateMatrixWorld(true);
    const probe=hasPoint ? new THREE.Raycaster() : null;
    const pointHit=(roots,worldY,direction)=>{
      probe.set(new THREE.Vector3(wx(x),worldY,wz(y)),new THREE.Vector3(0,direction,0));
      return probe.intersectObjects(roots,true)[0];
    };
    const pointHeight=hit=>hit ? +hit.point.y.toFixed(4) : null;
    const finish=hit=>hit ? (hit.face.materialIndex===1 ? 'structure' : 'floor') : null;
    return {
      activeFloorId:building.activeFloorId,
      displayMode:duplexDisplayMode(),
      floors:building.floors.map(floor=>{
        const {worldY,slab,ceilings}=renderedFloors.get(floor.id);
        const slabs=slab.children.filter(mesh=>mesh.userData.slab);
        const seams=slab.children.filter(mesh=>mesh.userData.floorSeam);
        const roofs=ceilings.children.flatMap(group=>group.children.filter(mesh=>mesh.userData.baseCeiling));
        const enclosures=ceilings.children.flatMap(group=>group.children.filter(mesh=>mesh.userData.openingEnclosure));
        const seamCount=parts=>parts.reduce((total,mesh)=>total+mesh.userData.seamPatches,0);
        const result={id:floor.id,elevation:floor.elevation,worldY,visible:visibleInScene(slab),seamParts:seamCount(seams),
          visibleSeamParts:seamCount(seams.filter(visibleInScene))};
        if (!hasPoint) return result;
        const slabTop=pointHit(slabs,worldY+.04,-1), slabBottom=pointHit(slabs,worldY-slabThickness-.01,1);
        const enclosure=pointHit(enclosures,worldY+.02,1);
        return {...result,enclosureAtPoint:pointHeight(enclosure),enclosureFloorId:enclosure ? floor.id : null,
          enclosureSource:enclosure ? 'estimated' : null,slabAtPoint:pointHeight(slabTop),slabTopFinish:finish(slabTop),
          slabBottomAtPoint:pointHeight(slabBottom),slabBottomFinish:finish(slabBottom),
          seamAtPoint:pointHeight(pointHit(seams,worldY+.04,-1)),
          seamBottomAtPoint:pointHeight(pointHit(seams,worldY-slabThickness-.01,1)),
          ceilingAtPoint:pointHeight(pointHit(roofs,worldY+.02,1))};
      }),
      stairs:building.stairs.map(stair=>{
        const group=connectedStairs.children.find(flight=>flight.userData.stairId===stair.id);
        const elevations=group?.children.map(tread=>tread.userData.elevation) ?? [];
        return {id:stair.id,fromFloorId:stair.fromFloorId,toFloorId:stair.toFloorId,treadCount:elevations.length,
          visibleTreadCount:group?.children.filter(visibleInScene).length ?? 0,
          minElevation:elevations.length ? Math.min(...elevations) : null,
          maxElevation:elevations.length ? Math.max(...elevations) : null};
      }),
      walking:walkingSurface ? {...walkingSurface} : null,
    };
  }

  // 相机位姿（契约外的小扩展，供对话上下文使用）：未在 3D 时返回 null
  function viewInfo(){
    if (!active || !camera) return null;
    const r3 = v => ({x:+v.x.toFixed(3), y:+v.y.toFixed(3), z:+v.z.toFixed(3)});
    const target = opt.mode === 'walk' ? camera.getWorldDirection(new THREE.Vector3()).add(camera.position) : orbit.target;
    return {mode: opt.mode, fov: camera.fov, position: r3(camera.position), target: r3(target), room: roomView.id || null};
  }

  function relang(){ syncWalkTexts(); if (inited){ buildLabels(); renderRoomBar(); syncMepCircuits(); } }

  App.view3d = window.View3D = {enter, exit, abandonView, relang, sync:() => sync(), syncDuplexView:() => sync(false,true), shotURL, previewFurnitureModel, furnitureModelStatus, retryFurnitureModel, groundAt, ceilingAt, surfaceAt, flyToRoom:id => active && !anim && flyToRoom(id),
    setTransparency, setLayerVisible, setMepSystem, setMepCircuit, setMepProposalHighlight, xrayDiagnostics, lightingDiagnostics, duplexInspection,
    flyIso: () => active && !anim && flyTo(isoWhole()),
    flyTop: () => active && !anim && flyTo(topWhole()),
    flyToWorld: (...a) => active && !anim && flyToWorld(...a),
    flying: () => !!fly || !!anim, walking: () => active && opt.mode === 'walk', viewInfo, resetWalk, rememberWalkExit,
    // 房间内部视角（任务 5）
    enterRoom: (id, opts) => enterRoom(id, opts),
    exitRoom: (opts) => exitRoom(opts),
    roomViewing: () => !!roomView.id,
    roomId: () => roomView.id,
    clipCount,
    syncBar: renderRoomBar,
    roomPose: id => interiorPose(id),
  };
  return App.view3d;
};
