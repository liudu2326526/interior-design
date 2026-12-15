/* Placement roles are independent of the library's room categories. */
(() => {
  'use strict';
  const App = globalThis.App;
  const hosts = new Set(['table','roundtable','coffeetable','sidetable','desk','counter','island',
    'tvstand','cabinet','shoecab','nightstand','dresser']);
  const wallFixtures = new Set(['acwall','waterheater','wallart','walllamp']);
  const labels = {
    prop:['可放在台面','Fits on a support surface'],
    bay:['可放在飘窗台','Fits on a bay sill'],
    host:['可承托物品','Can support items'],
    tv:['可放在台面或挂墙','Surface or wall placement'],
    wall:['墙面安装','Wall mount'],
    ceiling:['顶面安装','Ceiling mount'],
    opening:['门窗洞口','Wall opening'],
    fitted:['台面嵌装','Countertop fitting'],
    floor:['落地摆放','Floor placement'],
    window:['挂在窗前','Hangs at a window'],
  };

  function classify(item){
    const model = App.openFurnitureModels?.get(item?.modelId);
    const type = item?.type;
    let mode = 'floor';
    if (model?.opening) mode = 'opening';
    else if (model?.ceilingMount || App.ceilingFurniture?.is(item)) mode = 'ceiling';
    else if (type === 'tv' && model?.surfacePlacement !== 'none') mode = 'tv';
    else if (wallFixtures.has(type) || type === 'tv') mode = 'wall';
    else if (type === 'baycushion') mode = 'bay';
    else if (type === 'drape') mode = 'window';
    else if (type === 'tablelamp' && !model) mode = 'prop';
    else if (type === 'stove' || type === 'ksink') mode = 'fitted';
    else if (model?.surfacePlacement === 'host' || !model && hosts.has(type)) mode = 'host';
    else if (model?.surfacePlacement === 'prop') mode = 'prop';
    return {mode,canRest:mode === 'prop' || mode === 'tv' || mode === 'bay',canSupport:mode === 'host',shape:model?.surfaceShape};
  }

  App.surfaceRules = {classify,label:mode => App.core.tr(...labels[mode])};
})();
