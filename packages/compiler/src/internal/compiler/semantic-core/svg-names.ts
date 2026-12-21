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

// The IR uses the HTML parser's folded token. Only admit canonical SVG
// spellings alongside the existing lowercase grammar.
export function intrinsicTagToken(tag: string): string {
  const folded = tag.toLowerCase();
  return svgLocalNames.get(folded) === tag ? folded : tag;
}
