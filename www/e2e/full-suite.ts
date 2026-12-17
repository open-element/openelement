import type { FullConfig, FullResult, Reporter, Suite } from '@playwright/test/reporter';

/** The release gate requires all three engines, including every WebKit batch. */
export default class FullSuite implements Reporter {
  private suite?: Suite;

  onBegin(_config: FullConfig, suite: Suite) {
    this.suite = suite;
  }

  onEnd(result: FullResult) {
    const counts = new Map(['chromium', 'firefox', 'webkit'].map((name) => [name, 0]));
    const failures: string[] = [];
    let firstPass = 0;
    for (const project of this.suite?.suites ?? []) {
      const name = project.project()?.name;
      if (!name || !counts.has(name)) {
        failures.push(`Unexpected project: ${name}`);
        continue;
      }
      for (const test of project.allTests()) {
        const outcome = test.outcome();
        if (test.expectedStatus !== 'passed' || (outcome !== 'expected' && outcome !== 'flaky')) {
          failures.push(test.titlePath().join(' › '));
          continue;
        }
        if (outcome === 'expected') firstPass++;
        counts.set(name, counts.get(name)! + 1);
      }
    }
    for (const [name, count] of counts) {
      if (count < 200) failures.push(`${name}: only ${count} tests passed`);
    }
    if (firstPass < 600) failures.push(`Only ${firstPass} first-attempt passes`);
    if (failures.length) console.error(failures.join('\n'));
    return Promise.resolve({ status: failures.length ? ('failed' as const) : result.status });
  }
}
