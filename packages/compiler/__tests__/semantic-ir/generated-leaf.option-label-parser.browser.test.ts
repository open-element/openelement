/**
 * Three-engine parser regression for the accepted option-label boundary shapes.
 *
 * The generated claim relies on the parser keeping the text-boundary comment
 * markers in place. Direct text / dynamic text under `<option>`, option lists
 * under `<select>`/`<optgroup>` and row lists under `<tbody>` must parse the
 * same way in Chromium, Firefox and WebKit. Nested elements under `<option>`
 * are refused at compile time (see generated-leaf.text-boundary.test.ts), so
 * only cross-engine-stable shapes appear here.
 */
import { chromium, firefox, webkit, type BrowserType } from 'playwright';
import { beforeAll, expect, test } from 'vitest';
import { compileFixture, ssr } from './testlib/m08-browser-harness.ts';

const FILE = '/proj/src/option-label-parser.tsx';

const SOURCE = `function Direct(props) {
  return <select name="direct" value="b"><option value="a">Alpha</option><option value="b">{props.label}</option></select>;
}
function Grouped(props) {
  return <select name="grouped" value="b"><optgroup label="Group"><option value="a">Alpha</option><option value="b">{props.label}</option></optgroup></select>;
}
function Choices(props) {
  return <select name="choices" value="b">{props.items.map((item) => <option key={item} value={item}>{item}</option>)}</select>;
}
function Rows(props) {
  return <table><tbody>{props.rows.map((row) => <tr key={row}><td>{row}</td></tr>)}</tbody></table>;
}
`;

let markup = '';

beforeAll(() => {
  const fixture = compileFixture(SOURCE, FILE);
  const direct = ssr(fixture.loaded, 'Direct')({ label: 'Beta' }, { bindings: {} });
  const grouped = ssr(fixture.loaded, 'Grouped')({ label: 'Beta' }, { bindings: {} });
  const choices = ssr(fixture.loaded, 'Choices')({ items: ['a', 'b'] }, { bindings: {} });
  const rows = ssr(fixture.loaded, 'Rows')({ rows: ['a', 'b'] }, { bindings: {} });
  markup = `<main>${direct}${grouped}${choices}${rows}</main>`;
});

const engines: ReadonlyArray<readonly [string, BrowserType]> = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];

for (const [name, engine] of engines) {
  test(`${name} parses accepted option labels and row markers identically`, async () => {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage();
      await page.setContent('<!doctype html><html><body></body></html>');
      await page.evaluate((html) => {
        document.body.innerHTML = html;
      }, markup);
      const parsed = await page.evaluate(() => {
        const commentMarkers = (nodes: Iterable<Node>): string[] =>
          [...nodes]
            .filter((node): node is Comment => node.nodeType === Node.COMMENT_NODE)
            .map((node) => node.data);
        const textRuns = (nodes: Iterable<Node>): string[] =>
          [...nodes]
            .filter((node): node is Text => node.nodeType === Node.TEXT_NODE)
            .map((node) => node.data);
        const selectSummary = (name: string) => {
          const select = document.querySelector<HTMLSelectElement>(`select[name="${name}"]`)!;
          return {
            value: select.value,
            markers: commentMarkers(select.childNodes),
            options: [...select.options].map((option) => ({
              value: option.value,
              text: option.textContent,
              selected: option.selected,
              markers: commentMarkers(option.childNodes),
              texts: textRuns(option.childNodes),
            })),
          };
        };
        return {
          direct: selectSummary('direct'),
          grouped: selectSummary('grouped'),
          choices: selectSummary('choices'),
          tbody: {
            markers: commentMarkers(document.querySelector('tbody')!.childNodes),
            rows: [...document.querySelectorAll('tbody tr')].map((row) => ({
              cells: [...row.children].map((cell) => cell.textContent),
              cellTags: [...row.children].map((cell) => cell.tagName.toLowerCase()),
            })),
          },
        };
      });

      const textOption = {
        value: 'b',
        text: 'Beta',
        selected: true,
        markers: ['oe:t:0', 'oe:/t:0'],
        texts: ['Beta'],
      };
      const staticOption = {
        value: 'a',
        text: 'Alpha',
        selected: false,
        markers: [],
        texts: ['Alpha'],
      };
      expect(parsed).toEqual({
        direct: { value: 'b', markers: [], options: [staticOption, textOption] },
        grouped: { value: 'b', markers: [], options: [staticOption, textOption] },
        choices: {
          value: 'b',
          markers: ['oe:each', 'oe:k:s:61', 'oe:k:s:62', 'oe:/each'],
          options: [
            {
              value: 'a',
              text: 'a',
              selected: false,
              markers: ['oe:t:0', 'oe:/t:0'],
              texts: ['a'],
            },
            {
              value: 'b',
              text: 'b',
              selected: true,
              markers: ['oe:t:0', 'oe:/t:0'],
              texts: ['b'],
            },
          ],
        },
        tbody: {
          markers: ['oe:each', 'oe:k:s:61', 'oe:k:s:62', 'oe:/each'],
          rows: [
            { cells: ['a'], cellTags: ['td'] },
            { cells: ['b'], cellTags: ['td'] },
          ],
        },
      });
    } finally {
      await browser.close();
    }
  }, 30_000);
}
