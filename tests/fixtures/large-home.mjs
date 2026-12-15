/* ============================================================
 * 大户型性能夹具（spec 2026-12-14 §5）：把一套户型（默认 data/125c-plan.json）按 cols×rows 拼接，
 * 每块整体平移，房间编号加 -<列><行> 后缀；可选再叠成两层的复式结构。
 * 纯函数，无依赖：Node 单元测试和浏览器性能检查（tests/perf-browser.js，?suite=perf）共用。
 * 只用于测量，不是真实户型：入户门只保留第一块的，openingModels / wallMountIds 等按序号引用的字段不复制。
 * ============================================================ */

const shift = ([x, y], dx, dy) => [x + dx, y + dy];

function wallExtent(plan){
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const wall of plan.walls || []){
    if (Array.isArray(wall)){ add(wall[0], wall[1]); add(wall[2], wall[3]); }
    else if (wall?.from && wall?.to){ add(...wall.from); add(...wall.to); }
  }
  return {x0, y0, x1, y1};
}

function moveSpan(item, dx, dy){
  if (Array.isArray(item)) return [item[0] + dx, item[1] + dy, item[2] + dx, item[3] + dy, ...item.slice(4)];
  return {...item, from:shift(item.from, dx, dy), to:shift(item.to, dx, dy)};
}

function moveRect(item, dx, dy){
  const [x0, y0, x1, y1] = item.rect;
  const moved = {...item, rect:[x0 + dx, y0 + dy, x1 + dx, y1 + dy]};
  if (Array.isArray(item.h)) moved.h = shift(item.h, dx, dy);
  return moved;
}

// 返回新的 Plan 对象；gap 为相邻两块外墙之间的空隙（mm）。
export function largeHomePlan(base, {cols = 2, rows = 2, gap = 1000, name} = {}){
  const extent = wallExtent(base);
  const stepX = extent.x1 - extent.x0 + gap, stepY = extent.y1 - extent.y0 + gap;
  const plan = {
    version:base.version ?? 1,
    name:name || `${base.name || '户型'} · ${cols}×${rows} 拼接（性能测试）`,
    bounds:{x:base.bounds.x, y:base.bounds.y, w:base.bounds.w + (cols - 1) * stepX, h:base.bounds.h + (rows - 1) * stepY},
    walls:[], wins:[], doors:[], slides:[], rooms:[],
    materials:structuredClone(base.materials || {}),
  };
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++){
    const dx = i * stepX, dy = j * stepY, suffix = `-${i}${j}`, first = i === 0 && j === 0;
    for (const wall of base.walls || []) plan.walls.push(moveSpan(wall, dx, dy));
    for (const win of base.wins || []) plan.wins.push(moveSpan(win, dx, dy));
    for (const door of base.doors || []){
      const moved = moveRect(door, dx, dy);
      if (!first) delete moved.entry;
      plan.doors.push(moved);
    }
    for (const slide of base.slides || []) plan.slides.push(moveRect(slide, dx, dy));
    for (const room of base.rooms || []){
      const moved = {...structuredClone(room), id:room.id + suffix, name:(room.name || room.id) + suffix,
        poly:room.poly.map(p => shift(p, dx, dy))};
      if (Array.isArray(room.at)) moved.at = shift(room.at, dx, dy);
      if (room.bay?.roomId) moved.bay = {...room.bay, roomId:room.bay.roomId + suffix};
      plan.rooms.push(moved);
    }
  }
  return plan;
}

const polygonArea = poly => Math.abs(poly.reduce((sum, [x, y], i) => {
  const [nx, ny] = poly[(i + 1) % poly.length];
  return sum + x * ny - nx * y;
}, 0)) / 2;

// 每个够大的房间在 at 附近摆一组常见家具（3×2 网格），确定性，不检查碰撞。
const SET = [
  ['sofa', 1700, 880], ['coffeetable', 1000, 550], ['armchair', 850, 850],
  ['sidetable', 500, 500], ['plant', 500, 500], ['cabinet', 1000, 400],
];
export function largeHomeFurniture(plan, {perRoom = 6, minAreaMm2 = 6e6} = {}){
  const items = [];
  for (const room of plan.rooms){
    if (!Array.isArray(room.at) || polygonArea(room.poly) < minAreaMm2) continue;
    for (let k = 0; k < Math.min(perRoom, SET.length); k++){
      const [type, w, d] = SET[k], col = k % 3, row = Math.floor(k / 3);
      items.push({id:`perf-${room.id}-${k}`, type, cx:room.at[0] + (col - 1) * 1100, cy:room.at[1] + (row - .5) * 1100, w, d, rot:0});
    }
  }
  return items;
}

// 两层复式结构（tests/fixtures/duplex-sample.json 的形状）：两层用同一平面，上层抬高 floorHeight。
export function largeHomeBuilding(plan, furniture = [], {floors = 2, floorHeight = 3200} = {}){
  return {
    version:1, activeFloorId:'floor-1',
    floors:Array.from({length:floors}, (_, k) => ({
      id:`floor-${k + 1}`, name:`第 ${k + 1} 层`, elevation:k * floorHeight, elevationSource:'user',
      plan:{...structuredClone(plan), name:`${plan.name} · ${k + 1} 层`},
      state:{furniture:structuredClone(furniture).map(item => ({...item, id:`${item.id}-f${k + 1}`}))},
      voids:[],
    })),
    stairs:[],
  };
}

export function largeHomeStats(plan, furniture = []){
  return {rooms:plan.rooms.length, walls:plan.walls.length, wins:plan.wins.length, doors:plan.doors.length,
    slides:plan.slides.length, furniture:furniture.length};
}
