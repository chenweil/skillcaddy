import { lstat, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  disableSkill,
  enableSkill,
  ensureSourceFolders,
  getState
} from '../lib/skillStore.js';
import {
  syncClaudeSkills,
  unlinkClaudeSkill,
  unlinkClaudeSkills
} from '../lib/claudeStore.js';
import { enableProjectSkill } from '../lib/projectActions.js';
import { migrateLegacySkillMetadata, updateSkillMetadata } from '../lib/skillMetadata.js';

test('scans source folders and enables a skill with a symlink', async () => {
  const root = await makeTempDir('skills-root-');
  const project = await makeTempDir('skills-project-');
  const skill = path.join(root, 'personal', 'review');

  await ensureSourceFolders(root);
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '---\ndescription: Review code changes\n---\n# Review\n');

  const state = await getState(root, project);
  assert.equal(state.skills.length, 1);
  assert.equal(state.skills[0].description, 'Review code changes');

  const result = await enableSkill(root, {
    projectPath: project,
    skillPath: skill,
    alias: 'review'
  });

  assert.equal(result.unchanged, false);

  const nextState = await getState(root, project);
  assert.equal(nextState.enabled.length, 1);
  assert.equal(nextState.enabled[0].alias, 'review');
  assert.equal(nextState.enabled[0].targetPath, skill);
});

test('project enable syncs Claude skills best-effort', async () => {
  const root = await makeTempDir('skills-root-');
  const project = await makeTempDir('skills-project-');
  const skill = path.join(root, 'personal', 'project-sync');

  await ensureSourceFolders(root);
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '# Project sync\n');

  const result = await enableProjectSkill(root, {
    projectPath: project,
    skillPath: skill,
    alias: 'project-sync'
  });

  assert.equal(result.claudeSync.ok, true);
  assert.equal(result.claudeSync.unchanged, false);

  const state = await getState(root, project);
  assert.equal(state.enabled[0].alias, 'project-sync');
  assert.equal(state.claude.skills[0].alias, 'project-sync');
});

test('global enable creates only the shared Agents link and is visible independently of a project', async () => {
  const root = await makeTempDir('skills-global-root-');
  const project = await makeTempDir('skills-global-project-');
  const globalDir = await makeTempDir('skills-global-dir-');
  const skill = path.join(root, 'personal', 'global-review');

  await ensureSourceFolders(root);
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '# Global review\n');

  const result = await enableSkill(root, {
    scope: 'global',
    globalDir,
    skillPath: skill,
    alias: 'global-review'
  });

  assert.equal(result.scope, 'global');
  assert.equal(result.linkPath, path.join(globalDir, 'global-review'));
  assert.equal(result.claudeSync, undefined);
  assert.equal((await lstat(path.join(globalDir, 'global-review'))).isSymbolicLink(), true);

  const state = await getState(root, project, { globalDir });
  assert.equal(state.enabled.length, 0);
  assert.equal(state.global.length, 1);
  assert.equal(state.global[0].alias, 'global-review');
  assert.equal(state.global[0].directory, globalDir);
});

test('CodeBuddy enablement writes into the project .codebuddy/skills directory', async () => {
  const root = await makeTempDir('skills-codebuddy-root-');
  const project = await makeTempDir('skills-codebuddy-project-');
  const globalDir = await makeTempDir('skills-codebuddy-global-dir-');
  const hermesDir = await makeTempDir('skills-codebuddy-hermes-dir-');
  const skill = path.join(root, 'personal', 'codebuddy-tool');

  await ensureSourceFolders(root);
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '# CodeBuddy tool\n');

  const result = await enableSkill(root, {
    scope: 'codebuddy',
    projectPath: project,
    skillPath: skill,
    alias: 'codebuddy-tool'
  });

  assert.equal(result.scope, 'codebuddy');
  assert.equal(result.linkPath, path.join(project, '.codebuddy', 'skills', 'codebuddy-tool'));
  assert.equal((await lstat(result.linkPath)).isSymbolicLink(), true);

  const state = await getState(root, project, { globalDir, hermesDir });
  assert.equal(state.enabled.length, 0);
  assert.equal(state.global.length, 0);
  assert.equal(state.hermes.length, 0);
  assert.equal(state.codebuddy.length, 1);
  assert.equal(state.codebuddy[0].alias, 'codebuddy-tool');
  assert.equal(state.codebuddy[0].agent, 'CodeBuddy');
  assert.equal(state.codebuddy[0].canDisable, true);

  await disableSkill({ scope: 'codebuddy', rootDir: root, projectPath: project, alias: 'codebuddy-tool' });
  assert.equal((await getState(root, project, { globalDir, hermesDir })).codebuddy.length, 0);
});

