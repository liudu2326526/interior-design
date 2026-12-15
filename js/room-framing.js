// 进房机位构图：站在主采光窗（或通往阳台的推拉门、飘窗）的对面，沿房间对角线看向窗；
// 没有对外窗时取房间里最长的通视对角线。两种情况都尽量背对房门、站在门边，避免一进房就对着门。
// 纯函数，不依赖 THREE 和 DOM；坐标为户型毫米。墙、门扇、高家具等站位障碍由调用方注入。
(() => {
  'use strict';
  const DEG = 180 / Math.PI;
  const PROBE = 250;          // 洞口两侧探测点离洞口面的距离（mm）
  const BORROWED = .45;       // 透过玻璃门借邻间日光的洞口，按此比例计入主窗权重
  const NEAR_DOOR = 1500;     // 站位离房门内侧这个距离以内，得「门边」加分
  const FACING = 30;          // 视线与房门方向夹角小于此值（度）时扣分
  const OBLIQUE = 32;         // 看窗的理想斜角（度）：窗墙与一侧墙同框
  const RAYS = [-28, -14, 0, 14, 28];   // 画面横向取样（度），检查视线尽头是墙 / 窗还是敞开的通道

  function pointInPoly(x, y, poly){
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++){
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function segmentDistance(px, py, [ax, ay], [bx, by]){
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
  }
  function edgeClearance(x, y, poly){
    let best = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) best = Math.min(best, segmentDistance(x, y, poly[j], poly[i]));
    return best;
  }
  function bbox(poly){
    const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }

  // 洞口几何：矩形 [x0,y0,x1,y1] 取长边为洞口方向、短边为墙厚；弧形窗用弦的中点与法线近似。
  function openingGeometry(rect, curvePoint){
    const curve = rect[4];
    if (curve && typeof curvePoint === 'function'){
      const a = curvePoint(curve, 0), b = curvePoint(curve, 1), c = curvePoint(curve, .5);
      const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
      return {center:c, normal:[-dy / len, dx / len], width:len, thickness:Number(curve.thickness) || 200};
    }
    const [x0, y0, x1, y1] = rect, horizontal = x1 - x0 >= y1 - y0;
    return {center:[(x0 + x1) / 2, (y0 + y1) / 2], normal:horizontal ? [0, 1] : [1, 0],
      width:horizontal ? x1 - x0 : y1 - y0, thickness:horizontal ? y1 - y0 : x1 - x0};
  }

  // 把全户的窗、推拉门、平开门归到房间两侧：inRoom 判断「本房间（含所属飘窗）」，
  // roomAt 返回另一侧的房间 {id, outdoors}，室外为 null。
  function roomOpenings({windows = [], slides = [], doors = [], inRoom, roomAt, curvePoint}){
    const out = [];
    const classify = (rect, kind, index) => {
      const g = openingGeometry(rect, curvePoint);
      const reach = g.thickness / 2 + PROBE;
      for (const s of [1, -1]){
        const p = [g.center[0] + g.normal[0] * s * reach, g.center[1] + g.normal[1] * s * reach];
        const q = [g.center[0] - g.normal[0] * s * reach, g.center[1] - g.normal[1] * s * reach];
        if (!inRoom(p[0], p[1]) || inRoom(q[0], q[1])) continue;
        const other = roomAt(q[0], q[1]);
        const glazed = kind !== 'door';
        const inward = [g.normal[0] * s, g.normal[1] * s];
        const face = g.thickness / 2 + 100;
        out.push({kind, index, glazed, exterior:glazed && (!other || Boolean(other.outdoors)), through:other?.id ?? null,
          center:g.center, inward, width:g.width,
          inner:[g.center[0] + inward[0] * face, g.center[1] + inward[1] * face]});
        return;
      }
    };
    windows.forEach((rect, i) => classify(rect, 'window', i));
    slides.forEach((item, i) => classify(item.rect ?? item, 'slide', i));
    doors.forEach((item, i) => classify(item.rect ?? item, 'door', i));
    return out;
  }

  // 主采光洞口：对外的窗 / 推拉门按宽度计；透过玻璃门借邻间日光的打折计入。
  function mainOpening(openings, daylit = () => false){
    let best = null, bestWeight = 0;
    for (const o of openings){
      if (!o.glazed) continue;
      const weight = o.width * (o.exterior ? 1 : o.through && daylit(o.through) ? BORROWED : 0);
      if (weight > bestWeight){ best = o; bestWeight = weight; }
    }
    return best;
  }

  /*
   * frame({poly, openings, main, inside, blocked, occluded}) → {eye:[x,y], target:[x,y], basis, score} | null
   *   poly      房间轮廓（站位只取这里面）
   *   openings  roomOpenings() 的结果；main 为主采光洞口（缺省自动选）
   *   inside    视线通视判断（默认 = poly 内；有飘窗时调用方把飘窗也算进来）
   *   blocked   站位障碍（墙、门扇、高家具），返回 true 的点不能站
   *   occluded  视线上的高家具，按遮挡比例扣分
   *   backdrop  视线出房间后的落点：1/true 为实墙或窗，0/false 为敞开的通道（裁切后露出空景），门洞可给 0.5；按比例扣分
   */
  function frame({poly, openings = [], main, daylit, inside, blocked = () => false, occluded = () => false, backdrop = () => true}){
    if (!Array.isArray(poly) || poly.length < 3) return null;
    const [x0, y0, x1, y1] = bbox(poly), w = x1 - x0, d = y1 - y0;
    if (!(w > 0) || !(d > 0)) return null;
    const see = inside || ((x, y) => pointInPoly(x, y, poly));
    const diag = Math.hypot(w, d);
    const target = main === undefined ? mainOpening(openings, daylit) : main;
    const doorways = openings.filter(o => o !== target && !(o.glazed && o.exterior));
    const step = Math.max(150, Math.min(400, Math.max(w, d) / 14));
    const grid = (clearance, standing = true) => {
      const points = [];
      for (let x = x0 + step / 2; x < x1; x += step) for (let y = y0 + step / 2; y < y1; y += step){
        if (pointInPoly(x, y, poly) && edgeClearance(x, y, poly) >= clearance && !(standing && blocked(x, y))) points.push([x, y]);
      }
      return points;
    };
    let eyes = grid(Math.min(450, Math.min(w, d) * .3));
    if (!eyes.length) eyes = grid(Math.min(250, Math.min(w, d) * .2));
    if (!eyes.length) return null;
    // 视线：中途不出房间（异形房间）、少穿高家具
    const sight = (a, b) => {
      let hidden = 0;
      for (const t of [.1, .2, .3, .4, .5, .6, .7, .8, .9]){
        const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
        if (!see(x, y)) return -1;
        if (occluded(x, y)) hidden++;
      }
      return hidden / 9;
    };
    const doorTerms = (eye, dir) => {
      let near = 0, facing = 0;
      for (const o of doorways){
        const dx = o.inner[0] - eye[0], dy = o.inner[1] - eye[1], dist = Math.hypot(dx, dy);
        if (o.kind === 'door' || !o.glazed) near = Math.max(near, dist < NEAR_DOOR ? 1 - dist / NEAR_DOOR : 0);
        if (dist < 1) continue;
        const angle = Math.acos(Math.max(-1, Math.min(1, (dx * dir[0] + dy * dir[1]) / dist))) * DEG;
        // 只有正面朝向镜头的门才算「对着门」；走廊两侧侧着看到的门不扣分
        const front = Math.max(0, Math.min(1, (-(o.inward[0] * dir[0] + o.inward[1] * dir[1]) - .3) / .6));
        if (angle < FACING) facing = Math.max(facing, (1 - angle / FACING) * front);
      }
      return {near, facing};
    };
    // 画面里视线尽头敞开（没有墙、窗）的比例
    const reach = 4 * diag;
    const openness = (eye, dir) => {
      let open = 0;
      for (const deg of RAYS){
        const a = deg / DEG, c = Math.cos(a), s = Math.sin(a);
        const rx = dir[0] * c - dir[1] * s, ry = dir[0] * s + dir[1] * c;
        let t = 100;
        while (t < reach && see(eye[0] + rx * t, eye[1] + ry * t)) t += 100;
        open += 1 - Math.max(0, Math.min(1, Number(backdrop(eye[0] + rx * (t + 60), eye[1] + ry * (t + 60)))));
      }
      return open / RAYS.length;
    };
    let best = null;
    const consider = (eye, look, extra, openWeight) => {
      const dx = look[0] - eye[0], dy = look[1] - eye[1], dist = Math.hypot(dx, dy);
      if (dist < 600) return;
      const hidden = sight(eye, look);
      if (hidden < 0) return;
      const dir = [dx / dist, dy / dist], gain = extra(dir);
      if (gain === -Infinity) return;
      const {near, facing} = doorTerms(eye, dir);
      const score = dist / diag + gain + .2 * near - .8 * facing - hidden;
      if (best && score <= best.score) return;          // 扣分前已不可能更好
      const total = score - openWeight * openness(eye, dir);
      if (!best || total > best.score) best = {eye, target:look, score:total};
    };
    if (target){
      // 斜看窗：与窗面法线成 15°–40° 最好，正对次之，超过 70° 不考虑
      const angleScore = dir => {
        const cos = -(dir[0] * target.inward[0] + dir[1] * target.inward[1]);
        const angle = Math.acos(Math.max(-1, Math.min(1, cos))) * DEG;
        if (angle > 70) return -Infinity;
        return .5 * (angle < 15 ? .6 + .4 * angle / 15 : angle <= 40 ? 1 : Math.max(0, 1 - (angle - 40) / 30));
      };
      // 视点落在窗面上的位置：沿窗面挪到让视线与窗面法线约成 OBLIQUE 度处（窗墙与远侧墙同框），但不超出窗宽
      const along = [-target.inward[1], target.inward[0]], half = target.width / 2;
      const aimFrom = eye => {
        const ex = eye[0] - target.inner[0], ey = eye[1] - target.inner[1];
        const depth = ex * target.inward[0] + ey * target.inward[1];
        const lateral = ex * along[0] + ey * along[1];
        if (depth <= 0) return target.inner;
        const want = Math.tan(OBLIQUE / DEG) * depth;
        const shift = lateral - (lateral < 0 ? -1 : 1) * want;
        const t = Math.max(-half, Math.min(half, shift));
        return [target.inner[0] + along[0] * t, target.inner[1] + along[1] * t];
      };
      for (const eye of eyes) consider(eye, aimFrom(eye), angleScore, 1);
      if (best) return {...best, basis:'window', opening:target};
    }
    // 没有对外窗（或窗前没有可站的位置）：取最长的通视对角线
    const looks = grid(Math.min(300, Math.min(w, d) * .2), false);   // 视点不受站位障碍限制
    for (const eye of eyes) for (const look of looks) consider(eye, look, () => 0, 1.2);
    return best ? {...best, basis:'diagonal', opening:null} : null;
  }

  const api = {pointInPoly, edgeClearance, openingGeometry, roomOpenings, mainOpening, frame};
  globalThis.InteriorRoomFraming = api;
  if (globalThis.App) globalThis.App.roomFraming = api;
})();
