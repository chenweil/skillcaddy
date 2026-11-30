import {
  lstat,
  mkdir,
  readdir,
  readFile,
  rm,
  symlink
} from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { getClaudeStatus } from './claudeStore.js';
import { buildCollectionSetupAdvice, scanCollectionSetups } from './collectionSetup.js';
import {
  getCodebuddySkillsDir,
  isCodebuddyEligibleSource,
  scanCodebuddySkills
} from './codebuddyStore.js';
import { getHermesSkillsDir, isHermesEligibleSource, scanHermesSkills } from './hermesStore.js';
import { isExistingDirectory, normalizeProjectPath, requirePath } from './projectPath.js';
import { normalizeRoots } from './roots.js';
import { readSkillMetadata } from './skillMetadata.js';
import {
  assertInsideAllowedSkillSources,
  isInsideAllowedSkillSources,
  REPOSITORY_SKILLS_FOLDER,
  REPOSITORY_SKILLS_SOURCE,
  resolveAllowedSkillSource,
  SOURCE_FOLDERS,
  SOURCE_INSTALLING_MARKER,
  SOURCE_INSTALLING_MARKER_CONTENT
} from './sourcePolicy.js';
import { discoverSourceSkillDirectories } from './sourceSkillDiscovery.js';
import { readSourceRecords } from './sourceRegistry.js';
import { normalizeEnablementScope } from './enablementScope.js';
import {
  linkPathExists,
  resolveLinkTarget,
  scanSkillLinks
} from './skillLinkStore.js';
import { msg } from './i18n.js';

export async function ensureSourceFolders(roots) {
  const { libraryRoot, codeRoot } = normalizeRoots(roots);

  await Promise.all(
    SOURCE_FOLDERS.map((source) => mkdir(path.join(libraryRoot, source), { recursive: true }))
  );

  // 仓库自带 skills 桶属于代码根。发行形态（npm 包）里它已经存在，
  // 只读安装目录下创建失败也不应该阻断启动，所以这里吞掉创建错误。
  await mkdir(path.join(codeRoot, REPOSITORY_SKILLS_FOLDER), { recursive: true }).catch(() => {});
}

export async function getState(roots, projectPath, { readOnly = false, globalDir, hermesDir, codebuddyDir } = {}) {
  const resolvedRoots = normalizeRoots(roots);
  const { libraryRoot } = resolvedRoots;
  const safeProjectPath = normalizeProjectPath(projectPath);
  if (!readOnly) await ensureSourceFolders(resolvedRoots);
  const skills = await scanSkills(resolvedRoots);
  const enabled = await scanEnabledSkills(safeProjectPath);
  const global = (await scanGlobalSkills({ globalDir })).map((skill) => ({
    ...skill,
    canDisable: skill.isSymlink && isInsideAllowedSkillSources(resolvedRoots, skill.targetPath)
  }));
  const hermes = (await scanHermesSkills({ hermesDir })).map((skill) => ({
    ...skill,
    canDisable: skill.isSymlink && isInsideAllowedSkillSources(resolvedRoots, skill.targetPath)
  }));
  const codebuddy = (await scanCodebuddySkills({
    projectPath: safeProjectPath,
    codebuddyDir
  })).map((skill) => ({
    ...skill,
    canDisable: skill.isSymlink && isInsideAllowedSkillSources(resolvedRoots, skill.targetPath)
  }));
  const setups = await scanCollectionSetups(resolvedRoots, safeProjectPath, skills, enabled);
  const advice = buildSkillAdvice(resolvedRoots, { skills, enabled, global, hermes, codebuddy, setups });
  const sources = await readSourceRecords(libraryRoot);

  return {
    rootDir: libraryRoot,
    libraryRoot,
    codeRoot: resolvedRoots.codeRoot,
    projectPath: safeProjectPath,
    // 被移动或删除的历史项目路径仍然能解析，所以单独告诉前端它还在不在。
    projectExists: await isExistingDirectory(safeProjectPath),
    skills,
    enabled,
    global,
    hermes,
    codebuddy,
    setups,
    advice,
    sources: buildSourcesInfo(sources),
    claude: await getClaudeStatus(safeProjectPath),
    stats: { total: skills.length, enabled: enabled.length, available: skills.filter((skill) => skill.source !== 'archived').length }
  };
}

