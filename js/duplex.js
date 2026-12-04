/* A building keeps independent editable scenes on a shared millimetre grid. */
(() => {
  'use strict';
  const App = globalThis.App;
  const copy = value => App.core.deepCopy(value);
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);
  const point = (value, size) => Array.isArray(value) && value.length === size &&
    value.every(num => typeof num === 'number' && Number.isFinite(num) && Math.abs(num) <= 100_000_000);
  const name = (value, fallback) => typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : fallback;
  const unique = items => new Set(items.map(item => item.id)).size === items.length;
  let building = null, scope = 'building';

  function normalize(input, validateScene){
    if (input?.version !== 1 || !Array.isArray(input.floors) || input.floors.length < 2 ||
        input.floors.length > 12 || !Array.isArray(input.stairs) || input.stairs.length > 64) return null;
    const floors = [];
    for (const floor of input.floors){
      if (!identifier(floor?.id) || !Number.isFinite(floor.elevation) || Math.abs(floor.elevation) > 100_000 ||
          !Array.isArray(floor.voids) || floor.voids.length > 64 || (floor.state != null && !record(floor.state))) return null;
      const state = floor.state || {};
      const scene = validateScene ? validateScene({plan:floor.plan, state}) : App.plan.sanitizePlan(floor.plan);
      if (scene.ok === false || !scene.plan) return null;
      const voids = [];
      for (const opening of floor.voids){
        if (!identifier(opening?.id) || !Array.isArray(opening.poly) || opening.poly.length < 3 ||
            opening.poly.length > 200 || !opening.poly.every(vertex => point(vertex, 2))) return null;
        const poly = copy(opening.poly);
        const [originX, originY] = poly[0];
        if (poly.length > 3 && poly.at(-1)[0] === originX && poly.at(-1)[1] === originY) poly.pop();
        let area = 0;
        poly.forEach(([x, y], index) => {
          const [nx, ny] = poly[(index + 1) % poly.length];
          area += (x - originX) * (ny - originY) - (y - originY) * (nx - originX);
        });
        if (Math.abs(area) < 2 || new Set(poly.map(vertex => vertex.join(','))).size !== poly.length) return null;
        voids.push({id:opening.id, name:name(opening.name, App.core.tr('楼板开口', 'Slab opening')), poly});
      }
      if (!unique(voids)) return null;
      floors.push({
        id:floor.id, name:name(floor.name, scene.plan.name), elevation:floor.elevation,
        elevationSource:['drawing','estimated','user'].includes(floor.elevationSource) ? floor.elevationSource : 'estimated',
        plan:scene.plan, state:copy(scene.state ?? state), voids,
      });
    }
    floors.sort((a,b) => a.elevation - b.elevation);
    if (!unique(floors) || new Set(floors.map(floor => floor.elevation)).size !== floors.length) return null;
    const byId = new Map(floors.map(floor => [floor.id, floor]));
    const stairs = [];
    for (const stair of input.stairs){
      const from = byId.get(stair?.fromFloorId), to = byId.get(stair?.toFloorId);
      if (!identifier(stair?.id) || !from || !to || from.elevation >= to.elevation ||
          !Number.isFinite(stair.width) || stair.width < 200 || stair.width > 8000 ||
          !Array.isArray(stair.path) || stair.path.length < 2 || stair.path.length > 100 ||
          !stair.path.every(vertex => point(vertex, 3))) return null;
      const first = stair.path[0], last = stair.path.at(-1);
      if (Math.abs(first[2] - from.elevation) > 20 || Math.abs(last[2] - to.elevation) > 20) return null;
      const path = copy(stair.path);
      path[0][2] = from.elevation;
      path.at(-1)[2] = to.elevation;
      if (path.some(([x, y, z], index) => {
        if (!index) return false;
        const [px, py, pz] = path[index - 1];
        return z < pz || Math.hypot(x - px, y - py) < 1;
      })) return null;
      stairs.push({id:stair.id, fromFloorId:from.id, toFloorId:to.id, width:stair.width, path});
    }
    if (!unique(stairs)) return null;
    return {version:1, activeFloorId:byId.has(input.activeFloorId) ? input.activeFloorId : floors[0].id, floors, stairs};
  }

  const active = source => source?.floors.find(floor => floor.id === source.activeFloorId);
  function snapshot(source){
    const floor = active(source);
    return floor ? {version:2, plan:floor.plan, state:floor.state, building:source} : null;
  }
  function projectSnapshot(source, validateScene){
    return snapshot(normalize(source, validateScene));
  }

  function current(){
    if (!building) return null;
    return copy({...building, floors:building.floors.map(floor =>
      floor.id === building.activeFloorId ? {...floor, plan:App.store.PLAN, state:App.store.state} : floor)});
  }

  function openFloor(id){
    if (!building || id === building.activeFloorId || !building.floors.some(floor => floor.id === id)) return null;
    building = current();
    building.activeFloorId = id;
    return active(building);
  }

  function elevationLabel(floor){
    const level = (floor.elevation > 0 ? '+' : '') + (floor.elevation / 1000).toFixed(3);
    return level + ' m' +
      (floor.elevationSource === 'estimated' ? App.core.tr('（估算）', ' (estimated)') : '');
  }
  const label = floor => `${floor.name} · ${elevationLabel(floor)}`;

  const control = document.getElementById('duplexFloorControl');
  const wholeView = document.getElementById('duplexWholeView');
  const menu = document.getElementById('duplexFloorMenu');
  const summary = document.getElementById('duplexFloorSummary');
  const prefix = document.getElementById('duplexFloorPrefix');
  const currentName = document.getElementById('duplexFloorName');
  const options = document.getElementById('duplexFloorOptions');
  const in3D = () => App.io?.is3D?.() ?? document.body.classList.contains('m3d');
  const displayMode = () => scope;
  const select = (id, options) => App.projects.selectFloor(id, options);

  function setDisplayMode(mode){
    if (!building || (mode !== 'building' && mode !== 'floor')) return false;
    const view = App.view3d;
    const shouldSync = scope !== mode || view?.walking?.();
    scope = mode;
    if (shouldSync){
      if (view?.syncDuplexView) view.syncDuplexView();
      else view?.sync();
    }
    renderPicker();
    return true;
  }

  function floorOption(floor){
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn';
    button.dataset.duplexFloorId = floor.id;
    button.title = label(floor);
    const name = document.createElement('span');
    name.textContent = floor.name;
    const elevation = document.createElement('small');
    elevation.textContent = elevationLabel(floor);
    button.append(name, elevation);
    return button;
  }

  let previousOptions = '';
  function renderPicker(){
    if (!control) return;
    control.hidden = !building;
    control.closest('.toolbar-primary')?.classList.toggle('has-duplex', Boolean(building));
    if (!building){ menu.open = false; return; }
    const {tr} = App.core;
    const floor = active(building), is3D = in3D();
    const whole = is3D && (scope === 'building' || App.view3d?.walking?.());
    control.dataset.scope = whole ? 'building' : 'floor';
    wholeView.setAttribute('aria-pressed', String(Boolean(whole)));
    wholeView.textContent = tr('整栋', 'Whole building');
    prefix.hidden = Boolean(whole);
    prefix.textContent = is3D ? tr('单层', 'One floor') : tr('楼层', 'Floor');
    currentName.textContent = whole ? tr('只看某一层', 'Choose floor') : floor.name;
    summary.title = whole ? tr(`当前编辑 ${floor.name}`, `Editing ${floor.name}`) : label(floor);
    options.setAttribute('aria-label', is3D ? tr('只看某一层', 'Show one floor') : tr('切换编辑楼层', 'Switch editing floor'));
    const signature = JSON.stringify(building.floors.map(floor => [floor.id, label(floor)]));
    if (signature !== previousOptions){
      options.replaceChildren(...building.floors.map(floorOption));
      previousOptions = signature;
    }
    for (const button of options.children) button.setAttribute('aria-current', String(button.dataset.duplexFloorId === floor.id));
  }
  wholeView?.addEventListener('click', () => {
    menu.open = false;
    setDisplayMode('building');
  });
  options?.addEventListener('click', event => {
    const id = event.target.closest('[data-duplex-floor-id]')?.dataset.duplexFloorId;
    if (!building || !id || (id !== building.activeFloorId && !select(id))) return;
    if (in3D()) setDisplayMode('floor');
    menu.open = false;
    summary.focus({preventScroll:true});
  });

  function floorMarkup(source, floorId, {labels = true} = {}){
    const floor = source?.floors.find(item => item.id === floorId);
    if (!floor) return '';
    const {esc,tr} = App.core;
    let markup = '';
    for (const opening of floor.voids){
      const points = opening.poly.map(vertex => vertex.join(',')).join(' ');
      const label = esc(opening.name);
      const xs = opening.poly.map(vertex => vertex[0]), ys = opening.poly.map(vertex => vertex[1]);
      const x = (Math.min(...xs) + Math.max(...xs)) / 2, y = (Math.min(...ys) + Math.max(...ys)) / 2;
      markup += '<g data-floor-void="' + esc(opening.id) + '" role="img" aria-label="' + label + '">' +
        '<title>' + label + '</title><polygon points="' + points + '" fill="#f8f6f1" fill-opacity=".98" stroke="#8d715c" ' +
        'stroke-width="1.5" stroke-dasharray="5 3" vector-effect="non-scaling-stroke"/>' +
        (labels ? '<text x="' + x + '" y="' + y + '" fill="#715541" font-size="184" text-anchor="middle" ' +
          'dominant-baseline="central">' + label + '</text>' : '') + '</g>';
    }
    for (const stair of source.stairs.filter(item => item.fromFloorId === floorId || item.toFloorId === floorId)){
      const upwards = stair.fromFloorId === floorId;
      const points = upwards ? stair.path : stair.path.slice().reverse();
      const [x, y] = points.at(-1), [px, py] = points.at(-2);
      const angle = Math.atan2(y - py, x - px) * 180 / Math.PI;
      const description = esc(upwards ? tr('楼梯向上', 'Stairs up') : tr('楼梯向下', 'Stairs down'));
      markup += '<g data-floor-stair="' + esc(stair.id) + '" role="img" aria-label="' + description + '">' +
        '<title>' + description + '</title><polyline points="' + points.map(p => p.slice(0,2).join(',')).join(' ') +
        '" fill="none" stroke="#704e36" stroke-width="1.5" vector-effect="non-scaling-stroke"/>' +
        '<path d="M0,0 -175,-74 -175,74Z" fill="#704e36" transform="translate(' + x + ' ' + y + ') rotate(' + angle + ')"/></g>';
    }
    return markup;
  }

  App.duplex = {
    normalize, projectSnapshot, snapshot, current, openFloor, select, renderPicker, floorMarkup, label, displayMode, setDisplayMode,
    active: () => active(building), peek: () => building,
    install(source){
      building = source;
      scope = 'building';
      if (menu) menu.open = false;
      renderPicker();
    },
  };
})();
