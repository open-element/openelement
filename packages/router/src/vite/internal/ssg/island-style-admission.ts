/**
 * The scan's style declarations: the admitted Tailwind facts a package declares,
 * the package and local island `openElement.styles` admissions, and the
 * build-time declaration carrier writes they own.
 */
import { createRequire } from 'node:module';
import { join } from 'pathe';
import { normalizeSeparators } from '@openelement/element/build-utils';
import { UNKNOWN_COMPONENT_DIAGNOSTIC_CODE } from '@openelement/compiler';
import { checkIslandStyleList } from '../../../internal/island-style-specifiers.ts';
import { registerIslandStyleDeclaration } from '../island-style-declarations.ts';
import {
  buildError,
  IslandErrorCode,
  PackageIslandErrorCode,
} from '../../../internal/error-codes.ts';
import { reportScanFatal } from '../build-diagnostics.ts';
import type { DeclaredStyleSource } from '../style-plan.ts';
import { STYLE_DIALECTS } from '../style-dialect.ts';
import { type GeneratedElementHostIdentity } from './generated-element-host-metadata.ts';
import { type OpenElementPackageManifest } from '../../framework.ts';
import { type IslandDecl } from '@openelement/protocol/ssg';

/**
 * The admitted declarations' Tailwind facts (the declared-compilation contract).
 *
 * "Admitted" is this scan's own verdict: the package is on the scan list, its
 * manifest was readable, and the declaration carries the `openElement.module`
 * the island pipeline admits. Reachability narrows DELIVERY, not admission, so
 * a listed package's requirement is honoured for every build of that app —
 * conservative, and independent of which page happens to render first.
 *
 * The block's shape is validated here (the scan owns manifest shape): a
 * malformed `tailwind` block fails the build instead of being silently ignored.
 * Resolution of the declared sources themselves belongs to the Tailwind plan
 * (`resolveTailwindPlan`), which knows the app root.
 */
export function admittedTailwindDeclarations(
  packageManifests: readonly OpenElementPackageManifest[],
  admitted: readonly { readonly tagName: string }[],
): DeclaredStyleSource[] {
  const admittedTags = new Set(admitted.map((decl) => decl.tagName));
  const facts: DeclaredStyleSource[] = [];
  for (const pkg of packageManifests) {
    for (const declaration of pkg.declarations) {
      if (!admittedTags.has(declaration.tagName)) continue;
      const block = declaration.openElement?.tailwind;
      if (block === undefined) continue;
      if (block === null || typeof block !== 'object') {
        throw buildError(
          PackageIslandErrorCode.TAILWIND_SHAPE,
          `${pkg.packageName} <${declaration.tagName}> declares openElement.tailwind as ` +
            `${JSON.stringify(block)}; it must be an object.`,
        );
      }
      const { required, sources, dialect } = block as {
        required?: unknown;
        sources?: unknown;
        dialect?: unknown;
      };
      if (required !== undefined && typeof required !== 'boolean') {
        throw buildError(
          PackageIslandErrorCode.TAILWIND_SHAPE,
          `${pkg.packageName} <${declaration.tagName}> declares openElement.tailwind.required as ` +
            `${JSON.stringify(required)}; it must be a boolean.`,
        );
      }
      if (
        sources !== undefined &&
        (!Array.isArray(sources) || sources.some((source) => typeof source !== 'string'))
      ) {
        throw buildError(
          PackageIslandErrorCode.TAILWIND_SHAPE,
          `${pkg.packageName} <${declaration.tagName}> declares openElement.tailwind.sources as ` +
            `${JSON.stringify(sources)}; it must be an array of package-relative paths.`,
        );
      }
      // A dialect outside the shipped set is a coded failure, not a typo that
      // quietly falls back: the declaration is a compile-time requirement, and
      // an unknown language has no provider that could satisfy it.
      if (dialect !== undefined && !STYLE_DIALECTS.includes(dialect as never)) {
        throw buildError(
          PackageIslandErrorCode.TAILWIND_SHAPE,
          `${pkg.packageName} <${declaration.tagName}> declares openElement.tailwind.dialect ` +
            `as ${JSON.stringify(dialect)}; the supported dialects are ` +
            `${STYLE_DIALECTS.join(', ')} (an unknown dialect has no provider that could ` +
            'compile it).',
        );
      }
      facts.push({
        packageName: pkg.packageName,
        tagName: declaration.tagName,
        required: required === true,
        dialect: (dialect as DeclaredStyleSource['dialect'] | undefined) ?? 'tailwind4',
        sources: (sources as string[] | undefined) ?? [],
      });
    }
  }
  return facts;
}

