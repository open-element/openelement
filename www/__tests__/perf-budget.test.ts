import { describe, expect, it } from 'vitest';
import { compareSample, median } from '../e2e/perf-budget-math.ts';

describe('performance budget samples', () => {
  it('accepts zero and enforces the local CLS ceiling', () => {
    expect(compareSample('/', 'cls', 0, 0, 0.35)).toBeNull();
    expect(compareSample('/', 'cls', 0, 0.101, 0.35)).toContain('ceiling');
  });
  it('diagnoses absent samples and detects nonzero regressions', () => {
    expect(compareSample('/', 'loadMs', 100, undefined, 0.35)).toContain('missing');
    expect(compareSample('/', 'loadMs', 100, 136, 0.35)).toContain('+36%');
    expect(compareSample('/', 'loadMs', 100, 135, 0.35)).toBeNull();
    expect(() => median([])).toThrow('Missing declared performance sample');
  });
});
