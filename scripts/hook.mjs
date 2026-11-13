import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatAnchorsForInjection,
  hookStateFile,
  loadCombinedAnchors,
  readJsonSafe,
  registerSession,
  sanitizeId,
  writeJsonAtomic,
} from './store.mjs';

const TAIL_BYTES = 131072; // 128 KB

function envNumber(name, fallback) {
  const val = Number(process.env[name]);
  return Number.isFinite(val) && val > 0 ? val : fallback;
}

export function readTranscriptTail(transcriptPath, lastSeenStepIndex = -1) {
  const result = {
    latestTotalTokens: 0,
    latestStepIndex: -1,
    compactionStepSeen: false,
  };
  if (!transcriptPath) return result;

  let fd;
  try {
    const stat = fs.statSync(transcriptPath);
    if (!stat.isFile() || stat.size === 0) return result;

    const readSize = Math.min(stat.size, TAIL_BYTES);
    const startPos = stat.size - readSize;
    const buf = Buffer.allocUnsafe(readSize);
    fd = fs.openSync(transcriptPath, 'r');
    const bytesRead = fs.readSync(fd, buf, 0, readSize, startPos);
    const text = buf.toString('utf8', 0, bytesRead);

    const lines = text.split(/\r?\n/);
    if (startPos > 0 && lines.length > 0) {
      // Drop potentially partial first line when reading from an offset
      lines.shift();
    }

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }

      const stepIdx = typeof entry.step_index === 'number' ? entry.step_index : -1;
      if (stepIdx > result.latestStepIndex) {
        result.latestStepIndex = stepIdx;
      }

      if (stepIdx > lastSeenStepIndex && typeof entry.type === 'string') {
        if (/COMPACT|SUMMAR|COMPRESS|CHECKPOINT/i.test(entry.type)) {
          result.compactionStepSeen = true;
        }
      }

      if (entry.type === 'PLANNER_RESPONSE') {
        const inTok = Number(entry.input_tokens || 0);
        const cacheTok = Number(entry.cache_read_tokens || 0);
        const total = inTok + cacheTok;
        if (total > 0) {
          result.latestTotalTokens = total;
        }
      }
    }
  } catch {
    return result;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error
      }
    }
  }

  return result;
}

function makeSystemMessageStep(text) {
  return {
    systemMessage: {
      systemMessage: text,
    },
  };
}

