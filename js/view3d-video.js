// 机位路线视频：逐帧确定性渲染（合成时间戳），WebCodecs 编码并封装为 MP4；
// 不支持时退回 MediaRecorder WebM（实时录制），再退回由调用方导出各机位 PNG。
// 只在导出时按需加载；mp4-muxer 经 index.html 的导入映射指向 vendor 目录。

// 编码器阶梯：H.264 High → Main → Baseline → VP9 → AV1，第一个受支持的配置胜出。
const LADDER = [
  {codec:'avc1.640028', muxer:'avc', label:'H.264 High'},
  {codec:'avc1.4d0028', muxer:'avc', label:'H.264 Main'},
  {codec:'avc1.42e01f', muxer:'avc', label:'H.264 Baseline', maxPixels:1280 * 720},
  {codec:'avc1.42e028', muxer:'avc', label:'H.264 Baseline'},
  {codec:'vp09.00.40.08', muxer:'vp9', label:'VP9'},
  {codec:'av01.0.08M.08', muxer:'av1', label:'AV1'},
];
const RECORDER_TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
const tr = (zh, en) => globalThis.App?.core?.tr ? globalThis.App.core.tr(zh, en) : zh;
const aborted = () => new DOMException('Export cancelled', 'AbortError');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function bitrateFor(width, height, fps){
  return Math.round(Math.max(.6e6, Math.min(10e6, width * height / (1280 * 720) * 4e6 * fps / 30)));
}

export async function probeCodec(width, height, fps){
  if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function') return null;
  for (const entry of LADDER){
    if (entry.maxPixels && width * height > entry.maxPixels) continue;
    const config = {codec:entry.codec, width, height, bitrate:bitrateFor(width, height, fps), framerate:fps,
      ...(entry.muxer === 'avc' ? {avc:{format:'avc'}} : {})};
    try {
      const result = await VideoEncoder.isConfigSupported(config);
      if (result?.supported) return {...entry, config:result.config || config};
    } catch { /* 该配置不受支持，试下一个 */ }
  }
  return null;
}

// 左下角烧录说明（示意、估算项、试搭预览未应用）；返回绘制好的 2D 画布。
export function paintCaption(context, notes){
  const {width, height} = context.canvas;
  const text = notes.filter(Boolean).join(' · ');
  if (!text) return;
  const size = Math.max(12, Math.min(40, Math.round(height / 36)));
  const pad = Math.round(size * .55);
  context.save();
  context.font = `600 ${size}px -apple-system, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`;
  context.textBaseline = 'middle';
  const boxWidth = Math.min(width - pad * 2, context.measureText(text).width + pad * 2), boxHeight = Math.round(size * 1.6);
  const x = pad, y = height - pad - boxHeight;
  context.fillStyle = 'rgba(28,25,22,.62)';
  if (context.roundRect){ context.beginPath(); context.roundRect(x, y, boxWidth, boxHeight, size * .35); context.fill(); }
  else context.fillRect(x, y, boxWidth, boxHeight);
  context.fillStyle = '#fffaf2';
  context.fillText(text, x + pad, y + boxHeight / 2, boxWidth - pad * 2);
  context.restore();
}

function compositor(width, height, notes){
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d', {alpha:false});
  return {canvas, draw(source){
    context.drawImage(source, 0, 0, width, height);
    paintCaption(context, notes);
    return canvas;
  }};
}

