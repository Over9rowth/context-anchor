import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  VALID_CATEGORIES,
  VALID_PRIORITIES,
  VALID_SCOPES,
  estimateTokens,
  formatAnchorsForInjection,
  loadCombinedAnchors,
  pinAnchor,
  replaceSessionAnchors,
  sortAnchors,
  unpinAnchor,
} from './store.mjs';

const SERVER_INFO = {
  name: 'context-anchor',
  version: '1.1.0',
};

export const TOOLS = [
  {
    name: 'pin_context',
    description:
      'Pin or update an important piece of context chosen by the running agent so it survives Antigravity context compression. Keep items concise and high-signal (decisions, constraints, exact file/symbol pointers, bug root causes, rejected paths, or remaining plan).',
    inputSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Short, descriptive title for this context anchor.',
        },
        content: {
          type: 'string',
          description: 'Concise, high-signal facts, constraints, exact paths/symbols, or decisions to preserve.',
        },
        priority: {
          type: 'string',
          enum: VALID_PRIORITIES,
          description: 'critical = always retain first; high = important task context; normal = helpful reference.',
          default: 'high',
        },
        category: {
          type: 'string',
          enum: VALID_CATEGORIES,
          description: 'Semantic category of the preserved context.',
          default: 'state',
        },
        scope: {
          type: 'string',
          enum: VALID_SCOPES,
          description: 'session = current conversation only (default); workspace = persists across conversations in this workspace.',
          default: 'session',
        },
        anchor_id: {
          type: 'string',
          description: 'Optional existing anchor ID (e.g. ca_1a2b3c4d) to update in place.',
        },
        supersedes_title: {
          type: 'string',
          description: 'Optional previous anchor title to replace instead of creating a duplicate.',
        },
        session_id: {
          type: 'string',
          description: 'Optional conversation/session ID (auto-detected from active hook session if omitted).',
        },
        workspace_path: {
          type: 'string',
          description: 'Optional workspace root path for resolving workspace-scoped anchors.',
        },
      },
      required: ['title', 'content'],
    },
  },
  {
    name: 'unpin_context',
    description:
      'Remove obsolete, completed, or superseded context anchors so preserved context stays lean and accurate.',
    inputSchema: {
      type: 'object',
      properties: {
        anchor_id: {
          type: 'string',
          description: 'Exact anchor ID to remove.',
        },
        title: {
          type: 'string',
          description: 'Exact title (case-insensitive) of the anchor to remove.',
        },
        scope: {
          type: 'string',
          enum: ['session', 'workspace', 'all'],
          description: 'Scope to delete from (default: all).',
          default: 'all',
        },
        clear_all: {
          type: 'boolean',
          description: 'Set true to remove all anchors in the specified scope.',
          default: false,
        },
        session_id: {
          type: 'string',
          description: 'Optional conversation/session ID.',
        },
        workspace_path: {
          type: 'string',
          description: 'Optional workspace root path.',
        },
      },
    },
  },
  {
    name: 'list_pinned_context',
    description:
      'List all currently pinned context anchors (both session and workspace scopes) with their IDs, priorities, categories, and estimated token size.',
    inputSchema: {
      type: 'object',
      properties: {
        include_content: {
          type: 'boolean',
          description: 'Whether to include the full content of each anchor (default: true).',
          default: true,
        },
        session_id: {
          type: 'string',
          description: 'Optional conversation/session ID.',
        },
        workspace_path: {
          type: 'string',
          description: 'Optional workspace root path.',
        },
      },
    },
  },
  {
    name: 'get_pinned_context',
    description:
      'Retrieve the formatted survival bundle of all active pinned contexts. Call this immediately if conversation history appears summarized/compressed or when resuming work.',
    inputSchema: {
      type: 'object',
      properties: {
        max_chars: {
          type: 'number',
          description: 'Optional character budget cap (default: 14000).',
          default: 14000,
        },
        session_id: {
          type: 'string',
          description: 'Optional conversation/session ID.',
        },
        workspace_path: {
          type: 'string',
          description: 'Optional workspace root path.',
        },
      },
    },
  },
  {
    name: 'replace_session_anchors',
    description:
      'Atomically curate and replace the entire list of session-scoped anchors in one call. Ideal before context compression to merge, deduplicate, and prune stale items into a crisp survival kit.',
    inputSchema: {
      type: 'object',
      properties: {
        anchors: {
          type: 'array',
          description: 'Complete curated list of session anchors to keep.',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              content: { type: 'string' },
              priority: { type: 'string', enum: VALID_PRIORITIES },
              category: { type: 'string', enum: VALID_CATEGORIES },
            },
            required: ['title', 'content'],
          },
        },
        session_id: {
          type: 'string',
          description: 'Optional conversation/session ID.',
        },
        workspace_path: {
          type: 'string',
          description: 'Optional workspace root path.',
        },
      },
      required: ['anchors'],
    },
  },
];

function textResult(text, isError = false) {
  return {
    content: [{ type: 'text', text }],
    isError,
  };
}