test('CodeBuddy rejects bundled and archived sources and preserves foreign entries', async () => {
  const root = await makeTempDir('skills-codebuddy-safety-root-');
  const project = await makeTempDir('skills-codebuddy-safety-project-');
  const archivedSkill = path.join(root, 'archived', 'local-only');
  const external = await makeTempDir('skills-codebuddy-external-');
  const codebuddyDir = path.join(project, '.codebuddy', 'skills');

  await ensureSourceFolders(root);
  await mkdir(archivedSkill, { recursive: true });
  await writeFile(path.join(archivedSkill, 'SKILL.md'), '# Archived only\n');
  await writeFile(path.join(external, 'SKILL.md'), '# External\n');
  await mkdir(codebuddyDir, { recursive: true });
  await symlink(external, path.join(codebuddyDir, 'local-only'), 'dir');

  await assert.rejects(
    () => enableSkill(root, {
      scope: 'codebuddy',
      projectPath: project,
      skillPath: archivedSkill,
      alias: 'local-only'
    }),
    /CodeBuddy 只允许启用 official、github 或 personal 来源/
  );
  await assert.rejects(
    () => disableSkill({ scope: 'codebuddy', rootDir: root, projectPath: project, alias: 'local-only' }),
    /不属于当前 Skillcaddy 原件库的 codebuddy 软链接/
  );
  assert.equal((await lstat(path.join(codebuddyDir, 'local-only'))).isSymbolicLink(), true);

  await symlink(path.join(root, 'github', 'missing'), path.join(codebuddyDir, 'missing'), 'dir');

  const state = await getState(root, project);
  assert.equal(state.codebuddy[0].canDisable, false);
  assert.equal(state.advice.some((item) => item.type === 'codebuddy-broken-link'), true);
});

test('project and CodeBuddy scopes can share an alias without affecting each other', async () => {
  const root = await makeTempDir('skills-codebuddy-coexist-root-');
  const project = await makeTempDir('skills-codebuddy-coexist-project-');
  const skill = path.join(root, 'personal', 'shared');

  await ensureSourceFolders(root);
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '# Shared\n');
  await enableSkill(root, { projectPath: project, skillPath: skill, alias: 'shared' });
  await enableSkill(root, { scope: 'codebuddy', projectPath: project, skillPath: skill, alias: 'shared' });

  const state = await getState(root, project, { globalDir: await makeTempDir('skills-codebuddy-coexist-global-') });
  assert.equal(state.enabled.length, 1);
  assert.equal(state.codebuddy.length, 1);
  assert.equal(state.enabled[0].linkPath, path.join(project, '.agents', 'skills', 'shared'));
  assert.equal(state.codebuddy[0].linkPath, path.join(project, '.codebuddy', 'skills', 'shared'));
});

test('Hermes enablement is an independent scope for eligible third-party sources', async () => {
  const root = await makeTempDir('skills-hermes-root-');
  const project = await makeTempDir('skills-hermes-project-');
  const globalDir = await makeTempDir('skills-hermes-global-dir-');
  const hermesDir = await makeTempDir('skills-hermes-dir-');
  const skill = path.join(root, 'personal', 'hermes-tool');

  await ensureSourceFolders(root);
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '# Hermes tool\n');

  const result = await enableSkill(root, {
    scope: 'hermes',
    hermesDir,
    skillPath: skill,
    alias: 'hermes-tool'
  });

  assert.equal(result.scope, 'hermes');
  assert.equal(result.linkPath, path.join(hermesDir, 'hermes-tool'));
  assert.equal((await lstat(result.linkPath)).isSymbolicLink(), true);

  const state = await getState(root, project, { globalDir, hermesDir });
  assert.equal(state.enabled.length, 0);
  assert.equal(state.global.length, 0);
  assert.equal(state.hermes.length, 1);
  assert.equal(state.hermes[0].agent, 'Hermes');
  assert.equal(state.hermes[0].canDisable, true);

  await disableSkill({ scope: 'hermes', rootDir: root, hermesDir, alias: 'hermes-tool' });
  assert.equal((await getState(root, project, { globalDir, hermesDir })).hermes.length, 0);
});

