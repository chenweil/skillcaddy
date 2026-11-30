import { emptyState } from './emptyState.js';
import { t } from './i18n.js';

// Claude Code 段复用与 .agents/skills 完全相同的 .enabled 组件。
// 唯一差异：Claude Code 段有「同步」动作（项目 .agents/skills → Claude Code 软链），
// 因此额外接收 syncEnabled 回调，并在列头由 index.html 提供按钮。
export function renderClaudeStatus({ claude, skills, elements, onUnlink, onSync, isPreview = false, query = '' }) {
  const normalizedQuery = query.trim().toLowerCase();
  elements.unlinkClaude.disabled = isPreview || !claude || !claude.exists || claude.skills.length === 0;
  if (isPreview) {
    elements.unlinkClaude.title = t('preview.readOnly');
    elements.syncClaude.disabled = true;
    elements.syncClaude.title = t('preview.readOnly');
  } else {
    elements.syncClaude.disabled = !claude || !claude.exists;
    elements.syncClaude.title = t('claude.syncTitle');
  }
  if (onSync) elements.syncClaude.onclick = onSync;
  if (!claude || !claude.exists) {
    elements.claudeResultCount.hidden = true;
    elements.claudeResultCount.textContent = '';
    // 此前这里直接清空，整栏渲染成一片空白：用户既不知道这栏是什么，
    // 也不知道同栏标题里的「同步」就是填充它的入口。
    elements.claudeSkillList.replaceChildren(emptyState(
      t('claude.emptyTitle'),
      t('claude.emptyDetail')
    ));
    return 0;
  }

  const filtered = claude.skills.filter((skill) => matchesEnabledQuery(skill, skills, normalizedQuery));
  elements.claudeResultCount.hidden = !normalizedQuery;
  elements.claudeResultCount.textContent = normalizedQuery ? t('enabled.resultCount', { shown: filtered.length, total: claude.skills.length }) : '';
  if (filtered.length === 0 && claude.skills.length > 0) {
    elements.claudeSkillList.replaceChildren(emptyState(t('common.noMatch'), t('enabled.noMatchDetail')));
    return 0;
  }

  renderClaudeSkills({ skills: filtered, sourceSkills: skills, elements, onUnlink, isPreview });
  return filtered.length;
}

function matchesEnabledQuery(skill, sourceSkills, query) {
  if (!query) return true;
  const sourceSkill = sourceSkills.find((candidate) => candidate.name === skill.alias);
  const fields = [
    skill.alias,
    skill.targetPath,
    sourceSkill?.name,
    sourceSkill?.source,
    sourceSkill?.collection,
    sourceSkill?.description,
    sourceSkill?.note,
    ...(sourceSkill?.tags || [])
  ];
  return fields.some((value) => String(value || '').toLowerCase().includes(query));
}

function renderClaudeSkills({ skills, sourceSkills, elements, onUnlink, isPreview = false }) {
  elements.claudeSkillList.replaceChildren();
  if (skills.length === 0) {
    elements.claudeSkillList.append(emptyState(
      t('claude.noneSyncedTitle'),
      t('claude.noneSyncedDetail')
    ));
    return;
  }

  skills.forEach((skill) => {
    const item = document.createElement('article');
    // 与 .agents/skills / 全局 / Hermes 同款结构：name + 来源徽标 + 路径 + 移除按钮。
    item.className = 'enabled';
    item.dataset.focusScope = '';
    item.innerHTML = `
      <div>
        <div class="enabled-head">
          <strong class="name"></strong>
          <span class="tag-pill enabled-source"></span>
        </div>
        <p class="path"></p>
      </div>
      <div class="actions"></div>
    `;
    item.querySelector('.name').textContent = skill.alias;
    item.querySelector('.path').textContent = skill.targetPath || t(skill.isSymlink ? 'claude.brokenLink' : 'claude.notSymlink');

    // Claude Code 软链的目标是某个 skill 原件；按 alias 找到来源后挂上 source 徽标，
    // 视觉上与 .agents/skills 列表对齐（同源同名条目也能靠徽标区分）。
    const sourceSkill = sourceSkills.find((s) => s.name === skill.alias);
    const sourceChip = item.querySelector('.enabled-source');
    if (sourceSkill) {
      sourceChip.textContent = sourceSkill.source;
      sourceChip.title = t('enabled.sourceChipTitle', { collection: sourceSkill.collection });
      const description = sourceSkill.note || sourceSkill.description;
      if (description) item.title = description;
    } else {
      sourceChip.hidden = true;
    }

    const button = document.createElement('button');
    button.className = 'secondary danger';
    button.type = 'button';
    // 与 agents 列表一致：单条用「移除」。
    button.textContent = t('common.remove');
    button.dataset.focusKey = `claude-remove:${skill.alias}`;
    button.dataset.focusFallbackSelector = '#claudeSkillList [data-focus-key^="claude-remove:"]:not(:disabled)';
    button.dataset.focusFallbackKey = 'enabled-search';
    button.setAttribute('aria-label', t('claude.removeAria', { alias: skill.alias }));
    button.disabled = isPreview || !skill.isSymlink;
    if (!skill.isSymlink) {
      button.textContent = t('claude.cannotRemove');
      button.title = t('claude.cannotRemoveTitle');
      button.setAttribute('aria-label', t('claude.cannotRemoveAria', { alias: skill.alias }));
    }
    if (isPreview) button.title = t('preview.readOnly');
    button.addEventListener('click', () => onUnlink(skill.alias));
    item.querySelector('.actions').append(button);
    elements.claudeSkillList.append(item);
  });
}
