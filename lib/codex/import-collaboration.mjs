const MINIMUM_COMPLETED_ROLES = 2;
const V2_ROLE_PATH = /^\/root\/([a-z][a-z0-9_-]{0,47})$/;
const V1_ROLE_TAG = /\[role:([a-z][a-z0-9_-]{0,47})\]/g;
const V1_REOPENS_AGENT = new Set(['sendInput', 'resumeAgent', 'followupTask']);
const regionalFamily = role => /^(structure|openings|furniture|wet_core)(?:[_-]|$)/.exec(role)?.[1];

/**
 * Verify only native App Server tool and lifecycle items emitted on the root turn.
 * v2 exposes each agent's task name as a path. v1 carries a role tag in the spawn prompt.
 */
export function verifyImportCollaboration(items, {
  rootThreadId, minimumRoles = MINIMUM_COMPLETED_ROLES, requiredRoles = [], allowRegionalReplacements = false,
} = {}) {
  const rolesByChild = new Map();
  const childStarts = new Map();
  const v1Completed = new Set();
  const v2Completed = new Map();

  function recordRole(map, childId, role) {
    if (!map.has(childId)) map.set(childId, new Set());
    map.get(childId).add(role);
  }

  function startRole(childId, role, index) {
    recordRole(rolesByChild, childId, role);
    if (!childStarts.has(childId)) childStarts.set(childId, index);
  }

  if (typeof rootThreadId === 'string' && rootThreadId && Array.isArray(items)) {
    for (const [index, item] of items.entries()) {
      if (item?.type === 'subAgentActivity') {
        const childId = item.agentThreadId;
        const role = typeof item.agentPath === 'string' ? item.agentPath.match(V2_ROLE_PATH)?.[1] : null;
        if (!role || typeof childId !== 'string' || !childId || childId === rootThreadId) continue;
        if (item.kind === 'started') startRole(childId, role, index);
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
        if (tags.size === 1) startRole(children[0], tags.values().next().value, index);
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

  const completedRoles = new Set();
  const latestStartsByRole = new Map();
  const latestCompletedStartsByFamily = new Map();
  let completedCount = 0;
  for (const [childId, childRoles] of rolesByChild) {
    const start = childStarts.get(childId);
    for (const role of childRoles) {
      latestStartsByRole.set(role, Math.max(start, latestStartsByRole.get(role) ?? -1));
    }
    // A child can contribute to only one role. A retry may satisfy it with a new child.
    if (childRoles.size !== 1) continue;
    const role = childRoles.values().next().value;
    if (!v1Completed.has(childId) && !v2Completed.get(childId)?.has(role)) continue;
    completedRoles.add(role);
    const family = regionalFamily(role);
    if (family) latestCompletedStartsByFamily.set(family, Math.max(start, latestCompletedStartsByFamily.get(family) ?? -1));
    completedCount++;
  }
  const required = new Set(requiredRoles);
  const incomplete = [...new Set([...latestStartsByRole.keys(), ...required])].filter(role => !completedRoles.has(role)).sort();
  // A comparable regional result must come from a later-started native child.
  const unfinishedRoles = allowRegionalReplacements && latestCompletedStartsByFamily.size >= 2
    ? incomplete.filter(role => !required.has(role) &&
      (latestCompletedStartsByFamily.get(regionalFamily(role)) ?? -1) > latestStartsByRole.get(role))
    : [];
  const missingRoles = incomplete.filter(role => !unfinishedRoles.includes(role));
  return {
    ok: completedRoles.size >= minimumRoles && missingRoles.length === 0,
    spawnedCount: rolesByChild.size,
    completedCount,
    completedRoles: [...completedRoles].sort(),
    missingRoles,
    ...(unfinishedRoles.length ? {unfinishedRoles} : {}),
  };
}
