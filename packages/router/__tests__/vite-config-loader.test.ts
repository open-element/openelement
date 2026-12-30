import { expect, test } from 'vitest';
import { defaultViteConfigLoader, selectConfigLoader } from '../src/internal/vite-config-loader.ts';

test('selectConfigLoader falls back to the bundled loader when TypeScript stripping is unavailable', () => {
  expect(selectConfigLoader(false)).toBe('bundle');
  expect(selectConfigLoader(undefined)).toBe('bundle');
  expect(selectConfigLoader(null)).toBe('bundle');
  expect(selectConfigLoader('')).toBe('bundle');
});

test('selectConfigLoader keeps the native loader when the runtime strips or transforms TypeScript', () => {
  expect(selectConfigLoader('strip')).toBe('native');
  expect(selectConfigLoader('transform')).toBe('native');
});

test('defaultViteConfigLoader mirrors the runtime process.features.typescript value', () => {
  const features = (process as unknown as { features?: { typescript?: unknown } }).features;
  expect(defaultViteConfigLoader()).toBe(selectConfigLoader(features?.typescript));
});
