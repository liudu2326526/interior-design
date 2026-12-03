/* Keep a backup and reload available if an editor script fails. */
(() => {
  'use strict';

  const scriptDirectory = new URL('./', document.currentScript.src);
  let reported = false;
  const translate = (zh, en) => globalThis.App?.core?.tr?.(zh, en)
    ?? (document.documentElement.lang.startsWith('en') ? en : zh);

  function isEditorScript(src){
    if (!src) return false;
    try {
      const url = new URL(src, document.baseURI);
      return url.protocol === scriptDirectory.protocol && url.origin === scriptDirectory.origin &&
        url.pathname.startsWith(scriptDirectory.pathname) && url.pathname.endsWith('.js');
    } catch {
      return false;
    }
  }

  function backup(){
    const App = globalThis.App;
    try {
      const current = App?.io?.studio?.projectJSON();
      if (current?.plan?.rooms) return current;
    } catch { /* Fall back to the last browser snapshot. */ }
    const suffix = document.querySelector('meta[name="studio-public-access"]')?.content === 'guest' ? '-guest' : '';
    const saved = JSON.parse(localStorage.getItem('interior-state-v1' + suffix));
    const {projectCache, ...state} = saved || {};
    const plan = projectCache?.plan ?? JSON.parse(localStorage.getItem('interior-plan-v1' + suffix));
    if (!Array.isArray(plan?.rooms) || !Array.isArray(state?.furniture)) throw new Error('No readable snapshot');
    return {version:2, plan, state};
  }

  function backupFile(){
    const blob = new Blob([JSON.stringify(backup(), null, 2)], {type:'application/json'});
    const href = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement('a'), {href, download:'interior-design-recovery.json'});
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  function action(label, handler){
    const button = document.createElement('button');
    button.className = 'btn';
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', handler);
    return button;
  }

  function showRecovery(){
    const banner = document.createElement('section');
    banner.className = 'studio-recovery';
    banner.setAttribute('aria-label', translate('编辑器恢复', 'Editor recovery'));
    const message = document.createElement('p');
    message.setAttribute('role', 'alert');
    message.textContent = translate('编辑器遇到问题。你可以先备份当前方案，再尝试重新加载。',
      'The editor encountered a problem. Back up the current design before trying a reload.');
    const actions = document.createElement('div');
    actions.setAttribute('role', 'group');
    actions.append(
      action(translate('备份当前方案', 'Back up design'), () => {
        try {
          backupFile();
          message.textContent = translate('已下载方案备份，可以尝试重新加载。',
            'The backup has downloaded. You can try reloading now.');
        } catch {
          message.textContent = translate('暂时无法读取当前方案。重新加载后可尝试打开上次保存的项目。',
            'The current design could not be read. Reload to try opening the last saved project.');
        }
      }),
      action(translate('重新加载', 'Reload editor'), () => location.reload()),
      action(translate('关闭提示', 'Dismiss'), () => { banner.remove(); reported = false; }),
    );
    banner.append(message, actions);
    document.body.append(banner);
  }

  function report(){
    if (reported) return;
    reported = true;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showRecovery, {once:true});
    else showRecovery();
  }

  window.addEventListener('error', event => {
    const target = event.target;
    if (isEditorScript(event.filename) ||
        (target instanceof HTMLScriptElement && target.dataset.studioOptional !== 'true' && isEditorScript(target.src))) report();
  }, true);
  window.addEventListener('unhandledrejection', event => {
    const stack = event.reason?.stack;
    if (typeof stack === 'string' && stack.includes(scriptDirectory.href)) report();
  });
})();
