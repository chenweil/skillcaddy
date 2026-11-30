import { normalizeEnablementScope } from './enablementScope.js';
import { isCodebuddyEligibleSource } from './codebuddyStore.js';
import { isHermesEligibleSource } from './hermesStore.js';
import { msg } from './i18n.js';

export function buildCollectionEnablePlan(state, skillIds, options = {}) {
  const scope = normalizeEnablementScope(
    typeof options === 'string' ? options : options.scope
  );
  const requestedIds = new Set(skillIds);
  const requestedSkills = state.skills.filter((skill) => requestedIds.has(skill.id));
  if (requestedSkills.length !== requestedIds.size) {
    const knownIds = new Set(requestedSkills.map((skill) => skill.id));
    const missing = [...requestedIds].filter((skillId) => !knownIds.has(skillId));
    throw new Error(msg('enablePlan.missingSkills', { ids: missing.join(', ') }));
  }

  const enabledTargets = new Set(
    enabledSkillsForScope(state, scope)
      .map((skill) => skill.targetPath)
      .filter(Boolean)
  );
  const setups = scope === 'project'
    ? findSetupsForSkillIds(state, skillIds).filter((setup) => setup.status !== 'ready')
    : [];
  const setupSkillIds = new Set(setups.filter((setup) => !setup.setupSkillEnabled).map((setup) => setup.setupSkillId));
  const expandedSkills = [];

  for (const setupSkillId of setupSkillIds) {
    const setupSkill = state.skills.find((skill) => skill.id === setupSkillId);
    if (setupSkill) expandedSkills.push(setupSkill);
  }
  for (const skill of requestedSkills) {
    if (!setupSkillIds.has(skill.id)) expandedSkills.push(skill);
  }

  const targetSkillIds = [];
  const skippedSkillIds = [];
  const unchangedSkillIds = [];

  for (const skill of expandedSkills) {
    if (enabledTargets.has(skill.path)) {
      unchangedSkillIds.push(skill.id);
    } else if (!isScopeEligibleSource(scope, skill.source)) {
      skippedSkillIds.push(skill.id);
    } else if (skill.source === 'archived' || (skill.autoEnable === false && !setupSkillIds.has(skill.id))) {
      skippedSkillIds.push(skill.id);
    } else {
      targetSkillIds.push(skill.id);
    }
  }

  return { scope, targetSkillIds, skippedSkillIds, unchangedSkillIds, setups };
}

export function buildSkillEnablePlan(state, skillId, requestedAlias, scope = 'project') {
  scope = normalizeEnablementScope(scope);
  const matches = state.skills.filter((skill) => skill.id === skillId);
  if (matches.length !== 1) {
    throw new Error(`Expected one acquired skill for ${skillId}; found ${matches.length}`);
  }

  const skill = matches[0];
  if (!isScopeEligibleSource(scope, skill.source)) {
    throw new Error(msg(`enablePlan.${scope}SourceNotAllowed`, { source: skill.source, id: skill.id }));
  }
  const alias = requestedAlias || skill.name;
  const existing = enabledSkillsForScope(state, scope)
    .find((enabledSkill) => enabledSkill.alias === alias);
  if (
    existing &&
    (!existing.isSymlink || existing.targetPath !== skill.path)
  ) {
    throw new Error(`${scopeLabel(scope)} alias is occupied by another entry: ${alias}`);
  }

  return {
    skillId: skill.id,
    skillPath: skill.path,
    alias,
    scope,
    status: existing ? 'unchanged' : 'ready',
    reminders: scope === 'project' ? findSetupReminders(state, skill.id) : []
  };
}

function enabledSkillsForScope(state, scope) {
  if (scope === 'global') return state.global || [];
  if (scope === 'hermes') return state.hermes || [];
  if (scope === 'codebuddy') return state.codebuddy || [];
  return state.enabled || [];
}

function scopeLabel(scope) {
  return {
    global: 'Global',
    hermes: 'Hermes',
    codebuddy: 'CodeBuddy',
    project: 'Project'
  }[scope] || scope;
}

/**
 * Hermes 与 CodeBuddy 各自限定可启用的来源桶；项目与全局作用域不设限制。
 */
function isScopeEligibleSource(scope, source) {
  if (scope === 'hermes') return isHermesEligibleSource(source);
  if (scope === 'codebuddy') return isCodebuddyEligibleSource(source);
  return true;
}

function findSetupsForSkillIds(state, skillIds) {
  const candidates = new Set(skillIds);
  return (state.setups || []).filter((setup) =>
    setup.status !== 'invalid' && setup.applicableSkillIds.some((skillId) => candidates.has(skillId))
  );
}

function findSetupReminders(state, skillId) {
  const setupIds = new Set(
    findSetupsForSkillIds(state, [skillId])
      .filter((setup) => setup.status !== 'ready')
      .map((setup) => setup.setupSkillId)
  );
  return (state.advice || []).filter(
    (advice) =>
      (
        advice.type === 'collection-setup-required' ||
        advice.type === 'collection-setup-recommended'
      ) &&
      setupIds.has(advice.setupSkillId)
  );
}