export async function scanSkills(roots) {
  const resolvedRoots = normalizeRoots(roots);
  const groups = await Promise.all([
    scanRepositorySkills(resolvedRoots),
    ...SOURCE_FOLDERS.map((source) => scanSourceFolder(resolvedRoots, path.join(resolvedRoots.libraryRoot, source), source))
  ]);

  return groups.flat().sort(compareSkills);
}

function compareSkills(left, right) {
  return left.collection.localeCompare(right.collection) || left.name.localeCompare(right.name) || left.id.localeCompare(right.id);
}

async function scanRepositorySkills(roots) {
  const sourceDir = path.join(roots.codeRoot, REPOSITORY_SKILLS_FOLDER);
  return scanSourceFolder(roots, sourceDir, REPOSITORY_SKILLS_SOURCE);
}

async function scanSourceFolder(roots, sourceDir, source) {
  const entries = await safeReaddir(sourceDir);
  const skillGroups = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => scanSourceEntry(roots, source, sourceDir, entry.name))
  );
  return skillGroups.flat();
}

export async function scanEnabledSkills(projectPath) {
  return scanSkillLinks(getAgentsSkillsDir(normalizeProjectPath(projectPath)));
}

export async function scanGlobalSkills({ globalDir } = {}) {
  const directory = getGlobalSkillsDir(globalDir);
  const skills = await scanSkillLinks(directory);
  return skills
    .map((skill) => ({ ...skill, agent: 'Agents', scope: 'global', directory }))
    .sort((left, right) => left.alias.localeCompare(right.alias));
}

function buildSkillAdvice(roots, { skills, enabled, global, hermes, codebuddy, setups }) {
  const advice = buildCollectionSetupAdvice(setups);
  const availableByName = groupBy(skills.filter((skill) => skill.source !== 'archived'), (skill) => skill.name);
  const projectByAlias = new Map(enabled.map((skill) => [skill.alias, skill]));
  const globalByAlias = groupBy(global, (skill) => skill.alias);
  const hermesByAlias = groupBy(hermes, (skill) => skill.alias);
  const codebuddyByAlias = groupBy(codebuddy, (skill) => skill.alias);

  for (const skill of enabled) {
    if (!skill.isSymlink) {
      advice.push({
        severity: 'warning',
        type: 'project-unmanaged-entry',
        title: msg('advice.projectUnmanagedEntry.title', { alias: skill.alias }),
        detail: msg('advice.projectUnmanagedEntry.detail', { path: skill.linkPath }),
        alias: skill.alias,
        path: skill.linkPath
      });
      continue;
    }

    if (!skill.exists) {
      advice.push({
        severity: 'warning',
        type: 'project-broken-link',
        title: msg('advice.projectBrokenLink.title', { alias: skill.alias }),
        detail: msg('advice.brokenLink.detail', { path: skill.linkPath, target: skill.targetPath }),
        alias: skill.alias,
        path: skill.linkPath,
        targetPath: skill.targetPath
      });
      continue;
    }

    if (!isInsideAllowedSkillSources(roots, skill.targetPath)) {
      advice.push({
        severity: 'info',
        type: 'project-unmanaged-symlink',
        title: msg('advice.projectUnmanagedSymlink.title', { alias: skill.alias }),
        detail: msg('advice.projectUnmanagedSymlink.detail', { alias: skill.alias, target: skill.targetPath }),
        alias: skill.alias,
        path: skill.linkPath,
        targetPath: skill.targetPath
      });
    }
  }

  for (const [alias, globalMatches] of globalByAlias) {
    const projectSkill = projectByAlias.get(alias);
    if (projectSkill) {
      advice.push({
        severity: 'info',
        type: 'global-shadowed-by-project',
        title: msg('advice.globalShadowed.title', { alias }),
        detail: msg('advice.globalShadowed.detail', { alias }),
        alias,
        global: globalMatches.map(formatSkillLocation),
        project: formatSkillLocation(projectSkill)
      });
    }

    const availableMatches = availableByName.get(alias) || [];
    for (const availableSkill of availableMatches) {
      if (projectSkill?.targetPath === availableSkill.path) continue;
      if (globalMatches.some((skill) => skill.targetPath === availableSkill.path)) continue;
      advice.push({
        severity: 'info',
        type: 'global-alias-conflict',
        title: msg('advice.globalAliasConflict.title', { alias }),
        detail: msg('advice.globalAliasConflict.detail', {
          skill: `${availableSkill.source}/${availableSkill.collection}/${availableSkill.name}`,
          alias
        }),
        alias,
        skillId: availableSkill.id,
        global: globalMatches.map(formatSkillLocation)
      });
    }
  }

  advice.push(...collectScopeLinkAdvice(roots, skills, hermes, 'hermes', {
    unmanagedEntryTitle: 'advice.hermesUnmanagedEntry.title',
    unmanagedEntryDetail: 'advice.hermesUnmanagedEntry.detail',
    brokenLinkTitle: 'advice.hermesBrokenLink.title',
    unmanagedSymlinkTitle: 'advice.hermesUnmanagedSymlink.title',
    unmanagedSymlinkDetail: 'advice.hermesUnmanagedSymlink.detail'
  }));

  advice.push(...collectScopeLinkAdvice(roots, skills, codebuddy, 'codebuddy', {
    unmanagedEntryTitle: 'advice.codebuddyUnmanagedEntry.title',
    unmanagedEntryDetail: 'advice.codebuddyUnmanagedEntry.detail',
    brokenLinkTitle: 'advice.codebuddyBrokenLink.title',
    unmanagedSymlinkTitle: 'advice.codebuddyUnmanagedSymlink.title',
    unmanagedSymlinkDetail: 'advice.codebuddyUnmanagedSymlink.detail'
  }));

  for (const [name, matches] of availableByName) {
    if (matches.length <= 1) continue;
    const reservedAliases = new Set([
      ...projectByAlias.keys(),
      ...globalByAlias.keys(),
      ...hermesByAlias.keys(),
      ...codebuddyByAlias.keys()
    ]);
    const skillsWithAliases = matches.map((skill) => ({
      id: skill.id,
      source: skill.source,
      collection: skill.collection,
      path: skill.path,
      suggestedAlias: suggestUniqueAlias(skill, reservedAliases)
    }));
    advice.push({
      severity: 'info',
      type: 'library-duplicate-name',
      title: msg('advice.libraryDuplicateName.title', { name }),
      detail: msg('advice.libraryDuplicateName.detail', { name }),
      alias: name,
      skills: skillsWithAliases,
      actions: skillsWithAliases.map((skill) => ({
        type: 'enable-with-alias',
        skillId: skill.id,
        alias: skill.suggestedAlias
      }))
    });
  }

  return advice.sort((left, right) => severityRank(right.severity) - severityRank(left.severity) || left.title.localeCompare(right.title));
}

