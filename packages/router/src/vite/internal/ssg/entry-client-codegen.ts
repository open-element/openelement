/** Client island entry emission; browser runtime wiring only. */
import { ACTION_FETCH_HEADER } from '@openelement/protocol/data';
import { IDLE_FALLBACK_TIMEOUT_MS } from '@openelement/protocol/policy';
import { stableModuleId } from '@openelement/compiler';
import { VIRTUAL_RUNTIME_SPECIFIERS } from '../runtime-module-path.ts';
import { quoteGeneratedJavaScriptValue } from './codegen-literals.ts';
import {
  type AdmittedClientIslandEntry,
  type AdmittedIslandModuleSpecifier,
  validateClientIslandEntry,
  validateIslandModuleSpecifier,
} from './entry-generators.ts';
import { ISLAND_ACTIVATION_PREFIX } from './document-island-catalogue.ts';
import type { ClientIslandDeliveryEntry, ClientIslandDeliveryInput } from './delivery.ts';

/**
 * Select only the declared constructor so unused exports can be dropped.
 * `workspaceRoot` is the caller's resolved anchor, never a cwd capture; when
 * `undefined` the id stays as given (single-package answer, not a fallback).
 */
function islandDefinition(
  { modulePath, tagName, exportName }: AdmittedClientIslandEntry,
  attachDevLiveStyles: boolean,
  workspaceRoot: string | undefined,
): string {
  const tag = quoteGeneratedJavaScriptValue(tagName);
  const constructor = exportName
    ? `mod[${quoteGeneratedJavaScriptValue(exportName)}]`
    : 'mod.default';
  const error = quoteGeneratedJavaScriptValue(
    `[openElement] Capability module ${stableModuleId(
      modulePath,
      undefined,
      workspaceRoot,
    )} did not export a constructor for ${tagName}`,
  );
  const devStyles = attachDevLiveStyles ? ` __oeAttachDevLiveStyles(Ctor, ${tag});` : '';
  // A native module may have registered its own element while evaluating.
  return `if (!customElements.get(${tag})) { var Ctor = ${constructor}; if (typeof Ctor !== 'function') throw new Error(${error});${devStyles} customElements.define(${tag}, Ctor); }`;
}

function islandImportFactory(
  entry: AdmittedClientIslandEntry,
  attachDevLiveStyles: boolean,
  workspaceRoot: string | undefined,
): string {
  return `function () {
    return import(${quoteGeneratedJavaScriptValue(entry.modulePath)}).then(function (mod) {
      ${islandDefinition(entry, attachDevLiveStyles, workspaceRoot)}
    });
  }`;
}

function mediaQueryExpression(query: string): string {
  return `typeof window.matchMedia === 'function' ? window.matchMedia(${quoteSingle(query)}) : null`;
}

/** JavaScript single-quoted literal used in the media-query evidence. */
function quoteSingle(value: string): string {
  return `'${value
    .replaceAll('\\', '\\\\')
    .replaceAll("'", "\\'")
    .replaceAll('\n', '\\n')
    .replaceAll('\r', '\\r')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029')}'`;
}

/** Describe both declarations when the same tag has conflicting delivery facts. */
function describeClientIslandDeclaration(entry: AdmittedClientIslandEntry): string {
  const source = entry.isPackage ? 'package' : 'local';
  return (
    `${source} declaration ` +
    `(module ${entry.modulePath}, strategy ${entry.strategy}, ` +
    `media ${entry.media ?? 'none'}, export ${entry.exportName ?? 'default'})`
  );
}

