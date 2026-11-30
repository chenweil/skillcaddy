import { msg } from './i18n.js';

export const ENABLEMENT_SCOPES = Object.freeze(['project', 'global', 'hermes', 'codebuddy']);

/**
 * 绑定到某一个项目的作用域：缺少 projectPath 时不能推断目录，也不能降级成
 * 其它作用域。CodeBuddy 与项目作用域都写进项目目录，所以两者同属这一组。
 */
export const PROJECT_SCOPES = Object.freeze(['project', 'codebuddy']);

export function normalizeEnablementScope(value = 'project') {
  if (!ENABLEMENT_SCOPES.includes(value)) {
    throw new Error(msg('scope.invalid', { value }));
  }
  return value;
}

export function requiresProjectPath(scope) {
  return PROJECT_SCOPES.includes(scope);
}
