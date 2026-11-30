import { renderAgentsSkills } from './agentsUi.js';
import { renderClaudeStatus } from './claudeUi.js';
import { emptyState } from './emptyState.js';
import { createHotView } from './hotUi.js';
import { applyStaticTranslations, getLocale, localeHeaders, setLocale, t } from './i18n.js';

// 静态文案先于任何渲染替换成当前语言，后续动态渲染只会覆盖自己负责的节点。
applyStaticTranslations();

const PROJECT_HISTORY_KEY = 'skillcaddy.projectHistory';
const MAX_PROJECT_HISTORY = 8;
const HERMES_TOGGLE_KEY = 'skillcaddy.showHermes';
// 默认不展示 Hermes：项目与 Claude Code 是主要工作面，Hermes 段按需打开。
const HERMES_TOGGLE_DEFAULT = false;
const CODEBUDDY_TOGGLE_KEY = 'skillcaddy.showCodebuddy';
// CodeBuddy 同样是按需打开的通道：默认收起，不打扰项目与 Claude Code 主工作面。
const CODEBUDDY_TOGGLE_DEFAULT = false;
// 需要 projectPath 的作用域：项目级 Agents 与项目级 CodeBuddy 都写进项目目录。
const PROJECT_SCOPES = ['project', 'codebuddy'];

function needsProjectPath(scope) {
  return PROJECT_SCOPES.includes(scope);
}

function enabledItemsForScope(scope) {
  if (scope === 'global') return state.global;
  if (scope === 'hermes') return state.hermes;
  if (scope === 'codebuddy') return state.codebuddy;
  return state.enabled;
}

function scopeDirectory(scope) {
  if (scope === 'hermes') return '~/.hermes/skills';
  if (scope === 'codebuddy') return '.codebuddy/skills';
  return '.agents/skills';
}

const state = {
  rootDir: '',
  projectPath: '',
  projectHistory: readProjectHistory(),
  skills: [],
  enabled: [],
  global: [],
  hermes: [],
  codebuddy: [],
  setups: [],
  sources: [],
  advice: [],
  claude: null,
  collapsedGroups: new Set(),
  knownGroups: new Set(),
  activeTag: '',
  searchQuery: '',
  enabledQuery: '',
  editingSkillId: '',
  stats: { total: 0, enabled: 0, available: 0 }
};

const elements = {
  hero: document.querySelector('.hero'),
  controlsForm: document.querySelector('#controlsForm'),
  projectPath: document.querySelector('#projectPath'),
  addProject: document.querySelector('#addProject'),
  projectHistory: document.querySelector('#projectHistory'),
  loadProject: document.querySelector('#loadProject'),
  refreshButton: document.querySelector('#refreshButton'),
  disableAgents: document.querySelector('#disableAgents'),
  disableGlobal: document.querySelector('#disableGlobal'),
  disableHermes: document.querySelector('#disableHermes'),
  disableCodebuddy: document.querySelector('#disableCodebuddy'),
  unlinkClaude: document.querySelector('#unlinkClaude'),
  syncClaude: document.querySelector('#syncClaude'),
  claudeSkillList: document.querySelector('#claudeSkillList'),
  hermesToggle: document.querySelector('#hermesToggle'),
  hermesSection: document.querySelector('[data-hermes-section]'),
  codebuddyToggle: document.querySelector('#codebuddyToggle'),
  codebuddySection: document.querySelector('[data-codebuddy-section]'),
  totalSkills: document.querySelector('#totalSkills'),
  sourceFilter: document.querySelector('#sourceFilter'),
  skillSearch: document.querySelector('#skillSearch'),
  enabledSearch: document.querySelector('#enabledSearch'),
  enabledSearchSummary: document.querySelector('#enabledSearchSummary'),
  enabledList: document.querySelector('#enabledList'),
  globalList: document.querySelector('#globalList'),
  hermesList: document.querySelector('#hermesList'),
  codebuddyList: document.querySelector('#codebuddyList'),
  agentsCount: document.querySelector('#agentsCount'),
  agentsResultCount: document.querySelector('#agentsResultCount'),
  globalCount: document.querySelector('#globalCount'),
  globalResultCount: document.querySelector('#globalResultCount'),
  hermesCount: document.querySelector('#hermesCount'),
  hermesResultCount: document.querySelector('#hermesResultCount'),
  codebuddyCount: document.querySelector('#codebuddyCount'),
  codebuddyResultCount: document.querySelector('#codebuddyResultCount'),
  claudeCount: document.querySelector('#claudeCount'),
  claudeResultCount: document.querySelector('#claudeResultCount'),
  skillList: document.querySelector('#skillList'),
  adviceList: document.querySelector('#adviceList'),
  adviceToggle: document.querySelector('#adviceToggle'),
  adviceCount: document.querySelector('#adviceCount'),
  tagTabs: document.querySelector('#tagTabs'),
  message: document.querySelector('#message'),
  errorMessage: document.querySelector('#errorMessage'),
  versionTag: document.querySelector('#versionTag'),
  heroTotalSkills: document.querySelector('#heroTotalSkills'),
  heroAgentsCount: document.querySelector('#heroAgentsCount'),
  heroClaudeCount: document.querySelector('#heroClaudeCount'),
  activeProject: document.querySelector('#activeProject'),
  hotView: document.querySelector('#hotView'),
  viewTabs: [...document.querySelectorAll('.topbar-tab')]
};

// These module-level states must be initialized before the startup top-level
// await below can resume through loadState() -> render().
let lastFilterSignature = '';
let filterExpandedGroups = new Set();
let isRestoringFocus = false;
let messageTimer = null;
let searchDebounceTimer = null;
let enabledSearchDebounceTimer = null;
// 首访（无历史、URL 无项目参数）时服务端展示的是仓库默认状态：
// 标注为预览，避免用户把 skillcaddy 自带的 skill 当成「别人配好的项目」。
let isPreviewSession = false;

// 项目路径框在 form 里，Enter 走隐式提交；点「读取项目」也是同一条 submit 路径。
// 读取进行中按钮处于忙碌态，此时的重复提交（如连按 Enter）直接忽略。
elements.controlsForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (elements.loadProject.disabled) return;
  isPreviewSession = false;
  // 用户开始读取自己的项目：hero 从此坍缩成状态带，不再占首屏。
  elements.hero.classList.add('is-compact');
  loadState({ feedback: true });
});
elements.addProject.addEventListener('click', addCurrentProject);
elements.refreshButton.addEventListener('click', () => loadState({ button: elements.refreshButton, feedback: true, busyText: t('common.refreshing'), doneKey: 'common.refreshed' }));
elements.sourceFilter.addEventListener('change', renderSkills);
// 每个按键全量重建列表 DOM 在几百个 skill 时会卡顿，防抖到停顿后再渲染。
elements.skillSearch.addEventListener('input', (event) => {
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => {
    state.searchQuery = event.target.value.trim().toLowerCase();
    renderSkills();
  }, 120);
});
elements.enabledSearch.addEventListener('input', (event) => {
  clearTimeout(enabledSearchDebounceTimer);
  enabledSearchDebounceTimer = setTimeout(() => {
    state.enabledQuery = event.target.value.trim().toLowerCase();
    renderEnabled();
  }, 120);
});
elements.unlinkClaude.addEventListener('click', unlinkClaude);
elements.syncClaude.addEventListener('click', syncClaude);
elements.disableAgents.addEventListener('click', () => disableAgents('project'));
elements.disableGlobal.addEventListener('click', () => disableAgents('global'));
elements.disableHermes.addEventListener('click', () => disableAgents('hermes'));
elements.disableCodebuddy.addEventListener('click', () => disableAgents('codebuddy'));

// Hermes 开关：默认关，状态落到 localStorage；body.hermes-hidden 控制三处 UI 同步消失。
applyHermesToggle(readHermesToggle());
elements.hermesToggle.addEventListener('change', (event) => {
  const next = event.target.checked;
  localStorage.setItem(HERMES_TOGGLE_KEY, JSON.stringify(next));
  applyHermesToggle(next);
  renderEnabled();
});

// CodeBuddy 开关与 Hermes 同构：默认关，状态落到 localStorage，
// body.codebuddy-hidden 控制三处 UI 同步消失。
applyCodebuddyToggle(readCodebuddyToggle());
elements.codebuddyToggle.addEventListener('change', (event) => {
  const next = event.target.checked;
  localStorage.setItem(CODEBUDDY_TOGGLE_KEY, JSON.stringify(next));
  applyCodebuddyToggle(next);
  renderEnabled();
});

// 只做两个高频快捷键：/ 聚焦搜索，Esc 逐级清除（先清搜索词，再清全部筛选）。
// 输入控件内不劫持按键，避免与正常输入冲突。
document.addEventListener('keydown', (event) => {
  const isEditable = Boolean(event.target.closest?.('input, textarea, select, [contenteditable="true"]'));

  if (event.key === '/' && !isEditable && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    elements.skillSearch.focus();
    return;
  }

  if (event.key !== 'Escape') return;

  if (event.target === elements.skillSearch && elements.skillSearch.value) {
    clearTimeout(searchDebounceTimer);
    elements.skillSearch.value = '';
    state.searchQuery = '';
    renderSkills();
    return;
  }

  if (event.target === elements.enabledSearch && elements.enabledSearch.value) {
    clearTimeout(enabledSearchDebounceTimer);
    elements.enabledSearch.value = '';
    state.enabledQuery = '';
    renderEnabled();
    return;
  }

  // 第一下 Esc 清掉搜索词后焦点仍在搜索框：此时再按 Esc 必须继续清 tag/来源
  // 过滤，否则键盘用户（Sam）会卡在残留过滤里。搜索框因此不算 isEditable。
  const isSearchBox = event.target === elements.skillSearch || event.target === elements.enabledSearch;
  if ((!isEditable || isSearchBox) && hasActiveFilter()) clearFilters();
});

