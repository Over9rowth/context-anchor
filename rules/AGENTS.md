# Context Anchor Policy

The `context-anchor` plugin is active. Use its MCP tools (`pin_context`, `unpin_context`, `list_pinned_context`, `get_pinned_context`, `replace_session_anchors`) so you—not a blind summarizer—choose which critical context survives context compression.

## When to Proactively Pin Context

Call `pin_context` (or `replace_session_anchors` to consolidate) whenever:
1. **Explicit constraints or preferences**: User rules, output formats, forbidden edits, or hard environment limits are established.
2. **Key decisions & root causes**: An architectural choice is locked in, or a tricky bug root cause / rejected dead-end is discovered (preserving rejected paths prevents repeating failed work after compaction).
3. **Multi-step state & exact pointers**: Active plan progress, remaining tasks, exact file paths, symbol names, or command/test targets that must stay exact.
4. **Pre-compression nudge**: `[Context Anchor | ~XXk tokens]` warns that context is growing—audit and curate your anchors before auto-compaction runs.

## How to Keep Anchors High-Signal

- **Pin conclusions and pointers, not raw dumps**: Summarize invariants, file paths (`path/to/file.ts#L10-L40`), and symbol names rather than pasting large files or terminal logs.
- **Assign priority carefully**: Use `critical` only for non-negotiable constraints/state that must never be dropped; use `high` for active task context; use `normal` for reference notes.
- **Prune stale items**: Call `unpin_context` (or `replace_session_anchors`) when subtasks finish or decisions are superseded.
- **Pass `session_id` when visible**: Use the `session_id` shown in `[Context Anchor Active]` so parallel sessions stay isolated; use `scope: "workspace"` only for durable project-wide facts.

## Post-Compression Recovery

- Lifecycle hooks automatically re-inject your pinned anchors (`[Context Anchor | Compaction #N Recovery]`) when compaction occurs or context drops.
- Immediately after `[Context Anchor | Compaction #N Recovery]` is injected, start your reply with a concise recap of the restored core context (key constraints, locked decisions, exact file/symbol pointers, and active next step) so the user can confirm continuity before continuing.
- If you notice conversation history looks summarized or incomplete and anchors were not just injected, call `get_pinned_context` immediately and briefly confirm the core context before continuing.
- Note on `/compact`: Antigravity does not allow agents or plugins to trigger UI slash commands automatically; after curating anchors via `/context-anchor`, prompt the user to run `/compact` when ready to compress.
