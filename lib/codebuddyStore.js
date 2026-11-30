import path from 'node:path';
import { normalizeProjectPath } from './projectPath.js';
import { scanSkillLinks } from './skillLinkStore.js';

export const CODEBUDDY_ELIGIBLE_SOURCES = Object.freeze(['official', 'github', 'personal']);

/**
 * CodeBuddy 的项目级 skill 目录。
 *
 * CodeBuddy 读取 <项目>/.codebuddy/skills/ 与 ~/.codebuddy/skills/，但完全不读取
 * .agents 目录，所以这个作用域必须单独落盘，不能借用项目或全局 Agents 作用域。
 */
export function getCodebuddySkillsDir({ projectPath, codebuddyDir } = {}) {
  if (codebuddyDir) return path.resolve(codebuddyDir);
  return path.join(normalizeProjectPath(projectPath), '.codebuddy', 'skills');
}

export async function scanCodebuddySkills({ projectPath, codebuddyDir } = {}) {
  const directory = getCodebuddySkillsDir({ projectPath, codebuddyDir });
  const skills = await scanSkillLinks(directory);
  return skills
    .map((skill) => ({ ...skill, agent: 'CodeBuddy', scope: 'codebuddy', directory }))
    .sort((left, right) => left.alias.localeCompare(right.alias));
}

export function isCodebuddyEligibleSource(source) {
  return CODEBUDDY_ELIGIBLE_SOURCES.includes(source);
}
