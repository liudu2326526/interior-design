#!/usr/bin/env node
/* ============================================================
 * 零依赖自测跑分器
 *   1. 运行跨浏览器与服务端共享的水电单元测试
 *   2. 用 Node 静态服务和系统 Chrome 运行 tests/selftest.html
 *   3. 从 <pre id="result"> 解析浏览器断言；失败退出码 1
 * 不安装任何依赖，端口由系统分配，路径全部相对项目根拼接。
 * ============================================================ */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, stat, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.STUDIO_TEST_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
// STUDIO_TEST_SUITE=duplex,finePreview 只跑这些前缀的浏览器检查（并跳过单元测试）；
// 不设时跑默认全集。perf 不在默认全集里，要显式 STUDIO_TEST_SUITE=perf。
// STUDIO_TEST_DUPLEX_ONLY=1 是旧写法，等同 STUDIO_TEST_SUITE=duplex。
const SUITE = (process.env.STUDIO_TEST_SUITE || (process.env.STUDIO_TEST_DUPLEX_ONLY === '1' ? 'duplex' : ''))
  .split(',').map(s => s.trim()).filter(Boolean);
const PAGE = '/tests/selftest.html' + (SUITE.length ? '?suite=' + encodeURIComponent(SUITE.join(',')) : '');
// 整轮浏览器自测的上限，只在页面本身卡死时兜底：正常结束时 done 一到就返回，上限不影响耗时。
// 单条检查有自己的上限（selftest.html check()：默认 90 秒，导出、精细预览等慢检查 150–180 秒），超时后中止
// 并记一条失败、继续后面的检查。整轮上限必须明显大于「正常整轮耗时（Linux 约 155 秒）+ 一条慢检查超时
// （180 秒）+ 中止收尾与重载（约 30 秒）」，否则一条慢检查超时就会让整轮作废、丢掉其余结果。
// 大户型性能检查（perf）也在此上限内；可用 STUDIO_TEST_TIMEOUT_MS 覆盖。
const RESULT_TIMEOUT_MS = Number(process.env.STUDIO_TEST_TIMEOUT_MS) || 600000;
// 固定窗口尺寸：无头 Chrome 默认约 800×600，iframe 只有 763 px，落在 ≤1100 px 的抽屉布局，
// 且离 ≤760 px 的工具栏断点只差 3 px，滚动条或边距稍变就换布局，Mac 与 Linux 也不一致。
// 固定为宽屏桌面：iframe 为 1120 px（selftest.html 的固定宽度），走资料库、属性面板常驻的桌面布局，
// 与设计师日常使用的屏幕一致；窄屏与手机布局由 toolbar.mobileEditingCommands 自行缩放 iframe 验证。
const WINDOW = {width:1440, height:1000};
// 默认用 SwiftShader 软件渲染，各机器结果一致；STUDIO_TEST_GPU=1 改用本机显卡（性能检查用）。
const GPU = process.env.STUDIO_TEST_GPU === '1';
const unitCases = ['mep-model', 'mep-rules', 'mep-routing', 'mep-opening-routing', 'mep-elevated-furniture',
  'mep-schematic', 'mep-export', 'plan-roundtrip', 'appearance-model', 'appearance-catalog', 'assistant-appearance',
  'view3d-voxel', 'large-home', 'decor-placement', 'camera-model', 'camera-route', 'lamp-model', 'room-framing', 'view3d-art-cache'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

function runUnitCases(){
  return new Promise((resolve, reject) => {
    const files = unitCases.map(name => join(ROOT, 'tests', name + '.mjs'));
    const child = spawn(process.execPath, ['--test', ...files], {cwd:ROOT, stdio:'inherit'});
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve() : reject(new Error('水电单元测试失败')));
  });
}

/* ---------------- 静态服务（只读，防路径穿越） ---------------- */
function serve(){
  return new Promise((ok, bad) => {
    const server = createServer(async (req, res) => {
      try {
        const url = new URL(req.url || '/', 'http://127.0.0.1');
        let rel = decodeURIComponent(url.pathname);
        if (rel.endsWith('/')) rel += 'index.html';
        const file = resolve(join(ROOT, rel));
        const inside = file === ROOT || file.startsWith(ROOT + sep);
        if (!inside || !isAbsolute(file)) { res.writeHead(403); return res.end('forbidden'); }
        const st = await stat(file);
        if (!st.isFile()) { res.writeHead(404); return res.end('not found'); }
        const body = await readFile(file);
        res.writeHead(200, {
          'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
          'content-length': body.length,
          'cache-control': 'no-store',
        });
        res.end(body);
      } catch (e) {
        res.writeHead(404); res.end('not found');
      }
    });
    server.once('error', bad);
    server.listen(0, '127.0.0.1', () => ok(server));   // 端口 0 = 由系统分配空闲端口
  });
}

