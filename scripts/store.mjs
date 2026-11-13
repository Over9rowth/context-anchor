import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const VALID_PRIORITIES = ['critical', 'high', 'normal'];
export const VALID_CATEGORIES = ['decision', 'constraint', 'state', 'file_map', 'pitfall', 'task'];
export const VALID_SCOPES = ['session', 'workspace'];

const PRIORITY_RANK = { critical: 0, high: 1, normal: 2 };
const MAX_CONVERSATION_ENTRIES = 100;

export function resolveDataDir() {
  const override = process.env.CONTEXT_ANCHOR_DATA_DIR;
  if (override && !override.includes('${')) {
    return path.resolve(override);
  }
  const pluginData = process.env.PLUGIN_DATA;
  if (pluginData && !pluginData.includes('${')) {
    return path.resolve(pluginData);
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin-data', 'context-anchor');
}

export function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function normalizeWorkspacePath(p) {
  if (!p || typeof p !== 'string') return '';
  let resolved = path.resolve(p).replace(/\\/g, '/').replace(/\/+$/, '');
  if (process.platform === 'win32') {
    resolved = resolved.toLowerCase();
  }
  return resolved;
}

export function workspaceKey(workspacePaths) {
  const list = Array.isArray(workspacePaths)
    ? workspacePaths
    : workspacePaths
      ? [workspacePaths]
      : [];
  const first = list.map(normalizeWorkspacePath).find(Boolean);
  if (!first) return 'global';
  const digest = crypto.createHash('sha256').update(first).digest('hex').slice(0, 16);
  return `ws_${digest}`;
}

export function sanitizeId(raw) {
  if (!raw || typeof raw !== 'string') return 'default';
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned || 'default';
}

export function readJsonSafe(filePath, fallback) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  const payload = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmpPath, payload, 'utf8');

  let lastErr = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      fs.renameSync(tmpPath, filePath);
      return;
    } catch (err) {
      lastErr = err;
      if (err && (err.code === 'EPERM' || err.code === 'EBUSY')) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15 * (attempt + 1));
        continue;
      }
      break;
    }
  }
  try {
    fs.copyFileSync(tmpPath, filePath);
    fs.unlinkSync(tmpPath);
  } catch {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure
    }
    if (lastErr) throw lastErr;
  }
}

function activeSessionsFile(dataDir = resolveDataDir()) {
  return path.join(dataDir, 'active-sessions.json');
}

function sessionAnchorsFile(sessionId, dataDir = resolveDataDir()) {
  return path.join(dataDir, 'sessions', `${sanitizeId(sessionId)}.json`);
}

function workspaceAnchorsFile(wsKey, dataDir = resolveDataDir()) {
  return path.join(dataDir, 'workspaces', `${sanitizeId(wsKey)}.json`);
}

export function hookStateFile(sessionId, dataDir = resolveDataDir()) {
  return path.join(dataDir, 'hook-state', `${sanitizeId(sessionId)}.json`);
}

export function registerSession({
  conversationId,
  workspacePaths = [],
  artifactDirectoryPath = '',
  transcriptPath = '',
}) {
  if (!conversationId) return;
  const dataDir = resolveDataDir();
  const file = activeSessionsFile(dataDir);
  const registry = readJsonSafe(file, {
    lastConversationId: '',
    lastUpdatedAt: '',
    byWorkspace: {},
    conversations: {},
  });

  const now = new Date().toISOString();
  const sid = sanitizeId(conversationId);
  registry.lastConversationId = sid;
  registry.lastUpdatedAt = now;
  registry.byWorkspace = registry.byWorkspace || {};
  registry.conversations = registry.conversations || {};

  const normPaths = (Array.isArray(workspacePaths) ? workspacePaths : [workspacePaths])
    .map(normalizeWorkspacePath)
    .filter(Boolean);

  for (const wp of normPaths) {
    registry.byWorkspace[wp] = sid;
  }

  registry.conversations[sid] = {
    workspacePaths: Array.isArray(workspacePaths) ? workspacePaths : [],
    artifactDirectoryPath,
    transcriptPath,
    updatedAt: now,
  };

  const entries = Object.entries(registry.conversations);
  if (entries.length > MAX_CONVERSATION_ENTRIES) {
    entries.sort((a, b) => String(b[1]?.updatedAt || '').localeCompare(String(a[1]?.updatedAt || '')));
    registry.conversations = Object.fromEntries(entries.slice(0, MAX_CONVERSATION_ENTRIES));
  }

  writeJsonAtomic(file, registry);
}