/** Expand one capability declaration into its one-to-many element names. */
function expandClientIslandEntries(
  entries: readonly ClientIslandDeliveryInput[],
): AdmittedClientIslandEntry[] {
  const expanded: AdmittedClientIslandEntry[] = [];
  const seen = new Map<string, AdmittedClientIslandEntry>();

  for (const input of entries) {
    const admitted = validateClientIslandEntry(input);
    const delivery = admitted as AdmittedClientIslandEntry & ClientIslandDeliveryEntry;
    const tags =
      delivery.tags && delivery.tags.length > 0
        ? delivery.tags
        : delivery.tagNames && delivery.tagNames.length > 0
          ? delivery.tagNames
          : [admitted.tagName];

    for (const tagName of tags) {
      const item: AdmittedClientIslandEntry = {
        ...admitted,
        tagName,
        ...(delivery.exportNames?.[tagName] ? { exportName: delivery.exportNames[tagName] } : {}),
      };
      const prior = seen.get(tagName);
      if (prior) {
        if (
          prior.modulePath !== item.modulePath ||
          prior.strategy !== item.strategy ||
          prior.media !== item.media ||
          prior.exportName !== item.exportName
        ) {
          throw new Error(
            `Conflicting island capability declarations for ${tagName}: ` +
              `${describeClientIslandDeclaration(prior)} vs ${describeClientIslandDeclaration(item)}`,
          );
        }
        continue;
      }
      seen.set(tagName, item);
      expanded.push(item);
    }
  }
  for (const owner of expanded) {
    if (!owner.scopedElements) continue;
    owner.scopeOwners = [...(owner.scopeOwners ?? []), owner.tagName];
    for (const [tag, binding] of Object.entries(owner.scopedElements)) {
      validateIslandModuleSpecifier(binding.modulePath);
      const global = seen.get(tag);
      if (global) global.scopeOwners = [...(global.scopeOwners ?? []), owner.tagName];
    }
  }
  return expanded;
}

