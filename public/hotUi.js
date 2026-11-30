/**
 * Hot page and detail page rendering.
 *
 * Kept out of `app.js` on purpose: the existing library workspace is large and
 * unrelated, and this surface owns its own state, its own polling, and its own
 * DOM. `app.js` only decides which view is active and pushes history entries.
 *
 * Security notes, because both inputs are untrusted:
 *   - SKILL.md is rendered by building DOM nodes. `innerHTML` is never used, so
 *     there is no path from file content to script execution.
 *   - Links inside SKILL.md must be `https:`; anything else renders as text.
 *   - Cover URLs come from the curated overrides file; a failing image falls
 *     back to a deterministic gradient, never a broken image.
 */

import { getIntlLocale, localeHeaders, t } from './i18n.js';

/** 窗口名与 index.html 的下拉选项共用 hot.window.* 文案。 */
function windowLabel(key) {
  return t(`hot.window.${key}`);
}

const POLL_INTERVAL_LONG_MS = 300_000;
const POLL_INTERVAL_SHORT_MS = 60_000;
const SKILLMD_COLLAPSE_CHARS = 1200;
/** 超过这个数量就不再整块铺开，改成限高滚动。 */
const SKILL_LIST_SCROLL_THRESHOLD = 8;
/** 超过这个数量额外给一个来源内筛选框。 */
const SKILL_FILTER_THRESHOLD = 12;

