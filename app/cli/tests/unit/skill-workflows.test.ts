import { readFileSync } from 'node:fs';
import { formatMessage } from '@optique/core/message';
import { parse } from '@optique/core/parser';
import { describe, expect, it } from 'vitest';
import { bareFundCommand, fundSelectorCommandParser, fundUsdcAppCommandParserWithOptions, parser } from '../../src/cli.js';

const skill = 'skills/fast/SKILL.md';

// Read literal arguments only. Never evaluate shell code or import the CLI entrypoint.
function checkCommand(command: string): string | undefined {
  const argv: string[] = [];
  // Keep quoted paths (including spaces and #) together, also after --flag=.
  const words = /(--[\w-]+=)?(?:"([^"]*)"|'([^']*)')|\S+/g;
  for (const [word, prefix, double, single] of command.matchAll(words)) {
    if (word.startsWith('#')) break;
    const quoted = double ?? single;
    if (quoted !== undefined) argv.push((prefix ?? '') + quoted);
    else if (/['"\\`$|&;]/.test(word)) return 'Expected a simple command with literal arguments';
    else argv.push(word);
  }

  // main.ts routes bare fund and fund usdc separately from their subcommands.
  const route = bareFundCommand(argv);
  const result =
    route === 'selector'
      ? parse(fundSelectorCommandParser, argv)
      : route === 'usdc-app'
        ? parse(fundUsdcAppCommandParserWithOptions, argv)
        : parse(parser, argv);
  return result.success ? undefined : formatMessage(result.error);
}

function workflowErrors(markdown: string): string[] {
  const errors: string[] = [];
  const lines = markdown.split('\n');
  let inWorkflows = false;
  let fence: string | undefined;
  let shell = false;
  let checked = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!fence) {
      // Exclude bootstrap scripts and the reference section's optional-argument notation.
      if (/^#{1,2}\s/.test(line)) inWorkflows = /^##\s+common\s+workflows(?:\s+#+)?$/i.test(line);
      const opening = /^(`{3,}|~{3,})\s*(\S*)/.exec(line);
      if (opening) {
        fence = opening[1];
        shell = /^(sh|bash|shell)$/i.test(opening[2]);
      }
      continue;
    }
    if (line.startsWith(fence) && /^(`+|~+)$/.test(line)) {
      fence = undefined;
      continue;
    }
    if (!inWorkflows || !shell) continue;

    const example = /^(?:\$\s+)?fast(?:\s+(.*))?$/.exec(line);
    if (!example) continue;
    checked++;
    const location = `${skill}:${i + 1}`;
    let command = example[1] ?? '';
    while (command.endsWith('\\') && i + 1 < lines.length) {
      command = command.slice(0, -1) + lines[++i].trimStart();
    }
    const error = checkCommand(command);
    if (error) errors.push(`${location} fast ${command} — ${error}`);
  }
  if (!checked) errors.push(`${skill} No fast commands found in Common Workflows shell blocks.`);
  return errors;
}

describe('Fast skill CLI workflows', () => {
  it('parses the documented examples without dispatching commands', () => {
    const markdown = readFileSync(new URL(`../../../../${skill}`, import.meta.url), 'utf8');
    expect(workflowErrors(markdown)).toEqual([]);
  });

  it('accepts formatting changes and both bare fund routes without checking prose or templates', () => {
    const markdown = [
      '##   Common workflows  ##',
      'fast not-a-command',
      '```text',
      'fast invalid',
      '```',
      '   ~~~ shell title="Examples"',
      '   $ fast network add dev \\',
      '     --config "sample #1.json"  # example',
      "   fast network add dev --config='my file.json'",
      '   fast fund --network mainnet',
      '   fast fund usdc --network mainnet',
      '   ~~~',
      '## Reference',
      '```sh',
      'fast send <address> <amount> [--token <TOKEN>]',
      '```',
    ].join('\r\n');
    expect(workflowErrors(markdown)).toEqual([]);
  });

  it('reports stale syntax in source order, including the old network add example', () => {
    const markdown = [
      '## Common Workflows',
      '````bash',
      'fast network add custom.json --name custom',
      'fast info history --unknown',
      '````',
      '   ~~~sh',
      '   fast network add custom',
      '   ~~~',
    ].join('\n');
    expect(workflowErrors(markdown)).toEqual([
      expect.stringContaining(`${skill}:3 fast network add custom.json --name custom`),
      expect.stringContaining(`${skill}:4 fast info history --unknown`),
      expect.stringContaining(`${skill}:7 fast network add custom`),
    ]);
  });

  it('reports unsupported shell operators', () => {
    expect(workflowErrors('## Common Workflows\n```sh\nfast info balance | cat\n```')).toEqual([expect.stringContaining('literal arguments')]);
  });

  it('fails if the workflow examples disappear', () => {
    expect(workflowErrors('## Common Workflows\n```sh\n# fast info balance\n```')).toEqual([expect.stringContaining('No fast commands')]);
  });
});