/* ---------------- Chrome 结果 ---------------- */
async function runChrome(url, profileDir){
  const chrome = spawn(CHROME, [
    '--headless=new', ...(GPU ? ['--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
    '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--mute-audio', '--user-data-dir=' + profileDir,
    '--window-size=' + WINDOW.width + ',' + WINDOW.height, '--force-device-scale-factor=1',
    '--remote-debugging-pipe', 'about:blank',
  ], {stdio:['ignore', 'ignore', 'pipe', 'pipe', 'pipe']});
  const [, , stderr, input, output] = chrome.stdio;
  const exited = new Promise(resolve => {
    chrome.once('exit', resolve);
    chrome.once('error', resolve);
  });
  let id = 0, buffer = '', log = '', failure;
  const pending = new Map();

  function fail(error){
    failure ||= error;
    for (const {reject} of pending.values()) reject(failure);
    pending.clear();
  }
  chrome.once('error', fail);
  chrome.once('exit', (code, signal) => fail(new Error('Chrome 提前退出 ' + (signal || code))));
  input.on('error', fail);
  output.on('error', fail);
  stderr.setEncoding('utf8').on('data', part => { log = (log + part).slice(-2000); });
  output.setEncoding('utf8').on('data', part => {
    const messages = (buffer + part).split('\0');
    buffer = messages.pop();
    for (const raw of messages){
      if (!raw) continue;
      let message;
      try { message = JSON.parse(raw); }
      catch (error){ fail(error); return; }
      const request = pending.get(message.id);
      if (!request) continue;
      pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    }
  });
  function send(method, params, sessionId){
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      const next = ++id;
      pending.set(next, {resolve, reject});
      input.write(JSON.stringify({id:next, method, params, sessionId}) + '\0');
    });
  }

  const commandTimeout = setTimeout(() => fail(new Error('Chrome 自测超时')), RESULT_TIMEOUT_MS + 10000);
  try {
    const {targetId} = await send('Target.createTarget', {url:'about:blank'});
    const {sessionId} = await send('Target.attachToTarget', {targetId, flatten:true});
    await send('Emulation.setDeviceMetricsOverride', {...WINDOW, deviceScaleFactor:1, mobile:false}, sessionId);
    const navigation = await send('Page.navigate', {url}, sessionId);
    if (navigation.errorText) throw new Error(navigation.errorText);
    const deadline = Date.now() + RESULT_TIMEOUT_MS;
    let latest;
    while (Date.now() < deadline){
      const response = await send('Runtime.evaluate', {
        expression:'document.querySelector("#result")?.textContent', returnByValue:true,
      }, sessionId);
      const raw = response.result?.value?.trim();
      if (raw){
        latest = JSON.parse(raw);
        if (!latest || !Array.isArray(latest.checks)) throw new Error('结果缺少 checks 数组');
        if (latest.done === true) return latest;
      }
      await delay(100);
    }
    if (!latest) throw new Error('自测未生成结果');
    return latest;
  } catch (error){
    if (log) console.error('Chrome stderr（末 2000 字）：\n' + log.trim());
    throw error;
  } finally {
    clearTimeout(commandTimeout);
    chrome.kill();
    const forceClose = setTimeout(() => chrome.kill('SIGKILL'), 2000);
    await exited;
    clearTimeout(forceClose);
    input.destroy();
    output.destroy();
    stderr.destroy();
  }
}

/* ---------------- 主流程 ---------------- */
let server = null;
let profileDir = null;
let exitCode = 0;

try {
  if (!SUITE.length) await runUnitCases();
  if (!existsSync(CHROME)) {
    console.log('SKIP: 未找到 Chrome（' + CHROME + '），跳过浏览器自测');
  } else {
    server = await serve();
    const port = server.address().port;
    const url = 'http://127.0.0.1:' + port + PAGE;
    profileDir = await mkdtemp(join(tmpdir(), 'studio-selftest-'));

    console.log('selftest: ' + url);
    const data = await runChrome(url, profileDir);
    const passed = data.checks.filter(c => c.ok).length;
    const failed = data.checks.length - passed;
    console.log('selftest: ' + passed + ' passed, ' + failed + ' failed');
    for (const c of data.checks) {
      const name = String(c && c.name || '(unnamed)');
      const detail = c && c.detail ? ' — ' + String(c.detail) : '';
      const ms = Number.isFinite(c && c.ms) ? ' (' + (c.ms / 1000).toFixed(1) + 's)' : '';
      console.log('  ' + (c && c.ok ? 'PASS' : 'FAIL') + '  ' + name + ms + detail);
    }
    if (data.done !== true) console.error('FAIL: 自测未跑完（done != true），结果可能不完整');
    if (data.done !== true || failed > 0 || passed === 0) exitCode = 1;
  }
} catch (e) {
  console.error('FAIL: ' + ((e && e.stack) || e));
  exitCode = 1;
} finally {
  if (server) {
    server.closeAllConnections?.();                 // 断开 Chrome 的 keep-alive，避免 close 挂住
    await new Promise(r => server.close(r));
  }
  if (profileDir) { try { await rm(profileDir, { recursive: true, force: true }); } catch (e) {} }
}

process.exitCode = exitCode;
