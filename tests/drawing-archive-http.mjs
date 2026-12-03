import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { renderPlanPng } from '../lib/plan-render.mjs';

const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xj1sAAAAASUVORK5CYII=';
const drawing = '原始图纸.png';
const ceilingDrawing = '天花平面.png';
const mepDrawing = '水电平面.png';
const noValidatorDrawing = '校验子任务缺失.png';
const note = '核实北面窗洞';
const wardrobeAsset = 'sweet-home-3d-blendswap-cc-by-wardrobe';
const serverPath = fileURLToPath(new URL('../server.mjs', import.meta.url));
const samplePlan = JSON.parse(await readFile(new URL('../data/empty-plan.json', import.meta.url)));
samplePlan.wins = [[-240,900,0,2200]];
samplePlan.furniture = [{type:'wardrobe',name:'固定柜体',cx:310,cy:1650,w:1500,d:600,rot:270}];
const windowAdvisories = [{where:'客厅西窗', detail:'请复尺柜高与窗台标高'}];
const zone = {
  id: 'north', name: '北侧边吊', poly: [[0, 0], [8000, 0], [8000, 500], [0, 500]],
  drop: 150, color: '#ededed',
};
const fixture = {id: 'light-1', type: 'downlight', zoneId: 'north', x: 2000, y: 250};
const ceilingRooms = drop => ({room1: {zones: [{...zone, drop}], edges: [], fixtures: [fixture]}});

async function availablePort() {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exit = once(child, 'exit');
  child.kill();
  await exit;
}

async function until(check) {
  for (let attempt = 0; attempt < 150; attempt++) {
    const value = await check();
    if (value) return value;
    await wait(30);
  }
  assert.fail('Timed out waiting for drawing review');
}