initializeLocaleSwitch();
initializeProjectPathFromUrl();
initializeHeroState();
await Promise.all([loadState(), loadVersion()]);
await pruneProjectHistory();

// ---------- 视图路由 ----------
// 已安装 / 热门 两个视图共用同一个 URL，靠 ?view= 区分；热门内部的窗口、分类、
// 搜索与详情都写进查询参数，因此浏览器前进/后退能原样回到上一次的热门状态。

const HOT_WINDOWS = new Set(['24h', '7d', '30d', '8w', 'all', 'custom']);
const hotView = createHotView({ onNavigate: navigate, onReplace: replaceRoute });
let activeRoute = readRoute();
let lastRenderedView = '';

applyRoute(activeRoute);

for (const tab of elements.viewTabs) {
  tab.addEventListener('click', () => {
    const view = tab.dataset.view === 'hot' ? 'hot' : 'installed';
    if (view === activeRoute.view) return;
    navigate({ view, source: '', skill: '' });
  });
}

window.addEventListener('popstate', (event) => {
  applyRoute(readRoute(), { scrollY: event.state?.skillcaddy?.scrollY });
});

function readRoute() {
  const params = new URLSearchParams(window.location.search);
  const daysRaw = Number.parseInt(params.get('days') || '', 10);
  const windowKey = params.get('window');
  return {
    view: params.get('view') === 'hot' ? 'hot' : 'installed',
    window: HOT_WINDOWS.has(windowKey) ? windowKey : '24h',
    days: Number.isFinite(daysRaw) ? Math.min(90, Math.max(1, daysRaw)) : null,
    category: params.get('category') || 'all',
    q: params.get('q') || '',
    source: params.get('source') || '',
    skill: params.get('skill') || ''
  };
}

function buildRouteUrl(route) {
  const url = new URL(window.location.href);
  const params = url.searchParams;
  const isHot = route.view === 'hot';
  const isDetail = isHot && Boolean(route.source && route.skill);

  putParam(params, 'view', 'hot', isHot);
  putParam(params, 'window', route.window, isHot && route.window !== '24h');
  putParam(params, 'days', route.days, isHot && route.window === 'custom' && route.days);
  putParam(params, 'category', route.category, isHot && route.category !== 'all');
  putParam(params, 'q', route.q, isHot && route.q);
  putParam(params, 'source', route.source, isDetail);
  putParam(params, 'skill', route.skill, isDetail);
  return url;
}

/**
 * 视图入场：加类名重排后播一次，动画结束自动摘掉。
 * 动画本身定义在 motion.css，并且只在允许动画时生效。
 */
function playViewEnter(node) {
  if (!node) return;
  // 系统要求减少动态时直接跳过，避免留下一个永远等不到 animationend 的类名。
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  node.classList.remove('view-enter');
  void node.offsetWidth;
  node.classList.add('view-enter');
  node.addEventListener('animationend', () => {
    node.classList.remove('view-enter');
  }, { once: true });
}

function putParam(params, key, value, shouldSet) {
  if (shouldSet && value !== null && value !== undefined && value !== '') params.set(key, String(value));
  else params.delete(key);
}

function navigate(patch, options = {}) {
  const next = { ...activeRoute, ...patch };
  // 补全 view：从热门详情点进「已安装」时 patch 里已经带了 view。
  if (patch.view === undefined && next.source && next.skill) next.view = 'hot';
  const url = buildRouteUrl(next);
  const leavingList = activeRoute.view === 'hot' && !(activeRoute.source && activeRoute.skill);
  const historyState = { skillcaddy: { scrollY: leavingList ? window.scrollY : 0 } };

  if (options.replace) window.history.replaceState(historyState, '', url);
  else window.history.pushState(historyState, '', url);

  applyRoute(next);
}

/**
 * 只在地址栏替换状态，不加历史记录。
 * 详情页里切换同来源的 skill 用这条路径：URL 可分享/可刷新，但按后退是回列表，
 * 而不是逐个退回看过的一堆 skill。
 */
function replaceRoute(patch) {
  const next = { ...activeRoute, ...patch };
  const url = buildRouteUrl(next);
  window.history.replaceState(window.history.state, '', url);
  activeRoute = next;
}

function applyRoute(route, options = {}) {
  activeRoute = route;
  const isHot = route.view === 'hot';

  document.body.classList.toggle('view-hot', isHot);
  elements.hotView.hidden = !isHot;
  for (const tab of elements.viewTabs) {
    const isActive = tab.dataset.view === route.view;
    tab.classList.toggle('is-active', isActive);
    if (isActive) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }

  // 只在真正换视图时播一次入场；热门内部的筛选/详情不重播。
  if (route.view !== lastRenderedView) {
    playViewEnter(isHot ? elements.hotView : document.querySelector('.workspace'));
    lastRenderedView = route.view;
  }

  if (isHot) {
    const restoreTo = options.scrollY;
    Promise.resolve(hotView.applyRoute(route)).then(() => {
      if (Number.isFinite(restoreTo) && restoreTo > 0) window.scrollTo(0, restoreTo);
    });
    return;
  }

  hotView.hide();
  // 从热门详情点「在已安装里查看」时，把来源名带进库搜索。
  const pendingSearch = sessionStorage.getItem('skillcaddy.pendingSearch');
  if (pendingSearch) {
    sessionStorage.removeItem('skillcaddy.pendingSearch');
    elements.skillSearch.value = pendingSearch;
    state.searchQuery = pendingSearch.toLowerCase();
    renderSkills();
  }
}

async function loadState(options = {}) {
  const busyText = options.busyText || t('project.loading');
  const doneKey = options.doneKey || 'project.loaded';
  const button = options.button === undefined ? elements.loadProject : options.button;
  const task = async () => {
    const projectPath = elements.projectPath.value.trim();
    const url = `/api/state${projectPath ? `?projectPath=${encodeURIComponent(projectPath)}` : ''}`;
    const nextState = await api(url);
    if (nextState.projectExists === false) {
      // 路径被移动或删除：不接管这个状态，只从历史里剔除并说明原因。
      forgetProject(nextState.projectPath, { announce: false });
      // URL 里残留的旧路径也要清掉，否则每次刷新都会重复报同一个错。
      const url = new URL(window.location.href);
      if (url.searchParams.get('projectPath') === nextState.projectPath) {
        url.searchParams.delete('projectPath');
        window.history.replaceState({}, '', url);
      }
      setMessage(t('project.missing', { path: nextState.projectPath }), true);
      return;
    }
    Object.assign(state, nextState);
    elements.projectPath.value = state.projectPath;
    rememberProject(state.projectPath);
    syncProjectPathToUrl(state.projectPath);
    render();
    if (options.feedback) setMessage(t(doneKey, { path: state.projectPath }));
  };

  button ? await withButtonState(button, busyText, task) : await task();
}

function render() {
  withPreservedFocus(renderAll);
}

function renderAll() {
  elements.totalSkills.textContent = state.stats.total;
  elements.agentsCount.textContent = state.enabled.length;
  elements.globalCount.textContent = state.global.length;
  elements.hermesCount.textContent = state.hermes.length;
  elements.codebuddyCount.textContent = state.codebuddy.length;
  elements.claudeCount.textContent = state.claude?.skills?.length || 0;
  elements.heroTotalSkills.textContent = state.stats.total;
  elements.heroAgentsCount.textContent = state.enabled.length;
  elements.heroClaudeCount.textContent = state.claude?.skills?.length || 0;
  elements.activeProject.textContent = isPreviewSession
    ? t('project.preview', { path: state.projectPath || t('project.previewRepo') })
    : state.projectPath || t('project.waiting');
  renderEnabledPanel();
  renderAdvice();
  renderProjectHistory();
  renderTagTabs();
  renderSkillList();
}

function renderEnabled() {
  withPreservedFocus(renderEnabledPanel);
}

function renderEnabledPanel() {
  const query = state.enabledQuery;
  const matchedCounts = [
    renderAgentsSkills({ enabled: state.enabled, skills: state.skills, elements, onDisable: disable, isPreview: isPreviewSession, query }),
    renderClaudeStatus({ claude: state.claude, skills: state.skills, elements, onUnlink: unlinkClaudeSkill, isPreview: isPreviewSession, query }),
    renderAgentsSkills({ enabled: state.global, skills: state.skills, elements, onDisable: (alias) => disable(alias, 'global'), scope: 'global', query })
  ];
  // Hermes 关闭时不要拉取/渲染 hermes 列表：保持 count=0，DOM 静止。
  if (isHermesEnabled()) {
    matchedCounts.push(renderAgentsSkills({ enabled: state.hermes, skills: state.skills, elements, onDisable: (alias) => disable(alias, 'hermes'), scope: 'hermes', query }));
  }
  // CodeBuddy 同样是按需通道：关闭时不渲染列表，DOM 保持静止。
  if (isCodebuddyEnabled()) {
    matchedCounts.push(renderAgentsSkills({ enabled: state.codebuddy, skills: state.skills, elements, onDisable: (alias) => disable(alias, 'codebuddy'), scope: 'codebuddy', query }));
  }
  updateEnabledSearchSummary(query, matchedCounts);
}

