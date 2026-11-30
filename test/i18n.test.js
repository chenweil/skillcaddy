import { mkdir, realpath, symlink } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_LOCALE,
  currentLocale,
  interpolate,
  msg,
  msgFor,
  normalizeLocale,
  resolveRequestLocale,
  runWithLocale
} from '../lib/i18n.js';
import en from '../lib/locales/en.js';
import zh from '../lib/locales/zh.js';
import { computeRanking, parseWindow } from '../lib/hot/hotRanking.js';
import { CATEGORIES, categoryLabel } from '../lib/hot/hotMetadata.js';
import { createHotRoutes, sendJson, statusForError } from '../lib/hot/hotHttp.js';
import { requirePath } from '../lib/projectPath.js';
import { ensureSourceFolders, getState } from '../lib/skillStore.js';

async function makeTempDir(prefix) {
  const dir = path.join(tmpdir(), `${prefix}${Date.now()}-${Math.random().toString(16).slice(2, 8)}`);
  await mkdir(dir, { recursive: true });
  return realpath(dir);
}

function placeholders(template) {
  return [...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

test('zh and en dictionaries share keys and placeholders', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort());
  for (const key of Object.keys(zh)) {
    assert.deepEqual(placeholders(en[key]), placeholders(zh[key]), `placeholder mismatch for ${key}`);
  }
});

test('interpolate fills known placeholders and leaves unknown ones untouched', () => {
  assert.equal(interpolate('{a} and {b}', { a: 1 }), '1 and {b}');
  assert.equal(msgFor('en', 'hot.window.custom', { days: 14 }), 'Last 14 days');
});

test('lookup falls back from the locale to zh and then to the key', () => {
  assert.equal(msgFor('en', 'hot.window.7d'), '7 days');
  assert.equal(msgFor('fr', 'hot.window.7d'), '7 天');
  assert.equal(msgFor('en', 'no.such.key'), 'no.such.key');
});

test('normalizeLocale maps language tags onto supported locales', () => {
  assert.equal(normalizeLocale('zh'), 'zh');
  assert.equal(normalizeLocale('zh-CN'), 'zh');
  assert.equal(normalizeLocale('ZH-Hans'), 'zh');
  assert.equal(normalizeLocale('en-US'), 'en');
  assert.equal(normalizeLocale('en_GB'), 'en');
  assert.equal(normalizeLocale('fr-FR'), null);
  assert.equal(normalizeLocale(undefined), null);
});

test('resolveRequestLocale prefers the explicit header over Accept-Language', () => {
  assert.equal(resolveRequestLocale({ 'x-skillcaddy-locale': 'en', 'accept-language': 'zh-CN,zh;q=0.9' }), 'en');
  assert.equal(resolveRequestLocale({ 'x-skillcaddy-locale': 'xx', 'accept-language': 'fr-FR,en;q=0.8,zh;q=0.5' }), 'en');
  assert.equal(resolveRequestLocale({ 'accept-language': 'zh-TW,en;q=0.5' }), 'zh');
  assert.equal(resolveRequestLocale({}), DEFAULT_LOCALE);
});

test('outside a request the default locale applies', () => {
  assert.equal(currentLocale(), 'zh');
  assert.equal(msg('hot.window.all'), '全部');
});

test('runWithLocale keeps concurrent async tasks isolated', async () => {
  const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
  const task = (locale) => runWithLocale(locale, async () => {
    await pause();
    const first = msg('hot.window.24h');
    await pause();
    return [first, msg('hot.window.24h'), currentLocale()];
  });

  const [zhResult, enResult] = await Promise.all([task('zh'), task('en')]);
  assert.deepEqual(zhResult, ['24 小时', '24 小时', 'zh']);
  assert.deepEqual(enResult, ['24 hours', '24 hours', 'en']);
});

test('hot window labels, notes and categories follow the request locale', () => {
  runWithLocale('en', () => {
    assert.equal(parseWindow('custom', '14').label, 'Last 14 days');
    const { window } = computeRanking({ requested: '24h', pages: { hot: null, trending: null, home: null } });
    assert.equal(window.label, '24 hours');
    assert.equal(window.note, 'No data yet');
    assert.equal(categoryLabel('design'), 'Design & video');
    assert.equal({ ...CATEGORIES[0] }.label, 'Engineering');
  });
  assert.equal(categoryLabel('design'), '设计与视频');
});

test('projectPath validation errors are localized', () => {
  runWithLocale('en', () => {
    assert.throws(() => requirePath('', 'projectPath'), /^Error: projectPath must not be empty$/);
  });
  assert.throws(() => requirePath('', 'projectPath'), /projectPath 不能为空/);
});

test('state advice titles are localized inside a request', async () => {
  const root = await makeTempDir('i18n-root-');
  const project = await makeTempDir('i18n-project-');
  await ensureSourceFolders(root);
  const skillsDir = path.join(project, '.agents', 'skills');
  await mkdir(skillsDir, { recursive: true });
  await symlink(path.join(root, 'personal', 'missing'), path.join(skillsDir, 'ghost'), 'dir');

  const english = await runWithLocale('en', () => getState(root, project));
  const chinese = await getState(root, project);
  const pick = (state) => state.advice.find((item) => item.type === 'project-broken-link');

  assert.equal(pick(english).title, 'Broken project skill link: ghost');
  assert.equal(pick(chinese).title, '项目 skill 断链：ghost');
});

test('hot HTTP errors use the locale sent by the client', async () => {
  const server = createServer((req, res) => runWithLocale(resolveRequestLocale(req.headers), async () => {
    try {
      const url = new URL(req.url, `http://127.0.0.1:${server.address().port}`);
      if (await routes(req, res, url)) return;
      res.writeHead(404).end();
    } catch (error) {
      sendJson(res, statusForError(error), { error: error.message, code: error.code || null });
    }
  }));

  let routes;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  routes = createHotRoutes({ api: {}, catalogDir: tmpdir(), port });
  const post = (locale) => fetch(`http://127.0.0.1:${port}/api/hot/install`, {
    method: 'POST',
    headers: { 'content-type': 'text/plain', 'x-skillcaddy-locale': locale },
    body: 'source=x'
  });

  try {
    const english = await post('en');
    assert.equal(english.status, 400);
    assert.equal((await english.json()).error, 'Request body must be application/json');

    const chinese = await post('zh');
    assert.equal((await chinese.json()).error, '请求体必须是 application/json');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
