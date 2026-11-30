import { syncClaudeSkills } from './claudeStore.js';
import { enableSkill } from './skillStore.js';
import { msg } from './i18n.js';

export async function enableProjectSkill(roots, input) {
  const result = await enableSkill(roots, input);

  if (result.scope !== 'project') return result;

  return {
    ...result,
    claudeSync: await syncClaudeBestEffort(input.projectPath)
  };
}

async function syncClaudeBestEffort(projectPath) {
  try {
    return await syncClaudeSkills(projectPath);
  } catch (error) {
    return {
      ok: false,
      error: error.message || msg('claude.syncFailed')
    };
  }
}