test('Hermes rejects bundled and archived sources and preserves foreign entries', async () => {
  const root = await makeTempDir('skills-hermes-safety-root-');
  const project = await makeTempDir('skills-hermes-safety-project-');
  const globalDir = await makeTempDir('skills-hermes-safety-global-dir-');
  const hermesDir = await makeTempDir('skills-hermes-safety-dir-');
  const archivedSkill = path.join(root, 'archived', 'local-only');
  const external = await makeTempDir('skills-hermes-external-');

  await ensureSourceFolders(root);
  await mkdir(archivedSkill, { recursive: true });
  await writeFile(path.join(archivedSkill, 'SKILL.md'), '# Archived only\n');
  await writeFile(path.join(external, 'SKILL.md'), '# External\n');
  await symlink(external, path.join(hermesDir, 'local-only'), 'dir');

  await assert.rejects(
    () => enableSkill(root, {
      scope: 'hermes',
      hermesDir,
      skillPath: archivedSkill,
      alias: 'local-only'
    }),
    /Hermes 只允许启用 official、github 或 personal 来源/
  );
  await assert.rejects(
    () => disableSkill({ scope: 'hermes', rootDir: root, hermesDir, alias: 'local-only' }),
    /不属于当前 Skillcaddy 原件库的 hermes 软链接/
  );
  assert.equal((await lstat(path.join(hermesDir, 'local-only'))).isSymbolicLink(), true);

  await symlink(path.join(root, 'github', 'missing'), path.join(hermesDir, 'missing'), 'dir');

  const state = await getState(root, project, { globalDir, hermesDir });
  assert.equal(state.hermes[0].canDisable, false);
  assert.equal(state.advice.some((item) => item.type === 'hermes-broken-link'), true);
});

test('project and global scopes can share an alias without affecting each other', async () => {
  const root = await makeTempDir('skills-scope-coexist-root-');
  const project = await makeTempDir('skills-scope-coexist-project-');
  const globalDir = await makeTempDir('skills-scope-coexist-global-');
  const skill = path.join(root, 'personal', 'shared');

  await ensureSourceFolders(root);
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '# Shared\n');
  await enableSkill(root, { projectPath: project, skillPath: skill, alias: 'shared' });
  await enableSkill(root, { scope: 'global', globalDir, skillPath: skill, alias: 'shared' });

  const state = await getState(root, project, { globalDir });
  assert.equal(state.enabled[0].alias, 'shared');
  assert.equal(state.global[0].alias, 'shared');

  await disableSkill({ projectPath: project, alias: 'shared' });
  const afterProjectDisable = await getState(root, project, { globalDir });
  assert.equal(afterProjectDisable.enabled.length, 0);
  assert.equal(afterProjectDisable.global.length, 1);
});

test('global enable rejects an occupied alias and global disable only removes links owned by the current root', async () => {
  const root = await makeTempDir('skills-global-safety-root-');
  const project = await makeTempDir('skills-global-safety-project-');
  const globalDir = await makeTempDir('skills-global-safety-dir-');
  const skill = path.join(root, 'personal', 'managed');
  const external = await makeTempDir('skills-global-external-');

  await ensureSourceFolders(root);
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '# Managed\n');
  await writeFile(path.join(external, 'SKILL.md'), '# External\n');
  await symlink(external, path.join(globalDir, 'managed'), 'dir');

  await assert.rejects(
    () => enableSkill(root, {
      scope: 'global',
      globalDir,
      skillPath: skill,
      alias: 'managed'
    }),
    /别名已指向其他 skill/
  );
  await assert.rejects(
    () => disableSkill({ scope: 'global', rootDir: root, globalDir, alias: 'managed' }),
    /不属于当前 Skillcaddy 原件库/
  );
  assert.equal((await lstat(path.join(globalDir, 'managed'))).isSymbolicLink(), true);

  await mkdir(path.join(globalDir, 'ordinary'), { recursive: true });
  await assert.rejects(
    () => disableSkill({ scope: 'global', rootDir: root, globalDir, alias: 'ordinary' }),
    /拒绝删除非软链接/
  );

  await symlink(path.join(root, 'personal', 'missing'), path.join(globalDir, 'broken'), 'dir');
  const removed = await disableSkill({ scope: 'global', rootDir: root, globalDir, alias: 'broken' });
  assert.equal(removed.removed, true);
  assert.equal(removed.scope, 'global');
});

