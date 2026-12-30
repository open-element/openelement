import { STYLE_SHEET_READY, type StyleSheetLike } from '@openelement/protocol/style-sheet';
import { adoptStyles, ThemeHosts, type StyleAdoptionTarget } from './open-element-theme.ts';
// Single error dialect (#1386 item 3): style-application failures carry codes.
import {
  frameworkError,
  raiseFrameworkError,
  STYLE_ADOPTED_STYLES_UNSUPPORTED_CODE,
  STYLE_SHEET_LOAD_FAILED_CODE,
} from '@openelement/protocol/errors';
import { reportError } from './internal/core/errors.ts';

export const themeHosts: ThemeHosts = new ThemeHosts();
export type CompiledStyleRoot = HTMLElement | ShadowRoot;

/** Sheets without a readiness promise are already usable. */
export function pendingSheetReadiness(
  styles?: StyleSheetLike | StyleSheetLike[],
): Promise<unknown>[] {
  const list = Array.isArray(styles) ? styles : styles === undefined ? [] : [styles];
  const pending: Promise<unknown>[] = [];
  for (const sheet of list) {
    const ready = (sheet as { [STYLE_SHEET_READY]?: unknown })[STYLE_SHEET_READY];
    if (typeof (ready as { then?: unknown } | undefined)?.then === 'function') {
      pending.push(ready as Promise<unknown>);
    }
  }
  return pending;
}

/**
 * The aggregate readiness of a component's styles, or `undefined` when every
 * sheet is already usable. Observe every requested sheet, including a
 * pre-existing adoption or a sheet whose URL is delivered by a link.
 */
export function staticStyleReadiness(
  styles?: StyleSheetLike | StyleSheetLike[],
): Promise<unknown> | undefined {
  const pending = pendingSheetReadiness(styles);
  return pending.length === 0 ? undefined : Promise.all(pending);
}

function isShadowRoot(root: CompiledStyleRoot): root is ShadowRoot {
  // Only the shadow root is a document fragment. Its constructor can belong
  // to another window. DOM-free hosts can supply a root without nodeType.
  return (
    'host' in root &&
    (root.nodeType === 11 || (typeof ShadowRoot === 'undefined' && 'adoptedStyleSheets' in root))
  );
}

// Resolve on every connect. A light host may move into another document
// or an enclosing shadow tree whose styles only apply within that tree.
function lightAdoptionTarget(root: HTMLElement): StyleAdoptionTarget {
  const tree = root.getRootNode();
  if (tree && 'adoptedStyleSheets' in tree) return tree as StyleAdoptionTarget;
  // A detached element whose root cannot adopt still falls back to its owner
  // document: the failure that matters is reported below, once, for both.
  return root.ownerDocument;
}

/**
 * Adopt the actual sheets so pending replacements reach every consumer.
 * A private shadow root releases only this scope's adoptions on disconnect.
 * Light hosts share their containing tree and leave shared sheets installed.
 */
export class CompiledStyleScope {
  #root?: ShadowRoot;
  /** Sheets this scope installed into a shadow root (never a document). */
  #adoptedSheets?: StyleSheetLike[];
  // A stale sheet failure belongs to the connection that initiated it.
  #generation = 0;

  connect(root: CompiledStyleRoot, component?: StyleSheetLike | readonly StyleSheetLike[]): void {
    const styles: StyleSheetLike[] = Array.isArray(component)
      ? component.length > 1
        ? [...new Set<StyleSheetLike>(component)]
        : component
      : component === undefined
        ? []
        : [component as StyleSheetLike];
    const generation = (this.#generation += 1);
    if (this.#root !== root || styles.length === 0) this.#removeAdoptedSheets();
    // A style-free host needs no adoption target.
    if (styles.length === 0) return;

    const shadow = isShadowRoot(root);
    const target = shadow ? root : lightAdoptionTarget(root);
    if (!target || !('adoptedStyleSheets' in target)) {
      raiseFrameworkError(
        'csr',
        STYLE_ADOPTED_STYLES_UNSUPPORTED_CODE,
        shadow
          ? '[compiled-styles] the style adoption target does not support adoptedStyleSheets'
          : '[compiled-styles] a light root needs a containing tree that supports adoptedStyleSheets',
      );
    }
    const installed = adoptStyles(target, styles, this.#adoptedSheets);
    // A light component shares its containing tree, even inside a shadow root.
    // Record ownership only after the adoption succeeds.
    if (shadow) {
      this.#root = root;
      this.#adoptedSheets = installed;
    }
    const ready = staticStyleReadiness(styles);
    void ready?.catch((error: unknown) => {
      if (generation !== this.#generation) return;
      reportError(
        frameworkError(
          STYLE_SHEET_LOAD_FAILED_CODE,
          `[compiled-styles] a component style sheet could not be loaded: ${
            error instanceof Error ? error.message : String(error)
          }`,
          {
            phase: 'csr',
            cause: error instanceof Error ? error : undefined,
          },
        ),
      );
    });
  }

  disconnect(): void {
    this.#generation += 1;
    this.#removeAdoptedSheets();
  }

  #removeAdoptedSheets(): void {
    if (this.#root && this.#adoptedSheets?.length) {
      adoptStyles(this.#root, [], this.#adoptedSheets);
    }
    this.#adoptedSheets = undefined;
    this.#root = undefined;
  }
}
