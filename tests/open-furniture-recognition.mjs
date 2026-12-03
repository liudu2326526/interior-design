import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { getOpenRecognitionModel, prepareRecognitionOpenModels } from '../lib/open-furniture-recognition.mjs';

test('recognition jobs look up bounded candidates from the same registry as the editor', async t => {
  const root = await mkdtemp(join(tmpdir(),'open-furniture-recognition-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const resources = join(root,'.recognition');
  await mkdir(resources);
  await prepareRecognitionOpenModels(resources);
  await prepareRecognitionOpenModels(resources);
  const run = (...args) => JSON.parse(execFileSync(process.execPath,['.recognition/open-models.cjs',...args],{
    cwd:root,encoding:'utf8',
  }));

  const toilets = run('search','坐便器','--kind','furniture','--type','toilet','--width','455','--depth','643');
  assert.equal(toilets[0].modelId,'quaternius-toilet');
  assert.ok(toilets.length <= 6);
  assert.ok(toilets.every(item => item.type==='toilet' && item.kind==='furniture'));
  if (toilets[0].preview) {
    const thumbnail = await readFile(join(root,toilets[0].preview));
    assert.equal(thumbnail.toString('ascii',8,12),'WEBP');
  }

  const oldId = 'poly-haven-modern-arm-chair-01';
  assert.equal(run('get',oldId).modelId,getOpenRecognitionModel(oldId).id);
  assert.equal(run('search',oldId)[0].modelId,getOpenRecognitionModel(oldId).id);
  assert.equal(run('get','unknown-model'),null);
  assert.deepEqual(run('search','没有对应模型的独立对象'),[]);
  assert.equal(getOpenRecognitionModel('../../not-an-asset'),undefined);

  for (const [kind,type,query] of [['opening','double','双扇门'],['ceiling','pendant','吊灯']]) {
    const [first] = run('search',query,'--kind',kind,'--type',type);
    assert.equal(first.kind,kind);
    assert.equal(first.type,type);
    const catalogAsset = getOpenRecognitionModel(first.modelId);
    assert.equal(catalogAsset.opening?.use ?? catalogAsset.ceilingMount,type);
  }
});