test('rejects unsafe project paths before creating skill links', async () => {
  const root = await makeTempDir('skills-root-');
  const skill = path.join(root, 'personal', 'safe-path');

  await ensureSourceFolders(root);
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '# Safe path\n');

  await assert.rejects(
    () => enableSkill(root, { projectPath: '/', skillPath: skill, alias: 'safe-path' }),
    /projectPath 不能是系统目录/
  );

  await assert.rejects(
    () => enableSkill(root, { projectPath: path.dirname(homedir()), skillPath: skill, alias: 'safe-path' }),
    /projectPath 不能是用户主目录的父目录/
  );
});

test('rejects skill paths outside configured source directories', async () => {
  const root = await makeTempDir('skills-root-');
  const project = await makeTempDir('skills-project-');
  const outsideSkill = await makeTempDir('outside-skill-');

  await ensureSourceFolders(root);
  await writeFile(path.join(outsideSkill, 'SKILL.md'), '# Outside\n');

  await assert.rejects(
    () => enableSkill(root, { projectPath: project, skillPath: outsideSkill, alias: 'outside' }),
    /skillPath 必须位于当前 AISkills 的来源目录或仓库 skills 目录内/
  );
});

test('scans direct skills and nested repository skills', async () => {
  const root = await makeTempDir('skills-root-');
  const project = await makeTempDir('skills-project-');
  const personalSkill = path.join(root, 'personal', 'writing');
  const repoSkill = path.join(root, 'github', 'toolbox', 'skills', 'review');
  const categorizedRepoSkill = path.join(root, 'github', 'toolbox', 'skills', 'engineering', 'tdd');
  const singleSkillRepo = path.join(root, 'github', 'single-skill-repo', 'skills');

  await ensureSourceFolders(root);
  await mkdir(personalSkill, { recursive: true });
  await mkdir(repoSkill, { recursive: true });
  await mkdir(categorizedRepoSkill, { recursive: true });
  await mkdir(singleSkillRepo, { recursive: true });
  await writeFile(path.join(personalSkill, 'SKILL.md'), '---\ndescription: Personal writing\n---\n');
  await writeFile(path.join(repoSkill, 'SKILL.md'), '---\ndescription: Repo review\n---\n');
  await writeFile(path.join(categorizedRepoSkill, 'SKILL.md'), '---\ndescription: Test first\n---\n');
  await writeFile(path.join(singleSkillRepo, 'SKILL.md'), '---\ndescription: Single skill repo\n---\n');

  const state = await getState(root, project);
  const ids = state.skills.map((skill) => skill.id).sort();

  assert.deepEqual(ids, [
    'github/single-skill-repo/skills',
    'github/toolbox/skills/review',
    'github/toolbox/skills/engineering/tdd',
    'personal/writing'
  ].sort());
  assert.equal(state.skills.find((skill) => skill.id === 'github/single-skill-repo/skills').name, 'single-skill-repo');
  assert.equal(state.skills.find((skill) => skill.id === 'github/toolbox/skills/review').name, 'review');
  assert.equal(state.skills.find((skill) => skill.id === 'github/toolbox/skills/review').collection, 'toolbox');
  assert.equal(state.skills.find((skill) => skill.id === 'personal/writing').collection, 'writing');
});

test('scans repository-provided root skills', async () => {
  const root = await makeTempDir('skills-root-');
  const project = await makeTempDir('skills-project-');
  const skill = path.join(root, 'skills', 'skillcaddy-manager');

  await ensureSourceFolders(root);
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '---\ndescription: Manage project skills\n---\n');

  const state = await getState(root, project);
  assert.equal(state.skills.length, 1);
  assert.equal(state.skills[0].id, 'local/skillcaddy-manager');
  assert.equal(state.skills[0].source, 'local');
  assert.equal(state.skills[0].collection, 'skillcaddy-manager');
  assert.equal(state.skills[0].description, 'Manage project skills');

  const result = await enableSkill(root, {
    projectPath: project,
    skillPath: skill,
    alias: 'skillcaddy-manager'
  });
  assert.equal(result.targetPath, skill);
});