/**
 * The `openElement.styles` facts a package manifest declares, validated by the
 * ONE specifier rule the local island scan applies
 * (`internal/island-style-specifiers.ts`). A decl-class package component
 * publishes its host root and its authored sheets in the manifest, so the
 * consuming build registers the SAME declaration a local island scan records —
 * no second sidecar read and no second validator.
 */
export interface PackageIslandStyleFact {
  readonly tagName: string;
  readonly root: 'light' | 'shadow' | 'closed';
  readonly specifiers: readonly string[];
}

export function packageIslandStyleDeclarations(
  packageManifests: readonly OpenElementPackageManifest[],
): PackageIslandStyleFact[] {
  const facts: PackageIslandStyleFact[] = [];
  for (const pkg of packageManifests) {
    for (const declaration of pkg.declarations) {
      const styles = declaration.openElement?.styles;
      if (styles === undefined) continue;
      const check = checkIslandStyleList([...styles]);
      if (!check.ok) {
        throw buildError(
          PackageIslandErrorCode.STYLES_SHAPE,
          `Package island "${declaration.tagName}" (${pkg.packageName}) ${check.reason}`,
        );
      }
      facts.push({
        tagName: declaration.tagName,
        // Three states, not two (F16): an encapsulated component's declaration
        // must reach the compiler as `closed`, never as the open default.
        root:
          declaration.openElement?.root === 'closed'
            ? 'closed'
            : declaration.openElement?.root === 'shadow'
              ? 'shadow'
              : 'light',
        specifiers: [...check.styles],
      });
    }
  }
  return facts;
}

/** Where the app that consumes a package lives (the module-id anchors). */
export interface PackageIslandStyleHost {
  readonly root: string;
  readonly workspaceRoot?: string;
}

/**
 * Register every package manifest's declared sheets in the build's style
 * declaration carrier, keyed by the package module's stable module id.
 *
 * A specifier the host cannot resolve is skipped: the island pipeline already
 * reports that package module with its own coded failure, and a style record
 * for a module the build never transforms would emit an orphan asset. The
 * caller runs this after every scan that can change either side (local islands
 * or the admitted package set), so the carrier is rebuilt from the current
 * context instead of depending on scan order.
 */
export function registerPackageIslandStyleDeclarations(
  packageIslandDecls: readonly IslandDecl[],
  packageManifests: readonly OpenElementPackageManifest[],
  host: PackageIslandStyleHost,
): void {
  const facts = packageIslandStyleDeclarations(packageManifests);
  if (facts.length === 0) return;
  const requireFromRoot = createRequire(join(host.root, 'package.json'));
  const moduleByTag = new Map<string, string>();
  for (const declaration of packageIslandDecls) {
    if (declaration.source !== 'package') continue;
    const specifier = declaration.modulePath;
    if (specifier === undefined || specifier === '') continue;
    try {
      // The style registry resolves every specifier against the module's own
      // directory, exactly like the local island scan (which passes the
      // island module's ABSOLUTE path). A project-relative stable id would
      // make the emitted edge a relative filesystem path the loader cannot
      // read.
      moduleByTag.set(declaration.tagName, requireFromRoot.resolve(specifier));
    } catch {
      continue;
    }
  }
  for (const fact of facts) {
    const moduleId = moduleByTag.get(fact.tagName);
    if (moduleId === undefined) continue;
    registerIslandStyleDeclaration({
      tagName: fact.tagName,
      root: fact.root,
      moduleId,
      // Diagnostic-only fields for a package module: the file name and its
      // directory. The style plan reads moduleId + specifiers + root only.
      filePath: moduleId.slice(moduleId.lastIndexOf('/') + 1),
      islandsDir: moduleId.slice(0, Math.max(0, moduleId.lastIndexOf('/'))),
      specifiers: fact.specifiers,
    });
  }
}

