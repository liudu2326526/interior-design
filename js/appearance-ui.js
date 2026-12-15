/* 属性面板里的外观饰面：家具部位材质、房间地面贴图与墙面饰面。
 * 依赖 App.core、App.store、App.plan、App.geom、App.placement、App.appearanceModel、App.appearanceCatalog。
 */
(() => {
  'use strict';
  const App = globalThis.App;

  // Keep the picker layout with its renderer so a cached editor page can load a newer module safely.
  const styles = document.createElement('style');
  styles.textContent = `
    #panel .ap-note{margin:0 0 8px;font-size:12px;line-height:1.45;color:var(--muted)}
    #panel .ap-note .btn{margin-inline-start:4px;padding:2px 8px;border:1px solid var(--line);background:#fff;font-size:12px}
    #panel .ap-body .ap-note{margin:0}
    #panel .ap-warn{margin:0;font-size:12px;line-height:1.4;color:#9a4a1f}
    #panel .ap-flag{flex:none;padding:0 5px;border-radius:4px;background:#f6e6dc;color:#9a4a1f;font-size:11px;line-height:17px}
    #panel .ap-slots{display:grid;gap:6px}
    #panel .ap-fold{border:1px solid var(--line);border-radius:8px;background:#fff}
    #panel .ap-fold > summary{display:flex;align-items:center;gap:8px;min-height:32px;padding:6px 9px;list-style:none;cursor:pointer;font-size:12px}
    #panel .ap-fold > summary::-webkit-details-marker{display:none}
    #panel .ap-fold > summary::after{content:"";flex:none;width:5px;height:5px;margin:0 2px 2px;border-inline-end:1.5px solid var(--muted);border-bottom:1.5px solid var(--muted);transform:rotate(-45deg)}
    #panel .ap-fold[open] > summary::after{margin-bottom:0;transform:rotate(45deg)}
    #panel .ap-fold > summary:focus-visible{outline:2px solid var(--teal);outline-offset:-2px;border-radius:8px}
    #panel .ap-fold > summary h3{margin:0}
    #panel .ap-room .ap-fold{border:0;background:none}
    #panel .ap-room .ap-fold > summary{padding:0;min-height:22px}
    #panel .ap-room .ap-body{padding:8px 0 0}
    #panel .ap-label{flex:none;font-weight:600;color:var(--ink)}
    #panel .ap-current{flex:1;min-width:0;display:flex;align-items:center;justify-content:flex-end;gap:5px;color:var(--muted);white-space:nowrap}
    #panel .ap-current > span{overflow:hidden;text-overflow:ellipsis}
    #panel .ap-current .sw{flex:none;margin:0}
    #panel .ap-body{display:grid;gap:8px;padding:2px 9px 9px}
    #panel .mats.ap-cards{grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
    #panel .ap-card{flex-direction:column;align-items:stretch;gap:4px;min-width:0;padding:4px}
    #panel .ap-card:focus-visible{outline:2px solid var(--teal);outline-offset:1px}
    #panel .ap-card .ap-thumb{display:block;width:auto;height:34px;background-position:center;background-size:cover}
    #panel .ap-card .ap-name{font-size:11px;line-height:1.25;overflow-wrap:anywhere}
    #panel .ap-card small{font-size:10px;line-height:1.2}
    #panel .ap-thumb.metal{background-image:linear-gradient(135deg,rgba(255,255,255,.5),rgba(255,255,255,0) 55%,rgba(0,0,0,.14))}
    #panel .ap-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:12px;color:var(--muted)}
    #panel .ap-row > span:first-child{min-width:4em}
    #panel .ap-tint{width:22px;height:22px;padding:0;border:1px solid rgba(0,0,0,.18);border-radius:50%;cursor:pointer}
    #panel .ap-custom{position:relative;display:inline-block;width:22px;height:22px;border-radius:50%;overflow:hidden;
      border:1px solid rgba(0,0,0,.18);background:conic-gradient(#e2675b,#e5c35d,#7fbf7a,#5fa9c9,#8f7ad1,#e2675b);cursor:pointer}
    #panel .ap-custom input{position:absolute;inset:-6px;width:34px;height:34px;padding:0;border:0;opacity:0;cursor:pointer}
    #panel :is(.ap-tint,.ap-custom)[aria-pressed="true"],#panel .ap-custom.on{box-shadow:0 0 0 2px #fff,0 0 0 3.5px var(--accent)}
    #panel .ap-tint:focus-visible,#panel .ap-custom:focus-within{outline:2px solid var(--teal);outline-offset:3px}
    #panel .ap-row .btn{padding:3px 9px;border:1px solid var(--line);background:#fff;font-size:12px}
    #panel .ap-row .btn[aria-pressed="true"]{border-color:var(--accent);background:var(--accent-soft);color:var(--accent)}
    #panel .ap-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--muted)}
    #panel .ap-foot > span{min-width:0;overflow-wrap:anywhere}
    #panel .ap-foot .btn{flex:none;padding:3px 9px;border:1px solid var(--line);background:#fff;font-size:12px}
    #panel .ap-foot .btn:disabled{opacity:.45;cursor:default}
    #panel .ap-foot .btn:focus-visible,#panel .ap-row .btn:focus-visible,#panel .ap-note .btn:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
    @media (pointer:coarse){
      #panel .ap-tint,#panel .ap-custom{width:28px;height:28px}
      #panel .ap-fold > summary{min-height:40px}
    }`;
  document.head.append(styles);

  const model = () => App.appearanceModel;
  const catalog = () => App.appearanceCatalog;
  const name = entry => App.core.tr(entry.name, entry.en);
  const priceText = price => price == null ? App.core.tr('待询价', 'Price on request') : `¥${price}`;
  const listPrice = entry => entry.price == null ? null : priceText(entry.price);
  const effectiveTint = (entry, finish) => finish?.tint || entry.swatch;
  // 选中默认推荐色时不写 tint，与目录 swatch 保持一致，方案 JSON 更短。
  const withTint = (finish, entry, tint) => {
    const next = {...finish};
    if (tint === entry.swatch) delete next.tint; else next.tint = tint;
    return next;
  };

  let openSlot;
  const openRoomParts = new Set();

  /* ----------------------- 围合房间的墙面 ----------------------- */

  const TOUCH = 30, STEP = 50, MIN_OVERLAP = 100, PROBES = [20, 10, 50];
  function pointInPoly(x, y, poly){
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++){
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  // 墙体中线：到中线的距离与该处的走向，用于判断房间边是否贴着这段墙。
  function wallTrack(rect){
    const curve = rect[6];
    if (curve) return {half:curve.thickness / 2, slack:.2, distance:(x, y) => App.geom.curveDistance(curve, x, y),
      tangent:(x, y) => { const a = Math.atan2(y - curve.cy, x - curve.cx); return [-Math.sin(a), Math.cos(a)]; }};
    const horizontal = rect[2] - rect[0] >= rect[3] - rect[1];
    const [from, to] = horizontal ? [rect[0], rect[2]] : [rect[1], rect[3]];
    const centre = horizontal ? (rect[1] + rect[3]) / 2 : (rect[0] + rect[2]) / 2;
    return {half:(horizontal ? rect[3] - rect[1] : rect[2] - rect[0]) / 2, slack:.02,
      distance:(x, y) => { const [u, v] = horizontal ? [x, y] : [y, x]; return Math.hypot(Math.max(from - u, 0, u - to), v - centre); },
      tangent:() => horizontal ? [1, 0] : [0, 1]};
  }
  // 房间边与墙中线的距离不超过半墙厚 + 30 mm、走向一致时，这条边贴着这段墙；
  // 从重合段中点向房间内取一点，按 wallSide 的符号确定朝向本房间的一侧。
  // 重合长度按「墙 + 朝向」累计后再要求至少 100 mm：弧墙的房间轮廓是许多短采样段（半径 1.4 m 时约 74 mm），
  // 逐段判断会把整段弧墙漏掉。
  function roomWallFaces(roomId){
    const room = App.store.ROOMS.find(r => r.id === roomId);
    if (!room) return [];
    const poly = room.poly, demolished = new Set(App.store.state.demolished), refs = App.store.PLAN.wallMountIds || {};
    const faces = new Map();
    App.store.WALLS.forEach((rect, index) => {
      const wallKey = 'w' + index;
      if (demolished.has(wallKey)) return;
      const track = wallTrack(rect), reach = track.half + TOUCH;
      poly.forEach((a, i) => {
        const b = poly[(i + 1) % poly.length], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (length < 1) return;
        if (Math.max(a[0], b[0]) < rect[0] - reach || Math.min(a[0], b[0]) > rect[2] + reach ||
            Math.max(a[1], b[1]) < rect[1] - reach || Math.min(a[1], b[1]) > rect[3] + reach) return;
        const ux = (b[0] - a[0]) / length, uy = (b[1] - a[1]) / length, n = Math.max(2, Math.ceil(length / STEP)), hits = [];
        for (let k = 0; k < n; k++){
          const t = (k + .5) / n, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
          const [tx, ty] = track.tangent(x, y);
          if (track.distance(x, y) <= reach && Math.abs(ux * ty - uy * tx) <= track.slack) hits.push([x, y]);
        }
        if (!hits.length) return;
        const [mx, my] = hits[hits.length >> 1];
        for (const d of PROBES){
          const probe = [[mx - uy * d, my + ux * d], [mx + uy * d, my - ux * d]].find(([x, y]) => pointInPoly(x, y, poly));
          if (!probe) continue;
          const sign = App.placement.wallSide(wallKey, probe[0], probe[1]);
          if (sign){
            const side = sign > 0 ? 'right' : 'left', key = wallKey + '|' + side;
            const face = faces.get(key) || {wallKey, mountId:refs[wallKey] ?? null, side, overlap:0};
            face.overlap += hits.length * length / n;
            faces.set(key, face);
          }
          break;
        }
      });
    });
    return [...faces.values()].filter(face => face.overlap >= MIN_OVERLAP)
      .map(({wallKey, mountId, side}) => ({wallKey, mountId, side}));
  }

  /* ----------------------- 通用饰面选择器 ----------------------- */

  function thumb(entry, tint){
    const {esc} = App.core, color = esc(tint || entry.swatch);
    if (!entry.maps) return `<i class="ap-thumb${entry.metalness >= .5 ? ' metal' : ''}" style="background-color:${color}" aria-hidden="true"></i>`;
    const url = esc(catalog().url(entry.maps.color));
    if (!entry.tintable) return `<i class="ap-thumb" style="background-image:url('${url}')" aria-hidden="true"></i>`;
    // 可调色贴图是灰度图：与颜色正片叠底后按平均灰度提亮，缩略图的平均色约等于所选颜色。
    const grey = parseInt(entry.average.slice(1, 3), 16) / 255;
    const lift = Math.min(3, Math.max(1, 1 / grey)).toFixed(2);
    return `<i class="ap-thumb" style="background-color:${color};background-image:url('${url}');background-blend-mode:multiply;filter:brightness(${lift})" aria-hidden="true"></i>`;
  }

  /* opts: {scope, entries, current（Finish|null）, mixed, priceOf(entry), extra(finish) → html}
   * 卡片与颜色按钮带 data-ap-* 属性，bindPicker 统一处理。 */
  function picker({scope, entries, current, mixed, priceOf, extra}){
    const {tr, esc} = App.core;
    const chosen = current && !mixed ? catalog().get(current.assetId) : null;
    const cards = entries.map(entry => {
      const on = chosen?.id === entry.id, price = priceOf(entry);
      const label = `${name(entry)} · ${price ?? priceText(null)}`;
      return `<button type="button" class="mat ap-card${on ? ' on' : ''}" aria-pressed="${on}" data-ap-asset="${esc(entry.id)}" title="${esc(label)}" aria-label="${esc(label)}">
        ${thumb(entry, on ? effectiveTint(entry, current) : null)}<span class="ap-name">${esc(name(entry))}</span>${price ? `<small>${esc(price)}</small>` : ''}</button>`;
    }).join('');
    let tints = '';
    if (chosen?.tintable){
      const tint = effectiveTint(chosen, current), preset = chosen.tints.includes(tint);
      tints = `<div class="ap-row" role="group" aria-label="${esc(tr('颜色', 'Colour'))}"><span>${tr('颜色', 'Colour')}</span>
        ${chosen.tints.map(color => `<button type="button" class="ap-tint" style="background:${esc(color)}" data-ap-tint="${esc(color)}"
          aria-pressed="${color === tint}" aria-label="${esc(color)}" title="${esc(color)}"></button>`).join('')}
        <label class="ap-custom${preset ? '' : ' on'}" title="${esc(tr('自定义颜色', 'Custom colour'))}"${preset ? '' : ` style="background:${esc(tint)}"`}>
          <input type="color" data-ap-custom value="${esc(tint)}" aria-label="${esc(tr('自定义颜色', 'Custom colour'))}"></label></div>`;
    }
    const status = mixed ? tr('各墙面饰面不同，选一种可统一。', 'Wall faces differ. Pick one to make them match.')
      : chosen ? `${tr('已选', 'Selected')}：${esc(name(chosen))} · ${esc(priceOf(chosen) ?? priceText(chosen.price))}`
      : current ? tr(`材质目录中没有 ${esc(current.assetId)}，按颜色显示。`, `${esc(current.assetId)} is not in the material library. Shown as a plain colour.`)
      : tr('当前为默认外观。', 'Using the default look.');
    return `<div class="mats ap-cards" role="group" data-ap-scope="${esc(scope)}">${cards}</div>
      ${tints}${chosen && extra ? extra(current) : ''}
      <div class="ap-foot"><span>${status}</span><button type="button" class="btn" data-ap-reset="${esc(scope)}"${current || mixed ? '' : ' disabled'}>${tr('恢复默认', 'Reset to default')}</button></div>`;
  }

  // 一次用户操作 = 一次 mutate = 一步撤销。重绘后把焦点放回同一个控件。
  function commit(change, refocus, message){
    try { App.store.mutate(change); }
    catch (error){ App.core.toast(error.message); App.panel.renderPanel(); return; }
    if (refocus) App.core.$('#panel')?.querySelector(refocus)?.focus({preventScroll:true});
    App.core.toast(message);
  }
  const scoped = (scope, rest) => `[data-ap-body="${CSS.escape(scope)}"] ${rest}`;

  // apply(finish|null, message, refocusSelector)：调用方在一次 mutate 中写入。
  function bindPicker(body, current, apply){
    const {tr} = App.core, scope = body.dataset.apBody;
    body.querySelectorAll('[data-ap-asset]').forEach(card => card.onclick = () => {
      const entry = catalog().get(card.dataset.apAsset);
      if (!entry || (current?.assetId === entry.id && card.getAttribute('aria-pressed') === 'true')) return;
      const keep = current && catalog().get(current.assetId) ? {rotationDeg:current.rotationDeg, scale:current.scale} : {};
      apply(model().cleanFinish({assetId:entry.id, ...keep}), tr(`已换成${name(entry)}，可撤销`, `Changed to ${name(entry)}. You can undo this.`),
        scoped(scope, `[data-ap-asset="${CSS.escape(entry.id)}"]`));
    });
    const entry = current && catalog().get(current.assetId);
    if (!entry) return;
    const tint = (color, refocus) => {
      if (color === effectiveTint(entry, current)) return;
      apply(withTint(current, entry, color), tr('已更换颜色，可撤销', 'Colour changed. You can undo this.'), refocus);
    };
    body.querySelectorAll('[data-ap-tint]').forEach(button => button.onclick = () =>
      tint(button.dataset.apTint, scoped(scope, `[data-ap-tint="${button.dataset.apTint}"]`)));
    const custom = body.querySelector('[data-ap-custom]');
    if (custom) custom.onchange = () => tint(custom.value.toLowerCase(), scoped(scope, '[data-ap-custom]'));
  }
  function bindReset(body, apply){
    const reset = body.querySelector('[data-ap-reset]');
    if (reset) reset.onclick = () => apply(null, App.core.tr('已恢复默认外观，可撤销', 'Default look restored. You can undo this.'),
      scoped(body.dataset.apBody, '.ap-card'));
  }

  function fold({key, open, summary, body}){
    const {esc} = App.core;
    return `<details class="ap-fold" data-ap-fold="${esc(key)}"${open ? ' open' : ''}>
      <summary>${summary}</summary><div class="ap-body" data-ap-body="${esc(key)}">${body}</div></details>`;
  }
  function currentLabel(finish, mixed){
    const {tr, esc} = App.core;
    if (mixed) return `<span>${tr('多种饰面', 'Mixed')}</span>`;
    const entry = finish && catalog().get(finish.assetId);
    if (!finish) return `<span>${tr('默认', 'Default')}</span>`;
    return `<i class="sw" style="background:${esc(entry ? effectiveTint(entry, finish) : finish.tint || '#ccc')}" aria-hidden="true"></i><span>${esc(entry ? name(entry) : finish.assetId)}</span>`;
  }

  // 精细预览提示与 GLB 部位未识别提示都依赖 3D 的当前状态，同步完成后再更新。
  function refreshHints(){
    const panel = App.core.$('#panel'), {tr} = App.core;
    const is3D = App.io.is3D(), fine = is3D && App.view3d?.finePreview?.();
    panel?.querySelectorAll('[data-ap-fine]').forEach(note => {
      note.hidden = Boolean(fine);
      if (!fine){
        note.replaceChildren(is3D
          ? tr('3D 当前只显示颜色。', '3D shows colours only.')
          : tr('切到 3D 后打开「精细预览」可查看纹理。', 'Switch to 3D and turn on Fine preview to see textures.'));
        if (is3D && App.view3d?.setFinePreview){
          const open = Object.assign(document.createElement('button'), {type:'button', className:'btn', textContent:tr('打开「精细预览」', 'Turn on Fine preview')});
          open.onclick = () => { App.view3d.setFinePreview(true); refreshHints(); };
          note.append(open);
        }
      }
    });
    const section = panel?.querySelector('#fAppearance[data-model]');
    if (!section) return;
    const unmatched = is3D ? App.view3d?.appearanceDiagnostics?.().unmatched ?? [] : [];
    section.querySelectorAll('[data-ap-warn]').forEach(warn => {
      warn.hidden = !unmatched.some(item => item.target === section.dataset.fid && item.slot === warn.dataset.apWarn && !item.floorId);
    });
  }
  const scheduleHints = () => requestAnimationFrame(refreshHints);
  App.core.$('#finePreview')?.addEventListener('click', () => setTimeout(refreshHints));

  /* ----------------------- 家具部位材质 ----------------------- */

  function furnitureSection(f){
    if (!model() || !catalog() || App.ceilingFurniture.is(f)) return '';
    const slots = model().slotsFor(f.type);
    if (!slots.length) return '';
    const {tr, esc} = App.core, bound = App.store.state.appearance?.furnitureSlots?.[f.id] || {};
    const glb = Boolean(App.openFurnitureModels?.get(f.modelId));
    const expanded = openSlot === null ? null : slots.includes(openSlot) ? openSlot : slots[0];
    const rows = slots.map(slot => {
      const finish = bound[slot] || null, label = model().slotLabel(slot, f.type);
      const entries = catalog().forSurface(model().surfaceOf(f.type, slot));
      const body = (glb ? `<p class="ap-warn" data-ap-warn="${esc(slot)}" hidden>${tr('此模型未识别该部位，换料可能不生效。', 'This model has no part recognised as this slot. The change may not show.')}</p>` : '') +
        picker({scope:'slot:' + slot, entries, current:finish, priceOf:listPrice});
      return fold({key:'slot:' + slot, open:slot === expanded,
        summary:`<span class="ap-label">${esc(label)}</span>${glb ? `<span class="ap-flag" data-ap-warn="${esc(slot)}" hidden>${tr('未识别', 'Not found')}</span>` : ''}<span class="ap-current">${currentLabel(finish)}</span>`, body});
    }).join('');
    return `<section id="fAppearance" data-fid="${esc(f.id)}"${glb ? ' data-model' : ''}><h3>${tr('材质', 'Materials')} <small>${tr('按部位换料', 'By part')}</small></h3>
      <p class="ap-note" data-ap-fine hidden></p>
      <div class="ap-slots">${rows}</div></section>`;
  }

  function bindFurniture(f){
    const section = App.core.$('#fAppearance');
    if (!section) return;
    const bound = App.store.state.appearance?.furnitureSlots?.[f.id] || {};
    section.querySelectorAll('[data-ap-fold]').forEach(details => {
      const slot = details.dataset.apFold.slice(5);
      details.ontoggle = () => {
        if (details.open){
          openSlot = slot;
          section.querySelectorAll('[data-ap-fold]').forEach(other => { if (other !== details) other.open = false; });
        } else if (openSlot === slot) openSlot = null;
      };
      const body = details.querySelector('[data-ap-body]');
      const apply = (finish, message, refocus) => commit(() => model().setFurnitureSlot(App.store.state, f.id, slot, finish), refocus, message);
      bindPicker(body, bound[slot] || null, apply);
      bindReset(body, apply);
    });
    scheduleHints();
  }

  /* ----------------------- 房间地面贴图与墙面饰面 ----------------------- */

  const roomFloorFinish = roomId => App.store.state.appearance?.roomFloors?.[roomId] || null;
  // 选普通地面材料时，去掉计价材料不一致的地面贴图，避免显示与预算矛盾。调用方在 mutate 内调用。
  function matchFloorMaterial(roomId, key){
    const finish = roomFloorFinish(roomId);
    if (finish && catalog()?.get(finish.assetId)?.floorMat !== key) model().setRoomFloor(App.store.state, roomId, null);
  }
  function floorPrice(entry){
    const material = entry.floorMat && App.store.MATS[entry.floorMat];
    return material ? `¥${material.price}/m²` : null;
  }
  // 墙面先列涂料与抹灰，木饰面和墙砖排在后面。
  const wallEntries = () => {
    const rank = entry => ['plaster', 'paint'].includes(entry.kind) ? 0 : 1;
    return [...catalog().forSurface('wall')].sort((a, b) => rank(a) - rank(b));
  };
  const rotationOf = finish => ((finish.rotationDeg || 0) % 180) === 90 ? 90 : 0;
  // 围合墙面当前的饰面：全部一致时为该饰面（或 null），不一致时 mixed。
  function roomWalls(roomId){
    const faces = roomWallFaces(roomId), bound = App.store.state.appearance?.wallFaces || {};
    const finishes = faces.map(face => face.mountId && bound[face.mountId]?.[face.side] || null);
    const mixed = finishes.some(finish => !model().sameFinish(finish, finishes[0]));
    return {faces, mixed, current:mixed ? null : finishes[0] || null};
  }

  function roomSections(r){
    if (!model() || !catalog()) return '';
    const {tr, esc, nm} = App.core;
    const fineNote = '<p class="ap-note" data-ap-fine hidden></p>';
    const floor = roomFloorFinish(r.id), floorEntry = floor && catalog().get(floor.assetId);
    const material = floorEntry?.floorMat && App.store.MATS[floorEntry.floorMat];
    const direction = finish => `<div class="ap-row" role="group" aria-label="${esc(tr('铺贴方向', 'Laying direction'))}"><span>${tr('铺贴方向', 'Direction')}</span>
      ${[0, 90].map(deg => `<button type="button" class="btn" data-ap-rotate="${deg}" aria-pressed="${rotationOf(finish) === deg}">${deg}°</button>`).join('')}</div>`;
    const floorBody = fineNote + `<p class="ap-note">${material
      ? tr(`预算按「${esc(nm(material.name))}」单价计算。`, `The budget uses the ${esc(nm(material.name))} unit price.`)
      : tr('选贴图会同时换成对应的「地面材料」，预算随之更新。', 'Picking a texture also sets the matching flooring material and updates the budget.')}</p>` +
      picker({scope:'floor', entries:catalog().forSurface('floor'), current:floor, priceOf:floorPrice, extra:direction});
    const walls = roomWalls(r.id), count = walls.faces.length;
    const wallBody = count
      ? fineNote + `<p class="ap-note">${tr(`应用到围合本房间的 ${count} 面墙，只改朝向本房间的一侧。`, `Applies to the ${count} wall faces around this room, on the side facing it.`)}</p>` +
        picker({scope:'wall', entries:wallEntries(), current:walls.current, mixed:walls.mixed, priceOf:listPrice})
      : `<p class="ap-note">${tr('没有找到围合本房间的墙。', 'No walls found around this room.')}</p>`;
    const section = (id, key, title, current, body) => `<section id="${id}" class="ap-room">${fold({key, open:openRoomParts.has(key),
      summary:`<h3>${title}</h3><span class="ap-current">${current}</span>`, body})}</section>`;
    return section('roomFloorFinish', 'floor', tr('地面贴图', 'Floor texture'),
        floor ? currentLabel(floor) + (floorEntry ? `<span>· ${rotationOf(floor)}°</span>` : '') : `<span>${tr('按地面材料显示', 'Follows flooring')}</span>`, floorBody) +
      section('roomWallFinish', 'wall', tr('墙面饰面', 'Wall finish'),
        count ? currentLabel(walls.current, walls.mixed) + `<span>· ${tr(`${count} 面`, `${count} faces`)}</span>` : '<span>—</span>', wallBody);
  }

  function bindRoom(roomId){
    const panel = App.core.$('#panel'), {tr} = App.core;
    panel.querySelectorAll('.ap-room [data-ap-fold]').forEach(details => details.ontoggle = () => {
      if (details.open) openRoomParts.add(details.dataset.apFold); else openRoomParts.delete(details.dataset.apFold);
    });
    const floorBody = panel.querySelector('[data-ap-body="floor"]');
    if (floorBody){
      const current = roomFloorFinish(roomId);
      const apply = (finish, message, refocus) => commit(() => {
        App.store.roomState(roomId);
        model().setRoomFloor(App.store.state, roomId, finish, {catalog:catalog(), materials:App.store.MATS});
      }, refocus, message);
      bindPicker(floorBody, current, apply);
      bindReset(floorBody, apply);
      floorBody.querySelectorAll('[data-ap-rotate]').forEach(button => button.onclick = () => {
        if (button.getAttribute('aria-pressed') === 'true') return;
        const deg = Number(button.dataset.apRotate), next = {...current};
        if (deg) next.rotationDeg = deg; else delete next.rotationDeg;
        apply(next, tr(`已改为 ${deg}° 铺贴，可撤销`, `Laid at ${deg}°. You can undo this.`), scoped('floor', `[data-ap-rotate="${deg}"]`));
      });
    }
    const wallBody = panel.querySelector('[data-ap-body="wall"]');
    if (wallBody){
      const apply = (finish, message, refocus) => commit(() => {
        for (const face of roomWallFaces(roomId)){
          const mountId = finish ? model().ensureWallMountId(App.store.PLAN, face.wallKey, App.geom.uid) : face.mountId;
          if (mountId) model().setWallFace(App.store.state, mountId, face.side, finish);
        }
      }, refocus, message);
      bindPicker(wallBody, roomWalls(roomId).current, apply);
      bindReset(wallBody, apply);
    }
    scheduleHints();
  }

  App.appearanceUI = {furnitureSection, bindFurniture, roomSections, bindRoom, roomWallFaces, matchFloorMaterial, refreshHints};
})();
