import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runSubprocess(scriptPath, args, stdinText, envOverrides = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: PLUGIN_ROOT,
      env: { ...process.env, ...envOverrides },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
    if (stdinText !== undefined) {
      child.stdin.write(stdinText);
    }
    child.stdin.end();
  });
}

test('MCP server stdio JSON-RPC workflow: initialize, pin, list, update, replace, unpin', async () => {
  const dataDir = makeTempDir('ca-mcp-');
  const wsDir = makeTempDir('ca-ws-');

  try {
    const requests = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
      { jsonrpc: '2.0', method: 'notifications/initialized', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'pin_context',
          arguments: {
            session_id: 'conv-1',
            workspace_path: wsDir,
            title: 'User Constraint',
            content: 'Never mutate production DB directly.',
            priority: 'critical',
            category: 'constraint',
            scope: 'session',
          },
        },
      },
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'pin_context',
          arguments: {
            session_id: 'conv-1',
            workspace_path: wsDir,
            title: 'Repo Architecture',
            content: 'Auth logic lives in src/auth/session.ts#verifyToken.',
            priority: 'high',
            category: 'file_map',
            scope: 'workspace',
          },
        },
      },
      {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'pin_context',
          arguments: {
            session_id: 'conv-1',
            workspace_path: wsDir,
            title: 'User Constraint',
            content: 'Never mutate production DB directly; always generate migrations.',
            priority: 'critical',
            category: 'constraint',
            scope: 'session',
          },
        },
      },
      {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: {
          name: 'list_pinned_context',
          arguments: { session_id: 'conv-1', workspace_path: wsDir },
        },
      },
      {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: {
          name: 'get_pinned_context',
          arguments: { session_id: 'conv-1', workspace_path: wsDir },
        },
      },
      {
        jsonrpc: '2.0',
        id: 8,
        method: 'tools/call',
        params: {
          name: 'replace_session_anchors',
          arguments: {
            session_id: 'conv-1',
            workspace_path: wsDir,
            anchors: [
              {
                title: 'Consolidated State',
                content: 'Step 1 done; working on Step 2.',
                priority: 'critical',
                category: 'state',
              },
            ],
          },
        },
      },
      {
        jsonrpc: '2.0',
        id: 9,
        method: 'tools/call',
        params: {
          name: 'unpin_context',
          arguments: {
            session_id: 'conv-1',
            workspace_path: wsDir,
            title: 'Repo Architecture',
            scope: 'workspace',
          },
        },
      },
    ];

    const res = await runSubprocess(
      path.join(__dirname, 'mcp-server.mjs'),
      [],
      requests.map((r) => JSON.stringify(r)).join('\n') + '\n',
      { CONTEXT_ANCHOR_DATA_DIR: dataDir }
    );

    assert.equal(res.code, 0, res.stderr);
    const responses = res.stdout
      .trim()
      .split(/\r?\n/)
      .map((l) => JSON.parse(l));

    assert.equal(responses.length, 9);
    assert.equal(responses[0].result.protocolVersion, '2025-03-26');
    assert.equal(responses[1].result.tools.length, 5);

    const pin1 = JSON.parse(responses[2].result.content[0].text);
    assert.equal(pin1.status, 'created');

    const pinUpdate = JSON.parse(responses[4].result.content[0].text);
    assert.equal(pinUpdate.status, 'updated');
    assert.equal(pinUpdate.anchor_id, pin1.anchor_id);

    const list = JSON.parse(responses[5].result.content[0].text);
    assert.equal(list.total_count, 2);
    assert.equal(list.anchors[0].priority, 'critical');

    const bundle = responses[6].result.content[0].text;
    assert.match(bundle, /Never mutate production DB directly; always generate migrations\./);
    assert.match(bundle, /src\/auth\/session\.ts#verifyToken/);

    const replaced = JSON.parse(responses[7].result.content[0].text);
    assert.equal(replaced.count, 1);

    const unpinned = JSON.parse(responses[8].result.content[0].text);
    assert.equal(unpinned.removed_count, 1);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test('MCP server starts and responds to initialize when invoked via symlinked plugin path', async () => {
  const tempRoot = makeTempDir('ca-symlink-');
  const symlinkPluginDir = path.join(tempRoot, 'linked-plugin');
  fs.symlinkSync(PLUGIN_ROOT, symlinkPluginDir, 'dir');

  try {
    const symlinkScript = path.join(symlinkPluginDir, 'scripts', 'mcp-server.mjs');
    const res = await runSubprocess(
      symlinkScript,
      [],
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26' },
      }) + '\n',
      { CONTEXT_ANCHOR_DATA_DIR: tempRoot }
    );

    assert.equal(res.code, 0, res.stderr);
    assert.notEqual(res.stdout.trim(), '', 'Expected initialize JSON-RPC response, got EOF');
    const parsed = JSON.parse(res.stdout.trim());
    assert.equal(parsed.id, 1);
    assert.equal(parsed.result.protocolVersion, '2025-03-26');
    assert.equal(parsed.result.serverInfo.name, 'context-anchor');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Hooks lifecycle: SessionStart, PreInvocation nudge, compaction detection & recovery, Stop', async () => {
  const dataDir = makeTempDir('ca-hook-');
  const wsDir = makeTempDir('ca-hook-ws-');
  const transcriptFile = path.join(dataDir, 'transcript.jsonl');

  const env = {
    CONTEXT_ANCHOR_DATA_DIR: dataDir,
    CONTEXT_ANCHOR_NUDGE_START_TOKENS: '80000',
    CONTEXT_ANCHOR_NUDGE_INTERVAL_TOKENS: '40000',
  };

  try {
    const s1 = await runSubprocess(
      path.join(__dirname, 'hook.mjs'),
      ['SessionStart'],
      JSON.stringify({
        conversationId: 'conv-hook-1',
        workspacePaths: [wsDir],
        transcriptPath: transcriptFile,
      }),
      env
    );
    assert.equal(s1.code, 0);
    const out1 = JSON.parse(s1.stdout);
    assert.equal(out1.injectSteps.length, 1);
    assert.match(out1.injectSteps[0].systemMessage.systemMessage, /session_id=conv-hook-1/);

    const mcpRes = await runSubprocess(
      path.join(__dirname, 'mcp-server.mjs'),
      [],
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'pin_context',
          arguments: {
            workspace_path: wsDir,
            title: 'Critical Invariant',
            content: 'Keep backwards compatibility on v1 endpoints.',
            priority: 'critical',
            category: 'constraint',
          },
        },
      }) + '\n',
      env
    );
    const mcpOut = JSON.parse(mcpRes.stdout.trim());
    const pinInfo = JSON.parse(mcpOut.result.content[0].text);
    assert.equal(pinInfo.session_id, 'conv-hook-1');

    fs.writeFileSync(
      transcriptFile,
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        input_tokens: 10000,
        cache_read_tokens: 20000,
      }) + '\n'
    );
    const p1 = await runSubprocess(
      path.join(__dirname, 'hook.mjs'),
      ['PreInvocation'],
      JSON.stringify({
        conversationId: 'conv-hook-1',
        workspacePaths: [wsDir],
        transcriptPath: transcriptFile,
        initialNumSteps: 4,
      }),
      env
    );
    assert.deepEqual(JSON.parse(p1.stdout), {});

    fs.appendFileSync(
      transcriptFile,
      JSON.stringify({
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        input_tokens: 15000,
        cache_read_tokens: 70000,
      }) + '\n'
    );
    const p2 = await runSubprocess(
      path.join(__dirname, 'hook.mjs'),
      ['PreInvocation'],
      JSON.stringify({
        conversationId: 'conv-hook-1',
        workspacePaths: [wsDir],
        transcriptPath: transcriptFile,
        initialNumSteps: 8,
      }),
      env
    );
    const outP2 = JSON.parse(p2.stdout);
    assert.equal(outP2.injectSteps.length, 1);
    assert.match(outP2.injectSteps[0].systemMessage.systemMessage, /~85k tokens/);

    fs.appendFileSync(
      transcriptFile,
      JSON.stringify({
        step_index: 3,
        type: 'PLANNER_RESPONSE',
        input_tokens: 15000,
        cache_read_tokens: 80000,
      }) + '\n'
    );
    const p3 = await runSubprocess(
      path.join(__dirname, 'hook.mjs'),
      ['PreInvocation'],
      JSON.stringify({
        conversationId: 'conv-hook-1',
        workspacePaths: [wsDir],
        transcriptPath: transcriptFile,
        initialNumSteps: 10,
      }),
      env
    );
    assert.deepEqual(JSON.parse(p3.stdout), {});

    fs.appendFileSync(
      transcriptFile,
      JSON.stringify({
        step_index: 4,
        type: 'PLANNER_RESPONSE',
        input_tokens: 12000,
        cache_read_tokens: 10000,
      }) + '\n'
    );
    const p4 = await runSubprocess(
      path.join(__dirname, 'hook.mjs'),
      ['PreInvocation'],
      JSON.stringify({
        conversationId: 'conv-hook-1',
        workspacePaths: [wsDir],
        transcriptPath: transcriptFile,
        initialNumSteps: 12,
      }),
      env
    );
    const outP4 = JSON.parse(p4.stdout);
    assert.equal(outP4.injectSteps.length, 1);
    const recoveredMsg = outP4.injectSteps[0].systemMessage.systemMessage;
    assert.match(recoveredMsg, /Compaction #1 Recovery/);
    assert.match(recoveredMsg, /Keep backwards compatibility on v1 endpoints\./);

    const stopOut = await runSubprocess(
      path.join(__dirname, 'hook.mjs'),
      ['Stop'],
      JSON.stringify({ conversationId: 'conv-hook-1', terminationReason: 'NO_TOOL_CALL' }),
      env
    );
    assert.deepEqual(JSON.parse(stopOut.stdout), {});
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test('CLI fallback works for pin, list, get, replace, and unpin', async () => {
  const dataDir = makeTempDir('ca-cli-');
  const env = { CONTEXT_ANCHOR_DATA_DIR: dataDir };
  const cliPath = path.join(__dirname, 'cli.mjs');

  try {
    const pinRes = await runSubprocess(
      cliPath,
      [
        'pin',
        '--session-id',
        'cli-sess',
        '--title',
        'CLI Anchor',
        '--content',
        'Use strict mode.',
        '--priority',
        'critical',
        '--category',
        'constraint',
      ],
      '',
      env
    );
    assert.equal(pinRes.code, 0, pinRes.stderr);
    assert.equal(JSON.parse(pinRes.stdout).status, 'created');

    const getRes = await runSubprocess(cliPath, ['get', '--session-id', 'cli-sess'], '', env);
    assert.equal(getRes.code, 0);
    assert.match(getRes.stdout, /Use strict mode\./);

    const replaceRes = await runSubprocess(
      cliPath,
      ['replace', '--session-id', 'cli-sess'],
      JSON.stringify([{ title: 'Curated', content: 'Final state', priority: 'high', category: 'state' }]),
      env
    );
    assert.equal(replaceRes.code, 0, replaceRes.stderr);
    assert.equal(JSON.parse(replaceRes.stdout).count, 1);

    const listRes = await runSubprocess(cliPath, ['list', '--session-id', 'cli-sess', '--compact'], '', env);
    assert.equal(listRes.code, 0);
    const parsedList = JSON.parse(listRes.stdout);
    assert.equal(parsedList.total_count, 1);
    assert.equal(parsedList.anchors[0].content, undefined);

    const unpinRes = await runSubprocess(
      cliPath,
      ['unpin', '--session-id', 'cli-sess', '--clear-all'],
      '',
      env
    );
    assert.equal(unpinRes.code, 0);
    assert.equal(JSON.parse(unpinRes.stdout).removed_count, 1);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Budget capping keeps critical anchors first and reports omitted count', async () => {
  const { formatAnchorsForInjection } = await import('./store.mjs');
  const sessionAnchors = [
    {
      id: 'ca_1',
      scope: 'session',
      priority: 'normal',
      category: 'state',
      title: 'Normal Note',
      content: 'B'.repeat(400),
      updatedAt: '2026-11-13T10:00:00Z',
    },
    {
      id: 'ca_2',
      scope: 'session',
      priority: 'critical',
      category: 'constraint',
      title: 'Critical Rule',
      content: 'A'.repeat(200),
      updatedAt: '2026-11-13T09:00:00Z',
    },
  ];
  const res = formatAnchorsForInjection({ sessionAnchors, maxChars: 420 });
  assert.equal(res.includedCount, 1);
  assert.equal(res.omittedCount, 1);
  assert.match(res.text, /Critical Rule/);
  assert.doesNotMatch(res.text, /Normal Note/);
  assert.match(res.text, /\+1 lower-priority anchor/);
});

test('CHECKPOINT compaction ignores stale pre-compaction tokens and includes recap directive by default', async () => {
  const dataDir = makeTempDir('ca-ckpt-');
  const wsDir = makeTempDir('ca-ckpt-ws-');
  const transcriptFile = path.join(dataDir, 'transcript.jsonl');

  const env = {
    CONTEXT_ANCHOR_DATA_DIR: dataDir,
    CONTEXT_ANCHOR_NUDGE_START_TOKENS: '80000',
    CONTEXT_ANCHOR_NUDGE_INTERVAL_TOKENS: '40000',
  };

  try {
    await runSubprocess(
      path.join(__dirname, 'mcp-server.mjs'),
      [],
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'pin_context',
          arguments: {
            session_id: 'conv-ckpt',
            workspace_path: wsDir,
            title: 'Core Rule',
            content: 'Always preserve exact file paths.',
            priority: 'critical',
            category: 'constraint',
          },
        },
      }) + '\n',
      env
    );

    fs.writeFileSync(
      transcriptFile,
      JSON.stringify({
        step_index: 10,
        type: 'PLANNER_RESPONSE',
        input_tokens: 3000,
        cache_read_tokens: 240000,
      }) + '\n'
    );

    const preCompact = await runSubprocess(
      path.join(__dirname, 'hook.mjs'),
      ['PreInvocation'],
      JSON.stringify({
        conversationId: 'conv-ckpt',
        workspacePaths: [wsDir],
        transcriptPath: transcriptFile,
        initialNumSteps: 11,
      }),
      env
    );
    assert.equal(JSON.parse(preCompact.stdout).injectSteps.length, 1);

    // Antigravity emits CHECKPOINT before any post-compaction PLANNER_RESPONSE exists
    fs.appendFileSync(
      transcriptFile,
      JSON.stringify({
        step_index: 12,
        type: 'CHECKPOINT',
        input_tokens: 2000,
        cache_read_tokens: 243000,
      }) + '\n'
    );

    const postCkpt1 = await runSubprocess(
      path.join(__dirname, 'hook.mjs'),
      ['PreInvocation'],
      JSON.stringify({
        conversationId: 'conv-ckpt',
        workspacePaths: [wsDir],
        transcriptPath: transcriptFile,
        initialNumSteps: 13,
      }),
      env
    );
    const out1 = JSON.parse(postCkpt1.stdout);
    assert.equal(out1.injectSteps.length, 1);
    const msg1 = out1.injectSteps[0].systemMessage.systemMessage;
    assert.match(msg1, /Compaction #1 Recovery/);
    assert.match(msg1, /Post-compaction recap instruction:/);
    assert.match(msg1, /Always preserve exact file paths\./);

    // An intra-turn tool call before PLANNER_RESPONSE still sees step 10 in tail -> must NOT nudge ~243k or re-trigger
    const intraTurn = await runSubprocess(
      path.join(__dirname, 'hook.mjs'),
      ['PreInvocation'],
      JSON.stringify({
        conversationId: 'conv-ckpt',
        workspacePaths: [wsDir],
        transcriptPath: transcriptFile,
        initialNumSteps: 14,
      }),
      env
    );
    assert.deepEqual(JSON.parse(intraTurn.stdout), {});

    // First post-compaction PLANNER_RESPONSE records low token count (23k)
    fs.appendFileSync(
      transcriptFile,
      JSON.stringify({
        step_index: 15,
        type: 'PLANNER_RESPONSE',
        input_tokens: 8000,
        cache_read_tokens: 15000,
      }) + '\n'
    );

    // Next turn must NOT treat 243k -> 23k as a second compaction!
    const nextTurn = await runSubprocess(
      path.join(__dirname, 'hook.mjs'),
      ['PreInvocation'],
      JSON.stringify({
        conversationId: 'conv-ckpt',
        workspacePaths: [wsDir],
        transcriptPath: transcriptFile,
        initialNumSteps: 16,
      }),
      env
    );
    assert.deepEqual(JSON.parse(nextTurn.stdout), {});

    // Verify CONTEXT_ANCHOR_POST_COMPACT_RECAP=false disables recap directive on a real 2nd compaction
    fs.appendFileSync(
      transcriptFile,
      JSON.stringify({
        step_index: 18,
        type: 'CHECKPOINT',
      }) + '\n'
    );
    const secondCompaction = await runSubprocess(
      path.join(__dirname, 'hook.mjs'),
      ['PreInvocation'],
      JSON.stringify({
        conversationId: 'conv-ckpt',
        workspacePaths: [wsDir],
        transcriptPath: transcriptFile,
        initialNumSteps: 19,
      }),
      { ...env, CONTEXT_ANCHOR_POST_COMPACT_RECAP: 'false' }
    );
    const out2 = JSON.parse(secondCompaction.stdout);
    assert.equal(out2.injectSteps.length, 1);
    const msg2 = out2.injectSteps[0].systemMessage.systemMessage;
    assert.match(msg2, /Compaction #2 Recovery/);
    assert.doesNotMatch(msg2, /Post-compaction recap instruction:/);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});