/**
 * The two coded refusals the generated-island `styles` admission raises (GH
 * issue #1800). They are `OE_`-prefixed producer codes so the CLI's diagnostics
 * exit keeps them verbatim on the envelope (#1612) instead of classifying the
 * failure as uncoded — a host must be able to tell the shadow-carrier gap from
 * the class-lane gap without pattern-matching prose.
 */
const ISLAND_STYLES_SHADOW_UNWIRED_CODE = IslandErrorCode.STYLE_SHADOW_UNWIRED;
const ISLAND_STYLES_LANE_UNSUPPORTED_CODE = IslandErrorCode.STYLE_LANE_UNSUPPORTED;

/**
 * The compiler's stable diagnostic code for a JSX tag this single-module compile
 * cannot resolve. When the scan compiles an island WITHOUT cross-module recipe
 * facts, EVERY imported component reference lowers to this code (see
 * `generated-element/component-modules.ts`: with a resolver the same reference
 * becomes a recipe target; without one the leaf emitter keeps the legacy
 * "not declared in this module (external components are M06b2)" refusal). A
 * `lane-refused` identity whose diagnostics are exactly these rows is therefore
 * the CONSERVATIVE answer for a composing island, not evidence that the module
 * cannot compile — the transform admits it through the cross-module entry
 * (#1847). Any other refusal code is a fact the transform will also hit, so the
 * existing "transform is the authoritative reporter" posture stays for it.
 *
 * The value is IMPORTED from the compiler's diagnostic module, which also spells
 * it in its own emitters (P6/P8: one source across the package seam). A rename
 * is a compile error here, never a silently stale comparison that would
 * re-instate the dropped composing sheet.
 */
const CROSS_MODULE_COMPONENT_REFUSAL_CODE = UNKNOWN_COMPONENT_DIAGNOSTIC_CODE;

/**
 * Admit one island's declared stylesheets (`IslandConfig.styles`, GH issue
 * #1800) on the lane/root the compiler identity resolved for it, or fail
 * closed.
 *
 * Carrier matrix (the 2026-11-20 client style-adoption slice completed the last
 * gap; GH issue #1800):
 *
 * - `light-no-producer` (a light-root generated-element island): admitted. The
 *   list is recorded in the build-time declaration carrier
 *   (`island-style-declarations.ts`), which the client build's style-edge plan
 *   turns into the SAME content-addressed `.css` asset and client asset
 *   manifest entry the class lane's sheets get; the render path reports it to
 *   the document sink.
 * - `producer` (a shadow-root generated-element island whose leaf emitted the
 *   compiled host producer): admitted with root `shadow`. The carried sheet is
 *   declared INSIDE the host's DSD template as the canonical marked `<link>`
 *   prefix (M09-2e / #1803); a sheet the client build did not emit fails the
 *   build closed, so the asset and the declared link cannot disagree. When the
 *   island is CLIENT-ONLY the template is never rendered, and the same
 *   declaration is delivered by the compiler's module-graph import the shell
 *   adopts.
 * - `missing-producer`: a shadow-root island with no compiled host producer.
 *   CLIENT-ONLY: admitted (root `shadow`). There is no DSD template, but the
 *   browser creates the root, so the compiler's emitted import plus the shell's
 *   adoption is a complete delivery — refusing here would reject a sheet the
 *   build can actually deliver.
 *   Otherwise: refused. A server-rendered shadow island needs the producer's
 *   template to declare the sheet in, and no client import exists for it.
 * - `lane-declined` (the module is not a generated-element island: a class
 *   island or a file outside the lane's admission): refused. A class island
 *   owns the `static styles` + `.css` import channel; this field would be
 *   ignored by the compiled class, i.e. silently dropped.
 * - `lane-refused`: the scan's ONE-MODULE compile refused the module. That
 *   answer is conservative for a module that composes an imported function
 *   component (the cross-module recipe shape): the recipe facts are produced by
 *   a Vite host's `buildStart` AFTER this scan, so the single-module compile
 *   reports `OEIR_LEAF_UNKNOWN_COMPONENT` for a reference the transform then
 *   admits. When — and only when — the refusal is made EXCLUSIVELY of that
 *   code, the style carrier follows the AUTHORED root, the only fact this pass
 *   owns:
 *   - LIGHT (or no authored root — the light default): admitted exactly like
 *     `light-no-producer`. A light root's sheet is a document resource + an
 *     emitted asset; its delivery has no dependency on the compiler-emitted
 *     DSD host producer this pass cannot see. A module the transform ALSO
 *     refuses fails the build on the authoritative authored diagnostic before
 *     anything ships, so this can never emit a sheet for a module that does
 *     not compile (GH issue #1847 — before this row, the sheet of a composing
 *     light island was dropped with no diagnostic while the build succeeded).
 *   - SHADOW CLIENT-ONLY: admitted with root `shadow`, for the same reason as
 *     the `missing-producer` client-only case: the browser creates the root and
 *     the compiler's module-graph import is the complete delivery.
 *   - SHADOW SERVER-RENDERED: refused. The sheet must be declared INSIDE the
 *     DSD template, and this pass cannot prove the cross-module transform
 *     emits the host producer (the generated entry also cannot pair a
 *     `lane-refused` identity). Never dropped silently — the coded
 *     shadow-carrier refusal names the island.
 *   Any other refusal code records nothing: the transform is the authoritative
 *   reporter of that refusal and the build cannot ship the module.
 *
 * Returns the accepted specifiers for the scanned metadata record.
 */