function updateEnabledSearchSummary(query, matchedCounts) {
  elements.enabledSearchSummary.hidden = !query;
  if (!query) {
    elements.enabledSearchSummary.textContent = '';
    return;
  }
  const total = state.enabled.length
    + (state.claude?.skills?.length || 0)
    + state.global.length
    + (isHermesEnabled() ? state.hermes.length : 0)
    + (isCodebuddyEnabled() ? state.codebuddy.length : 0);
  const matched = matchedCounts.reduce((sum, count) => sum + count, 0);
  elements.enabledSearchSummary.textContent = t('enabled.searchSummary', { matched, total });
}

function renderProjectHistory() {
  elements.projectHistory.replaceChildren();
  if (state.projectHistory.length === 0) return;

  state.projectHistory.forEach((projectPath) => {
    const item = document.createElement('div');
    item.className = 'project-chip';
    item.dataset.focusScope = '';
    item.title = projectPath;

    const button = document.createElement('button');
    button.className = 'project-chip-path';
    button.type = 'button';
    button.textContent = projectPath;
    button.dataset.focusKey = `project-open:${projectPath}`;
    button.disabled = projectPath === state.projectPath;
    button.addEventListener('click', async () => {
      elements.projectPath.value = projectPath;
      await loadState({ button: null, feedback: true });
    });

    const removeButton = document.createElement('button');
    removeButton.className = 'project-chip-remove';
    removeButton.type = 'button';
    removeButton.textContent = '×';
    removeButton.dataset.focusKey = `project-remove:${projectPath}`;
    removeButton.dataset.focusFallbackSelector = '#projectHistory .project-chip-remove';
    removeButton.dataset.focusFallbackKey = 'project-path';
    removeButton.title = t('project.removeTitle', { path: projectPath });
    removeButton.setAttribute('aria-label', t('project.removeAria', { path: projectPath }));
    removeButton.addEventListener('click', () => forgetProject(projectPath));

    item.append(button, removeButton);
    elements.projectHistory.append(item);
  });
}

function addCurrentProject() {
  const projectPath = elements.projectPath.value.trim();
  if (!projectPath) {
    setMessage(t('project.addEmpty'), true);
    return;
  }

  rememberProject(projectPath);
  renderProjectHistory();
  setMessage(t('project.added', { path: projectPath }));
}

function rememberProject(projectPath) {
  const value = projectPath.trim();
  if (!value) return;
  state.projectHistory = [value, ...state.projectHistory.filter((item) => item !== value)].slice(0, MAX_PROJECT_HISTORY);
  localStorage.setItem(PROJECT_HISTORY_KEY, JSON.stringify(state.projectHistory));
}

function forgetProject(projectPath, { announce = true } = {}) {
  const before = state.projectHistory.length;
  state.projectHistory = state.projectHistory.filter((item) => item !== projectPath);
  if (state.projectHistory.length === before) return;
  localStorage.setItem(PROJECT_HISTORY_KEY, JSON.stringify(state.projectHistory));
  withPreservedFocus(renderProjectHistory);
  if (announce) setMessage(t('project.removed', { path: projectPath }));
}

/**
 * 启动时剔除已经从磁盘上消失的历史项目。
 *
 * 历史存在 localStorage 里，仓库搬家后旧路径会一直挂在下面；
 * 只问服务端"还在不在"，不触发任何库扫描。
 */
async function pruneProjectHistory() {
  const paths = [...state.projectHistory];
  if (paths.length === 0) return;
  const query = paths.map((item) => `path=${encodeURIComponent(item)}`).join('&');
  try {
    const response = await fetch(`/api/projects/exists?${query}`);
    if (!response.ok) return;
    const payload = await response.json();
    const kept = paths.filter((item) => payload.existing?.[item] !== false);
    if (kept.length === paths.length) return;
    state.projectHistory = kept;
    localStorage.setItem(PROJECT_HISTORY_KEY, JSON.stringify(kept));
    renderProjectHistory();
  } catch {
    // 清理失败不影响主流程，下次加载还会再试。
  }
}

function readProjectHistory() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PROJECT_HISTORY_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string' && item.trim()).slice(0, MAX_PROJECT_HISTORY) : [];
  } catch {
    return [];
  }
}

function readHermesToggle() {
  try {
    const raw = localStorage.getItem(HERMES_TOGGLE_KEY);
    if (raw === null) return HERMES_TOGGLE_DEFAULT;
    return JSON.parse(raw) === true;
  } catch {
    return HERMES_TOGGLE_DEFAULT;
  }
}

function isHermesEnabled() {
  return document.body.classList.contains('hermes-hidden') === false;
}

function readCodebuddyToggle() {
  try {
    const raw = localStorage.getItem(CODEBUDDY_TOGGLE_KEY);
    if (raw === null) return CODEBUDDY_TOGGLE_DEFAULT;
    return JSON.parse(raw) === true;
  } catch {
    return CODEBUDDY_TOGGLE_DEFAULT;
  }
}

function isCodebuddyEnabled() {
  return document.body.classList.contains('codebuddy-hidden') === false;
}

function applyHermesToggle(enabled) {
  elements.hermesToggle.checked = enabled;
  // 单一 class 触发三处折叠：已启用面板的 Hermes 段、库分组里的 Hermes 操作、单条 skill 卡片里的 Hermes 按钮。
  document.body.classList.toggle('hermes-hidden', !enabled);
  // 关闭时不渲染 Hermes 列表和清空按钮（按钮可空：列表项 disabled 状态更省心）
  elements.hermesList.hidden = !enabled;
  elements.disableHermes.hidden = !enabled;
  if (elements.hermesSection) elements.hermesSection.hidden = !enabled;
  if (enabled) {
    elements.hermesCount.textContent = state.hermes?.length || 0;
  } else {
    elements.hermesCount.textContent = 0;
  }
}

function applyCodebuddyToggle(enabled) {
  elements.codebuddyToggle.checked = enabled;
  // 与 Hermes 同构：一个 class 折叠已启用面板的 CodeBuddy 段、库分组里的 CodeBuddy 操作、单条卡片上的 CodeBuddy 按钮。
  document.body.classList.toggle('codebuddy-hidden', !enabled);
  elements.codebuddyList.hidden = !enabled;
  elements.disableCodebuddy.hidden = !enabled;
  if (elements.codebuddySection) elements.codebuddySection.hidden = !enabled;
  if (enabled) {
    elements.codebuddyCount.textContent = state.codebuddy?.length || 0;
  } else {
    elements.codebuddyCount.textContent = 0;
  }
}

function initializeProjectPathFromUrl() {
  const projectPath = new URLSearchParams(window.location.search).get('projectPath');
  if (projectPath) elements.projectPath.value = projectPath;
}

// loadState 会把服务端回退的 rootDir 写进历史，因此不能用会话中的状态判断
// 「首次访客」，只能看启动瞬间：有历史或 URL 带项目的是老用户，hero 坍缩成
// 状态带；两者皆无的首次访客保留完整 hero 一整个会话。
function initializeHeroState() {
  const hasProjectParam = new URLSearchParams(window.location.search).has('projectPath');
  const isReturningUser = state.projectHistory.length > 0 || hasProjectParam;
  isPreviewSession = !isReturningUser;
  elements.hero.classList.toggle('is-compact', isReturningUser);
}

function syncProjectPathToUrl(projectPath) {
  const url = new URL(window.location.href);
  url.searchParams.set('projectPath', projectPath);
  window.history.replaceState({}, '', url);
}

function renderAdvice() {
  elements.adviceList.replaceChildren();
  const list = state.advice || [];
  const count = list.length;
  // 触发按钮：0 条时整个隐藏，1 条及以上露出徽标；存在 warning 时染色提示。
  const hasWarning = list.some((advice) => advice.severity === 'warning');
  elements.adviceToggle.hidden = count === 0;
  elements.adviceCount.textContent = count;
  elements.adviceToggle.classList.toggle('has-warning', hasWarning);
  if (count === 0) {
    // 同时收起已展开的 popover，避免下次打开还是 0 条。
    setAdvicePopoverOpen(false);
    return;
  }

  // 服务端最多生成 8 条（skillStore 6 + collectionSetup 2），全部渲染；
  // 此前 slice(0, 6) 会让第 7、8 条建议静默消失。
  list.forEach((advice, index) => {
    const item = document.createElement('article');
    item.className = `advice ${advice.severity || 'info'}`;
    item.innerHTML = `
      <div>
        <strong></strong>
        <p></p>
      </div>
      <div class="advice-aside">
        <span class="advice-severity"></span>
        <span class="advice-type"></span>
      </div>
    `;
    item.querySelector('strong').textContent = advice.title;
    item.querySelector('p').textContent = advice.detail;
    // 严重级别必须有文字表达，不能只靠颜色区分。
    item.querySelector('.advice-severity').textContent = t(advice.severity === 'warning' ? 'advice.warning' : 'advice.info');
    item.querySelector('.advice-type').textContent = advice.type;
    const setupAction = (advice.actions || []).find((action) => action.type === 'run-setup-skill');
    if (setupAction) {
      const button = document.createElement('button');
      button.className = 'secondary advice-action';
      button.type = 'button';
      button.textContent = t('advice.setupGuide');
      button.dataset.focusKey = `advice-action:${index}`;
      button.addEventListener('click', () => setMessage(setupAction.instruction));
      item.querySelector('div').append(button);
    }
    elements.adviceList.append(item);
  });
}

// Popover 状态机：点击 toggle 翻转 open；点 popover 外或按 Esc 关闭。
// 状态全部落到 aria-expanded + hidden 单一来源，方便测试和无障碍工具。
function setAdvicePopoverOpen(open) {
  if (open) {
    elements.adviceList.hidden = false;
    elements.adviceToggle.setAttribute('aria-expanded', 'true');
  } else {
    elements.adviceList.hidden = true;
    elements.adviceToggle.setAttribute('aria-expanded', 'false');
  }
}