export function resolveSessionContext({ sessionId, workspacePath } = {}) {
  const dataDir = resolveDataDir();
  const registry = readJsonSafe(activeSessionsFile(dataDir), {
    lastConversationId: '',
    byWorkspace: {},
    conversations: {},
  });

  let resolvedSid = sessionId ? sanitizeId(sessionId) : '';
  const normWs = normalizeWorkspacePath(workspacePath || '');

  if (!resolvedSid && normWs && registry.byWorkspace?.[normWs]) {
    resolvedSid = sanitizeId(registry.byWorkspace[normWs]);
  }
  if (!resolvedSid) {
    const cwdNorm = normalizeWorkspacePath(process.cwd());
    if (cwdNorm && registry.byWorkspace?.[cwdNorm]) {
      resolvedSid = sanitizeId(registry.byWorkspace[cwdNorm]);
    }
  }
  if (!resolvedSid && registry.lastConversationId) {
    resolvedSid = sanitizeId(registry.lastConversationId);
  }
  if (!resolvedSid) {
    resolvedSid = 'default';
  }

  const convMeta = registry.conversations?.[resolvedSid];
  const resolvedWorkspacePaths = workspacePath
    ? [workspacePath]
    : Array.isArray(convMeta?.workspacePaths) && convMeta.workspacePaths.length > 0
      ? convMeta.workspacePaths
      : [];

  return {
    sessionId: resolvedSid,
    workspacePaths: resolvedWorkspacePaths,
    wsKey: workspaceKey(resolvedWorkspacePaths),
  };
}

function emptyStore(extra = {}) {
  return {
    version: 0,
    updatedAt: new Date().toISOString(),
    anchors: [],
    ...extra,
  };
}

export function loadAnchorStore({ scope, sessionId, wsKey }) {
  const dataDir = resolveDataDir();
  const file =
    scope === 'workspace'
      ? workspaceAnchorsFile(wsKey || 'global', dataDir)
      : sessionAnchorsFile(sessionId || 'default', dataDir);
  const store = readJsonSafe(file, emptyStore());
  if (!Array.isArray(store.anchors)) store.anchors = [];
  return { file, store };
}

function makeAnchorId() {
  return `ca_${crypto.randomBytes(4).toString('hex')}`;
}

export function normalizePriority(p) {
  return VALID_PRIORITIES.includes(p) ? p : 'high';
}

export function normalizeCategory(c) {
  return VALID_CATEGORIES.includes(c) ? c : 'state';
}

export function pinAnchor({
  scope = 'session',
  sessionId,
  workspacePath,
  title,
  content,
  priority = 'high',
  category = 'state',
  anchorId,
  supersedesTitle,
}) {
  const targetScope = VALID_SCOPES.includes(scope) ? scope : 'session';
  const ctx = resolveSessionContext({ sessionId, workspacePath });
  const { file, store } = loadAnchorStore({
    scope: targetScope,
    sessionId: ctx.sessionId,
    wsKey: ctx.wsKey,
  });

  const cleanTitle = String(title || '').trim();
  const cleanContent = String(content || '').trim();
  if (!cleanTitle) throw new Error('title is required');
  if (!cleanContent) throw new Error('content is required');

  const normPriority = normalizePriority(priority);
  const normCategory = normalizeCategory(category);
  const now = new Date().toISOString();

  let idx = -1;
  if (anchorId) {
    idx = store.anchors.findIndex((a) => a.id === anchorId);
  }
  if (idx === -1 && supersedesTitle) {
    const target = String(supersedesTitle).trim().toLowerCase();
    idx = store.anchors.findIndex((a) => a.title.trim().toLowerCase() === target);
  }
  if (idx === -1) {
    const titleLower = cleanTitle.toLowerCase();
    idx = store.anchors.findIndex(
      (a) => a.title.trim().toLowerCase() === titleLower && a.category === normCategory
    );
  }

  let saved;
  let action;
  if (idx >= 0) {
    const prev = store.anchors[idx];
    saved = {
      ...prev,
      title: cleanTitle,
      content: cleanContent,
      priority: normPriority,
      category: normCategory,
      updatedAt: now,
    };
    store.anchors[idx] = saved;
    action = 'updated';
  } else {
    saved = {
      id: anchorId || makeAnchorId(),
      title: cleanTitle,
      content: cleanContent,
      priority: normPriority,
      category: normCategory,
      createdAt: now,
      updatedAt: now,
    };
    store.anchors.push(saved);
    action = 'created';
  }

  store.version = Number(store.version || 0) + 1;
  store.updatedAt = now;
  if (targetScope === 'workspace' && ctx.workspacePaths[0]) {
    store.workspacePath = ctx.workspacePaths[0];
  }
  writeJsonAtomic(file, store);

  return {
    action,
    scope: targetScope,
    sessionId: ctx.sessionId,
    wsKey: ctx.wsKey,
    anchor: saved,
    totalInScope: store.anchors.length,
    version: store.version,
  };
}

export function unpinAnchor({
  scope = 'all',
  sessionId,
  workspacePath,
  anchorId,
  title,
  clearAll = false,
}) {
  const ctx = resolveSessionContext({ sessionId, workspacePath });
  const scopes = scope === 'all' ? ['session', 'workspace'] : [VALID_SCOPES.includes(scope) ? scope : 'session'];
  const removed = [];
  const titleLower = title ? String(title).trim().toLowerCase() : '';

  for (const s of scopes) {
    const { file, store } = loadAnchorStore({
      scope: s,
      sessionId: ctx.sessionId,
      wsKey: ctx.wsKey,
    });
    if (store.anchors.length === 0) continue;

    const kept = [];
    for (const item of store.anchors) {
      const match =
        clearAll ||
        (anchorId && item.id === anchorId) ||
        (titleLower && item.title.trim().toLowerCase() === titleLower);
      if (match) {
        removed.push({ ...item, scope: s });
      } else {
        kept.push(item);
      }
    }

    if (kept.length !== store.anchors.length) {
      store.anchors = kept;
      store.version = Number(store.version || 0) + 1;
      store.updatedAt = new Date().toISOString();
      writeJsonAtomic(file, store);
    }
  }

  return {
    sessionId: ctx.sessionId,
    removedCount: removed.length,
    removed,
  };
}

