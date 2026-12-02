const MINIMUM_COMPLETED_ROLES = 2;
const V2_ROLE_PATH = /^\/root\/([a-z][a-z0-9_-]{0,47})$/;
const V1_ROLE_TAG = /\[role:([a-z][a-z0-9_-]{0,47})\]/g;
const V1_REOPENS_AGENT = new Set(['sendInput', 'resumeAgent', 'followupTask']);

/**
 * Verify only native App Server tool and lifecycle items emitted on the root turn.
 * v2 exposes each agent's task name as a path. v1 carries a role tag in the spawn prompt.
 */
export function verifyImportCollaboration(items, {rootThreadId, minimumRoles = MINIMUM_COMPLETED_ROLES, requiredRoles = []} = {}) {
  const rolesByChild = new Map();
  const v1Completed = new Set();
  const v2Completed = new Map();

  function recordRole(map, childId, role) {
    if (!map.has(childId)) map.set(childId, new Set());
    map.get(childId).add(role);
  }

  if (typeof rootThreadId === 'string' && rootThreadId && Array.isArray(items)) {
    for (const item of items) {
      if (item?.type === 'subAgentActivity') {
        const childId = item.agentThreadId;
        const role = typeof item.agentPath === 'string' ? item.agentPath.match(V2_ROLE_PATH)?.[1] : null;
        if (!role || typeof childId !== 'string' || !childId || childId === rootThreadId) continue;
        if (item.kind === 'started') recordRole(rolesByChild, childId, role);
        // Native v2 reports both follow-up work and queued messages as interacted.
        // Require a completion after such activity, but preserve a delivered result if later stopped.
        if (item.kind === 'started' || item.kind === 'interacted') v2Completed.get(childId)?.delete(role);
        if (item.kind === 'completed') recordRole(v2Completed, childId, role);
        continue;
      }

      if (item?.type !== 'collabAgentToolCall' || item.senderThreadId !== rootThreadId ||
          !Array.isArray(item.receiverThreadIds)) continue;
      const children = item.receiverThreadIds.filter(id => typeof id === 'string' && id && id !== rootThreadId);
      if (item.tool === 'spawnAgent' && item.status === 'completed' && children.length === 1 &&
          typeof item.prompt === 'string') {
        const tags = new Set(Array.from(item.prompt.matchAll(V1_ROLE_TAG), match => match[1]));
        if (tags.size === 1) recordRole(rolesByChild, children[0], tags.values().next().value);
      }
      // A wait for several agents can fail overall while returning successful states for some.
      if (item.status !== 'completed' && !(item.tool === 'wait' && item.status === 'failed')) continue;
      for (const childId of children) {
        if (V1_REOPENS_AGENT.has(item.tool)) {
          v1Completed.delete(childId);
          continue;
        }
        const states = item.agentsStates;
        const status = states && Object.hasOwn(states, childId) ? states[childId]?.status : null;
        if (status === 'running' || status === 'pendingInit' || status === 'errored') v1Completed.delete(childId);
        if (status === 'completed') {
          v1Completed.add(childId);
        }
      }
    }
  }

  const roles = new Set();
  const completedRoles = new Set();
  let completedCount = 0;
  for (const [childId, childRoles] of rolesByChild) {
    for (const role of childRoles) roles.add(role);
    // A child can contribute to only one role. A retry may satisfy it with a new child.
    if (childRoles.size !== 1) continue;
    const role = childRoles.values().next().value;
    if (!v1Completed.has(childId) && !v2Completed.get(childId)?.has(role)) continue;
    completedRoles.add(role);
    completedCount++;
  }
  const missingRoles = [...new Set([...roles, ...requiredRoles])].filter(role => !completedRoles.has(role)).sort();
  return {
    ok: completedRoles.size >= minimumRoles && missingRoles.length === 0,
    spawnedCount: rolesByChild.size,
    completedCount,
    completedRoles: [...completedRoles].sort(),
    missingRoles,
  };
}