function toggleAdvicePopover() {
  setAdvicePopoverOpen(elements.adviceList.hidden);
}

elements.adviceToggle.addEventListener('click', (event) => {
  event.stopPropagation();
  toggleAdvicePopover();
});
// popover 内部点击不冒泡到 document 的 outside-click 关闭。
elements.adviceList.addEventListener('click', (event) => event.stopPropagation());
document.addEventListener('click', () => {
  if (!elements.adviceList.hidden) setAdvicePopoverOpen(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !elements.adviceList.hidden) {
    setAdvicePopoverOpen(false);
    elements.adviceToggle.focus();
  }
});

function renderSkills() {
  withPreservedFocus(renderSkillList);
}

function renderLibrary() {
  withPreservedFocus(() => {
    renderTagTabs();
    renderSkillList();
  });
}

function renderSkillList() {
  const filter = elements.sourceFilter.value;
  const enabledByTarget = new Map(state.enabled.filter((item) => item.isSymlink && item.targetPath).map((item) => [item.targetPath, item]));
  const globalByTarget = new Map(state.global.filter((item) => item.isSymlink && item.targetPath).map((item) => [item.targetPath, item]));
  const hermesByTarget = new Map(state.hermes.filter((item) => item.isSymlink && item.targetPath).map((item) => [item.targetPath, item]));
  const codebuddyByTarget = new Map(state.codebuddy.filter((item) => item.isSymlink && item.targetPath).map((item) => [item.targetPath, item]));
  const enabledTargets = new Set(enabledByTarget.keys());
  const globalTargets = new Set(globalByTarget.keys());
  const hermesTargets = new Set(hermesByTarget.keys());
  const codebuddyTargets = new Set(codebuddyByTarget.keys());
  const sourceSkills = filter ? state.skills.filter((skill) => skill.source === filter) : state.skills;
  const searchedSkills = state.searchQuery ? sourceSkills.filter((skill) => matchesSearchQuery(skill, state.searchQuery)) : sourceSkills;
  const skills = state.activeTag ? searchedSkills.filter((skill) => (skill.tags || []).includes(state.activeTag)) : searchedSkills;
  const groups = groupSkills(skills);

  elements.skillList.replaceChildren();

  if (skills.length === 0) { elements.skillList.append(hasActiveFilter() ? filteredEmpty() : libraryEmpty()); return; }

  initializeCollapsedGroups(groups);
  groups.forEach((group) => {
    const isCollapsed = state.collapsedGroups.has(group.key);
    const groupElement = document.createElement('section');
    groupElement.className = `skill-group${isCollapsed ? ' is-collapsed' : ''}`;
    groupElement.innerHTML = `
      <div class="group-bar" data-focus-scope>
        <div class="group-head">
          <h3 class="group-heading">
            <button class="group-toggle" type="button" aria-expanded="${!isCollapsed}">
              <span class="chevron" aria-hidden="true">▾</span>
              <span class="title"></span>
            </button>
          </h3>
          <span class="badge"></span>
          <div class="group-actions">
            <div class="scope-action-group project-scope-actions">
              <span class="scope-label">${t('scope.project')}</span>
              <button class="icon-button group-enable-all" type="button">+</button>
              <button class="icon-button group-disable-all danger" type="button" title="${t('group.disableProject')}" aria-label="${t('group.disableProject')}">×</button>
            </div>
            <span class="scope-divider" aria-hidden="true"></span>
            <div class="scope-action-group global-scope-actions">
              <span class="scope-label">${t('scope.global')}</span>
              <button class="icon-button group-enable-global" type="button" title="${t('group.enableGlobal')}">+</button>
              <button class="icon-button group-disable-global danger" type="button" title="${t('group.disableGlobal')}" aria-label="${t('group.disableGlobal')}">×</button>
            </div>
            <span class="scope-divider" aria-hidden="true"></span>
            <div class="scope-action-group hermes-scope-actions">
              <span class="scope-label">Hermes</span>
              <button class="icon-button group-enable-hermes" type="button" title="${t('group.enableHermes')}">+</button>
              <button class="icon-button group-disable-hermes danger" type="button" title="${t('group.disableHermes')}" aria-label="${t('group.disableHermes')}">×</button>
            </div>
            <span class="scope-divider" aria-hidden="true"></span>
            <div class="scope-action-group codebuddy-scope-actions">
              <span class="scope-label">CodeBuddy</span>
              <button class="icon-button group-enable-codebuddy" type="button" title="${t('group.enableCodebuddy')}">+</button>
              <button class="icon-button group-disable-codebuddy danger" type="button" title="${t('group.disableCodebuddy')}" aria-label="${t('group.disableCodebuddy')}">×</button>
            </div>
          </div>
          <p></p>
        </div>
      </div>
      <div class="group-items"></div>
    `;

    groupElement.querySelector('.group-toggle .title').textContent = group.collection;
    const sourceInfo = findSourceInfo(group.key);
    const versionText = sourceInfo?.version ? ` · ${sourceInfo.version}` : '';
    groupElement.querySelector('p').textContent = `${group.collectionPath}${versionText}`;
    const setup = findCollectionSetup(group.source, group.collection);
    const badge = groupElement.querySelector('.badge');
    badge.textContent = `${group.source} · ${group.skills.length}${setup ? ` · ${setupStatusLabel(setup)}` : ''}`;
    if (setup) badge.title = setupTooltip(setup);
    const toggleButton = groupElement.querySelector('.group-toggle');
    toggleButton.dataset.focusKey = `group-toggle:${group.key}`;
    toggleButton.addEventListener('click', () => toggleGroup(group.key));
    const enableAllButton = groupElement.querySelector('.group-enable-all');
    const pendingSkills = group.skills.filter((skill) => canBulkEnableSkill(skill, enabledTargets));
    const globalEnableButton = groupElement.querySelector('.group-enable-global');
    const globalPendingSkills = group.skills.filter((skill) => canBulkEnableSkill(skill, globalTargets));
    const globalEnabledSkills = group.skills.filter((skill) => globalByTarget.has(skill.path));
    const removableGlobalSkills = group.skills.filter((skill) => (globalByTarget.get(skill.path)?.canDisable ?? false));
    const hermesEnableButton = groupElement.querySelector('.group-enable-hermes');
    const hermesPendingSkills = group.skills.filter((skill) => canBulkEnableSkill(skill, hermesTargets, 'hermes'));
    const hermesEnabledSkills = group.skills.filter((skill) => hermesByTarget.has(skill.path));
    const removableHermesSkills = group.skills.filter((skill) => (hermesByTarget.get(skill.path)?.canDisable ?? false));
    const codebuddyEnableButton = groupElement.querySelector('.group-enable-codebuddy');
    const codebuddyPendingSkills = group.skills.filter((skill) => canBulkEnableSkill(skill, codebuddyTargets, 'codebuddy'));
    const codebuddyEnabledSkills = group.skills.filter((skill) => codebuddyByTarget.has(skill.path));
    const removableCodebuddySkills = group.skills.filter((skill) => (codebuddyByTarget.get(skill.path)?.canDisable ?? false));
    const enabledSkills = group.skills.filter((skill) => enabledByTarget.has(skill.path));
    const pendingSetupSkill = setup?.status !== 'ready' && setup?.status !== 'invalid' && !setup?.setupSkillEnabled;
    enableAllButton.disabled = pendingSkills.length === 0 && !pendingSetupSkill;
    enableAllButton.dataset.focusKey = `group-enable:${group.key}`;
    enableAllButton.textContent = enabledSkills.length > 0 ? `${enabledSkills.length}/${group.skills.length}` : '+';
    // 可见文字必须出现在可访问名里，否则语音控制用户念不出这个按钮。
    const enableAllLabel = enabledSkills.length > 0
      ? t('group.enableProjectPartial', { enabled: enabledSkills.length, total: group.skills.length })
      : t('group.enableProjectAll');
    enableAllButton.title = enableAllLabel;
    enableAllButton.setAttribute('aria-label', enableAllLabel);
    if (enabledSkills.length === group.skills.length) enableAllButton.classList.add('is-complete');
    enableAllButton.addEventListener('click', () => enableGroup(group, 'project', enableAllButton));
    globalEnableButton.disabled = globalPendingSkills.length === 0;
    globalEnableButton.dataset.focusKey = `group-enable-global:${group.key}`;
    // 与项目 + 保持一致：有已全局启用时显示进度计数，否则显示 +。
    globalEnableButton.textContent = globalEnabledSkills.length > 0 ? `${globalEnabledSkills.length}/${group.skills.length}` : '+';
    const globalEnableLabel = globalEnabledSkills.length > 0
      ? t('group.enableGlobalPartial', { enabled: globalEnabledSkills.length, total: group.skills.length })
      : t('group.enableGlobalAll');
    globalEnableButton.title = globalEnableLabel;
    globalEnableButton.setAttribute('aria-label', globalEnableLabel);
    if (globalEnabledSkills.length === group.skills.length) globalEnableButton.classList.add('is-complete');
    globalEnableButton.addEventListener('click', () => enableGroup(group, 'global', globalEnableButton));
    const disableAllButton = groupElement.querySelector('.group-disable-all');
    disableAllButton.disabled = enabledSkills.length === 0;
    disableAllButton.dataset.focusKey = `group-disable:${group.key}`;
    disableAllButton.addEventListener('click', () => disableGroup(group, 'project', disableAllButton));
    const globalDisableButton = groupElement.querySelector('.group-disable-global');
    globalDisableButton.disabled = removableGlobalSkills.length === 0;
    globalDisableButton.dataset.focusKey = `group-disable-global:${group.key}`;
    globalDisableButton.addEventListener('click', () => disableGroup(group, 'global', globalDisableButton));
    hermesEnableButton.disabled = hermesPendingSkills.length === 0;
    hermesEnableButton.dataset.focusKey = `group-enable-hermes:${group.key}`;
    hermesEnableButton.textContent = hermesEnabledSkills.length > 0 ? `${hermesEnabledSkills.length}/${group.skills.length}` : '+';
    const hermesEnableLabel = hermesEnabledSkills.length > 0
      ? t('group.enableHermesPartial', { enabled: hermesEnabledSkills.length, total: group.skills.length })
      : t('group.enableHermesAll');
    hermesEnableButton.title = hermesEnableLabel;
    hermesEnableButton.setAttribute('aria-label', hermesEnableLabel);
    if (hermesEnabledSkills.length === group.skills.length) hermesEnableButton.classList.add('is-complete');
    hermesEnableButton.addEventListener('click', () => enableGroup(group, 'hermes', hermesEnableButton));
    const hermesDisableButton = groupElement.querySelector('.group-disable-hermes');
    hermesDisableButton.disabled = removableHermesSkills.length === 0;
    hermesDisableButton.dataset.focusKey = `group-disable-hermes:${group.key}`;
    hermesDisableButton.addEventListener('click', () => disableGroup(group, 'hermes', hermesDisableButton));
    codebuddyEnableButton.disabled = codebuddyPendingSkills.length === 0;
    codebuddyEnableButton.dataset.focusKey = `group-enable-codebuddy:${group.key}`;
    codebuddyEnableButton.textContent = codebuddyEnabledSkills.length > 0 ? `${codebuddyEnabledSkills.length}/${group.skills.length}` : '+';
    const codebuddyEnableLabel = codebuddyEnabledSkills.length > 0
      ? t('group.enableCodebuddyPartial', { enabled: codebuddyEnabledSkills.length, total: group.skills.length })
      : t('group.enableCodebuddyAll');
    codebuddyEnableButton.title = codebuddyEnableLabel;
    codebuddyEnableButton.setAttribute('aria-label', codebuddyEnableLabel);
    if (codebuddyEnabledSkills.length === group.skills.length) codebuddyEnableButton.classList.add('is-complete');
    codebuddyEnableButton.addEventListener('click', () => enableGroup(group, 'codebuddy', codebuddyEnableButton));
    const codebuddyDisableButton = groupElement.querySelector('.group-disable-codebuddy');
    codebuddyDisableButton.disabled = removableCodebuddySkills.length === 0;
    codebuddyDisableButton.dataset.focusKey = `group-disable-codebuddy:${group.key}`;
    codebuddyDisableButton.addEventListener('click', () => disableGroup(group, 'codebuddy', codebuddyDisableButton));

    if (!isCollapsed) {
      const items = groupElement.querySelector('.group-items');
    group.skills.forEach((skill) => items.append(renderSkill(skill, enabledTargets, globalTargets, hermesTargets, codebuddyTargets)));
    }
    elements.skillList.append(groupElement);
  });
}

