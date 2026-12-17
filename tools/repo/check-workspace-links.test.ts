import { expect, test } from 'vitest';
import {
  findWorkspaceShadowFailures,
  type NodeModulesEntry,
  checkSelectors,
  type WorkspaceMember,
} from './check-workspace-links.ts';

const members: WorkspaceMember[] = [
  { name: '@openelement/router', dir: 'packages/router' },
  { name: '@openelement/element', dir: 'packages/element' },
];

function entry(name: string, overrides: Partial<NodeModulesEntry> = {}): NodeModulesEntry {
  return { path: name, kind: 'missing', ...overrides };
}

test('workspace shadow check accepts absent and correctly linked members', () => {
  expect(findWorkspaceShadowFailures(members, [])).toEqual([]);
  expect(
    findWorkspaceShadowFailures(members, [
      entry('@openelement/router', { kind: 'missing' }),
      entry('@openelement/element', {
        kind: 'symlink',
        target: 'packages/element',
      }),
    ]),
  ).toEqual([]);
});

test('workspace shadow check fails on a real directory or file at the member path', () => {
  const [directory] = findWorkspaceShadowFailures(members, [
    entry('@openelement/router', { kind: 'directory' }),
  ]);
  expect(directory).toContain('node_modules/@openelement/router is a real directory');
  expect(directory).toContain('packages/router');
  // The message must carry the fix, not just the complaint.
  expect(directory).toContain('rm -rf node_modules/@openelement/router');

  const [file] = findWorkspaceShadowFailures(members, [
    entry('@openelement/router', { kind: 'file' }),
  ]);
  expect(file).toContain('is a real file');
});

test('workspace shadow check fails on links that leave the member or dangle', () => {
  const [outside] = findWorkspaceShadowFailures(members, [
    entry('@openelement/router', { kind: 'symlink', target: 'custom-dist/router' }),
  ]);
  expect(outside).toContain('outside the workspace member packages/router');

  const [dangling] = findWorkspaceShadowFailures(members, [
    entry('@openelement/router', { kind: 'symlink' }),
  ]);
  expect(dangling).toContain('dangling symlink');
});

test('workspace selectors must run a declared task or fail on no match', () => {
  const tasks = new Map([['@oe/site', { build: 'oros build' }]]);
  const check = (line: string) => checkSelectors(line, tasks);
  const vp = 'node_modules/.bin/vp run --fail-if-no-match --filter ';
  expect(check(vp + '@oe/site build -- hash#arg # comment')).toEqual([]);
  expect(check('pnpm exec vp run -F @oe/site build')).toHaveLength(1);
  expect(check(vp + '@oe/site missing && ' + vp + 'typo build')).toHaveLength(2);
  expect(check(vp + '@oe/site')).toHaveLength(1);
  expect(check('vp run --fail-if-no-match @oe/site#build')).toHaveLength(1);
  expect(check(vp + '"@oe/fixture-$fixture" build')).toEqual([]);
  expect(check('vp run test # vp run @oe/site#build')).toEqual([]);
});