export function createHotView({ onNavigate = () => {}, onReplace = () => {} } = {}) {
  const root = document.querySelector('#hotView');
  if (!root) throw new Error('Hot view root is missing');

  const els = {
    ranking: root.querySelector('#hotRanking'),
    detail: root.querySelector('#hotDetail'),
    categories: root.querySelector('#hotCategories'),
    grid: root.querySelector('#hotGrid'),
    empty: root.querySelector('#hotEmpty'),
    summary: root.querySelector('#hotSummary'),
    status: root.querySelector('#hotStatus'),
    notice: root.querySelector('#hotNotice'),
    windowSelect: root.querySelector('#hotWindow'),
    custom: root.querySelector('#hotCustom'),
    customDays: root.querySelector('#hotCustomDays'),
    customApply: root.querySelector('#hotCustomApply'),
    search: root.querySelector('#hotSearch'),
    refresh: root.querySelector('#hotRefresh')
  };

  const state = {
    route: null,
    list: null,
    listQuery: null,
    animateCards: false,
    animateMd: false,
    loading: false,
    listError: null,
    detail: null,
    detailState: 'idle',
    switching: null,
    skillsError: null,
    skillQuery: '',
    install: { status: 'idle', message: '' },
    pollTimer: null,
    searchTimer: null,
    searchComposing: false,
    statusSignature: ''
  };

  els.windowSelect.addEventListener('change', () => {
    const value = els.windowSelect.value;
    if (value === 'custom') {
      els.custom.hidden = false;
      els.customDays.focus();
      els.customDays.select();
      return;
    }
    els.custom.hidden = true;
    onNavigate({ window: value, days: null });
  });

  els.customApply.addEventListener('click', () => {
    const days = clampDays(els.customDays.value);
    els.customDays.value = String(days);
    onNavigate({ window: 'custom', days });
  });

  els.customDays.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    els.customApply.click();
  });

  // 输入法组合期间（拼音、五笔、假名）不要导航：此时的 value 只是候选串，
  // 拿它去过滤等于用半截拼音搜索，而且随后的值回写会打断组合。
  els.search.addEventListener('compositionstart', () => {
    state.searchComposing = true;
  });
  els.search.addEventListener('compositionend', () => {
    state.searchComposing = false;
    scheduleSearch();
  });
  els.search.addEventListener('input', (event) => {
    if (event.isComposing || state.searchComposing) return;
    scheduleSearch();
  });

  function scheduleSearch() {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => {
      onNavigate({ q: els.search.value.trim() }, { replace: true });
    }, 200);
  }

  els.refresh.addEventListener('click', () => refresh(true));

  // 事件委托：详情页每次局部重渲染都不必重新绑定行内监听。
  els.detail.addEventListener('click', (event) => {
    const row = event.target.closest?.('[data-skill-id]');
    if (!row || !els.detail.contains(row)) return;
    selectSkill(row.dataset.skillId);
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.route?.view === 'hot' && !isDetailOpen()) {
      loadList({ background: true });
    }
  });

  return {
    async applyRoute(route) {
      state.route = route;
      els.windowSelect.value = route.window;
      els.custom.hidden = route.window !== 'custom';
      if (route.window === 'custom') els.customDays.value = String(route.days || 14);
      // 只在必要时回写：给 search 框赋值会重置光标，甚至打断正在进行的输入法组合。
      const nextQuery = route.q || '';
      if (!state.searchComposing && els.search.value !== nextQuery) {
        els.search.value = nextQuery;
      }

      if (route.source && route.skill) {
        await openDetail(route);
        return;
      }

      closeDetail();
      // 分类和搜索词都在已取回的数据里过滤，不该为每次按键再打一次上游。
      if (loadMatchesRoute(route)) {
        renderList();
      } else {
        await loadList({});
      }
      schedulePoll();
    },

    hide() {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  };

  // ---------- list ----------

  /** 当前缓存的数据是否已经覆盖这个路由的窗口。 */
  function loadMatchesRoute(route) {
    if (!state.list || !state.listQuery) return false;
    return state.listQuery.window === route.window && state.listQuery.days === (route.days || null);
  }

  async function loadList({ background = false } = {}) {
    const route = state.route;
    if (!route || route.view !== 'hot' || isDetailOpen()) return;
    if (state.loading && !background) return;

    state.loading = true;
    state.listError = null;
    if (!background) {
      renderSkeletons();
      renderSummary(null);
    }

    try {
      const params = new URLSearchParams({ window: route.window });
      if (route.window === 'custom') params.set('days', String(route.days || 14));
      const payload = await apiJson(`/api/hot?${params.toString()}`);
      state.list = payload;
      state.listQuery = { window: route.window, days: route.days || null };
      state.listError = null;
      // 后台轮询静默更新，不重播入场动画，否则用户正在读的时候会突然抖一下。
      state.animateCards = !background;
      renderList();
    } catch (error) {
      state.listError = error;
      renderListError(error);
    } finally {
      state.loading = false;
    }
  }

  async function refresh(force) {
    if (!force) {
      await loadList({});
      return;
    }
    els.refresh.disabled = true;
    els.refresh.classList.add('is-busy');
    try {
      await apiJson('/api/hot/refresh', { method: 'POST', body: '{}' });
      await loadList({});
    } catch (error) {
      showNotice(error.message || t('hot.refreshFailed'));
    } finally {
      els.refresh.disabled = false;
      els.refresh.classList.remove('is-busy');
    }
  }

  function schedulePoll() {
    clearInterval(state.pollTimer);
    const ms = state.route?.window === '24h' ? POLL_INTERVAL_SHORT_MS : POLL_INTERVAL_LONG_MS;
    state.pollTimer = setInterval(() => {
      if (document.hidden || isDetailOpen()) return;
      loadList({ background: true });
    }, ms);
  }

  function renderList() {
    const list = state.list;
    if (!list) return;
    const route = state.route;
    const entries = filterEntries(list.entries, route);
    const query = (route.q || '').toLowerCase();
    const category = route.category || 'all';

    renderCategories(list.categories, category, list.windowTotal ?? list.total);
    renderSummary(list);
    renderNotice(list);

    els.grid.replaceChildren();
    if (entries.length === 0) {
      els.grid.hidden = true;
      renderEmpty({ category, query });
      return;
    }

    els.empty.hidden = true;
    els.empty.replaceChildren();
    els.grid.hidden = false;

    // 入场动画只在换了数据时播一次；筛选项变化时重排不应该再抖一次。
    const animate = state.animateCards;
    state.animateCards = false;

    const fragment = document.createDocumentFragment();
    entries.forEach((entry, index) => {
      const card = renderCard(entry);
      card.style.setProperty('--i', String(Math.min(index, 11)));
      fragment.append(card);
    });
    els.grid.append(fragment);

    els.grid.classList.toggle('is-entering', animate);
    if (animate) {
      setTimeout(() => els.grid.classList.remove('is-entering'), 700);
    }
  }

  function filterEntries(entries, route) {
    const category = route.category || 'all';
    const query = (route.q || '').toLowerCase();
    return entries.filter((entry) => {
      if (category !== 'all' && entry.category !== category) return false;
      if (!query) return true;
      const haystack = [
        entry.displayName,
        entry.name,
        entry.source,
        entry.description,
        entry.author,
        ...(entry.tags || [])
      ].join(' ').toLowerCase();
      return haystack.includes(query);
    });
  }

  function renderCategories(categories, active, totalCount) {
    const items = [{ key: 'all', label: t('hot.category.all'), count: totalCount ?? 0 }, ...(categories || [])];
    const existing = [...els.categories.children];
    const sameShape = existing.length === items.length &&
      items.every((item, index) => existing[index].dataset.category === item.key);

    if (!sameShape) {
      const hadFocus = els.categories.contains(document.activeElement);
      const focusedKey = hadFocus ? document.activeElement.dataset.category : null;
      els.categories.replaceChildren();

      for (const item of items) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'hot-chip';
        button.dataset.category = item.key;
        const label = document.createElement('span');
        label.className = 'hot-chip-label';
        const count = document.createElement('span');
        count.className = 'hot-chip-count';
        button.append(label, count);
        button.addEventListener('click', () => onNavigate({ category: item.key }));
        els.categories.append(button);
      }

      if (focusedKey) {
        els.categories.querySelector(`[data-category="${focusedKey}"]`)?.focus();
      }
    }

    // 就地更新：重建节点会让 chip-pop 动画在每次按键时重播，也会把焦点甩回 body。
    items.forEach((item, index) => {
      const button = els.categories.children[index];
      const isActive = item.key === active;
      button.querySelector('.hot-chip-label').textContent = item.label;
      button.querySelector('.hot-chip-count').textContent = String(item.count);
      button.classList.toggle('is-active', isActive);
      // 单选过滤不是开关，用 aria-current 而不是 aria-pressed。
      if (isActive) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    });
  }

  function renderSummary(list) {
    if (!list) {
      els.summary.textContent = t('hot.loading');
      els.status.textContent = t('hot.loadingStatus');
      return;
    }
    els.summary.replaceChildren();
    const count = document.createElement('strong');
    count.textContent = String(list.windowTotal ?? list.total);
    // 译文模板以 {count} 为切点，数字仍是独立的 <strong>。
    const [beforeCount, afterCount = ''] = t('hot.summaryTotal', { window: list.window.label }).split('{count}');
    els.summary.append(beforeCount, count, afterCount);

    const stamp = document.createElement('span');
    stamp.className = 'hot-summary-meta';
    stamp.textContent = t('hot.summaryUpdated', { time: formatClock(list.fetchedAt) });
    els.summary.append(stamp);

    const source = document.createElement('span');
    source.className = 'hot-summary-meta';
    source.textContent = t('hot.summarySource');
    const link = document.createElement('a');
    link.href = 'https://skills.sh';
    link.target = '_blank';
    link.rel = 'noreferrer noopener';
    link.textContent = list.source === 'offline' ? t('hot.offlineSnapshot') : 'skills.sh';
    source.append(link);
    els.summary.append(source);

    // 轮询只改时间戳，不该打扰读屏：签名里不含时间。
    const signature = [list.windowTotal ?? list.total, list.window.label, list.window.note || '', list.stale].join('|');
    if (signature !== state.statusSignature) {
      state.statusSignature = signature;
      const parts = [t('hot.statusTotal', { count: list.windowTotal ?? list.total }), list.window.label];
      if (list.window.note) parts.push(list.window.note);
      if (list.stale) parts.push(t('hot.stale'));
      els.status.textContent = parts.join(t('hot.statusSeparator'));
    }
  }

  function renderNotice(list) {
    const notes = [];
    if (list.offlineSnapshotAt) notes.push(t('hot.offlineSnapshotAt', { date: list.offlineSnapshotAt }));
    else if (list.stale) notes.push(t('hot.stale'));
    if (list.window.note) notes.push(list.window.note);
    if (notes.length === 0) {
      els.notice.hidden = true;
      els.notice.textContent = '';
      return;
    }
    els.notice.hidden = false;
    els.notice.textContent = notes.join(' · ');
  }

  function showNotice(text) {
    els.notice.hidden = false;
    els.notice.textContent = text;
  }

  function renderSkeletons() {
    els.grid.hidden = false;
    els.grid.replaceChildren();
    els.empty.hidden = true;
    const fragment = document.createDocumentFragment();
    for (let index = 0; index < 8; index += 1) {
      const card = document.createElement('div');
      card.className = 'hot-skeleton';
      const cover = document.createElement('div');
      cover.className = 'hot-skeleton-cover';
      const body = document.createElement('div');
      body.className = 'hot-skeleton-body';
      for (const modifier of ['', 'is-short', '']) {
        const line = document.createElement('div');
        line.className = `hot-skeleton-line${modifier ? ` ${modifier}` : ''}`;
        body.append(line);
      }
      card.append(cover, body);
      fragment.append(card);
    }
    els.grid.append(fragment);
  }

  function renderListError(error) {
    els.grid.hidden = true;
    els.empty.hidden = false;
    els.empty.replaceChildren();
    const message = document.createElement('p');
    message.textContent = error.message || t('hot.listFailed');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'secondary';
    retry.textContent = t('hot.retry');
    retry.addEventListener('click', () => loadList({}));
    els.empty.append(message, retry);
    els.summary.textContent = t('hot.listFailed');
  }

  function renderEmpty({ category, query }) {
    els.empty.replaceChildren();
    els.empty.hidden = false;
    const message = document.createElement('p');
    if (query) {
      message.textContent = t('hot.emptySearch');
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'secondary';
      clear.textContent = t('hot.clearFilter');
      clear.addEventListener('click', () => onNavigate({ q: '', category: 'all' }));
      els.empty.append(message, clear);
      return;
    }
    message.textContent = category === 'all' ? t('hot.emptyWindow') : t('hot.emptyCategory');
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'secondary';
    clear.textContent = t('hot.showAllCategories');
    clear.addEventListener('click', () => onNavigate({ category: 'all' }));
    els.empty.append(message, clear);
  }

  function renderCard(entry) {
    const card = document.createElement('a');
    card.className = 'hot-card';
    card.href = detailHref(entry);
    card.setAttribute('aria-label', t('hot.cardAria', { name: entry.displayName, rank: entry.rank }));
    card.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      onNavigate({ source: entry.source, skill: entry.skillId });
    });

    card.append(renderCover(entry), renderCardBody(entry));
    return card;
  }

  function renderCover(entry) {
    const cover = document.createElement('div');
    cover.className = 'hot-cover';

    if (entry.cover) {
      const img = document.createElement('img');
      img.src = entry.cover;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.addEventListener('error', () => {
        cover.replaceChildren(fallbackCover(entry));
      }, { once: true });
      cover.append(img);
    } else {
      cover.append(fallbackCover(entry));
    }

    const rank = document.createElement('span');
    rank.className = 'hot-rank';
    rank.textContent = `#${entry.rank}`;
    cover.append(rank);
    return cover;
  }

  function fallbackCover(entry) {
    const wrapper = document.createElement('div');
    wrapper.className = 'hot-cover-fallback';
    const [a, b] = gradientFor(entry.id || entry.source);
    wrapper.style.setProperty('--cover-a', a);
    wrapper.style.setProperty('--cover-b', b);

    const monogram = document.createElement('span');
    monogram.className = 'hot-cover-monogram';
    monogram.textContent = firstGlyph(entry.displayName || entry.name || '?');

    const category = document.createElement('span');
    category.className = 'hot-cover-category';
    category.textContent = entry.categoryLabel || '';

    wrapper.append(monogram, category);
    return wrapper;
  }

  function renderCardBody(entry) {
    const body = document.createElement('div');
    body.className = 'hot-card-body';

    const title = document.createElement('h3');
    title.className = 'hot-card-title';
    const titleText = document.createElement('span');
    titleText.textContent = entry.displayName;
    title.append(titleText);
    if (entry.verified) {
      const check = document.createElement('span');
      check.className = 'hot-verified';
      check.textContent = '✓';
      check.title = t('hot.verifiedTitle');
      title.append(check);
    }

    const desc = document.createElement('p');
    desc.className = 'hot-card-desc';
    desc.textContent = entry.description;

    const foot = document.createElement('div');
    foot.className = 'hot-card-foot';
    const source = document.createElement('span');
    source.className = 'hot-card-source';
    source.textContent = entry.source;
    source.title = entry.source;

    const metrics = document.createElement('span');
    metrics.className = 'hot-card-growth hot-growth-window';
    if (state.list?.window?.actual === 'all') {
      metrics.textContent = formatCount(entry.installs);
      metrics.title = t('hot.totalInstalls');
    } else {
      metrics.textContent = `+${formatCount(entry.windowInstalls)}`;
      metrics.title = t('hot.windowInstalls');
    }

    foot.append(source, metrics);
    body.append(title, desc, foot);

    if (entry.installed) {
      const pill = document.createElement('span');
      pill.className = 'hot-installed-pill';
      pill.textContent = t('hot.installed');
      title.append(pill);
    }
    return body;
  }

  function detailHref(entry) {
    const params = new URLSearchParams({
      view: 'hot',
      window: state.route?.window || '24h',
      source: entry.source,
      skill: entry.skillId
    });
    if (state.route?.window === 'custom') params.set('days', String(state.route.days || 14));
    if (state.route?.category && state.route.category !== 'all') params.set('category', state.route.category);
    if (state.route?.q) params.set('q', state.route.q);
    return `?${params.toString()}`;
  }

  // ---------- detail ----------

  function isDetailOpen() {
    return Boolean(state.route?.source && state.route?.skill);
  }

  function closeDetail() {
    els.detail.hidden = true;
    els.detail.replaceChildren();
    els.ranking.hidden = false;
    state.detail = null;
    state.detailState = 'idle';
    state.switching = null;
    state.skillsError = null;
    state.skillQuery = '';
    state.install = { status: 'idle', message: '' };
  }

  /** 取详情。source/skill 必填，窗口沿用当前路由，保证侧栏的增长值与列表一致。 */
  async function fetchDetail(source, skillId, route = state.route) {
    const params = new URLSearchParams({ source, skill: skillId });
    if (route?.window) params.set('window', route.window);
    if (route?.window === 'custom') params.set('days', String(route.days || 14));
    return apiJson(`/api/hot/skill?${params.toString()}`);
  }

  async function openDetail(route) {
    els.ranking.hidden = true;
    els.detail.hidden = false;
    clearInterval(state.pollTimer);
    state.detailState = 'loading';
    state.switching = null;
    state.skillsError = null;
    state.skillQuery = '';
    state.install = { status: 'idle', message: '' };
    els.detail.replaceChildren(renderDetailSkeleton());

    try {
      state.detail = await fetchDetail(route.source, route.skill, route);
      state.detailState = 'ready';
      state.install = state.detail.installed
        ? { status: 'installed', message: '' }
        : { status: 'idle', message: '' };
      // 只有打开详情时播入场；之后的状态变化（安装、切 skill）不该整页重淡入。
      els.detail.classList.add('is-entering');
      renderDetail();
      setTimeout(() => els.detail.classList.remove('is-entering'), 320);
    } catch (error) {
      state.detailState = 'error';
      els.detail.replaceChildren(renderDetailError(error));
    }
  }

  function renderDetailSkeleton() {
    const wrapper = document.createElement('div');
    wrapper.className = 'hot-detail-main';
    for (let index = 0; index < 3; index += 1) {
      const block = document.createElement('div');
      block.className = 'hot-skeleton';
      const cover = document.createElement('div');
      cover.className = 'hot-skeleton-cover';
      cover.style.aspectRatio = '40 / 9';
      block.append(cover);
      wrapper.append(block);
    }
    return wrapper;
  }

  function renderDetailError(error) {
    const wrapper = document.createElement('div');
    wrapper.className = 'hot-empty';
    const message = document.createElement('p');
    message.textContent = error.message || t('hot.detailFailed');
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'secondary';
    back.textContent = t('hot.backToList');
    back.addEventListener('click', () => onNavigate({ source: '', skill: '' }));
    wrapper.append(message, back);
    return wrapper;
  }

  function renderDetail() {
    const detail = state.detail;
    const entry = detail.entry;

    els.detail.replaceChildren();
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'hot-back';
    back.textContent = t('hot.back');
    back.addEventListener('click', () => onNavigate({ source: '', skill: '' }));

    const head = document.createElement('div');
    head.className = 'hot-detail-head';
    const title = document.createElement('h2');
    title.className = 'hot-detail-title';
    title.textContent = entry.displayName;
    if (entry.verified) {
      const check = document.createElement('span');
      check.className = 'hot-verified';
      check.textContent = '✓';
      check.title = t('hot.verifiedTitle');
      title.append(' ', check);
    }
    const category = document.createElement('span');
    category.className = 'hot-detail-category';
    category.textContent = entry.categoryLabel;
    head.append(title, category);

    const byline = document.createElement('p');
    byline.className = 'hot-detail-byline';
    byline.append(t('hot.bylinePrefix'));
    const sourceLink = document.createElement('a');
    sourceLink.href = entry.homepage || detail.sourceUrl;
    sourceLink.target = '_blank';
    sourceLink.rel = 'noreferrer noopener';
    sourceLink.textContent = entry.source;
    byline.append(sourceLink);

    const grid = document.createElement('div');
    grid.className = 'hot-detail-grid';
    const main = document.createElement('div');
    main.className = 'hot-detail-main';
    main.append(
      renderInstallSection(detail),
      renderSection(t('hot.section.summary'), [summaryText(entry)]),
      renderSkillsSection(detail),
      renderSkillMdSection(detail),
      renderRelatedSection(detail)
    );

    grid.append(main, renderSidebar(detail));
    els.detail.append(back, head, byline, grid);
    // 首屏渲染时列表还没进 DOM，尺寸全为 0：挂载后再把「当前」行滚进视口。
    syncSkillListScroll();
  }

  function syncSkillListScroll() {
    const list = els.detail.querySelector('.detail-skills.is-scrollable');
    if (!list) return;
    const current = list.querySelector('.is-current');
    if (!current) return;
    const delta = current.getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTop = Math.max(0, list.scrollTop + delta - 6);
  }

  function renderInstallSection(detail) {
    const section = document.createElement('section');
    section.className = 'detail-section';
    section.append(sectionTitle(t('hot.section.installation')));

    const block = document.createElement('div');
    block.className = 'install-block';
    const actions = document.createElement('div');
    actions.className = 'install-actions';

    const primary = document.createElement('button');
    primary.type = 'button';
    primary.textContent = detail.installed ? t('hot.inLibrary') : t('hot.addToLibrary');
    primary.disabled = detail.installed || !detail.entry.installable || state.install.status === 'installing';
    if (!detail.entry.installable) {
      primary.textContent = t('hot.addUnsupported');
      primary.title = t('hot.addUnsupportedTitle');
    }
    primary.addEventListener('click', () => install(detail));

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'secondary';
    copy.textContent = t('hot.copySource');
    copy.disabled = !detail.repositoryUrl;
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(detail.repositoryUrl);
        copy.textContent = t('hot.copied');
        setTimeout(() => { copy.textContent = t('hot.copySource'); }, 1600);
      } catch {
        copy.textContent = t('hot.copyFailed');
        setTimeout(() => { copy.textContent = t('hot.copySource'); }, 1600);
      }
    });

    actions.append(primary, copy);
    block.append(actions);

    const disclosure = document.createElement('p');
    disclosure.className = 'detail-note';
    const count = detail.skills?.length || 0;
    disclosure.textContent = detail.entry.installable
      ? (count ? t('hot.addDisclosureCount', { count }) : t('hot.addDisclosure'))
      : t('hot.addDisclosureExternal');
    block.append(disclosure);

    if (state.install.message) {
      const line = document.createElement('p');
      line.className = state.install.status === 'error' ? 'install-error' : 'install-status';
      line.textContent = state.install.message;
      block.append(line);
    }

    if (detail.installed) {
      const view = document.createElement('button');
      view.type = 'button';
      view.className = 'secondary';
      view.textContent = t('hot.viewInstalled');
      view.addEventListener('click', () => {
        sessionStorage.setItem('skillcaddy.pendingSearch', detail.entry.source);
        onNavigate({ view: 'installed', source: '', skill: '', q: '' });
      });
      block.append(view);
    }

    section.append(block);
    return section;
  }

  async function install(detail) {
    if (state.install.status === 'installing') return;
    const source = detail.entry.source;
    state.install = { status: 'installing', message: t('hot.installing') };
    renderDetail();

    try {
      const result = await apiJson('/api/hot/install', {
        method: 'POST',
        body: JSON.stringify({ source, skill: detail.entry.skillId })
      });
      state.install = {
        status: 'installed',
        message: result.status === 'already-installed'
          ? t('hot.alreadyInstalled')
          : t('hot.installedResult', { sourceId: result.sourceId })
      };
      // 重新取详情：服务端这时能读到刚装好的本地 SKILL.md，
      // 否则按钮说「已加入原件库」、下面还写着「安装后可查看」。
      state.listQuery = null; // 返回列表时要重新取，才能看到「已安装」徽标
      try {
        state.detail = await fetchDetail(source, detail.entry.skillId);
        state.animateMd = true;
      } catch {
        // 后端已经写入成功，取详情失败不回滚安装状态。
        detail.installed = true;
        detail.installedSourceId = result.sourceId || detail.installedSourceId;
        detail.entry.installed = true;
      }
      renderDetail();
    } catch (error) {
      state.install = { status: 'error', message: error.message || t('hot.installFailed'), retry: true };
      renderDetail();
    }
  }

  function renderSkillsSection(detail) {
    const skills = detail.skills || [];
    const section = document.createElement('section');
    section.className = 'detail-section';
    section.append(sectionTitle(t('hot.section.skills', { count: skills.length })));

    if (skills.length === 0) {
      const note = document.createElement('p');
      note.className = 'detail-note';
      note.textContent = t('hot.noSiblings');
      section.append(note);
      return section;
    }

    // 大来源（几十个 skill）整块铺开会把 SKILL.MD 顶到很远，所以超过阈值就
    // 限高滚动；再多给一个就地过滤框，按名字/描述筛选。
    const scrollable = skills.length > SKILL_LIST_SCROLL_THRESHOLD;

    let filterInput = null;
    if (skills.length > SKILL_FILTER_THRESHOLD) {
      const filter = document.createElement('label');
      filter.className = 'detail-skills-filter';
      const label = document.createElement('span');
      label.className = 'visually-hidden';
      label.textContent = t('hot.skillFilterLabel');
      filterInput = document.createElement('input');
      filterInput.type = 'search';
      filterInput.placeholder = t('hot.skillFilterPlaceholder', { count: skills.length });
      filterInput.value = state.skillQuery;
      filterInput.autocomplete = 'off';
      filter.append(label, filterInput);
      section.append(filter);
    }

    const list = document.createElement('ul');
    list.className = `detail-skills${scrollable ? ' is-scrollable' : ''}`;
    section.append(list);

    const empty = document.createElement('p');
    empty.className = 'detail-note detail-skills-empty';
    empty.textContent = t('hot.noMatchingSkill');
    empty.hidden = true;
    section.append(empty);

    const paint = () => {
      const query = state.skillQuery;
      const visible = query
        ? skills.filter((skill) => `${skill.name} ${skill.description || ''}`.toLowerCase().includes(query))
        : skills;

      list.replaceChildren();
      for (const skill of visible) list.append(renderSkillRow(skill));
      empty.hidden = visible.length > 0;

      // 让「当前」那一行在滚动框里可见，但不动页面滚动位置。
      if (scrollable && visible.length > 0) {
        const current = list.querySelector('.is-current');
        if (current) {
          const delta = current.getBoundingClientRect().top - list.getBoundingClientRect().top;
          list.scrollTop = Math.max(0, list.scrollTop + delta - 6);
        }
      }
    };

    paint();

    if (filterInput) {
      const applyFilter = () => {
        state.skillQuery = filterInput.value.trim().toLowerCase();
        paint();
      };
      filterInput.addEventListener('input', (event) => {
        if (event.isComposing) return;
        applyFilter();
      });
      filterInput.addEventListener('compositionend', applyFilter);
    }

    if (state.skillsError) {
      const error = document.createElement('p');
      error.className = 'install-error';
      error.textContent = state.skillsError;
      section.append(error);
    }

    return section;
  }

  function renderSkillRow(skill) {
    const item = document.createElement('li');
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `detail-skill-row${skill.current ? ' is-current' : ''}${state.switching === skill.skillId ? ' is-busy' : ''}`;
    row.dataset.skillId = skill.skillId;
    if (skill.current) row.setAttribute('aria-current', 'true');
    row.title = skill.current ? t('hot.currentSkillTitle') : t('hot.switchSkillTitle', { name: skill.name });

    const name = document.createElement('span');
    name.className = 'detail-skill-name';
    name.textContent = skill.name;
    const desc = document.createElement('span');
    desc.className = 'detail-skill-desc';
    desc.textContent = skill.description || '';
    row.append(name, desc);

    if (skill.current) {
      const marker = document.createElement('span');
      marker.className = 'detail-skill-current';
      marker.textContent = t('hot.current');
      row.append(marker);
    } else {
      const chevron = document.createElement('span');
      chevron.className = 'detail-skill-chevron';
      chevron.textContent = state.switching === skill.skillId ? t('hot.switching') : '›';
      row.append(chevron);
    }

    item.append(row);
    return item;
  }

  /**
   * Switch the displayed skill in place.
   *
   * The old flow pushed a new route and re-rendered the whole page, which left
   * the reader parked inside a SKILL.md panel with no visible change. This
   * keeps the scroll position, marks the selected row, and names the skill in
   * the SKILL.MD heading so the swap is unmistakable.
   */
  async function selectSkill(skillId) {
    const detail = state.detail;
    if (!detail || state.detailState !== 'ready' || state.switching) return;
    if (!skillId || skillId === detail.entry.skillId) return;

    state.switching = skillId;
    state.skillsError = null;
    renderDetail();

    const scrollY = window.scrollY;

    try {
      const next = await fetchDetail(detail.entry.source, skillId);
      state.detail = next;
      state.switching = null;
      state.animateMd = true;
      state.install = next.installed
        ? { status: 'installed', message: '' }
        : { status: 'idle', message: '' };
      renderDetail();
      window.scrollTo(0, scrollY);
      revealSkillMd();
      onReplace({ source: next.entry.source, skill: next.entry.skillId });
    } catch (error) {
      state.switching = null;
      state.skillsError = error.message || t('hot.skillFailed');
      renderDetail();
      window.scrollTo(0, scrollY);
    }
  }

  function revealSkillMd() {
    const target = els.detail.querySelector('[data-skillmd]');
    target?.scrollIntoView({ block: 'nearest' });
  }

  function renderSkillMdSection(detail) {
    const section = document.createElement('section');
    section.className = 'detail-section';
    section.dataset.skillmd = 'true';
    // 标题带上 skill 名：局部切换后，面板自己说明正在看哪个 skill。
    const title = sectionTitle(t('hot.section.skillMd'));
    const skillName = document.createElement('span');
    skillName.className = 'detail-section-skill';
    // skill id 区分大小写，标题整体大写会把它写成另一个名字。
    skillName.textContent = ` · ${detail.entry.skillId}`;
    title.append(skillName);
    section.append(title);

    const preview = detail.skillMd || { available: false };
    if (!preview.available) {
      const placeholder = document.createElement('div');
      placeholder.className = 'skillmd-placeholder';
      placeholder.textContent = t('hot.skillMdPlaceholder');
      section.append(placeholder);
      return section;
    }

    const article = document.createElement('article');
    article.className = 'skillmd';
    if (state.animateMd) {
      article.classList.add('is-swapping');
      state.animateMd = false;
    }
    renderMarkdown(article, preview.content || '');
    if (preview.truncated || (preview.content || '').length > SKILLMD_COLLAPSE_CHARS) {
      article.classList.add('is-collapsed');
    }
    section.append(article);

    if (article.classList.contains('is-collapsed')) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'secondary skillmd-more';
      more.textContent = t('hot.expand');
      more.addEventListener('click', () => {
        const collapsed = article.classList.toggle('is-collapsed');
        more.textContent = collapsed ? t('hot.expand') : t('hot.collapse');
      });
      section.append(more);
    }

    const note = document.createElement('p');
    note.className = 'detail-note';
    note.textContent = t('hot.skillMdNote');
    section.append(note);
    return section;
  }

  function renderRelatedSection(detail) {
    const related = detail.related || [];
    if (related.length === 0) return document.createDocumentFragment();

    const section = document.createElement('section');
    section.className = 'detail-section';
    section.append(sectionTitle(t('hot.section.related')));

    const list = document.createElement('div');
    list.className = 'related-list';
    for (const item of related) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'related-item';
      const name = document.createElement('span');
      name.className = 'related-item-name';
      name.textContent = item.displayName;
      const meta = document.createElement('span');
      meta.className = 'related-item-meta';
      meta.textContent = `${item.source} · +${formatCount(item.windowInstalls)}`;
      button.append(name, meta);
      button.addEventListener('click', () => onNavigate({ source: item.source, skill: item.skillId }));
      list.append(button);
    }
    section.append(list);
    return section;
  }

  function renderSidebar(detail) {
    const entry = detail.entry;
    const aside = document.createElement('aside');
    aside.className = 'hot-detail-side';

    const status = document.createElement('div');
    status.className = 'side-status';
    const statusLabel = document.createElement('span');
    statusLabel.className = 'side-status-label';
    statusLabel.textContent = t('hot.status');
    const statusValue = document.createElement('span');
    statusValue.className = `side-status-value${detail.installed ? ' is-installed' : ''}`;
    statusValue.textContent = state.install.status === 'installing'
      ? t('hot.adding')
      : detail.installed ? t('hot.installed') : t('hot.notInstalled');
    status.append(statusLabel, statusValue);

    const list = document.createElement('dl');
    list.className = 'meta-list';
    const growthLabel = t('hot.meta.windowGrowth', { window: detail.window?.label || windowLabel('24h') });
    const rows = [
      [t('hot.meta.sourceType'), detail.sourceTypeLabel],
      [t('hot.meta.repository'), entry.source],
      [t('hot.meta.stars'), entry.stars === null ? null : formatStars(entry)],
      // 「全部」窗口的窗口值就是累计值，重复展示没有意义。
      [growthLabel, detail.window?.actual === 'all' || entry.windowInstalls === null ? null : `+${formatCount(entry.windowInstalls)}`],
      [t('hot.totalInstalls'), formatCount(entry.installs)],
      [t('hot.meta.firstSeen'), detail.firstSeen ? detail.firstSeen.slice(0, 10) : null],
      [t('hot.meta.sourceReview'), detail.validation.sourceReview],
      [t('hot.meta.formatCheck'), detail.validation.formatCheck],
      [t('hot.meta.execution'), detail.validation.execution],
      [t('hot.meta.integrity'), detail.validation.integrity]
    ];
    for (const [key, value] of rows) {
      if (value === null || value === undefined || value === '') continue;
      const row = document.createElement('div');
      row.className = 'meta-row';
      const dt = document.createElement('dt');
      dt.textContent = key;
      const dd = document.createElement('dd');
      dd.textContent = value;
      row.append(dt, dd);
      list.append(row);
    }

    aside.append(status, list);

    if (detail.stale) {
      const divider = document.createElement('div');
      divider.className = 'side-divider';
      const note = document.createElement('p');
      note.className = 'detail-note';
      note.textContent = t('hot.upstreamStale');
      aside.append(divider, note);
    }
    return aside;
  }

  function summaryText(entry) {
    return entry.description;
  }

  // ---------- markdown ----------

  function renderMarkdown(container, text) {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    let index = 0;

    while (index < lines.length) {
      const line = lines[index];

      if (!line.trim()) {
        index += 1;
        continue;
      }

      if (line.trim().startsWith('```')) {
        const codeLines = [];
        index += 1;
        while (index < lines.length && !lines[index].trim().startsWith('```')) {
          codeLines.push(lines[index]);
          index += 1;
        }
        index += 1;
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = codeLines.join('\n');
        pre.append(code);
        container.append(pre);
        continue;
      }

      const heading = /^(#{1,4})\s+(.*)$/.exec(line);
      if (heading) {
        const element = document.createElement(`h${heading[1].length}`);
        renderInline(element, heading[2]);
        container.append(element);
        index += 1;
        continue;
      }

      if (/^>\s?/.test(line)) {
        const quoteLines = [];
        while (index < lines.length && /^>\s?/.test(lines[index])) {
          quoteLines.push(lines[index].replace(/^>\s?/, ''));
          index += 1;
        }
        const quote = document.createElement('blockquote');
        renderInline(quote, quoteLines.join(' '));
        container.append(quote);
        continue;
      }

      if (/^[-*]\s+/.test(line)) {
        const list = document.createElement('ul');
        while (index < lines.length && /^[-*]\s+/.test(lines[index])) {
          const item = document.createElement('li');
          renderInline(item, lines[index].replace(/^[-*]\s+/, ''));
          list.append(item);
          index += 1;
        }
        container.append(list);
        continue;
      }

      if (/^\d+\.\s+/.test(line)) {
        const list = document.createElement('ol');
        while (index < lines.length && /^\d+\.\s+/.test(lines[index])) {
          const item = document.createElement('li');
          renderInline(item, lines[index].replace(/^\d+\.\s+/, ''));
          list.append(item);
          index += 1;
        }
        container.append(list);
        continue;
      }

      const paragraphLines = [];
      while (index < lines.length && lines[index].trim() && !/^(#{1,4}\s|[-*]\s|\d+\.\s|>|```)/.test(lines[index])) {
        paragraphLines.push(lines[index].trim());
        index += 1;
      }
      const paragraph = document.createElement('p');
      renderInline(paragraph, paragraphLines.join(' '));
      container.append(paragraph);
    }
  }

  function renderInline(target, text) {
    const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)|\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g;
    let lastIndex = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      if (match.index > lastIndex) {
        target.append(document.createTextNode(text.slice(lastIndex, match.index)));
      }
      if (match[1]) {
        const code = document.createElement('code');
        code.textContent = match[1].slice(1, -1);
        target.append(code);
      } else if (match[2]) {
        const strong = document.createElement('strong');
        strong.textContent = match[2].slice(2, -2);
        target.append(strong);
      } else if (match[3]) {
        const em = document.createElement('em');
        em.textContent = match[3].slice(1, -1);
        target.append(em);
      } else if (match[4] && match[5]) {
        const link = document.createElement('a');
        link.href = match[5];
        link.target = '_blank';
        link.rel = 'noreferrer noopener';
        link.textContent = match[4];
        target.append(link);
      }
      lastIndex = pattern.lastIndex;
    }
    if (lastIndex < text.length) {
      target.append(document.createTextNode(text.slice(lastIndex)));
    }
  }

  function sectionTitle(text) {
    const title = document.createElement('h3');
    title.className = 'detail-section-title';
    title.textContent = text;
    return title;
  }

  function renderSection(titleText, nodes) {
    const section = document.createElement('section');
    section.className = 'detail-section';
    section.append(sectionTitle(titleText));
    for (const node of nodes) section.append(node);
    return section;
  }
}