function hasActiveFilter() {
  return Boolean(state.searchQuery || state.activeTag || elements.sourceFilter.value);
}

function filterSignature() {
  return JSON.stringify([elements.sourceFilter.value, state.searchQuery, state.activeTag]);
}

function describeActiveFilter() {
  const parts = [];
  if (state.searchQuery) parts.push(t('filter.search', { query: elements.skillSearch.value.trim() }));
  if (elements.sourceFilter.value) parts.push(t('filter.source', { source: elements.sourceFilter.value }));
  if (state.activeTag) parts.push(t('filter.tag', { tag: state.activeTag }));
  return parts.join(' · ');
}

function libraryEmpty() {
  return emptyState(t('library.emptyTitle'), t('library.emptyDetail'));
}

function filteredEmpty() {
  const element = emptyState(
    t('common.noMatch'),
    t('library.filteredDetail', { filter: describeActiveFilter(), total: state.stats.total })
  );

  const button = document.createElement('button');
  button.className = 'secondary empty-action';
  button.type = 'button';
  button.textContent = t('library.clearFilters');
  button.dataset.focusKey = 'clear-filters';
  button.addEventListener('click', clearFilters);
  element.append(button);

  return element;
}

function clearFilters() {
  clearTimeout(searchDebounceTimer);
  elements.sourceFilter.value = '';
  elements.skillSearch.value = '';
  state.searchQuery = '';
  state.activeTag = '';
  renderLibrary();
  elements.skillSearch.focus();
}

// 分组默认折叠可以压住 30 个库的长度，但筛选结果同样折叠时，
// 用户只看到一排组标题，会把「命中藏在折叠分组里」误读成「没搜到」。
// 因此带任何筛选（搜索词、标签、来源）时展开全部命中分组；无筛选时
// 默认折叠成列表，由用户按需展开自己要看的分组。
function initializeCollapsedGroups(groups) {
  const signature = filterSignature();
  if (signature === lastFilterSignature) {
    groups.forEach((group) => collapseNewGroup(group.key));
    return;
  }

  lastFilterSignature = signature;
  filterExpandedGroups.forEach((key) => state.collapsedGroups.add(key));
  filterExpandedGroups = new Set();

  if (!state.searchQuery && !state.activeTag && !elements.sourceFilter.value) {
    groups.forEach((group) => collapseNewGroup(group.key));
    return;
  }

  groups.forEach((group) => {
    const wasCollapsed = state.collapsedGroups.has(group.key) || !state.knownGroups.has(group.key);
    collapseNewGroup(group.key);
    if (!wasCollapsed) return;
    state.collapsedGroups.delete(group.key);
    filterExpandedGroups.add(group.key);
  });
}

function collapseNewGroup(key) {
  if (state.knownGroups.has(key)) return;
  state.knownGroups.add(key); state.collapsedGroups.add(key);
}

