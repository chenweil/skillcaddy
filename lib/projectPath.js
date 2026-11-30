import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { msg } from './i18n.js';

const SYSTEM_PROJECT_PATHS = new Set([
  path.parse(process.cwd()).root,
  '/Applications',
  '/Library',
  '/System',
  '/bin',
  '/etc',
  '/opt',
  '/private',
  '/sbin',
  '/tmp',
  '/usr',
  '/var'
]);

export function normalizeProjectPath(value) {
  const projectPath = requirePath(value, 'projectPath');
  assertSafeProjectPath(projectPath);
  return projectPath;
}

/**
 * 该路径现在是否还是一个存在的目录。
 *
 * 历史项目可能已经被移动或删除（例如仓库搬家），这里只回答"还在不在"，
 * 不做任何安全判定：调用方自己决定是提示、剔除还是回退。
 */
export async function isExistingDirectory(value) {
  if (!value || typeof value !== 'string') return false;
  try {
    const info = await stat(path.resolve(value));
    return info.isDirectory();
  } catch {
    return false;
  }
}

export function requirePath(value, label) {
  if (!value || typeof value !== 'string') {
    throw new Error(msg('path.empty', { label }));
  }

  return path.resolve(value);
}

function assertSafeProjectPath(projectPath) {
  if (SYSTEM_PROJECT_PATHS.has(projectPath)) {
    throw new Error(msg('projectPath.system', { path: projectPath }));
  }

  const homePath = path.resolve(homedir());
  if (projectPath === homePath) {
    throw new Error(msg('projectPath.home', { path: projectPath }));
  }

  if (isAncestor(projectPath, homePath)) {
    throw new Error(msg('projectPath.homeAncestor', { path: projectPath }));
  }
}

function isAncestor(parentPath, childPath) {
  const relative = path.relative(parentPath, childPath);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative);
}
