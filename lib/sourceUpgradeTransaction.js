/**
 * Source upgrade transactions
 *
 * Two strategies for atomic source updates:
 * - DIRECTORY_REPLACEMENT: For local, archive, and remote-file sources
 * - GIT_FAST_FORWARD: For Git sources
 *
 * Both follow the same phase structure:
 * - PREPARE: Stage content and registry entries
 * - COMMIT: Make changes active
 * - CLEANUP: Remove temporary artifacts (directory only)
 * - ROLLBACK: Undo on failure
 * - DISCARD: Clean up staging state
 *
 * See sourceUpgrade.js for the lifecycle orchestration.
 */
import { execFile as execFileCallback } from 'node:child_process';
import {
  lstat,
  rename,
  rm
} from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { SourceAcquisitionError } from './sourceAcquisitionError.js';
import {
  discardStagedSourceRecord,
  publishStagedSourceRecord,
  stageSourceRecord,
  writeSourceRecord
} from './sourceRegistry.js';
import { isShallowCheckout } from './sourceGitShallow.js';

const execFile = promisify(execFileCallback);

// === Directory Replacement Strategy ===
// For local, archive, and remote-file sources

export const defaultSourceUpdateFileOperations = { rename, rm };

export async function prepareDirectorySourceReplacement({
  rootDir,
  destination,
  stagingRoot,
  preparedContentRoot,
  nextRecord,
  fileOperations
}) {
  const previousSource = path.join(stagingRoot, 'previous-source');
  const previousRecord = path.join(stagingRoot, 'previous-record.json');
  const stagedRecord = await stageSourceRecord(rootDir, nextRecord);
  return {
    destination,
    fileOperations,
    preparedContentRoot,
    previousRecord,
    previousSource,
    stagedRecord
  };
}

export async function commitDirectorySourceReplacement(state) {
  await state.fileOperations.rename(state.destination, state.previousSource);
  await state.fileOperations.rename(
    state.preparedContentRoot,
    state.destination
  );
  await state.fileOperations.rename(
    state.stagedRecord.targetPath,
    state.previousRecord
  );
  await state.fileOperations.rename(
    state.stagedRecord.temporaryPath,
    state.stagedRecord.targetPath
  );
}

export async function cleanupDirectorySourceReplacement(state) {
  await state.fileOperations.rm(
    state.previousSource,
    { recursive: true, force: true }
  );
  await state.fileOperations.rm(state.previousRecord, { force: true });
}

export async function rollbackDirectorySourceReplacement(state) {
  if (await pathExists(state.previousRecord)) {
    await restorePublishedPath({
      fileOperations: state.fileOperations,
      backup: state.previousRecord,
      target: state.stagedRecord.targetPath,
      removeOptions: { force: true }
    });
  }
  if (await pathExists(state.previousSource)) {
    await restorePublishedPath({
      fileOperations: state.fileOperations,
      backup: state.previousSource,
      target: state.destination,
      removeOptions: { recursive: true, force: true }
    });
  }
}

export async function discardDirectorySourceReplacement(state) {
  await discardStagedSourceRecord(state.stagedRecord);
}

// === Git Fast-Forward Strategy ===
// For Git sources

export async function prepareGitSourceFastForward({
  rootDir,
  record,
  nextRecord,
  incomingCommit,
  publishRecord = publishStagedSourceRecord
}) {
  return {
    destination: path.resolve(rootDir, record.installPath),
    incomingCommit,
    previousRecord: record,
    publishRecord,
    recordPublished: false,
    rootDir,
    sourceId: record.sourceId,
    stagedRecord: await stageSourceRecord(rootDir, nextRecord)
  };
}

export async function commitGitSourceFastForward(state) {
  await state.publishRecord(state.stagedRecord);
  state.recordPublished = true;
  // 浅克隆里 `--depth 1` 的 fetch 不带「旧 HEAD → incoming」这段历史，
  // `merge --ff-only` 无法判定祖先关系。前置条件（工作树干净、记录 commit ==
  // 当前 HEAD、远端同 ref）已在 plan 阶段核对过，这里直接移动分支指针。
  const shallow = await isShallowCheckout(
    (directory, args) => readGitOutput(directory, args),
    state.destination
  );
  if (shallow) {
    // `reset --hard` 不会像 merge 那样在冲突时停下来，所以先自己确认工作树干净：
    // 计划生成之后仓库可能被改过，未跟踪文件交给 git 自己在覆盖时拒绝。
    const tracked = await readGitOutput(
      state.destination,
      ['status', '--porcelain', '--untracked-files=no']
    );
    if (tracked) {
      throw gitUpdateError(
        'git-update',
        `Could not fast-forward Git source: ${state.sourceId}`
      );
    }
    await execGit(
      state.destination,
      ['reset', '--hard', '--quiet', state.incomingCommit],
      state.sourceId,
      'Could not fast-forward Git source'
    );
    await pruneShallowSnapshot(state.destination, state.sourceId);
  } else {
    await execGit(
      state.destination,
      ['merge', '--ff-only', '--no-edit', state.incomingCommit],
      state.sourceId,
      'Could not fast-forward Git source'
    );
  }
  const installedCommit = await readGitOutput(
    state.destination,
    ['rev-parse', 'HEAD']
  );
  if (installedCommit !== state.incomingCommit) {
    throw gitUpdateError(
      'git-update',
      `Git source did not advance to the planned commit: ${state.sourceId}`
    );
  }
}

export async function rollbackGitSourceFastForward(state) {
  if (!state.recordPublished) return;
  await writeSourceRecord(state.rootDir, state.previousRecord);
}

export async function discardGitSourceFastForward(state) {
  await discardStagedSourceRecord(state.stagedRecord);
}

// === Private helpers ===

async function pathExists(targetPath) {
  try {
    await lstat(targetPath);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function restorePublishedPath({
  fileOperations,
  backup,
  target,
  removeOptions
}) {
  await fileOperations.rm(target, removeOptions);
  await fileOperations.rename(backup, target);
}

/**
 * 旧的浅边界在 reset 之后已经不可达；不 gc 的话每次同步都会把上一版快照留在盘上。
 * 清理是尽力而为：失败只多占空间，不影响已经完成的更新。
 */
async function pruneShallowSnapshot(destination, sourceId) {
  try {
    await execGit(
      destination,
      ['gc', '--prune=now', '--quiet'],
      sourceId,
      'Could not compact Git source'
    );
  } catch {
    // 忽略。
  }
}

async function readGitOutput(directory, args) {
  const result = await execGit(
    directory,
    args,
    'source',
    'Could not inspect Git source'
  );
  return result.stdout.trim();
}

async function execGit(directory, args, sourceId, action) {
  try {
    return await execFile('git', ['-C', directory, ...args]);
  } catch {
    throw gitUpdateError('git-update', `${action}: ${sourceId}`);
  }
}

function gitUpdateError(category, message, exitCode = 1) {
  return new SourceAcquisitionError(category, message, exitCode);
}
