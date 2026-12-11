/** Browser selection and small compiler helpers shared by leaf tests. */

import { chromium, firefox, webkit, type Browser } from 'playwright';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER } from './testlib/element-classifier.ts';

export const FILE = '/proj/src/claim.tsx';

export interface Engine {
  readonly name: string;
  readonly launch: () => Promise<Browser>;
}

export function engines(): Engine[] {
  const all: Engine[] = [
    { name: 'chromium', launch: () => chromium.launch() },
    { name: 'firefox', launch: () => firefox.launch() },
    { name: 'webkit', launch: () => webkit.launch() },
  ];
  switch (process.env.OE_BROWSER_MATRIX ?? 'chromium') {
    case '':
    case 'chromium':
      return [all[0]!];
    case 'firefox':
      return [all[1]!];
    case 'webkit':
      return [all[2]!];
    case 'full':
      return all;
    default:
      throw new Error(`unknown OE_BROWSER_MATRIX: ${process.env.OE_BROWSER_MATRIX}`);
  }
}

export const SOURCE = `import { signal } from '@openelement/element';
function Twice(props) {
  const item = <span><b>x</b><i>y</i></span>;
  return <div>{item}{item}</div>;
}
function Flat(props) {
  const item = <span>x<i>y</i></span>;
  return <div>{item}{item}</div>;
}
function Empty(props) {
  return <></>;
}
function Cased(props) {
  return <p id="a" data-Mixed="V">x</p>;
}
function Frame(props) {
  return <div><section>{props.children}</section><aside>{props.children}</aside></div>;
}
function Repeat(props) {
  const label = signal('a');
  return <Frame><b>{label.value}</b><i>y</i></Frame>;
}
function Adversarial(props) {
  return <div><p>a</p><section><><div><b>x</b><i>y</i></div></></section></div>;
}
function Wrapped(props) {
  return <div><Adversarial /></div>;
}
function Child(props) {
  return <em>{props.text}</em>;
}
function Mixed(props) {
  const chip = <i>c</i>;
  return <div><b>b</b>{chip}<Child text="k" /><u>u</u></div>;
}
function Bound(props) {
  const label = signal('a');
  const flag = signal(false);
  return <p data-n={label.value} hidden={flag.value}>{label.value}</p>;
}
function Echo(props) {
  const label = signal('a');
  const item = <b>{label.value}</b>;
  return <div>{item}{item}</div>;
}
function Field(props) {
  return <input id="field" value="hello" />;
}
function Deep(props) {
  return <div><article><p>one</p><p>two</p></article><aside><i>a</i><i>b</i></aside></div>;
}
`;
export function generatedModule(source: string, file = FILE): string {
  const front = compileFunctionModule(source, file, { importClassifier: CLASSIFIER });
  if (front.diagnostics.length > 0) {
    throw new Error(`frontend refused: ${front.diagnostics.map((item) => item.code).join(', ')}`);
  }
  const generated = generateLeafModule(front.module!);
  if (generated.module === null) {
    throw new Error(
      `codegen refused: ${generated.diagnostics.map((item) => item.code).join(', ')}`,
    );
  }
  return generated.module;
}

export function functionBody(module: string, name: string): string {
  const start = module.indexOf(`function ${name}`);
  if (start < 0) throw new Error(`missing ${name}`);
  const next = module.indexOf('\nfunction ', start + 1);
  return module.slice(start, next === -1 ? module.length : next);
}