export function replaceSessionAnchors({ sessionId, workspacePath, anchors }) {
  if (!Array.isArray(anchors)) {
    throw new Error('anchors must be an array');
  }
  const ctx = resolveSessionContext({ sessionId, workspacePath });
  const { file, store } = loadAnchorStore({
    scope: 'session',
    sessionId: ctx.sessionId,
    wsKey: ctx.wsKey,
  });

  const prevByTitle = new Map();
  for (const old of store.anchors) {
    prevByTitle.set(old.title.trim().toLowerCase(), old);
  }

  const now = new Date().toISOString();
  const nextAnchors = [];
  for (const raw of anchors) {
    const cleanTitle = String(raw?.title || '').trim();
    const cleanContent = String(raw?.content || '').trim();
    if (!cleanTitle || !cleanContent) continue;
    const prev = prevByTitle.get(cleanTitle.toLowerCase());
    nextAnchors.push({
      id: raw?.id || prev?.id || makeAnchorId(),
      title: cleanTitle,
      content: cleanContent,
      priority: normalizePriority(raw?.priority),
      category: normalizeCategory(raw?.category),
      createdAt: prev?.createdAt || now,
      updatedAt: now,
    });
  }

  store.anchors = nextAnchors;
  store.version = Number(store.version || 0) + 1;
  store.updatedAt = now;
  writeJsonAtomic(file, store);

  return {
    sessionId: ctx.sessionId,
    count: nextAnchors.length,
    version: store.version,
    anchors: nextAnchors,
  };
}

export function loadCombinedAnchors({ sessionId, workspacePaths } = {}) {
  const primaryWs = Array.isArray(workspacePaths) ? workspacePaths[0] : workspacePaths;
  const ctx = resolveSessionContext({ sessionId, workspacePath: primaryWs });
  const wsKey = workspacePaths ? workspaceKey(workspacePaths) : ctx.wsKey;

  const sessionStore = loadAnchorStore({
    scope: 'session',
    sessionId: ctx.sessionId,
    wsKey,
  }).store;

  const wsStore = loadAnchorStore({
    scope: 'workspace',
    sessionId: ctx.sessionId,
    wsKey,
  }).store;

  const sessionAnchors = sessionStore.anchors.map((a) => ({ ...a, scope: 'session' }));
  const workspaceAnchors = wsStore.anchors.map((a) => ({ ...a, scope: 'workspace' }));

  return {
    sessionId: ctx.sessionId,
    wsKey,
    sessionVersion: Number(sessionStore.version || 0),
    workspaceVersion: Number(wsStore.version || 0),
    sessionAnchors,
    workspaceAnchors,
  };
}

export function sortAnchors(anchors) {
  return [...anchors].sort((a, b) => {
    const pDiff = (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
    if (pDiff !== 0) return pDiff;
    if (a.scope !== b.scope) return a.scope === 'session' ? -1 : 1;
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });
}

export function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 3.5);
}

export function formatAnchorsForInjection({
  sessionAnchors = [],
  workspaceAnchors = [],
  maxChars = 14000,
  header = '',
}) {
  const combined = sortAnchors([...sessionAnchors, ...workspaceAnchors]);
  if (combined.length === 0) {
    return { text: '', includedCount: 0, omittedCount: 0, totalCount: 0 };
  }

  const lines = [];
  if (header) {
    lines.push(header.trim(), '');
  }

  let usedChars = lines.join('\n').length;
  let includedCount = 0;
  let omittedCount = 0;

  for (const item of combined) {
    const block = [
      `### [${String(item.priority || 'high').toUpperCase()}][${item.scope}][${item.category}] ${item.title} (id: ${item.id})`,
      item.content,
      '',
    ].join('\n');

    if (usedChars + block.length <= maxChars || (includedCount === 0 && item.priority === 'critical')) {
      if (usedChars + block.length > maxChars && includedCount === 0) {
        const avail = Math.max(200, maxChars - usedChars - 40);
        lines.push(block.slice(0, avail) + '\n...[truncated due to budget]\n');
      } else {
        lines.push(block);
      }
      usedChars += block.length;
      includedCount += 1;
    } else {
      omittedCount += 1;
    }
  }

  if (omittedCount > 0) {
    lines.push(
      `> (+${omittedCount} lower-priority anchor(s) omitted by injection budget; call \`list_pinned_context\` to inspect all.)`
    );
  }

  return {
    text: lines.join('\n').trim(),
    includedCount,
    omittedCount,
    totalCount: combined.length,
  };
}
