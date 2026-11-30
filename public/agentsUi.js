import { emptyState } from './emptyState.js';
import { t } from './i18n.js';

export function renderAgentsSkills({ enabled, skills, elements, onDisable, scope = 'project', isPreview = false, query = '' }) {
  const config = scopeConfig(scope, elements);
  const list = config.list;
  const clearButton = config.clearButton;
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = enabled.filter((skill) => matchesEnabledQuery(skill, skills, normalizedQuery));
  clearButton.disabled = isPreview && config.previewOnly ? true : !enabled.some((skill) => skill.canDisable ?? skill.isSymlink);
  if (isPreview && config.previewOnly) {
    clearButton.title = t('preview.readOnly');
  }
  config.resultCount.hidden = !normalizedQuery;
  config.resultCount.textContent = normalizedQuery ? t('enabled.resultCount', { shown: filtered.length, total: enabled.length }) : '';
  list.replaceChildren();
  if (enabled.length === 0) {
    list.append(emptyState(
      config.emptyTitle,
      config.emptyDetail
    ));
    return 0;
  }
  if (filtered.length === 0) {
    list.append(emptyState(t('common.noMatch'), t('enabled.noMatchDetail')));
    return 0;
  }

  filtered.forEach((skill) => {
    const item = document.createElement('article');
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
    item.querySelector('.path').textContent = skill.targetPath || skill.linkPath;

    const sourceSkill = skills.find((s) => s.path === skill.targetPath);
    const sourceChip = item.querySelector('.enabled-source');
    if (sourceSkill) {
      // 同名 skill 可能来自多个来源：alias 旁标注来源，否则两行同名条目无法区分。
      sourceChip.textContent = sourceSkill.source;
      sourceChip.title = t('enabled.sourceChipTitle', { collection: sourceSkill.collection });
    } else {
      sourceChip.hidden = true;
    }
    if (sourceSkill) {
      const description = sourceSkill.note || sourceSkill.description;
      if (description) item.title = description;
    }

    const button = document.createElement('button');
    button.className = 'secondary danger';
    button.type = 'button';
    // 单条用「移除」，只有整栏批量才叫「清空」：此前两者共用一个词，
    // 光看标签分不出作用域。
    button.textContent = t('common.remove');
    button.dataset.focusKey = `${config.key}-remove:${skill.alias}`;
    button.dataset.focusFallbackSelector = `${config.selector} [data-focus-key^="${config.key}-remove:"]:not(:disabled)`;
    button.dataset.focusFallbackKey = 'enabled-search';
    button.setAttribute('aria-label', t('enabled.removeAria', {
      scope: config.label,
      directory: config.directory,
      alias: skill.alias,
      source: sourceSkill ? t('enabled.removeAriaSource', { source: sourceSkill.source }) : ''
    }));
    button.disabled = isPreview && config.previewOnly ? true : !(skill.canDisable ?? skill.isSymlink);
    if (isPreview && config.previewOnly) {
      button.title = t('preview.readOnly');
    }
    button.addEventListener('click', () => onDisable(skill.alias));
    item.querySelector('.actions').append(button);
    list.append(item);
  });
  return filtered.length;
}

function matchesEnabledQuery(skill, skills, query) {
  if (!query) return true;
  const sourceSkill = skills.find((candidate) => candidate.path === skill.targetPath);
  const fields = [
    skill.alias,
    skill.targetPath,
    skill.linkPath,
    sourceSkill?.name,
    sourceSkill?.source,
    sourceSkill?.collection,
    sourceSkill?.description,
    sourceSkill?.note,
    ...(sourceSkill?.tags || [])
  ];
  return fields.some((value) => String(value || '').toLowerCase().includes(query));
}

function scopeConfig(scope, elements) {
  if (scope === 'global') {
    return {
      key: 'global',
      label: t('scope.label.global'),
      directory: '.agents/skills',
      list: elements.globalList,
      clearButton: elements.disableGlobal,
      resultCount: elements.globalResultCount,
      selector: '#globalList',
      previewOnly: false,
      emptyTitle: t('enabled.globalEmptyTitle'),
      emptyDetail: t('enabled.globalEmptyDetail')
    };
  }
  if (scope === 'hermes') {
    return {
      key: 'hermes',
      label: 'Hermes',
      directory: '~/.hermes/skills',
      list: elements.hermesList,
      clearButton: elements.disableHermes,
      resultCount: elements.hermesResultCount,
      selector: '#hermesList',
      previewOnly: false,
      emptyTitle: t('enabled.hermesEmptyTitle'),
      emptyDetail: t('enabled.hermesEmptyDetail')
    };
  }
  if (scope === 'codebuddy') {
    return {
      key: 'codebuddy',
      label: 'CodeBuddy',
      directory: '.codebuddy/skills',
      list: elements.codebuddyList,
      clearButton: elements.disableCodebuddy,
      resultCount: elements.codebuddyResultCount,
      selector: '#codebuddyList',
      previewOnly: false,
      emptyTitle: t('enabled.codebuddyEmptyTitle'),
      emptyDetail: t('enabled.codebuddyEmptyDetail')
    };
  }
  return {
    key: 'agents',
    label: t('scope.label.project'),
    directory: '.agents/skills',
    list: elements.enabledList,
    clearButton: elements.disableAgents,
    resultCount: elements.agentsResultCount,
    selector: '#enabledList',
    previewOnly: true,
    emptyTitle: t('enabled.projectEmptyTitle'),
    emptyDetail: t('enabled.projectEmptyDetail')
  };
}
