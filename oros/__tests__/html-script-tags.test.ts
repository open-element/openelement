import { expect, test } from 'vitest';
import { inlineScriptTags, scriptTags } from './html-script-tags.ts';

test('scriptTags follows HTML parsing rules for casing, spacing, attributes and raw text', () => {
  expect(scriptTags('<script SRC="/x.js"></script>')).toEqual([{ src: '/x.js', text: '' }]);
  expect(scriptTags('<script src="/preference.js"></script>')).toEqual([
    { src: '/preference.js', text: '' },
  ]);
  // An unclosed script swallows the remaining input as raw text.
  expect(scriptTags('<script>alert(1)')).toEqual([{ src: undefined, text: 'alert(1)' }]);
  // A space before the end-tag bracket is still a valid end tag.
  expect(scriptTags('<script>alert(1)</script >')).toEqual([{ src: undefined, text: 'alert(1)' }]);
  // `src=` inside an attribute value must not be mistaken for a src attribute.
  expect(scriptTags('<script data-x="src=">alert(1)</script>')).toEqual([
    { src: undefined, text: 'alert(1)' },
  ]);
  // A script with a src attribute and an executable body is inline-bodied.
  expect(
    inlineScriptTags('<script src="/x.js"></script><script src="/y.js">inline()</script>'),
  ).toEqual([{ src: '/y.js', text: 'inline()' }]);
  // Scripts inside inert template content are still found; comments are not.
  expect(scriptTags('<template><script>alert(1)</script></template>')).toEqual([
    { src: undefined, text: 'alert(1)' },
  ]);
  expect(inlineScriptTags('<!-- <script>alert(1)</script> -->')).toEqual([]);
  expect(inlineScriptTags('<div><script src="/a.js"></script></div>')).toEqual([]);
});