async function encodeMp4({render, frames, width, height, fps, notes, signal, onProgress, codec}){
  const {Muxer, ArrayBufferTarget} = await import('mp4-muxer');
  const muxer = new Muxer({target:new ArrayBufferTarget(), video:{codec:codec.muxer, width, height, frameRate:fps},
    fastStart:'in-memory', firstTimestampBehavior:'offset'});
  let failure = null;
  const encoder = new VideoEncoder({output:(chunk, meta) => muxer.addVideoChunk(chunk, meta), error:error => { failure = error; }});
  const paint = compositor(width, height, notes);
  try {
    encoder.configure(codec.config);
    const step = 1e6 / fps;
    for (let i = 0; i < frames; i++){
      if (signal?.aborted) throw aborted();
      if (failure) throw failure;
      const source = render(i, i * 1000 / fps);
      const frame = new VideoFrame(paint.draw(source), {timestamp:Math.round(i * step), duration:Math.round((i + 1) * step) - Math.round(i * step)});
      encoder.encode(frame, {keyFrame:i % Math.round(2 * fps) === 0});
      frame.close();
      while (encoder.encodeQueueSize > 4 && !failure){
        await Promise.race([new Promise(resolve => encoder.addEventListener('dequeue', resolve, {once:true})), sleep(50)]);
      }
      onProgress?.((i + 1) / frames);
      // 让出主线程，进度与取消按钮保持可响应。
      if (i % 4 === 3) await sleep(0);
    }
    await encoder.flush();
    if (failure) throw failure;
    muxer.finalize();
    return new Blob([muxer.target.buffer], {type:'video/mp4'});
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
}

async function recordWebm({render, frames, width, height, fps, notes, signal, onProgress}){
  if (typeof MediaRecorder !== 'function') return null;
  const type = RECORDER_TYPES.find(item => MediaRecorder.isTypeSupported?.(item));
  if (!type) return null;
  const paint = compositor(width, height, notes);
  const stream = paint.canvas.captureStream?.(0);
  const track = stream?.getVideoTracks()[0];
  if (!track) return null;
  const chunks = [];
  const recorder = new MediaRecorder(stream, {mimeType:type, videoBitsPerSecond:bitrateFor(width, height, fps)});
  recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
  const stopped = new Promise(resolve => { recorder.onstop = resolve; });
  paint.draw(render(0, 0));
  recorder.start();
  try {
    for (let i = 0; i < frames; i++){
      if (signal?.aborted) throw aborted();
      paint.draw(render(i, i * 1000 / fps));
      track.requestFrame?.();
      onProgress?.((i + 1) / frames);
      await sleep(1000 / fps);   // 实时录制：按帧间隔等待，后台标签页会掉帧
    }
  } finally {
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
    track.stop();
  }
  return new Blob(chunks, {type:type.split(';')[0]});
}

// render(i, nowMs) 渲染第 i 帧并返回画布。返回 {blob, container, codec, label, frames, realtime} 或 null（需导出静帧）。
export async function exportVideo({render, frames, width, height, fps, notes = [], signal, onProgress, onStage} = {}){
  const w = Math.max(2, Math.round(width / 2) * 2), h = Math.max(2, Math.round(height / 2) * 2);
  const options = {render, frames, width:w, height:h, fps, notes, signal, onProgress};
  const errors = [];
  const codec = await probeCodec(w, h, fps);
  if (codec){
    onStage?.(tr(`正在编码 MP4（${codec.label}）`, `Encoding MP4 (${codec.label})`));
    try {
      const blob = await encodeMp4({...options, codec});
      return {blob, container:'mp4', codec:codec.codec, label:codec.label, frames, width:w, height:h, realtime:false};
    } catch (error){
      if (error?.name === 'AbortError') throw error;
      errors.push(error);
    }
  }
  onStage?.(tr('浏览器不支持 MP4 编码，改用实时录制 WebM', 'MP4 encoding is unavailable; recording WebM in real time'));
  try {
    const blob = await recordWebm(options);
    if (blob?.size) return {blob, container:'webm', codec:blob.type, label:'WebM', frames, width:w, height:h, realtime:true};
  } catch (error){
    if (error?.name === 'AbortError') throw error;
    errors.push(error);
  }
  return {blob:null, container:null, errors};
}

// 视频文件头检查（测试与诊断用）：MP4 的 ftyp 盒或 WebM 的 EBML 头。
export async function videoSignature(blob){
  const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  if (String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp') return 'mp4';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm';
  return null;
}
