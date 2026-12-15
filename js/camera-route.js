// 机位路线规划：100 mm 栅格 A*、视线拉直、向心 Catmull-Rom 平滑并逐点复查，再按速度与停留排出时间轴。
// 纯函数，不依赖 THREE 和 DOM；可通行判断由调用方注入（墙、挑空为硬障碍，家具为软障碍只提示）。
// 坐标为户型毫米，yaw 与漫游相机一致：朝 (dx,dy) 方向看时 yaw = atan2(-dx,-dy)。
(() => {
  'use strict';
  const tr = (zh, en) => globalThis.App?.core?.tr ? globalThis.App.core.tr(zh, en) : zh;
  const TAU = Math.PI * 2;
  const MAX_CELLS = 250000;
  const COMFORT = 150;   // 优先路线离障碍再多留的距离（mm）
  const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
  const lerp = (a, b, t) => a + (b - a) * t;
  const lerpAngle = (a, b, t) => a + wrap(b - a) * t;
  const smoothstep = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
  // 原型的缓动：起步有一点速度，中段匀速感更强。
  const travelEase = t => .34 * t + .66 * smoothstep(t);
  const headingOf = (dx, dy) => Math.atan2(-dx, -dy);
  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

  // 线段每 step 毫米取一点；全部可通行才算视线畅通。
  function segmentClear(a, b, passable, step = 50){
    const n = Math.max(1, Math.ceil(dist(a, b) / step));
    for (let i = 0; i <= n; i++){
      const t = i / n;
      if (!passable(lerp(a.x, b.x, t), lerp(a.y, b.y, t))) return false;
    }
    return true;
  }
  function segmentSoftHits(a, b, soft, step, hits){
    if (!soft) return hits;
    const n = Math.max(1, Math.ceil(dist(a, b) / step));
    for (let i = 0; i <= n; i++){
      const t = i / n, hit = soft(lerp(a.x, b.x, t), lerp(a.y, b.y, t));
      if (hit) hits.add(hit);
    }
    return hits;
  }
  function polylineLength(points){
    let total = 0;
    for (let i = 1; i < points.length; i++) total += dist(points[i - 1], points[i]);
    return total;
  }

  // 8 邻接 A*，禁止斜穿墙角；靠墙与压家具的格子加代价，路线尽量走通道中间。
  function gridPath(from, to, {passable, soft, bounds, cell}){
    let size = cell;
    const span = () => [Math.ceil((bounds.x1 - bounds.x0) / size) + 1, Math.ceil((bounds.y1 - bounds.y0) / size) + 1];
    let [cols, rows] = span();
    while (cols * rows > MAX_CELLS){ size *= 1.5; [cols, rows] = span(); }
    const total = cols * rows;
    const state = new Int8Array(total);   // 0 未测，1 可走，2 不可走
    const softCost = new Float32Array(total).fill(-1);
    const px = i => bounds.x0 + (i % cols) * size, py = i => bounds.y0 + Math.floor(i / cols) * size;
    const free = i => {
      if (!state[i]) state[i] = passable(px(i), py(i)) ? 1 : 2;
      return state[i] === 1;
    };
    const softFlag = new Int8Array(total);   // 0 未测，1 压家具，2 空
    const softAt = i => {
      if (!softFlag[i]) softFlag[i] = soft && soft(px(i), py(i)) ? 1 : 2;
      return softFlag[i] === 1;
    };
    const penalty = i => {
      if (softCost[i] < 0){
        let near = 0;
        const c = i % cols, r = Math.floor(i / cols);
        for (const [dc, dr] of [[2, 0], [-2, 0], [0, 2], [0, -2]]){
          const cc = c + dc, rr = r + dr;
          if (cc < 0 || rr < 0 || cc >= cols || rr >= rows || !free(rr * cols + cc)) near++;
        }
        softCost[i] = near * .35 + (softAt(i) ? 25 : 0);
      }
      return softCost[i];
    };
    const indexOf = point => {
      const c = Math.round((point.x - bounds.x0) / size), r = Math.round((point.y - bounds.y0) / size);
      if (c < 0 || r < 0 || c >= cols || r >= rows) return -1;
      return r * cols + c;
    };
    // 站立点不一定落在格点上：在附近 2 格内找可走且与站立点视线畅通的格子。
    const anchor = point => {
      const base = indexOf(point);
      if (base < 0) return -1;
      const c0 = base % cols, r0 = Math.floor(base / cols);
      let best = -1, bestD = Infinity;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++){
        const c = c0 + dc, r = r0 + dr;
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
        const i = r * cols + c, d = Math.hypot(px(i) - point.x, py(i) - point.y);
        if (d < bestD && free(i) && segmentClear(point, {x:px(i), y:py(i)}, passable)){ best = i; bestD = d; }
      }
      return best;
    };
    const start = anchor(from), goal = anchor(to);
    if (start < 0 || goal < 0) return null;
    const g = new Float64Array(total).fill(Infinity), parent = new Int32Array(total).fill(-1), closed = new Uint8Array(total);
    const gx = goal % cols, gy = Math.floor(goal / cols);
    const h = i => {
      const dx = Math.abs(i % cols - gx), dy = Math.abs(Math.floor(i / cols) - gy);
      return (dx + dy) + (Math.SQRT2 - 2) * Math.min(dx, dy);
    };
    // 二叉堆
    const heap = [], score = new Float64Array(total);
    const push = i => {
      heap.push(i);
      let k = heap.length - 1;
      while (k > 0){
        const p = (k - 1) >> 1;
        if (score[heap[p]] <= score[heap[k]]) break;
        [heap[p], heap[k]] = [heap[k], heap[p]]; k = p;
      }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length){
        heap[0] = last;
        let k = 0;
        for (;;){
          const l = 2 * k + 1, r = l + 1;
          let m = k;
          if (l < heap.length && score[heap[l]] < score[heap[m]]) m = l;
          if (r < heap.length && score[heap[r]] < score[heap[m]]) m = r;
          if (m === k) break;
          [heap[m], heap[k]] = [heap[k], heap[m]]; k = m;
        }
      }
      return top;
    };
    g[start] = 0; score[start] = h(start); push(start);
    const steps = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
    while (heap.length){
      const i = pop();
      if (closed[i]) continue;
      if (i === goal) break;
      closed[i] = 1;
      const c = i % cols, r = Math.floor(i / cols);
      for (const [dc, dr, cost] of steps){
        const cc = c + dc, rr = r + dr;
        if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) continue;
        const j = rr * cols + cc;
        if (closed[j] || !free(j)) continue;
        // 斜走不能切过墙角，也不切过家具的角（家具格本身仍可走，只是代价高）。
        if (dc && dr && (!free(r * cols + cc) || !free(rr * cols + c) ||
          soft && !softAt(i) && !softAt(j) && (softAt(r * cols + cc) || softAt(rr * cols + c)))) continue;
        const next = g[i] + cost * (1 + penalty(j));
        if (next < g[j]){ g[j] = next; parent[j] = i; score[j] = next + h(j); push(j); }
      }
    }
    if (!Number.isFinite(g[goal])) return null;
    const cells = [];
    for (let i = goal; i >= 0; i = parent[i]) cells.push({x:px(i), y:py(i)});
    cells.reverse();
    return [from, ...cells, to];
  }

  // 视线拉直：从当前点出发，跳到最远的仍然视线畅通的节点；相邻节点总是保留（软障碍区里退回栅格折线）。
  function stringPull(points, passable){
    if (points.length <= 2) return points.slice();
    const out = [points[0]];
    let i = 0;
    while (i < points.length - 1){
      let j = points.length - 1;
      while (j > i + 1 && !segmentClear(points[i], points[j], passable)) j--;
      out.push(points[j]);
      i = j;
    }
    return out;
  }

  // 向心 Catmull-Rom（alpha=.5）：不打结、不超调，按 step 毫米取样。
  function catmullRom(points, step = 50){
    if (points.length < 3) return points.slice();
    const ext = [
      {x:2 * points[0].x - points[1].x, y:2 * points[0].y - points[1].y},
      ...points,
      {x:2 * points.at(-1).x - points.at(-2).x, y:2 * points.at(-1).y - points.at(-2).y},
    ];
    const out = [points[0]];
    for (let k = 1; k < ext.length - 2; k++){
      const [p0, p1, p2, p3] = [ext[k - 1], ext[k], ext[k + 1], ext[k + 2]];
      const knot = (a, b) => Math.max(1e-6, Math.sqrt(dist(a, b)));
      const t0 = 0, t1 = t0 + knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3);
      const n = Math.max(2, Math.ceil(dist(p1, p2) / step));
      for (let s = 1; s <= n; s++){
        const t = t1 + (t2 - t1) * s / n;
        const mix = (a, b, ta, tb) => ({x:(a.x * (tb - t) + b.x * (t - ta)) / (tb - ta), y:(a.y * (tb - t) + b.y * (t - ta)) / (tb - ta)});
        const a1 = mix(p0, p1, t0, t1), a2 = mix(p1, p2, t1, t2), a3 = mix(p2, p3, t2, t3);
        const b1 = mix(a1, a2, t0, t2), b2 = mix(a2, a3, t1, t3);
        out.push(mix(b1, b2, t1, t2));
      }
    }
    return out;
  }

  function planLeg(from, to, options){
    const {passable, soft, bounds, cell = 100, step = 50} = options;
    const leg = {points:[from, to], length:dist(from, to), ok:true, problem:null, softHits:[], route:'straight'};
    const fail = (code, zh, en) => Object.assign(leg, {ok:false, problem:{code, message:tr(zh, en)}});
    if (!passable(from.x, from.y)) return fail('shotBlocked', '起点机位压在墙上或不在房间内', 'The start shot is inside a wall or outside every room');
    if (!passable(to.x, to.y)) return fail('shotBlocked', '终点机位压在墙上或不在房间内', 'The end shot is inside a wall or outside every room');
    const straightClear = segmentClear(from, to, passable, step);
    const straightSoft = segmentSoftHits(from, to, soft, step, new Set());
    let points = null;
    if (straightClear && !straightSoft.size) points = [from, to];
    else {
      // 先按留出余量（四向各 150 mm 也可通行）找路，镜头离墙更远、平滑时有余地；窄门过不去时再按原始间距找。
      const comfort = (x, y) => passable(x, y) && passable(x + COMFORT, y) && passable(x - COMFORT, y) &&
        passable(x, y + COMFORT) && passable(x, y - COMFORT);
      for (const test of [comfort, passable]){
        const grid = gridPath(from, to, {passable:test, soft, bounds, cell});
        if (!grid) continue;
        points = stringPull(grid, soft ? (x, y) => test(x, y) && !soft(x, y) : test);
        leg.route = 'detour';
        break;
      }
      if (!points && straightClear) points = [from, to];
    }
    if (!points) return fail('unreachable', '两个机位之间没有可走的通道（被墙或挑空隔开）', 'No walkable passage links these shots (walls or a void are in the way)');
    // 平滑后逐点复查：先整段 Catmull-Rom，擦到墙角时改为只在拐角附近圆滑，仍不行退回已验证的折线。
    // 平滑曲线不能新压到折线没有经过的家具。
    const allowed = new Set(soft ? densify(points, step).map(point => soft(point.x, point.y)).filter(Boolean) : []);
    const clearPath = path => path.every(point => passable(point.x, point.y) && (!soft || !soft(point.x, point.y) || allowed.has(soft(point.x, point.y))));
    let path = catmullRom(points, step);
    leg.smoothed = points.length > 2;
    if (!clearPath(path)){
      path = null;
      for (const reach of [400, 250, 120]){
        const candidate = catmullRom(cornerPoints(points, reach), step);
        if (clearPath(candidate)){ path = candidate; break; }
      }
      if (!path){ path = densify(points, step); leg.smoothed = false; }
    }
    const blocked = path.filter(point => !passable(point.x, point.y)).length;
    leg.points = path;
    leg.length = polylineLength(path);
    leg.blockedSamples = blocked;
    if (blocked) return fail('wall', '路线穿墙', 'The route passes through a wall');
    const hits = new Set();
    for (let i = 1; i < path.length; i++) segmentSoftHits(path[i - 1], path[i], soft, step, hits);
    leg.softHits = [...hits];
    return leg;
  }
  // 在每个拐点前后 reach 毫米处加控制点，曲线只在拐角附近转弯，贴近已验证的折线。
  function cornerPoints(points, reach){
    if (points.length < 3) return points.slice();
    const out = [points[0]];
    for (let i = 1; i < points.length - 1; i++){
      const a = points[i - 1], p = points[i], b = points[i + 1];
      const before = Math.min(reach, dist(a, p) / 3), after = Math.min(reach, dist(p, b) / 3);
      const la = dist(a, p) || 1, lb = dist(p, b) || 1;
      out.push({x:p.x + (a.x - p.x) * before / la, y:p.y + (a.y - p.y) * before / la}, p,
        {x:p.x + (b.x - p.x) * after / lb, y:p.y + (b.y - p.y) * after / lb});
    }
    out.push(points.at(-1));
    return out;
  }
  function densify(points, step){
    const out = [points[0]];
    for (let i = 1; i < points.length; i++){
      const a = points[i - 1], b = points[i], n = Math.max(1, Math.ceil(dist(a, b) / step));
      for (let s = 1; s <= n; s++) out.push({x:lerp(a.x, b.x, s / n), y:lerp(a.y, b.y, s / n)});
    }
    return out;
  }

  // shots: [{id,name,pose:{x,y,height,yaw,pitch,fov}}]；返回可检查的路线计划与时间轴。
  function planRoute(shots, {passable, soft, bounds, cell = 100, step = 50, speed = .8, hold = 1.2} = {}){
    const legs = [], problems = [];
    const box = bounds || (() => {
      const xs = shots.map(shot => shot.pose.x), ys = shots.map(shot => shot.pose.y);
      return {x0:Math.min(...xs) - 3000, y0:Math.min(...ys) - 3000, x1:Math.max(...xs) + 3000, y1:Math.max(...ys) + 3000};
    })();
    if (shots.length < 2) problems.push({code:'tooFew', leg:-1, message:tr('路线至少需要 2 个机位', 'A route needs at least 2 shots')});
    for (let i = 0; i < shots.length - 1; i++){
      const a = shots[i], b = shots[i + 1];
      const leg = planLeg(a.pose, b.pose, {passable, soft, bounds:box, cell, step});
      leg.from = a.id; leg.to = b.id; leg.index = i;
      legs.push(leg);
      if (leg.problem) problems.push({...leg.problem, leg:i, message:`${a.name} → ${b.name}：${leg.problem.message}`});
    }
    // 时间轴：每个机位停留 hold 秒，路段按 speed（米/秒）匀速行进，最短 1 秒。
    const timeline = [];
    let t = 0;
    for (let i = 0; i < shots.length; i++){
      timeline.push({kind:'hold', shot:i, start:t, duration:hold});
      t += hold;
      if (i < legs.length){
        const duration = Math.max(1, legs[i].length / 1000 / speed);
        timeline.push({kind:'travel', leg:i, start:t, duration});
        t += duration;
      }
    }
    const length = legs.reduce((sum, leg) => sum + leg.length, 0);
    const warnings = legs.flatMap((leg, i) => leg.softHits.length ? [{code:'furniture', leg:i,
      message:tr(`${shots[i].name} → ${shots[i + 1].name}：镜头穿过 ${leg.softHits.join('、')}`,
        `${shots[i].name} → ${shots[i + 1].name}: the camera passes through ${leg.softHits.join(', ')}`)}] : []);
    return {ok:shots.length >= 2 && !problems.length, shots:shots.map(shot => ({id:shot.id, name:shot.name, pose:{...shot.pose}})),
      legs, length, duration:t, timeline, problems, warnings, speed, hold};
  }

  // 沿折线按弧长取点，并给出前方 lookAhead 毫米处的行进朝向。
  function pointAlong(points, distance, lookAhead = 600){
    const at = d => {
      let left = Math.max(0, d);
      for (let i = 1; i < points.length; i++){
        const a = points[i - 1], b = points[i], len = dist(a, b);
        if (left <= len || i === points.length - 1){
          const t = len ? Math.min(1, left / len) : 0;
          return {x:lerp(a.x, b.x, t), y:lerp(a.y, b.y, t)};
        }
        left -= len;
      }
      return {...points.at(-1)};
    };
    const here = at(distance);
    const total = polylineLength(points);
    const ahead = at(Math.min(total, distance + lookAhead)), behind = at(Math.max(0, distance - lookAhead * .3));
    const dx = ahead.x - behind.x, dy = ahead.y - behind.y;
    return {...here, heading:Math.hypot(dx, dy) > 1 ? headingOf(dx, dy) : null};
  }

  // 时间 t（秒）处的相机位姿；停留段为机位原样，行进段朝向在机位朝向与行进方向之间平滑过渡。
  function poseAt(plan, time){
    const {timeline, shots, legs} = plan;
    if (!timeline.length) return null;
    const clampT = Math.max(0, Math.min(plan.duration, time));
    let span = timeline.find(item => clampT < item.start + item.duration) || timeline.at(-1);
    if (span.kind === 'hold'){
      const {pose} = shots[span.shot];
      return {x:pose.x, y:pose.y, height:pose.height, yaw:wrap(pose.yaw), pitch:pose.pitch, fov:pose.fov ?? 45, shot:span.shot, leg:null};
    }
    const leg = legs[span.leg], A = shots[span.leg].pose, B = shots[span.leg + 1].pose;
    const u = span.duration ? Math.min(1, (clampT - span.start) / span.duration) : 1;
    const along = pointAlong(leg.points, travelEase(u) * leg.length);
    const s = smoothstep(u);
    // 行进方向权重：首尾各约 30% 的时间里从机位朝向转到前进方向，再转回下一个机位朝向。
    const w = leg.route === 'detour' || leg.length > 1500 ? smoothstep(Math.min(1, u / .3, (1 - u) / .3)) : 0;
    const base = lerpAngle(A.yaw, B.yaw, s);
    const yaw = along.heading === null ? base : lerpAngle(base, along.heading, w);
    return {x:along.x, y:along.y, height:lerp(A.height, B.height, s), yaw:wrap(yaw),
      pitch:lerp(lerp(A.pitch, B.pitch, s), 0, w), fov:lerp(A.fov ?? 45, B.fov ?? 45, s), shot:null, leg:span.leg};
  }
  const frameCount = (plan, fps) => Math.max(1, Math.round(plan.duration * fps));

  const api = {segmentClear, gridPath, stringPull, catmullRom, planLeg, planRoute, pointAlong, poseAt, frameCount,
    lerpAngle, wrap, travelEase, headingOf, polylineLength, TAU};
  globalThis.InteriorCameraRoute = api;
  if (globalThis.App) globalThis.App.cameraRoute = api;
})();
