import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const serverFile = fileURLToPath(new URL('../server.mjs', import.meta.url));
const fixtureFile = fileURLToPath(new URL('./fixtures/duplex-sample.json', import.meta.url));
const drawing = '合成复式-上层下层.png';
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xj1sAAAAASUVORK5CYII=', 'base64');
const inputNote = '同时识别上层、下层及跨层楼梯';
const partialNote = 'test fixture supplies an incomplete result';

async function reservePort(){
  const socket = createServer();
  await new Promise((ok, fail) => {
    socket.once('error', fail);
    socket.listen(0, '127.0.0.1', ok);
  });
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}

async function waitForJob(request, id){
  for (let attempt = 0; attempt < 150; attempt++){
    const reply = await request('/api/jobs/' + id);
    assert.equal(reply.status, 200);
    const job = await reply.json();
    if (['done','failed','canceled'].includes(job.phase)) return job;
    await delay(35);
  }
  assert.fail('Timed out waiting for duplex import');
}

test('drawing jobs validate and archive one complete duplex result and reject partial fallback',
  {timeout:25_000}, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'studio-duplex-http-'));
    const runner = join(directory, 'codex.cjs');
    const trace = join(directory, 'trace.jsonl');
    const jobs = join(directory, 'jobs');
    let child;
    t.after(async () => {
      if (child && child.exitCode === null && child.signalCode === null){
        const exit = once(child, 'exit');
        child.kill();
        await exit;
      }
      await rm(directory, {recursive:true,force:true});
    });

    await writeFile(runner, `#!/usr/bin/env node
      const { appendFileSync, readFileSync } = require('node:fs');
      const readline = require('node:readline');
      const path = require('node:path');
      if (process.argv[2] === '--version') return console.log('codex-cli 0.200.0');
      if (process.argv[2] === 'login') return console.log('Logged in using ChatGPT');
      const source = JSON.parse(readFileSync(${JSON.stringify(fixtureFile)},'utf8'));
      const send = value => console.log(JSON.stringify(value));
      readline.createInterface({input:process.stdin}).on('line', line => {
        const {id,method,params} = JSON.parse(line);
        const answer = result => send({id,result});
        if (method === 'initialize') return answer({});
        if (method === 'model/list') return answer({data:[]});
        if (method === 'thread/start') return answer({thread:{id:'thread'}});
        if (method !== 'turn/start') return;
        const input = params.input || [];
        const text = input.find(item => item.type === 'text')?.text ?? '';
        const images = input.filter(item => item.type === 'localImage');
        let review;
        try { review = JSON.parse(text); } catch {}
        const isReview = Boolean(review?.buildingFile);
        const evidence = isReview ? {
          kind:'review',
          file:review.originalFiles[0],
          imageCount:images.length,
          planIds:review.plans.map(plan => plan.id),
          candidateFloorCount:JSON.parse(readFileSync(path.resolve(review.buildingFile),'utf8')).floors.length,
        } : {kind:'import', namedFile:text.includes(${JSON.stringify(drawing)}), imageCount:images.length,
          imageBytes:images[0] && readFileSync(images[0].path).toString('base64')};
        appendFileSync(${JSON.stringify(trace)}, JSON.stringify(evidence) + ${JSON.stringify('\n')});
        answer({turn:{id:'turn',status:'inProgress'}});
        const item = item => send({method:'item/completed',params:{threadId:'thread',turnId:'turn',item}});
        if (!isReview) item({type:'subAgentActivity',id:'stairs-started',kind:'started',
          agentPath:'/root/structure_stairs',agentThreadId:'abandoned-stair-agent'});
        for (const role of isReview ? ['duplex_review'] : ['structure_stair_core','openings','ceiling_recognition']){
          for (const kind of ['started','completed']){
            item({type:'subAgentActivity',id:role+'-'+kind,kind,agentPath:'/root/'+role,agentThreadId:'id-'+role});
          }
        }
        const layouts = text.includes(${JSON.stringify(partialNote)}) ? source.floors[0].plan
          : {buildingStatus:'multi',building:source,name:'合成复式识别验收'};
        const output = isReview ? {verdict:'differ',summary:'上层挑空需复尺',
          issues:[{where:'客厅上空',detail:'请确认与楼梯洞口的净距'}]} : {...layouts,ceilingRecognition:{status:'absent'},
          mepRecognition:{electrical:{status:'absent'},plumbing:{status:'absent'}},explanation:'上下层及楼梯已按图识别'};
        item({type:'agentMessage',id:'answer',phase:'final_answer',text:JSON.stringify(output)});
        send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});
      });
    `, {mode:0o700});

    const port = await reservePort();
    child = spawn(process.execPath, [serverFile], {
      env:{...process.env, CODEX_PATH:runner, PORT:String(port), STUDIO_IMPORT_JOBS_DIR:jobs, STUDIO_PLAN_REVIEW:'on'},
      stdio:['ignore','pipe','inherit'],
    });
    await once(child.stdout, 'data', {signal:AbortSignal.timeout(6000)});
    const request = (route, data) => fetch(`http://127.0.0.1:${port}${route}`, {
      ...(data ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)} : {}),
      signal:AbortSignal.timeout(6000),
    });
    const submit = async note => {
      const accepted = await request('/api/jobs/plan-import', {
        files:[{name:drawing,kind:'floor',data:image.toString('base64')}], note,
      });
      assert.equal(accepted.status, 202);
      const {id} = await accepted.json();
      return waitForJob(request, id);
    };
    const good = await submit(inputNote);
    assert.equal(good.phase, 'done', JSON.stringify(good));
    const accepted = JSON.parse(good.chunks.join(''));
    assert.equal(accepted.building.activeFloorId, 'lower');
    assert.deepEqual(accepted.collaboration.unfinishedRoles, ['structure_stairs']);
    assert.deepEqual(accepted.building.floors.map(floor => [floor.id,floor.elevation]), [['lower',0],['upper',3200]]);
    assert.deepEqual(accepted.building.floors[1].voids.map(voidShape => voidShape.name), ['客厅上空','楼梯洞口']);
    assert.deepEqual(accepted.building.stairs[0].path, [[1600,3550,0],[1600,4500,780],[5400,4500,3200]]);
    assert.deepEqual(accepted.plan.rooms.map(room => room.id), ['lower-room']);
    assert.deepEqual(await readFile(join(jobs,good.id,'source',drawing)), image);
    const archived = JSON.parse(await readFile(join(jobs,good.id,'result.json'),'utf8'));
    assert.deepEqual(archived.building, accepted.building);

    let review;
    for (let attempt = 0; attempt < 150; attempt++){
      const reply = await request('/api/jobs/' + good.id + '/review');
      if (reply.ok) { review = await reply.json(); break; }
      assert.equal(reply.status, 404);
      await delay(35);
    }
    assert.equal(review?.state, 'differ', JSON.stringify(review));
    assert.equal(review.issues[0].where, '客厅上空');
    assert.equal(review.fixed, null);

    const bad = await submit(partialNote);
    assert.equal(bad.phase, 'failed', JSON.stringify(bad));
    assert.match(bad.error ?? '', /复式|楼层/);
    const observed = (await readFile(trace,'utf8')).trim().split('\n').map(line => JSON.parse(line));
    const mainEvidence = {kind:'import',namedFile:true,imageCount:1,imageBytes:image.toString('base64')};
    assert.deepEqual(observed, [mainEvidence, {kind:'review',file:drawing,imageCount:3,
      planIds:['lower','upper'],candidateFloorCount:2}, mainEvidence]);
  });