export function admitIslandStyles(input: {
  readonly filePath: string;
  readonly tagName: string;
  readonly islandsDir: string;
  readonly absoluteModuleId: string;
  readonly identity: GeneratedElementHostIdentity;
  readonly styles: readonly string[];
  /**
   * The island's RESOLVED client-only delivery (`ssr === false` after the
   * scanner's `resolveIslandSsrDsd` coercion). The compiler's sidecar read
   * derives the same fact from the same authored statement, so the import it
   * emits and this admission cannot disagree.
   */
  readonly clientOnly: boolean;
  /**
   * The AUTHORED descriptor root (`IslandConfig.root`), or undefined when the
   * author pinned none (the shell's light default). Only the `lane-refused`
   * fallback reads it: every admitted identity kind already carries the
   * compiler-resolved root.
   */
  readonly root: 'light' | 'shadow' | 'closed' | undefined;
}): string[] {
  switch (input.identity.kind) {
    case 'light-producer':
    case 'light-no-producer':
      registerIslandStyleDeclaration({
        tagName: input.tagName,
        root: 'light',
        moduleId: input.absoluteModuleId,
        filePath: input.filePath,
        islandsDir: normalizeSeparators(input.islandsDir),
        specifiers: input.styles,
      });
      return [...input.styles];
    case 'producer':
      // M09-2e / #1803: the DSD style-link carrier exists for a shadow host
      // with a compiled producer. The client build joins this declaration to
      // the emitted asset and the generated SSR entry declares the canonical
      // marked `<link>` inside the template; a missing asset fails closed there.
      registerIslandStyleDeclaration({
        tagName: input.tagName,
        root: 'shadow',
        moduleId: input.absoluteModuleId,
        filePath: input.filePath,
        islandsDir: normalizeSeparators(input.islandsDir),
        specifiers: input.styles,
      });
      return [...input.styles];
    case 'missing-producer':
      // 2026-11-20: a CLIENT-ONLY island has no template because it has no
      // server render at all — the browser creates the root and the compiler's
      // emitted `.css` import plus the shell's adoption is a complete delivery.
      // Refusing here would reject a sheet the build can actually deliver.
      if (input.clientOnly) {
        registerIslandStyleDeclaration({
          tagName: input.tagName,
          root: 'shadow',
          moduleId: input.absoluteModuleId,
          filePath: input.filePath,
          islandsDir: normalizeSeparators(input.islandsDir),
          specifiers: input.styles,
        });
        return [...input.styles];
      }
      throw reportScanFatal(
        buildError(
          ISLAND_STYLES_SHADOW_UNWIRED_CODE,
          `Island "${input.filePath}" (<${input.tagName}>) declares openElement.styles on a ` +
            'shadow-root generated element whose leaf emitted no compiled DSD host producer, ' +
            'so there is no template the canonical style link could be declared in. The ' +
            'declared sheets would be silently lost, so the build fails closed: give the ' +
            "component a claimable/SSR-capable shadow shape, set root: 'light', or remove styles. " +
            'A client-only island (ssr: false) does not need a producer: it may declare styles ' +
            'and the browser adopts the emitted import (GH issue #1800).',
        ),
      );
    case 'lane-refused': {
      // #1847: the scan's single-module compile has no cross-module recipe facts
      // (a Vite host produces them AFTER this pass), so a COMPOSING island — the
      // CRM `customer-form` shape, an island rendering an imported function
      // component — is refused here while the recipe transform admits it. "The
      // transform is the authoritative reporter" only holds for a module the
      // transform ALSO refuses; for the admitted composition this branch used to
      // be the silent drop itself (build green, no asset, no link, no
      // diagnostic).
      //
      // Gate on the compiler's own evidence: only a refusal made EXCLUSIVELY of
      // unresolved external-component references is the conservative cross-module
      // answer. Any other refusal code is a fact the transform will hit too, so
      // the pre-existing "record nothing, the transform reports it" posture is
      // kept for it (a genuinely refused module never ships).
      const crossModuleComposition =
        input.identity.diagnostics.length > 0 &&
        input.identity.diagnostics.every(
          (diagnostic) => diagnostic.code === CROSS_MODULE_COMPONENT_REFUSAL_CODE,
        );
      if (!crossModuleComposition) return [];
      // Deliver on the AUTHORED root's carrier, which is the only root fact this
      // pass owns.
      if (input.root !== 'shadow' && input.root !== 'closed') {
        // A light root's sheet is a document resource + an emitted client asset;
        // its delivery never depends on the DSD host producer this pass cannot
        // prove. A genuinely refused module still fails the build on the
        // transform's authored diagnostic before anything ships.
        registerIslandStyleDeclaration({
          tagName: input.tagName,
          root: 'light',
          moduleId: input.absoluteModuleId,
          filePath: input.filePath,
          islandsDir: normalizeSeparators(input.islandsDir),
          specifiers: input.styles,
        });
        return [...input.styles];
      }
      if (input.clientOnly) {
        // A client-only shadow island has no server render/template: the browser
        // creates the root and the compiler's module-graph import + shell
        // adoption is the complete delivery — the same rule as the
        // `missing-producer` client-only case above.
        registerIslandStyleDeclaration({
          tagName: input.tagName,
          root: 'shadow',
          moduleId: input.absoluteModuleId,
          filePath: input.filePath,
          islandsDir: normalizeSeparators(input.islandsDir),
          specifiers: input.styles,
        });
        return [...input.styles];
      }
      // A SERVER-RENDERED shadow composite must declare its sheet INSIDE the DSD
      // template, and this pass cannot prove the cross-module transform emits
      // the host producer for it (the generated entry cannot pair one from a
      // `lane-refused` identity). Dropping the sheet is the defect, so fail
      // closed with the existing coded shadow-carrier refusal.
      throw reportScanFatal(
        buildError(
          ISLAND_STYLES_SHADOW_UNWIRED_CODE,
          `Island "${input.filePath}" (<${input.tagName}>) composes an imported component and ` +
            'declares openElement.styles on a SERVER-RENDERED shadow root. The island scan ' +
            'cannot prove the cross-module transform emits the compiled DSD host producer the ' +
            'canonical style link would be declared in, so the sheet would be silently lost and ' +
            'the build fails closed. Set ssr: false on the island (the browser creates the root ' +
            "and adopts the emitted import), change it to root: 'light', or remove styles " +
            '(GH issue #1847).',
        ),
      );
    }
    case 'lane-declined':
      throw reportScanFatal(
        buildError(
          ISLAND_STYLES_LANE_UNSUPPORTED_CODE,
          `Island "${input.filePath}" (<${input.tagName}>) declares openElement.styles but the ` +
            'compiler did not admit it as a generated-element island ' +
            `(${input.identity.reason}). A class island declares its sheets through \`.css\` ` +
            'imports arrayed in `static styles`, and this field would be silently dropped, so the ' +
            "build fails closed: move the sheets to the component's static styles, or author the " +
            'island as a generated (default-exported function) island. Generated-island style ' +
            'adoption is GH issue #1800.',
        ),
      );
  }
}