export function processHookEvent(eventName, payload = {}) {
  const conversationId = sanitizeId(payload.conversationId || 'default');
  const workspacePaths = Array.isArray(payload.workspacePaths) ? payload.workspacePaths : [];
  const transcriptPath = payload.transcriptPath || '';
  const artifactDirectoryPath = payload.artifactDirectoryPath || '';

  if (payload.conversationId) {
    registerSession({
      conversationId,
      workspacePaths,
      artifactDirectoryPath,
      transcriptPath,
    });
  }

  if (eventName === 'Stop') {
    return {};
  }

  const statePath = hookStateFile(conversationId);
  const state = readJsonSafe(statePath, {
    sessionStartInjected: false,
    lastTokens: 0,
    maxTokensSeen: 0,
    lastStepCount: 0,
    lastSeenStepIndex: -1,
    lastReminderAtTokens: 0,
    compactionCount: 0,
  });

  const maxChars = envNumber('CONTEXT_ANCHOR_MAX_INJECT_CHARS', 14000);
  const combined = loadCombinedAnchors({
    sessionId: conversationId,
    workspacePaths,
  });
  const totalAnchors = combined.sessionAnchors.length + combined.workspaceAnchors.length;

  if (eventName === 'SessionStart') {
    state.sessionStartInjected = true;
    writeJsonAtomic(statePath, state);

    const injectSteps = [];
    if (combined.workspaceAnchors.length > 0) {
      const formatted = formatAnchorsForInjection({
        sessionAnchors: [],
        workspaceAnchors: combined.workspaceAnchors,
        maxChars,
        header: `[Context Anchor Active] session_id=${conversationId}\nRestoring workspace-scoped context anchors:`,
      });
      injectSteps.push(makeSystemMessageStep(formatted.text));
    } else {
      injectSteps.push(
        makeSystemMessageStep(
          `[Context Anchor Active] session_id=${conversationId}. Use \`pin_context\` / \`replace_session_anchors\` to preserve critical decisions, constraints, and state across context compression.`
        )
      );
    }
    return { injectSteps };
  }

  if (eventName === 'PreInvocation') {
    const nudgeStartTokens = envNumber('CONTEXT_ANCHOR_NUDGE_START_TOKENS', 80000);
    const nudgeIntervalTokens = envNumber('CONTEXT_ANCHOR_NUDGE_INTERVAL_TOKENS', 40000);
    const dropRatio = Number(process.env.CONTEXT_ANCHOR_DROP_RATIO) || 0.65;

    const tail = readTranscriptTail(transcriptPath, state.lastSeenStepIndex);
    const currentTokens = tail.latestTotalTokens;
    const initialNumSteps =
      typeof payload.initialNumSteps === 'number' ? payload.initialNumSteps : state.lastStepCount;

    const compactionByTokenDrop =
      state.lastTokens >= 20000 &&
      currentTokens > 0 &&
      currentTokens <= state.lastTokens * dropRatio &&
      state.lastTokens - currentTokens >= 10000;

    const compactionByStepDrop =
      state.lastStepCount > 0 && initialNumSteps > 0 && initialNumSteps < state.lastStepCount;

    const compactionDetected =
      compactionByTokenDrop || compactionByStepDrop || tail.compactionStepSeen;

    const injectSteps = [];

    if (compactionDetected) {
      state.compactionCount = Number(state.compactionCount || 0) + 1;
      state.sessionStartInjected = true;
      state.lastReminderAtTokens = currentTokens;

      if (totalAnchors > 0) {
        const reason = compactionByTokenDrop
          ? `prompt tokens dropped ${state.lastTokens} -> ${currentTokens}`
          : compactionByStepDrop
            ? `step count reset ${state.lastStepCount} -> ${initialNumSteps}`
            : 'compaction step detected';
        const formatted = formatAnchorsForInjection({
          sessionAnchors: combined.sessionAnchors,
          workspaceAnchors: combined.workspaceAnchors,
          maxChars,
          header: `[Context Anchor | Compaction #${state.compactionCount} Recovery] (${reason}; session_id=${conversationId})\nThe following agent-curated context anchors were preserved before compression:`,
        });
        injectSteps.push(makeSystemMessageStep(formatted.text));
      } else {
        injectSteps.push(
          makeSystemMessageStep(
            `[Context Anchor | Compaction #${state.compactionCount} Detected] Context was compressed (session_id=${conversationId}), and no anchors were pinned yet. Pin critical constraints and decisions with \`pin_context\` so future compactions preserve them.`
          )
        );
      }
    } else if (!state.sessionStartInjected) {
      state.sessionStartInjected = true;
      if (totalAnchors > 0) {
        const formatted = formatAnchorsForInjection({
          sessionAnchors: combined.sessionAnchors,
          workspaceAnchors: combined.workspaceAnchors,
          maxChars,
          header: `[Context Anchor Active] session_id=${conversationId}\nActive context anchors:`,
        });
        injectSteps.push(makeSystemMessageStep(formatted.text));
      } else {
        injectSteps.push(
          makeSystemMessageStep(
            `[Context Anchor Active] session_id=${conversationId}. Use \`pin_context\` / \`replace_session_anchors\` to preserve critical decisions, constraints, and state across context compression.`
          )
        );
      }
    } else if (
      currentTokens >= nudgeStartTokens &&
      (state.lastReminderAtTokens === 0 ||
        currentTokens - state.lastReminderAtTokens >= nudgeIntervalTokens)
    ) {
      state.lastReminderAtTokens = currentTokens;
      const approxK = Math.round(currentTokens / 1000);
      injectSteps.push(
        makeSystemMessageStep(
          `[Context Anchor | ~${approxK}k tokens] Context is growing and may be auto-compressed soon (session_id=${conversationId}, current anchors=${totalAnchors}). Review what must NOT be lost (user constraints, architecture decisions, exact file paths/symbols, rejected approaches, next steps) and call \`pin_context\` or \`replace_session_anchors\` to curate your survival context.`
        )
      );
    }

    if (currentTokens > 0) {
      state.lastTokens = currentTokens;
      if (currentTokens > (state.maxTokensSeen || 0)) {
        state.maxTokensSeen = currentTokens;
      }
    }
    if (initialNumSteps > 0) {
      state.lastStepCount = initialNumSteps;
    }
    if (tail.latestStepIndex > (state.lastSeenStepIndex ?? -1)) {
      state.lastSeenStepIndex = tail.latestStepIndex;
    }

    writeJsonAtomic(statePath, state);
    return injectSteps.length > 0 ? { injectSteps } : {};
  }

  return {};
}

async function runCli() {
  const eventName = process.argv[2] || 'PreInvocation';
  let raw = '';
  try {
    raw = fs.readFileSync(0, 'utf8');
  } catch {
    raw = '';
  }

  let payload = {};
  if (raw.trim()) {
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = {};
    }
  }

  try {
    const out = processHookEvent(eventName, payload);
    process.stdout.write(JSON.stringify(out));
  } catch (err) {
    process.stderr.write(`[context-anchor hook error] ${err?.message || String(err)}\n`);
    process.stdout.write('{}');
  }
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  runCli();
}
