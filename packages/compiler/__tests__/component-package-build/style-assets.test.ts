import { afterEach, expect, test } from 'vitest';
import { buildComponentPackage, COMPONENT_PACKAGE_BUILD_DIAGNOSTIC } from '../../src/package.ts';
import {
  cleanupLibraries,
  createLibrary,
  defaultLibraryFiles,
  expectBuildError,
  readStaged,
  stagedExists,
  withFile,
} from './testlib.ts';

afterEach(cleanupLibraries);

test('keeps portable references, comments and ordinary strings byte-for-byte', () => {
  const sheet = String.raw`@\69 mport /* comment */ "https://example.com/theme.css" layer(theme);
@import URL(//cdn.example.com/colors.css) supports(display: grid) print;
/* @import './ignored.css'; url('./ignored.svg') */
.leaf {
  content: "url('./ignored.svg')";
  filter: \75 rl(\23 mask);
  cursor: url();
  list-style-image: url(/public/icon.svg);
  background-image: url( data:image/svg+xml,%3Csvg%3E%3C/svg%3E );
  mask-image: image-set("https://example.com/1.svg" type("image/svg+xml"), URL("https://example.com/2.svg") 2x);
}`;
  const library = createLibrary(withFile(defaultLibraryFiles(), 'src/leaf.css', sheet));
  const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
  expect(readStaged(built.packageRoot, 'styles/leaf.css')).toBe(sheet);
});

test.each([
  ['@import "./theme.css" layer(theme) supports(display: grid);', './theme.css'],
  [String.raw`@\69 mPoRt /* comment */ "\2e /theme.css" print;`, './theme.css'],
  ['@import URL(../theme.css);', '../theme.css'],
  ['.leaf { background-image: url("./icon.svg#shape"); }', './icon.svg#shape'],
  [String.raw`.leaf { background-image: \75 rl(./logo\ mark.svg); }`, './logo mark.svg'],
  [String.raw`.leaf { background-image: U\52 L("\2e /icon.svg"); }`, './icon.svg'],
  ['.leaf { background-image: url(file:///tmp/icon.svg); }', 'file:///tmp/icon.svg'],
  ['.leaf { background-image: url(https:icon.svg); }', 'https:icon.svg'],
  ['.leaf { background-image: image-set("./icon.svg" type("image/svg+xml")); }', './icon.svg'],
  ['.leaf { background-image: src("./icon.svg"); }', './icon.svg'],
  ['.leaf { background-image: src(var(--image-url)); }', 'literal URL'],
])('refuses an unsupported dependency in %s before publishing', (sheet, resource) => {
  const library = createLibrary(withFile(defaultLibraryFiles(), 'src/leaf.css', sheet));
  const error = expectBuildError(
    () => buildComponentPackage({ root: library.root, outDir: library.outDir() }),
    COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STYLE_INVALID,
  );
  expect(error.file).toBe('src/leaf.css');
  expect(error.message).toContain(resource);
  expect(stagedExists(library.root, 'dist-package')).toBe(false);
});

test('emits both aliases for a shared nested sheet', () => {
  const files = defaultLibraryFiles().map((file) =>
    file.path.endsWith('.tsx')
      ? { ...file, content: `import './common/shared.css';\n${file.content}` }
      : file,
  );
  const library = createLibrary([...files, { path: 'src/common/shared.css', content: 'p {}' }]);
  const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
  expect(built.packageJson['exports']).toMatchObject({
    './common/shared.css': './styles/common/shared.css',
    './styles/common/shared.css': './styles/common/shared.css',
  });
  expect(built.files.filter((file) => file === 'styles/common/shared.css')).toHaveLength(1);
});

test('refuses an authored CSS alias that shadows another sheet’s published path', () => {
  const files = defaultLibraryFiles().map((file) =>
    file.path === 'src/leaf.tsx'
      ? { ...file, content: `import './styles/leaf.css';\n${file.content}` }
      : file,
  );
  const library = createLibrary([...files, { path: 'src/styles/leaf.css', content: 'p {}' }]);
  const error = expectBuildError(
    () => buildComponentPackage({ root: library.root, outDir: library.outDir() }),
    COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STYLE_INVALID,
  );
  expect(error.message).toContain('"./styles/leaf.css"');
  expect(error.message).toContain('"./styles/styles/leaf.css"');
  expect(stagedExists(library.root, 'dist-package')).toBe(false);
});

test('refuses a CSS alias that shadows a component export', () => {
  const files = defaultLibraryFiles().map((file) =>
    file.path === 'package.json'
      ? {
          ...file,
          content: file.content
            .replace('"./leaf":', '"./leaf.css":')
            .replace('src/leaf.tsx', 'src/leaf.css.tsx'),
        }
      : file.path === 'src/leaf.tsx'
        ? { ...file, path: 'src/leaf.css.tsx' }
        : file,
  );
  const library = createLibrary(files);
  const error = expectBuildError(
    () => buildComponentPackage({ root: library.root, outDir: library.outDir() }),
    COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STYLE_INVALID,
  );
  expect(error.message).toContain('"./leaf.css"');
  expect(error.message).toContain('"./dist/leaf.css.js"');
});
