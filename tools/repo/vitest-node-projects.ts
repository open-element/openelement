import { join } from 'node:path';

/** Open one Vitest context and select the repository's explicit Node projects. */
export async function openNodeTestProjects(root: string) {
  const { createVitest } = await import('vitest/node');
  const vitest = await createVitest('test', {
    root,
    config: join(root, 'vitest.config.ts'),
    watch: false,
    // Focus calls standalone() on this context. Browser projects are only
    // discovered here, so even a headed configuration must not open a page.
    browser: { headless: true },
  });
  try {
    const projects = vitest.projects
      .filter((project) => !project.isRootProject() && !project.isBrowserEnabled())
      .map(({ name }) => name);
    if (!projects.length || projects.some((name) => !name)) {
      throw new Error('vitest.config.ts: expected explicit, named Node test projects');
    }
    if (new Set(projects).size !== projects.length) {
      throw new Error('vitest.config.ts: duplicate Node test project names');
    }
    return { vitest, projects };
  } catch (error) {
    await vitest.close();
    throw error;
  }
}