function renderSkill(skill, enabledTargets, globalTargets = new Set(), hermesTargets = new Set(), codebuddyTargets = new Set()) {
    const isEnabled = enabledTargets.has(skill.path);
    const isGloballyEnabled = globalTargets.has(skill.path);
    const isHermesEnabled = hermesTargets.has(skill.path);
    const isCodebuddyEnabled = codebuddyTargets.has(skill.path);
    const item = document.createElement('article');
    item.className = 'skill';
    item.dataset.focusScope = '';
    item.innerHTML = `
      <div class="skill-head">
        <span class="name"></span>
        <span class="badge">${skill.source}</span>
      </div>
      <div class="skill-tags"></div>
      <div class="bulk-status"></div>
      <p class="note"></p>
      <div class="meta"></div>
      <div class="path"></div>
      <div class="metadata-editor"></div>
      <div class="actions"></div>
    `;

    item.querySelector('.name').textContent = skill.name;
    renderSkillTags(item.querySelector('.skill-tags'), skill.tags || []);
    renderBulkStatus(item.querySelector('.bulk-status'), skill);
    const noteElement = item.querySelector('.note');
    if (skill.note) {
      noteElement.textContent = skill.note;
    } else {
      // 无备注时整行不渲染：171 行里 86 行是「未填写备注」空占位，没有信息量。
      noteElement.remove();
    }
    item.querySelector('.meta').textContent = skill.description || t(skill.hasSkillFile ? 'skill.noDescription' : 'skill.missingSkillFile');
    item.querySelector('.path').textContent = skill.path;
    // 原件库卡片与已启用卡片保持同一悬停契约：优先展示人为备注，其次回退到 description。
    const hoverText = skill.note || skill.description;
    if (hoverText) item.title = hoverText;
    if (state.editingSkillId === skill.id) renderMetadataEditor(item.querySelector('.metadata-editor'), skill);

    const actions = item.querySelector('.actions');
    const projectActions = document.createElement('div');
    projectActions.className = 'scope-action-group project-scope-actions';
    const globalActions = document.createElement('div');
    globalActions.className = 'scope-action-group global-scope-actions';
    const hermesActions = document.createElement('div');
    hermesActions.className = 'scope-action-group hermes-scope-actions';
    const codebuddyActions = document.createElement('div');
    codebuddyActions.className = 'scope-action-group codebuddy-scope-actions';
    const scopeDivider = document.createElement('span');
    scopeDivider.className = 'scope-divider';
    scopeDivider.setAttribute('aria-hidden', 'true');
    const editButton = document.createElement('button');
    editButton.className = 'secondary';
    editButton.type = 'button';
    editButton.dataset.focusKey = `skill-edit:${skill.id}`;
    editButton.textContent = t(state.editingSkillId === skill.id ? 'skill.collapseNote' : 'skill.editNote');
    editButton.addEventListener('click', () => {
      state.editingSkillId = state.editingSkillId === skill.id ? '' : skill.id;
      renderSkills();
      // withPreservedFocus 会把焦点送回重渲染后的编辑按钮；
      // 打开表单时必须再显式送进 textarea，否则键盘用户 Tab 会从编辑按钮
      // 直接跳到下一行（WCAG 2.4.3 焦点顺序）。
      if (state.editingSkillId === skill.id) {
        document.querySelector(`[data-focus-key="skill-note:${skill.id}"]`)?.focus();
      }
    });
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.focusKey = `skill-enable:${skill.id}`;
    button.textContent = t(isEnabled ? 'skill.enabled' : 'skill.enableProject');
    // 无理由的灰按钮会让用户反复尝试后放弃：禁用必须给出原因和解法。
    const archivedReason = t('skill.archivedReason');
    if (isEnabled) {
      // 已启用是状态而非禁用：用 aria-disabled 保留可聚焦性，
      // 键盘和读屏用户才能停在这里听到「已启用」。
      button.classList.add('is-enabled');
      button.setAttribute('aria-disabled', 'true');
    } else if (skill.source === 'archived') {
      button.disabled = true;
      button.title = archivedReason;
      button.setAttribute('aria-label', t('skill.unavailable', { action: t('skill.enableProject'), reason: archivedReason }));
    }
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-disabled') === 'true') return;
      enable(skill);
    });
    projectActions.append(editButton, button);

    const globalButton = document.createElement('button');
    globalButton.type = 'button';
    globalButton.dataset.focusKey = `skill-enable-global:${skill.id}`;
    globalButton.textContent = t(isGloballyEnabled ? 'skill.globalEnabled' : 'skill.enableGlobal');
    if (isGloballyEnabled) {
      globalButton.classList.add('is-enabled');
      globalButton.setAttribute('aria-disabled', 'true');
    } else if (skill.source === 'archived') {
      globalButton.disabled = true;
      globalButton.title = archivedReason;
      globalButton.setAttribute('aria-label', t('skill.unavailable', { action: t('skill.enableGlobal'), reason: archivedReason }));
    }
    globalButton.addEventListener('click', () => {
      if (globalButton.getAttribute('aria-disabled') === 'true') return;
      enable(skill, 'global');
    });
    globalActions.append(globalButton);
    const hermesDivider = document.createElement('span');
    hermesDivider.className = 'scope-divider';
    hermesDivider.setAttribute('aria-hidden', 'true');
    const hermesButton = document.createElement('button');
    hermesButton.type = 'button';
    hermesButton.dataset.focusKey = `skill-enable-hermes:${skill.id}`;
    hermesButton.textContent = t(isHermesEnabled ? 'skill.hermesEnabled' : 'skill.enableHermes');
    const hermesEligible = ['official', 'github', 'personal'].includes(skill.source);
    const hermesReason = t('skill.hermesReason');
    if (isHermesEnabled) {
      hermesButton.classList.add('is-enabled');
      hermesButton.setAttribute('aria-disabled', 'true');
    } else if (!hermesEligible) {
      hermesButton.disabled = true;
      hermesButton.title = hermesReason;
      hermesButton.setAttribute('aria-label', t('skill.unavailable', { action: t('skill.enableHermes'), reason: hermesReason }));
    }
    hermesButton.addEventListener('click', () => {
      if (hermesButton.getAttribute('aria-disabled') === 'true') return;
      enable(skill, 'hermes');
    });
    hermesActions.append(hermesButton);
    const codebuddyDivider = document.createElement('span');
    codebuddyDivider.className = 'scope-divider';
    codebuddyDivider.setAttribute('aria-hidden', 'true');
    const codebuddyButton = document.createElement('button');
    codebuddyButton.type = 'button';
    codebuddyButton.dataset.focusKey = `skill-enable-codebuddy:${skill.id}`;
    codebuddyButton.textContent = t(isCodebuddyEnabled ? 'skill.codebuddyEnabled' : 'skill.enableCodebuddy');
    const codebuddyEligible = ['official', 'github', 'personal'].includes(skill.source);
    const codebuddyReason = t('skill.codebuddyReason');
    if (isCodebuddyEnabled) {
      codebuddyButton.classList.add('is-enabled');
      codebuddyButton.setAttribute('aria-disabled', 'true');
    } else if (!codebuddyEligible) {
      codebuddyButton.disabled = true;
      codebuddyButton.title = codebuddyReason;
      codebuddyButton.setAttribute('aria-label', t('skill.unavailable', { action: t('skill.enableCodebuddy'), reason: codebuddyReason }));
    }
    codebuddyButton.addEventListener('click', () => {
      if (codebuddyButton.getAttribute('aria-disabled') === 'true') return;
      enable(skill, 'codebuddy');
    });
    codebuddyActions.append(codebuddyButton);
    actions.append(projectActions, scopeDivider, globalActions, hermesDivider, hermesActions, codebuddyDivider, codebuddyActions);

    return item;
}

function renderTagTabs() {
  const tags = [...new Set(state.skills.flatMap((skill) => skill.tags || []))].sort((left, right) => left.localeCompare(right));
  elements.tagTabs.replaceChildren();
  if (tags.length === 0) return;

  const allButton = tagTabButton(t('library.allTags'), state.activeTag === '', 'tag:');
  allButton.addEventListener('click', () => {
    state.activeTag = '';
    renderLibrary();
  });
  elements.tagTabs.append(allButton);

  tags.forEach((tag) => {
    const button = tagTabButton(tag, state.activeTag === tag, `tag:${tag}`);
    button.addEventListener('click', () => {
      state.activeTag = tag;
      renderLibrary();
    });
    elements.tagTabs.append(button);
  });

  // roving tabindex：26 个标签此前全部在 Tab 序里，键盘用户到第一个启用
  // 按钮要按 100+ 次 Tab；改为单一停靠点 + 方向键在标签间移动。
  elements.tagTabs.querySelectorAll('.category-tab').forEach((button) => {
    button.tabIndex = button.classList.contains('is-active') ? 0 : -1;
  });
}

// 方向键在标签间移动（roving tabindex），Home/End 跳首尾。
// 绑定一次即可：按钮每次重建，容器与委托逻辑不变。
elements.tagTabs.addEventListener('keydown', (event) => {
  const current = event.target.closest('.category-tab');
  if (!current) return;

  const tabs = [...elements.tagTabs.querySelectorAll('.category-tab')];
  const index = tabs.indexOf(current);
  if (index === -1) return;

  let nextIndex = -1;
  if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
  else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
  else if (event.key === 'Home') nextIndex = 0;
  else if (event.key === 'End') nextIndex = tabs.length - 1;
  else return;

  event.preventDefault();
  tabs.forEach((button) => { button.tabIndex = -1; });
  tabs[nextIndex].tabIndex = 0;
  tabs[nextIndex].focus();
});

function tagTabButton(text, isActive, focusKey) {
  const button = document.createElement('button');
  button.className = `category-tab${isActive ? ' is-active' : ''}`;
  button.type = 'button';
  button.textContent = text;
  button.dataset.focusKey = focusKey;
  // 选中状态此前只有背景色，读屏用户听不出当前过滤在哪一项。
  button.setAttribute('aria-pressed', String(isActive));
  return button;
}

function renderSkillTags(container, tags) {
  container.replaceChildren();
  tags.forEach((tag) => {
    const badge = document.createElement('span');
    badge.className = 'tag-pill';
    badge.textContent = tag;
    container.append(badge);
  });
}

function renderBulkStatus(container, skill) {
  container.replaceChildren();
  if (skill.autoEnable !== false) return;
  const badge = document.createElement('span');
  badge.className = 'tag-pill is-muted';
  badge.textContent = t('skill.excludedFromBulk');
  container.append(badge);
}

function renderMetadataEditor(container, skill) {
  const form = document.createElement('form');
  form.className = 'metadata-form';
  form.innerHTML = `
    <label>
      <span>${t('metadata.note')}</span>
      <textarea name="note" rows="3" maxlength="500"></textarea>
    </label>
    <label>
      <span>${t('metadata.tags')}</span>
      <input name="tags" type="text" placeholder="Developer Tools, Productivity">
    </label>
    <label class="toggle-field">
      <input name="autoEnable" type="checkbox">
      <span>${t('metadata.autoEnable')}</span>
    </label>
    <div class="metadata-actions">
      <button type="submit">${t('common.save')}</button>
      <button class="secondary" type="button">${t('common.cancel')}</button>
    </div>
  `;
  form.elements.note.value = skill.note || '';
  form.elements.tags.value = (skill.tags || []).join(', ');
  form.elements.autoEnable.checked = skill.autoEnable !== false;

  form.elements.note.dataset.focusKey = `skill-note:${skill.id}`;
  form.elements.note.dataset.focusFallbackKey = `skill-edit:${skill.id}`;
  form.elements.tags.dataset.focusKey = `skill-tags:${skill.id}`;
  form.elements.tags.dataset.focusFallbackKey = `skill-edit:${skill.id}`;
  form.elements.autoEnable.dataset.focusKey = `skill-auto-enable:${skill.id}`;
  form.elements.autoEnable.dataset.focusFallbackKey = `skill-edit:${skill.id}`;
  form.querySelector('button[type="submit"]').dataset.focusKey = `skill-save:${skill.id}`;
  form.querySelector('button[type="submit"]').dataset.focusFallbackKey = `skill-edit:${skill.id}`;
  form.querySelector('button[type="button"]').dataset.focusKey = `skill-cancel:${skill.id}`;
  form.querySelector('button[type="button"]').dataset.focusFallbackKey = `skill-edit:${skill.id}`;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    await saveMetadata(skill, form);
  });
  form.querySelector('button[type="button"]').addEventListener('click', () => {
    state.editingSkillId = '';
    renderSkills();
  });
  container.append(form);
}

function groupSkills(skills) {
  const groups = new Map();

  skills.forEach((skill) => {
    const key = `${skill.source}/${skill.collection}`;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        source: skill.source,
        collection: skill.collection,
        collectionPath: skill.collectionPath,
        skills: []
      });
    }

    groups.get(key).skills.push(skill);
  });

  return [...groups.values()].sort((left, right) =>
    left.source.localeCompare(right.source) || left.collection.localeCompare(right.collection)
  );
}

function matchesSearchQuery(skill, query) {
  const name = (skill.name || '').toLowerCase();
  const description = (skill.description || '').toLowerCase();
  const tags = (skill.tags || []).join(' ').toLowerCase();
  return name.includes(query) || description.includes(query) || tags.includes(query);
}

