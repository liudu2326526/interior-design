/* 水电图层的编辑器、校核清单及出图入口。 */
(() => {
  'use strict';

  const App = globalThis.App;
  const { $, esc, tr, toast } = App.core;
  const catalog = App.mepCatalog;
  const model = App.mepModel;
  const placement = App.mepPlacement;
  const filters = {
    power:true, lighting:true, weak:true, water:true, drain:true, gas:true, runs:true, findings:true,
  };
  const sheetTitles = {
    points:['点位草图', 'Device sketch'],
    E01:['电施-01 图例与设计说明', 'E01 Legend and notes'],
    E02:['电施-02 配电系统图', 'E02 Distribution diagram'],
    E03:['电施-03 照明平面', 'E03 Lighting plan'],
    E04:['电施-04 插座平面', 'E04 Power plan'],
    E05:['电施-05 弱电平面', 'E05 Low-voltage plan'],
    P01:['水施-01 给排水平面', 'P01 Plumbing plan'],
    P02:['水施-02 给排水轴测', 'P02 Plumbing isometric'],
    P03:['水施-03 设备与材料表', 'P03 Devices and materials'],
  };
  const typeLabels = {
    living:['客厅','Living room'], dining:['餐厅','Dining room'], bedroom:['卧室','Bedroom'],
    kitchen:['厨房','Kitchen'], bathroom:['卫生间','Bathroom'], balcony:['阳台','Balcony'],
    hallway:['过道','Hallway'], storage:['储物间','Storage'], study:['书房','Study'],
    terrace:['露台','Terrace'], other:['其他','Other'],
  };
  const mounts = {
    wall:['墙面','Wall'], ceiling:['顶面','Ceiling'], floor:['地面','Floor'], surface:['设备表面','Equipment surface'],
  };
  const routeModes = {wall:['沿墙','Wall'], ceiling:['走顶','Ceiling'], floor:['走地','Floor']};
  const runKinds = {power:'conduit', lighting:'conduit', weak:'conduit', supplyCold:'pipeCold', supplyHot:'pipeHot', drain:'pipeDrain'};
  const runSystems = Object.keys(runKinds);
  const manualLabel = ['手绘管线', 'Draw a run'];
  const connectionKinds = new Set(['panel','weakPanel','waterMeter','mainValve','heaterGas','heaterElec','stack']);
  const siteCheckKinds = new Set(['panel','waterMeter','mainValve','stack']);
  let pane = 'props', sceneKey = null, tool = null, dragPreview = null;
  let proposal = null, points = [], selectedVertex = null, manualSystem = 'power', manualStart = null;
  let autoPreviewRevision = null;
  let previewInspection = null, proposalReturnPage = null;
  let connectionDrag = null, suppressConnectionClick = null;

  const state = () => App.store.state;
  const plan = () => App.store.PLAN;
  const mep = () => state().mep;
  const active = () => App.store.ui.mode === 'mep';
  const selection = () => App.store.ui.sel;
  const in2d = () => !App.io.is3D();
  const allDevices = () => model.projectedDevices(mep(), plan(), state());
  const deviceById = id => mep().devices.find(device => device.id === id);
  const runById = id => mep().runs.find(run => run.id === id);
  const circuitById = id => mep().circuits.find(circuit => circuit.id === id);
  const id = type => type + App.geom.uid();
  const rounded = number => Math.round(number * 10) / 10;
  const mm = number => String(rounded(number));
  const displayHeight = z => 'H=' + (z >= 0 ? '+' : '') + mm(z);
  const world = point => ({x:Math.round(point.x / 10) * 10, y:Math.round(point.y / 10) * 10});
  const isDraft = () => Boolean(App.store.ui.mepPreview);
  const runSystem = s => s === 'supplyCold' || s === 'supplyHot' ? 'water' : s;
  const color = s => catalog.systems[s]?.color ?? '#82766a';
  const systemLabel = s => s === 'water' ? tr('给水', 'Water supply') :
    catalog.systems[s] ? tr(catalog.systems[s].name, catalog.systems[s].en) : s;
  const deviceLabel = device => {
    const definition=catalog.devices[device.kind];
    return device.name && device.name!==definition?.name ? device.name :
      tr(definition?.name || device.kind,definition?.en || device.kind);
  };
  const field = (label, input, full = false) => '<label class="mep-field' + (full ? ' full' : '') + '"><span>' + esc(label) + '</span>' + input + '</label>';
  const input = (attrs, value, type = 'text', rest = '') => '<input ' + attrs + ' type="' + type + '" value="' + esc(value ?? '') + '" ' + rest + '>';
  const options = (choices, value) => choices.map(([key, label]) => '<option value="' + esc(key) + '"' +
    (key === value ? ' selected' : '') + '>' + esc(label) + '</option>').join('');
  const selectField = (name, choices, value) => '<select ' + name + '>' + options(choices, value) + '</select>';
  const button = (label, action, attrs = '', classes = '') => '<button type="button" class="btn ' + classes + '" data-mep-action="' +
    action + '" ' + attrs + '>' + esc(label) + '</button>';
  const note = message => '<p class="mep-note">' + esc(message) + '</p>';
  const section = (title, content) => '<section class="mep-section"><h4>' + esc(title) + '</h4>' + content + '</section>';
  const actions = content => '<div class="mep-actions">' + content + '</div>';
  const fields = content => '<div class="mep-fields">' + content + '</div>';
  const swatch = system => '<i class="mep-swatch" aria-hidden="true" style="--system-color:' + color(system) + '"></i>';
  const checked = value => value ? ' checked' : '';
  const hasPowerTerminal = device => model.ports(device).some(port=>port.medium==='wireL');
  const hasPlan = () => plan().rooms.some(room => !room.outdoor);
  const canPlace = () => active() && in2d() && hasPlan() && !isDraft();
  const proposedCircuits = () => proposal?.kind === 'circuits' ? proposal.value : proposal?.circuitDraft;
  const routePreview = () => !active() || isDraft() || proposal?.kind !== 'routes' || !proposal.value.generatedRunIds.length
    ? null : proposal;
  const canExport = () => /^https?:$/.test(location.protocol) &&
    (App.core.PUBLIC_ACCESS === 'owner' || (App.core.PUBLIC_ACCESS !== 'guest' && ['localhost','127.0.0.1','[::1]'].includes(location.hostname)));

  function select(kind, selectedId, vertex = null, openPane = false){
    selectedVertex = vertex;
    App.store.ui.sel = kind ? {kind, id:selectedId} : null;
    App.store.ui.dimensionRoomPoint = null;
    App.view3d?.setMepCircuit(kind === 'mep-circuit' ? selectedId : null);
    App.draw2d.renderSel();
    if (openPane){
      App.assistant.chatPane('props');
      App.panel.drawer('panel', true);
    }
    renderOverlay();
    renderInspector();
    renderCircuitList();
  }

  function clearTool(){
    clearConnectionDrag();
    tool = null;
    points = [];
    manualStart = null;
    dragPreview = null;
  }

  function resetOnSceneChange(){
    const current = App.projects.activeSceneKey || '';
    if (current === sceneKey) return;
    sceneKey = current;
    clearTool();
    proposal = null;
    resetProposalInspection();
    autoPreviewRevision = null;
    panelPage = null;
    selectedVertex = null;
    App.view3d?.setMepCircuit(null);
  }

  function enterWorkspace(){
    if (active()) return true;
    App.ceilingEditor?.close();
    App.io.setWorkspaceMode('mep');
    if (App.store.ui.sel?.kind === 'furn') App.store.ui.sel = null;
    App.interact.setTool('select');
    App.assistant.chatPane('props');
    if (in2d() && App.core.narrow()) App.panel.drawer('lib', true);
    App.draw2d.renderAll();
    return true;
  }

  async function open(){
    if (active()) return true;
    const opened = App.projects.activeSceneKey;
    if (!in2d()){
      await App.io.setView('2d');
      if (!in2d() || opened !== App.projects.activeSceneKey) return false;
    }
    return enterWorkspace();
  }

  function close(){
    if (!active()) return;
    App.io.setWorkspaceMode('plan');
    clearTool();
    resetProposalInspection();
    if (selection()?.kind.startsWith('mep-')) App.store.ui.sel = null;
    App.view3d?.setMepCircuit(null);
    App.assistant.chatPane(pane === 'mep-checks' ? 'props' : pane);
    App.draw2d.renderAll();
  }

  function syncPane(which){
    pane = which;
    const enabled = active();
    $('#mepInspector').hidden = !(enabled && pane === 'props');
    $('#mepChecks').hidden = !(enabled && pane === 'mep-checks');
    if (enabled && pane === 'mep-checks') renderChecks();
  }

  function showChecks(){
    App.assistant.chatPane('mep-checks');
    if (App.core.narrow()) App.panel.drawer('panel', true);
  }

  function render(){
    resetOnSceneChange();
    if (proposal && proposal.revision !== App.store.revision) discardProposal();
    const enabled = active();
    document.body.classList.toggle('mep-edit', enabled);
    $('#mepLibrary').hidden = !enabled;
    $('#mepChecksTab').hidden = !enabled;
    syncPane(pane);
    if (enabled){
      autoPreviewDrawingRoutes();
      $('#tip').textContent = in2d()
        ? tr('选择设备后点击放置 · 拖动点位调整 · 滚轮缩放 · T 查看 3D',
          'Choose a device and place it · drag to reposition · scroll to zoom · T for 3D')
        : routePreview() || mep().runs.length
          ? App.view3d?.walking()
            ? tr('漫游可查看露出的点位和管线 · 切换「鸟瞰」透视地面和墙体',
              'Walkthrough shows exposed devices and runs · Orbit reveals runs behind floors and walls')
            : tr('在「图层」调节透明度查看管线 · T 返回平面编辑',
              'Adjust transparency in Layers to inspect routing · T returns to plan editing')
          : tr('当前方案尚无管线 · 点击「生成管线」预览',
            'No runs in this design yet · Generate runs to preview them');
      $('#mepDeviceSearch').placeholder = tr('搜索普通点位','Search device points');
      $('#mepDeviceSearch').setAttribute('aria-label', $('#mepDeviceSearch').placeholder);
      renderRouteStatus();
      App.importer.renderMepSource($('#mepDraftSource'), mep(), state().mepMeta, true);
      renderFilters();
      renderConnections();
      renderCatalog();
      renderCommands();
      renderCircuitList();
      renderInspector();
    }
    renderOverlay();
    if (!in2d()) App.view3d?.sync();
  }

  function renderFilters(){
    const toggles = [
      ['power', systemLabel('power')], ['lighting', systemLabel('lighting')], ['weak', systemLabel('weak')],
      ['water', systemLabel('water')], ['drain', systemLabel('drain')], ['gas', systemLabel('gas')],
      ['runs', tr('管线', 'Runs')],
    ];
    if (in2d() && !isDraft()) toggles.push(['findings', tr('校核点', 'Findings')]);
    $('#mepFilters').innerHTML = toggles.map(([system, label]) =>
      '<label><input type="checkbox" data-mep-filter="' + system + '"' + checked(filters[system]) + '>' +
      (system === 'runs' || system === 'findings' ? '' : swatch(system === 'water' ? 'supplyCold' : system)) + esc(label) + '</label>').join('') +
      (!in2d() ? note(tr('校核点在 2D 平面显示。', 'Finding markers are shown on the 2D plan.')) : '');
  }

  function catalogItem(kind,item,enabled,isConnection = false){
    return '<button type="button" class="btn' + (tool === kind ? ' on' : '') +
      '" aria-pressed="' + String(tool === kind) + '" data-mep-kind="' + kind + '"' +
      (isConnection ? ' data-mep-connection' : '') + (enabled ? '' : ' disabled') + '>' +
      '<span class="mep-catalog-name">' + swatch(item.system) + esc(tr(item.name,item.en)) + '</span><small>' +
      esc(tr(...mounts[item.mount])) + (item.mount === 'ceiling' ? '' : ' · ' + mm(item.elevation) + ' mm') + '</small></button>';
  }

  function renderConnections(){
    clearConnectionDrag();
    const enabled = canPlace();
    $('#toolbarMepConnections').disabled = !enabled;
    $('#mepConnectionCatalog').innerHTML = [...connectionKinds].map(kind => catalogItem(kind,catalog.devices[kind],enabled,true)).join('');
  }

  function renderCatalog(){
    const q = $('#mepDeviceSearch').value.trim().toLowerCase();
    const enabled = canPlace();
    $('#mepCatalog').innerHTML = Object.keys(catalog.systems).map(system => {
      const items = Object.entries(catalog.devices).filter(([kind, item]) =>
        !item.linkOnly && !connectionKinds.has(kind) && item.system === system &&
        (!q || [kind,item.name,item.en,tr(item.name,item.en)].some(text => text.toLowerCase().includes(q))));
      if (!items.length) return '';
      return '<div class="mep-section"><h4>' + esc(systemLabel(system)) + '</h4><div class="mep-catalog-grid">' +
        items.map(([kind, item]) => catalogItem(kind,item,enabled)).join('') +
        '</div></div>';
    }).join('') || note(tr('没有与搜索匹配的设备。', 'No matching devices.'));
  }

  function openConnections(){
    if (!canPlace()) return;
    App.panel.drawer('lib',true);
    $('#mepConnections').focus();
  }

  function clearConnectionDrag(){
    connectionDrag?.ghost?.remove();
    connectionDrag = null;
  }

  function startConnectionDrag(event){
    const source = event.target.closest('[data-mep-connection]');
    if (!source || source.disabled || event.button !== 0 || connectionDrag || !canPlace()) return;
    suppressConnectionClick = null;
    connectionDrag = {source, pointerId:event.pointerId, x:event.clientX, y:event.clientY, ghost:null};
  }

  function moveConnectionDrag(event){
    const drag = connectionDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.ghost){
      if (Math.hypot(event.clientX-drag.x,event.clientY-drag.y) < App.core.TAP) return;
      suppressConnectionClick = drag.source;
      drag.ghost = document.createElement('div');
      drag.ghost.className = 'mep-connection-ghost';
      drag.ghost.textContent = drag.source.querySelector('.mep-catalog-name').textContent;
      drag.ghost.setAttribute('aria-hidden','true');
      document.body.append(drag.ghost);
      drag.source.setPointerCapture(event.pointerId);
    }
    Object.assign(drag.ghost.style,{left:event.clientX+'px',top:event.clientY+'px'});
    if (App.core.narrow() && event.clientX > $('#libraryPane').getBoundingClientRect().right) App.panel.closeDrawers();
  }

  function finishConnectionDrag(event){
    const drag = connectionDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    clearConnectionDrag();
    if (!drag.ghost || event.type !== 'pointerup' || !canPlace()) return;
    const point = App.interact.planPointAt(event);
    if (point) placeAt(drag.source.dataset.mepKind,point.x,point.y);
  }

  function proposalActions(){
    if (!proposal) return '';
    const p = proposal.value;
    const routes = proposal.kind === 'routes';
    const generatedCount = p.generatedRunIds?.length ?? 0;
    const empty = routes && !generatedCount;
    const reasons = [...new Set((p.findings || []).map(item => item.message || item.title).filter(Boolean))];
    const unassignedLights = (p.findings || []).filter(item=>item.code==='I-LIGHTING-UNASSIGNED').length;
    const circuitCount = routes ? proposal.circuitDraft?.circuits.length ?? 0 : 0;
    const breakdown = new Map();
    if (generatedCount){
      const ids = new Set(p.generatedRunIds);
      for (const run of p.runs){
        if (ids.has(run.id)) breakdown.set(run.system,(breakdown.get(run.system) || 0) + 1);
      }
    }
    const systems = [...breakdown].map(([system,count]) => {
      const legend=catalog.systems[system];
      return swatch(system)+esc((legend ? tr(legend.name,legend.en) : systemLabel(system))+' '+count+tr(' 段',''));
    });
    const circuitNote = circuitCount ? note(empty
      ? tr('已试算 ' + circuitCount + ' 个回路。请按下方提示补齐连接条件，也可以先查看回路建议。',
        circuitCount + ' circuits were tested. Review the connection conditions or inspect the circuit suggestions.')
      : tr('同时预览 ' + circuitCount + ' 个新增回路。应用时与候选管线一并保存。',
        circuitCount + ' new circuits are included and will be saved with the proposed runs.')) : '';
    if (routes && mep().circuits.some(circuit=>circuit.stale))
      reasons.push(tr('部分已保存回路待复核。请从回路列表确认设定后再生成。',
        'Review the saved circuits marked for review, then generate runs again.'));
    if (empty && !reasons.length) reasons.push(tr('请检查已录入的接入点与末端点位，照明需给开关关联灯具。',
      'Check connection and endpoint locations. Lighting requires switches linked to their fixtures.'));
    const text = !routes
      ? tr('建议 ' + p.circuits.length + ' 个回路，当前 ' + mep().circuits.length + ' 个。点选可查看每个回路的成员和依据。',
        p.circuits.length + ' proposed circuits, ' + mep().circuits.length + ' current. Select a circuit to review its devices and rationale.')
      : empty
        ? tr('这次未生成新的管段。', 'No new runs were generated.')
        : tr(generatedCount + ' 段候选管线 · 尚未保存', generatedCount + ' proposed runs · Unsaved');
    let nextAction = empty
      ? (reasons.length || !mep().runs.length ? button(tr('查看现场条件','View site conditions'), 'open-site', '', 'primary') : '')
      : button(tr('应用建议','Apply proposal'), 'apply-proposal', 'id="mepApplyProposal"', 'primary');
    if (empty && circuitCount) nextAction = button(tr('查看回路建议','View circuit suggestions'), 'suggest', '', 'primary');
    const addConnections = empty && reasons.length && canPlace()
      ? button(tr('补录接入点','Add connection points'),'open-connections') : '';
    const estimateNote = proposal.estimatedCount ? note(tr('冷、热水走线使用图上接入点和洁具位置估算，端口需现场核对。',
      'Water routes use drawing connection points and modeled fixtures; verify the outlets on site.')) : '';
    const assignmentNote = unassignedLights ? note(tr(`有 ${unassignedLights} 个灯具尚未分配照明回路。`,
      `${unassignedLights} fixtures are still missing a lighting circuit.`)) : '';
    const reasonList = reasons.length ? '<details class="mep-note"'+(empty?' open':'')+'><summary>' +
      esc(tr('查看待核条件','Review site conditions')) + '</summary><ul>'+
      reasons.map(reason=>'<li>' + esc(reason) + '</li>').join('') + '</ul></details>' : '';
    return '<div class="mep-card"><strong role="status">' + esc(text) + '</strong>' +
      (systems.length ? '<div class="mep-route-legend">' + systems.map(value=>'<span>'+value+'</span>').join('') + '</div>' : '') +
      estimateNote + circuitNote + assignmentNote + actions(nextAction + addConnections +
        (unassignedLights && !(empty && circuitCount) ? button(tr('查看回路建议','View circuit suggestions'),'suggest') : '') +
        (generatedCount ? button(tr('查看候选详情','Inspect proposed routes'),'open-proposal') : '') +
        button(tr('取消','Cancel'), 'discard-proposal')) + reasonList + '</div>';
  }

  function renderRouteStatus(){
    const disabled = isDraft() || !hasPlan() || !mep().devices.length;
    const toolbar=$('#toolbarGenerateRoutes');
    if (toolbar) toolbar.disabled=disabled;
    const status=$('#mepRouteStatus');
    if (!status) return;
    status.hidden=false;
    const saved=mep().runs.length;
    const text=saved ? tr('当前方案已保存 ' + saved + ' 段管线。',saved + ' saved runs in this design.') :
      tr('当前方案尚未保存管线。', 'This design has no saved runs.');
    const prerequisite = !proposal && hasPlan() && !mep().devices.length
      ? note(tr('先在 2D 放置水电点位，再生成管线。','Place MEP devices in 2D before generating routes.')) : '';
    const boards=allDevices().filter(device=>device.kind==='panel');
    const defaultBoard=boards.find(board=>!board.placementInvalid && hasPowerTerminal(board)) || boards[0];
    const lightingCircuits=(proposedCircuits()?.circuits || mep().circuits).filter(circuit=>circuit.kind==='lighting');
    let lightingNote='';
    for (const circuit of lightingCircuits){
      const board=circuit.panelId ? boards.find(item=>item.id===circuit.panelId) : defaultBoard;
      if (board && !board.placementInvalid && hasPowerTerminal(board)) continue;
      if (!board){
        lightingNote=note(tr('照明回路缺少配电箱，请在 2D「接入点」补录。',
          'This lighting circuit has no board. Add one from Connection points in 2D.'));
      } else {
        lightingNote=note(board.placementInvalid ? tr('配电箱位置待核，照明主线尚未接入。',
          'The board position needs review before the lighting feed can be routed.') : tr('配电箱缺少接线端口，照明主线尚未接入。',
          'The board has no wiring terminals. The lighting supply is still disconnected.')) +
          actions(button(board.placementInvalid ? tr('查看配电箱位置','Review board position') : tr('查看配电箱端口','Review board terminals'),
            'open-lighting-panel','data-mep-id="'+esc(board.id)+'"'));
      }
      break;
    }
    const reveal=!filters.runs && (saved || routePreview()) ? button(tr('显示管线','Show runs'),'show-runs') : '';
    status.innerHTML='<h4>'+esc(tr('管线','Runs'))+'</h4>' + (!proposal ? note(text) : '') + prerequisite + lightingNote +
      proposalActions() + actions(button(tr('生成管线','Generate runs'),'route','id="mepGenerateRoutes" ' + (disabled ? 'disabled' : ''),
        saved || proposal ? '' : 'primary') + reveal);
  }

  function renderCommands(){
    const readonly = isDraft() || App.view3d?.walking();
    const manualDisabled = !in2d() || readonly;
    const manualActive = tool === 'manual';
    $('#mepCommands').innerHTML = '<h4>' + tr('设计操作','Design actions') + '</h4>' +
      (hasPlan() ? '' : note(tr('先导入户型或打开示例，才能放置设备。', 'Import a plan or open the sample to place devices.'))) +
      actions(button(tr('回路建议','Suggest circuits'), 'suggest', 'id="mepSuggestCircuits" ' + (readonly ? 'disabled' : '')) +
        button(tr(...manualLabel), 'manual', 'id="mepDrawRun" ' + (manualDisabled ? 'disabled' : ''), manualActive ? 'on' : '')) +
      (manualActive
        ? fields(field(tr('系统','System'), selectField('id="mepManualSystem"', runSystems.map(s=>[s,systemLabel(s)]), manualSystem), true)) +
          actions(button(tr('完成管线','Finish run'),'finish-run', points.length < 2 ? 'disabled' : '') + button(tr('取消','Cancel'),'cancel-tool')) : '') +
      actions(button(tr('点位表 CSV','Device schedule CSV'), 'export-csv', 'id="mepExportCsv"') +
        button(tr('点位草图 DXF','Device sketch DXF'), 'export-points', 'id="mepExportDxf" ' + (!canExport() || readonly ? 'disabled' : '')) +
        button(tr('出图与材料表','Drawings and materials'), 'open-output') +
        button(tr('现场条件','Site conditions'), 'open-site'));
    const toolbarRun = $('#toolbarMepRun');
    toolbarRun.disabled = manualDisabled;
    toolbarRun.classList.toggle('on', manualActive);
    toolbarRun.setAttribute('aria-pressed', String(manualActive));
  }

  function listItem(name, subtitle, kind, itemId){
    const selected = selection()?.kind === kind && selection()?.id === itemId;
    return '<button type="button" class="btn' + (selected ? ' on' : '') +
      '" data-mep-select="' + kind + '" data-mep-id="' + esc(itemId) + '" aria-pressed="' + String(selected) + '"><span>' +
      esc(name) + '</span><small>' + esc(subtitle) + '</small></button>';
  }

  function renderCircuitList(){
    if (!active()) return;
    const draft = proposedCircuits();
    const list = draft?.circuits ?? mep()?.circuits ?? [];
    $('#mepCircuitList').innerHTML = '<h4>' + (draft ? tr('候选回路','Proposed circuits') : tr('回路','Circuits')) + '</h4>' +
      (list.length ? '<div class="mep-list">' + list.map(c =>
        listItem(c.no + ' · ' + c.name, c.stale ? tr('待复核','Review') : (c.deviceIds?.length ?? 0) + tr(' 点', ' points'),
          'mep-circuit',c.id)).join('') + '</div>' : note(tr('添加电气点位后可预览回路。', 'Add electrical devices to preview circuit assignments.')));
  }

  function symbol(icon){
    if (icon === 'panel' || icon === 'meter') return '<rect x="-5.5" y="-5" width="11" height="10" rx="1"/><path d="M-2 0H2M0-2V2"/>';
    if (icon === 'switch') return '<circle r="3"/><path d="m2.3-2.1 4-4M5.4-5.1l2.3.9"/>';
    if (icon === 'fixture' || icon === 'light') return '<circle r="5"/><path d="M-3-3l6 6m0-6-6 6"/>';
    if (icon === 'drain' || icon === 'stack') return '<circle r="5"/><path d="M-3 0h6M0-3v6"/>';
    if (icon === 'water' || icon === 'tap' || icon === 'valve') return '<path d="M0-6C-2-3-5 0-5 2a5 5 0 0 0 10 0c0-2-3-5-5-8Z"/>';
    if (icon === 'data' || icon === 'network' || icon === 'weak') return '<path d="M-6 4h12L0-5Z"/><path d="M-2 1h4"/>';
    return '<rect x="-5" y="-4.5" width="10" height="9" rx="1.5"/><path d="M-2-1v2m4-2v2M0 1.3v1.2"/>';
  }

  function deviceMarkup(item, scale, preview, candidate = false){
    if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) return '';
    const system = item.system;
    const selected = selection()?.kind === 'mep-device' && selection()?.id === item.id ||
      candidate && previewInspection?.type === 'device' && previewInspection.id === item.id;
    const circuit = selection()?.kind === 'mep-circuit' ? selection().id : null;
    const tint = color(system);
    const text = deviceLabel(item) + ' · ' + displayHeight(item.elevation || 0);
    const shouldLabel = selected || scale >= .11;
    const style = 'stroke="' + tint + '" fill="#fffaf3" stroke-width="' + (selected ? '1.8' : '1.35') + '"';
    const transform = 'translate(' + item.x + ' ' + item.y + ') scale(' + (1 / scale) + ')';
    return '<g data-mep-device="' + esc(item.id) + '" transform="' + transform +
      '" opacity="' + (circuit && item.circuitId !== circuit ? '.25' : preview ? '.67' : '1') +
      '" aria-label="' + esc(text) + '"' +
      (candidate ? ' data-mep-candidate="true"' : preview ? ' pointer-events="none"' : '') +
      '><title>' + esc(text) + '</title>' +
      '<circle r="' + (selected ? 10 : 8) + '" fill="' + (selected ? '#ffe4c9' : 'transparent') + '" stroke="' +
      (selected ? tint : 'none') + '"/><g ' + style + ' transform="rotate(' + (item.rot || 0) + ')">' +
      (scale < .03 ? '<circle r="2.5" fill="' + tint + '"/>' : symbol(catalog.devices[item.kind]?.icon)) + '</g>' +
      (item.pending ? '<circle cx="6" cy="-6" r="2.4" fill="#b67b1d" stroke="#fff"/>' : '') + '</g>' +
      (shouldLabel ? '<text transform="' + transform + '" x="10" y="-9" font-size="10" fill="' + tint +
        '" paint-order="stroke" stroke="#fffaf4" stroke-width="3" pointer-events="none">' +
        esc(selected ? text : displayHeight(item.elevation || 0)) + '</text>' : '');
  }

  function runMarkup(run, scale, preview, candidate = false){
    const selected = selection()?.kind === 'mep-run' && selection()?.id === run.id;
    const circuit = selection()?.kind === 'mep-circuit' ? selection().id : null;
    const highlighted = selected || candidate && previewInspection?.type === 'run' && previewInspection.id === run.id ||
      circuit && (run.circuitId === circuit || run.conductors?.some(line => line.circuitId === circuit));
    const opacity = preview && !highlighted ? .65 : circuit && !highlighted ? .25 : 1;
    const tint = color(run.system);
    const nodes = run.nodes.map((point, index) =>
      dragPreview?.runId === run.id && dragPreview.index === index ? dragPreview : point);
    const vertices = nodes.map(p => p.x + ',' + p.y).join(' ');
    const label = esc(run.id + (run.pending ? tr(' · 待复核',' · Needs review') : '') + ' · Ø' + run.diameter);
    const common = 'fill="none" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"';
    const dash = preview || run.pending || run.kind === 'control' ? ' stroke-dasharray="5 4"' : '';
    const glyphs = nodes.map((point, index) => {
      const previous = nodes[index-1];
      const vertical = previous && previous.x === point.x && previous.y === point.y && previous.z !== point.z;
      const editable = selected && !preview && (index > 0 || !run.from) && (index < nodes.length - 1 || !run.to);
      if (!vertical && !selected) return '';
      return '<circle cx="' + point.x + '" cy="' + point.y + '" r="' + ((editable ? 5 : 3) / scale) +
        '" fill="' + (selectedVertex === index && selected ? '#ffe4c9' : '#fffaf4') + '" stroke="' + tint +
        '" stroke-width="1.4" vector-effect="non-scaling-stroke"' +
        (editable ? ' data-mep-vertex="' + index + '"' : '') + '/>';
    }).join('');
    return '<g data-mep-run="' + esc(run.id) + '" opacity="' + opacity + '"' +
      (candidate ? ' data-mep-candidate="true"' : preview ? ' pointer-events="none"' : '') +
      ' aria-label="' + label + '"><title>' + label + '</title><polyline points="' + vertices + '" ' + common +
      ' stroke="transparent" stroke-width="14"/><polyline points="' + vertices + '" ' + common + ' stroke="' + tint +
      '" stroke-width="' + (highlighted ? 3.8 : 2.15) + '"' + dash + '/>' + glyphs + '</g>';
  }

  let findingsCache;
  function findings(){
    if (!mep() || !App.mepRules) return [];
    if (findingsCache?.mep === mep() && findingsCache.plan === plan()) return findingsCache.rows;
    const rows=App.mepRules.check(mep(),plan(),state());
    findingsCache={mep:mep(),plan:plan(),rows};
    return rows;
  }

  function findingKey(finding){
    return finding.key ?? [finding.deviceIds?.join(','), finding.runIds?.join(','), finding.circuitIds?.join(','), finding.at?.join(',')].join('|');
  }

  function findingPoint(item, devices = allDevices()){
    if (Array.isArray(item.at) && item.at.every(Number.isFinite)) return {x:item.at[0],y:item.at[1]};
    const d = devices.find(itemDevice => item.deviceIds?.includes(itemDevice.id));
    return d || (item.runIds?.length ? runById(item.runIds[0])?.nodes[0] : null);
  }

  function renderOverlay(){
    const group = $('#gMep');
    const edit = active() && in2d();
    const view = App.store.view;
    const preview = App.store.ui.mepPreview;
    const changedBase = preview && ['walls','rooms','wins','doors','slides'].some(key =>
      JSON.stringify(preview.plan[key]) !== JSON.stringify(plan()[key]));
    let hint = preview ? tr('正在预览助手的水电修改', 'Previewing assistant MEP changes') : '';
    if (changedBase) hint += tr(' · 底图几何也有修改，预览中以虚线示意。', ' · Dashed outlines show changes to the floor plan.');
    if (tool === 'manual') hint = tr('依次点击端点和折点 · Enter 完成 · Esc 取消', 'Pick endpoints and bends · Enter finishes · Esc cancels');
    else if (catalog.devices[tool]) hint = tr('点击平面放置「' + catalog.devices[tool].name + '」', 'Click the plan to place ' + catalog.devices[tool].en);
    $('#mepHint').textContent = hint;
    $('#mepHint').hidden = !(edit && hint);
    document.body.classList.toggle('mep-draw', Boolean(edit && tool));
    if ((!edit && !preview) || !mep()){ group.replaceChildren(); return; }
    const candidate = !preview && routePreview();
    const snapshot = preview ?? {plan:candidate?.previewPlan ?? plan(),state:state()};
    const data = snapshot.state.mep;
    if (!data){ group.replaceChildren(); return; }
    const scale = Math.max(.012,view.s);
    const draftCircuits = !preview && proposedCircuits();
    const devices = candidate ? model.projectedDevices(candidate.previewMep,snapshot.plan,snapshot.state) : draftCircuits
      ? model.projectedDevices({...data,devices:draftCircuits.devices}, snapshot.plan, snapshot.state)
      : model.projectedDevices(data,snapshot.plan,snapshot.state);
    const candidateIds = new Set(candidate?.value.generatedRunIds ?? []);
    const estimatedDevices = new Set(candidate?.estimatedDeviceIds);
    const runs = candidate?.value.runs ?? data.runs;
    const overlay = [];
    if (changedBase){
      for (const room of snapshot.plan.rooms){
        const previous=plan().rooms.find(other=>other.id===room.id);
        if (JSON.stringify(previous?.poly)===JSON.stringify(room.poly) && JSON.stringify(previous?.arcs)===JSON.stringify(room.arcs)) continue;
        const shape=App.geom.roomOutline(room);
        overlay.push('<polygon points="' + shape.map(point=>point.join(',')).join(' ') +
          '" fill="none" stroke="#a0663d" stroke-dasharray="8 4" stroke-width="2" vector-effect="non-scaling-stroke" pointer-events="none"/>');
      }
      const original = new Set(plan().walls.map(wall=>JSON.stringify(wall)));
      for (const wall of snapshot.plan.walls){
        if (original.has(JSON.stringify(wall))) continue;
        const arc = !Array.isArray(wall) && App.geom.curvedSpan(wall);
        const path = arc ? Array.from({length:16},(_,i)=>App.geom.curvePoint(arc,i/15)) :
          [[wall[0],wall[1]],[wall[2],wall[1]],[wall[2],wall[3]],[wall[0],wall[3]],[wall[0],wall[1]]];
        overlay.push('<polyline points="' + path.map(point=>point.join(',')).join(' ') +
          '" fill="none" stroke="#a0663d" stroke-dasharray="8 4" stroke-width="2" vector-effect="non-scaling-stroke" pointer-events="none"/>');
      }
    }
    if (filters.runs){
      overlay.push(...runs.filter(run => filters[runSystem(run.system)]).map(run =>
        runMarkup(run,scale,Boolean(preview || candidateIds.has(run.id)),candidateIds.has(run.id))));
    }
    overlay.push(...devices.filter(device => filters[runSystem(device.system)]).map(device => {
      if (dragPreview?.deviceId === device.id) device = {...device,...dragPreview};
      const estimated = estimatedDevices.has(device.id);
      return deviceMarkup(device,scale,Boolean(preview || estimated),estimated);
    }));
    if (edit && filters.findings && !preview){
      findings().forEach((item, index) => {
        const at = findingPoint(item,devices);
        if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return;
        const tint = item.severity === 'error' ? '#9c392e' : '#9a691b';
        overlay.push('<g data-mep-finding="' + index + '" transform="translate(' + (at.x + 8/scale) + ' ' + (at.y + 8/scale) +
          ') scale(' + 1/scale + ')"><title>' + esc(item.title) + '</title><circle r="5" stroke="#fffaf3" fill="' +
          tint + '"/><text x="0" y="3" text-anchor="middle" font-size="8" font-weight="700" fill="#fff">!</text></g>');
      });
    }
    if (points.length){
      overlay.push(runMarkup({id:'preview',kind:runKinds[manualSystem],system:manualSystem,diameter:20,nodes:points},scale,true));
      for (const p of points) overlay.push('<circle cx="' + p.x + '" cy="' + p.y + '" r="' + 3/scale + '" fill="' + color(manualSystem) + '" pointer-events="none"/>');
    }
    group.innerHTML = overlay.join('');
  }


  function pointLocation(device){
    const room = plan().rooms.find(row => row.id === device.roomId) ??
      (Number.isFinite(device.x) && placement.roomAt(plan(), device.x, device.y));
    const anchor = device.placement;
    const wallKey = anchor?.kind === 'wall' ? Object.keys(plan().wallMountIds ?? {})
      .find(key => plan().wallMountIds[key] === anchor.hostId) : '';
    const openings=[...App.store.DOORS,...App.store.SLIDES];
    const doorDistance = Number.isFinite(device.x) && openings.length
      ? Math.min(...openings.map(({rect:[left,top,right,bottom]}) =>
          Math.hypot(Math.max(left-device.x,0,device.x-right),Math.max(top-device.y,0,device.y-bottom)))) : null;
    return {room,wallKey,doorDistance};
  }

  function readPointLabel(device){
    const {room,wallKey,doorDistance} = pointLocation(device);
    const roomName = room ? App.core.roomName?.(room.id) ?? App.store.roomState(room.id).name : '';
    const anchor = device.placement;
    const along = wallKey && Number.isFinite(anchor.along) ? tr('距墙段起点 ' + mm(anchor.along) + ' mm', mm(anchor.along) + ' mm along wall') : '';
    const door = doorDistance != null ? tr('距最近门洞约 ' + mm(doorDistance) + ' mm', 'Approx. ' + mm(doorDistance) + ' mm to nearest doorway') : '';
    return [roomName, wallKey, along, door].filter(Boolean).join(' · ');
  }

  function deviceProperties(raw, device){
    const definition = catalog.devices[device.kind];
    const room = pointLocation(device).room;
    const anchor = raw.placement;
    const linked = Boolean(raw.furnitureId);
    const needsSite = siteCheckKinds.has(device.kind) || (connectionKinds.has(device.kind) && raw.pending);
    const board = device.kind === 'panel';
    const sitePorts = model.ports(device).filter(port=>board ? port.medium.startsWith('wire') : ['cold','hot','drain'].includes(port.medium));
    const disabled = isDraft() ? ' disabled' : '';
    const circuits = mep().circuits.filter(circuit => device.system === 'weak'
      ? circuit.kind === 'weak' : device.system === 'lighting' ? circuit.kind === 'lighting' :
      device.system === 'power' && !['weak','lighting'].includes(circuit.kind));
    const electrical = ['power','weak','lighting'].includes(device.system) && !['panel','weakPanel'].includes(device.kind);
    const switchTargets = allDevices().filter(value => value.id !== device.id && value.system === 'lighting' && value.kind !== 'switch');
    const pairing = allDevices().filter(value => value.kind === 'switch' && value.id !== device.id);
    const toField = (label, key, value, typ = 'text', rest = '', full = false) =>
      field(label, input('data-device-field="' + key + '" ' +
        (key === 'elevation' ? 'id="mepDeviceElevation"' : key === 'x' ? 'id="mepDeviceX"' : key === 'y' ? 'id="mepDeviceY"' : ''),
        value, typ, rest + disabled), full);
    const mountLabel = device.mount ? tr(...mounts[device.mount]) : '';
    const mountableSurface = state().furniture.some(furniture => !App.ceilingFurniture.is(furniture));
    const choices = Object.entries(mounts).filter(([value]) => value !== 'surface' || mountableSurface)
      .map(([value, labels]) => [value,tr(...labels)]);
    const positionFields = linked ? note(tr('位置和标高来自天花灯具。可到天花编辑中调整。','The ceiling fixture sets position and elevation. Edit it in Ceiling design.')) :
      fields(toField(tr('名称','Name'),'name',raw.name,'text','maxlength="80"',true) +
        field(tr('安装方式','Mount'),selectField('data-device-field="mount"' + disabled,choices,device.mount)) +
        toField(tr('安装标高（mm）','Mounting height (mm)'),'elevation',rounded(device.elevation || 0),'number','step="1" min="-10000" max="50000"' +
          (device.mount === 'ceiling' ? ' readonly' : '')) +
        toField(tr('平面 X（mm）','Plan X (mm)'),'x',rounded(device.x || 0),'number','step="1"') +
        toField(tr('平面 Y（mm）','Plan Y (mm)'),'y',rounded(device.y || 0),'number','step="1"') +
        (anchor?.kind === 'wall' ? toField(tr('沿墙距离（mm）','Distance along wall (mm)'),'along',rounded(anchor.along),'number','min="0" step="1"') : '') +
        (anchor?.kind === 'wall' ? field(tr('安装侧','Wall face'), selectField('data-device-field="side"' + disabled,
          [['1',tr('正侧','Positive side')],['-1',tr('反侧','Opposite side')]], String(anchor.side))) :
          toField(tr('朝向（°）','Rotation (°)'),'rot',device.rot || 0,'number','step="1"')) +
        (device.mount === 'ceiling' && room ? field(tr('顶面分区','Ceiling zone'),
          selectField('data-device-field="zoneId"' + disabled,
            [['',tr('按位置','By position')], ...(state().ceiling?.rooms[room.id]?.zones ?? []).map(zone => [zone.id,zone.name])],
            anchor?.zoneId ?? ''),true) : '') +
        (device.mount === 'surface' ? field(tr('设备宿主','Equipment host'),selectField('data-device-field="hostId"' + disabled,
          [['',tr('选择宿主','Select host')], ...state().furniture.filter(furniture=> !App.ceilingFurniture.is(furniture))
            .map(furniture => [furniture.id,furniture.name])], raw.hostId ?? ''),true) : ''));
    const deviceControls = device.kind === 'switch'
      ? section(tr('灯控','Lighting controls'), fields(
        field(tr('控制方式','Switch type'), selectField('data-device-field="switchMode"' + disabled,
          [['single',tr('单控','Single')],['double',tr('双控','Two-way')]], raw.switchMode ?? 'single'), true) +
        (raw.switchMode === 'double' ? field(tr('配对开关','Paired switch'), selectField('data-device-field="pairedSwitchId"' + disabled,
          [['',tr('选择配对','Choose a pair')],...pairing.map(item => [item.id,deviceLabel(item) + ' · ' + readPointLabel(item)])],
          raw.pairedSwitchId ?? ''),true) : '')) +
        (switchTargets.length ? '<div class="mep-list">' + switchTargets.map(item => '<label class="mep-check-label"><input type="checkbox" data-control="' +
          esc(item.id) + '"' + checked(raw.controls?.includes(item.id)) + disabled + '>' + esc(deviceLabel(item) + ' · ' + (pointLocation(item).room?.name ?? '')) + '</label>').join('') + '</div>'
          : note(tr('先添加挂顶或墙面灯具。','Place a ceiling or wall light first.')))) : '';
    const boardPorts = board && !hasPowerTerminal(device) ?
      note(tr('可按配电箱安装标高添加参考端口，用于预览主线。实际端子位置待现场核对。',
        'Add reference terminals at the board elevation to preview the feed. Verify their positions on site.')) +
      actions(button(tr('添加参考接线端口','Add reference wiring terminals'),'add-reference-board-ports',disabled)) : '';
    const ports = needsSite || sitePorts.length ? section(tr('现场端口','Site terminals'),
      boardPorts + (sitePorts.length ? note(board ? tr('录入按完成地面测得的接线端口标高。','Enter the surveyed wiring terminal elevation above the finished floor.') :
        tr('录入按完成地面测得的管中心标高。','Enter the surveyed terminal-centre elevation from the finished floor.')) : '') +
      fields(sitePorts.map(port =>
        field(port.id + tr(' 标高（mm）',' elevation (mm)'), input('data-port-elevation="' + esc(port.id) + '"',
          port.confirmed && model.portPosition(device,port.id) ? rounded(model.portPosition(device,port.id).z) : '', 'number', 'step="1"' +
            (board && !port.confirmed ? ' placeholder="'+esc(tr('参考标高','Reference elevation')+' '+displayHeight(model.portPosition(device,port.id)?.z || 0))+'"' : '') +
            disabled), true)).join('')) +
      (needsSite ? '<label class="mep-check-label"><input type="checkbox" data-device-field="confirmed"' + checked(!raw.pending) + disabled + '>' +
      tr('已现场确认此点位','Device verified on site') + '</label>' : '')) : '';
    return '<h3>' + esc(deviceLabel(device)) + '</h3>' +
      note([device.id,systemLabel(device.system),mountLabel,displayHeight(device.elevation || 0)].join(' · ')) +
      (readPointLabel(device) ? note(readPointLabel(device)) : '') +
      (raw.pending ? note(tr('待现场确认或重新定位','Needs site verification or repositioning')) : '') +
      section(tr('定位与属性','Position and attributes'),positionFields) +
      section(tr('规格','Specification'),fields(
        toField(tr('型号','Model'),'spec.model',raw.spec?.model,'text','maxlength="80"',true) +
        (electrical ? toField(tr('额定电流（A）','Rated current (A)'),'spec.ratedA',raw.spec?.ratedA,'number','min="0" step="0.1"') +
          toField(tr('负荷（W）','Load (W)'),'loadW',raw.loadW ?? raw.spec?.ratedW,'number','min="0" step="1"') +
          toField(tr('防护等级','IP rating'),'spec.ip',raw.spec?.ip,'text','maxlength="12"') : '') +
        (device.system === 'drain' && device.kind !== 'stack' ? '<label class="mep-check-label"><input type="checkbox" data-device-field="spec.trap"' +
          checked(raw.spec?.trap) + disabled + '>' + tr('设有存水弯或器具自带水封','Trap or integral water seal') + '</label>' : '') +
        (device.kind === 'heaterGas' ? '<label class="mep-check-label"><input type="checkbox" data-device-field="spec.flueConfirmed"' +
          checked(raw.spec?.flueConfirmed) + disabled + '>' + tr('排烟条件已确认','Flue arrangement verified') + '</label>' : '') +
        toField(tr('备注','Note'),'note',raw.note,'text','maxlength="200"',true) +
        (electrical ? field(tr('所属回路','Circuit'),selectField('data-device-field="circuitId"' + disabled,
          [['',tr('待分配','Unassigned')], ...circuits.map(c=>[c.id,c.no + ' · ' + c.name])], raw.circuitId || ''),true) : ''))) +
      deviceControls + ports +
      actions((linked ? button(tr('到天花编辑','Open ceiling editor'),'open-linked', 'data-mep-id="' + esc(device.id) + '"') : '') +
        button(linked ? tr('移出水电层','Remove from MEP layer') : tr('删除点位','Delete device'), 'delete-device',
          'data-mep-id="' + esc(device.id) + '"' + disabled, 'danger'));
  }

  function circuitProperties(circuit, readonly){
    const circuitDevices = allDevices().filter(item => circuit.deviceIds?.includes(item.id));
    const runLength = mep().runs.filter(run => run.circuitId === circuit.id || run.conductors?.some(line => line.circuitId === circuit.id))
      .reduce((sum,run)=>sum + run.nodes.slice(1).reduce((total,point,i) => {
        const previous=run.nodes[i]; return total + Math.hypot(point.x-previous.x,point.y-previous.y,point.z-previous.z);
      },0),0);
    const total = circuit.computed?.loadW ?? circuitDevices.reduce((sum,item)=>sum+(item.loadW ?? item.spec?.ratedW ?? 0),0);
    const current = circuit.computed?.currentA;
    const attrs = (key) => 'data-circuit-field="' + key + '"' + (readonly ? ' disabled' : '');
    const cf = (label,key,value,type='text',rest='',full=false) => field(label,input(attrs(key),value,type,rest),full);
    const weak = circuit.kind === 'weak';
    const panels=allDevices().filter(d=>d.kind===(weak?'weakPanel':'panel'));
    return '<h3>' + esc(circuit.no + ' · ' + circuit.name) + '</h3>' +
      note(circuit.reason || tr('人工设置','Manually configured')) +
      note(tr('负荷 ', 'Load ') + mm(total) + ' W' + (Number.isFinite(current) ? ' · ' + mm(current) + ' A' : '') +
        ' · ' + tr('管线 ', 'Runs ') + mm(runLength/1000) + ' m') +
      (circuit.stale ? note(tr('点位或设计条件已改变，回路待复核。','Devices or design conditions changed. Review this circuit.')) : '') +
      section(tr('回路参数','Circuit parameters'), fields(
        cf(tr('编号','Number'),'no',circuit.no,'text','maxlength="24" required') +
        cf(tr('名称','Name'),'name',circuit.name,'text','maxlength="80" required') +
        field(tr('走管方式','Routing'), selectField(attrs('routeMode'),Object.entries(routeModes).map(([key,n])=>[key,tr(...n)]),circuit.routeMode)) +
        field(tr('关联配电箱','Associated panel'),selectField(attrs('panelId'),
          [['',tr('按图选择','Choose from the plan')], ...panels.map(d=>[d.id,deviceLabel(d)+' · '+readPointLabel(d)])],
          circuit.panelId || ''),true) +
        (!weak ? cf(tr('断路器（A）','Breaker (A)'),'breaker.amp',circuit.breaker?.amp,'number','min="1" max="250" step="1" required') +
          cf(tr('导线截面（mm²）','Wire area (mm²)'),'cable.section',circuit.cable?.section,'number','min="0.1" step="0.1" required') +
          cf(tr('线管公称径（mm）','Nominal conduit diameter (mm)'),'conduit.diameter',circuit.conduit?.diameter,'number','min="1" step="1" required') +
          cf(tr('绝缘外径（mm）','Insulated wire diameter (mm)'),'cable.outerDiameter',circuit.cable?.outerDiameter,'number','min="0.1" step="0.1"') +
          cf(tr('线管净内径（mm）','Conduit inside diameter (mm)'),'conduit.innerDiameter',circuit.conduit?.innerDiameter,'number','min="0.1" step="0.1"') +
          cf(tr('线管实测外径（mm）','Conduit outside diameter (mm)'),'conduit.outerDiameter',circuit.conduit?.outerDiameter,'number','min="0.1" step="0.1"') +
          cf(tr('敷设载流量（A）','Installed ampacity (A)'),'cable.ampacity',circuit.cable?.ampacity,'number','min="0.1" step="0.1"') +
          cf(tr('线材规格及敷设载流量依据','Cable and installation ampacity basis'),'cable.basis',circuit.cable?.basis,'text','maxlength="240"',true) +
          '<label class="mep-check-label"><input type="checkbox" ' + attrs('breaker.rcd') + checked(circuit.breaker?.rcd) + '>' +
          tr('漏电保护','RCD') + '</label>' +
          cf(tr('漏保动作电流（mA）','RCD trip current (mA)'),'breaker.rcdMa',circuit.breaker?.rcdMa,'number','min="1" step="1"') : ''))) +
      section(tr('回路点位','Circuit devices'), '<div class="mep-list">' +
        circuitDevices.map(item=>listItem(deviceLabel(item),displayHeight(item.elevation || 0),'mep-device',item.id)).join('') + '</div>') +
      (!readonly ? actions((circuit.stale ? button(tr('确认回路设定','Confirm circuit settings'),'review-circuit') : '') +
        button(tr('删除回路','Delete circuit'),'delete-circuit','data-mep-id="' + esc(circuit.id) + '"','danger')) : '');
  }

  function runProperties(run){
    const chosen = selectedVertex ?? (run.nodes.length === 2 ? 0 : 1);
    const point = run.nodes[chosen];
    const canEdit = index => (index > 0 || !run.from) && (index < run.nodes.length - 1 || !run.to);
    const total = run.nodes.slice(1).reduce((sum,point,i) => {
      const last=run.nodes[i]; return sum + Math.hypot(point.x-last.x,point.y-last.y,point.z-last.z);
    },0);
    const attrs = (key) => 'data-run-field="' + key + '"' + (isDraft() ? ' disabled' : '');
    const runField = (label, key, value, rest = '') => field(label,input(attrs(key),value,'number','step="1" '+rest));
    const wired=['power','lighting'].includes(run.system);
    const wiringCircuits=mep().circuits.filter(circuit=>run.system==='lighting' ? circuit.kind==='lighting' :
      !['lighting','weak'].includes(circuit.kind));
    const conductors=wired ? section(tr('实际穿管导线','Conductors in this run'),
      note(tr('按现场规格录入导线角色、截面和绝缘外径。','Enter the verified role, area and insulated diameter for each conductor.')) +
      fields(field(tr('所属回路','Circuit'),selectField(attrs('circuitId'),
        [['',tr('待分配','Unassigned')], ...wiringCircuits.map(circuit=>[circuit.id,circuit.no+' · '+circuit.name])],run.circuitId ?? ''),true)) +
      (run.conductors || []).map((wire,index)=>'<div class="mep-card">' + fields(
        field(tr('导线角色','Conductor role'),selectField(attrs('wire.'+index+'.role'),
          [['L','L'],['N','N'],['PE','PE'],['control',tr('控制线','Control')]],wire.role)) +
        field(tr('回路','Circuit'),selectField(attrs('wire.'+index+'.circuitId'),
          wiringCircuits.map(circuit=>[circuit.id,circuit.no]),wire.circuitId)) +
        field(tr('截面 mm²','Area mm²'),input(attrs('wire.'+index+'.section'),wire.section,'number','min="0.1" step="0.1" required')) +
        field(tr('绝缘外径 mm','Insulated diameter mm'),input(attrs('wire.'+index+'.outerDiameter'),wire.outerDiameter,'number','min="0.1" step="0.1"')) +
        field(tr('颜色 / 线号','Color / label'),input(attrs('wire.'+index+'.color'),wire.color,'text','maxlength="40"'))) +
        actions(button(tr('移除此导线','Remove conductor'),'delete-conductor','data-index="'+index+'"','danger'))+'</div>').join('') +
      actions(button(tr('添加导线','Add conductor'),'add-conductor',run.circuitId && !isDraft() ? '' : 'disabled'))) : '';
    const nodeFields = point ? fields(
      field(tr('编辑折点','Edit bend'), selectField('id="mepVertexIndex"',
        run.nodes.map((item,i) => [String(i), tr('节点 ','Node ') + (i+1) + ' · ' + displayHeight(item.z)]), String(chosen)), true) +
      runField('X（mm）','node.x',rounded(point.x), canEdit(chosen) ? '' : 'readonly') +
      runField('Y（mm）','node.y',rounded(point.y), canEdit(chosen) ? '' : 'readonly') +
      runField(tr('标高（mm）','Elevation (mm)'),'node.z',rounded(point.z), canEdit(chosen) ? '' : 'readonly')) : '';
    return '<h3>' + esc(systemLabel(run.system) + tr('管段',' run')) + '</h3>' +
      note([run.id,mm(total/1000)+' m',run.pending?tr('待复核','Review required'):tr('已建模','Modelled')].join(' · ')) +
      note(tr('首尾标高：','Start and end heights: ') + displayHeight(run.nodes[0].z) + ' → ' + displayHeight(run.nodes.at(-1).z)) +
      section(tr('管线参数','Run properties'), fields(
        runField(tr('公称管径（mm）','Nominal diameter (mm)'),'diameter',run.diameter,'min="1"') +
        field(tr('材质','Material'),input(attrs('material'),run.material,'text','maxlength="24"')) +
        runField(tr('实测外径（mm）','Outside diameter (mm)'),'outerDiameter',run.outerDiameter,'min="1"') +
        (wired ? runField(tr('净内径（mm）','Inside diameter (mm)'),'innerDiameter',run.innerDiameter,'min="1"') : '') +
        field(tr('走管方式','Routing'),selectField(attrs('routeMode'),
          [['',tr('按现状推断','Infer from geometry')],...Object.entries(routeModes).map(([value,labels])=>[value,tr(...labels)])],run.routeMode ?? '')) +
        (run.system === 'drain' ? runField(tr('坡度（‰）','Slope (‰)'),'slopePermille',run.slopePermille,'min="0"') : ''))) +
      section(tr('折点','Bends'), nodeFields + note(tr('已接入的首尾节点由端口控制；中间折点可在图上拖动。',
        'Ports set connected end nodes. Drag interior bends on the plan.')) +
        actions(button(tr('插入折点','Insert bend'),'insert-bend') +
          button(tr('删除折点','Remove bend'),'delete-bend', !point || !canEdit(chosen) || run.nodes.length < 3 ? 'disabled' : ''))) +
      conductors + actions((run.pending || run.stale ? button(tr('复核管段','Review run'),'review-run') : '') +
        button(tr('删除管段','Delete run'),'delete-run','data-mep-id="' + esc(run.id) + '"','danger'));
  }

  function roomProperties(room){
    const reported = model.roomType(room);
    const inferred = typeof reported === 'string' ? reported : reported?.type;
    return '<h3>' + esc(App.core.roomName?.(room.id) ?? App.store.roomState(room.id).name) + '</h3>' +
      section(tr('房间类型','Room type'), fields(field(tr('指定用途','Room use'),
        selectField('id="mepRoomType"' + (isDraft() ? ' disabled' : ''),
          [['',tr('自动判断','Infer room type')], ...Object.entries(typeLabels).map(([key,labels])=>[key,tr(...labels)])],
          room.type || ''),true)) + (room.type ? '' : note(tr('当前推断：','Current inference: ') + (typeLabels[inferred] ? tr(...typeLabels[inferred]) : '—'))));
  }

  function proposalItems(draft){
    if (!draft) return [];
    const proposedRuns = new Set(draft.value.generatedRunIds);
    const estimatedDevices = new Set(draft.estimatedDeviceIds);
    const runs = draft.value.runs.filter(run => proposedRuns.has(run.id));
    const estimated = model.projectedDevices(draft.previewMep,draft.previewPlan,state())
      .filter(device => estimatedDevices.has(device.id));
    return [
      ...runs.map((run,index) => ({type:'run',id:run.id,key:'run:'+run.id,item:run,
        label:systemLabel(run.system) + ' · ' + tr('管段 ', 'Run ') + (index+1)})),
      ...estimated.map(device => ({type:'device',id:device.id,key:'device:'+device.id,item:device,
        label:tr('估算点位 · ', 'Estimated point · ') + deviceLabel(device)})),
    ];
  }

  function resetProposalInspection(){
    if (panelPage === 'proposal') panelPage = proposalReturnPage;
    proposalReturnPage = null;
    previewInspection = null;
    App.view3d?.setMepProposalHighlight?.(null);
  }

  function openProposalInspector(requested = null, refocus = true){
    const draft = routePreview();
    if (!draft) return;
    const items = proposalItems(draft);
    const selected = items.find(item => item.type === requested?.type && item.id === requested?.id) ?? items[0];
    if (!selected) return;
    if (panelPage !== 'proposal') proposalReturnPage = panelPage === 'output' ? 'output' : null;
    panelPage = 'proposal';
    previewInspection = selected;
    App.store.ui.sel = null;
    App.view3d?.setMepCircuit(null);
    App.view3d?.setMepProposalHighlight?.(selected);
    App.draw2d.renderSel();
    App.assistant.chatPane('props');
    App.panel.drawer('panel',true);
    renderInspector();
    renderOverlay();
    if (refocus) $('#mepProposalItem')?.focus();
  }

  function proposalInspector(){
    const draft = routePreview();
    const items = proposalItems(draft);
    const selected = items.find(item => item.key === previewInspection?.key) ?? items[0];
    const mark = '<h3>' + esc(tr('候选管线详情','Proposed routes')) + '</h3>';
    if (!selected) return mark + note(tr('当前没有候选管线。','There are no proposed runs.'));
    const {type,item} = selected;
    let details;
    if (type === 'run'){
      const pointName = (end, fallback) => {
        const device = draft.previewMep.devices.find(entry => entry.id === end?.deviceId);
        if (device) return deviceLabel(device);
        if (end?.runId || end?.nodeId) return tr('管线接点','Pipe junction');
        return fallback;
      };
      const from=pointName(item.from,tr('段首','Start of run'));
      const to=pointName(item.to,tr('段尾','End of run'));
      details = note(from + ' → ' + to) +
        note(tr('长度 ', 'Length ') + mm(App.mepNetwork.runLength(item)/1000) + ' m · Ø' + mm(item.diameter) + ' mm') +
        note(tr('起止标高 ', 'Start and end elevation ') + displayHeight(item.nodes[0].z) + ' → ' + displayHeight(item.nodes.at(-1).z) + ' mm');
    } else {
      const room = draft.previewPlan.rooms.find(room => room.id === item.roomId);
      const terminals = model.ports(item).map(port => {
        const medium = port.medium === 'cold' ? tr('冷水','Cold water') : tr('热水','Hot water');
        const height = model.portPosition(item,port.id)?.z;
        return '<li>' + esc(medium + (Number.isFinite(height) ? ' · ' + displayHeight(height) + ' mm' : '')) + '</li>';
      }).join('');
      details = note((room ? (App.core.roomName?.(room.id) ?? room.name) + ' · ' : '') + displayHeight(item.elevation) + ' mm') +
        (terminals ? '<ul class="mep-note">' + terminals + '</ul>' : '') +
        note(item.note || tr('该点位依据图上洁具和供水点估算，需现场核对。',
          'This point is estimated from the modeled fixture and water supply and requires field verification.'));
    }
    return mark + note(tr('以下为未保存的只读预览，应用建议后才会写入当前方案。',
      'This read-only preview is unsaved. Apply the proposal to add it to the current design.')) +
      fields(field(tr('检查管段或点位','Inspect a run or point'),selectField('id="mepProposalItem"',
        items.map(entry => [entry.key,entry.label]),selected.key),true)) +
      '<div class="mep-card">' + details + '</div>' +
      actions(button(tr('应用建议','Apply proposal'),'apply-proposal','','primary'));
  }

  function outputOptions(){
    const sums = App.mepNetwork?.takeoff(mep(),{plan:plan(),state:state()});
    const materials = sums?.materials ?? [];
    const ready = App.mepRules?.readiness(mep(), plan(), state());
    const canDownload = canExport() && !isDraft();
    const pendingRoutes = routePreview()?.value.generatedRunIds.length ?? 0;
    const pendingCircuits = proposedCircuits()?.circuits.length ?? 0;
    const comparison = pendingRoutes || pendingCircuits ? '<div class="mep-card" data-severity="warn">' +
      '<strong>' + esc(tr('画布上的候选方案尚未计入','Visible proposals are excluded')) + '</strong>' +
      note(tr('未计入 ' + pendingRoutes + ' 段候选管线、' + pendingCircuits + ' 个候选回路。应用建议后才会更新出图与材料表。',
        pendingRoutes + ' proposed runs and ' + pendingCircuits + ' proposed circuits are excluded until you apply the proposal.')) +
      actions(pendingRoutes ? button(tr('查看候选详情','Inspect proposed routes'),'open-proposal') :
        button(tr('查看候选回路','Review proposed circuits'),'focus-proposed-circuits')) + '</div>' : '';
    return '<h3>' + tr('出图与材料表','Drawings and materials') + '</h3>' +
      note(tr('出图和工程量均使用当前方案已保存的数据。','Drawings and quantities use saved data for the current design.')) +
      comparison +
      (App.core.PUBLIC_ACCESS === 'guest'
        ? note(tr('登录后可下载 CAD 图纸和预览图纸 PNG。','Sign in to download CAD drawings and preview sheet PNGs.')) : '') +
      '<form id="mepOutputForm">' +
      section(tr('图纸','Drawing sheets'),'<div class="mep-list">' + Object.entries(sheetTitles).map(([key,name]) =>
        '<label class="mep-check-label"><input type="checkbox" name="sheet" value="' + key + '"' +
        (key !== 'points' ? ' checked' : '') + '>' + esc(tr(...name)) + '</label>').join('') + '</div>') +
      section(tr('出图设置','Output settings'),fields(field(tr('比例','Scale'),selectField('name="scale"',[['',tr('自动适配 A3','Fit A3 automatically')],['50','1:50'],['100','1:100']],'')) +
        field(tr('版本','Issue status'),selectField('name="stage"',[['draft',tr('草案','Draft')],['formal',tr('正式施工图','Formal drawing')]],'draft'))) +
        note(ready?.ok ? tr('当前校核允许正式出图。','The model is ready for formal issue.') :
          tr('正式施工图需通过校核并完成现场确认。','Formal issue requires passing checks and field verification.'))) +
      actions(button(tr('下载 DXF','Download DXF'),'export-sheet','data-format="dxf" ' + (!canDownload ? 'disabled' : '')) +
        button(tr('下载 DWG','Download DWG'),'export-sheet','data-format="dwg" ' + (!canDownload ? 'disabled' : '')) +
        button(tr('预览图纸 PNG','PNG sheet previews'),'export-sheet','data-format="preview" ' + (!canDownload ? 'disabled' : ''))) +
      '</form>' + '<div id="mepOutputFeedback" role="status"></div><div id="mepPreviews"></div>' +
      section(tr('已保存方案工程量','Saved design quantities'),note(tr('设备 ', 'Devices ') + mep().devices.length + ' · ' +
        tr('回路 ', 'Circuits ') + mep().circuits.length + ' · ' + tr('管段 ', 'Runs ') + mep().runs.length + ' · ' +
        tr('材料 ', 'Material groups ') + materials.length) +
        (materials.length ? '<div class="mep-list">' + materials.slice(0,40).map(row =>
          '<div class="mep-card">' + esc(row.name ?? row.label ?? row.key) + ' · ' +
          esc(row.quantity ?? row.qty ?? row.lengthM ?? row.length ?? '') + ' ' + esc(row.unit ?? '') + '</div>').join('') + '</div>' : '') +
        actions(button(tr('点位表 CSV','Device schedule CSV'),'export-csv') +
          button(tr('材料表 CSV','Materials CSV'),'export-materials','id="mepMaterialsCsv"')));
  }

  function siteOptions(){
    const settings = mep().settings;
    const site = settings.site ?? {};
    const confirmed = [
      ['panelConfirmed',tr('配电箱位置和进线已确认','Panel location and incoming feed verified')],
      ['supplyConfirmed',tr('实际供电和总开容量已确认','Supply and main breaker verified')],
      ['riserConfirmed',tr('立管及接入标高已确认','Riser and connection level verified')],
      ['structureConfirmed',tr('梁、墙、可穿越范围和可用净空已现场确认','Structure, permitted crossings and clearances verified')],
    ];
    return '<h3>' + tr('现场条件','Site conditions') + '</h3><form id="mepSiteForm">' +
      section(tr('单相供电','Single-phase supply'),fields(
        field(tr('电压','Voltage'),'<input type="text" value="220 V" readonly>') +
        field(tr('总开额定（A）','Main breaker (A)'),input('name="mainBreakerA"',settings.supply.mainBreakerA,'number','min="1" max="250" step="1" required')))) +
      section(tr('走管空间','Routing space'), fields(
        field(tr('吊顶净空','Ceiling clearance'),selectField('name="ceilingVoidMode"', [['derive',tr('按吊顶分区','From ceiling zones')],['fixed',tr('现场录入','Site measurement')]],settings.ceilingVoidMode)) +
        field(tr('固定净空（mm）','Fixed clearance (mm)'),input('name="ceilingVoid"',settings.ceilingVoid,'number','min="0" step="1" required')) +
        field(tr('地面垫层（mm）','Screed depth (mm)'),input('name="floorScreed"',settings.floorScreed,'number','min="0" step="1" required')))) +
      section(tr('现场确认','Site verification'), '<div class="mep-list">' + confirmed.map(([key,label]) =>
        '<label class="mep-check-label"><input type="checkbox" name="' + key + '"' + checked(site[key]) + '>' + esc(label) + '</label>').join('') + '</div>' +
        fields(field(tr('复核人','Reviewed by'), input('name="reviewedBy"',site.reviewedBy,'text','maxlength="80"'),true) +
          field(tr('复核日期','Review date'), input('name="reviewedAt"',site.reviewedAt?.slice(0,10),'date'),true)) +
        note(tr('出图使用图上端口的实测值。请在选中配电箱或立管后录入或确认点位。',
          'Drawings use surveyed data from device terminals. Verify the panel and the riser on the plan.'))) +
      actions(button(tr('保存现场条件','Save site conditions'),'save-site','','primary')) + '</form>';
  }

  let panelPage = null;
  function renderInspector(){
    if (!active() || pane !== 'props' || !mep()) return;
    const current = selection();
    const raw = current?.kind === 'mep-device' ? deviceById(current.id) : null;
    const device = raw && allDevices().find(device => device.id === raw.id);
    const run = current?.kind === 'mep-run' && runById(current.id);
    const proposed = current?.kind === 'mep-circuit' && proposedCircuits()?.circuits.find(circuit => circuit.id === current.id);
    const circuit = proposed || (current?.kind === 'mep-circuit' && circuitById(current.id));
    const room = current?.kind === 'room' && plan().rooms.find(room => room.id === current.id);
    let content;
    if (panelPage === 'output') content = outputOptions();
    else if (panelPage === 'proposal') content = proposalInspector();
    else if (panelPage === 'site') content = siteOptions();
    else if (device) content = deviceProperties(raw,device);
    else if (run) content = runProperties(run);
    else if (circuit) content = circuitProperties(circuit,Boolean(isDraft() || proposed));
    else if (room) content = roomProperties(room);
    else {
      const devices = allDevices();
      content = '<h3>' + tr('点位表','Device schedule') + '</h3>' +
        (devices.length ? '<div class="mep-list">' + devices.map(item => {
          const room = pointLocation(item).room;
          const roomName = room && (App.core.roomName?.(room.id) ?? App.store.roomState(room.id).name);
          return listItem(deviceLabel(item) + (roomName ? ' · '+roomName : ''),
            displayHeight(item.elevation || 0),'mep-device',item.id);
        }).join('') + '</div>' :
          note(tr('从左侧选择设备，在平面图放置。','Select a device on the left and place it on the plan.')));
    }
    const fromOutput = panelPage === 'proposal' && proposalReturnPage === 'output';
    const returnLabel = fromOutput ? tr('返回出图与材料表','Back to drawings and materials') : tr('返回点位','Back to devices');
    $('#mepInspector').innerHTML = (panelPage ? actions(button(returnLabel,'close-page')) : '') + content;
  }


  function renderChecks(){
    if (!active() || !mep()) return;
    const current = findings();
    const classes = [['error',tr('错误','Errors')],['warn',tr('提醒','Warnings')],['info',tr('待确认和信息','Pending and information')]];
    const waivers = mep().settings.waivers || [];
    const cards = classes.map(([severity,label]) => {
      const rows = current.map((item,index) => ({item,index})).filter(({item}) => item.severity === severity);
      return section(label + ' · ' + rows.length, rows.length ? '<div class="mep-list">' + rows.map(({item,index}) => {
        const existing = waivers.find(w => w.key === findingKey(item) && w.code === item.code);
        const canWaive = severity === 'warn' && !item.blocking && !isDraft();
        return '<article class="mep-card" data-severity="' + severity + '">' +
          button(item.title || item.code,'focus-finding','data-index="' + index + '"') +
          '<p>' + esc(item.message || '') + '</p>' +
          '<p class="mep-note">' + esc(item.code + (item.basis ? ' · '+item.basis : '')) + '</p>' +
          (existing ? note(tr('已记录：','Recorded: ') + existing.reason) : '') +
          (canWaive ? '<details><summary>' + tr('记录处理理由','Record a disposition') + '</summary>' +
            '<form data-waiver="' + index + '">' + field(tr('原因','Reason'),'<textarea name="reason" maxlength="240" required>' +
              esc(existing?.reason ?? '') + '</textarea>',true) +
              actions(button(tr('记录忽略','Record waiver'),'save-waiver','data-index="' + index + '"') +
                (existing ? button(tr('撤销忽略','Remove waiver'),'remove-waiver','data-index="' + index + '"') : ''))+'</form></details>' : '') +
          '</article>';
      }).join('') + '</div>' : note(tr('无此类问题。','No findings in this group.')));
    }).join('');
    const pending = mep().pending;
    const fieldChecks = pending.length ? section(tr('现场记录','Site records'), '<div class="mep-list">' +
      pending.map(item=>'<article class="mep-card">' + esc(item.message) + (item.resolved ? note(item.resolution ?? tr('已确认','Verified')) : '') +
        (isDraft() ? '' : '<details><summary>' + tr('现场记录','Field record') + '</summary><form>' +
          field(tr('现场核对结果','Verification or measured value'),'<textarea name="reason" maxlength="240" required>' +
            esc(item.resolution ?? '') + '</textarea>',true) +
          actions(button(tr('记录确认','Record verification'),'resolve-pending','data-mep-id="' + esc(item.id) + '"') +
            (item.resolved ? button(tr('恢复待确认','Reopen'),'reopen-pending','data-mep-id="' + esc(item.id) + '"') : '')) + '</form></details>') +
        '</article>').join('') + '</div>') : '';
    $('#mepChecks').innerHTML = '<h3>' + tr('水电校核','MEP checks') + '</h3>' + cards + fieldChecks;
  }

  function mutate(change){
    if (isDraft()) return false;
    proposal = null;
    resetProposalInspection();
    try {
      App.store.mutate(() => change(mep()));
      return true;
    } catch (error){
      toast(error.message);
      render();
      return false;
    }
  }

  function placeCandidate(kind, position, extra = {}){
    const nextPlan = {...plan(),wallMountIds:{...plan().wallMountIds}};
    const item = placement.place(nextPlan,state(),{kind,x:position.x,y:position.y,source:'user', ...extra});
    return {item,nextPlan};
  }

  function commitPlacement(candidate, existingId = null, openPane = false){
    const {item,nextPlan} = candidate;
    if (mutate(data => {
      if (Object.keys(nextPlan.wallMountIds).length) plan().wallMountIds = nextPlan.wallMountIds;
      if (!existingId) data.devices.push(item);
      else data.devices[data.devices.findIndex(row => row.id === existingId)] = item;
    })) {
      select('mep-device',item.id,null,openPane);
      return item;
    }
    return null;
  }

  function placeAt(kind,x,y){
    if (!canPlace() || !catalog.devices[kind] || catalog.devices[kind].linkOnly) return null;
    try {
      const isConnection = connectionKinds.has(kind);
      const candidate = placeCandidate(kind,world({x,y}),{id:id('md'), ...(isConnection ? {pending:true} : {})});
      clearTool();
      panelPage=null;
      const device = commitPlacement(candidate,null,isConnection);
      if (device) toast(tr('已放置 ', 'Placed ') + deviceLabel(device));
      return device;
    } catch (error) { toast(error.message); render(); return null; }
  }

  function moveDevice(selectedId,x,y){
    const raw = deviceById(selectedId);
    if (!raw || raw.furnitureId || isDraft()) return null;
    const {placement:oldPlacement,hostId,...rest} = raw;
    const sticky = oldPlacement?.kind === 'surface' || oldPlacement?.kind === 'ceiling';
    try {
      return commitPlacement(placeCandidate(raw.kind,world({x,y}),{
        ...rest, x:world({x,y}).x,y:world({x,y}).y,
        ...(sticky ? {placement:oldPlacement,hostId} : {}),
      }),selectedId);
    } catch (error){ toast(error.message); render(); return null; }
  }

  function setConnection(raw,circuitId){
    const data = mep();
    if (circuitId && !data.circuits.some(circuit => circuit.id === circuitId)) return;
    mutate(mepData => {
      for (const circuit of mepData.circuits){
        const wasMember = circuit.deviceIds.includes(raw.id);
        const isMember = circuit.id === circuitId;
        if (wasMember === isMember) continue;
        circuit.deviceIds = isMember ? [...circuit.deviceIds,raw.id] : circuit.deviceIds.filter(id=>id!==raw.id);
        circuit.origin = 'user';
        circuit.stale = true;
      }
      if (circuitId) raw.circuitId = circuitId;
      else delete raw.circuitId;
    });
  }

  function setPair(raw,newId){
    const other = newId && deviceById(newId);
    if (other && (other.kind !== 'switch' || other.id === raw.id)) return;
    mutate(data => {
      for (const device of data.devices) {
        if (device.id === raw.id || device.id === newId) continue;
        if (device.pairedSwitchId === raw.id || newId && device.pairedSwitchId === newId) delete device.pairedSwitchId;
      }
      if (other){
        raw.pairedSwitchId = other.id;
        raw.switchMode = other.switchMode = 'double';
        other.pairedSwitchId = raw.id;
        raw.controls = other.controls = [...new Set([...(raw.controls || []),...(other.controls || [])])];
      } else delete raw.pairedSwitchId;
    });
  }

  function updateDevice(raw,key,value){
    if (key === 'circuitId'){ setConnection(raw,value); return; }
    if (key === 'pairedSwitchId'){ setPair(raw,value); return; }
    if (key === 'x' || key === 'y'){
      moveDevice(raw.id,key === 'x' ? value : raw.x,key === 'y' ? value : raw.y);
      return;
    }
    if (['mount','elevation','along','side','zoneId','hostId'].includes(key)){
      const next = structuredClone(raw);
      if (key === 'zoneId'){
        if (value) next.placement.zoneId=value;
        else delete next.placement.zoneId;
      } else if (next.placement?.kind === 'wall' && ['along','side','elevation'].includes(key)){
        next.placement[key === 'elevation' ? 'centerHeight' : key] = key === 'side' ? Number(value) : value;
      } else if (key === 'mount' || key === 'hostId'){
        if (key === 'mount') next.mount=value;
        else next.hostId=value;
        delete next.placement;
        if (next.mount === 'surface' && key !== 'hostId'){
          const candidates=state().furniture.filter(f=> !App.ceilingFurniture.is(f));
          candidates.sort((a,b)=>Math.hypot(a.cx-raw.x,a.cy-raw.y)-Math.hypot(b.cx-raw.x,b.cy-raw.y));
          const host = candidates[0];
          if (!host) return;
          next.hostId=host.id;
          next.x=host.cx;
          next.y=host.cy;
        } else if (key === 'hostId'){
          const host=state().furniture.find(f=>f.id===value);
          if (!host) return;
          next.x=host.cx;
          next.y=host.cy;
        } else delete next.hostId;
      } else if (next.placement?.kind === 'surface' && key === 'elevation'){
        const host=state().furniture.find(f=>f.id===next.placement.hostId);
        if (!host) return;
        next.placement.surfaceElevation=value-App.placement.elevation(host).top;
      } else next[key]=value;
      try {
        if (['mount','hostId'].includes(key)) {
          commitPlacement(placeCandidate(next.kind,next,next),raw.id);
        } else {
          const placed=placement.resolveDevice(plan(),state(),next);
          if (!placed) throw new Error(tr('点位与宿主不匹配。','This position does not fit its host.'));
          mutate(data=> { data.devices[data.devices.findIndex(row=>row.id===raw.id)]=placed; });
        }
      } catch (error){ toast(error.message); render(); }
      return;
    }
    mutate(data=>{
      if (key.startsWith('spec.')){
        const property=key.split('.')[1];
        raw.spec ??= {};
        if (value === '') delete raw.spec[property];
        else raw.spec[property]=value;
      } else if (key === 'confirmed') {
        if (value) delete raw.pending;
        else raw.pending = true;
        for (const pending of data.pending.filter(p=>p.deviceIds?.includes(raw.id) && ['panel','riser'].includes(p.kind))){
          if (value) {
            pending.resolved = true;
            pending.resolution = tr('在图上核对了点位。','Device position reviewed on the plan.');
          } else pending.resolved = false;
        }
      } else if (key === 'switchMode'){
        if (value === 'single'){
          const pair=deviceById(raw.pairedSwitchId);
          if (pair?.pairedSwitchId === raw.id) delete pair.pairedSwitchId;
          delete raw.pairedSwitchId;
        }
        raw.switchMode=value;
      } else if (key === 'rot') raw.rot=((value % 360) + 360) % 360;
      else if (value === '') delete raw[key];
      else raw[key]=value;
    });
  }

  function removeDevice(raw){
    clearTool();
    App.store.ui.sel = null;
    mutate(data=>{
      if (raw.furnitureId && !data.linkOptOut.includes(raw.furnitureId)) data.linkOptOut.push(raw.furnitureId);
      data.devices=data.devices.filter(row=>row.id!==raw.id);
      data.runs=data.runs.filter(run=>run.from?.deviceId!==raw.id && run.to?.deviceId!==raw.id && run.to?.stackId!==raw.id);
    });
  }

  function updateCircuit(circuit,key,value){
    mutate(() => {
      if (key.includes('.')){
        const [group,field]=key.split('.');
        if (value === '') delete circuit[group][field];
        else circuit[group][field] = value;
      } else if (value==='') delete circuit[key];
      else circuit[key]=value;
      circuit.origin='user';
      circuit.stale=true;
    });
  }

  function updateRun(run,update){
    mutate(() => { update(run); run.source='user'; run.pending=true; });
  }

  function reviewRun(run){
    if (!run.from || !run.to){
      toast(tr('先确认管段连接的两个端口或分叉点。','Connect both ends to verified terminals or junctions first.'));
      return;
    }
    const candidate={...run,pending:false,stale:false};
    const problems=App.mepNetwork.validateRoute(candidate,plan(),state(),mep());
    const errors=problems.filter(item=>item.severity==='error');
    if (errors.length){
      toast(errors[0].message);
      showChecks();
      return;
    }
    const needsReview=problems.filter(item=>item.blocking || item.severity==='pending');
    if (needsReview.length){
      mutate(data=>{
        for (const item of needsReview){
          if (!data.pending.some(row=>row.id===item.id)) data.pending.push({
            id:item.id,kind:'concealed',message:item.message,at:item.at,runId:run.id,blocksExport:true,
          });
        }
      });
      showChecks();
      return;
    }
    if (mutate(()=>{ delete run.pending; delete run.stale; }))
      toast(tr('已确认该管段的路径。','Run geometry reviewed.'));
  }

  function calculateProposal(kind){
    const network = App.mepNetwork;
    const saved = mep();
    const revision = App.store.revision, before = App.store.snap();
    const suggested = kind === 'circuits' || !saved.circuits.length ? network.suggestCircuits(saved,plan(),state()) : null;
    if (kind === 'circuits') return {kind,revision,before,value:suggested};
    const circuitDraft = suggested?.circuits.length ? suggested : null;
    const estimate = network.estimateDrawingSupply(saved,plan(),state());
    const previewPlan = estimate?.plan ?? plan();
    const devicePatches = new Map(estimate?.devices.filter(device=>estimate.estimatedIds.has(device.id)).map(device=>[device.id,device]));
    const routeMep = {...saved,...circuitDraft};
    const savedIds = new Set(routeMep.devices.map(device=>device.id));
    const withEstimate = ids => [
      ...routeMep.devices.map(device=>ids.has(device.id) ? {...device,...devicePatches.get(device.id)} : device),
      ...[...ids].filter(id=>!savedIds.has(id)).map(id=>devicePatches.get(id)),
    ];
    const value = network.generateRoutes({...routeMep,devices:withEstimate(new Set(devicePatches.keys()))},previewPlan,state());
    const usedIds = new Set(value.runs.flatMap(run=>[run.from?.deviceId,run.to?.deviceId]).filter(id=>devicePatches.has(id)));
    const devices = withEstimate(usedIds);
    const previewMep = {...routeMep,devices,runs:value.runs,nodes:value.nodes,pending:value.pending};
    return {kind,revision,before,value,circuitDraft,previewPlan,previewMep,estimatedCount:usedIds.size,estimatedDeviceIds:[...usedIds]};
  }

  function autoPreviewDrawingRoutes(){
    const revision = App.store.revision;
    if (proposal || autoPreviewRevision === revision || isDraft() || !hasPlan() || !mep().devices.length ||
      mep().runs.length || state().mepMeta?.source !== 'drawing') return;
    autoPreviewRevision = revision;
    try {
      const candidate = calculateProposal('routes');
      if (candidate.value.generatedRunIds.length) proposal = candidate;
    } catch (error){ console.warn('Unable to preview routes',error); }
  }

  function generate(kind){
    if (!hasPlan() || isDraft() || !App.mepNetwork) return;
    try {
      resetProposalInspection();
      proposal = calculateProposal(kind);
      if (kind === 'routes'){
        autoPreviewRevision=proposal.revision;
        if (proposal.value.generatedRunIds.length){
          filters.runs = true;
          if (!in2d()) App.view3d?.setLayerVisible('mepRuns',true);
        }
      }
      clearTool();
      App.panel.drawer('lib',true);
      render();
      $('#mepRouteStatus')?.scrollIntoView({block:'nearest'});
    } catch (error){ toast(error.message); }
  }

  function applyProposal(){
    const p = proposal;
    if (!p || p.before !== App.store.snap() || isDraft()) return;
    if (p.kind === 'routes' && !p.value.generatedRunIds.length) return;
    const circuits = proposedCircuits();
    mutate(data => {
      if (circuits){
        data.devices=circuits.devices;
        data.circuits=circuits.circuits;
      }
      if (p.kind === 'routes'){
        data.devices=p.previewMep.devices;
        data.runs=p.value.runs;
        data.nodes=p.value.nodes;
        data.pending=p.value.pending;
        if (p.estimatedCount) plan().wallMountIds=p.previewPlan.wallMountIds;
      }
    });
  }

  function discardProposal(){
    proposal = null;
    resetProposalInspection();
    const selected = selection();
    if (selected?.kind === 'mep-circuit' && !circuitById(selected.id)){
      App.store.ui.sel = null;
      App.view3d?.setMepCircuit(null);
    }
  }

  function pickTerminal(hitId){
    const device=hitId && allDevices().find(row=>row.id===hitId);
    if (!device) return null;
    const media = {power:['wireL','wireN','wirePE'],lighting:['wireL','control','wireN'],weak:['control'],
      supplyCold:['cold'],supplyHot:['hot'],drain:['drain']};
    const port=model.ports(device).find(item=>media[manualSystem]?.includes(item.medium));
    const position = port && model.portPosition(device,port.id);
    return position ? {position,end:{deviceId:hitId,portId:port.id},device} : null;
  }

  function appendManualPoint(position, hitId){
    const terminal=pickTerminal(hitId);
    const last=points.at(-1);
    if (terminal && !last){
      manualStart=terminal;
      points.push(terminal.position);
    } else if (terminal && last && manualStart?.end.deviceId !== terminal.end.deviceId){
      const to=terminal.position;
      if (last.x !== to.x && last.y !== to.y) points.push({x:to.x,y:last.y,z:last.z});
      const horizontal={x:to.x,y:to.y,z:last.z};
      if (Math.hypot(last.x-to.x,last.y-to.y) > 1e-6) points.push(horizontal);
      if (to.z !== last.z) points.push(to);
      finishRun(terminal);
      return;
    } else {
      const next=world(position);
      if (last){
        if (Math.abs(next.x-last.x) >= Math.abs(next.y-last.y)) next.y=last.y;
        else next.x=last.x;
        if (last.x === next.x && last.y === next.y) return;
      }
      points.push({...next,z:last?.z ?? 0});
    }
    render();
  }

  function finishRun(terminal=null){
    if (points.length<2) return;
    const circuitId=manualStart?.device.circuitId ?? terminal?.device.circuitId;
    const circuit = circuitId && circuitById(circuitId);
    const source = manualStart?.end;
    const end = terminal?.end;
    const candidate = {id:id('mr'),kind:runKinds[manualSystem],system:manualSystem,nodes:points.slice(),
      diameter:circuit?.conduit?.diameter || (manualSystem === 'drain' ? 50 : 20),
      material:circuit?.conduit?.material || (manualSystem.startsWith('supply') ? 'PPR' : 'PVC'),
      conductors:[],source:'user',pending:true,
      ...(source ? {from:source} : {}), ...(end ? {to:end} : {}),
      ...(circuit ? {circuitId:circuit.id} : {})};
    if (manualSystem === 'drain') candidate.slopePermille=25;
    clearTool();
    if (mutate(data=>data.runs.push(candidate))) select('mep-run',candidate.id);
  }

  function startPointer(event,position){
    if (!active() || !in2d() || event.button!==0) return null;
    const target=event.target, d=target.closest('[data-mep-device]'), r=target.closest('[data-mep-run]');
    const vertex=target.closest('[data-mep-vertex]');
    const issue=target.closest('[data-mep-finding]');
    const handle = vertex ? Number(vertex.dataset.mepVertex) : null;
    const inspection = !tool && (d?.dataset.mepCandidate ? {type:'device',id:d.dataset.mepDevice} :
      r?.dataset.mepCandidate ? {type:'run',id:r.dataset.mepRun} : null);
    const drag={kind:'mep',sx:event.clientX,sy:event.clientY,position,moved:false,tool,
      deviceId:d?.dataset.mepDevice,runId:r?.dataset.mepRun,vertex:handle,inspection,
      issue:issue ? Number(issue.dataset.mepFinding) : null};
    if (!tool && !d && !r && !issue){
      // Use the floor-plan pan gesture even in MEP mode without selecting furniture.
      return {kind:'pan',sx:event.clientX,sy:event.clientY,x0:App.store.view.x0,y0:App.store.view.y0,
        room:placement.roomAt(plan(), position.x,position.y)?.id,roomPoint:[position.x,position.y],moved:false};
    }
    const movedItem=drag.deviceId && allDevices().find(row=>row.id===drag.deviceId);
    if (movedItem) drag.offset={x:position.x-movedItem.x,y:position.y-movedItem.y};
    return drag;
  }

  function movePointer(drag,position,far){
    drag.position=position;
    drag.moved ||= far;
    if (!drag.moved || drag.tool || drag.inspection || isDraft()) return;
    if (drag.deviceId && !deviceById(drag.deviceId)?.furnitureId){
      const dot=world({x:position.x-drag.offset.x,y:position.y-drag.offset.y});
      dragPreview={...dot,deviceId:drag.deviceId};
    } else if (drag.vertex !== null && drag.runId){
      const node=runById(drag.runId)?.nodes[drag.vertex];
      if (node) dragPreview={...world(position),z:node.z,runId:drag.runId,index:drag.vertex};
    }
    renderOverlay();
  }

  function endPointer(drag,cancel){
    const dragEnd=dragPreview;
    dragPreview=null;
    if (cancel || !active() || !in2d() || isDraft()) { renderOverlay(); return; }
    const {deviceId,runId,vertex,tool:action,position,issue,inspection}=drag;
    if (inspection){
      if (!drag.moved) openProposalInspector(inspection);
      return;
    }
    if (action === 'manual' && !drag.moved){ appendManualPoint(position,deviceId); return; }
    if (catalog.devices[action] && !drag.moved){ placeAt(action,position.x,position.y); return; }
    if (issue !== null){ focusFinding(issue); return; }
    if (deviceId){
      resetProposalInspection();
      panelPage=null;
      if (dragEnd?.deviceId===deviceId) moveDevice(deviceId,dragEnd.x,dragEnd.y);
      else select('mep-device',deviceId,null,App.core.narrow());
    } else if (runId){
      resetProposalInspection();
      panelPage=null;
      const run=runById(runId);
      if (dragEnd?.runId===runId && run && vertex!==null) updateRun(run,item=>{
        item.nodes[vertex]={x:dragEnd.x,y:dragEnd.y,z:dragEnd.z};
      });
      select('mep-run',runId,vertex,App.core.narrow());
    }
    renderOverlay();
  }

  function key(event){
    if (event.ctrlKey || event.metaKey) return false;
    if (event.key === 'Escape' && (tool || connectionDrag)){
      event.preventDefault(); clearTool(); render(); return true;
    }
    if (event.key === 'Enter' && tool === 'manual' && !event.target.closest?.('button')){
      event.preventDefault(); return (finishRun(),true);
    }
    if (['Delete','Backspace'].includes(event.key)){
      const selected=selection();
      const device=selected?.kind==='mep-device' && deviceById(selected.id);
      const run=selected?.kind==='mep-run' && runById(selected.id);
      if (!device && !run) return false;
      event.preventDefault();
      if (device) removeDevice(device);
      else deleteRun(run);
      return true;
    }
    return false;
  }


  function deleteRun(run){
    App.store.ui.sel=null;
    mutate(data=>{
      data.runs=data.runs.filter(value=>value.id!==run.id);
      for (const other of data.runs){
        for (const end of ['from','to']){
          if (other[end]?.runId!==run.id) continue;
          delete other[end];
          other.pending=true;
          other.stale=true;
        }
      }
      data.nodes.forEach(node=>node.runIds=node.runIds.filter(runId=>runId!==run.id));
    });
  }

  function selectedPropertyData(){
    const current=selection();
    return {
      device:current?.kind==='mep-device' && deviceById(current.id),
      circuit:current?.kind==='mep-circuit' && circuitById(current.id),
      run:current?.kind==='mep-run' && runById(current.id),
    };
  }

  function enterInstruction(action){
    const next=tool===action ? null : action;
    proposal=null;
    resetProposalInspection();
    clearTool();
    tool=next;
    App.panel.closeDrawers();
    render();
  }

  async function focusFinding(index){
    const issue=findings()[index];
    if (!issue) return;
    if (!in2d()) await App.io.setView('2d');
    const at=findingPoint(issue);
    if (at && in2d()){
      const s=App.store.view.s;
      App.store.view.x0=at.x-App.core.svg.clientWidth/(2*s);
      App.store.view.y0=at.y-App.core.svg.clientHeight/(2*s);
      App.interact.applyView();
    }
    const device=issue.deviceIds?.find(id=>deviceById(id));
    const run=issue.runIds?.find(id=>runById(id));
    const circuit=issue.circuitIds?.find(id=>circuitById(id));
    if (device) select('mep-device',device);
    else if (run) select('mep-run',run);
    else if (circuit) select('mep-circuit',circuit);
  }

  function saveSite(form){
    if (!form.reportValidity()) return;
    const data=new FormData(form);
    mutate(mepData=>{
      const settings=mepData.settings;
      settings.supply.mainBreakerA=Number(data.get('mainBreakerA'));
      settings.ceilingVoidMode=data.get('ceilingVoidMode');
      settings.ceilingVoid=Number(data.get('ceilingVoid'));
      settings.floorScreed=Number(data.get('floorScreed'));
      settings.site={
        ...settings.site,
        panelConfirmed:data.has('panelConfirmed'),riserConfirmed:data.has('riserConfirmed'),
        supplyConfirmed:data.has('supplyConfirmed'),structureConfirmed:data.has('structureConfirmed'),
        reviewedBy:data.get('reviewedBy').trim(),reviewedAt:data.get('reviewedAt'),
      };
    });
    toast(tr('已保存现场条件。','Site conditions saved.'));
  }

  function setPending(command,target){
    const item=mep().pending.find(row=>row.id===target.dataset.mepId);
    const form=target.closest('form');
    if (!item || !form) return;
    const resolved=command==='resolve-pending';
    if (resolved && !form.reportValidity()) return;
    const reason=String(new FormData(form).get('reason') || '').trim();
    if (resolved && !reason) return;
    mutate(()=>{
      item.resolved=resolved;
      if (resolved){
        item.resolution=reason;
        item.confirmedAt=new Date().toISOString();
        if (mep().settings.site?.reviewedBy) item.confirmedBy=mep().settings.site.reviewedBy;
      } else {
        delete item.resolution;
        delete item.confirmedAt;
        delete item.confirmedBy;
      }
    });
  }

  function updateWaiver(command,target){
    const issue=findings()[Number(target.dataset.index)];
    const form=target.closest('form');
    if (!issue || !form || issue.severity !== 'warn' || issue.blocking) return;
    if (command==='save-waiver' && !form.reportValidity()) return;
    const reason=String(new FormData(form).get('reason') || '').trim();
    if (command==='save-waiver' && !reason) return;
    const key=findingKey(issue);
    mutate(data=>{
      const old=data.settings.waivers || [];
      data.settings.waivers=old.filter(item=>item.key!==key || item.code!==issue.code);
      if (command==='save-waiver') data.settings.waivers.push({code:issue.code,key,reason});
    });
  }

  const csvValue = value => {
    if (value == null) return '';
    if (typeof value === 'number') return Number.isFinite(value) ? String(rounded(value)) : '';
    const safe=String(value).replace(/^[=+\-@\t\r]/,"'$&");
    return '"' + safe.replaceAll('"','""') + '"';
  };
  const csv = rows => '\ufeff' + rows.map(row=>row.map(csvValue).join(',')).join('\r\n');
  function fileName(label,extension){
    const project = App.projects.getActiveProject?.();
    const scheme = project?.schemes?.find(item => item.id === App.projects.activeSchemeId)?.name;
    const base = [project?.name || plan().name || 'design',scheme].filter(Boolean).join(' · ');
    return base.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'-') + ' · ' + label + '.' + extension;
  }

  function exportPointList(){
    const rows = [[tr('点位编号','ID'),tr('名称','Name'),tr('系统','System'),tr('宿主与定位','Host and location'),
      'X mm','Y mm',tr('安装标高 mm','Mounting height mm'),tr('回路','Circuit'),tr('状态','Status')]];
    for (const device of allDevices()){
      rows.push([device.id,deviceLabel(device),systemLabel(device.system),readPointLabel(device),device.x,device.y,device.elevation,
        circuitById(device.circuitId)?.no,device.pending?tr('待现场确认','Site verification required'):tr('按图','From model')]);
    }
    App.io.download(fileName(tr('水电点位表','MEP devices'),'csv'),new Blob([csv(rows)],{type:'text/csv;charset=utf-8'}));
  }

  function exportMaterials(){
    const data=App.mepNetwork.takeoff(mep(),{plan:plan(), state:state()});
    const rows=[[tr('材料','Material'),tr('规格','Specification'),tr('工程量','Quantity'),tr('单位','Unit'),tr('口径','Basis')]];
    for (const row of data.materials) rows.push([row.name,row.spec,row.quantity,row.unit,row.estimated?tr('估算','Estimate'):tr('按图','From model')]);
    rows.push([], [tr('管段编号','Run ID'),tr('系统','System'),'Ø mm',tr('长度 m','Length m'),tr('状态','Status')]);
    for (const row of data.runs) rows.push([row.id,systemLabel(row.system),row.diameter,row.lengthM,row.pending?tr('待复核','Review required'):'']);
    rows.push([], [tr('回路','Circuit'),tr('用途','Use'),tr('负荷 W','Load W'),tr('计算电流 A','Current A'),tr('点位数','Devices'),tr('管线 m','Run length m')]);
    for (const row of data.circuits) rows.push([row.no,row.name,row.loadW,row.currentA,row.deviceCount,row.lengthM]);
    if (mep().pending.length) rows.push([], [tr('现场待确认','Site verification')], ...mep().pending
      .map(item=>[item.message,item.resolved?tr('已确认','Verified'):tr('待现场确认','Pending')]));
    App.io.download(fileName(tr('水电工程量','MEP quantities'),'csv'),new Blob([csv(rows)],{type:'text/csv;charset=utf-8'}));
  }

  async function renderPngPreviews(list,snap){
    const root=$('#mepPreviews');
    if (!root) return;
    root.replaceChildren();
    for (const sheet of list){
      if (App.store.snap() !== snap || !root.isConnected) return;
      const objectUrl=URL.createObjectURL(new Blob([sheet.svg],{type:'image/svg+xml;charset=utf-8'}));
      try {
        const image=new Image();
        image.src=objectUrl;
        await image.decode();
        const width=1600, height=Math.max(1, Math.round(width*image.height/image.width));
        const canvas=document.createElement('canvas');
        canvas.width=width;canvas.height=height;
        canvas.getContext('2d').drawImage(image,0,0,width,height);
        const preview=document.createElement('img');
        const imageSrc=canvas.toDataURL('image/png');
        preview.src=imageSrc;
        preview.alt=sheet.title;
        preview.style.width='100%';
        const item=document.createElement('div');
        item.className='mep-card';
        const caption=document.createElement('div');
        caption.textContent=sheet.title;
        const save=document.createElement('button');
        save.className='btn';
        save.type='button';
        save.textContent=tr('下载 PNG','Download PNG');
        save.onclick=()=>App.io.download(fileName(sheet.id,'png'),App.io.dataURLBlob(imageSrc));
        item.append(caption,preview,save);
        root.append(item);
      } finally { URL.revokeObjectURL(objectUrl); }
    }
  }

  async function exportSheet(format,form){
    if (isDraft() || !canExport()) return;
    const data=form ? new FormData(form) : null;
    const sheets=data ? data.getAll('sheet') : ['points'];
    if (!sheets.length){toast(tr('请选择要导出的图纸。','Choose at least one sheet.'));return;}
    const stage=data?.get('stage') || 'draft';
    const scale=Number(data?.get('scale')) || undefined;
    const target=App.store.snap(), scene=App.projects.activeSceneKey;
    const feedback=$('#mepOutputFeedback');
    if (feedback) feedback.replaceChildren();
    const {furniture,ceiling,rooms,demolished,mep}=state();
    toast(tr('正在生成水电图纸…','Generating MEP drawings…'));
    try {
      const result=await fetch(App.core.studioPath('/api/export/dwg'),{
        method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(30_000),
        body:JSON.stringify({plan:plan(),state:{furniture,ceiling,rooms,demolished,mep},
          scope:'mep',stage,format,sheets,scale}),
      });
      if (!result.ok){
        const body=await result.json().catch(()=>null);
        if (feedback?.isConnected && body?.findings?.length && target===App.store.snap() && scene===App.projects.activeSceneKey){
          const list=document.createElement('ul');
          list.className='mep-note';
          for (const item of body.findings.slice(0,10)){
            const row=document.createElement('li');
            row.textContent=item.message || item.title;
            list.append(row);
          }
          feedback.append(list);
        }
        throw new Error(body?.findings?.[0]?.message || body?.error || tr('水电图纸导出失败。','MEP export failed.'));
      }
      if (scene!==App.projects.activeSceneKey || target!==App.store.snap()){
        toast(tr('方案已修改，请用当前方案重新导出。','The design changed. Export the current design again.'));
        return;
      }
      if (format==='preview') await renderPngPreviews((await result.json()).sheets,target);
      else {
        const sketch=sheets.length===1 && sheets[0]==='points';
        const label=sketch?tr('水电点位草图','MEP device sketch'):stage==='draft'?tr('水电图纸草案','Draft MEP sheets'):tr('水电施工图','MEP construction drawings');
        App.io.download(fileName(label,format),await result.blob());
        toast(tr('水电图纸开始下载。','MEP drawings are downloading.'));
      }
    } catch(error){ toast(error.message); }
  }

  function onAction(event){
    const target = event.target.closest('button');
    if (!target || target.disabled) return;
    const {mepKind,mepAction,mepSelect,mepId} = target.dataset;
    if (mepKind){
      if (event.detail && target === suppressConnectionClick) return;
      if (canPlace()) enterInstruction(mepKind);
      return;
    }
    if (mepSelect){
      resetProposalInspection();
      panelPage=null;
      select(mepSelect,mepId,null,App.core.narrow());
      return;
    }
    if (!mepAction) return;
    const {device,run,circuit}=selectedPropertyData();
    switch(mepAction){
      case 'suggest': generate('circuits'); break;
      case 'route': generate('routes'); break;
      case 'show-runs':
        sync3DSystem('runs',true);
        App.view3d?.setLayerVisible('mepRuns',true);
        break;
      case 'manual': enterInstruction('manual'); break;
      case 'finish-run': finishRun(); break;
      case 'cancel-tool': clearTool();render();break;
      case 'open-proposal': openProposalInspector();break;
      case 'focus-proposed-circuits':
        App.panel.drawer('lib',true);
        $('#mepCircuitList').querySelector('button')?.focus();
        break;
      case 'apply-proposal': applyProposal();break;
      case 'discard-proposal': discardProposal();render();break;
      case 'open-connections': openConnections();break;
      case 'open-lighting-panel':
        if (deviceById(mepId)){
          resetProposalInspection();
          panelPage=null;
          select('mep-device',mepId,null,true);
        }
        break;
      case 'add-reference-board-ports':
        if (device?.kind === 'panel' && !hasPowerTerminal(device)) mutate(()=>{
          const existing=model.ports(device);
          const used=new Set(existing.map(port=>port.id));
          const defaults=catalog.devices.panel.ports.filter(port=>!existing.some(item=>item.medium===port.medium)).map(port=>{
            let id=port.id;
            for (let suffix=2;used.has(id);suffix++) id=port.id+'-'+suffix;
            used.add(id);
            return {...port,id,confirmed:false};
          });
          device.ports=[...existing,...defaults];
          device.pending=true;
        });
        break;
      case 'open-output':
      case 'open-site':
        resetProposalInspection();
        panelPage=mepAction==='open-output'?'output':'site';
        App.assistant.chatPane('props');
        App.panel.drawer('panel',true);
        renderInspector();
        break;
      case 'close-page':
        if (panelPage === 'proposal') resetProposalInspection();
        else panelPage=null;
        renderInspector();
        break;
      case 'export-points': exportSheet('dxf');break;
      case 'export-sheet': exportSheet(target.dataset.format,target.closest('form'));break;
      case 'export-csv': exportPointList();break;
      case 'export-materials': exportMaterials();break;
      case 'save-site': saveSite(target.closest('form'));break;
      case 'open-linked': {
        const lamp=App.store.getF(deviceById(mepId)?.furnitureId);
        if (lamp) App.ceilingEditor.open(lamp.ceiling?.roomId,'fixture',lamp.id);
        break;
      }
      case 'delete-device': {
        const device=deviceById(mepId); if (device) removeDevice(device);break;
      }
      case 'review-circuit':
        if (circuit && !proposal) mutate(()=>{ delete circuit.stale; });
        break;
      case 'delete-circuit':
        App.store.ui.sel=null;
        App.view3d?.setMepCircuit(null);
        mutate(data=>{
          data.circuits=data.circuits.filter(circuit=>circuit.id!==mepId);
          data.runs=data.runs.filter(run=>run.circuitId!==mepId);
        });
        break;
      case 'delete-run': if (run) deleteRun(run);break;
      case 'review-run': if (run) reviewRun(run);break;
      case 'add-conductor': {
        const circuit=run && circuitById(run.circuitId);
        if (!circuit?.cable) break;
        updateRun(run,item=>{
          item.conductors.push({id:id('mw'),circuitId:circuit.id,role:'L',section:circuit.cable.section,
            ...(circuit.cable.outerDiameter ? {outerDiameter:circuit.cable.outerDiameter} : {})});
        });
        break;
      }
      case 'delete-conductor': if (run) updateRun(run,item=>{ item.conductors.splice(Number(target.dataset.index),1); });break;
      case 'insert-bend': if (run) updateRun(run,item=>{
        const index=Math.max(0,Math.min(selectedVertex ?? 0,item.nodes.length-2));
        const a=item.nodes[index],b=item.nodes[index+1];
        item.nodes.splice(index+1,0,{x:(a.x+b.x)/2,y:(a.y+b.y)/2,z:(a.z+b.z)/2});
        selectedVertex=index+1;
      });break;
      case 'delete-bend': if (run) updateRun(run,item=>{
        const index=selectedVertex ?? 1;
        if (item.nodes.length>2 && (!item.from || index>0) && (!item.to || index<item.nodes.length-1)){
          item.nodes.splice(index,1);selectedVertex=null;
        }
      });break;
      case 'focus-finding': focusFinding(Number(target.dataset.index));break;
      case 'save-waiver': case 'remove-waiver': updateWaiver(mepAction,target);break;
      case 'resolve-pending': case 'reopen-pending': setPending(mepAction,target);break;
    }
  }

  function onInspectorChange(event){
    const field=event.target;
    if (isDraft() || !field.reportValidity()) return;
    if (field.id === 'mepProposalItem'){
      const item = proposalItems(routePreview()).find(row => row.key === field.value);
      if (item) openProposalInspector(item);
      return;
    }
    const {device,circuit,run}=selectedPropertyData();
    const entryValue=field.type==='checkbox' ? field.checked :
      field.type==='number' && field.value!=='' ? field.valueAsNumber : field.value;
    if (field.dataset.deviceField && device){
      const requiredNumber=['x','y','elevation','along','rot'].includes(field.dataset.deviceField);
      if (requiredNumber && !Number.isFinite(entryValue)){renderInspector();return;}
      updateDevice(device,field.dataset.deviceField,entryValue);
    } else if (field.dataset.portElevation && device){
      const current=allDevices().find(row=>row.id===device.id);
      if (!current) return;
      mutate(()=>{
        device.ports=model.ports(device).map(port=>port.id===field.dataset.portElevation
          ? {...port, ...(entryValue==='' ? {confirmed:false} : {z:entryValue-current.elevation,confirmed:true})} : port);
      });
    } else if (field.dataset.control && device){
      mutate(()=>{
        const old=(device.controls || []).filter(value=>value!==field.dataset.control);
        device.controls=entryValue?[...old,field.dataset.control]:old;
        const opposite=deviceById(device.pairedSwitchId);
        if (opposite?.pairedSwitchId===device.id) opposite.controls=[...device.controls];
      });
    } else if (field.dataset.circuitField && circuit){
      if (field.required && entryValue===''){renderInspector();return;}
      updateCircuit(circuit,field.dataset.circuitField,entryValue);
    } else if (field.dataset.runField && run){
      const key=field.dataset.runField;
      if ((key==='diameter' || key.startsWith('node.')) && !Number.isFinite(entryValue)){renderInspector();return;}
      updateRun(run,item=>{
        if (key.startsWith('node.')){
          const index=Number($('#mepVertexIndex').value);
          if ((index===0 && item.from) || (index===item.nodes.length-1 && item.to)) return;
          item.nodes[index][key.split('.')[1]]=entryValue;
          selectedVertex=index;
        } else if (key.startsWith('wire.')){
          const [,index,property]=key.split('.');
          const wire=item.conductors[Number(index)];
          if (!wire) return;
          if (entryValue==='') delete wire[property];
          else wire[property]=entryValue;
        } else if (entryValue==='') delete item[key];
        else item[key]=entryValue;
      });
    } else if (field.id==='mepVertexIndex' && run){
      selectedVertex=Number(entryValue);renderInspector();renderOverlay();
    } else if (field.id==='mepRoomType' && selection()?.kind==='room'){
      const index=plan().rooms.findIndex(room=>room.id===selection().id);
      if (index<0) return;
      const result=App.io.studio.applyOps([{op:'editScene',changes:[{
        action:entryValue?'add':'remove',path:['plan','rooms',index,'type'],...(entryValue?{value:entryValue}:{}),
      }]}]);
      if (result.errors.length) toast(result.errors[0]);
    }
  }

  $('#toolbarMepDevices').onclick = () => {
    App.panel.drawer('lib', true);
    $('#mepDeviceSearch').focus();
  };
  $('#toolbarMepConnections').onclick = openConnections;
  $('#toolbarMepRun').onclick = () => $('#mepDrawRun').click();
  if ($('#toolbarGenerateRoutes')) $('#toolbarGenerateRoutes').onclick = () => generate('routes');
  $('#toolbarMepChecks').onclick = () => {
    showChecks();
    if (!App.core.narrow()) App.panel.drawer('panel', true);
  };
  $('#mepDeviceSearch').oninput=renderCatalog;
  $('#mepConnectionCatalog').addEventListener('pointerdown',startConnectionDrag);
  addEventListener('pointermove',moveConnectionDrag);
  addEventListener('pointerup',finishConnectionDrag);
  addEventListener('pointercancel',finishConnectionDrag);
  addEventListener('blur',clearConnectionDrag);
  $('#mepLibrary').addEventListener('click',onAction);
  $('#mepInspector').addEventListener('click',onAction);
  $('#mepChecks').addEventListener('click',onAction);
  $('#mepInspector').addEventListener('change',onInspectorChange);
  for (const selector of ['#mepInspector','#mepChecks']) $(selector).addEventListener('submit',event=>event.preventDefault());
  $('#mepLibrary').addEventListener('change',event=>{
    const field=event.target;
    if (field.id==='mepManualSystem'){
      manualSystem=field.value;
      points=[];
      manualStart=null;
      render();
      return;
    }
    const system=field.dataset.mepFilter;
    if (!Object.hasOwn(filters,system)) return;
    if (system==='runs'){
      if (in2d()) sync3DSystem('runs',field.checked);
      else App.view3d?.setLayerVisible('mepRuns',field.checked);
      return;
    }
    if (system !== 'findings' && App.view3d) App.view3d.setMepSystem(system,field.checked);
    else sync3DSystem(system,field.checked);
  });

  function sync3DSystem(system,visible){
    if (!Object.hasOwn(filters,system)) return;
    filters[system]=visible;
    const field=$('#mepFilters').querySelector('[data-mep-filter="'+system+'"]');
    if (field) field.checked=visible;
    if (active()){
      if (system==='runs') renderRouteStatus();
      renderOverlay();
    }
  }

  App.mepEditor={active,enterWorkspace,open,close,render,renderOverlay,renderInspector,syncPane,showChecks,routePreview,
    startPointer,movePointer,endPointer,key,placeAt,moveDevice,select,sync3DSystem,runsVisible:()=>filters.runs,
    systemVisible:system=>filters[system] ?? true};
})();