test('drawing jobs preserve all sources, verify recognition, and review after restart', { timeout: 30_000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'studio-drawing-archive-test-'));
  const runner = path.join(directory, 'codex.cjs');
  const trace = path.join(directory, 'trace.ndjson');
  const jobs = path.join(directory, 'jobs');
  const tokenFile = path.join(directory, 'bridge-token');
  const bridgeToken = 'test-drawing-archive-bridge';
  const serverChildren = [];
  t.after(async () => {
    await Promise.all(serverChildren.map(stop));
    await rm(directory, { recursive: true, force: true });
  });
  await writeFile(tokenFile, bridgeToken, { mode: 0o600 });
  await writeFile(runner, `#!/usr/bin/env node
    const { appendFileSync, readFileSync } = require('node:fs');
    const { execFileSync } = require('node:child_process');
    const { createHash } = require('node:crypto');
    const path = require('node:path');
    const readline = require('node:readline');
    if (process.argv[2] === '--version') return console.log('codex-cli 0.200.0');
    if (process.argv[2] === 'login') return console.log('Logged in using ChatGPT');
    const send = value => console.log(JSON.stringify(value));
    const answer = (id, result) => send({ id, result });
    readline.createInterface({ input: process.stdin }).on('line', line => {
      const { id, method, params } = JSON.parse(line);
      if (method === 'initialize') return answer(id, {});
      if (method === 'model/list') return answer(id, { data: [] });
      if (method === 'thread/start') return answer(id, { thread: { id: 'thread' } });
      if (method !== 'turn/start') return;
      const message = params.input[0].text;
      const images = params.input.slice(1).map(input => input.path);
      const source = images.find(file => path.basename(file) === ${JSON.stringify(drawing)});
      const ceilingSource = images.find(file => path.basename(file) === ${JSON.stringify(ceilingDrawing)});
      const mepSource = images.find(file => path.basename(file) === ${JSON.stringify(mepDrawing)});
      const reviewDrawing = images.find(file => path.basename(file) === 'review-plan.png');
      let ceilingTask;
      try { ceilingTask = JSON.parse(message); } catch {}
      const kind = ceilingTask?.stage === 'source-validation' ? 'source-validation' : ceilingTask?.stage
        ? 'ceiling-' + ceilingTask.stage
        : reviewDrawing ? 'review' : 'import';
      const ceilingTagged = kind === 'import' && message.includes(${JSON.stringify(ceilingDrawing)});
      const mepTagged = kind === 'import' && message.includes(${JSON.stringify(mepDrawing)});
      const unalignedMep = message.includes('unaligned-mep-test');
      const uncertainMep = message.includes('uncertain-mep-test');
      const plumbingOnly = message.includes('plumbing-only-test');
      const bothMep = message.includes('both-mep-test');
      const mepRoles = ['electrical_recognition', 'plumbing_recognition'];
      const mepRequested = mepRoles.every(role => message.includes(role));
      const observed = { kind, source, original: source && readFileSync(source).toString('base64'),
        note: message.includes(${JSON.stringify(note)}), ceilingSource,
        ceilingTagged, mepTagged, mepSource,
        mepOriginal: mepSource && readFileSync(mepSource).toString('base64'),
        validationSources: kind === 'source-validation' ? ceilingTask.sources.map(item => item.name) : undefined,
        windowCheck: kind === 'review' && /柜高 2200 mm（模型默认）/.test(message),
        reviewDrawing: reviewDrawing && createHash('sha256').update(readFileSync(reviewDrawing)).digest('hex'),
        ceilingOriginal: ceilingSource && readFileSync(ceilingSource).toString('base64'),
        ceilingTag: ceilingTask?.inputs?.sources?.find(item => item.kind === 'ceiling')?.name,
        ceilingCandidate: images[ceilingTask?.inputs?.ceilingImage - 1] };
      appendFileSync(process.env.STUDIO_DRAWING_TRACE, JSON.stringify(observed) + '\\n');
      let output;
      switch (kind) {
        case 'import': {
          const absent = {status:'absent'};
          const electrical = unalignedMep || uncertainMep ? {
            status:unalignedMep ? 'unaligned' : 'uncertain',
            warnings:['来源图中的标高尚未识别'],
            evidence:[{
              file:unalignedMep ? ${JSON.stringify(mepDrawing)} : ${JSON.stringify(drawing)},
              location:'第 1 页客厅',description:'符号含义待核实',
            }],
          } : mepTagged && !plumbingOnly ? {
            status:'found',
            alignment:'地插与客厅墙角标注对齐',
            mep:{version:1,devices:[{id:'floor-outlet',kind:'floorSocket',x:2200,y:2300,roomId:'room1'}]},
            evidence:[{file:${JSON.stringify(mepDrawing)},location:'第 1 页客厅',objectId:'floor-outlet',description:'一个地插符号'}],
          } : absent;
          const plumbing = plumbingOnly || bothMep ? {
            status:'found',
            alignment:'地漏与客厅两处墙角锚点对齐',
            mep:{version:1,devices:[{id:'floor-drain',kind:'floorDrain',x:3500,y:3200,roomId:'room1'}]},
            evidence:[{file:${JSON.stringify(mepDrawing)},location:'第 1 页客厅',objectId:'floor-drain',description:'一个地漏符号'}],
          } : absent;
          output = {
            ...${JSON.stringify(samplePlan)},
            ceilingRecognition: ceilingTagged
              ? {status: 'found', alignment: '已按两处墙角和门洞核对', rooms: ${JSON.stringify(ceilingRooms(150))}}
              : {status: 'absent', rooms: {}},
            mepRecognition: message.includes('missing-plumbing-result-test') ? {electrical} : {electrical,plumbing},
          };
          const asset = JSON.parse(execFileSync(process.execPath,[
            '.recognition/open-models.cjs','get',${JSON.stringify(wardrobeAsset)},
          ],{encoding:'utf8'}));
          output.furniture[0].modelId = asset.modelId;
          break;
        }
        case 'source-validation': {
          const candidatePath = path.join(process.cwd(), ceilingTask.candidateFile);
          const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
          const sources = ceilingTask.sources;
          const file = name => ({file:name, location:'第 1 页'});
          const checked = (domain, name, field, value) =>
            ({domain, status:'match', source:file(name), field, expected:value, actual:value});
          const absent = (domain, name) => ({domain, status:'absent', source:file(name), field:'无相关标注'});
          const width = sources.some(item => item.kind === 'mep') ? 7790 : 8000;
          const floor = sources.find(item => item.kind === 'floor').name;
          const ceilingSheet = sources.find(item => item.kind === 'ceiling');
          const waterSheet = sources.find(item => item.kind === 'mep');
          const mepCheck = candidate.mepMeta?.source === 'unavailable'
            ? {domain:'mep',status:'uncertain',source:file(waterSheet?.name ?? floor),field:'原图水电信息待核实'}
            : waterSheet ? checked('mep',waterSheet.name,'图示水电点位',candidate.mep.devices.length) : absent('mep',floor);
          output = {
            candidateVersion: ceilingTask.candidateVersion,
            summary: '原件核查完成',
            sources: sources.map(item => ({name:item.name, checked:true, evidence:'核查了原件的第 1 页'})),
            checks:[
              {...checked('structure',floor,'房间轮廓总宽',width), dimension:{scope:'exterior',axis:'x',value:width}},
              {...checked('structure',floor,'外包总宽',width+480), dimension:{scope:'model-envelope',axis:'x',value:width+480}},
              checked('openings',floor,'西窗数量',candidate.plan.wins.length),
              checked('furniture',floor,'固定柜体',candidate.furniture.length),
              mepCheck,
              ceilingSheet ? checked('ceiling',ceilingSheet.name,'北侧边吊',candidate.ceiling.rooms.room1.zones[0].drop) : absent('ceiling',floor),
            ],
          };
          break;
        }
        case 'review': output = {verdict: 'match', summary: '户型核对完成', advisories: ${JSON.stringify(windowAdvisories)}}; break;
        case 'ceiling-recognize':
          output = ceilingSource
            ? {status: 'found', alignment: '已按两处墙角和门洞核对', rooms: ${JSON.stringify(ceilingRooms(150))}}
            : {status: 'absent', rooms: {}};
          break;
        case 'ceiling-generate':
          output = {rooms: ${JSON.stringify(ceilingRooms(120))}, warnings: ['需现场核对净高']};
          break;
        case 'ceiling-review':
          output = ceilingSource
            ? {verdict: 'differ', summary: '图纸下吊量为 160 mm', rooms: ${JSON.stringify(ceilingRooms(160))}}
            : {verdict: 'match', summary: '已按房间和家具布局检查草案'};
          break;
      }
      answer(id, { turn: { id: 'turn', status: 'inProgress' } });
      const hasValidator = kind === 'source-validation' &&
        !ceilingTask.sources.some(item => item.name === ${JSON.stringify(noValidatorDrawing)});
      if (kind === 'import' || hasValidator) {
        if (kind === 'import') {
          const resources = path.join(process.cwd(), '.recognition');
          for (const prompt of ['common.md', 'ceiling-recognize.md', 'mep-recognize.md',
            'electrical-recognize.md', 'plumbing-recognize.md']) {
            readFileSync(path.join(resources, 'prompts', prompt));
          }
          readFileSync(path.join(resources, 'catalog.cjs'));
        }
        const roles = kind === 'import' ? ['structure', 'furniture',
          ...(message.includes('skip-ceiling-role-test') ? [] : ['ceiling_recognition']),
          ...(mepTagged || uncertainMep || mepRequested
            ? mepRoles.filter(role => !message.includes('skip-' + role + '-test')) : [])]
          : ['source_validation'];
        for (const role of roles) {
          for (const kind of ['started', 'completed']) {
            send({method:'item/completed', params:{threadId:'thread', turnId:'turn',
              item:{type:'subAgentActivity', id:role+'-'+kind, kind, agentPath:'/root/'+role, agentThreadId:'id-'+role}}});
          }
        }
      }
      send({ method: 'item/completed', params: { threadId: 'thread', turnId: 'turn',
        item: { type: 'agentMessage', id: 'answer', phase: 'final_answer', text: JSON.stringify(output) } } });
      send({ method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn', status: 'completed' } } });
    });
  `, { mode: 0o700 });

  async function start() {
    const port = await availablePort();
    const child = spawn(process.execPath, [serverPath], {
      env: { ...process.env, CODEX_PATH: runner, PORT: String(port), STUDIO_IMPORT_JOBS_DIR: jobs,
        STUDIO_PUBLIC_BRIDGE_TOKEN_FILE: tokenFile, STUDIO_PLAN_REVIEW: 'on', STUDIO_DRAWING_TRACE: trace },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    serverChildren.push(child);
    await once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) });
    return {
      child,
      request: (route, { method = 'GET', data, remote = true } = {}) => fetch(`http://127.0.0.1:${port}${route}`, {
        method,
        headers: remote ? { 'x-studio-public-owner': 'remote-owner', 'x-studio-public-bridge': bridgeToken } : {},
        body: data === undefined ? undefined : JSON.stringify(data),
        signal: AbortSignal.timeout(5000),
      }),
    };
  }

  const first = await start();
  const noFloor = await first.request('/api/jobs/plan-import', {
    method: 'POST', data: { files: [{ name: ceilingDrawing, data: image, kind: 'ceiling' }], note },
  });
  assert.equal(noFloor.status, 400);
  const response = await first.request('/api/jobs/plan-import', {
    method: 'POST', data: { files: [
      {name: ceilingDrawing, data: image, kind: 'ceiling'}, {name: drawing, data: image},
    ], note },
  });
  assert.equal(response.status, 202);
  const { id } = await response.json();
  assert.match(id, /^import-[a-f0-9-]{36}$/);
  const jobPath = path.join(jobs, id);
  const source = path.join(jobPath, 'source', drawing);
  const ceilingSource = path.join(jobPath, 'source', ceilingDrawing);
  const route = '/api/jobs/' + id;
  const reviewRoute = route + '/review';
  assert.deepEqual(await readFile(source), Buffer.from(image, 'base64'));
  assert.deepEqual(await readFile(ceilingSource), Buffer.from(image, 'base64'));
  assert.equal((await stat(source)).mode & 0o777, 0o600);
  const archive = JSON.parse(await readFile(path.join(jobPath, 'source', '.upload.json'), 'utf8'));
  assert.equal(archive.files.find(file => file.name === ceilingDrawing).kind, 'ceiling');

  async function waitForReview(instance, url = reviewRoute) {
    return until(async () => {
      const latest = await instance.request(url);
      if (latest.status === 404) return null;
      assert.equal(latest.status, 200);
      return latest.json();
    });
  }
  const result = async (instance, url = route) => {
    const response = await instance.request(url);
    assert.equal(response.status, 200);
    return JSON.parse((await response.json()).chunks[0]);
  };
  function assertMepDraft(draft, recognitionSource = 'absent') {
    assert.equal(draft.mepMeta.source, 'generated');
    assert.equal(draft.mepMeta.estimated, true);
    assert.equal(draft.mepMeta.recognitionSource, recognitionSource);
    assert.ok(draft.mep.devices.some(device => device.system === 'power' && device.pending === true));
    assert.ok(draft.mep.pending.some(item => item.blocksExport === true && item.resolved === false));
    assert.equal(draft.mep.runs.length, 0);
    assert.ok(Object.values(draft.mep.settings?.site ?? {}).every(value => value !== true));
  }
  const automatic = await waitForReview(first);
  assert.equal(automatic.state, 'differ');
  assert.equal(automatic.rerun, true);
  assert.equal(automatic.ceilingMeta.source, 'drawing');
  assert.equal(automatic.fixed.ceiling.rooms.room1.zones[0].drop, 160);
  const baseline = await result(first);
  assert.equal(baseline.furniture[0].modelId, wardrobeAsset);
  assert.equal(automatic.fixed.furniture[0].modelId, wardrobeAsset);
  assert.equal(baseline.furniture[0].w, samplePlan.furniture[0].w);
  assert.equal(baseline.ceiling.rooms.room1.zones[0].drop, 150);
  assertMepDraft(baseline);
  assertMepDraft(automatic.fixed);
  assert.equal(baseline.sourceValidation.status, 'pass', JSON.stringify(baseline.sourceValidation));
  assert.equal(automatic.fixed.sourceValidation.status, 'pass', JSON.stringify(automatic.fixed.sourceValidation));
  assert.notEqual(automatic.fixed.sourceValidation.candidateVersion, baseline.sourceValidation.candidateVersion);
  await until(async () => access(path.join(jobPath, 'work')).then(() => false, () => true));
  await stop(first.child);

  const manifest = path.join(jobPath, 'job.json');
  const historical = JSON.parse(await readFile(manifest));
  const old = Date.now() - 10 * 24 * 60 * 60 * 1000;
  for (const key of ['createdAt', 'updatedAt', 'startedAt', 'finishedAt']) historical[key] = old;
  historical.review.updatedAt = old;
  await writeFile(manifest, JSON.stringify(historical));

  const restarted = await start();
  assert.equal((await restarted.request(route + '?cursor=1', { remote: false })).status, 404);
  const oldJob = await restarted.request(route + '?cursor=1');
  assert.equal(oldJob.status, 200);
  assert.equal((await oldJob.json()).phase, 'done');
  const listed = await restarted.request('/api/jobs/plan-import?id=' + id);
  assert.equal(listed.status, 200);
  assert.ok((await listed.json()).jobs.some(job => job.id === id));
  assert.equal((await restarted.request(reviewRoute, { method: 'POST' })).status, 202);
  const rerun = await waitForReview(restarted);
  assert.equal(rerun.state, 'differ');
  assert.deepEqual(rerun.advisories, windowAdvisories);
  assert.equal(rerun.ceilingMeta.reviewSummary, '图纸下吊量为 160 mm');
  assert.equal(rerun.rerun, true);
  assert.ok(rerun.updatedAt > automatic.updatedAt);
  assert.equal(rerun.fixed.sourceValidation.candidateVersion, automatic.fixed.sourceValidation.candidateVersion);
  assertMepDraft(rerun.fixed);
  assert.deepEqual(rerun.fixed.mep, automatic.fixed.mep);
  assert.equal((await result(restarted)).mepMeta.source, 'generated');

  const floorOnly = await restarted.request('/api/jobs/plan-import', {
    method: 'POST', data: {files: [{name: drawing, data: image}], note},
  });
  assert.equal(floorOnly.status, 202);
  const floorRoute = '/api/jobs/' + (await floorOnly.json()).id;
  const generatedReview = await waitForReview(restarted, floorRoute + '/review');
  const generated = await result(restarted, floorRoute);
  assert.equal(generatedReview.state, 'match');
  assert.deepEqual(generatedReview.advisories, windowAdvisories);
  assert.deepEqual(generatedReview.issues, []);
  assert.equal(generatedReview.ceilingMeta.reviewState, 'match');
  assert.equal(generated.ceilingMeta.source, 'generated');
  assert.equal(generated.ceilingMeta.estimated, true);
  assertMepDraft(generated);
  assert.deepEqual(generated.collaboration.completedRoles, ['ceiling_recognition', 'furniture', 'structure']);
  assert.equal(generated.sourceValidation.status, 'pass');
  assert.equal(generated.ceiling.rooms.room1.fixtures[0].zoneId, 'north');

  const turns = (await readFile(trace, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(turns.map(turn => turn.kind), [
    'import', 'source-validation', 'review', 'ceiling-review', 'source-validation',
    'review', 'ceiling-review', 'source-validation',
    'import', 'ceiling-generate', 'source-validation', 'review', 'ceiling-review',
  ]);
  assert.ok(turns.every(turn => turn.original === image && (turn.kind === 'source-validation' || turn.note)));
  const reviewDrawing = createHash('sha256').update(renderPlanPng(samplePlan)).digest('hex');
  assert.ok(turns.filter(turn => turn.kind === 'review').every(turn => turn.windowCheck && turn.reviewDrawing === reviewDrawing));
  assert.equal(turns[0].ceilingTagged, true);
  assert.notEqual(turns[3].ceilingSource, turns[6].ceilingSource);
  assert.ok([turns[3], turns[6]].every(turn =>
    turn.ceilingOriginal === image && turn.ceilingTag === ceilingDrawing));
  assert.ok(turns.filter(turn => ['import', 'review'].includes(turn.kind)).every(turn => !turn.ceilingSource));
  assert.ok([turns[1], turns[4], turns[7]].every(turn =>
    turn.ceilingOriginal === image && turn.validationSources.includes(ceilingDrawing)));
  assert.ok(turns.filter(turn => turn.kind === 'ceiling-review').every(turn =>
    path.basename(turn.ceilingCandidate || '') === 'ceiling-candidate.png'));
  await until(async () => access(turns[6].ceilingSource).then(() => false, () => true));
  assert.deepEqual(await readFile(source), Buffer.from(image, 'base64'));

  const mepOnly = await restarted.request('/api/jobs/plan-import', {method:'POST',
    data:{files:[{name:mepDrawing, data:image, kind:'mep'}], note}});
  assert.equal(mepOnly.status, 400);
  const mep = await restarted.request('/api/jobs/plan-import', {method:'POST',
    data:{files:[{name:drawing, data:image}, {name:mepDrawing, data:image, kind:'mep'},
      {name:ceilingDrawing, data:image, kind:'ceiling'}], note}});
  assert.equal(mep.status, 202);
  const mepId = (await mep.json()).id;
  const mepRoot = path.join(jobs, mepId, 'source');
  const mepRoute = '/api/jobs/' + mepId;
  const mepReviewRoute = mepRoute + '/review';
  const firstMepReview = await waitForReview(restarted, mepReviewRoute);
  const mepResult = await result(restarted, mepRoute);
  assert.deepEqual(await readFile(path.join(mepRoot, mepDrawing)), Buffer.from(image, 'base64'));
  assert.equal(JSON.parse(await readFile(path.join(mepRoot, '.upload.json'), 'utf8'))
    .files.find(item => item.name === mepDrawing).kind, 'mep');
  for (const role of ['electrical_recognition', 'plumbing_recognition']) {
    assert.ok(mepResult.collaboration.completedRoles.includes(role));
  }
  assert.equal(mepResult.mepMeta.source, 'drawing');
  assert.deepEqual(mepResult.mep.devices.map(device => device.id), ['floor-outlet']);
  assert.equal(mepResult.sourceValidation.status, 'mismatch');
  assert.equal(mepResult.sourceValidation.checks[0].expected, 7790);
  assert.equal(mepResult.sourceValidation.checks[0].actual, 8000);
  assert.ok(mepResult.sourceValidation.sources.some(item => item.name === mepDrawing && item.checked));
  assert.equal(firstMepReview.fixed.sourceValidation.status, 'mismatch');
  assert.deepEqual(firstMepReview.fixed.mep.devices.map(device => device.id), ['floor-outlet']);
  await until(async () => access(path.join(jobs, mepId, 'work')).then(() => false, () => true));
  assert.equal((await restarted.request(mepReviewRoute, {method:'POST'})).status, 202);
  const rerunMepReview = await waitForReview(restarted, mepReviewRoute);
  assert.equal(rerunMepReview.fixed.sourceValidation.status, 'mismatch');
  assert.ok(rerunMepReview.fixed.sourceValidation.sources.some(item => item.name === mepDrawing && item.checked));
  const newTurns = (await readFile(trace, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const reviewedMepInputs = newTurns.filter(turn => turn.kind === 'source-validation' && turn.mepSource);
  assert.equal(reviewedMepInputs.length, 3);
  assert.ok(reviewedMepInputs.every(turn => turn.mepOriginal === image));
  assert.notEqual(reviewedMepInputs[1].mepSource, reviewedMepInputs[2].mepSource);
  assert.deepEqual(await readFile(path.join(mepRoot, mepDrawing)), Buffer.from(image, 'base64'));

  const rejected = await restarted.request('/api/plan/import', {method:'POST',
    data:{files:[{name:drawing, data:image}], note:'skip-ceiling-role-test'}});
  assert.equal(rejected.status, 422);
  assert.deepEqual((await rejected.json()).collaboration.missingRoles, ['ceiling_recognition']);
  for (const role of ['electrical_recognition', 'plumbing_recognition']) {
    const missing = await restarted.request('/api/plan/import', {method:'POST',
      data:{files:[{name:drawing,data:image}, {name:mepDrawing,data:image,kind:'mep'}], note:'skip-' + role + '-test'}});
    assert.equal(missing.status, 422);
    assert.deepEqual((await missing.json()).collaboration.missingRoles, [role]);
  }
  const requested = await restarted.request('/api/plan/import', {method:'POST',
    data:{files:[{name:drawing,data:image}], note:'识别给排水 skip-plumbing_recognition-test'}});
  assert.equal(requested.status, 422);
  assert.deepEqual((await requested.json()).collaboration.missingRoles, ['plumbing_recognition']);
  const missingPlumbingResult = await restarted.request('/api/plan/import', {method:'POST',
    data:{files:[{name:drawing,data:image}, {name:mepDrawing,data:image,kind:'mep'}], note:'missing-plumbing-result-test'}});
  assert.equal(missingPlumbingResult.status, 422);
  const rejectedResult = await missingPlumbingResult.json();
  assert.deepEqual(rejectedResult.collaboration.missingRoles, []);
  assert.match(rejectedResult.error, /给排水/);
  const missingValidation = await restarted.request('/api/plan/import', {method:'POST',
    data:{files:[{name:noValidatorDrawing,data:image}]}});
  assert.equal(missingValidation.status, 200);
  const draft = await missingValidation.json();
  assert.equal(draft.plan.rooms.length, 1);
  assert.equal(draft.sourceValidation.status, 'needs_review');

  for (const [mepNote, ids] of [
    ['plumbing-only-test', ['floor-drain']],
    ['both-mep-test', ['floor-drain', 'floor-outlet']],
  ]) {
    const response = await restarted.request('/api/plan/import', {method:'POST',
      data:{files:[{name:drawing,data:image}, {name:mepDrawing,data:image,kind:'mep'}], note:mepNote}});
    assert.equal(response.status, 200);
    const combined = await response.json();
    assert.equal(combined.mepMeta.source, 'drawing');
    assert.deepEqual(combined.mep.devices.map(device => device.id).sort(), ids);
    assert.ok(['electrical_recognition', 'plumbing_recognition']
      .every(role => combined.collaboration.completedRoles.includes(role)));
  }

  const unaligned = await restarted.request('/api/plan/import', {method:'POST',
    data:{files:[{name:drawing,data:image}, {name:mepDrawing,data:image,kind:'mep'}], note:'unaligned-mep-test'}});
  assert.equal(unaligned.status, 200);
  const unalignedDraft = await unaligned.json();
  assert.equal(unalignedDraft.mepMeta.source, 'unavailable');
  assert.equal(unalignedDraft.mep, undefined);
  assert.ok(unalignedDraft.mepMeta.evidence.some(item => item.file === mepDrawing));

  const uncertain = await restarted.request('/api/plan/import', {method:'POST',
    data:{files:[{name:drawing,data:image}], note:'uncertain-mep-test'}});
  assert.equal(uncertain.status, 200);
  const uncertainDraft = await uncertain.json();
  assertMepDraft(uncertainDraft, 'unavailable');
  assert.ok(uncertainDraft.mepMeta.evidence.some(item => item.file === drawing && item.location === '第 1 页客厅'));
  assert.ok(uncertainDraft.mepMeta.warnings.includes('电气：来源图中的标高尚未识别'));
  // The validator reported no MEP annotation, but unresolved source evidence still needs review.
  assert.equal(uncertainDraft.sourceValidation.status, 'needs_review');
});
