// Repository-private source shared with the Create CLI; the published Create
// package is bin-only and exposes no library entry point.
import { createInstallCommand } from '../../packages/create/src/install-command.ts';
import { readFileSync } from 'node:fs';

/** The authored display of the quickstart sequence. */
export const QUICKSTART_SOURCE = 'www/content/docs/guide/getting-started.md';

/** The one install-command spelling every documented sequence starts with. */
export const QUICKSTART_INSTALL_COMMAND = createInstallCommand('my-app');

/**
 * The command steps inside a markdown document's first ```bash fence, with the
 * install placeholder resolved to the canonical command. Exported for the gate:
 * it compares both locales' fences and the prose count against this list.
 */
export function quickstartCommands(markdown: string, source: string): string[] {
  const fence = /```bash\n([\s\S]*?)```/u.exec(markdown);
  if (!fence) {
    throw new Error(
      `content quickstart: ${source} carries no bash fence — the documented ` +
        'quickstart sequence cannot be read.',
    );
  }
  const commands = fence[1]!
    .split('\n')
    .map((line) =>
      line.trim() === '{{INSTALL_COMMAND}}' ? QUICKSTART_INSTALL_COMMAND : line.trim(),
    )
    .filter((line) => line !== '');
  if (commands.length === 0) {
    throw new Error(`content quickstart: ${source}'s bash fence is empty.`);
  }
  if (commands[0] !== QUICKSTART_INSTALL_COMMAND) {
    throw new Error(
      `content quickstart: ${source}'s first command is '${commands[0]}', not the ` +
        `create CLI's canonical '${QUICKSTART_INSTALL_COMMAND}' — use ` +
        '{{INSTALL_COMMAND}} so the sequence cannot drift from the CLI.',
    );
  }
  return commands;
}

export function quickstartCommandCount(): number {
  const source = new URL('../content/docs/guide/getting-started.md', import.meta.url);
  return quickstartCommands(readFileSync(source, 'utf8'), QUICKSTART_SOURCE).length;
}
