/* 首次使用引导与项目起点。 */
(() => {
  'use strict';
  const App = globalThis.App;
  const {$, tr} = App.core;
  const TOUR_KEY = 'interior-tour-v1';
  const guest = App.core.PUBLIC_ACCESS === 'guest';
  const app = $('.app');
  const compact = () => matchMedia('(max-width:760px)').matches;
  const tourEls = {
    wrap: $('#tour'), hole: $('#tourHole'), card: $('#tourCard'),
    title: $('#tourTitle'), body: $('#tourBody'), status: $('#tourDots'),
    choices: $('#tourChoices'), sample: $('#tourSample'), importPlan: $('#tourImport'), manual: $('#tourManual'),
    skip: $('#tourSkip'), prev: $('#tourPrev'),
    next: $('#tourNext'), hint: $('#tourHint'),
  };
  let steps = [], index = 0, open = false, previousFocus, previousInert = false;

  function buildSteps(){
    const touch = App.core.COARSE || compact();
    const exportMenu = compact() ? tr('更多 → 文件', 'More → File') : tr('文件', 'File');
    const print = $('#exportPrint') ? tr('，也可以打印平面图或保存 PDF', ', or print the floor plan or save it as PDF') : '';
    return [
      {
        target: () => '#projectToggle',
        title: tr('选择一个项目起点', 'Choose how to start'),
        body: touch
          ? tr('打开示例、导入户型，或手动建一个房间。在「工具」里点家具就能添加，双指可以缩放平面图。',
               'Open the sample, import a plan, or build a room. In Tools, tap furniture to add it, and pinch to zoom the plan.')
          : tr('打开示例、导入户型，或手动建一个房间。在「布局」中点击家具可添加，也可以拖到平面图上。',
               'Open the sample, import a plan, or build a room. In Layout, click furniture to add it or drag it onto the plan.'),
      },
      {
        target: () => '#viewSeg',
        title: tr('切换到 3D 看空间', 'See the space in 3D'),
        body: touch
          ? tr('点「3D」查看全屋。单指转动视角，双指缩放。点「漫游」走进房间，点「精细预览」看光影和材质纹理，点「2D」继续编辑平面图。',
               'Tap 3D to see the home. Drag with one finger to orbit, pinch to zoom, or use Walk to look around inside. Fine preview shows lighting and material textures. Tap 2D to resume editing.')
          : tr('点「3D」切换视图。鸟瞰能看全屋，漫游能从室内看，「精细预览」显示光影和材质纹理。点「2D」回到平面图继续编辑。',
               'Click 3D to switch views. Orbit shows the whole home, Walk lets you explore from inside, and Fine preview shows lighting and material textures. Click 2D to keep editing the plan.'),
      },
      {
        target: () => compact() ? '#toolbarMore' : '#toolbarOptions > .menu summary',
        title: tr('保存并带走方案', 'Save and take your design with you'),
        body: tr('编辑后会在当前浏览器自动保存，可在顶部查看保存状态。到「' + exportMenu + '」把图片发给家人、备份完整项目' + print + '。',
                 'Edits autosave in this browser. Check the save status at the top. Use ' + exportMenu + ' to share an image or back up the full project' + print + '.'),
      },
    ];
  }

  function placeCard(){
    const target = $(steps[index].target());
    const rect = target?.getClientRects().length ? target.getBoundingClientRect() : null;
    const visible = rect && rect.width > 4 && rect.height > 4 &&
      rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight &&
      getComputedStyle(target).visibility === 'visible';
    tourEls.hole.hidden = !visible;
    if (visible){
      const padding = 8;
      tourEls.hole.style.left = (rect.left - padding) + 'px';
      tourEls.hole.style.top = (rect.top - padding) + 'px';
      tourEls.hole.style.width = (rect.width + padding * 2) + 'px';
      tourEls.hole.style.height = (rect.height + padding * 2) + 'px';
    }
    const width = Math.min(400, innerWidth - 24);
    tourEls.card.style.width = width + 'px';
    const height = tourEls.card.offsetHeight;
    const left = visible ? rect.left + (rect.width - width) / 2 : (innerWidth - width) / 2;
    const top = !visible ? (innerHeight - height) / 2
      : rect.bottom + 14 + height <= innerHeight - 12 ? rect.bottom + 14 : rect.top - height - 14;
    tourEls.card.style.left = Math.round(Math.max(12, Math.min(left, innerWidth - width - 12))) + 'px';
    tourEls.card.style.top = Math.round(Math.max(12, top)) + 'px';
  }

  function render(){
    const step = steps[index];
    tourEls.title.textContent = step.title;
    tourEls.body.textContent = step.body;
    tourEls.status.textContent = tr('第 ' + (index + 1) + ' 步，共 ' + steps.length + ' 步',
      'Step ' + (index + 1) + ' of ' + steps.length);
    if (tourEls.choices) tourEls.choices.hidden = index !== 0;
    if (tourEls.sample) tourEls.sample.textContent = tr('125-C 示例', '125-C sample');
    if (tourEls.importPlan) tourEls.importPlan.textContent = tr('导入我的户型', 'Import my floor plan');
    if (tourEls.manual) tourEls.manual.textContent = tr('手动建房间', 'Build a room');
    tourEls.prev.style.visibility = index ? 'visible' : 'hidden';
    if (!index && document.activeElement === tourEls.prev) tourEls.next.focus();
    tourEls.next.textContent = index === steps.length - 1 ? tr('开始使用', 'Get started') : tr('下一步', 'Next');
    tourEls.prev.textContent = tr('上一步', 'Back');
    tourEls.skip.textContent = tr('跳过', 'Skip');
    tourEls.hint.hidden = App.core.COARSE;
    tourEls.hint.textContent = tr('← → 切换 · Esc 退出', '← → to move · Esc to exit');
    placeCard();
  }

  function move(direction){
    const next = index + direction;
    if (next < 0) return;
    if (next >= steps.length) return closeTour();
    index = next;
    render();
  }

  function handleKey(event){
    if (event.key === 'Tab'){
      const buttons = index ? [tourEls.skip, tourEls.prev, tourEls.next]
        : [tourEls.sample, tourEls.importPlan, tourEls.manual, tourEls.skip, tourEls.next].filter(Boolean);
      const focused = buttons.indexOf(document.activeElement);
      const from = focused < 0 ? (event.shiftKey ? 0 : -1) : focused;
      const next = (from + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
      event.preventDefault();
      buttons[next].focus();
      return;
    }
    if (['Escape', 'ArrowLeft', 'ArrowRight'].includes(event.key)){
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') closeTour();
      else move(event.key === 'ArrowRight' ? 1 : -1);
    }
  }

  function startTour(){
    if (open) return;
    previousFocus = document.activeElement;
    previousInert = app.inert;
    App.core.setToolbarOptions(false);
    App.core.closeToolbarPopovers();
    steps = buildSteps();
    index = 0;
    open = true;
    app.inert = true;
    tourEls.wrap.classList.add('on');
    render();
    tourEls.next.focus({preventScroll:true});
    document.addEventListener('keydown', handleKey, true);
    addEventListener('resize', placeCard);
  }

  function closeTour(){
    if (!open) return;
    open = false;
    try { localStorage.setItem(TOUR_KEY, '1'); } catch(e) {}
    tourEls.wrap.classList.remove('on');
    app.inert = previousInert;
    const fallback = previousFocus?.closest('#toolbarOptions') ? $('#toolbarMore') : $('#projectToggle');
    const returnTarget = previousFocus !== document.body && previousFocus?.getClientRects().length
      ? previousFocus : fallback;
    returnTarget?.focus({preventScroll:true});
    document.removeEventListener('keydown', handleKey, true);
    removeEventListener('resize', placeCard);
  }

  tourEls.status.setAttribute('role', 'status');
  tourEls.next.onclick = () => move(1);
  tourEls.prev.onclick = () => move(-1);
  tourEls.skip.onclick = closeTour;
  $('#tourStart').onclick = startTour;
  for (const [button, action] of [
    [tourEls.sample, () => $('#load125c').click()],
    [tourEls.importPlan, () => App.roomStart.chooseImport()],
    [tourEls.manual, () => App.roomStart.startRoom()],
  ]){
    if (button) button.onclick = () => {
      closeTour();
      action();
    };
  }

  const sample = $('#projectSample');
  if (sample) sample.onclick = () => {
    $('#projectClose').click();
    $('#load125c').click();
  };
  const signIn = $('#projectImportSignIn');
  if (signIn && guest){
    signIn.href = App.core.studioPath('/auth/login');
    signIn.hidden = false;
  }

  function alreadySeen(){
    try { return localStorage.getItem(TOUR_KEY) === '1'; } catch(e){ return false; }
  }
  if (!alreadySeen() && window.top === window.self){
    setTimeout(() => {
      if (!document.documentElement.dataset.studioInteracted && !open &&
          !document.querySelector('dialog[open], #impDlg.on, #lightbox.on')) startTour();
    }, 650);
  }

  App.tour.tourRelang = () => {
    if (!open) return;
    steps = buildSteps();
    render();
  };
})();