test('ignores legacy metadata at runtime and writes notes and tags to sidecar storage', async () => {
  const root = await makeTempDir('skills-root-');
  const project = await makeTempDir('skills-project-');
  const skill = path.join(root, 'personal', 'metadata-skill');
  const legacyMetadataPath = path.join(skill, 'skillcaddy.json');

  await ensureSourceFolders(root);
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '---\ndescription: Agent trigger text\n---\n');
  await writeFile(legacyMetadataPath, JSON.stringify({
    note: 'Human readable note',
    tags: ['Developer Tools', 'Quality']
  }));

  const state = await getState(root, project);
  assert.equal(state.skills[0].note, '');
  assert.deepEqual(state.skills[0].tags, []);
  assert.equal(state.skills[0].autoEnable, true);
  assert.equal(state.skills[0].hasMetadata, false);
  assert.equal(state.skills[0].metadataStorage, undefined);
  assert.equal(state.advice.some((item) => item.type === 'legacy-metadata-deprecated'), false);

  const result = await updateSkillMetadata(root, {
    skillPath: skill,
    note: '  Updated note  ',
    tags: ['Productivity', 'Developer Tools', 'Productivity', ''],
    autoEnable: false
  });

  assert.equal(result.metadata.note, 'Updated note');
  assert.deepEqual(result.metadata.tags, ['Productivity', 'Developer Tools']);
  assert.equal(result.metadata.autoEnable, false);
  assert.match(result.metadata.metadataPath, /\.skillcaddy\/metadata\/personal\/metadata-skill\/skillcaddy\.json$/);
  assert.equal(JSON.parse(await readFile(legacyMetadataPath, 'utf8')).note, 'Human readable note');

  const nextState = await getState(root, project);
  assert.equal(nextState.skills[0].note, 'Updated note');
  assert.deepEqual(nextState.skills[0].tags, ['Productivity', 'Developer Tools']);
  assert.equal(nextState.skills[0].autoEnable, false);
  assert.equal(nextState.skills[0].metadataStorage, 'sidecar');
});

test('previews and applies legacy metadata migration without deleting the source file', async () => {
  const root = await makeTempDir('skills-root-');
  const project = await makeTempDir('skills-project-');
  const skill = path.join(root, 'personal', 'legacy-note');
  const legacyMetadataPath = path.join(skill, 'skillcaddy.json');

  await ensureSourceFolders(root);
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '# Legacy note\n');
  await writeFile(legacyMetadataPath, JSON.stringify({ note: '旧备注', tags: ['Legacy'], autoEnable: false }));

  let state = await getState(root, project);
  assert.equal(state.skills[0].hasMetadata, false);
  assert.equal(state.skills[0].note, '');

  const preview = await migrateLegacySkillMetadata(root, state.skills);
  assert.equal(preview.dryRun, true);
  assert.equal(preview.migrated, 0);
  assert.deepEqual(preview.pending.map((item) => item.id), ['personal/legacy-note']);

  const applied = await migrateLegacySkillMetadata(root, state.skills, { write: true });
  assert.equal(applied.dryRun, false);
  assert.equal(applied.migrated, 1);
  assert.equal(JSON.parse(await readFile(legacyMetadataPath, 'utf8')).note, '旧备注');

  state = await getState(root, project);
  assert.equal(state.skills[0].metadataStorage, 'sidecar');
  assert.equal(state.skills[0].note, '旧备注');
  assert.equal(state.advice.some((item) => item.type === 'legacy-metadata-deprecated'), false);
});

test('writes new skillcaddy metadata outside source repositories', async () => {
  const root = await makeTempDir('skills-root-');
  const project = await makeTempDir('skills-project-');
  const skill = path.join(root, 'github', 'toolbox', 'skills', 'review');

  await ensureSourceFolders(root);
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '# Review\n');

  const result = await updateSkillMetadata(root, {
    skillPath: skill,
    note: 'Review before merging.',
    tags: ['Quality'],
    autoEnable: false
  });

  assert.equal(result.metadataPath, path.join(root, '.skillcaddy', 'metadata', 'github', 'toolbox', 'skills', 'review', 'skillcaddy.json'));
  await assert.rejects(
    () => readFile(path.join(skill, 'skillcaddy.json'), 'utf8'),
    /ENOENT/
  );

  const state = await getState(root, project);
  assert.equal(state.skills[0].note, 'Review before merging.');
  assert.deepEqual(state.skills[0].tags, ['Quality']);
  assert.equal(state.skills[0].autoEnable, false);
});