function toggleGroup(key) {
  state.collapsedGroups.has(key) ? state.collapsedGroups.delete(key) : state.collapsedGroups.add(key);
  renderSkills();
}

async function enable(skill, scope = 'project') {
  if (scope === 'project' && !confirmSetupPreflight([skill.id])) return;
  const result = await api('/api/enable', {
    method: 'POST',
    body: {
      scope,
      ...(needsProjectPath(scope) ? { projectPath: elements.projectPath.value } : {}),
      skillPath: skill.path,
      alias: skill.name
    }
  });
  setMessage(enableMessage(skill.name, result, scope));
  await loadState({ button: null });
}

async function enableGroup(group, scope = 'project', button = null) {
  const plan = await api('/api/enable-plan', {
    method: 'POST',
    body: {
      scope,
      ...(needsProjectPath(scope) ? { projectPath: elements.projectPath.value } : {}),
      skillIds: group.skills.map((skill) => skill.id)
    }
  });
  const skills = plan.targetSkillIds.map((skillId) => state.skills.find((skill) => skill.id === skillId)).filter(Boolean);
  const skipped = plan.skippedSkillIds;
  const pendingSetups = plan.setups;

  if (skills.length === 0) {
    setMessage(skipped.length
      ? t('bulk.nothingToEnableSkipped', { collection: group.collection, n: skipped.length })
      : t('bulk.nothingToEnable', { collection: group.collection }));
    return;
  }

  if (scope === 'project' && pendingSetups.length > 0 && !confirmSetupPreflight(skills.map((skill) => skill.id))) return;

  // 圆形图标按钮容不下多字文案，忙碌态只用省略号，结果交给 toast。
  const run = async () => {
    const result = await api('/api/enable-collection', {
      method: 'POST',
      body: {
        scope,
        ...(needsProjectPath(scope) ? { projectPath: elements.projectPath.value } : {}),
        skillIds: group.skills.map((skill) => skill.id)
      }
    });

    const parts = [t('bulk.processed', { collection: group.collection })];
    if (result.counts.enabled) parts.push(t('bulk.enabledCount', { n: result.counts.enabled }));
    if (result.counts.unchanged) parts.push(t('bulk.unchangedCount', { n: result.counts.unchanged }));
    if (result.counts.skipped) parts.push(t('bulk.skippedCount', { n: result.counts.skipped }));
    if (result.counts.failed) {
      const failedAliases = (result.outcomes || [])
        .filter((outcome) => outcome.status === 'failed')
        .map((outcome) => outcome.alias)
        .filter(Boolean);
      parts.push(failedAliases.length
        ? t('bulk.failedList', { n: failedAliases.length, list: joinList(failedAliases) })
        : t('bulk.failedCount', { n: result.counts.failed }));
    }
    await loadState({ button: null });
    const refreshedSetups = result.refresh.ok ? result.setups : pendingSetups;
    const remainingSetups = refreshedSetups.filter((setup) => setup.status !== 'ready');
    if (scope === 'project' && remainingSetups.length > 0) parts.push(t('bulk.pendingSetup', { list: joinList(remainingSetups.map((setup) => setup.setupSkillName)) }));
    if (!result.refresh.ok) parts.push(t('bulk.refreshFailed', { error: result.refresh.error }));
    setMessage(joinClauses(parts), result.counts.failed > 0 || !result.refresh.ok);
  };

  button ? await withButtonState(button, '…', run) : await run();
}

function findCollectionSetup(source, collection) {
  return (state.setups || []).find((setup) => setup.id === `${source}/${collection}`);
}

function findSetupsForSkillIds(skillIds) {
  const candidates = new Set(skillIds);
  return (state.setups || []).filter((setup) =>
    setup.status !== 'invalid' && setup.applicableSkillIds.some((skillId) => candidates.has(skillId))
  );
}

function confirmSetupPreflight(skillIds) {
  const setups = findSetupsForSkillIds(skillIds).filter((setup) => setup.status !== 'ready');
  if (setups.length === 0) return true;
  const detail = setups.map((setup) => {
    const status = t(setup.status === 'partial' ? 'setup.statusPartial' : 'setup.statusMissing');
    return t('setup.preflightItem', { id: setup.id, status, skill: setup.setupSkillName, missing: joinList(setup.missingArtifacts) });
  }).join('\n\n');
  return window.confirm(t('setup.preflightConfirm', { detail }));
}

function setupStatusLabel(setup) {
  if (setup.status === 'missing') return t(setup.affectedEnabledSkillIds.length > 0 ? 'setup.badgePending' : 'setup.badgeNeedsInit');
  const key = { partial: 'setup.statusPartial', ready: 'setup.badgeReady', invalid: 'setup.badgeInvalid' }[setup.status];
  return key ? t(key) : setup.status;
}

function setupTooltip(setup) {
  const tooltips = {
    missing: 'setup.tipMissing',
    partial: 'setup.tipPartial',
    ready: 'setup.tipReady',
    invalid: 'setup.tipInvalid'
  };
  return tooltips[setup.status] ? t(tooltips[setup.status]) : '';
}

function findSourceInfo(groupKey) {
  return state.sources.find((source) => source.installPath === groupKey);
}

function canBulkEnableSkill(skill, enabledTargets, scope = 'project') {
  if ((scope === 'hermes' || scope === 'codebuddy') && !['official', 'github', 'personal'].includes(skill.source)) return false;
  return skill.source !== 'archived' && skill.autoEnable !== false && !enabledTargets.has(skill.path);
}

// 串行 2N 次往返会让 20 个 skill 的清空静止十几秒；全并发又可能瞬间打满本地
// 服务。固定小并发消费队列，调用方在 worker 里自行捕获错误并驱动进度提示。
const BULK_CONCURRENCY = 4;

async function mapWithConcurrency(items, limit, worker) {
  const queue = [...items];
  const runners = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length > 0) {
      await worker(queue.shift());
    }
  });
  await Promise.all(runners);
}

async function disableGroup(group, scope = 'project', button = null) {
  const enabledItems = enabledItemsForScope(scope);
  const enabledByTarget = new Map(enabledItems.filter((item) => (item.canDisable ?? item.isSymlink) && item.targetPath).map((item) => [item.targetPath, item]));
  const aliases = group.skills
    .map((skill) => enabledByTarget.get(skill.path)?.alias)
    .filter(Boolean);

  if (aliases.length === 0) {
    setMessage(t('bulk.nothingToClearGroup', { collection: group.collection, scope: scopeLabel(scope) }));
    return;
  }

  if (!confirmBulkClear(t('bulk.confirmClearGroup', { collection: group.collection, n: aliases.length }), aliases.length)) return;

  const run = async () => {
    let removed = 0;
    let claudeRemoved = 0;
    let unchanged = 0;
    let settled = 0;
    const failed = [];

    await mapWithConcurrency(aliases, BULK_CONCURRENCY, async (alias) => {
      try {
        const result = await api('/api/disable', {
          method: 'POST',
          body: {
            scope,
            ...(needsProjectPath(scope) ? { projectPath: elements.projectPath.value } : {}),
            alias
          }
        });
        result.removed ? removed += 1 : unchanged += 1;

        if (scope === 'project') {
          const claudeResult = await api('/api/unlink-claude-skill', {
            method: 'POST',
            body: { projectPath: elements.projectPath.value, alias }
          });
          if (claudeResult.removed) claudeRemoved += 1;
        }
      } catch {
        failed.push(alias);
      } finally {
        settled += 1;
        setMessage(t('bulk.clearingProgress', { collection: group.collection, done: settled, total: aliases.length }));
      }
    });

    const parts = [t('bulk.clearedGroup', { scope: scopeLabel(scope), collection: group.collection })];
    if (removed) parts.push(t('bulk.removedCount', { n: removed, scope: scopeLabel(scope) }));
    if (claudeRemoved) parts.push(t('bulk.claudeRemovedCount', { n: claudeRemoved }));
    if (unchanged) parts.push(t('bulk.missingCount', { n: unchanged }));
    // 只报失败个数的话，用户既不知道是哪些，也无从判断该重试还是手工处理。
    if (failed.length) parts.push(t('bulk.clearFailedList', { n: failed.length, list: joinList(failed) }));
    setMessage(joinClauses(parts), failed.length > 0);
    await loadState({ button: null });
  };

  button ? await withButtonState(button, '…', run) : await run();
}

// 批量清空会一次性删掉多个软链接，且没有撤销入口，因此先复述后果再执行。
function confirmBulkClear(question, count) {
  return window.confirm(t('bulk.confirmClear', { question, n: count }));
}

async function saveMetadata(skill, form) {
  const result = await api('/api/skill-metadata', {
    method: 'POST',
    body: {
      skillPath: skill.path,
      note: form.elements.note.value,
      tags: form.elements.tags.value,
      autoEnable: form.elements.autoEnable.checked
    }
  });
  state.editingSkillId = '';
  setMessage(t('metadata.saved', { name: skill.name }));
  await loadState({ button: null });
  return result;
}

function enableMessage(skillName, result, scope = 'project') {
  if (result.claudeSync?.ok === false) {
    return t('enable.claudeSyncFailed', { name: skillName, error: result.claudeSync.error });
  }

  return result.claudeSync
    ? t('enable.withClaude', { name: skillName })
    : t(`enable.${['global', 'hermes', 'codebuddy'].includes(scope) ? scope : 'project'}`, { name: skillName });
}

