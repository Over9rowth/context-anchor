---
name: context-anchor
description: >-
  Let the running agent actively inspect, select, consolidate, and prune critical
  context anchors so key decisions, constraints, file pointers, and task state
  survive Antigravity context compression. Use when the user invokes
  /context-anchor or asks to save, review, clean up, or restore important context.
---

# Context Anchor Workflow

Use this workflow when the user asks to preserve, inspect, consolidate, or restore important context—or before a long conversation triggers Antigravity's context compression.

## Procedure

1. **Inspect current anchors**:
   Call `list_pinned_context` (pass `session_id` if shown in `[Context Anchor Active]`).
   *(Fallback: if MCP tools are unavailable in a pre-existing session, run `node ../../scripts/cli.mjs list --session-id <id>` from this skill directory.)*
2. **Audit the active conversation** for high-value context that lossy compression typically drops:
   - User constraints, style rules, and acceptance criteria (`priority: "critical"`, `category: "constraint"`).
   - Locked architectural/design decisions and their rationale (`category: "decision"`).
   - Exact file paths, symbol names, schema/API contracts, and test commands (`category: "file_map"`).
   - Discovered bug root causes and **rejected approaches** so you do not retry dead ends (`category: "pitfall"`).
   - Current progress, remaining checklist items, and blockers (`category: "task"` or `"state"`).
3. **Curate concisely**:
   - Prefer `replace_session_anchors` if there are existing anchors to merge/deduplicate/prune, or `pin_context` for individual additions/updates.
   - Keep each anchor concise and factual—store conclusions and exact pointers, never raw file dumps or verbose logs.
   - Remove completed or superseded items with `unpin_context`.
   - Only use `scope: "workspace"` for long-lived project facts that should carry into future conversations in the same repo.
4. **Report & Prepare `/compact` Handoff**:
   Summarize what anchors were saved/updated/removed, their priorities, and the estimated token footprint.
   - Invite the user to run `/compact` now if they want to compress the conversation (note briefly that Antigravity slash commands are user-triggered UI actions and cannot be executed automatically by agents or plugins).
   - Let them know that once `/compact` completes, sending a short follow-up (such as `继续` or `回顾上下文`) will automatically restore the curated anchors and recap the core context.
5. **Post-Compaction Core Context Recap**:
   When the next turn after `/compact` starts with `[Context Anchor | Compaction #N Recovery]`, immediately provide a concise structured recap of the restored core anchors (constraints, key decisions, exact file pointers, and next steps) at the top of your reply before resuming work.
