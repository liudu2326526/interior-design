/* 不依赖识别服务的房间起点，以及导入方式选择。 */
(() => {
  'use strict';
  const App = globalThis.App;
  const {$, tr, esc} = App.core;
  const MIN_MM = 500, MAX_MM = 50000, WALL_MM = 240;
  const dialog = document.createElement('dialog');
  dialog.className = 'scheme-dialog room-start-dialog';
  dialog.id = 'roomStartDialog';
  dialog.setAttribute('aria-labelledby', 'roomStartTitle');
  document.body.append(dialog);

  function shell(title, content){
    dialog.innerHTML = '<div class="scheme-dialog-head"><h2 id="roomStartTitle">' + esc(title) + '</h2>' +
      '<button class="btn scheme-dialog-close" data-room-start-close type="button" aria-label="' + esc(tr('关闭','Close')) +
      '">×</button></div>' + content;
    dialog.querySelector('[data-room-start-close]').onclick = () => dialog.close();
    dialog.showModal();
  }

  function toMillimetres(value){
    const match = /^(\d+(?:[.,]\d+)?|[.,]\d+)\s*(mm|毫米|m|米)?$/i.exec(value.trim());
    if (!match) return null;
    const magnitude = Number(match[1].replace(',', '.'));
    const millimetres = /^(mm|毫米)$/i.test(match[2] || '') ? magnitude : magnitude * 1000;
    if (!Number.isFinite(millimetres) || millimetres < MIN_MM || millimetres > MAX_MM) return null;
    return Math.round(millimetres);
  }

  function roomProject(name, width, depth){
    const id = 'room1';
    const mat = App.plan.FALLBACK_PLAN.rooms[0].mat;
    const walls = [
      [0,-WALL_MM,width+WALL_MM,0,'e'], [width,0,width+WALL_MM,depth,'e'],
      [0,depth,width+WALL_MM,depth+WALL_MM,'e'], [-WALL_MM,0,0,depth,'e'],
    ];
    const poly = [[0,0],[width,0],[width,depth],[0,depth]];
    const room = {id,name,poly,mat,at:[width/2,depth/2]};
    const plan = {version:1,name,walls,rooms:[room],materials:App.plan.FALLBACK_PLAN.materials};
    return {plan,state:{furniture:[],rooms:{[id]:{name,mat,nameCustomized:true}}}};
  }

  function startRoom(){
    if (dialog.open) return;
    const field = (name, label, attributes) => '<label class="room-start-field">' +
      '<span>' + esc(label) + '</span><input id="' + name + '" ' + attributes + '></label>';
    const required = ' required ';
    shell(tr('手动建房间', 'Build a room'),
      '<form id="roomStartForm" class="room-start-body" novalidate aria-describedby="roomStartHint">' +
      '<p id="roomStartHint">' + esc(tr('新建一个矩形房间。填写室内净宽和净深，例如 4.5 或 4500 mm。可填 0.5–50 米。',
        'Create a rectangular room. Enter the interior width and depth, for example 4.5 or 4500 mm. Use 0.5–50 m.')) + '</p>' +
      field('roomStartName',tr('房间名称','Room name'),'maxlength="60" autocomplete="off" autofocus' + required) +
      '<div class="room-start-dimensions">' +
      field('roomStartWidth',tr('净宽（米）','Interior width (m)'),'inputmode="decimal" autocomplete="off"' + required) +
      field('roomStartDepth',tr('净深（米）','Interior depth (m)'),'inputmode="decimal" autocomplete="off"' + required) +
      '</div><p class="room-start-error" id="roomStartError" role="alert"></p>' +
      '<div class="scheme-confirm-actions"><button class="btn" id="roomStartCancel" type="button">' +
      esc(tr('取消','Cancel')) + '</button><button class="btn primary" type="submit">' +
      esc(tr('创建并打开','Create and open')) + '</button></div></form>');
    const form = $('#roomStartForm');
    const nameField = $('#roomStartName'), widthField = $('#roomStartWidth'), depthField = $('#roomStartDepth');
    const submit = form.querySelector('[type=submit]');
    const cancel = $('#roomStartCancel'), close = dialog.querySelector('[data-room-start-close]');
    let saving = false;
    function setError(message, field){
      $('#roomStartError').textContent = message;
      field?.setAttribute('aria-invalid','true');
      field?.focus();
    }
    form.oninput = event => {
      event.target.removeAttribute('aria-invalid');
      $('#roomStartError').textContent = '';
    };
    dialog.oncancel = event => { if (saving) event.preventDefault(); };
    cancel.onclick = () => dialog.close();
    form.onsubmit = async event => {
      event.preventDefault();
      if (saving) return;
      for (const input of [nameField,widthField,depthField]) input.removeAttribute('aria-invalid');
      const name = nameField.value.trim();
      const width = toMillimetres(widthField.value), depth = toMillimetres(depthField.value);
      if (!name) return setError(tr('请输入房间名称。','Enter a room name.'),nameField);
      if (width === null || depth === null){
        return setError(tr('请输入有效的尺寸，范围为 0.5–50 米。例如 4.5 或 4500 mm。',
          'Enter a size between 0.5 and 50 m, for example 4.5 or 4500 mm.'),width === null ? widthField : depthField);
      }
      saving = submit.disabled = cancel.disabled = close.disabled = true;
      try {
        if (!await App.projects.openNewProject(roomProject(name, width, depth))){
          setError(tr('项目创建失败，请重试。','The project could not be created. Please retry.'));
          return;
        }
        dialog.close();
        if (App.io.is3D()) await App.io.setView('2d');
        $('#layoutMode').click();
        App.interact.fitView();
      } catch(error){
        setError(tr('项目创建失败，请重试。','The project could not be created. Please retry.'));
      } finally {
        saving = submit.disabled = cancel.disabled = close.disabled = false;
      }
    };
  }

  function chooseImport(){
    if (dialog.open) return;
    dialog.oncancel = null;
    const http = /^https?:$/.test(location.protocol);
    const guest = App.core.PUBLIC_ACCESS === 'guest';
    const pickJson = '<button class="btn" id="roomStartImportJson" type="button">' +
      esc(tr('导入项目或设计 JSON','Import project or design JSON')) + '</button>';
    const pickDrawing = !http ? '' : guest
      ? '<a class="btn primary" href="' + esc(App.core.studioPath('/auth/login')) + '">' +
        esc(tr('登录后导入图纸','Sign in to import a drawing')) + '</a>'
      : '<button class="btn primary" id="roomStartImportAi" type="button">' +
        esc(tr('选择图纸','Choose a drawing')) + '</button>';
    const note = !http
      ? tr('本地打开时可导入 JSON。图片和 PDF 识别在联网编辑器中使用。','Local mode supports JSON import. Use the online editor to recognize images or PDFs.')
      : guest ? tr('可以直接导入已备份的 JSON。识别图片、PDF 或 CAD 需登录。',
        'You can import a backed-up JSON file directly. Sign in to recognize images, PDFs, or CAD drawings.')
      : tr('可用图片、PDF 或 CAD 开始识别，也可以导入已有的项目或设计 JSON。',
        'Use images, PDFs, or CAD drawings for recognition, or import an existing project or design JSON file.');
    shell(tr('导入我的户型','Import my floor plan'),
      '<div class="room-start-body"><p>' + esc(note) + '</p><div class="scheme-confirm-actions">' +
      pickJson + pickDrawing + '</div></div>');
    $('#roomStartImportJson').onclick = () => { dialog.close(); $('#importProj').click(); };
    const ai = $('#roomStartImportAi');
    if (ai) ai.onclick = () => { dialog.close(); App.importer.impOpen(); };
  }

  const projectManual = $('#projectManual');
  if (projectManual) projectManual.onclick = () => {
    $('#projectClose').click();
    startRoom();
  };
  App.roomStart = {startRoom, chooseImport};
})();