function scopeLabel(scope) {
  return ['project', 'global', 'hermes', 'codebuddy'].includes(scope) ? t(`scope.label.${scope}`) : scope;
}

async function disable(alias, scope = 'project') {
  if (isPreviewSession && scope === 'project') {
    setMessage(t('preview.readOnly'), true);
    return;
  }
  await api('/api/disable', {
    method: 'POST',
    body: {
      scope,
      ...(needsProjectPath(scope) ? { projectPath: elements.projectPath.value } : {}),
      alias
    }
  });
  setMessage(t('disable.removed', { scope: scopeLabel(scope), directory: scopeDirectory(scope), alias }));
  await loadState({ button: null });
}

async function disableAgents(scope = 'project') {
  // 防御：click 裸绑定会把 PointerEvent 当作 scope 传入，这里兜底回 project。
  if (typeof scope !== 'string') scope = 'project';
  const enabledItems = enabledItemsForScope(scope);
  const aliases = enabledItems.filter((skill) => skill.canDisable ?? skill.isSymlink).map((skill) => skill.alias);
  if (aliases.length === 0) {
    setMessage(t('bulk.nothingToClear', { scope: scopeLabel(scope) }));
    return;
  }

  if (isPreviewSession && scope === 'project') {
    setMessage(t('preview.readOnly'), true);
    return;
  }

  const directory = scopeDirectory(scope);
  if (!confirmBulkClear(t('bulk.confirmClearDirectory', { directory, n: aliases.length }), aliases.length)) return;

  const clearButton = scope === 'global'
    ? elements.disableGlobal
    : scope === 'hermes'
      ? elements.disableHermes
      : scope === 'codebuddy'
        ? elements.disableCodebuddy
        : elements.disableAgents;
  await withButtonState(clearButton, '…', async () => {
    const results = await Promise.allSettled(aliases.map((alias) => api('/api/disable', {
      method: 'POST',
      body: {
        scope,
        ...(needsProjectPath(scope) ? { projectPath: elements.projectPath.value } : {}),
        alias
      }
    })));
    const failed = results
      .map((result, index) => result.status === 'rejected' ? aliases[index] : null)
      .filter(Boolean);
    const removed = aliases.length - failed.length;
    const message = [t('bulk.clearedCount', { n: removed, scope: scopeLabel(scope) })];
    if (failed.length) message.push(t('bulk.clearFailedList', { n: failed.length, list: joinList(failed) }));
    setMessage(joinClauses(message), failed.length > 0);
    await loadState({ button: null });
  }, () => enabledItemsForScope(scope).filter((skill) => skill.canDisable ?? skill.isSymlink).length === 0);
}

async function syncClaude() {
  if (isPreviewSession) {
    setMessage(t('preview.readOnly'), true);
    return;
  }
  await withButtonState(elements.syncClaude, t('claude.syncing'), async () => {
    const result = await api('/api/sync-claude', {
      method: 'POST',
      body: { projectPath: elements.projectPath.value }
    });
    setMessage(t('claude.synced', { path: result.targetPath }));
    await loadState({ button: null });
    await flashButton(elements.syncClaude, '✓');
  });
}

async function unlinkClaude() {
  if (isPreviewSession) {
    setMessage(t('preview.readOnly'), true);
    return;
  }
  const count = state.claude?.skills?.length || 0;
  if (count === 0) {
    setMessage(t('claude.none'));
    return;
  }

  if (!confirmBulkClear(t('claude.confirmClear', { n: count }), count)) return;

  // 圆形图标按钮宽 36px：多字文案会冲出边界，忙碌与完成态只用字形，
  // 具体结果交给下方的消息区。
  await withButtonState(elements.unlinkClaude, '…', async () => {
    const result = await api('/api/unlink-claude', {
      method: 'POST',
      body: { projectPath: elements.projectPath.value }
    });
    setMessage(result.removed ? t('claude.cleared', { n: count }) : t('claude.none'));
    await loadState({ button: null });
    await flashButton(elements.unlinkClaude, '✓');
  }, () => !state.claude || !state.claude.exists || state.claude.skills.length === 0);
}

async function unlinkClaudeSkill(alias) {
  if (isPreviewSession) {
    setMessage(t('preview.readOnly'), true);
    return;
  }
  await api('/api/unlink-claude-skill', {
    method: 'POST',
    body: { projectPath: elements.projectPath.value, alias }
  });
  setMessage(t('claude.removed', { alias }));
  await loadState({ button: null });
}

// 语言切换整页重载：项目路径、视图与热门筛选都在 URL 里，Hermes 开关和历史在 localStorage 里。
function initializeLocaleSwitch() {
  const active = getLocale();
  for (const button of document.querySelectorAll('.locale-option')) {
    button.setAttribute('aria-pressed', String(button.dataset.locale === active));
    button.addEventListener('click', () => setLocale(button.dataset.locale));
  }
}

function joinList(items) {
  return items.join(t('common.listSeparator'));
}

function joinClauses(parts) {
  return parts.join(t('common.clauseSeparator'));
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    method: options.method || 'GET',
    headers: localeHeaders(options.body ? { 'Content-Type': 'application/json' } : {}),
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const payload = await response.json();

  if (!response.ok) {
    setMessage(payload.error || t('common.requestFailedHint'), true);
    throw new Error(payload.error || t('common.requestFailed'));
  }

  return payload;
}

async function loadVersion() {
  try {
    const info = await api('/api/version');
    if (!info || !info.version) return;
    elements.versionTag.textContent = `v${info.version}`;
    elements.versionTag.title = `${info.name}@${info.version}`;
  } catch {
    // 版本信息不是关键路径，失败时静默（标签留空，CSS :empty 会隐藏）
  }
}

// 成功走 role="status"，失败走 role="alert"：失败此前和成功共用礼貌区域，
// 可能被排在队列后面才读到。写入一侧必须清空另一侧，否则会读出陈旧内容。
// toast 形态下成功确认读完即撤（按文案长度延时）；错误与失败清单需要用户
// 处理，常驻到下一条消息覆盖为止。
function setMessage(text, isError = false) {
  const target = isError ? elements.errorMessage : elements.message;
  const other = isError ? elements.message : elements.errorMessage;
  other.textContent = '';
  target.textContent = text;
  clearTimeout(messageTimer);
  if (!isError && text) {
    messageTimer = setTimeout(() => {
      elements.message.textContent = '';
    }, Math.min(8000 + text.length * 50, 20000));
  }
}

// DOM 全量重建会把焦点掉回 <body>：键盘用户每展开一个分组、启用一个 skill，
// 都得从页首重新 Tab。渲染前记下焦点控件的稳定标识，渲染后再找回来。
function withPreservedFocus(task) {
  if (isRestoringFocus) {
    task();
    return;
  }

  const focus = captureFocus();
  isRestoringFocus = true;
  try {
    task();
  } finally {
    isRestoringFocus = false;
    restoreFocus(focus);
  }
}

function captureFocus() {
  const active = document.activeElement;
  const focusKey = active?.dataset?.focusKey || '';
  if (!focusKey) return null;

  const fallbackSelector = active.dataset.focusFallbackSelector || '';
  const fallbackCandidates = fallbackSelector ? [...document.querySelectorAll(fallbackSelector)] : [];
  return {
    focusKey,
    fallbackKey: active.dataset.focusFallbackKey || '',
    fallbackSelector,
    fallbackIndex: fallbackCandidates.indexOf(active)
  };
}

function restoreFocus(focus) {
  if (!focus?.focusKey) return;

  const target = document.querySelector(`[data-focus-key="${CSS.escape(focus.focusKey)}"]`);

  if (focusTarget(target)) {
    return;
  }

  if (target?.disabled) {
    const fallback = target.closest('[data-focus-scope]')?.querySelector('button:not(:disabled)');
    if (focusTarget(fallback)) return;
  }

  if (focus.fallbackSelector) {
    const candidates = [...document.querySelectorAll(focus.fallbackSelector)].filter((candidate) => !candidate.disabled);
    if (candidates.length > 0) {
      const index = Math.min(Math.max(focus.fallbackIndex, 0), candidates.length - 1);
      if (focusTarget(candidates[index])) return;
    }
  }

  if (focus.fallbackKey) {
    const fallback = document.querySelector(`[data-focus-key="${CSS.escape(focus.fallbackKey)}"]`);
    if (focusTarget(fallback)) return;
  }
}

function focusTarget(target) {
  if (!target || target.disabled) return false;
  target.focus();
  return true;
}

async function withButtonState(button, busyText, task, resolveDisabled = () => false) {
  const focus = captureFocus();
  // 图标按钮固定 36x36，换文字会撑破圆框（「刷新中」比 ↻ 宽得多）。
  // 这类按钮只做状态标记，文字留给 aria-label。
  const isIconOnly = button.classList.contains('icon-button');
  const originalText = button.textContent;
  const originalLabel = button.getAttribute('aria-label');
  button.disabled = true;

  if (isIconOnly) {
    button.classList.add('is-busy');
    button.setAttribute('aria-busy', 'true');
    if (busyText) button.setAttribute('aria-label', busyText);
  } else {
    button.textContent = busyText;
  }

  try {
    await task();
  } finally {
    button.disabled = resolveDisabled();
    if (isIconOnly) {
      button.classList.remove('is-busy');
      button.removeAttribute('aria-busy');
      if (originalLabel !== null) button.setAttribute('aria-label', originalLabel);
    } else {
      button.textContent = originalText;
    }
    restoreFocus(focus);
  }
}

async function flashButton(button, text) {
  const originalText = button.textContent;
  button.textContent = text;
  await new Promise((resolve) => setTimeout(resolve, 700));
  button.textContent = originalText;
}
