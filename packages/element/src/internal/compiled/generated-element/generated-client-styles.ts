/** Style adoption guard for the generated client class. */
import { STYLE_SHEET_URL, type StyleSheetLike } from '@openelement/protocol/style-sheet';
import type { CompiledStyleScope } from '../../../open-element-styles.ts';
import { hasMarkedInlineStyleNode } from '../style-link-tags.ts';

// Only light roots and newly created shadow roots need declared sheets.
// Adopted DSD roots already have marked stylesheet links.
export function adoptGeneratedClientStyles(
  scope: CompiledStyleScope,
  root: HTMLElement | ShadowRoot,
  constructor: unknown,
  styles: readonly StyleSheetLike[],
  canAdoptDeclared: boolean,
): void {
  const selected = generatedClientStyles(constructor, styles, canAdoptDeclared, root);
  if (selected !== undefined) scope.connect(root, selected);
}

export function generatedClientStyles(
  constructor: unknown,
  styles: readonly StyleSheetLike[],
  canAdoptDeclared: boolean,
  root?: HTMLElement | ShadowRoot,
): readonly StyleSheetLike[] | undefined {
  // Dev installs mutable sheets on the constructor, even for adopted DSD roots.
  const devLive = (constructor as { __oeDevLiveStyles?: readonly StyleSheetLike[] } | undefined)
    ?.__oeDevLiveStyles;
  if (devLive !== undefined && devLive.length > 0) {
    return devLive;
  }
  if (canAdoptDeclared) return styles.length > 0 ? styles : undefined;
  // An adopted DSD shadow root whose template delivered no marked inline
  // `<style data-oe-static-styles>` node (an older/synthetic host artifact)
  // still needs its inline standalone sheets; URL-bearing sheets keep the
  // existing link-identity guard. A marked external `<link>` is a different
  // resource and must not suppress inline adoption; only a direct marked
  // `<style>` delivery child skips adoption so the server delivery stays the
  // one copy.
  if (root === undefined || root.nodeType !== 11 || hasMarkedInlineStyleNode(root)) {
    return undefined;
  }
  const inline = styles.filter((sheet) => {
    const url = (sheet as { [STYLE_SHEET_URL]?: unknown })[STYLE_SHEET_URL];
    return typeof url !== 'string' || url === '';
  });
  return inline.length > 0 ? inline : undefined;
}