/**
 * 作用域链接的健康检查：非软链接条目、断链、指向库外的软链接。
 * Hermes 与 CodeBuddy 共用同一份判定，只是文案 key 不同。
 */
function collectScopeLinkAdvice(roots, librarySkills, scopeSkills, scope, keys) {
  const advice = [];

  for (const skill of scopeSkills) {
    const matchingSource = librarySkills.find((candidate) => candidate.path === skill.targetPath);
    const managedTarget = skill.isSymlink && isInsideAllowedSkillSources(roots, skill.targetPath);
    if (!matchingSource && !managedTarget) continue;

    if (!skill.isSymlink) {
      advice.push({
        severity: 'warning',
        type: `${scope}-unmanaged-entry`,
        title: msg(keys.unmanagedEntryTitle, { alias: skill.alias }),
        detail: msg(keys.unmanagedEntryDetail, { path: skill.linkPath }),
        alias: skill.alias,
        path: skill.linkPath,
        scope
      });
      continue;
    }

    if (!skill.exists) {
      advice.push({
        severity: 'warning',
        type: `${scope}-broken-link`,
        title: msg(keys.brokenLinkTitle, { alias: skill.alias }),
        detail: msg('advice.brokenLink.detail', { path: skill.linkPath, target: skill.targetPath }),
        alias: skill.alias,
        path: skill.linkPath,
        targetPath: skill.targetPath,
        scope
      });
      continue;
    }

    if (!isInsideAllowedSkillSources(roots, skill.targetPath)) {
      advice.push({
        severity: 'info',
        type: `${scope}-unmanaged-symlink`,
        title: msg(keys.unmanagedSymlinkTitle, { alias: skill.alias }),
        detail: msg(keys.unmanagedSymlinkDetail, { alias: skill.alias, target: skill.targetPath }),
        alias: skill.alias,
        path: skill.linkPath,
        targetPath: skill.targetPath,
        scope
      });
    }
  }

  return advice;
}