// ---------- helpers ----------

async function apiJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: localeHeaders({ 'Content-Type': 'application/json', ...(options.headers || {}) })
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const message = payload?.error || t('hot.requestFailed', { status: response.status });
    const error = new Error(message);
    error.code = payload?.code || null;
    throw error;
  }
  return payload;
}

function formatCount(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (value < 1000) return String(value);
  if (value < 1_000_000) return `${trimZero((value / 1000).toFixed(1))}k`;
  return `${trimZero((value / 1_000_000).toFixed(1))}M`;
}

function formatStars(entry) {
  const stars = formatCount(entry.stars);
  return entry.starsCapturedAt ? t('hot.meta.starsCaptured', { stars, date: entry.starsCapturedAt }) : stars;
}

function trimZero(text) {
  return text.endsWith('.0') ? text.slice(0, -2) : text;
}

function formatClock(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString(getIntlLocale(), { hour12: false });
}

function clampDays(raw) {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return 14;
  return Math.min(90, Math.max(1, parsed));
}

function firstGlyph(text) {
  const clean = String(text || '').trim();
  return clean ? [...clean][0].toUpperCase() : '?';
}

/** 固定调色板：随机色相会撞出橄榄绿一类的脏色，这里按 key 哈希取一组。 */
const COVER_PALETTE = [
  ['#2f70fd', '#08122c'],
  ['#1f9d8f', '#06302c'],
  ['#7a5cf0', '#241a4d'],
  ['#e0623f', '#3d1508'],
  ['#2b8a5f', '#08281a'],
  ['#c94a7a', '#3a0f24'],
  ['#3f6fd8', '#101f3f'],
  ['#8a6a2f', '#2a1d06'],
  ['#4aa3c7', '#072430'],
  ['#6d4fa8', '#1d1430']
];

/** Deterministic gradient: the same key always gets the same cover colours. */
function gradientFor(key) {
  let hash = 0;
  for (const char of String(key || '')) {
    hash = (hash * 31 + char.codePointAt(0)) % 100_003;
  }
  return COVER_PALETTE[hash % COVER_PALETTE.length];
}

export { formatCount, formatClock, gradientFor };