export function executeTool(name, args = {}) {
  try {
    switch (name) {
      case 'pin_context': {
        const res = pinAnchor({
          scope: args.scope || 'session',
          sessionId: args.session_id,
          workspacePath: args.workspace_path,
          title: args.title,
          content: args.content,
          priority: args.priority || 'high',
          category: args.category || 'state',
          anchorId: args.anchor_id,
          supersedesTitle: args.supersedes_title,
        });
        const combined = loadCombinedAnchors({
          sessionId: res.sessionId,
          workspacePaths: args.workspace_path ? [args.workspace_path] : undefined,
        });
        const totalAnchors = combined.sessionAnchors.length + combined.workspaceAnchors.length;
        const formatted = formatAnchorsForInjection({
          sessionAnchors: combined.sessionAnchors,
          workspaceAnchors: combined.workspaceAnchors,
        });
        return textResult(
          JSON.stringify(
            {
              status: res.action,
              anchor_id: res.anchor.id,
              scope: res.scope,
              session_id: res.sessionId,
              priority: res.anchor.priority,
              category: res.anchor.category,
              total_anchors: totalAnchors,
              estimated_tokens: estimateTokens(formatted.text),
            },
            null,
            2
          )
        );
      }

      case 'unpin_context': {
        if (!args.clear_all && !args.anchor_id && !args.title) {
          return textResult('Provide anchor_id, title, or clear_all: true.', true);
        }
        const res = unpinAnchor({
          scope: args.scope || 'all',
          sessionId: args.session_id,
          workspacePath: args.workspace_path,
          anchorId: args.anchor_id,
          title: args.title,
          clearAll: Boolean(args.clear_all),
        });
        return textResult(
          JSON.stringify(
            {
              session_id: res.sessionId,
              removed_count: res.removedCount,
              removed_ids: res.removed.map((r) => ({ id: r.id, title: r.title, scope: r.scope })),
            },
            null,
            2
          )
        );
      }

      case 'list_pinned_context': {
        const includeContent = args.include_content !== false;
        const combined = loadCombinedAnchors({
          sessionId: args.session_id,
          workspacePaths: args.workspace_path ? [args.workspace_path] : undefined,
        });
        const all = sortAnchors([...combined.sessionAnchors, ...combined.workspaceAnchors]);
        const items = all.map((a) => {
          const entry = {
            id: a.id,
            scope: a.scope,
            priority: a.priority,
            category: a.category,
            title: a.title,
            estimated_tokens: estimateTokens(`${a.title}\n${a.content}`),
            updated_at: a.updatedAt,
          };
          if (includeContent) {
            entry.content = a.content;
          }
          return entry;
        });
        return textResult(
          JSON.stringify(
            {
              session_id: combined.sessionId,
              total_count: items.length,
              total_estimated_tokens: items.reduce((acc, it) => acc + it.estimated_tokens, 0),
              anchors: items,
            },
            null,
            2
          )
        );
      }

      case 'get_pinned_context': {
        const combined = loadCombinedAnchors({
          sessionId: args.session_id,
          workspacePaths: args.workspace_path ? [args.workspace_path] : undefined,
        });
        const maxChars =
          typeof args.max_chars === 'number' && args.max_chars > 200 ? args.max_chars : 14000;
        const formatted = formatAnchorsForInjection({
          sessionAnchors: combined.sessionAnchors,
          workspaceAnchors: combined.workspaceAnchors,
          maxChars,
          header: `[Context Anchor Bundle | session_id=${combined.sessionId}]`,
        });
        if (formatted.totalCount === 0) {
          return textResult(`No pinned context anchors found for session_id=${combined.sessionId}.`);
        }
        return textResult(formatted.text);
      }

      case 'replace_session_anchors': {
        const res = replaceSessionAnchors({
          sessionId: args.session_id,
          workspacePath: args.workspace_path,
          anchors: args.anchors,
        });
        const formatted = formatAnchorsForInjection({
          sessionAnchors: res.anchors.map((a) => ({ ...a, scope: 'session' })),
        });
        return textResult(
          JSON.stringify(
            {
              status: 'replaced',
              session_id: res.sessionId,
              count: res.count,
              version: res.version,
              estimated_tokens: estimateTokens(formatted.text),
              anchor_ids: res.anchors.map((a) => ({ id: a.id, title: a.title, priority: a.priority })),
            },
            null,
            2
          )
        );
      }

      default:
        return textResult(`Unknown tool: ${name}`, true);
    }
  } catch (err) {
    return textResult(`Tool execution error: ${err?.message || String(err)}`, true);
  }
}

export function handleJsonRpcMessage(msg) {
  if (!msg || typeof msg !== 'object') return null;

  const hasId = msg.id !== undefined && msg.id !== null;
  const method = msg.method;

  if (!hasId) {
    // Notifications do not receive JSON-RPC responses
    return null;
  }

  switch (method) {
    case 'initialize': {
      const clientProto = msg.params?.protocolVersion;
      return {
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion: typeof clientProto === 'string' && clientProto ? clientProto : '2024-11-05',
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: SERVER_INFO,
        },
      };
    }

    case 'ping':
      return { jsonrpc: '2.0', id: msg.id, result: {} };

    case 'tools/list':
      return { jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS } };

    case 'tools/call': {
      const toolName = msg.params?.name;
      const toolArgs = msg.params?.arguments || {};
      return {
        jsonrpc: '2.0',
        id: msg.id,
        result: executeTool(toolName, toolArgs),
      };
    }

    case 'resources/list':
      return { jsonrpc: '2.0', id: msg.id, result: { resources: [] } };

    case 'prompts/list':
      return { jsonrpc: '2.0', id: msg.id, result: { prompts: [] } };

    default:
      return {
        jsonrpc: '2.0',
        id: msg.id,
        error: {
          code: -32601,
          message: `Method not found: ${method}`,
        },
      };
  }
}

function startStdioServer() {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' },
        }) + '\n'
      );
      return;
    }

    const response = handleJsonRpcMessage(parsed);
    if (response) {
      process.stdout.write(JSON.stringify(response) + '\n');
    }
  });
}

function resolveRealPath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

const isMain =
  process.argv[1] &&
  resolveRealPath(process.argv[1]) === resolveRealPath(fileURLToPath(import.meta.url));

if (isMain) {
  startStdioServer();
}