test('rejects metadata writes outside configured source directories', async () => {
  const root = await makeTempDir('skills-root-');
  const outsideSkill = await makeTempDir('outside-skill-');

  await ensureSourceFolders(root);
  await writeFile(path.join(outsideSkill, 'SKILL.md'), '# Outside\n');

  await assert.rejects(
    () => updateSkillMetadata(root, { skillPath: outsideSkill, note: 'Nope', tags: ['Risk'] }),
    /skillPath 必须位于当前 AISkills 的来源目录或仓库 skills 目录内/
  );
});

test('reports unmanaged project skills and duplicate library names as advice', async () => {
  const root = await makeTempDir('skills-root-');
  const project = await makeTempDir('skills-project-');
  const personalSkill = path.join(root, 'personal', 'review');
  const repoSkill = path.join(root, 'github', 'toolbox', 'skills', 'review');
  const unmanagedSkill = await makeTempDir('unmanaged-skill-');
  const agentsSkills = path.join(project, '.agents', 'skills');

  await ensureSourceFolders(root);
  await mkdir(personalSkill, { recursive: true });
  await mkdir(repoSkill, { recursive: true });
  await mkdir(agentsSkills, { recursive: true });
  await writeFile(path.join(personalSkill, 'SKILL.md'), '# Personal review\n');
  await writeFile(path.join(repoSkill, 'SKILL.md'), '# Repo review\n');
  await writeFile(path.join(unmanagedSkill, 'SKILL.md'), '# Unmanaged\n');
  await symlink(unmanagedSkill, path.join(agentsSkills, 'unmanaged'), 'dir');
  await mkdir(path.join(agentsSkills, 'manual'), { recursive: true });

  const state = await getState(root, project);
  const adviceTypes = state.advice.map((advice) => advice.type);

  assert.ok(adviceTypes.includes('project-unmanaged-symlink'));
  assert.ok(adviceTypes.includes('project-unmanaged-entry'));
  assert.ok(adviceTypes.includes('library-duplicate-name'));
  const duplicate = state.advice.find((item) => item.type === 'library-duplicate-name');
  assert.deepEqual(duplicate.skills.map((skill) => skill.suggestedAlias), ['personal-review', 'toolbox-review']);
  assert.deepEqual(duplicate.actions.map((action) => action.type), ['enable-with-alias', 'enable-with-alias']);
});

test('ignores hidden files and plain files when scanning enabled skills', async () => {
  const root = await makeTempDir('skills-root-');
  const project = await makeTempDir('skills-project-');
  const agentsSkills = path.join(project, '.agents', 'skills');

  await ensureSourceFolders(root);
  await mkdir(agentsSkills, { recursive: true });
  await writeFile(path.join(agentsSkills, '.DS_Store'), 'ignored');
  await writeFile(path.join(agentsSkills, 'README.txt'), 'ignored');
  await mkdir(path.join(agentsSkills, 'manual'), { recursive: true });

  const state = await getState(root, project);
  assert.deepEqual(state.enabled.map((skill) => skill.alias), ['manual']);
  assert.deepEqual(state.advice.map((advice) => advice.alias), ['manual']);
});

test('disable only removes symlinks and keeps original files', async () => {
  const root = await makeTempDir('skills-root-');
  const project = await makeTempDir('skills-project-');
  const skill = path.join(root, 'github', 'security-audit');
  const skillFile = path.join(skill, 'SKILL.md');

  await ensureSourceFolders(root);
  await mkdir(skill, { recursive: true });
  await writeFile(skillFile, '# Security audit\n');
  await enableSkill(root, { projectPath: project, skillPath: skill, alias: 'security-audit' });

  const result = await disableSkill({ projectPath: project, alias: 'security-audit' });
  assert.equal(result.removed, true);
  assert.equal(await readFile(skillFile, 'utf8'), '# Security audit\n');

  const nextState = await getState(root, project);
  assert.equal(nextState.enabled.length, 0);
});

