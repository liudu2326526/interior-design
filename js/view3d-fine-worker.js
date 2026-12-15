// 精细预览接触阴影的后台线程（module worker）。主线程只负责收集网格和上传纹理，
// 体素化在这里完成，页面不会因大户型或大模型卡顿。
// 消息：
//   主 → 工：{type:'geoms', geoms:[{id, positions, index}]}（新几何分批先到）
//            {type:'build', job, dims, lo, inv, geoms:[…], items:[{id, matrices, layer}], staticOnly}
//            {type:'cancel'}  {type:'drop'}（清空几何与静态缓存）
//   工 → 主：{type:'ready'}  {type:'done', job, vox, triangles, staticHit, ms}
//            {type:'missing', job, ids}（几何已被淘汰，主线程补发）  {type:'error', job, message}
import {buildField} from './view3d-voxel.js?v=1';

const BUDGET_BYTES = 96*1024*1024;   // 几何缓存上限，超出时淘汰最久未用的
const SLICE_MS = 8;

const geoms = new Map();             // id → {positions, index, bytes, used}
let cache = {key:null, vox:null};    // 静态层体素场
let latest = 0, queued = null, running = false, tick = 0;

const yieldTask = () => new Promise(resolve => {
  const channel = new MessageChannel();
  channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
  channel.port2.postMessage(0);
});

function remember(list){
  for (const {id, positions, index} of list ?? []){
    geoms.set(id, {positions, index, bytes:positions.byteLength + (index?.byteLength ?? 0), used:tick});
  }
}

function evict(keep){
  let total = 0;
  for (const entry of geoms.values()) total += entry.bytes;
  if (total <= BUDGET_BYTES) return;
  for (const [id, entry] of [...geoms].sort((a, b) => a[1].used - b[1].used)){
    if (total <= BUDGET_BYTES) break;
    if (keep.has(id)) continue;
    geoms.delete(id);
    total -= entry.bytes;
  }
}

async function run(job){
  const started = performance.now();
  tick++;
  const ids = new Set(job.items.map(item => item.id));
  const missing = [...ids].filter(id => !geoms.has(id));
  if (missing.length){ postMessage({type:'missing', job:job.job, ids:missing}); return; }
  for (const id of ids) geoms.get(id).used = tick;
  const view = new Map([...ids].map(id => [id, geoms.get(id)]));
  const steps = buildField({...job, geoms:view}, cache);
  let slice = performance.now(), result;
  for (;;){
    const next = steps.next();
    if (next.done){ result = next.value; break; }
    if (performance.now() - slice > SLICE_MS){
      await yieldTask();
      // 新任务或取消到来时直接丢弃本任务，不回传过期结果。
      if (latest !== job.job) return;
      slice = performance.now();
    }
  }
  evict(ids);
  if (result.missing.length){ postMessage({type:'missing', job:job.job, ids:result.missing}); return; }
  postMessage({type:'done', job:job.job, vox:result.vox.buffer, dims:job.dims, triangles:result.triangles,
    staticHit:result.staticHit, staticOnly:Boolean(job.staticOnly), ms:performance.now() - started}, [result.vox.buffer]);
}

async function pump(){
  if (running) return;
  running = true;
  try {
    while (queued){
      const job = queued;
      queued = null;
      try { await run(job); }
      catch (error){ postMessage({type:'error', job:job.job, message:String(error?.message ?? error)}); }
    }
  } finally { running = false; }
}

self.onmessage = ({data}) => {
  if (!data) return;
  if (data.type === 'cancel'){ latest = -1; queued = null; return; }
  if (data.type === 'drop'){ geoms.clear(); cache = {key:null, vox:null}; return; }
  if (data.type === 'geoms'){ remember(data.geoms); return; }
  if (data.type !== 'build') return;
  remember(data.geoms);
  latest = data.job;
  queued = data;
  pump();
};

postMessage({type:'ready'});
