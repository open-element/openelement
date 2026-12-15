import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export async function expectAccessible(page: Page, subject: string, selector?: string) {
  const builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']);
  if (selector) builder.include(selector);
  const { violations } = await builder.analyze();
  const report = violations.map(({ id, impact, nodes, help }) => ({
    id,
    impact,
    nodes: nodes.slice(0, 4).map((node) => node.target.join(' ')),
    help,
  }));
  expect(
    violations,
    `axe found WCAG A/AA violations on ${subject}:\n${JSON.stringify(report, null, 1)}`,
  ).toEqual([]);
}