test('syncs Claude skills as a real directory with per-skill symlinks', async () => {
  const project = await makeTempDir('skills-project-');
  const skill = path.join(project, 'personal', 'claude-review');

  await ensureSourceFolders(project);
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '# Claude review\n');
  await enableSkill(project, { projectPath: project, skillPath: skill, alias: 'claude-review' });

  const result = await syncClaudeSkills(project);
  assert.equal(result.targetPath, path.join(project, '.agents', 'skills'));
  assert.equal(result.unchanged, false);

  const claudeSkills = path.join(project, '.claude', 'skills');
  const stat = await lstat(claudeSkills);
  assert.equal(stat.isSymbolicLink(), false, '.claude/skills 应该是真实目录，不是软链接');
  assert.equal(stat.isDirectory(), true);

  const claudeEntry = await lstat(path.join(claudeSkills, 'claude-review'));
  assert.equal(claudeEntry.isSymbolicLink(), true, '.claude/skills/<alias> 应该是软链接');

  const state = await getState(project, project);
  assert.equal(state.claude.exists, true);
  assert.equal(state.claude.skills[0].alias, 'claude-review');

  const again = await syncClaudeSkills(project);
  assert.equal(again.unchanged, true);

  assert.equal((await unlinkClaudeSkill({ projectPath: project, alias: 'claude-review' })).removed, true);
  assert.equal((await getState(project, project)).claude.skills.length, 0);

  const removed = await unlinkClaudeSkills(project);
  assert.equal(removed.removed, false, '目录已空，不应算移除');
});

test('disabling an agents skill does not remove the Claude entry', async () => {
  const project = await makeTempDir('skills-project-');
  const skill = path.join(project, 'personal', 'isolated');

  await ensureSourceFolders(project);
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '# Isolated\n');
  await enableSkill(project, { projectPath: project, skillPath: skill, alias: 'isolated' });
  await syncClaudeSkills(project);

  assert.equal((await getState(project, project)).claude.skills[0].alias, 'isolated');

  await disableSkill({ projectPath: project, alias: 'isolated' });

  const state = await getState(project, project);
  assert.equal(state.enabled.length, 0, 'agents 列表里应该已经移除');
  assert.equal(state.claude.skills.length, 1, 'Claude 列表里应该仍然存在（独立软链接）');
  assert.equal(state.claude.skills[0].alias, 'isolated');
  assert.equal(state.claude.skills[0].exists, false, '目标已不存在，标记为断链');
});

test('migrates legacy .claude/skills directory symlink to per-skill layout', async () => {
  const project = await makeTempDir('skills-project-');
  const skill = path.join(project, 'personal', 'legacy');

  await ensureSourceFolders(project);
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '# Legacy\n');
  await enableSkill(project, { projectPath: project, skillPath: skill, alias: 'legacy' });

  // 手动模拟旧版 layout：.claude/skills -> ../.agents/skills
  const claudeParent = path.join(project, '.claude');
  await mkdir(claudeParent, { recursive: true });
  await symlink('../.agents/skills', path.join(claudeParent, 'skills'), 'dir');

  const beforeStat = await lstat(path.join(claudeParent, 'skills'));
  assert.equal(beforeStat.isSymbolicLink(), true, '前置条件：应该是目录级软链接');

  const result = await syncClaudeSkills(project);
  assert.equal(result.unchanged, false);

  const afterStat = await lstat(path.join(claudeParent, 'skills'));
  assert.equal(afterStat.isSymbolicLink(), false, '迁移后应该是真实目录');
  assert.equal(afterStat.isDirectory(), true);

  const state = await getState(project, project);
  assert.equal(state.claude.skills[0].alias, 'legacy');
  assert.equal(state.claude.skills[0].isSymlink, true);
});

test('Claude list is sorted alphabetically by alias', async () => {
  const project = await makeTempDir('skills-project-');
  const sources = ['zebra', 'alpha', 'mango', 'banana'];
  const expectedOrder = ['alpha', 'banana', 'mango', 'zebra'];

  await ensureSourceFolders(project);
  for (const alias of sources) {
    const dir = path.join(project, 'personal', alias);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'SKILL.md'), `# ${alias}\n`);
    await enableSkill(project, { projectPath: project, skillPath: dir, alias });
  }
  await syncClaudeSkills(project);

  const state = await getState(project, project);
  const aliases = state.claude.skills.map((skill) => skill.alias);
  assert.deepEqual(aliases, expectedOrder);

  // agents 列也得是排序的
  const agentsAliases = state.enabled.map((skill) => skill.alias);
  assert.deepEqual(agentsAliases, expectedOrder);
});

async function makeTempDir(prefix) {
  const dir = path.join(tmpdir(), `${prefix}${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  return dir;
}
