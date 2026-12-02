/**
 * Git 快照深度策略
 *
 * 原件库的用法是"读当前快照"：历史、其它分支、tag 都不参与 skill 发现，
 * 但默认 clone 会把它们全部拉下来。实测 53 个 checkout 里 .git 占库容量的 69%，
 * 单个 1.0G 的仓库瘦成单快照后是 126M。
 *
 * 默认只保留一个快照（--depth 1 --single-branch --no-tags）。
 * 需要历史（看 diff、切分支、按旧 commit 排查）时用 SKILLCADDY_GIT_DEPTH=full 退回全量。
 */

export const GIT_DEPTH_ENV = 'SKILLCADDY_GIT_DEPTH';

export function shallowHistoryEnabled(env = process.env) {
  return String(env?.[GIT_DEPTH_ENV] || '').trim().toLowerCase() !== 'full';
}

/** `git clone` 的深度参数；full 模式返回空数组。 */
export function cloneHistoryArgs(env = process.env) {
  return shallowHistoryEnabled(env)
    ? ['--depth', '1', '--single-branch', '--no-tags']
    : [];
}

/** `git fetch` 的深度参数；full 模式返回空数组。 */
export function fetchHistoryArgs(env = process.env) {
  return shallowHistoryEnabled(env) ? ['--depth', '1'] : [];
}

/**
 * checkout 是否为浅克隆。
 * `run(directory, args)` 返回 stdout，由调用方注入自己的 git 执行器。
 */
export async function isShallowCheckout(run, directory) {
  const stdout = await run(directory, ['rev-parse', '--is-shallow-repository']);
  return String(stdout).trim() === 'true';
}