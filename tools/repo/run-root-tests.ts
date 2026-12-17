import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createVitest } from 'vitest/node';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

// Vitest CLI filters match substrings and can silently ignore one typo in a
// batch. Select the actual discovered specs before giving any of them to Vitest.
export function focusTests<T extends { moduleId: string; project: { name: string } }>(
  specs: readonly T[],
  files: readonly string[],
): T[] {
  if (!files.length) throw new Error('test:focus needs at least one repo-relative test file');
  const missing = new Set(files);
  const selected = specs.filter((spec) => {
    const file = relative(repoRoot, spec.moduleId).split(sep).join('/');
    if (!files.includes(file)) return false;
    missing.delete(file);
    if (spec.project.name === 'www') {
      throw new Error(
        'www tests require vp run --no-cache site:build followed by the www test task',
      );
    }
    return true;
  });
  if (missing.size) {
    throw new Error(
      'Unknown Node test path(s): ' +
        [...missing].join(', ') +
        '. Use exact repo-relative paths. Element browser mode requires browser:test.',
    );
  }
  return selected;
}

if (import.meta.main) {
  const vitest = await createVitest('test', {
    root: repoRoot,
    watch: false,
    browser: { headless: true },
  });
  try {
    const specs = (await vitest.globTestSpecifications()).filter(
      ({ project }) => !project.isBrowserEnabled(),
    );
    const selected = focusTests(specs, process.argv.slice(2));
    await vitest.standalone();
    await vitest.runTestSpecifications(selected);
  } finally {
    await vitest.close();
  }
}