function suggestUniqueAlias(skill, reservedAliases) {
  const prefix = skill.collection === skill.name ? skill.source : skill.collection;
  const base = normalizeSuggestedAlias(`${prefix}-${skill.name}`) || normalizeSuggestedAlias(`${skill.source}-${skill.name}`) || 'skill';
  let alias = base;
  let suffix = 2;
  while (reservedAliases.has(alias)) {
    alias = `${base}-${suffix}`;
    suffix += 1;
  }
  reservedAliases.add(alias);
  return alias;
}

function normalizeSuggestedAlias(value) {
  return String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function groupBy(items, getKey) {
  const groups = new Map();
  for (const item of items) {
    const key = getKey(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

function formatSkillLocation(skill) {
  return {
    alias: skill.alias,
    path: skill.linkPath,
    targetPath: skill.targetPath,
    isSymlink: skill.isSymlink,
    exists: skill.exists,
    agent: skill.agent
  };
}

function severityRank(severity) {
  return { warning: 2, info: 1 }[severity] || 0;
}

export async function enableSkill(roots, input) {
  const resolvedRoots = normalizeRoots(roots);
  const scope = normalizeEnablementScope(input.scope);
  const skillPath = requirePath(input.skillPath, 'skillPath');
  const alias = normalizeAlias(input.alias || path.basename(skillPath));
  const resolvedSkillPath = path.resolve(skillPath);

  assertInsideSources(resolvedRoots, resolvedSkillPath);
  await assertDirectory(resolvedSkillPath, 'skillPath');
  assertScopeEligible(resolvedRoots, resolvedSkillPath, scope);

  const skillsDir = getScopeSkillsDir(scope, input);
  await mkdir(skillsDir, { recursive: true });

  const linkPath = path.join(skillsDir, alias);
  if (await linkPathExists(linkPath)) {
    const stat = await lstat(linkPath);
    if (!stat.isSymbolicLink()) {
      throw new Error(msg('link.targetNotSymlink', { path: linkPath }));
    }

    const existingTarget = await resolveLinkTarget(linkPath);
    if (existingTarget !== resolvedSkillPath) {
      throw new Error(msg('link.aliasTaken', { target: existingTarget }));
    }

    return { ok: true, scope, alias, linkPath, targetPath: resolvedSkillPath, unchanged: true };
  }

  await symlink(resolvedSkillPath, linkPath, 'dir');
  return { ok: true, scope, alias, linkPath, targetPath: resolvedSkillPath, unchanged: false };
}

export async function disableSkill(input) {
  const scope = normalizeEnablementScope(input.scope);
  const alias = normalizeAlias(input.alias);
  const linkPath = path.join(getScopeSkillsDir(scope, input), alias);

  if (!(await linkPathExists(linkPath))) {
    return { ok: true, scope, alias, linkPath, removed: false };
  }

  const stat = await lstat(linkPath);
  if (!stat.isSymbolicLink()) {
    throw new Error(msg('link.refuseDeleteNonSymlink', { path: linkPath }));
  }

  if (scope === 'global' || scope === 'hermes' || scope === 'codebuddy') {
    const roots = resolveDisableRoots(input);
    if (!roots) {
      throw new Error(`${scope} disable requires rootDir`);
    }
    const targetPath = await resolveLinkTarget(linkPath);
    if (!isInsideAllowedSkillSources(roots, targetPath)) {
      throw new Error(msg('link.refuseForeign', { scope, target: targetPath }));
    }
  }

  await rm(linkPath);
  return { ok: true, scope, alias, linkPath, removed: true };
}

export function getGlobalSkillsDir(globalDir) {
  return path.resolve(globalDir || path.join(homedir(), '.agents', 'skills'));
}

function getScopeSkillsDir(scope, input) {
  if (scope === 'global') return getGlobalSkillsDir(input.globalDir);
  if (scope === 'hermes') return getHermesSkillsDir(input.hermesDir);
  if (scope === 'codebuddy') {
    return getCodebuddySkillsDir({
      projectPath: input.projectPath,
      codebuddyDir: input.codebuddyDir
    });
  }
  return getAgentsSkillsDir(normalizeProjectPath(input.projectPath));
}

function assertScopeEligible(roots, skillPath, scope) {
  if (scope !== 'hermes' && scope !== 'codebuddy') return;
  const source = resolveAllowedSkillSource(roots, skillPath);
  if (!source || !isScopeEligibleSource(scope, source.sourceFolder)) {
    throw new Error(msg(`${scope}.sourceNotAllowed`));
  }
}

function isScopeEligibleSource(scope, source) {
  if (scope === 'hermes') return isHermesEligibleSource(source);
  if (scope === 'codebuddy') return isCodebuddyEligibleSource(source);
  return true;
}

function getAgentsSkillsDir(projectPath) {
  return path.join(normalizeProjectPath(projectPath), '.agents', 'skills');
}

async function scanSourceEntry(roots, source, sourceDir, entryName) {
  const entryPath = path.join(sourceDir, entryName);
  if (await sourcePublicationInProgress(entryPath)) return [];
  const skillDirs = await discoverSourceSkillDirectories(entryPath);
  if (await sourcePublicationInProgress(entryPath)) return [];
  return Promise.all(
    skillDirs.map((skillPath) => {
      const relative = path.relative(sourceDir, skillPath);
      const name = relative === `${entryName}/skills` ? entryName : path.basename(skillPath);
      return buildSkillRecord(roots, source, sourceDir, skillPath, name, entryName);
    })
  );
}

async function sourcePublicationInProgress(sourcePath) {
  try {
    return await readFile(
      path.join(sourcePath, SOURCE_INSTALLING_MARKER),
      'utf8'
    ) === SOURCE_INSTALLING_MARKER_CONTENT;
  } catch {
    return false;
  }
}

async function buildSkillRecord(roots, source, sourceDir, skillPath, name, collection) {
  const skillFile = path.join(skillPath, 'SKILL.md');
  const relativePath = path.relative(sourceDir, skillPath);
  const [description, metadata] = await Promise.all([
    readSkillDescription(skillFile),
    readSkillMetadata(roots, skillPath)
  ]);
  const collectionPath = path.join(sourceDir, collection);

  return {
    id: `${source}/${relativePath}`,
    source,
    collection,
    collectionPath,
    name,
    path: skillPath,
    relativePath,
    hasSkillFile: true,
    description,
    note: metadata.note,
    tags: metadata.tags,
    autoEnable: metadata.autoEnable,
    metadataPath: metadata.metadataPath,
    metadataStorage: metadata.metadataStorage,
    hasMetadata: metadata.hasMetadata,
    metadataError: metadata.metadataError
  };
}

async function readSkillDescription(skillFile) {
  const content = await readFile(skillFile, 'utf8');
  const match = content.match(/^description:\s*(.+)$/m);
  return match ? match[1].replace(/^["']|["']$/g, '') : firstMarkdownLine(content);
}

function firstMarkdownLine(content) {
  return content
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith('---') && !line.startsWith('#')) || '';
}

async function safeReaddir(dir) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function assertDirectory(targetPath, label) {
  const stat = await lstat(targetPath);
  if (!stat.isDirectory()) {
    throw new Error(msg('path.notDirectory', { label, path: targetPath }));
  }
}

function assertInsideSources(roots, skillPath) {
  assertInsideAllowedSkillSources(roots, skillPath);
}

/**
 * disable 的 roots 解析。优先接受完整的 roots 对象；历史调用点只传 rootDir
 * （原件库根），此时代码根退化为同一个目录。
 */
function resolveDisableRoots(input) {
  if (input.roots && typeof input.roots === 'object') {
    return normalizeRoots(input.roots);
  }
  if (typeof input.rootDir === 'string' && input.rootDir) {
    return normalizeRoots(input.rootDir, { codeRoot: input.codeRoot });
  }
  if (typeof input.libraryRoot === 'string' && input.libraryRoot) {
    return normalizeRoots(input.libraryRoot, { codeRoot: input.codeRoot });
  }
  return null;
}

function normalizeAlias(value) {
  if (!value || typeof value !== 'string') {
    throw new Error(msg('alias.empty'));
  }

  const alias = value.trim();
  if (!/^[a-zA-Z0-9._-]+$/.test(alias)) {
    throw new Error(msg('alias.invalid'));
  }

  return alias;
}

function buildSourcesInfo(records) {
  return records.map((record) => {
    const info = {
      sourceId: record.sourceId,
      type: record.type,
      installPath: record.installPath
    };

    if (record.type === 'git' && record.origin?.commit) {
      info.version = record.origin.commit.slice(0, 7);
    } else if (record.integrity?.value) {
      info.version = record.integrity.value.slice(0, 12);
      info.algorithm = record.integrity.algorithm;
    }

    return info;
  });
}
