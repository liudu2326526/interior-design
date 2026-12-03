/* Load classic 3D scripts on demand, including when the editor runs from file://. */
(() => {
  'use strict';

  const App = globalThis.App;
  const {models, engine} = document.currentScript.dataset;
  let loading = null;

  function installImportMap(){
    if (document.querySelector('script[type="importmap"]')) return;
    const source = document.getElementById('studio3dImports');
    if (!source) throw new Error('3D import configuration is missing');
    // Modules served over HTTP use the bundled Three.js release. Chromium blocks
    // local ES modules from file://, so keep the existing online entry for that case.
    const cdn = 'https://cdn.jsdelivr.net/npm/three@0.160.0/';
    const map = location.protocol === 'file:' ? {imports:{
      three:cdn + 'build/three.module.js',
      'three/addons/':cdn + 'examples/jsm/',
    }} : JSON.parse(source.textContent);
    const registered = document.createElement('script');
    registered.type = 'importmap';
    registered.textContent = JSON.stringify(map);
    document.head.append(registered);
  }

  function loadScript(url){
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.dataset.studioOptional = 'true';
      const finish = error => {
        clearTimeout(timer);
        script.onload = script.onerror = null;
        script.remove();
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => finish(new Error('3D script request timed out')), 12000);
      script.onload = () => finish();
      script.onerror = () => finish(new Error('Could not load a 3D script'));
      script.src = url;
      document.head.append(script);
    });
  }

  App.loadView3d = function(){
    if (App.view3d) return Promise.resolve(App.view3d);
    if (!loading){
      loading = Promise.resolve().then(() => {
        installImportMap();
        return Promise.allSettled([
          App.view3dModels.create ? undefined : loadScript(models),
          App.initializeView3d ? undefined : loadScript(engine),
        ]);
      }).then(results => {
        const failed = results.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
        if (!App.view3dModels.create || !App.initializeView3d) throw new Error('3D scripts did not initialize');
        return App.initializeView3d();
      }).finally(() => { loading = null; });
    }
    return loading;
  };
})();
