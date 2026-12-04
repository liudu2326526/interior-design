/* 图纸上传、预览与自动复核。
 * 依赖 App.core、App.store、App.geom、App.plan、App.draw2d、App.io、App.assistant、App.projects。
 */
(() => {
  'use strict';
  const App = globalThis.App;

  /* ======================= 图纸上传与结果预览 ======================= */
  // 上传完成即登记项目。项目列表负责在后台查询识别进度与保存结果。
  const IMP_MAX_BYTES = 25 * 1024 * 1024;    // 服务端上限 40 MiB，给 base64 留余量
  const IMP_MAX_FILES = 20;
  const IMP_UPLOAD_TIMEOUT = 5 * 60_000;
  const impState = {files:[], result:null, onApply:null, retryId:null, submission:null, applying:false, floorId:null,
    review:null, reviewJobId:null, reviewState:null, reviewMode:'preview', reviewRowId:null, reviewSceneKey:null,
    roomLayer:'floor', reviewLayer:'floor', reviewVariant:'fixed', reviewBase:null, reviewApplied:false, reviewTimer:0,
    reviewRerun:true, reviewGen:0, reviewLastActiveAt:0};
  const impEls = {};
  let dialogOpener = null, imageOpener = null, appWasInert = false;

  function canFocus(element){
    return element instanceof HTMLElement && !element.disabled && !element.closest('[inert]') &&
      element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible';
  }

  function restoreFocus(element, fallback){
    (canFocus(element) ? element : fallback)?.focus({preventScroll:true});
  }

  function limitTab(event, dialog){
    const controls = [...dialog.querySelectorAll('button, input, select, textarea, a[href], summary, [tabindex]')]
      .filter(element => element.tabIndex >= 0 && canFocus(element));
    const nextEdge = event.shiftKey ? controls.at(-1) : controls[0];
    const lastEdge = event.shiftKey ? controls[0] : controls.at(-1);
    const active = document.activeElement;
    if (controls.includes(active) && active !== lastEdge) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    (nextEdge || dialog).focus();
  }

  const impSize = n => n >= 1048576 ? (n/1048576).toFixed(1) + ' MB' : n >= 1024 ? Math.round(n/1024) + ' KB' : n + ' B';
  const impProjectReview = () => Boolean(impState.result && impState.reviewMode === 'project' && typeof impState.onApply !== 'function');

  function impStatus(text, pct = null){
    impEls.st.textContent = text;
    impEls.bar.classList.toggle('indet', pct === null);
    if (pct === null){
      impEls.bar.removeAttribute('aria-valuenow');
      impEls.bar.firstElementChild.style.width = '';
    } else {
      impEls.bar.setAttribute('aria-valuenow', String(pct));
      impEls.bar.firstElementChild.style.width = pct + '%';
    }
  }

  function impShow(view){
    impEls.pick.hidden = view !== 'pick';
    impEls.prog.hidden = view !== 'prog';
    impEls.body.hidden = view !== 'preview';
  }

  function impShowDialog(view){
    if (!impEls.wrap.classList.contains('on')){
      dialogOpener = document.activeElement;
      const editor = document.querySelector('.app');
      appWasInert = editor.inert;
      editor.inert = true;
    }
    impShow(view);
    impEls.wrap.classList.add('on');
    impEls.wrap.setAttribute('aria-hidden', 'false');
    impRelang();
    (view === 'pick' ? impEls.drop : impEls.close).focus({preventScroll:true});
  }

  function impErrShow(msg){
    impEls.err.textContent = msg;
    impEls.err.classList.toggle('on', Boolean(msg));
  }

  function impUploadReady(){
    impState.submission = null;
    impEls.cancel.disabled = false;
    impEls.close.disabled = false;
    impUpdateStart();
  }

  function impFail(msg){
    impUploadReady();
    impShow('pick');
    impErrShow(msg);
  }

  function impUpdateStart(){
    impEls.start.disabled = Boolean(impState.submission) || !impState.files.some(item => item.kind === 'floor');
    impEls.start.textContent = App.core.tr('上传并识别', 'Upload and analyze');
  }

  function impRenderFiles(){
    const lists = {floor:impEls.files, ceiling:impEls.ceilingFiles, mep:impEls.mepFiles};
    Object.values(lists).forEach(list => list.replaceChildren());
    impState.files.forEach(({file, kind}, i) => {
      const row = document.createElement('div'); row.className = 'imp-file';
      const name = document.createElement('span'); name.textContent = file.name; name.title = file.name;
      const size = document.createElement('small'); size.textContent = impSize(file.size);
      const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'imp-rm';
      rm.textContent = '×'; rm.title = App.core.tr('移除', 'Remove');
      rm.setAttribute('aria-label', App.core.tr(`移除 ${file.name}`, `Remove ${file.name}`));
      rm.onclick = () => { impState.files.splice(i, 1); impRenderFiles(); };
      row.append(name, size, rm);
      lists[kind].appendChild(row);
    });
    impUpdateStart();
  }

  function impAddFiles(list, kind){
    if (impState.submission) return;
    impErrShow('');
    let total = impState.files.reduce((sum, {file}) => sum + file.size, 0);
    let tooBig = false, empty = false, tooMany = false;
    for (const file of list || []){
      if (impState.files.length >= IMP_MAX_FILES){ tooMany = true; break; }
      if (!file.size){ empty = true; continue; }
      if (total + file.size > IMP_MAX_BYTES){ tooBig = true; continue; }
      impState.files.push({file, kind});
      total += file.size;
    }
    impRenderFiles();
    if (tooMany || tooBig) impErrShow(App.core.tr('户型图、天花图和水电图合计最多 20 个文件，约 25 MB。',
      'Upload up to 20 files and about 25 MB across floor plans, ceiling and MEP drawings.'));
    else if (empty) impErrShow(App.core.tr('选中的文件是空的。', 'The selected file is empty.'));
  }

  function impOpen({retryId, note} = {}){
    if (impState.submission || impState.applying) return false;
    const menu = App.core.$('#importPlanFile').closest('details');
    if (menu) menu.open = false;
    impState.files = []; impState.result = impState.onApply = null;
    impState.retryId = typeof retryId === 'string' ? retryId : null;
    impReviewReset();
    impEls.note.value = typeof note === 'string' ? note : '';
    impEls.file.value = impEls.ceilingFile.value = impEls.mepFile.value = '';
    impErrShow('');
    impRenderFiles();
    impShowDialog('pick');
    return true;
  }

  function impClose(){
    if (!impEls.wrap.classList.contains('on') || impState.applying || impState.submission?.jobId) return;
    if (impState.submission) impAbort();
    impViewClose(false);
    impState.files = []; impState.result = impState.onApply = impState.retryId = null;
    impReviewReset();
    impEls.wrap.classList.remove('on');
    impEls.wrap.setAttribute('aria-hidden', 'true');
    document.querySelector('.app').inert = appWasInert;
    const visibleMenu = document.querySelector('#fileActions')?.closest('details')?.querySelector('summary');
    const fallback = canFocus(visibleMenu) && dialogOpener?.closest('#fileActions') ? visibleMenu : App.core.$('#projectToggle');
    restoreFocus(dialogOpener, fallback);
    dialogOpener = null;
  }

  function impAbort(){
    const submission = impState.submission;
    if (!submission || submission.jobId) return;
    impUploadReady();
    submission.xhr?.abort();
    impShow('pick');
    App.core.toast(App.core.tr('已取消上传', 'Upload cancelled'));
  }

  // File → base64（分块，避免展开运算符在大文件上爆栈）
  async function impFileB64(file){
    const buf = new Uint8Array(await file.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(s);
  }

  async function impStart(){
    if (impState.submission || !impState.files.some(item => item.kind === 'floor')) return;
    const submission = {xhr:null, jobId:null};
    impState.submission = submission;
    impErrShow('');
    impShow('prog');
    impUpdateStart();
    impStatus(App.core.tr('正在读取文件…', 'Reading files…'));

    const files = [];
    try {
      for (const {file, kind} of impState.files){
        const data = await impFileB64(file);
        if (impState.submission !== submission) return;
        files.push({name:file.name, mime:file.type || 'application/octet-stream', data, kind});
      }
    } catch(e){
      if (impState.submission === submission) impFail(App.core.tr('读取文件失败。', 'Could not read the file.'));
      return;
    }

    const xhr = new XMLHttpRequest();
    const note = impEls.note.value.trim();
    const retryId = impState.retryId;
    const name = files.find(file => file.kind === 'floor').name;
    submission.xhr = xhr;
    xhr.upload.onprogress = e => {
      if (impState.submission !== submission || !e.lengthComputable || !e.total) return;
      impStatus(App.core.tr('正在上传图纸…', 'Uploading the drawing…'), Math.round(e.loaded / e.total * 100));
    };
    xhr.upload.onload = () => {
      if (impState.submission === submission) impStatus(App.core.tr('正在提交识别任务…', 'Submitting the recognition job…'));
    };
    xhr.onload = async () => {
      if (impState.submission !== submission) return;
      if (xhr.status !== 202) return impFail(App.assistant.aiResponseMessage(xhr.status, xhr.responseText));
      let jobId;
      try { jobId = JSON.parse(xhr.responseText).id; } catch(e){}
      if (typeof jobId !== 'string' || !/^[\w-]{1,128}$/.test(jobId)){
        return impFail(App.core.tr('服务未返回任务编号。', 'The service did not return a job ID.'));
      }

      submission.jobId = jobId;
      impEls.cancel.disabled = true;
      impEls.close.disabled = true;
      impStatus(App.core.tr('正在保存项目记录…', 'Saving the project entry…'));
      let rowId;
      try {
        rowId = await App.projects.projectImportSubmitted({jobId, name, note, retryId});
      } catch(e){
        void fetch(App.core.studioPath('/api/jobs/' + jobId), {method:'DELETE', keepalive:true}).catch(() => {});
        return impFail(App.core.tr('无法保存项目记录。', 'Could not save the project entry.'));
      }
      impUploadReady();
      impClose();
      App.projects.openProjects(rowId);
    };
    xhr.onerror = () => {
      if (impState.submission !== submission) return;
      impFail(App.core.PUBLIC_ACCESS === 'owner'
        ? App.core.tr('无法连接公网服务，请重试。', 'Cannot reach the public service. Try again.')
        : App.core.tr('无法连接本机服务，请确认户型装修设计服务正在运行。', 'Cannot reach the local studio service. Make sure it is running.'));
    };
    xhr.ontimeout = () => {
      if (impState.submission === submission) impFail(App.core.tr('上传图纸超时，请重试。', 'Drawing upload timed out. Try again.'));
    };

    try {
      xhr.open('POST', App.projects.projectEndpoint);
      xhr.setRequestHeader('content-type', 'application/json');
      xhr.timeout = IMP_UPLOAD_TIMEOUT;
      impStatus(App.core.tr('正在上传图纸…', 'Uploading the drawing…'), 0);
      xhr.send(JSON.stringify({files, note}));
    } catch(e){
      impFail(App.core.tr('无法提交图纸识别任务。', 'Could not submit the drawing job.'));
    }
  }

  function impCeilingData(data, plan){
    let {ceiling} = data;
    let ceilingMeta = App.io.drawingCeilingMeta(data.ceilingMeta);
    if (ceiling != null){
      try { ceiling = App.ceilingModel.validate(ceiling, plan.rooms); }
      catch {
        ceiling = null;
        ceilingMeta = {source:'unavailable', warnings:[...(ceilingMeta?.warnings || []),
          App.core.tr('天花结果与当前户型不匹配。', 'The ceiling result does not fit this floor plan.')]};
      }
    }
    return {ceiling, ceilingMeta};
  }

  function impSpecialistData(data){
    const record = value => value && typeof value === 'object' && !Array.isArray(value);
    const report = data.sourceValidation;
    return {
      mep: record(data.mep) ? data.mep : data.mep === null ? null : undefined,
      mepMeta: record(data.mepMeta) ? data.mepMeta : undefined,
      sourceValidation: record(report) && ['pass','mismatch','needs_review'].includes(report.status) &&
        /^[a-f0-9]{64}$/.test(report.candidateVersion) ? report : undefined,
    };
  }

  function impOpenResult(data, onApply, meta = {}){
    if (impState.submission || impState.applying) return false;
    const snapshot = data?.building && App.duplex?.projectSnapshot(data.building);
    if (data?.building != null && !snapshot){
      App.core.toast(App.core.tr('复式识别结果缺少有效楼层。', 'The result does not contain valid levels.'));
      return false;
    }
    const previewPlan = snapshot ? {...snapshot.plan, name:data.plan?.name ?? snapshot.plan.name} : data?.plan;
    const result = App.plan.sanitizePlan(previewPlan);
    if (!result.ok){
      App.core.toast(App.core.tr('识别结果不是有效户型。', 'The result is not a valid floor plan.'));
      return false;
    }
    impState.result = {
      plan:result.plan,
      furniture:App.io.drawingFurniture(data.furniture),
      explanation:typeof data.explanation === 'string' ? data.explanation.trim() : '',
      ...impCeilingData(data, result.plan),
      ...impSpecialistData(data),
      ...(snapshot ? {building:snapshot.building} : {}),
    };
    impState.floorId = snapshot?.building.activeFloorId ?? null;
    impState.onApply = onApply;
    impState.review = null;
    impState.reviewJobId = typeof meta.jobId === 'string' ? meta.jobId : null;
    impState.reviewArchive = meta.archivedReview || null;
    impState.reviewState = typeof meta.reviewState === 'string' ? meta.reviewState : null;
    impState.reviewMode = meta.mode === 'project' ? 'project' : 'preview';
    impState.reviewRowId = typeof meta.rowId === 'string' ? meta.rowId : null;
    impState.reviewSceneKey = impState.reviewMode === 'project' ? meta.sceneKey ?? App.projects.activeSceneKey : null;
    impState.roomLayer = impState.reviewLayer = 'floor';
    impState.reviewVariant = 'fixed';
    impState.reviewBase = null;
    impState.reviewApplied = false;
    impErrShow('');
    impShowDialog('preview');
    impReviewStart();
    return true;
  }

  /* ---------- 自动复核（服务端契约：GET/POST /api/jobs/<id>/review） ---------- */
  const IMP_REVIEW_POLL = 5000;
  // 单次模型回合最长 60 分钟。仅在一直读不到有效状态或报告时停止轮询。
  const IMP_REVIEW_GIVEUP = 61 * 60_000;
  const IMP_REVIEW_STATES = ['pending', 'running', 'match', 'differ', 'unavailable'];
  const impReviewURL = jobId => App.core.studioPath('/api/jobs/' + encodeURIComponent(jobId) + '/review');

  function impReviewStop(){
    clearTimeout(impState.reviewTimer);
    impState.reviewTimer = 0;
    // 代次递增让在途请求的结果作废，避免旧轮询把新状态覆盖掉。
    impState.reviewGen++;
  }

  function impReviewReset(){
    impReviewStop();
    impState.floorId = null;
    impState.review = null; impState.reviewJobId = null; impState.reviewState = null; impState.reviewArchive = null;
    impState.reviewMode = 'preview'; impState.reviewRowId = impState.reviewSceneKey = null;
    impState.reviewVariant = 'fixed'; impState.reviewBase = null; impState.reviewApplied = false;
    impState.reviewRerun = true; impState.reviewLastActiveAt = 0;
    impReviewRender();
  }

  async function impReviewFetch(jobId){
    try {
      const response = await fetch(impReviewURL(jobId), {cache:'no-store', signal:AbortSignal.timeout(15000)});
      if (!response.ok) return null;
      const data = await response.json();
      return data && typeof data === 'object' ? data : null;
    } catch(e){ return null; }
  }

  async function impReviewJobState(jobId){
    // 识别结果已加载，cursor=1 只读取任务元数据。
    const url = App.core.studioPath('/api/jobs/' + encodeURIComponent(jobId) + '?cursor=1');
    try {
      const response = await fetch(url, {cache:'no-store', signal:AbortSignal.timeout(15000)});
      if (response.status === 404) return 'unavailable';
      if (!response.ok) return null;
      const {review} = await response.json();
      return review?.state ?? null;
    } catch(e){ return null; }
  }

  function impReviewAccept(raw){
    const s = raw && typeof raw === 'object' ? raw : {};
    const now = IMP_REVIEW_STATES.includes(s.state) ? s.state : 'unavailable';
    impState.review = {
      state: now,
      summary: typeof s.summary === 'string' ? s.summary : '',
      issues: Array.isArray(s.issues) ? s.issues.filter(i => i && typeof i === 'object') : [],
      advisories: Array.isArray(s.advisories) ? s.advisories.filter(i => i && typeof i === 'object') : [],
      fixed: s.fixed && typeof s.fixed === 'object' ? s.fixed : null,
      delta: s.delta && typeof s.delta === 'object' ? s.delta : null,
      ceilingMeta: App.io.drawingCeilingMeta(s.ceilingMeta),
      updatedAt: Number.isFinite(+s.updatedAt) ? +s.updatedAt : Date.now(),
    };
    // 旧服务端不带 rerun 字段：按可重跑处理，保持原行为。
    impState.reviewRerun = s.rerun !== false;
    impState.reviewState = now;
    impReviewRender();
  }

  // 轮询的任务、弹窗和编辑会话应仍是打开复核时的那一份。
  function impReviewAlive(jobId, gen){
    return impState.reviewJobId === jobId && impState.reviewGen === gen &&
      (impState.reviewMode === 'preview' || impState.reviewSceneKey === App.projects.activeSceneKey) &&
      Boolean(impEls.wrap) && impEls.wrap.classList.contains('on');
  }

  function impReviewStart(){
    impReviewStop();
    const jobId = impState.reviewJobId, now = impState.reviewState, gen = impState.reviewGen;
    if (!jobId || !IMP_REVIEW_STATES.includes(now)){
      impReviewRender();
      return;
    }
    impState.reviewLastActiveAt = Date.now();
    if (['match', 'differ', 'unavailable'].includes(now)){ void impReviewInitial(jobId, gen); return; }
    impReviewRender();
    impReviewPoll(jobId, gen);
  }

  async function impReviewInitial(jobId, gen){
    const data = await impReviewFetch(jobId);
    if (!impReviewAlive(jobId, gen)) return;
    if (!data){
      if (impState.reviewState === 'differ') impState.reviewState = 'unavailable';
      impReviewRender();
      return;
    }
    impReviewAccept(data);
    if (impState.review.state === 'pending' || impState.review.state === 'running') impReviewPoll(jobId, gen);
  }

  function impReviewPoll(jobId, gen){
    clearTimeout(impState.reviewTimer);
    impState.reviewTimer = 0;
    const tick = async () => {
      impState.reviewTimer = 0;
      if (!impReviewAlive(jobId, gen)) return;
      const state = await impReviewJobState(jobId);
      if (!impReviewAlive(jobId, gen)) return;
      if (state === 'pending' || state === 'running'){
        impState.reviewLastActiveAt = Date.now();
        impState.reviewState = state;
        impReviewRender();
        impState.reviewTimer = setTimeout(tick, IMP_REVIEW_POLL);
        return;
      }
      if (state === 'unavailable'){
        const data = await impReviewFetch(jobId);
        if (impReviewAlive(jobId, gen)) impReviewAccept(data || {state});
        return;
      }
      const data = await impReviewFetch(jobId);
      if (!impReviewAlive(jobId, gen)) return;
      if (!data){
        if (Date.now() - impState.reviewLastActiveAt > IMP_REVIEW_GIVEUP){
          impReviewAccept({state:'unavailable'});
          return;
        }
        impState.reviewTimer = setTimeout(tick, IMP_REVIEW_POLL);
        return;
      }
      impReviewAccept(data);
      if (impState.review.state === 'pending' || impState.review.state === 'running')
        impState.reviewTimer = setTimeout(tick, IMP_REVIEW_POLL);
    };
    void tick();
  }

  async function impReviewRetry(){
    const jobId = impState.reviewJobId, requestGen = impState.reviewGen;
    if (!jobId || !impReviewAlive(jobId, requestGen)) return;
    try {
      const response = await fetch(impReviewURL(jobId), {method:'POST', signal:AbortSignal.timeout(15000)});
      if (!response.ok) return;
    } catch(e){ return; }
    if (!impReviewAlive(jobId, requestGen)) return;
    impReviewStop();
    const gen = impState.reviewGen;
    impState.review = null;
    impState.reviewState = 'pending';
    impState.reviewApplied = false;
    impState.reviewLastActiveAt = Date.now();
    impReviewRender();
    impReviewPoll(jobId, gen);
  }

  // 服务端修正数据：户型走 sanitizePlan，家具沿用图纸导入的过滤口径
  function impReviewFixedData(){
    if (impState.result?.building) return null;
    const fixed = impState.review?.fixed;
    if (!fixed) return null;
    const result = App.plan.sanitizePlan(fixed.plan);
    if (!result.ok) return null;
    const plan = {...result.plan, name:impState.result?.plan?.name ?? result.plan.name};
    return {plan, furniture:App.io.drawingFurniture(fixed.furniture), ...impCeilingData(fixed, plan), ...impSpecialistData(fixed)};
  }

  function impReviewFixedPreview(fixed, baseline){
    return {
      ...fixed,
      ceiling: fixed.ceiling === undefined && baseline.ceiling ? App.ceilingModel.normalize(baseline.ceiling, fixed.plan.rooms) : fixed.ceiling,
      ceilingMeta: fixed.ceilingMeta || baseline.ceilingMeta,
      mep: fixed.mep === undefined ? baseline.mep : fixed.mep,
      mepMeta: fixed.mepMeta ?? (fixed.mep === undefined ? baseline.mepMeta : undefined),
    };
  }

  function impReviewApply(){
    const fixed = impReviewFixedData();
    if (!fixed) return;
    if (!impState.reviewApplied) impState.reviewBase = impState.result;
    impState.reviewApplied = true;
    impState.reviewVariant = 'fixed';
    impState.result = {...impState.result, ...impReviewFixedPreview(fixed, impState.reviewBase)};
    impRenderPreview();
  }

  function impReviewUndo(){
    if (!impState.reviewBase) return;
    impState.result = impState.reviewBase;
    impState.reviewBase = null;
    impState.reviewApplied = false;
    impState.reviewVariant = 'fixed';
    impRenderPreview();
  }

  async function impReviewCreateScheme(){
    const fixed = impReviewFixedData();
    if (!fixed) return;
    const project = App.projects.getActiveProject(), expectedSceneKey = impState.reviewSceneKey;
    if (!project || project.id !== impState.reviewRowId || expectedSceneKey !== App.projects.activeSceneKey){
      impClose();
      App.core.toast(App.core.tr('当前方案已切换，请重新打开图纸复核。', 'The active design changed. Reopen the drawing review.'));
      return;
    }
    const label = App.core.tr('图纸修正版', 'Corrected drawing');
    const names = new Set(project.schemes.map(scheme => scheme.name));
    let name = label;
    for (let n = 2; names.has(name); n++) name = `${label} ${n}`;
    const snapshot = App.io.snapshotFromRecognition(fixed.plan, fixed.furniture, {...fixed, fallbackSnapshot:App.io.studio.projectJSON()});
    if (!snapshot) return;
    const created = await App.projects.createScheme({
      from:'baseline', name, snapshot, origin:'review', expectedSceneKey,
      reviewVersion:Number.isFinite(+impState.review?.updatedAt) ? +impState.review.updatedAt : 0,
    });
    if (!created) return;
    if (impState.reviewSceneKey === expectedSceneKey) impClose();
    App.core.toast(App.core.tr(`已创建方案「${name}」`, `Created design “${name}”`));
  }

  function impReviewDelta(delta){
    if (!delta || typeof delta !== 'object') return '';
    const parts = [];
    const pair = (label, item, digits, unit) => {
      if (!item || typeof item !== 'object') return;
      const before = Number(item.before), after = Number(item.after);
      if (!Number.isFinite(before) || !Number.isFinite(after) || before === after) return;
      const show = v => digits ? v.toFixed(digits) : String(v);
      parts.push(`${label} ${show(before)}→${show(after)}${unit || ''}`);
    };
    pair(App.core.tr('房间', 'Rooms'), delta.rooms);
    pair(App.core.tr('面积', 'Area'), delta.area, 1, ' m²');
    pair(App.core.tr('墙', 'Walls'), delta.walls);
    pair(App.core.tr('窗', 'Windows'), delta.wins);
    pair(App.core.tr('门', 'Doors'), delta.doors);
    pair(App.core.tr('家具', 'Furniture'), delta.furniture);
    return parts.join(' · ');
  }

  // 墙体 / 窗：sanitizePlan 的弧线条目是对象，转成渲染层使用的数组形态
  function impReviewWall(w){
    if (Array.isArray(w)) return w;
    const curve = App.geom.curvedSpan(w);
    return [...App.geom.curveBounds(curve), w.kind, w.height, curve];
  }
  function impReviewWin(w){
    if (Array.isArray(w)) return w;
    return [...App.geom.curveBounds(App.geom.curvedSpan(w)), App.geom.curvedSpan(w)];
  }

  // 整图 SVG：按 bounds 适配，只画房间、墙体、门窗和家具，不做标注与尺寸线
  function impReviewViewBox(plans){
    const list = plans.filter(p => p && p.bounds);
    if (!list.length) return '0 0 1 1';
    const x0 = Math.min(...list.map(p => p.bounds.x)), y0 = Math.min(...list.map(p => p.bounds.y));
    const x1 = Math.max(...list.map(p => p.bounds.x + p.bounds.w));
    const y1 = Math.max(...list.map(p => p.bounds.y + p.bounds.h));
    const pad = Math.max(200, Math.max(x1-x0, y1-y0) * .02);
    return `${x0-pad} ${y0-pad} ${x1-x0+pad*2} ${y1-y0+pad*2}`;
  }
  function impCeilingShape(rooms, ceiling, viewBox){
    if (!ceiling) return '';
    const {tr, esc} = App.core, model = App.ceilingModel;
    const scale = 200 / Math.max(...viewBox.split(/\s+/).slice(2).map(Number));
    const path = points => 'M' + points.map(point => point.join(' ')).join('L');
    return rooms.map(room => {
      const design = model.room(ceiling, room.id);
      const zones = [...design.zones].sort((a,b) => a.drop - b.drop).map(zone => {
        const d = [model.outline(zone), ...(zone.holes || [])].map(points => path(points) + 'Z').join(' ');
        const height = model.baseHeight(ceiling, room.id) - zone.drop;
        return `<path d="${d}" fill-rule="evenodd" fill="${zone.color}" stroke="#a97145" stroke-width="1.4" vector-effect="non-scaling-stroke"><title>${esc(zone.name)} · ${height} mm</title></path>`;
      });
      const edges = design.edges.map(edge => {
        const zone = edge.zoneId ? design.zones.find(item => item.id === edge.zoneId) : room;
        const region = edge.hole === undefined ? zone : {poly:zone.holes[edge.hole]};
        const cove = edge.type === 'cove';
        return `<path d="${path(model.edgePoints(region, edge.edge))}" fill="none" stroke="${cove ? '#d39728' : '#846a56'}" stroke-width="3" vector-effect="non-scaling-stroke"><title>${cove ? tr('灯槽', 'Light cove') : tr('收边', 'Trim')}</title></path>`;
      });
      const fixtures = design.fixtures.map(fixture => {
        const defaults = App.ceilingFurniture.defaults(fixture.type);
        const length = fixture.length ?? defaults.w, width = fixture.width ?? defaults.d;
        const symbol = App.ceilingEditor.fixtureSymbol(fixture.type, fixture.color);
        const size = App.ceilingEditor.symbolScale(fixture.type, length, width, scale);
        return `<g transform="translate(${fixture.x} ${fixture.y}) rotate(${fixture.rotation || 0})"><title>${esc(defaults.name)} · ${length}×${width} mm</title><g transform="${size}">${symbol}</g></g>`;
      });
      return [...zones, ...edges, ...fixtures].join('');
    }).join('');
  }

  function impReviewMap(plan, furniture, changedIds, viewBox, ceiling, buildingView){
    viewBox ||= impReviewViewBox([plan]);
    const changed = new Set((Array.isArray(changedIds) ? changedIds : []).map(String));
    let s = '';
    const rooms = plan.rooms;
    [...rooms.filter(room => room.outdoor), ...rooms.filter(room => !room.outdoor)].forEach(r => {
      const room = r.arcs?.length ? {...r, vertices:r.poly, poly:App.geom.roomOutline(r)} : r;
      s += App.draw2d.roomShape(room, changed.has(String(r.id))
        ? 'fill="#f3e3d8" stroke="#b5653a" stroke-width="1.6" vector-effect="non-scaling-stroke"'
        : `fill="${r.outdoor ? '#d3e2c9' : r.bay ? '#ece3d4' : '#faf6ef'}" stroke="#ded5c7" stroke-width="1" vector-effect="non-scaling-stroke"`);
    });
    plan.slides.forEach(({rect:[x0, y0, x1, y1]}) => {
      s += `<rect x="${x0}" y="${y0}" width="${x1-x0}" height="${y1-y0}" fill="#fffdf9" stroke="#b9b0a0" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
    });
    plan.doors.forEach(d => {
      const [x0, y0, x1, y1] = d.rect;
      s += `<rect x="${x0}" y="${y0}" width="${x1-x0}" height="${y1-y0}" fill="#e2dacb" stroke="#b9b0a0" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
    });
    plan.walls.forEach(w => { s += App.draw2d.wallShape(impReviewWall(w), 'fill="#a7a195"'); });
    plan.wins.forEach(w => {
      const [x0, y0, x1, y1, curve] = impReviewWin(w);
      s += curve ? `<path d="${App.draw2d.curveBandPath(curve)}" fill="#f7fbfd" stroke="#4f7394" stroke-width="1" vector-effect="non-scaling-stroke"/>`
        : `<rect x="${x0}" y="${y0}" width="${x1-x0}" height="${y1-y0}" fill="#f7fbfd" stroke="#4f7394" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
    });
    if (ceiling !== undefined){
      s += impCeilingShape(rooms, ceiling, viewBox);
      return `<svg viewBox="${viewBox}" role="img" aria-label="${App.core.tr('天花对比图', 'Ceiling comparison')}">${s}</svg>`;
    }
    const list = App.furnitureHeight.migrateLegacyTVStands(Array.isArray(furniture) ? furniture : [])
      .map(App.geom.normalizeFurn).filter(Boolean);
    const paint = f => `<g transform="translate(${f.cx} ${f.cy}) rotate(${f.rot})">${App.draw2d.furnitureShape(f)}</g>`;
    s += list.filter(f => f.type === 'rug').map(paint).join('') +
      list.filter(f => f.type === 'component').map(paint).join('') +
      list.filter(f => f.type !== 'rug' && f.type !== 'component').map(paint).join('');
    const floor = buildingView?.floor;
    if (floor) s += App.duplex.floorMarkup(buildingView.building, floor.id);
    const label = floor ? App.core.tr(`${floor.name}平面图`, `${floor.name} floor plan`)
      : App.core.tr('户型对比图', 'Plan comparison');
    return `<svg viewBox="${viewBox}" role="img" aria-label="${App.core.esc(label)}">${s}</svg>`;
  }

  const impHasCeiling = data => Boolean(data?.ceiling || data?.ceilingMeta);
  const impFloorFurniture = data => App.furnitureHeight.migrateLegacyTVStands(
    data.ceiling ? data.furniture.filter(item => !App.ceilingFurniture.is(item)) : data.furniture);

  function impResultView(data){
    const building = data?.building;
    if (!building) return data;
    const floor = building.floors.find(item => item.id === impState.floorId) ?? building.floors[0];
    const {plan,state} = floor;
    const {ceiling:storedCeiling, ceilingMeta, mep, mepMeta} = state;
    const furniture = App.io.drawingFurniture(state.furniture);
    const projected = storedCeiling && App.ceilingFurniture.project(
      App.ceilingModel.normalize(storedCeiling, plan.rooms), furniture, plan.rooms);
    const ceiling = projected && (Object.keys(projected.rooms).length || projected.baseHeight !== App.ceilingModel.baseHeight())
      ? projected : undefined;
    return {...data, floor, plan, furniture, ceiling, ceilingMeta, mep, mepMeta};
  }

  function impCeilingDetails(container, data, room, report = false){
    const {tr} = App.core, meta = data?.ceilingMeta;
    container.replaceChildren();
    container.hidden = !impHasCeiling(data);
    if (container.hidden) return;
    const sourceLabels = {
      drawing:tr('依据上传的天花图', 'Based on the uploaded ceiling drawing'),
      generated:tr('AI 生成的天花草案', 'AI-generated ceiling draft'),
      project:tr('来自项目的天花设计', 'Ceiling design from the project'),
      unavailable:tr('暂无可用的天花识别结果', 'No usable ceiling recognition result'),
    };
    const reviewLabels = {
      match:meta?.source === 'generated' ? tr('天花草案已完成复核', 'Ceiling draft review completed') :
        tr('天花复核未发现明显差异', 'Ceiling review found no obvious differences'),
      differ:tr('天花有待核对项', 'Ceiling items need checking'),
      unavailable:tr('天花复核未完成', 'Ceiling review is incomplete'),
    };
    const append = (tag,text) => {
      if (!text) return;
      const node = document.createElement(tag);
      node.textContent = text;
      container.append(node);
    };
    const sourceLabel = meta?.reason === 'no-indoor' ? tr('无室内空间需要天花设计', 'No indoor space needs a ceiling design') :
      sourceLabels[meta?.source] || tr('天花设计', 'Ceiling design');
    append('b', report ? reviewLabels[meta?.reviewState] || tr('天花复核', 'Ceiling review') : sourceLabel);
    if (!report && meta?.estimated) append('p', tr('草案含估算，标高和尺寸待核对。', 'The draft contains estimates. Verify elevations and dimensions.'));
    if (room && data?.ceiling && !room.outdoor && !room.bay){
      const model = App.ceilingModel, design = model.room(data.ceiling, room.id);
      if (meta?.source === 'drawing' && !Object.hasOwn(data.ceiling.rooms, room.id)){
        append('p', tr('图纸未识别到这个房间的天花设计。', 'No ceiling design was recognized for this room.'));
      } else {
        const height = model.baseHeight(data.ceiling, room.id);
        const lowest = Math.min(height, ...design.zones.map(zone => height - zone.drop));
        const base = design.baseHeight === undefined ? tr('沿用全屋原顶', 'Whole-home ceiling setting') : tr('房间原顶净高', 'Room base ceiling');
        append('p', tr(`${base} ${height} mm · 最低完成面 ${lowest} mm · ${design.fixtures.length} 件顶装设备及灯具`,
          `${base} ${height} mm · Lowest ceiling ${lowest} mm · ${design.fixtures.length} ceiling fixtures`));
      }
    }
    if (room) append('p', meta?.coveredOutdoorRooms?.find(item => item.roomId === room.id)?.evidence);
    append('p', report ? meta?.reviewSummary : meta?.alignment);
    if (meta?.warnings.length){
      const list = document.createElement('ul');
      for (const warning of meta.warnings){
        const item = document.createElement('li');
        item.textContent = warning;
        list.append(item);
      }
      container.append(list);
    }
  }

  function impSegment(container, label, options, current, change){
    container.setAttribute('aria-label', label);
    container.replaceChildren(...options.map(([value, text, disabled]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = text;
      button.disabled = Boolean(disabled);
      button.setAttribute('aria-pressed', String(value === current));
      button.onclick = () => {
        const parent = container.closest('#impReview, #impView, .imp-room-review');
        change(value);
        const group = container.isConnected ? container : Array.from(parent?.querySelectorAll('[role="group"]') || [])
          .find(node => node.getAttribute('aria-label') === label);
        group?.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
      };
      return button;
    }));
  }

  function impLayerSegment(container, current, change){
    const {tr} = App.core;
    impSegment(container, tr('图层', 'Drawing layer'), [
      ['floor',tr('户型平面','Floor plan')], ['ceiling',tr('天花顶面','Ceiling plan')],
    ], current, change);
  }

  function impReviewButton(label, primary, onClick){
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn' + (primary ? ' primary' : '');
    b.textContent = label;
    b.onclick = onClick;
    return b;
  }

  /* ---------- 复核大图：滚轮缩放 / 拖动平移 / 悬浮对比切换 ---------- */
  // 缩放和位移只作用在 canvas 上；分段切换与缩放控件是覆盖层，不随图片变换。
  const impView = {open:false, x:0, y:0, scale:1, baseW:0, baseH:0, vb:[0, 0, 1, 1], pointers:new Map(), pinch:null};

  function impReviewShown(){
    const fixed = impReviewFixedData();
    const variant = fixed && impState.reviewVariant === 'fixed' ? 'fixed' : 'recognized';
    const baseline = impResultView(impState.reviewBase || impState.result);
    const shown = variant === 'fixed' ? impReviewFixedPreview(fixed, baseline) : baseline;
    const hasCeiling = Boolean(baseline.ceiling || fixed?.ceiling);
    return {
      variant, fixed, shown, hasCeiling,
      showCeiling: hasCeiling && impState.reviewLayer === 'ceiling',
      viewBox: impReviewViewBox(baseline.building?.floors.map(floor => floor.plan) ?? [baseline.plan, fixed?.plan]),
    };
  }

  function impReviewSetLayer(value){
    impState.reviewLayer = value;
    impReviewRender();
    if (impView.open) impViewRender();
  }

  function impReviewSetVariant(value){
    impState.reviewVariant = value === 'fixed' ? 'fixed' : 'recognized';
    impReviewRender();
    if (impView.open) impViewRender();
  }

  function impReviewVariantSegment(container, variant, fixed){
    const {tr} = App.core;
    const recognized = impState.reviewMode === 'project' ? tr('项目底稿', 'Project baseline') : tr('识别结果', 'Recognized');
    impSegment(container, tr('对比视图', 'Comparison view'), [
      ['recognized',recognized], ['fixed',tr('修正后','Corrected'),!fixed],
    ], variant, impReviewSetVariant);
  }

  function impViewEls(){
    return {
      wrap: App.core.$('#impView'), stage: App.core.$('#impViewStage'), canvas: App.core.$('#impViewCanvas'),
      seg: App.core.$('#impViewSeg'), layer: App.core.$('#impViewLayer'),
      title: App.core.$('#impViewTitle'), note: App.core.$('#impViewNote'), pct: App.core.$('#impViewPct'),
      delta: App.core.$('#impViewDelta'), hint: App.core.$('#impViewHint'),
    };
  }

  function impViewApply(){
    const els = impViewEls();
    if (!els.canvas) return;
    els.canvas.style.transform = `translate(${impView.x}px, ${impView.y}px) scale(${impView.scale})`;
    els.pct.textContent = Math.round(impView.scale * 100) + '%';
  }

  function impViewFit(){
    const els = impViewEls();
    if (!impView.open || !els.stage) return;
    const stageW = els.stage.clientWidth, stageH = els.stage.clientHeight;
    const [vx, vy, vw, vh] = impView.vb;
    if (!stageW || !stageH || !(vw > 0) || !(vh > 0)) return;
    const fit = Math.min(stageW / vw, stageH / vh) * .92;
    const w = Math.max(1, vw * fit), h = Math.max(1, vh * fit);
    els.canvas.style.width = w + 'px';
    els.canvas.style.height = h + 'px';
    impView.baseW = w; impView.baseH = h;
    impView.scale = 1;
    impView.x = (stageW - w) / 2;
    impView.y = (stageH - h) / 2;
    impViewApply();
  }

  function impViewZoomAt(cx, cy, factor){
    const next = Math.min(8, Math.max(.2, impView.scale * factor));
    if (next === impView.scale) return;
    const k = next / impView.scale;
    impView.x = cx - (cx - impView.x) * k;
    impView.y = cy - (cy - impView.y) * k;
    impView.scale = next;
    impViewApply();
  }

  function impViewZoomCenter(factor){
    const els = impViewEls();
    if (!els.stage) return;
    impViewZoomAt(els.stage.clientWidth / 2, els.stage.clientHeight / 2, factor);
  }

  function impViewPointers(){
    const [a, b] = [...impView.pointers.values()];
    if (!a || !b) return null;
    return {dist:Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mid:{x:(a.x + b.x) / 2, y:(a.y + b.y) / 2}};
  }

  function impViewPinchStart(){
    const span = impViewPointers();
    impView.pinch = span ? {...span, scale:impView.scale, x:impView.x, y:impView.y} : null;
  }

  function impViewPinchMove(){
    const base = impView.pinch, span = impViewPointers();
    if (!base || !span) return;
    const next = Math.min(8, Math.max(.2, base.scale * span.dist / base.dist));
    const k = next / base.scale;
    impView.x = span.mid.x - (base.mid.x - base.x) * k;
    impView.y = span.mid.y - (base.mid.y - base.y) * k;
    impView.scale = next;
    impViewApply();
  }

  function impViewRender(){
    const els = impViewEls();
    if (!impView.open || !impState.result) return;
    const {variant, fixed, shown, hasCeiling, showCeiling, viewBox} = impReviewShown();
    const data = impState.review;
    impView.vb = viewBox.split(/\s+/).map(Number);
    const changed = variant === 'fixed' ? data?.delta?.changedRooms : [];
    els.canvas.innerHTML = impReviewMap(shown.plan, impFloorFurniture(shown), changed, viewBox,
      showCeiling ? shown.ceiling ?? null : undefined, shown);
    els.seg.hidden = Boolean(shown.floor);
    if (!shown.floor) impReviewVariantSegment(els.seg, variant, fixed);
    els.layer.hidden = !hasCeiling;
    els.wrap.classList.toggle('has-ceiling', hasCeiling);
    if (hasCeiling) impLayerSegment(els.layer, impState.reviewLayer, impReviewSetLayer);
    els.title.textContent = shown.floor?.name || (showCeiling ? App.core.tr('天花对比', 'Ceiling comparison') : App.core.tr('户型对比', 'Plan comparison'));
    els.note.textContent = data?.issues?.length ? App.core.tr(`${data.issues.length} 项需要核对`, `${data.issues.length} items to verify`) : '';
    const deltaText = impReviewDelta(data?.delta);
    els.delta.textContent = deltaText;
    els.delta.hidden = !deltaText;
    els.hint.textContent = App.core.tr('滚轮缩放 · 拖动平移 · 双击适应', 'Scroll to zoom · Drag to pan · Double-click to fit');
  }

  function impViewOpen(){
    if (!impState.result) return;
    const els = impViewEls();
    if (!els.wrap || impView.open) return;
    imageOpener = document.activeElement;
    impEls.wrap.inert = true;
    impView.open = true;
    els.wrap.classList.add('on');
    els.wrap.setAttribute('aria-hidden', 'false');
    impViewRender();
    impViewFit();
    App.core.$('#impViewClose')?.focus?.({preventScroll:true});
  }

  function impViewClose(returnFocus = true){
    if (!impView.open) return;
    const els = impViewEls();
    impView.open = false;
    impView.pointers.clear();
    impView.pinch = null;
    if (!els.wrap) return;
    els.wrap.classList.remove('on');
    els.wrap.setAttribute('aria-hidden', 'true');
    els.wrap.querySelector('#impViewStage')?.classList.remove('grabbing');
    impEls.wrap.inert = false;
    if (returnFocus !== false) restoreFocus(imageOpener, impEls.close);
    imageOpener = null;
  }

  function impRenderWindowChecks(){
    const box = impEls.windowChecks;
    const result = impResultView(impState.result);
    if (!box || !result) return;
    const {tr} = App.core;
    const checks = App.windowFurnitureReview?.inspect(result.plan, result.furniture) ?? [];
    const advisories = impState.review?.advisories ?? [];
    const rows = new Set([...checks, ...advisories].map(({where, detail, whereEn, detailEn}) => {
      const location = tr(where || '', whereEn || where || '');
      const text = tr(detail || '', detailEn || detail || '');
      return [location, text].filter(Boolean).join(' · ');
    }).filter(Boolean));
    box.replaceChildren();
    box.hidden = rows.size === 0;
    if (box.hidden) return;
    const label = document.createElement('b');
    label.textContent = tr('窗边待核', 'Window clearances to verify');
    const list = document.createElement('ul');
    for (const row of rows){
      const li = document.createElement('li');
      li.textContent = row;
      list.append(li);
    }
    box.append(label, list);
  }

  function renderMepSource(container, mep, meta, editor = false, showCounts = true){
    const {tr} = App.core;
    const expanded = new Set([...container.querySelectorAll('details[open]')].map(details => details.dataset.details));
    container.replaceChildren();
    container.hidden = editor ? !meta : !mep && !meta;
    if (container.hidden) return;
    const append = (parent, tag, value) => {
      if (typeof value !== 'string' || !value.trim()) return;
      const node = document.createElement(tag);
      node.textContent = value;
      parent.append(node);
    };
    const addDetails = (kind, label, values) => {
      const list = document.createElement('ul');
      for (const value of values) append(list, 'li', value);
      if (!list.childElementCount) return;
      const details = document.createElement('details');
      details.dataset.details = kind;
      details.open = expanded.has(kind);
      append(details, 'summary', label(list.childElementCount));
      details.append(list);
      container.append(details);
    };
    const generated = meta?.source === 'generated';
    append(container, 'b', generated ? tr('水电估算草案', 'Estimated MEP draft')
      : editor ? tr('水电图纸来源', 'MEP source drawings') : tr('水电识别', 'MEP recognition'));
    if (generated) append(container, 'p', tr('点位与回路按户型估算，可编辑，需对照水电专图或现场确认。',
      'Device and circuit estimates are editable. Verify them against MEP drawings or on site.'));
    else if (meta?.source === 'absent') append(container, 'p', tr('原图未发现可辨认的水电设计。', 'No identifiable MEP design was found in the source.'));
    else if (meta?.source === 'unavailable') append(container, 'p', tr('水电图面依据或位置仍待确认。', 'MEP evidence or placement still needs confirmation.'));
    if (mep && !editor && (showCounts || generated)){
      const count = key => Array.isArray(mep[key]) ? mep[key].length : 0;
      const devices = count('devices'), runs = count('runs'), circuits = count('circuits');
      const linked = devices ? mep.devices.filter(device => device?.furnitureId).length : 0;
      const stats = generated ? [tr(`${devices - linked} 个新增点位`, `${devices - linked} new devices`),
        linked ? tr(`${linked} 个关联灯位`, `${linked} linked ceiling lights`) : '',
        tr(`${circuits} 个建议回路`, `${circuits} suggested circuits`)] : [tr(`${devices} 个点位`, `${devices} devices`)];
      if (showCounts) stats.push(tr(`${runs} 段管线`, `${runs} runs`));
      append(container, 'p', stats.filter(Boolean).join(' · '));
    }
    append(container, 'p', meta?.alignment);
    addDetails('warnings', () => generated ? tr('估算依据与待核项', 'Draft assumptions and pending checks')
      : tr('查看待核项', 'See pending checks'), Array.isArray(meta?.warnings) ? meta.warnings : []);
    const evidence = Array.isArray(meta?.evidence) ? meta.evidence.map(item => [item?.file, item?.location, item?.description]
      .filter(value => typeof value === 'string' && value.trim()).join(' · ')) : [];
    addDetails('evidence', count => tr(`原图水电线索 · ${count} 处`, `Source drawing evidence · ${count} items`), evidence);
    if (!showCounts && container.childElementCount === 1) container.hidden = true;
  }

  const impReviewList = value => Array.isArray(value) ? value : [];
  const impReviewValue = value => typeof value === 'string' || Number.isFinite(value) ? String(value) : '';
  function impReviewText(tag, value, className){
    const element = document.createElement(tag);
    element.textContent = value;
    if (className) element.className = className;
    return element;
  }

  function impReviewFindings(report){
    return {
      checks:impReviewList(report?.checks).filter(check => ['mismatch','uncertain'].includes(check?.status)),
      pending:impReviewList(report?.sources).filter(source => source?.checked === false),
    };
  }

  function impReviewMetrics(view){
    const {tr} = App.core, box = impEls.reviewMetrics;
    box.replaceChildren();
    box.hidden = !view || !impProjectReview();
    if (box.hidden) return;
    const {mep, mepMeta, sourceValidation} = view.shown;
    const devices = impReviewList(mep?.devices).length, runs = impReviewList(mep?.runs).length;
    const hasMep = devices || runs || impReviewList(mep?.circuits).length ||
      (mep && ['drawing','generated'].includes(mepMeta?.source));
    if (hasMep){
      box.append(impReviewText('h3', tr('水电识图结果', 'MEP drawing results')));
      const measures = document.createElement('div');
      measures.className = 'imp-review-metric-values';
      for (const [count, unit] of [[devices,tr('个点位','points')],[runs,tr('段管线','runs')]]){
        const cell = document.createElement('span');
        cell.append(impReviewText('b', count), ' ' + unit);
        measures.append(cell);
      }
      box.append(measures);
      const guidance = mepMeta?.source === 'generated'
        ? tr('当前为估算草案，需核对。设计走线可在水电中生成预览。',
          'Verify this estimated draft. Use MEP design to preview proposed routes.')
        : tr('这里显示识别出的点位和管线。设计走线可在水电中生成预览。',
          'These are the points and runs recognized from the drawing. Use MEP design to preview proposed routes.');
      box.append(impReviewText('p', guidance));
    }
    if (sourceValidation){
      const {checks, pending} = impReviewFindings(sourceValidation);
      const differences = checks.filter(check => check.status === 'mismatch').length;
      const toVerify = checks.length - differences + pending.length;
      if (differences || toVerify || sourceValidation.status === 'pass'){
        box.append(impReviewText('p', tr(`原图校验 · ${differences} 项差异 · ${toVerify} 项待核`,
          `Source validation · ${differences} differences · ${toVerify} to verify`), 'imp-review-counts'));
      }
    }
    if (!box.childElementCount) box.hidden = true;
  }

  function impWorkbenchFindings(box, report, findings, openKeys){
    const {tr} = App.core;
    const {checks, pending} = findings;
    if (!checks.length && !pending.length) return;
    const sources = new Map(impReviewList(report.sources).filter(Boolean).map(source => [source.name, source.evidence]));
    const key = (type, index) => `${report.candidateVersion}:${type}:${index}`;
    const evidenceOf = (id, file, evidence) => {
      if (!file && !evidence) return null;
      const details = document.createElement('details'), body = document.createElement('div');
      details.dataset.reviewDetail = id;
      details.open = openKeys.has(id);
      if (file) body.append(impReviewText('p', file));
      if (evidence) body.append(impReviewText('p', evidence));
      details.append(impReviewText('summary', tr('查看原图依据', 'See source evidence')), body);
      return details;
    };
    const item = (title, status) => {
      const li = document.createElement('li'), head = document.createElement('div');
      li.className = 'imp-check-item';
      li.dataset.status = status;
      head.className = 'imp-check-heading';
      head.append(impReviewText('b', title), impReviewText('span', status === 'mismatch' ? tr('有差异','Difference') : tr('待核','To verify')));
      li.append(head);
      return li;
    };
    const ordered = [...checks.filter(check => check.status === 'mismatch'), ...checks.filter(check => check.status === 'uncertain')];
    const entries = ordered.map((check, index) => {
      const li = item(impReviewValue(check.field), check.status);
      const values = document.createElement('dl');
      values.className = 'imp-check-values';
      for (const [label, value] of [[tr('原图','Source'),check.expected],[tr('模型','Model'),check.actual]]){
        const cell = document.createElement('div');
        const text = impReviewValue(value);
        const unit = Number.isFinite(value) && check.dimension ? ' mm' : '';
        cell.append(impReviewText('dt', label), impReviewText('dd', text ? text + unit : '—'));
        values.append(cell);
      }
      li.append(values);
      const location = impReviewValue(check.source?.location);
      if (location){
        const row = document.createElement('p');
        row.className = 'imp-check-location';
        row.append(impReviewText('span', tr('位置','Location')), location);
        li.append(row);
      }
      const file = impReviewValue(check.source?.file);
      const evidence = evidenceOf(key('check', index), file, impReviewValue(sources.get(file)));
      if (evidence) li.append(evidence);
      return li;
    });
    pending.forEach((source, index) => {
      const li = item(impReviewValue(source.name) || tr('待核原图','Source pending'), 'uncertain');
      const evidence = evidenceOf(key('pending', index), '', impReviewValue(source.evidence));
      if (evidence) li.append(evidence);
      entries.push(li);
    });
    const list = rows => {
      const ul = document.createElement('ul');
      ul.className = 'imp-check-items';
      ul.append(...rows);
      return ul;
    };
    box.append(list(entries.slice(0, 3)));
    if (entries.length > 3){
      const remaining = entries.slice(3), more = document.createElement('details');
      more.className = 'imp-check-more';
      more.dataset.reviewDetail = key('remaining', 0);
      more.open = openKeys.has(more.dataset.reviewDetail);
      more.append(impReviewText('summary', tr(`其余 ${remaining.length} 项差异与待核`, `${remaining.length} more findings`)), list(remaining));
      box.append(more);
    }
  }

  function impRenderRecognitionDetails(view){
    const {tr} = App.core;
    const box = impEls.sourceValidation, mepBox = impEls.mepDetails;
    if (!box || !mepBox) return;
    const workbench = impProjectReview();
    const open = box.querySelector('details')?.open ?? true;
    const openKeys = new Set([...box.querySelectorAll('details[open]')].map(details => details.dataset.reviewDetail));
    box.replaceChildren();
    box.hidden = mepBox.hidden = !view;
    if (!view){ mepBox.replaceChildren(); return; }

    const {shown, variant} = view;
    const report = shown.sourceValidation;
    const baseline = impState.reviewBase || impState.result;
    const scope = variant === 'fixed' || impState.reviewApplied ? tr('修正版', 'Corrected drawing')
      : workbench ? tr('项目底稿', 'Project baseline') : tr('识别底稿', 'Recognized baseline');
    const heading = document.createElement(workbench ? 'h3' : 'b');
    heading.id = 'impSourceValidationTitle';
    heading.textContent = tr('原图一致性', 'Source consistency') + ' · ' + scope;
    const status = document.createElement('strong');
    const labels = {
      pass:tr('校验通过', 'Validation passed'),
      mismatch:tr('发现与原图不一致的项目', 'Differences from the source drawing'),
      needs_review:tr('原图校验待确认', 'Source validation needs review'),
    };
    box.dataset.status = report?.status || 'missing';
    status.textContent = report ? labels[report.status] : baseline.sourceValidation || baseline.mepMeta || baseline.building
      ? tr('暂无此版本的校验报告', 'No validation report for this version')
      : tr('旧版识别记录，未提供原图校验报告', 'Legacy recognition without a source validation report');
    box.append(heading, status);
    const findings = impReviewFindings(report);
    if (workbench){
      if (!findings.checks.length && !findings.pending.length) {
        if (report?.summary) box.append(impReviewText('p', report.summary));
      } else {
        impWorkbenchFindings(box, report, findings, openKeys);
        if (report.summary){
          const details = document.createElement('details');
          details.dataset.reviewDetail = report.candidateVersion + ':summary';
          details.open = openKeys.has(details.dataset.reviewDetail);
          details.append(impReviewText('summary', tr('校验说明','Validation notes')), impReviewText('p', report.summary));
          box.append(details);
        }
      }
      renderMepSource(mepBox, shown.mep, shown.mepMeta, false, false);
      return;
    }
    const append = (container, tag, value) => {
      if (typeof value !== 'string' || !value.trim()) return;
      const node = document.createElement(tag);
      node.textContent = value;
      container.append(node);
    };
    append(box, 'p', report?.summary);

    const details = document.createElement('details');
    details.open = open;
    const issues = document.createElement('ul');
    const text = value => typeof value === 'string' || Number.isFinite(value) ? String(value) : '';
    for (const check of findings.checks){
      const location = [check.source?.file, check.source?.location].map(text).filter(Boolean).join(' · ');
      const valueLabel = value => text(value) + (Number.isFinite(value) && check.dimension ? ' mm' : '');
      const values = [text(check.expected) && tr(`原图 ${valueLabel(check.expected)}`, `Source ${valueLabel(check.expected)}`),
        text(check.actual) && tr(`模型 ${valueLabel(check.actual)}`, `Model ${valueLabel(check.actual)}`)];
      append(issues, 'li', [text(check.field), location, ...values].filter(Boolean).join(' · '));
    }
    for (const source of findings.pending){
      append(issues, 'li', [tr('待核原图', 'Source pending'), text(source.name), text(source.evidence)].filter(Boolean).join(' · '));
    }
    if (issues.childElementCount){
      append(details, 'summary', tr('查看差异与待核项', 'See differences and pending checks'));
      details.append(issues);
      box.append(details);
    }

    const active = impState.result.sourceValidation;
    const building = impState.result.building;
    const pending = active?.status !== 'pass' && Boolean(active || impState.reviewBase?.sourceValidation);
    impEls.apply.textContent = pending ? tr('打开待核底稿', 'Open draft for review') : tr('打开新项目', 'Open new project');
    impEls.resultHint.textContent = building
      ? tr('各楼层会保存到同一个项目。', 'All levels will be saved in one project.')
      : pending ? tr('可先打开底稿检查和编辑，原图一致性仍待验收。', 'Open the draft to inspect or edit it while source validation is pending.')
        : tr('确认后会保存项目底稿并打开方案一。', 'Confirm the baseline to save the project and open the first design.');

    renderMepSource(mepBox, shown.mep, shown.mepMeta);
  }

  function impReviewRender(){
    const box = impEls.review;
    if (!box) return;
    const {tr} = App.core;
    const data = impState.review;
    const now = data?.state || impState.reviewState;
    const projectMode = impState.reviewMode === 'project';
    const workbench = impProjectReview();
    const building = impState.result?.building;
    const actions = impEls.reviewActions;
    actions.replaceChildren();
    actions.hidden = true;
    const view = impState.result ? impReviewShown() : null;
    impRenderWindowChecks();
    impReviewMetrics(view);
    impRenderRecognitionDetails(view);
    impCeilingDetails(impEls.reviewCeilingMeta, {ceilingMeta:data?.ceilingMeta}, null, true);
    box.replaceChildren();
    const unavailable = !impState.reviewJobId || !now || now === 'unavailable';
    if (!view || (unavailable && !workbench && !building)){
      box.hidden = true;
      impViewClose();
      return;
    }
    box.hidden = false;
    // differ 的任务在首次拉取回来前先按「复核中」显示，避免闪一张 0 处差异的空卡
    const waiting = now === 'pending' || now === 'running' || (now === 'differ' && !data);
    const pendingText = () => impHasCeiling(impState.result) ? tr('正在复核户型与天花…', 'Reviewing the floor plan and ceiling…') :
      tr('正在对照原图复核…', 'Comparing with the source drawing…');
    if (waiting && !workbench && !building){
      const row = document.createElement('div');
      row.className = 'imp-review-pending';
      row.textContent = pendingText();
      box.append(row);
      return;
    }
    if (impState.reviewApplied && !projectMode){
      const row = document.createElement('div');
      row.className = 'imp-review-applied';
      const text = document.createElement('span');
      text.textContent = App.core.tr('已应用自动修正', 'Corrections applied');
      row.append(text, impReviewButton(App.core.tr('撤销', 'Undo'), false, impReviewUndo));
      box.append(row);
      return;
    }
    const {variant, fixed, shown, hasCeiling, showCeiling, viewBox} = view;
    const issues = Array.isArray(data?.issues) ? data.issues : [];
    const differs = now === 'differ' && !waiting && !unavailable;
    const head = document.createElement('div');
    head.className = 'imp-review-head';
    if (waiting){
      head.classList.add('imp-review-pending');
      head.textContent = pendingText();
    } else if (impState.reviewArchive){
      const {state, count} = impState.reviewArchive;
      head.textContent = state === 'differ' && count > 0
        ? tr(`备份保留的原图校验 · 复核留下 ${count} 项待核`, `Archived source validation · ${count} existing review findings`)
        : tr('备份保留的原图校验', 'Archived source validation');
      const archiveNote = document.createElement('p');
      archiveNote.className = 'imp-review-summary';
      archiveNote.textContent = tr('备份包含底稿和原图校验摘要。上传文件和识别任务需在原项目中查看。',
        'This backup includes the baseline and source-validation summary. Open the original project to see uploaded drawings and past tasks.');
      head.append(archiveNote);
    } else if (unavailable){
      head.textContent = building ? tr('复式户型预览', 'Multi-level floor plan preview')
        : tr('复核报告暂不可用，当前显示项目底稿', 'Review unavailable. Showing the project baseline.');
    } else if (now === 'match'){
      head.textContent = impState.result.sourceValidation || impState.result.mepMeta
        ? App.core.tr('自动复核已完成', 'Auto review complete')
        : App.core.tr('户型复核相符', 'Floor plan matches the drawing');
    } else if (issues.length){
      head.textContent = App.core.tr(`自动复核有 ${issues.length} 项需要核对`,
        issues.length === 1 ? 'Review found 1 item to verify' : `Review found ${issues.length} items to verify`);
    } else if (building){
      head.textContent = tr('查看楼层复核摘要', 'See the level review summary');
    } else {
      head.textContent = App.core.tr('查看自动复核提出的修正', 'See proposed corrections');
    }
    const controls = document.createElement('div');
    controls.className = 'imp-review-controls';
    if (!building){
      const seg = document.createElement('div');
      seg.className = 'imp-review-seg';
      seg.setAttribute('role', 'group');
      impReviewVariantSegment(seg, variant, fixed);
      controls.append(seg);
    }
    if (hasCeiling){
      const layer = document.createElement('div');
      layer.className = 'imp-review-seg';
      layer.setAttribute('role', 'group');
      impLayerSegment(layer, impState.reviewLayer, impReviewSetLayer);
      controls.append(layer);
    }
    const map = document.createElement('div');
    map.className = 'imp-review-map';
    const mapLabel = building ? tr(`打开${shown.floor.name}大图`, `Enlarge ${shown.floor.name}`)
      : showCeiling ? tr('打开大图查看天花对比', 'Open the large ceiling comparison')
        : tr('打开大图查看户型对比', 'Open the large plan comparison');
    if (!workbench){
      map.tabIndex = 0;
      map.setAttribute('role', 'button');
      map.setAttribute('aria-label', mapLabel);
      map.onkeydown = e => { if (e.key === 'Enter' || e.key === ' '){ e.preventDefault(); impViewOpen(); } };
    }
    map.innerHTML = impReviewMap(shown.plan, impFloorFurniture(shown), variant === 'fixed' ? data?.delta?.changedRooms : [], viewBox,
      showCeiling ? shown.ceiling ?? null : undefined, shown);
    map.onclick = () => impViewOpen();
    const expand = document.createElement('button');
    expand.type = 'button';
    expand.className = 'imp-review-expand';
    expand.textContent = App.core.tr('看大图', 'Large view');
    if (workbench) expand.setAttribute('aria-label', mapLabel);
    expand.onclick = e => { e.stopPropagation(); impViewOpen(); };
    map.append(expand);
    const deltaText = impReviewDelta(data?.delta);
    const deltaEl = document.createElement('div');
    deltaEl.className = 'imp-review-delta';
    deltaEl.textContent = deltaText;
    deltaEl.hidden = !deltaText;
    const summary = typeof data?.summary === 'string' ? data.summary.trim() : '';
    const summaryEl = document.createElement('p');
    summaryEl.className = 'imp-review-summary';
    summaryEl.textContent = summary;
    summaryEl.hidden = !summary;
    // 服务端已把 where / detail 截断，这里只用 textContent 渲染
    const issueList = document.createElement('ul');
    issueList.className = 'imp-review-issues';
    issueList.hidden = issues.length === 0;
    for (const issue of issues){
      const item = document.createElement('li');
      const where = typeof issue?.where === 'string' ? issue.where.trim() : '';
      const detail = typeof issue?.detail === 'string' ? issue.detail.trim() : '';
      item.textContent = where && detail ? `${where}：${detail}` : (detail || where);
      if (!item.textContent) continue;
      issueList.append(item);
    }
    const foot = document.createElement('div');
    foot.className = 'imp-review-foot';
    const hint = document.createElement('div');
    hint.className = 'imp-review-hint';
    if (differs && !building && projectMode){
      const apply = impReviewButton(App.core.tr('用修正版新建方案', 'Create design from corrections'), true, async () => {
        apply.disabled = true;
        try { await impReviewCreateScheme(); }
        catch(e){ App.core.toast(e?.message || App.core.tr('创建方案失败，请重试。', 'Could not create the design. Try again.')); }
        finally { apply.disabled = false; }
      });
      apply.disabled = !fixed;
      foot.append(apply);
      if (fixed?.ceiling){
        hint.textContent = App.core.tr('新方案使用修正版的户型、家具和天花。', 'The new design uses the corrected floor plan, furniture and ceiling.');
      } else if (hasCeiling){
        hint.textContent = App.core.tr('新方案使用修正后的户型与家具，并保留当前方案中与新户型相容的天花。',
          'The new design uses the corrected floor plan and furniture and carries over compatible ceiling elements from the current design.');
      } else {
        hint.textContent = App.core.tr('从修正后的户型与家具开始设计。', 'Start designing from the corrected floor plan and furniture.');
      }
      if (fixed?.mep) hint.textContent += ' ' + App.core.tr('当前方案已有的水电布置和参数会保留。',
        'Existing MEP layouts and settings are carried forward.');
    } else if (differs && !building){
      const keep = impReviewButton(App.core.tr('保留原识别', 'Keep recognized'), false, () => {
        impReviewStop();
        impState.review = null;
        impState.reviewState = 'unavailable';
        impReviewRender();
      });
      const apply = impReviewButton(App.core.tr('应用修正', 'Apply corrections'), true, () => {
        apply.disabled = true;
        impReviewApply();
      });
      apply.disabled = !fixed;
      foot.append(keep, apply);
    }
    const stage = workbench ? document.createElement('div') : box;
    const notes = workbench ? document.createElement('div') : box;
    stage.append(head);
    if (controls.childElementCount) stage.append(controls);
    stage.append(map);
    if (showCeiling){
      const details = document.createElement('div');
      details.className = 'imp-ceiling-details';
      impCeilingDetails(details, shown);
      if (workbench){
        const disclosure = document.createElement('details');
        disclosure.append(impReviewText('summary', tr('当前天花图信息','Current ceiling details')), details);
        notes.append(disclosure);
      } else notes.append(details);
    }
    if (deltaText) notes.append(deltaEl);
    if (summary) notes.append(summaryEl);
    if (issueList.childElementCount){
      if (workbench){
        const disclosure = document.createElement('details');
        disclosure.append(impReviewText('summary', tr(`自动复核提出 ${issueList.childElementCount} 项待核`,
          `Automatic review · ${issueList.childElementCount} findings`)), issueList);
        notes.append(disclosure);
      } else notes.append(issueList);
    }
    if (differs && !building){
      if (workbench) actions.append(...foot.children);
      else box.append(foot);
      if (projectMode) notes.append(hint);
    }
    // 工作目录已清理（公网任务或服务重启）时服务端无法重跑，隐藏按钮而不是留一个死按钮。
    if (data && !waiting && !unavailable && impState.reviewRerun !== false){
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'imp-review-retry';
      retry.textContent = App.core.tr('重新复核', 'Re-run review');
      retry.onclick = () => void impReviewRetry();
      if (workbench) actions.prepend(retry);
      else box.append(retry);
    }
    if (workbench){
      stage.className = 'imp-review-stage';
      notes.className = 'imp-review-activity';
      box.append(stage);
      if (notes.childElementCount) box.append(notes);
      actions.hidden = !actions.childElementCount;
    }
  }

  function impRenderRoomReview(data){
    const {plan, ceiling} = data, furniture = impFloorFurniture(data);
    const {tr, esc, roomName, furnitureName} = App.core;
    const select = App.core.$('#impRoomReview'), drawing = App.core.$('#impRoomDrawing');
    const controls = App.core.$('#impRoomLayer'), details = App.core.$('#impRoomCeiling');
    const previous = select.value;
    select.replaceChildren(...plan.rooms.map(room => new Option(roomName(room), room.id)));
    if (plan.rooms.some(room => room.id === previous)) select.value = previous;
    App.core.$('#impRoomReviewLabel').textContent = tr('查看房间布置', 'Inspect the room layout');
    controls.hidden = !ceiling;
    const render = () => {
      const room = plan.rooms.find(r => r.id === select.value);
      const outline = App.geom.roomOutline(room), [x0,y0,x1,y1] = App.geom.bbox(outline);
      const margin = Math.max(120, Math.max(x1-x0, y1-y0)*.06);
      const viewBox = `${x0-margin} ${y0-margin} ${x1-x0+2*margin} ${y1-y0+2*margin}`;
      drawing.setAttribute('viewBox', viewBox);
      const floor = App.draw2d.roomShape(room, 'fill="#fffdf9" stroke="#b5a491" stroke-width="1" vector-effect="non-scaling-stroke"');
      const showCeiling = ceiling && impState.roomLayer === 'ceiling';
      drawing.setAttribute('aria-label', showCeiling ? tr('房间天花图', 'Room ceiling plan') : tr('房间平面图', 'Room floor plan'));
      impCeilingDetails(details, data, showCeiling ? room : null);
      if (showCeiling){
        drawing.innerHTML = floor + impCeilingShape([room], ceiling, viewBox);
        return;
      }
      const layout = furniture.filter(f => App.assistant.pointInPoly(f.cx, f.cy, outline)).map(App.geom.normalizeFurn).filter(Boolean);
      const paint = f => `<g transform="translate(${f.cx} ${f.cy}) rotate(${f.rot})"><title>${esc(furnitureName(f))}</title>${App.draw2d.furnitureShape(f)}</g>`;
      drawing.innerHTML = floor + layout.filter(f => f.type === 'rug').map(paint).join('') +
        layout.filter(f => f.type !== 'rug').map(paint).join('');
    };
    const renderControls = () => impLayerSegment(controls, impState.roomLayer, value => {
      impState.roomLayer = value;
      renderControls();
      render();
    });
    if (ceiling) renderControls();
    select.onchange = render;
    render();
  }

  function impRenderPreview(){
    const {tr} = App.core;
    const shown = impResultView(impState.result);
    const {plan:p, explanation, building, floor} = shown;
    impEls.planName.textContent = impState.result.plan.name;
    impEls.planSrc.textContent = building ? tr(`复式 · ${building.floors.length} 层`, `${building.floors.length} levels`)
      : tr('来自图纸', 'From drawing');
    impEls.floorSelect.hidden = !building;
    if (building){
      impEls.floorSelect.setAttribute('aria-label', tr('预览楼层', 'Preview level'));
      impEls.floorSelect.replaceChildren(...building.floors.map(item => new Option(item.name, item.id)));
      impEls.floorSelect.value = floor.id;
    }
    const total = p.rooms.filter(r => r.counted !== false).reduce((a, r) => a + App.geom.roomArea(r), 0);
    const floorFurniture = impFloorFurniture(shown);
    const components = App.geom.componentCount(floorFurniture);
    impEls.stats.innerHTML = '';
    const cell = (label, value) => {
      const d = document.createElement('div');
      const s = document.createElement('small'); s.textContent = label;
      const b = document.createElement('b'); b.textContent = value;
      d.append(s, b); return d;
    };
    const openings = cell(App.core.tr('墙 / 窗 / 门', 'Walls / Windows / Doors'), `${p.walls.length} / ${p.wins.length} / ${p.doors.length}`);
    openings.classList.toggle('wide', components > 0);
    impEls.stats.append(
      cell(App.core.tr('房间', 'Rooms'), String(p.rooms.length)),
      cell(floor ? tr('本层面积', 'Level area') : tr('总面积', 'Total area'), App.geom.fmt(total) + ' m²'),
      openings,
      cell(App.core.tr('识别到的家具', 'Recognized furniture'), String(floorFurniture.length - components)),
    );
    if (components) impEls.stats.append(cell(App.core.tr('识别到的构件', 'Recognized components'), String(components)));
    if (floor){
      const elevationLabel = floor.elevationSource === 'estimated' ? tr('标高（估算）', 'Elevation (estimated)') : tr('标高', 'Elevation');
      impEls.stats.append(cell(elevationLabel, `${floor.elevation > 0 ? '+' : ''}${floor.elevation} mm`));
      if (floor.voids.length) impEls.stats.append(cell(tr('挑空和楼板开口', 'Floor openings'), String(floor.voids.length)));
    }
    impRenderRoomReview(shown);
    impEls.rooms.innerHTML = '';
    p.rooms.forEach(r => {
      const li = document.createElement('li');
      const nmEl = document.createElement('span'); nmEl.textContent = App.core.roomName(r);
      const ar = document.createElement('small'); ar.textContent = App.geom.fmt(App.geom.roomArea(r)) + ' m²';
      li.append(nmEl, ar);
      impEls.rooms.appendChild(li);
    });
    impEls.exp.textContent = explanation;
    impEls.exp.hidden = !explanation;
    impReviewRender();
  }

  async function impApplyPlan(){
    if (!impState.result || impState.applying || typeof impState.onApply !== 'function') return;
    const {plan, furniture, ceiling, ceilingMeta, mep, mepMeta, sourceValidation, building} = impState.result;
    impState.applying = true;
    impEls.apply.disabled = impEls.cancelApply.disabled = impEls.close.disabled = true;
    impErrShow('');
    let result;
    try {
      result = await impState.onApply({plan, furniture, ceiling, ceilingMeta, mep, mepMeta, sourceValidation,
        ...(building ? {building} : {}), keep:false});
    } catch(e) {
      result = {ok:false};
    } finally {
      impState.applying = false;
      impEls.apply.disabled = impEls.cancelApply.disabled = impEls.close.disabled = false;
    }
    if (!result?.ok){
      return impErrShow(App.core.tr('无法打开新项目。', 'Could not open the new project.') + (result?.errors?.[0] ? ' ' + result.errors[0] : ''));
    }
    const name = result.plan?.name || plan.name;
    impClose();
    App.core.toast(App.core.tr(`已打开项目「${name}」`, `Opened project “${name}”`));
  }

  function impRelang(){
    if (!impEls.wrap) return;
    const compareMode = impProjectReview();
    if (compareMode !== impEls.wrap.classList.contains('review-workbench')){
      impEls.wrap.classList.toggle('review-workbench', compareMode);
      impEls.resultScroll.insertBefore(impEls.review, compareMode ? impEls.sourceValidation : impEls.reviewReference);
      impEls.reviewReference.open = !compareMode;
      impEls.resultScroll.scrollTop = 0;
    }
    impEls.title.textContent = compareMode ? App.core.tr('图纸复核', 'Drawing review') : impState.result
      ? App.core.tr('识别结果', 'Recognition result') : App.core.tr('导入图纸', 'Import drawing');
    impEls.close.title = App.core.tr('关闭', 'Close');
    impEls.dropTitle.textContent = App.core.tr('选择户型图（必选）', 'Choose floor plans (required)');
    impEls.dropHint.textContent = App.core.tr('图片、PDF、CAD 导出或 JSON', 'Images, PDF, CAD exports or JSON');
    impEls.ceilingDropTitle.textContent = App.core.tr('添加天花图（可选）', 'Add ceiling drawings (optional)');
    impEls.ceilingDropHint.textContent = App.core.tr('同一户型的吊顶、灯位或顶装设备图', 'Ceiling, lighting or fixture drawings for the same floor plan');
    impEls.mepDropTitle.textContent = App.core.tr('添加水电图（可选）', 'Add MEP drawings (optional)');
    impEls.mepDropHint.textContent = App.core.tr('同一户型的电气、给排水点位或管线图', 'Electrical, plumbing or pipe drawings for the same floor plan');
    impEls.note.placeholder = App.core.tr('备注（可选，如：只识别一层）', 'Note (optional, e.g. "ground floor only")');
    impEls.pickHint.textContent = impState.retryId
      ? App.core.tr('请重新选择图纸文件以重试识别。', 'Choose the drawing files again to retry recognition.')
      : App.core.tr('上传后会在后台识别，完成后可从「项目」确认底稿并打开方案一。',
        'Recognition runs in the background. Confirm the baseline in Projects to open the first design.');
    impEls.pickCancel.textContent = App.core.tr('取消', 'Cancel');
    impEls.cancel.textContent = App.core.tr('取消上传', 'Cancel upload');
    impEls.cancelApply.textContent = App.core.tr('关闭', 'Close');
    impEls.apply.textContent = App.core.tr('打开新项目', 'Open new project');
    impEls.resultHint.textContent = App.core.tr('确认后会保存项目底稿并打开方案一。', 'Confirm the baseline to save the project and open the first design.');
    impEls.apply.hidden = Boolean(compareMode);
    impEls.resultHint.hidden = Boolean(compareMode);
    impUpdateStart();
    if (impState.result) impRenderPreview();
  }

  function impInit(){
    Object.assign(impEls, {
      wrap: App.core.$('#impWrap'), title: App.core.$('#impTitle'), close: App.core.$('#impClose'),
      pick: App.core.$('#impPick'), drop: App.core.$('#impDrop'), dropTitle: App.core.$('#impDropTitle'), dropHint: App.core.$('#impDropHint'),
      files: App.core.$('#impFiles'), file: App.core.$('#impFile'), note: App.core.$('#impNote'),
      ceilingDrop: App.core.$('#impCeilingDrop'), ceilingDropTitle: App.core.$('#impCeilingDropTitle'), ceilingDropHint: App.core.$('#impCeilingDropHint'),
      ceilingFiles: App.core.$('#impCeilingFiles'), ceilingFile: App.core.$('#impCeilingFile'),
      mepDrop: App.core.$('#impMepDrop'), mepDropTitle: App.core.$('#impMepDropTitle'), mepDropHint: App.core.$('#impMepDropHint'),
      mepFiles: App.core.$('#impMepFiles'), mepFile: App.core.$('#impMepFile'),
      pickCancel: App.core.$('#impPickCancel'), start: App.core.$('#impStart'), pickHint: App.core.$('#impPickHint'),
      prog: App.core.$('#impProg'), bar: App.core.$('#impBar'), st: App.core.$('#impSt'), cancel: App.core.$('#impCancel'),
      body: App.core.$('#impBody'), planName: App.core.$('#impPlanName'), planSrc: App.core.$('#impPlanSrc'), stats: App.core.$('#impStats'),
      review: App.core.$('#impReview'), reviewCeilingMeta: App.core.$('#impReviewCeilingMeta'),
      resultScroll: App.core.$('.imp-result-scroll'), reviewMetrics: App.core.$('#impReviewMetrics'),
      reviewReference: App.core.$('#impReviewReference'), reviewActions: App.core.$('#impReviewActions'),
      sourceValidation: App.core.$('#impSourceValidation'), mepDetails: App.core.$('#impMepDetails'),
      windowChecks: App.core.$('#impWindowChecks'),
      rooms: App.core.$('#impRooms'), exp: App.core.$('#impExp'), resultHint: App.core.$('#impResultHint'),
      cancelApply: App.core.$('#impCancelApply'), apply: App.core.$('#impApply'), err: App.core.$('#impErr'),
    });
    const floorSelect = document.createElement('select');
    floorSelect.id = 'impFloorSelect';
    floorSelect.className = 'scheme-select';
    floorSelect.style.width = 'auto';
    floorSelect.hidden = true;
    floorSelect.onchange = () => {
      impState.floorId = floorSelect.value;
      impState.roomLayer = impState.reviewLayer = 'floor';
      impRenderPreview();
    };
    impEls.planSrc.after(floorSelect);
    impEls.floorSelect = floorSelect;
    const bindPicker = (drop, input, kind) => {
      drop.onclick = () => input.click();
      drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' '){ e.preventDefault(); input.click(); } };
      drop.ondragover = e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); };
      drop.ondrop = e => { e.preventDefault(); impAddFiles(e.dataTransfer.files, kind); };
      input.onchange = e => { impAddFiles(e.target.files, kind); e.target.value = ''; };
    };
    bindPicker(impEls.drop, impEls.file, 'floor');
    bindPicker(impEls.ceilingDrop, impEls.ceilingFile, 'ceiling');
    bindPicker(impEls.mepDrop, impEls.mepFile, 'mep');
    impEls.start.onclick = impStart;
    impEls.pickCancel.onclick = impClose;
    impEls.cancel.onclick = impAbort;
    impEls.cancelApply.onclick = impClose;
    impEls.close.onclick = impClose;
    impEls.apply.onclick = impApplyPlan;
    // 复核大图：关闭 / 缩放控件 / 滚轮 / 拖动 / 双指 / 双击适应
    const viewStage = App.core.$('#impViewStage');
    App.core.$('#impViewClose').onclick = impViewClose;
    App.core.$('#impViewIn').onclick = () => impViewZoomCenter(1.25);
    App.core.$('#impViewOut').onclick = () => impViewZoomCenter(1 / 1.25);
    App.core.$('#impViewFit').onclick = () => impViewFit();
    App.core.$('#impViewPct').onclick = () => impViewFit();
    App.core.$('#impView').onclick = e => { if (e.target === App.core.$('#impView')) impViewClose(); };
    viewStage.addEventListener('wheel', e => {
      if (!impView.open) return;
      e.preventDefault();
      const rect = viewStage.getBoundingClientRect();
      impViewZoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * .0015));
    }, {passive:false});
    const stagePoint = e => {
      const rect = viewStage.getBoundingClientRect();
      return {x:e.clientX - rect.left, y:e.clientY - rect.top};
    };
    viewStage.addEventListener('pointerdown', e => {
      if (!impView.open || (e.pointerType === 'mouse' && e.button !== 0)) return;
      viewStage.setPointerCapture?.(e.pointerId);
      impView.pointers.set(e.pointerId, stagePoint(e));
      if (impView.pointers.size >= 2) impViewPinchStart();
      else viewStage.classList.add('grabbing');
    });
    viewStage.addEventListener('pointermove', e => {
      if (!impView.open || !impView.pointers.has(e.pointerId)) return;
      const last = impView.pointers.get(e.pointerId), point = stagePoint(e);
      impView.pointers.set(e.pointerId, point);
      if (impView.pointers.size >= 2){ impViewPinchMove(); return; }
      impView.x += point.x - last.x;
      impView.y += point.y - last.y;
      impViewApply();
    });
    const endPointer = e => {
      impView.pointers.delete(e.pointerId);
      if (impView.pointers.size < 2) impView.pinch = null;
      if (!impView.pointers.size) viewStage.classList.remove('grabbing');
    };
    viewStage.addEventListener('pointerup', endPointer);
    viewStage.addEventListener('pointercancel', endPointer);
    viewStage.addEventListener('dblclick', () => impViewFit());
    addEventListener('resize', () => { if (impView.open) impViewFit(); });
    document.addEventListener('keydown', e => {
      if (!impEls.wrap.classList.contains('on')) return;
      if (e.key === 'Tab'){
        limitTab(e, App.core.$(impView.open ? '#impView' : '#impDlg'));
        return;
      }
      if (e.key === 'Escape'){
        e.preventDefault();
        e.stopImmediatePropagation();
        if (impView.open) impViewClose();
        else impClose();
        return;
      }
      if (!impView.open) return;
      if (e.key === '+' || e.key === '='){ e.preventDefault(); impViewZoomCenter(1.2); }
      else if (e.key === '-' || e.key === '_'){ e.preventDefault(); impViewZoomCenter(1 / 1.2); }
      else if (e.key === '0'){ e.preventDefault(); impViewFit(); }
    }, true);
    App.core.$('#importPlanFile').onclick = () => impOpen();
    impRelang();
  }

  Object.assign(App.importer, {
    impState, impOpen, impClose, impOpenResult, impRelang, impInit, impReviewMap, impFileB64, renderMepSource,
  });
})();
