/**
 * The static-sibling directory slice: which fully static element trees can be
 * adopted as one claim range, and the declared literal the claim compares.
 *
 * Split out of `structure.ts` (Alpha18 wave 5) as a verbatim move; the entry
 * re-exports this module's surface unchanged.
 */

import type {
  FunctionModelComponent,
  FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import { ATTRIBUTE_PATTERN, TAG_PATTERN } from './emission.ts';
import { normalizeTextRuns } from './structure-emission-view.ts';

/**
 * Table, select, template, svg, and math parsing contexts. A directory is not
 * emitted under or around these tags. ASCII lowercase, matching intrinsic tags
 * the generator already admits. This is not a new content model.
 */
const DIRECTORY_EXCLUDED_TAGS: ReadonlySet<string> = new Set([
  'table',
  'caption',
  'colgroup',
  'col',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'select',
  'optgroup',
  'option',
  'template',
  'svg',
  'math',
]);

// Only ordinary HTML permits static ranges. HTML under SVG has a foreign
// ancestor, so claim checks its own namespace instead of the whole chain.
export type ElementContext =
  | 'html'
  | 'restricted-html'
  | 'svg'
  | 'html-in-svg'
  | 'inherited'
  | 'recipe';

export function elementContext(parent: ElementContext, tag: string): ElementContext {
  if (tag === 'svg') return 'svg';
  if (parent !== 'html') return parent;
  return directoryParentAllowed(tag) ? 'html' : 'restricted-html';
}

// HTML's foreign-content parser adjusts these local names. createElementNS
// preserves the supplied spelling, so mount and claim need the same mapping.
// https://html.spec.whatwg.org/multipage/parsing.html#parsing-main-inforeign
const svgLocalNames = new Map(
  `altGlyph altGlyphDef altGlyphItem animateColor animateMotion animateTransform clipPath
   feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting
   feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR
   feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting
   feSpotLight feTile feTurbulence foreignObject glyphRef linearGradient radialGradient textPath`
    .split(/\s+/)
    .map((name) => [name.toLowerCase(), name]),
);

export function svgLocalName(tag: string): string {
  return svgLocalNames.get(tag) ?? tag;
}

// The integration point itself is SVG. Only its children switch to HTML.
export function childContext(current: ElementContext, tag: string): ElementContext {
  return (current === 'svg' || current === 'inherited' || current === 'recipe') &&
    (tag === 'desc' || tag === 'title' || tag === 'foreignobject')
    ? 'html-in-svg'
    : current;
}

// The optional private host field uses the compact claim helper's codes.
// Omission preserves the normal HTML ancestry check.
export function namespaceCode(context: ElementContext, host: string): string {
  if (context === 'recipe') return '__oe_recipeNs';
  if (context === 'inherited') return `${host}.ns`;
  if (context === 'svg') return '1';
  if (context === 'html-in-svg') return '2';
  return '';
}

function flattenFragments(nodes: readonly FunctionModelNode[]): FunctionModelNode[] {
  const flat: FunctionModelNode[] = [];
  for (const node of nodes) {
    if (node.kind === 'fragment') flat.push(...flattenFragments(node.children));
    else flat.push(node);
  }
  return flat;
}

export function directoryParentAllowed(tag: string): boolean {
  return TAG_PATTERN.test(tag) && !DIRECTORY_EXCLUDED_TAGS.has(tag);
}

/**
 * A dash tag is a nested custom-element host (the same test the SSR producer
 * already applies at its dash-tag branch). A host's content is not this
 * component's template: the render's expander owns it and injects children no
 * authored declaration describes, so the host cannot be a static-sibling range
 * MEMBER either — the parent's directory would then bracket a subtree whose
 * markers and children belong to the nested host's own claim.
 */
function isNestedHostTag(tag: string): boolean {
  return tag.includes('-');
}

/**
 * A fully static element tree: no dynamic slots, sites, excluded tags, or
 * nested custom-element hosts (see {@linkcode isNestedHostTag}: their expanded
 * interior is another claim's region).
 */
function isStaticDirectoryElement(node: FunctionModelNode): boolean {
  if (node.kind !== 'element') return false;
  if (!directoryParentAllowed(node.tag)) return false;
  if (isNestedHostTag(node.tag)) return false;
  for (const attribute of node.attributes) {
    if (attribute.kind !== 'static' || !ATTRIBUTE_PATTERN.test(attribute.name)) return false;
  }
  for (const child of flattenFragments(node.children)) {
    if (child.kind === 'text') continue;
    if (!isStaticDirectoryElement(child)) return false;
  }
  return true;
}

/**
 * Two or more static element siblings, fragments flattened. One child stays on
 * the M07a path. Text, dynamic slots, and insertion sites make this `null`,
 * so the parent is not wrapped and text is left where it is.
 */
export function staticElementDirectory(
  nodes: readonly FunctionModelNode[],
): FunctionModelNode[] | null {
  const flat = normalizeTextRuns(nodes);
  if (flat.length < 2) return null;
  if (!flat.every((node) => isStaticDirectoryElement(node))) return null;
  return flat;
}

export function declaredStaticLiteral(node: FunctionModelNode): string {
  if (node.kind === 'text') return `{ kind: "text", nodeValue: ${JSON.stringify(node.value)} }`;
  if (node.kind !== 'element') return '{ kind: "text", nodeValue: "" }';
  const attributes = node.attributes
    .filter((attribute) => attribute.kind === 'static')
    .map(
      (attribute) =>
        `{ name: ${JSON.stringify(attribute.name)}, value: ${JSON.stringify(attribute.value)} }`,
    )
    .join(', ');
  const children = normalizeTextRuns(node.children)
    .map((child) => declaredStaticLiteral(child))
    .join(', ');
  return `{ kind: "element", localName: ${JSON.stringify(node.tag)}, attributes: [${attributes}], children: [${children}] }`;
}

/** Fragment roots that mount as one directory on their claim parent. */
export function isDirectoryRootComponent(component: FunctionModelComponent): boolean {
  return staticElementDirectory(component.roots) !== null;
}