function activationGroups(entries: AdmittedClientIslandEntry[]) {
  const groups = new Map<string, AdmittedClientIslandEntry[]>();
  for (const entry of entries) {
    if (entry.strategy === 'none') continue;
    const key = activationGroupKey(entry);
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  return groups;
}

function activationSpecifier(tag: string): string {
  return ISLAND_ACTIVATION_PREFIX + tag;
}

function activationGroupKey(entry: AdmittedClientIslandEntry): string {
  return `${entry.modulePath}\u0000${entry.strategy}\u0000${entry.media ?? ''}`;
}

/** Scope activation must guard imports, including a competing global capability. */
function scopedFactory(
  entries: AdmittedClientIslandEntry[],
  devLiveTags?: ReadonlySet<string>,
): string | undefined {
  const owners = entries.flatMap((entry) => entry.scopeOwners ?? []);
  if (!owners.length) return;
  const first = entries[0]!;
  const quote = quoteGeneratedJavaScriptValue;
  const bindings = Object.entries(first.scopedElements ?? {}).map(
    ([tag, binding]) =>
      `${quote(tag)}: (await import(${quote(binding.modulePath)}))[${quote(binding.exportName)}]`,
  );
  return `async function () {
    if (!supportsScopedOwners(${quote([...new Set(owners)].join(','))})) return;
    const mod = await import(${quote(first.modulePath)});
    ${bindings.length ? `mod.default.__oeScopedElements = { ${bindings.join(', ')} };` : ''}
    ${entries.map((entry) => islandDefinition(entry, !!devLiveTags?.has(entry.tagName), undefined)).join('\n')}
  }`;
}

function sharedActivationFactory(
  group: AdmittedClientIslandEntry[],
  index: number,
  devLiveTags: ReadonlySet<string>,
  workspaceRoot: string | undefined,
): string {
  const promise = `__activation${index}Promise`;
  // The map can reference a grouped factory before its declaration.
  const registration = group.map((entry) =>
    islandDefinition(entry, devLiveTags.has(entry.tagName), workspaceRoot),
  );
  return [
    `var ${promise};`,
    `function __activation${index}() {`,
    `  if (!${promise}) ${promise} = import(${quoteGeneratedJavaScriptValue(group[0]!.modulePath)}).then(function(mod) {`,
    ...registration.map((define) => `    ${define}`),
    '  });',
    `  return ${promise};`,
    '}',
  ].join('\n');
}

export const REGISTER_ISLAND_RUNTIME_SPECIFIER = 'virtual:open-client-register-island';

// The external bootstrap follows the rendered hosts. An early private activation
// must leave registration to the document bootstrap. Even a truncated response
// can reach interactive, so do not queue registration on readystatechange.
export const registerIslandRuntime: string = `export function register(tag, getConstructor) {
  if (customElements.get(tag)) return;
  if (document.readyState === 'loading' && !document.querySelector('body > script[type="module"][src][data-oe-islands]')) return;
  const Ctor = getConstructor();
  if (typeof Ctor !== 'function') {
    throw new Error('[openElement] Capability module did not export a constructor for ' + tag);
  }
  customElements.define(tag, Ctor);
}`;

export interface IslandActivationModule {
  readonly modulePath: AdmittedIslandModuleSpecifier;
  readonly strategy: AdmittedClientIslandEntry['strategy'];
  readonly tags: string[];
  readonly constructorExports: string[];
  readonly direct: boolean;
  readonly code: string;
}

/** Preserve each Vite-generated static import edge and its preload behavior. */
export function createIslandActivationModules(
  islands: readonly ClientIslandDeliveryInput[],
): Map<string, IslandActivationModule> {
  const generated = new Set(
    islands
      .filter((island) => 'generatedLane' in island && island.generatedLane)
      .map((island) => island.modulePath),
  );
  const groups = activationGroups(expandClientIslandEntries(islands));
  const counts = new Map<string, number>();
  for (const [first] of groups.values()) {
    counts.set(first!.modulePath, (counts.get(first!.modulePath) ?? 0) + 1);
  }
  return new Map(
    [...groups.values()].map((entries) => {
      const first = entries[0]!;
      const single = entries.length === 1;
      const constructorExports = entries.map((entry) => entry.exportName ?? 'default');
      const register = entries.map((entry, index) => {
        const exported = quoteGeneratedJavaScriptValue(constructorExports[index]!);
        const tag = single ? 'tag' : quoteGeneratedJavaScriptValue(entry.tagName);
        return `register(${tag}, () => mod[${exported}])`;
      });
      // A published capability can forward different tags to different modules.
      // Keep its public module as the dynamic facade when one capability serves many tags.
      const scoped = scopedFactory(entries);
      const direct =
        !scoped &&
        generated.has(first.modulePath) &&
        counts.get(first.modulePath) === 1 &&
        (!first.isPackage || single);
      const registerImport = `import { register } from '${REGISTER_ISLAND_RUNTIME_SPECIFIER}';`;
      const path = quoteGeneratedJavaScriptValue(first.modulePath);
      const callback = register.length === 1 ? register[0] : `{ ${register.join('; ')} }`;
      return [
        activationSpecifier(first.tagName),
        {
          modulePath: first.modulePath,
          strategy: first.strategy,
          tags: entries.map((entry) => entry.tagName),
          constructorExports,
          direct,
          code: scoped
            ? `import { supportsScopedOwners } from '${VIRTUAL_RUNTIME_SPECIFIERS.scheduler}';\nexport default ${scoped};`
            : direct
              ? `${registerImport}
import * as mod from ${path};
export default (${single ? 'tag' : ''}) => ${callback};`
              : `${registerImport}
export default (${single ? 'tag' : ''}) => import(${path}).then((mod) => ${callback});`,
        },
      ] as const;
    }),
  );
}

/** Per-owner sheet edges for the dev live stylesheet adapter. */
export interface DevLiveStyleSheetGroup {
  /** The island's delivery tag — the `customElements.define` name it annotates. */
  readonly tagName: string;
  /**
   * The style-edge graph ids, in authored order. The dev style plugin answers
   * each with its live adapter module (a realm-held `CSSStyleSheet` that an HMR
   * re-evaluation `replace()`s in place).
   */
  readonly graphIds: readonly string[];
}

interface GenerateClientEntryOptions {
  workspaceRoot?: string;
  /**
   * The app declares enhanced forms (#569). Include the capability even
   * without islands. Each document discovers forms before fetching the runtime.
   */
  enhancedForms?: boolean;
  /** Build/dev callers supply the whole merged client-entry island inventory. */
  specializeScheduler?: boolean;
  /** Production reads per-document descriptors or imports a site-wide set. Omitted in dev. */
  catalogue?: 'document' | 'site';
  styleEntry?: string;
  /** Dev-only sheet objects attached before defining the owner. */
  devLiveStyleSheets?: readonly DevLiveStyleSheetGroup[];
}

/** Whether the application has any client island or form enhancement. */
export function clientEntryHasClientJs(
  islands: readonly ClientIslandDeliveryInput[],
  options: GenerateClientEntryOptions = {},
): boolean {
  if (options.enhancedForms === true) return true;
  return expandClientIslandEntries(islands).some((island) => island.strategy !== 'none');
}

export function generateClientEntry(
  islands: readonly ClientIslandDeliveryInput[],
  options: GenerateClientEntryOptions = {},
): string {
  const allIslands = expandClientIslandEntries(islands);
  // hydrate:'none' islands SSR-only — they never enter the client bundle
  const admittedIslands = allIslands.filter((i) => i.strategy !== 'none');
  // The document stylesheet import rides every entry shape, including the
  // island-free ones: the CSS asset is the whole reason a style-only client
  // build exists (alpha15 S lane).
  const styleImport =
    options.styleEntry === undefined
      ? ''
      : `import ${quoteGeneratedJavaScriptValue(options.styleEntry)};\n`;

  // The island-free shapes (clientEntryHasClientJs owns the decision): the
  // document stylesheet import is the only import they carry. A generated-lane
  // island still has client JS even though it needs no executor runtime.
  if (!clientEntryHasClientJs(islands, options)) {
    if (styleImport !== '') {
      return `// openElement Client Entry - no client islands; the document stylesheet only\n${styleImport}`;
    }
    if (allIslands.length > 0) {
      return '// openElement Client Entry - All islands are hydrate:none (SSR-only), zero client JS\n';
    }
    return '// openElement Client Entry - No islands detected, zero client JS needed\n';
  }

  // ── F16 dev live-sheet channel ────────────────────────────────────────────
  // Dev-only AND caller-gated. When the caller supplies no groups (every build
  // emission), every string below is empty and the entry is byte-identical.
  // Groups for tags this page does not admit are dropped BEFORE any import is
  // emitted: an unusable sheet must not cost a module request.
  const devLiveGroups = (options.devLiveStyleSheets ?? []).filter(
    (group) =>
      group.graphIds.length > 0 &&
      admittedIslands.some((island) => island.tagName === group.tagName),
  );
  const devLiveTags = new Set(devLiveGroups.map((group) => group.tagName));
  const devLiveGraphIds = [...new Set(devLiveGroups.flatMap((group) => group.graphIds))];
  const devLiveImportNames = new Map(
    devLiveGraphIds.map((graphId, index) => [graphId, `__oeDevSheet${index}`]),
  );
  const devLiveImports =
    devLiveGraphIds.length === 0
      ? ''
      : devLiveGraphIds
          .map(
            (graphId) =>
              `import ${devLiveImportNames.get(graphId)} from ${quoteGeneratedJavaScriptValue(
                graphId,
              )};\n`,
          )
          .join('');
  // The attachment runs from inside each island factory, immediately before
  // `customElements.define` upgrades a host. `__oeDevLiveStyles` is keyed by
  // tag so one import can serve several tags of one module, and the helper is
  // the ONLY writer of the constructor field the generated shell reads
  // (shell.ts `adoptClientStyles`).
  const devLiveMapAndHelper =
    devLiveGraphIds.length === 0
      ? ''
      : `// F16 dev live-sheet channel: the sheet objects behind these imports are the
// copies a CSS-only edit re-fills in place. Attached to the constructor before
// the tag is defined, so the shell's connect adopts them into the root — even
// an adopted DSD root whose template already declares the same edge as a link.
var __oeDevLiveStyles = {
${devLiveGroups
  .map(
    (group) =>
      `  ${quoteGeneratedJavaScriptValue(group.tagName)}: [${group.graphIds
        .map((graphId) => devLiveImportNames.get(graphId))
        .join(', ')}]`,
  )
  .join(',\n')}
};
var __oeAttachDevLiveStyles = function (Ctor, tag) {
  var __oeStyles = __oeDevLiveStyles[tag];
  if (__oeStyles !== undefined) Ctor.__oeDevLiveStyles = __oeStyles;
};
`;

  const groupsByKey = activationGroups(admittedIslands);
  const activationLines: string[] = [];
  const groupFactories = new Map<AdmittedClientIslandEntry[], string>();
  const workspaceRoot = options.workspaceRoot;
  [...groupsByKey.values()].forEach((group, index) => {
    if (options.catalogue) {
      const tag = group[0]!.tagName;
      const id = quoteGeneratedJavaScriptValue(activationSpecifier(tag));
      if (options.catalogue === 'document' && group.length === 1) {
        groupFactories.set(group, `tag => import(${id}).then(m => m.default(tag))`);
        return;
      }
      const load = `import(${id}).then(m => m.default(${quoteGeneratedJavaScriptValue(tag)}))`;
      if (group.length === 1) groupFactories.set(group, `() => ${load}`);
      else {
        activationLines.push(
          `var pending${index}; function load${index}() { return pending${index} ??= ${load}; }`,
        );
        groupFactories.set(group, `load${index}`);
      }
      return;
    }
    const scoped = scopedFactory(group, devLiveTags);
    if (scoped) {
      activationLines.push(`var __activation${index}Promise;`);
      groupFactories.set(group, `() => (__activation${index}Promise ??= (${scoped})())`);
    } else if (group.length > 1) {
      activationLines.push(sharedActivationFactory(group, index, devLiveTags, workspaceRoot));
      groupFactories.set(group, `__activation${index}`);
    }
  });
  const islandMap = admittedIslands
    .map((entry) => {
      const group = groupsByKey.get(activationGroupKey(entry));
      const factory =
        (group && groupFactories.get(group)) ||
        islandImportFactory(entry, devLiveTags.has(entry.tagName), workspaceRoot);
      const key = quoteGeneratedJavaScriptValue(entry.tagName);
      if (options.catalogue !== 'document') return `  ${key}: ${factory}`;
      const media =
        entry.strategy === 'media' && entry.media !== undefined
          ? `, () => ${mediaQueryExpression(entry.media)}`
          : '';
      return `  ${key}: [${quoteSingle(entry.strategy)}, ${factory}${media}]`;
    })
    .join(',\n');

  if (options.catalogue === 'document' && admittedIslands.length) {
    const strategies = [...new Set(admittedIslands.map((i) => i.strategy))].filter(
      (strategy) => strategy === 'visible' || strategy === 'media',
    );
    const bindings = strategies.map((strategy) =>
      strategy === 'visible' ? 'installVisibleStrategy' : 'installMediaStrategy',
    );
    return `${styleImport}
      import { startDocumentIslands } from '${VIRTUAL_RUNTIME_SPECIFIERS.documentIslands}';
      ${bindings.length ? `import { ${bindings.join(', ')} } from '${VIRTUAL_RUNTIME_SPECIFIERS.scheduler}';` : ''}
      ${options.enhancedForms ? `import { observeFormEnhancement } from '${VIRTUAL_RUNTIME_SPECIFIERS.enhance}';` : ''}
      ${activationLines.join('\n')}
      startDocumentIslands({
        bootstrapUrl: import.meta.url,
        entries: { ${islandMap} },
        idleFallbackTimeoutMs: ${IDLE_FALLBACK_TIMEOUT_MS},
        strategies: { ${strategies.map((s, i) => s + ': ' + bindings[i]).join(', ')} },
        ${options.enhancedForms ? `enhance: (log, tags, observeVisible) => observeFormEnhancement({ log, tags, observeVisible, win: window, doc: document, actionHeader: ${quoteGeneratedJavaScriptValue(ACTION_FETCH_HEADER)} }),` : ''}
      });`;
  }

  const tags = admittedIslands.map((i) => quoteGeneratedJavaScriptValue(i.tagName)).join(', ');
  const loadTags = admittedIslands
    .filter((i) => i.strategy === 'load')
    .map((i) => quoteGeneratedJavaScriptValue(i.tagName))
    .join(', ');
  const visibleTags = admittedIslands
    .filter((i) => i.strategy === 'visible')
    .map((i) => quoteGeneratedJavaScriptValue(i.tagName))
    .join(', ');
  const idleTags = admittedIslands
    .filter((i) => i.strategy === 'idle')
    .map((i) => quoteGeneratedJavaScriptValue(i.tagName))
    .join(', ');
  const onlyTags = admittedIslands
    .filter((i) => i.strategy === 'only')
    .map((i) => quoteGeneratedJavaScriptValue(i.tagName))
    .join(', ');
  const mediaEntries = admittedIslands.filter((i) => i.strategy === 'media');
  const mediaTags = mediaEntries.map((i) => quoteSingle(i.tagName)).join(', ');
  const mediaQueries = mediaEntries
    .map(
      (i) => `    ${quoteGeneratedJavaScriptValue(i.tagName)}: ${mediaQueryExpression(i.media!)}`,
    )
    .join(',\n');

  const headerComment = `// openElement Client Entry (load/idle/visible/media/only)
// load islands import immediately.
// idle islands import during browser idle time.
// visible islands import when their host enters the viewport.
// media islands import when their declared media query matches.
// only islands are client-only and import immediately (no DSD/SSR).
// A tag activates only when THIS page carries a host for it — the runtime
// form of the per-page island manifest (an island the page never reaches is
// never fetched, B2).
// #606: island-scheduler.ts is the single owner of strategy scheduling
// (island modules register on evaluation). #868: both runtimes are
// real modules bundled via the virtual:open-client-runtime specifiers — the
// entry only wires them, there is no inline string copy.`;

  // The scheduler and form enhancer share one warning sink. Keeping it
  // inline avoids introducing an import from the island runtime.
  const loggerBlock = `var log = {
  warn: function () { if (typeof console !== 'undefined') console.warn.apply(console, ['[openElement]'].concat([].slice.call(arguments))); },
};`;

  // Only the whole entry's admitted buckets can prove a handler absent.
  // A per-page manifest would miss dynamic or morph-delivered hosts.
  const optionalStrategies = [
    ...(visibleTags ? [['visible', 'installVisibleStrategy']] : []),
    ...(mediaTags ? [['media', 'installMediaStrategy']] : []),
  ];
  const specializeScheduler = options.specializeScheduler === true && optionalStrategies.length < 2;
  const schedulerBindings = specializeScheduler
    ? [
        'createIslandSchedulerWithStrategies as __schedule',
        ...optionalStrategies.map(([, name]) => name),
      ]
    : ['createIslandScheduler as __schedule'];
  if (admittedIslands.some((entry) => entry.scopeOwners))
    schedulerBindings.push('supportsScopedOwners');
  const schedulerOptions = specializeScheduler
    ? `, {${optionalStrategies.map(([kind, name]) => ` ${kind}: ${name}`).join(',')}}`
    : '';
  const schedulerImport = `import { ${schedulerBindings.join(', ')} } from '${VIRTUAL_RUNTIME_SPECIFIERS.scheduler}';`;
  // Forms need deep links even when no island can upgrade on this page.
  const capture = admittedIslands.length > 0;
  const captureImport = capture
    ? ', ensurePreHydrationClickCapture as __installPreHydrationCapture'
    : '';
  const documentServicesImport = `import { ensureDeepFragmentNavigation as __installDeepFragments${captureImport} } from '${VIRTUAL_RUNTIME_SPECIFIERS.documentServices}';\n`;
  const enhanceImport =
    options.enhancedForms === true
      ? `import { observeFormEnhancement } from '${VIRTUAL_RUNTIME_SPECIFIERS.enhance}';\n`
      : '';
  const importsBlock = `${schedulerImport}
${documentServicesImport}${enhanceImport}
${loggerBlock}`;

  return `${headerComment}

${styleImport}${devLiveImports}${importsBlock}

var __map = {
${islandMap}
};
var __tags = [${tags}];
${devLiveMapAndHelper}__installDeepFragments();
${capture ? '__installPreHydrationCapture(document, __tags);' : ''}
${activationLines.length > 0 ? `\n${activationLines.join('\n\n')}\n` : ''}

var __scheduler = __schedule({
  log: log,
  win: window,
  doc: document,
  map: __map,
  idleFallbackTimeoutMs: ${IDLE_FALLBACK_TIMEOUT_MS},
  strategies: {
    load: [${loadTags}],
    idle: [${idleTags}],
    visible: [${visibleTags}],
    media: [${mediaTags}],
    only: [${onlyTags}],
  },
${mediaEntries.length > 0 ? `  mediaQueries: {\n${mediaQueries}\n  },\n` : ''}
${
  options.enhancedForms === true
    ? '  onIslandLoaded: function () { __scanEnhancement(); },'
    : '  // #597: no enhance layer — no submit-root rescan after island loads.\n  onIslandLoaded: null,'
}
}${schedulerOptions});

${
  options.enhancedForms === true
    ? `// Load enhancement when a marked form exists in this document.
var __scanEnhancement = observeFormEnhancement({
  log: log,
  tags: __tags,
  actionHeader: ${quoteGeneratedJavaScriptValue(ACTION_FETCH_HEADER)},
  win: window,
  doc: document,
  observeVisible: __scheduler.observeVisible,
});
`
    : '// No data-open-enhance forms: the form enhancement layer is omitted (#569 complement),\n// keeping the client bundle free of morph and popstate code.'
}
`;
}
