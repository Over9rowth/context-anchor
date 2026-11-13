import fs from 'node:fs';
import { executeTool } from './mcp-server.mjs';

function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      positional.push(token);
      continue;
    }
    const eqIdx = token.indexOf('=');
    if (eqIdx > 2) {
      flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }
  return { command: positional[0] || 'help', flags };
}

function printUsage() {
  const usage = [
    'Usage: node ./scripts/cli.mjs <command> [options]',
    '',
    'Commands:',
    '  pin      --title "..." --content "..." [--priority critical|high|normal] [--category ...] [--scope session|workspace] [--session-id ID] [--workspace PATH]',
    '  list     [--session-id ID] [--workspace PATH] [--compact]',
    '  get      [--session-id ID] [--workspace PATH] [--max-chars 14000]',
    '  unpin    [--id ID | --title "..." | --clear-all] [--scope all|session|workspace] [--session-id ID] [--workspace PATH]',
    '  replace  [--session-id ID] [--workspace PATH]  (reads JSON array of anchors from stdin)',
  ].join('\n');
  process.stdout.write(usage + '\n');
}

function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  if (command === 'help' || command === '--help' || flags.help) {
    printUsage();
    return;
  }

  let toolName = '';
  let args = {
    session_id: flags['session-id'],
    workspace_path: flags.workspace,
  };

  switch (command) {
    case 'pin':
      toolName = 'pin_context';
      args = {
        ...args,
        title: flags.title,
        content: flags.content,
        priority: flags.priority,
        category: flags.category,
        scope: flags.scope,
        anchor_id: flags.id,
        supersedes_title: flags.supersedes,
      };
      break;
    case 'list':
      toolName = 'list_pinned_context';
      args.include_content = !flags.compact;
      break;
    case 'get':
      toolName = 'get_pinned_context';
      if (flags['max-chars']) args.max_chars = Number(flags['max-chars']);
      break;
    case 'unpin':
      toolName = 'unpin_context';
      args = {
        ...args,
        anchor_id: flags.id,
        title: flags.title,
        scope: flags.scope,
        clear_all: Boolean(flags['clear-all']),
      };
      break;
    case 'replace': {
      toolName = 'replace_session_anchors';
      const raw = fs.readFileSync(0, 'utf8').trim();
      args.anchors = raw ? JSON.parse(raw) : [];
      break;
    }
    default:
      printUsage();
      process.exitCode = 1;
      return;
  }

  const res = executeTool(toolName, args);
  const text = res.content?.map((c) => c.text).join('\n') || '';
  if (res.isError) {
    process.stderr.write(text + '\n');
    process.exitCode = 1;
  } else {
    process.stdout.write(text + '\n');
  }
}

main();
