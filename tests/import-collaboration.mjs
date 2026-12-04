import assert from 'node:assert/strict';
import {test} from 'node:test';
import {verifyImportCollaboration} from '../lib/codex/import-collaboration.mjs';

const rootThreadId = 'root-thread';
const verify = items => verifyImportCollaboration(items, {rootThreadId});

function activity(kind, role, childId, agentPath = `/root/${role}`) {
  return {type:'subAgentActivity', id:`${childId}-${kind}`, kind, agentThreadId:childId, agentPath};
}

function collab(tool, children, options = {}) {
  const {role, status = 'completed', states = {}, senderThreadId = rootThreadId} = options;
  return {
    type:'collabAgentToolCall', tool, status, senderThreadId, receiverThreadIds:children,
    prompt:role ? `[role:${role}] Inspect the relevant drawing.` : null,
    agentsStates:states,
  };
}

const completedState = {status:'completed', message:'private child output'};

test('matches v2 root child starts and completions by role and native thread ID', () => {
  const result = verify([
    activity('started', 'structure', 'child-1'),
    activity('started', 'furniture', 'child-2'),
    activity('completed', 'furniture', 'child-2'),
    activity('completed', 'structure', 'child-1'),
  ]);
  assert.deepEqual(result, {
    ok:true, spawnedCount:2, completedCount:2, completedRoles:['furniture', 'structure'], missingRoles:[],
  });
});

test('matches v1 spawn role tags and root-issued wait states including retries', () => {
  const result = verify([
    collab('spawnAgent', ['child-1'], {role:'structure'}),
    collab('spawnAgent', ['child-2'], {role:'wet'}),
    collab('wait', ['child-1', 'child-2'], {
      status:'failed', states:{'child-1':completedState, 'child-2':{status:'errored'}},
    }),
    collab('spawnAgent', ['child-3'], {role:'wet'}),
    collab('wait', ['child-3'], {states:{'child-3':completedState}}),
  ]);
  assert.deepEqual(result, {
    ok:true, spawnedCount:3, completedCount:2, completedRoles:['structure', 'wet'], missingRoles:[],
  });
});

test('never counts assistant text, nested agents or another parent as collaboration', () => {
  const result = verify([
    {type:'agentMessage', text:'Completed agents: [role:structure] [role:wet]'},
    activity('started', 'wet', 'nested', '/root/structure/wet'),
    activity('completed', 'wet', 'nested', '/root/structure/wet'),
    collab('spawnAgent', ['foreign'], {
      role:'wet', senderThreadId:'another-parent', states:{foreign:completedState},
    }),
    activity('started', 'structure', rootThreadId),
    activity('completed', 'structure', rootThreadId),
  ]);
  assert.deepEqual(result, {
    ok:false, spawnedCount:0, completedCount:0, completedRoles:[], missingRoles:[],
  });
});

test('requires completion from every named role and rejects mismatched or interrupted children', () => {
  const result = verify([
    activity('started', 'structure', 'child-1'),
    activity('started', 'furniture', 'child-2'),
    activity('started', 'wet', 'child-3'),
    activity('completed', 'structure', 'child-1'),
    activity('completed', 'furniture', 'child-2'),
    activity('interrupted', 'wet', 'child-3'),
    activity('completed', 'wet', 'unknown-id'),
    activity('completed', 'unrelated', 'child-3'),
  ]);
  assert.deepEqual(result, {
    ok:false, spawnedCount:3, completedCount:2, completedRoles:['furniture', 'structure'], missingRoles:['wet'],
  });
});

test('reports unfinished optional duplex roles without waiving required native completions', () => {
  const events = [
    activity('started', 'structure_stairs', 'old'),
    activity('interacted', 'structure_stairs', 'old'),
    activity('started', 'structure_stair_core', 'replacement'),
    activity('completed', 'structure_stair_core', 'replacement'),
    activity('started', 'openings', 'openings'),
    activity('completed', 'openings', 'openings'),
    activity('started', 'ceiling_recognition', 'ceiling'),
    activity('completed', 'ceiling_recognition', 'ceiling'),
  ];
  const options = {rootThreadId, allowRegionalReplacements:true, requiredRoles:['ceiling_recognition']};
  assert.deepEqual(verifyImportCollaboration(events, options), {
    ok:true, spawnedCount:4, completedCount:3, completedRoles:['ceiling_recognition','openings','structure_stair_core'],
    missingRoles:[], unfinishedRoles:['structure_stairs'],
  });
  const missing = verifyImportCollaboration(events, {...options, requiredRoles:['ceiling_recognition','plumbing_recognition']});
  assert.equal(missing.ok, false);
  assert.deepEqual(missing.missingRoles, ['plumbing_recognition']);
  assert.equal(verifyImportCollaboration(events.slice(0,4), {...options, requiredRoles:[]}).ok, false);
  assert.deepEqual(verifyImportCollaboration([...events.slice(2), ...events.slice(0,2)], options).missingRoles, ['structure_stairs']);
});

test('cannot satisfy separate roles using the same child or retries of one role', () => {
  const result = verify([
    activity('started', 'structure', 'child-1'),
    activity('started', 'wet', 'child-1'),
    activity('completed', 'structure', 'child-1'),
    activity('completed', 'wet', 'child-1'),
    activity('started', 'structure', 'child-2'),
    activity('started', 'structure', 'child-3'),
    activity('completed', 'structure', 'child-2'),
    activity('completed', 'structure', 'child-3'),
  ]);
  assert.deepEqual(result, {
    ok:false, spawnedCount:3, completedCount:2, completedRoles:['structure'], missingRoles:['wet'],
  });
});

test('requires a fresh v2 completion after follow-up but keeps delivered results after stop', () => {
  const events = [
    activity('started', 'structure', 'child-1'),
    activity('started', 'wet', 'child-2'),
    activity('completed', 'structure', 'child-1'),
    activity('completed', 'wet', 'child-2'),
    activity('interrupted', 'structure', 'child-1'),
    activity('interacted', 'wet', 'child-2'),
  ];
  assert.deepEqual(verify(events), {
    ok:false, spawnedCount:2, completedCount:1, completedRoles:['structure'], missingRoles:['wet'],
  });
  events.push(activity('interrupted', 'wet', 'child-2'));
  assert.equal(verify(events).ok, false);
  events.push(activity('interacted', 'wet', 'child-2'), activity('completed', 'wet', 'child-2'));
  assert.deepEqual(verify(events), {
    ok:true, spawnedCount:2, completedCount:2, completedRoles:['structure', 'wet'], missingRoles:[],
  });
});

test('ignores an older v1 completion after a child is restarted', () => {
  const events = [
    collab('spawnAgent', ['child-1'], {role:'structure'}),
    collab('spawnAgent', ['child-2'], {role:'wet'}),
    collab('wait', ['child-1', 'child-2'], {states:{'child-1':completedState, 'child-2':completedState}}),
    collab('closeAgent', ['child-1'], {states:{'child-1':{status:'shutdown'}}}),
    collab('sendInput', ['child-2'], {states:{'child-2':completedState}}),
  ];
  assert.deepEqual(verify(events), {
    ok:false, spawnedCount:2, completedCount:1, completedRoles:['structure'], missingRoles:['wet'],
  });
  events.push(collab('wait', ['child-2'], {states:{'child-2':completedState}}));
  assert.equal(verify(events).ok, true);
});
