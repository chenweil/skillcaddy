import { syncClaudeSkills } from './claudeStore.js';
import { executeCollectionEnablement } from './collectionEnablement.js';
import { updateSkillMetadata } from './skillMetadata.js';
import { disableSkill, getState } from './skillStore.js';
import { enableProjectSkill } from './projectActions.js';
import { requiresProjectPath } from './enablementScope.js';

const DEFAULT_LIMIT = 20;

export async function loadTuiState(roots, projectPath, options = {}) {
  return getState(roots, projectPath, options);
}

export function summarizeState(state) {
  return {
    projectPath: state.projectPath,
    totalSkills: state.stats.total,
    availableSkills: state.stats.available,
    enabledAgents: state.enabled.length,
    enabledClaude: state.claude?.skills?.length || 0,
    advice: state.advice.length
  };
}

export function listSkillChoices(state, options = {}) {
  const query = normalizeSearch(options.query);
  const source = options.source || '';
  const tag = options.tag || '';
  const limit = Number.isInteger(options.limit) ? options.limit : DEFAULT_LIMIT;
  const enabledTargets = new Set(
    enabledSkillsForScope(state, options.scope)
      .map((skill) => skill.targetPath)
      .filter(Boolean)
  );

  return state.skills
    .filter((skill) => !source || skill.source === source)
    .filter((skill) => !tag || (skill.tags || []).includes(tag))
    .filter((skill) => !query || skillMatchesQuery(skill, query))
    .slice(0, limit)
    .map((skill, index) => ({
      index: index + 1,
      id: skill.id,
      label: formatSkillLabel(skill),
      enabled: enabledTargets.has(skill.path),
      autoEnable: skill.autoEnable,
      skill
    }));
}

export function listEnabledAliases(state, scope = 'project') {
  const enabled = enabledSkillsForScope(state, scope);
  return enabled.map((skill, index) => ({
    index: index + 1,
    alias: skill.alias,
    label: `${skill.alias} -> ${skill.targetPath || skill.linkPath}`,
    canDisable: skill.canDisable ?? skill.isSymlink,
    skill
  }));
}

export function findSkillByChoice(state, value) {
  const text = String(value || '').trim();
  if (!text) throw new Error('skill 选择不能为空');

  const byId = state.skills.find((skill) => skill.id === text);
  if (byId) return byId;

  const byName = state.skills.filter((skill) => skill.name === text);
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) {
    throw new Error(`存在多个同名 skill：${text}，请使用完整 id`);
  }

  throw new Error(`找不到 skill：${text}`);
}

export function findSkillByQuery(state, query) {
  const matches = listSkillChoices(state, { query, limit: 2 });
  if (matches.length === 0) {
    throw new Error(`找不到匹配的 skill：${query}`);
  }
  if (matches.length > 1) {
    throw new Error(`多个 skill 匹配：${query}，请从搜索结果序号中选择`);
  }
  return matches[0].skill;
}

export async function enableSkillChoice(roots, state, value, options = {}) {
  const skill = findSkillByChoice(state, value);
  return enableProjectSkill(roots, {
    ...(!options.scope || requiresProjectPath(options.scope) ? { projectPath: state.projectPath } : {}),
    ...(options.scope ? { scope: options.scope } : {}),
    ...(options.globalDir ? { globalDir: options.globalDir } : {}),
    ...(options.hermesDir ? { hermesDir: options.hermesDir } : {}),
    ...(options.codebuddyDir ? { codebuddyDir: options.codebuddyDir } : {}),
    skillPath: skill.path,
    alias: options.alias || skill.name
  });
}

export async function enableCollectionChoice(roots, state, skillIds, options = {}) {
  return executeCollectionEnablement(roots, {
    ...(!options.scope || requiresProjectPath(options.scope) ? { projectPath: state.projectPath } : {}),
    ...(options.scope ? { scope: options.scope } : {}),
    ...(options.globalDir ? { globalDir: options.globalDir } : {}),
    ...(options.hermesDir ? { hermesDir: options.hermesDir } : {}),
    ...(options.codebuddyDir ? { codebuddyDir: options.codebuddyDir } : {}),
    skillIds
  });
}

export async function disableAlias(state, alias, options = {}) {
  return disableSkill({
    ...(!options.scope || requiresProjectPath(options.scope) ? { projectPath: state.projectPath } : {}),
    ...(options.scope ? { scope: options.scope } : {}),
    ...(options.rootDir ? { rootDir: options.rootDir } : {}),
    ...(options.globalDir ? { globalDir: options.globalDir } : {}),
    ...(options.hermesDir ? { hermesDir: options.hermesDir } : {}),
    ...(options.codebuddyDir ? { codebuddyDir: options.codebuddyDir } : {}),
    alias
  });
}

function enabledSkillsForScope(state, scope = 'project') {
  if (scope === 'global') return state.global || [];
  if (scope === 'hermes') return state.hermes || [];
  if (scope === 'codebuddy') return state.codebuddy || [];
  return state.enabled || [];
}

export async function syncClaude(state) {
  return syncClaudeSkills(state.projectPath);
}

export async function saveSkillMetadata(roots, state, value, metadata) {
  const skill = findSkillByChoice(state, value);
  return updateSkillMetadata(roots, {
    skillPath: skill.path,
    note: metadata.note ?? skill.note,
    tags: metadata.tags ?? skill.tags,
    autoEnable: metadata.autoEnable ?? skill.autoEnable
  });
}

export function formatAdvice(advice) {
  return advice.map((item, index) => ({
    index: index + 1,
    severity: item.severity || 'info',
    title: item.title,
    detail: item.detail
  }));
}

function normalizeSearch(value) {
  return String(value || '').trim().toLowerCase();
}

function skillMatchesQuery(skill, query) {
  return [
    skill.id,
    skill.name,
    skill.source,
    skill.collection,
    skill.description,
    skill.note,
    ...(skill.tags || [])
  ].some((value) => String(value || '').toLowerCase().includes(query));
}

function formatSkillLabel(skill) {
  const disabled = skill.autoEnable === false ? ' skip-bulk' : '';
  return `${skill.id}${disabled} - ${skill.note || skill.description || '无描述'}`;
}
