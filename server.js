import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  disableSkill,
  ensureSourceFolders,
  getState
} from './lib/skillStore.js';
import { syncClaudeSkills, unlinkClaudeSkill, unlinkClaudeSkills } from './lib/claudeStore.js';
import { executeCollectionEnablement } from './lib/collectionEnablement.js';
import { resolveRoots } from './lib/roots.js';
import { readVersion } from './lib/version.js';
import { enableProjectSkill } from './lib/projectActions.js';
import { buildCollectionEnablePlan } from './lib/enablePlan.js';
import { updateSkillMetadata } from './lib/skillMetadata.js';
import { normalizeEnablementScope, requiresProjectPath } from './lib/enablementScope.js';
import { isExistingDirectory } from './lib/projectPath.js';
import { createSourceInstaller } from './lib/catalog.js';
import { createHotApi } from './lib/hot/hotApi.js';
import { createHotProvider } from './lib/hot/hotProvider.js';
import { createHotRoutes, sendJson as sendHotJson, statusForError } from './lib/hot/hotHttp.js';
import { createMetadataLoader } from './lib/hot/hotMetadata.js';
import { createSnapshotStore } from './lib/hot/snapshotStore.js';
import { msg, resolveRequestLocale, runWithLocale } from './lib/i18n.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 代码根 = server.js 所在目录；原件库根由 SKILLCADDY_ROOT 指定，或按代码根推导。
const roots = resolveRoots({ codeRoot: __dirname });
const rootDir = roots.libraryRoot;
const publicDir = path.join(roots.codeRoot, 'public');
const catalogDir = path.join(roots.codeRoot, 'catalog');
const port = Number(process.env.PORT || 4173);
const MAX_EXISTENCE_PATHS = 20;
// 热门快照是用户缓存，不属于原件库，也不随 library image / sync 走。
const hotCacheDir = process.env.SKILLCADDY_CACHE_DIR
  ? path.resolve(process.env.SKILLCADDY_CACHE_DIR)
  : path.join(homedir(), '.skillcaddy', 'cache', 'hot');

await ensureSourceFolders(roots);
const appInfo = await readVersion(roots);
const appVersion = appInfo?.version || 'dev';

const hotSnapshots = createSnapshotStore({ dir: hotCacheDir });
const hotProvider = createHotProvider({
  catalogDir,
  snapshots: hotSnapshots,
  userAgent: `skillcaddy/${appVersion}`
});
const hotApi = createHotApi({
  libraryRoot: rootDir,
  catalogDir,
  provider: hotProvider,
  installer: createSourceInstaller({ libraryRoot: rootDir }),
  metadata: createMetadataLoader({ catalogDir })
});
const hotRoutes = createHotRoutes({ api: hotApi, catalogDir, port });

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

// 每个请求在自己的语言上下文里执行：lib 层的 msg() 据此返回中文或英文。
const server = http.createServer((req, res) => runWithLocale(resolveRequestLocale(req.headers), () => handleRequest(req, res)));

async function handleRequest(req, res) {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host}`);

    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/catalog-assets/')) {
      await handleApi(req, res, url);
      return;
    }

    await serveStatic(res, url.pathname);
  } catch (error) {
    sendJson(res, 500, { error: error.message || 'Internal server error' });
  }
}

server.listen(port, '127.0.0.1', () => {
  console.log(`Skillcaddy: http://127.0.0.1:${port}`);
});

async function handleApi(req, res, url) {
  // 热门接口自带路由、跨站守卫和状态码映射，放在前面以便复用同一套错误处理。
  if (url.pathname.startsWith('/api/hot') || url.pathname.startsWith('/catalog-assets/')) {
    try {
      if (await hotRoutes(req, res, url)) return;
    } catch (error) {
      sendHotJson(res, statusForError(error), {
        error: error.message || 'Request failed',
        code: error.code || null
      });
      return;
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/version') {
    sendJson(res, 200, appInfo);
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/projects/exists') {
    // 只回答历史里那些路径还在不在，用于剔除已经被移动/删除的项目。
    const paths = [...new Set(url.searchParams.getAll('path'))].filter(Boolean).slice(0, MAX_EXISTENCE_PATHS);
    const existing = {};
    await Promise.all(paths.map(async (projectPath) => {
      existing[projectPath] = await isExistingDirectory(projectPath);
    }));
    sendJson(res, 200, { existing });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/state') {
    const projectPath = url.searchParams.get('projectPath') || rootDir;
    sendJson(res, 200, await getState(roots, projectPath));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/enable') {
    const body = await readJson(req);
    const scope = requireApiScope(body);
    requireProjectForScope(body, scope);
    sendJson(res, 200, await enableProjectSkill(roots, {
      scope,
      ...(requiresProjectPath(scope) ? { projectPath: body.projectPath } : {}),
      skillPath: body.skillPath,
      alias: body.alias
    }));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/enable-plan') {
    const body = await readJson(req);
    const scope = requireApiScope(body);
    requireProjectForScope(body, scope);
    const state = await getState(roots, body.projectPath || rootDir);
    sendJson(res, 200, buildCollectionEnablePlan(
      state,
      Array.isArray(body.skillIds) ? body.skillIds : [],
      { scope }
    ));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/enable-collection') {
    const body = await readJson(req);
    const scope = requireApiScope(body);
    requireProjectForScope(body, scope);
    sendJson(res, 200, await executeCollectionEnablement(roots, {
      scope,
      ...(body.projectPath ? { projectPath: body.projectPath } : {}),
      skillIds: body.skillIds
    }));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/skill-metadata') {
    const body = await readJson(req);
    sendJson(res, 200, await updateSkillMetadata(roots, body));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/disable') {
    const body = await readJson(req);
    const scope = requireApiScope(body);
    requireProjectForScope(body, scope);
    sendJson(res, 200, await disableSkill({
      scope,
      roots,
      ...(requiresProjectPath(scope) ? { projectPath: body.projectPath } : {}),
      alias: body.alias
    }));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/sync-claude') {
    const body = await readJson(req);
    sendJson(res, 200, await syncClaudeSkills(body.projectPath));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/unlink-claude') {
    const body = await readJson(req);
    sendJson(res, 200, await unlinkClaudeSkills(body.projectPath));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/unlink-claude-skill') {
    const body = await readJson(req);
    sendJson(res, 200, await unlinkClaudeSkill(body));
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
}

async function serveStatic(res, pathname) {
  const requestPath = pathname === '/' ? '/index.html' : pathname;
  const normalized = path.normalize(requestPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(publicDir, normalized);

  if (!filePath.startsWith(publicDir)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  try {
    const file = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': mimeTypes[path.extname(filePath)] || 'application/octet-stream'
    });
    res.end(file);
  } catch {
    sendJson(res, 404, { error: 'Not found' });
  }
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }

  if (chunks.length === 0) {
    return {};
  }

  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function requireApiScope(body) {
  if (!body || !Object.hasOwn(body, 'scope')) {
    throw new Error(msg('scope.required'));
  }
  return normalizeEnablementScope(body.scope);
}

function requireProjectForScope(body, scope) {
  if (requiresProjectPath(scope) && (!body.projectPath || typeof body.projectPath !== 'string')) {
    throw new Error(msg('scope.projectPathRequired'));
  }
}
