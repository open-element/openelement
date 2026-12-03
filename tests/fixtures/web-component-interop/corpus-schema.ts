/**
 * The interop corpus schema (ADR-0189 split of qualify.ts): the corpus, CEM and
 * evidence types, the required framework/probe/placement vocabulary, the
 * generated-host client-only reason pin and the fail-closed validators. Pure
 * data and validation: no filesystem, process or browser access.
 */
import type { Package as CemPackage } from 'custom-elements-manifest';

/**
 * The regenerated CEM artifact, typed by the upstream Custom Elements
 * Manifest schema package — the generic metadata authority for tags,
 * attributes, members, events, slots, and CSS parts. `$schema` is the one
 * customary field the upstream `Package` interface does not declare.
 */
export type InteropCemManifest = CemPackage & { $schema?: string };

export const requiredFrameworks = ['native', 'lit', 'fast', 'stencil'] as const;
export const requiredProbes = [
  'property',
  'attribute',
  'event',
  'slot',
  'css-part',
  'root',
  'upgrade-order',
] as const;
export const requiredPlacements = ['child', 'application-dependency'] as const;
export const browserNames = ['chromium', 'firefox', 'webkit'] as const;

/**
 * The admission-plan reason the build writes for a local island whose sidecar
 * declares `ssr: false` (island-scanner.ts writes it as scanned island
 * metadata). Pinned as data because it records the M09-3 client-only boundary:
 * entry-level DSD SSR for generated islands (the `__ssrHost` call target) has
 * no production caller yet and belongs to M11 wiring, so this fixture must not
 * pretend the host is server-rendered.
 */
export const GENERATED_HOST_CLIENT_ONLY_REASON = 'local island exports openElement.ssr=false';

export type InteropFramework = (typeof requiredFrameworks)[number];
export type InteropProbe = (typeof requiredProbes)[number];
export type InteropPlacement = (typeof requiredPlacements)[number];
export type BrowserName = (typeof browserNames)[number];

export interface InteropComponent {
  framework: InteropFramework;
  tag: string;
  className: string;
  property: string;
  attribute: string;
  event: string;
  slotText: string;
  cssPart: string;
  ids: Record<InteropPlacement, string>;
  placements: InteropPlacement[];
  probes: InteropProbe[];
}

export interface InteropApplication {
  route: string;
  fixtureTag: string;
  childHostTag: string;
  childHostId: string;
  dependencyRootId: string;
}

/**
 * The M09-3 generated-host block: the real generated Native Custom Element
 * (compiled from the function island by the M09-1 lane) hosts the four
 * canonical foreign probe tags as its light DOM children, and the authored
 * caption is the named-slot projection.
 */
export interface GeneratedHostConfig {
  /** The generated island's derived tag (`app/islands/interop-generated-host.tsx`). */
  tag: string;
  /** The host element's page id. */
  id: string;
  /** The authored named-slot light child's id. */
  lightCaptionId: string;
  /** The named slot the caption is assigned to. */
  captionSlotName: string;
  /** The authored shadow control's id. */
  controlId: string;
  /** The authored shadow control's `part` token. */
  controlPart: string;
  /** The global state counter the authored `onClick` handler increments. */
  hitsStateKey: string;
  /** The generated-host placement id of each foreign framework's probe. */
  ids: Record<InteropFramework, string>;
}

export interface CorpusConfig {
  schemaVersion: number;
  cem: string;
  application: InteropApplication;
  generatedHost: GeneratedHostConfig;
  /**
   * M11 complete vertical: the real `ssr: true` generated shadow host island the
   * class page nests. Its SSR form is the emitted host producer's DSD artifact
   * (attributes + template + light children), served through the generated
   * entry's static host import and single-owner registration pairing.
   */
  generatedSsrHost: GeneratedSsrHostConfig;
  components: InteropComponent[];
}

/** The corpus facts of the real ssr:true generated shadow host block. */
export interface GeneratedSsrHostConfig {
  /** The generated island's derived tag (`app/islands/interop-generated-ssr-card.tsx`). */
  tag: string;
  /** The host element's page id. */
  id: string;
  /** The authored literal/static host attribute values (standard SSR input). */
  title: string;
  note: string;
  /** The light child slot the host's own `<slot name>` projects. */
  lightChildSlot: string;
  lightChildText: string;
  /** The authored class the declared stylesheet targets (M09-2e / #1803). */
  styleClass: string;
  /** The authored sheet's computed color the DSD link must apply without JS. */
  styleColor: string;
  /**
   * The intended DSD style-link delivery (M09-2e / #1803 + P-1b): the
   * authored sidecar sheet(s) the generated host declares, plus the app-wide
   * shared COMPONENT stylesheet appended when the island's statically admitted
   * class candidates reached it. The DSD template declares one marked link per
   * delivered sheet, authored first, shared component sheet last.
   */
  styleDelivery: { authored: number; sharedComponentSheets: number };
}

export interface InteropCorpus extends Omit<CorpusConfig, 'cem'> {
  cem: InteropCemManifest;
}

export interface SsrCapabilityDecision {
  renderPath: 'ssr+client' | 'client-only';
  code: 'OEI1000' | 'OEI2000' | 'OEI2001';
  message: string;
}

export interface SsrComponentEvidence {
  tag: string;
  tagPresent: boolean;
  lightDomChildPresent: boolean;
  dsdTemplate: boolean;
  admission: { renderPath: string; reason: string } | null;
}

/** The ssr:true generated shadow host's SSR form (M11 complete vertical). */
export interface GeneratedSsrHostSsrEvidence {
  tag: string;
  id: string;
  /** The rendered host tag carries exactly the corpus host id. */
  idMatches: boolean;
  tagPresent: boolean;
  /** The canonical producer's one DSD spelling is present on the real build. */
  dsdTemplate: boolean;
  /** The page's light child lands AFTER `</template>` (native distribution). */
  lightChildAfterTemplate: boolean;
  /** The authored `<script>` payload never appears raw in the output. */
  rawScriptAbsent: boolean;
  /**
   * M09-2e / #1803 + P-1b: one canonical marked link per delivered sheet INSIDE
   * the DSD template (authored + shared component sheet), matching the build's
   * seeded delivery list for the tag.
   */
  styleLinks: {
    count: number;
    hrefs: readonly string[];
    insideTemplate: boolean;
    expected: readonly string[];
    authored: number;
    sharedComponentSheets: number;
  };
  admission: { renderPath: string; reason: string } | null;
}

/** The generated host's SSR form: a plain tag with the authored light children. */
export interface GeneratedHostSsrEvidence {
  tag: string;
  id: string;
  /** The rendered host tag carries exactly the corpus host id. */
  idMatches: boolean;
  tagPresent: boolean;
  lightCaptionPresent: boolean;
  lightChildrenPresent: Record<InteropFramework, boolean>;
  dsdTemplate: boolean;
  admission: { renderPath: string; reason: string } | null;
}

export interface SsrEvidence {
  htmlPath: string;
  fixture: { tag: string; tagPresent: boolean; dsdTemplate: boolean };
  foreignComponents: SsrComponentEvidence[];
  generatedHost: GeneratedHostSsrEvidence;
  generatedSsrHost: GeneratedSsrHostSsrEvidence;
}

export interface BrowserComponentEvidence {
  id: string;
  tag: string;
  placement: InteropPlacement;
  upgraded: boolean;
  propertyAttribute: boolean;
  event: boolean;
  slot: boolean;
  cssPart: boolean;
  root: boolean;
  upgradeOrder: boolean;
  identityPreserved: boolean;
  liveStatePreserved: boolean;
  propertyValue?: string | boolean;
  attributeValue?: string | null;
  assignedSlotNodes?: number;
}

export interface BrowserFreshComponentEvidence {
  id: string;
  tag: string;
  upgraded: boolean;
  propertyAttribute: boolean;
  event: boolean;
  slot: boolean;
  cssPart: boolean;
  root: boolean;
  upgradeOrder: boolean;
  propertyValue?: string | boolean;
  attributeValue?: string | null;
  assignedSlotNodes?: number;
}

/**
 * One foreign probe rendered as the generated host's light child. The seven
 * probes are the same contract as the two canonical placements; the extra
 * `eventReachedDocument` fact proves the probe's own composed event crosses the
 * generated host boundary to the document without any host-dispatched event.
 */
export interface GeneratedHostComponentEvidence {
  id: string;
  tag: string;
  framework: InteropFramework;
  upgraded: boolean;
  propertyAttribute: boolean;
  event: boolean;
  slot: boolean;
  cssPart: boolean;
  root: boolean;
  upgradeOrder: boolean;
  identityPreserved: boolean;
  liveStatePreserved: boolean;
  eventReachedDocument: boolean;
  propertyValue?: string | boolean;
  attributeValue?: string | null;
  assignedSlotNodes?: number;
}

/** Host-level facts that only the generated Native CE can provide (M09-3). */
export interface GeneratedHostEvidence {
  tag: string;
  id: string;
  /** The live host element carries exactly the corpus host id. */
  hostIdMatches: boolean;
  hostDefined: boolean;
  hostUpgraded: boolean;
  shadowRoot: boolean;
  captionSlotAssigned: boolean;
  defaultSlotAssigned: boolean;
  defaultSlotAssignedIds: string[];
  controlPartPresent: boolean;
  controlPartToken: string | null;
  authoredNoDomHandlerAttribute: boolean;
  authoredHandlerHits: number;
  authoredClickCrossedShadowBoundary: boolean;
  foreignTagsRegisteredBeforeFixtureClient: boolean;
  components: GeneratedHostComponentEvidence[];
}

/** The M11 new-host claim evidence: pre-definition DSD identity vs post-upgrade state. */
export interface GeneratedSsrHostBrowserEvidence {
  tag: string;
  /** The Playwright init-script snapshot never ran: unprovable, treated as red. */
  captureMissing: boolean;
  /** The generated class upgraded the host in place (`host instanceof ctor`). */
  upgraded: boolean;
  /** The DSD shadow root existed while the generated class was still undefined. */
  ssrRootBeforeDefinition: boolean;
  /** customElements.get(tag) was still undefined when the snapshot was taken. */
  undefinedAtCapture: boolean;
  /** The parser-adopted DSD root mode (must be `open`). */
  shadowRootMode: string | null;
  /** The SAME ShadowRoot object after upgrade (no replacement/attachShadow). */
  shadowRootIdentityPreserved: boolean;
  /** The SAME first/last shadow child objects after upgrade (no re-mount). */
  shadowNodesIdentityPreserved: boolean;
  /** Mutation records observed inside the SSR shadow root during the claim window. */
  claimMutations: number;
  /** The pre-definition SSR markup equals the live shadow markup after upgrade. */
  ssrMarkupPreserved: boolean;
  /** The SSR text carries the authored literal attribute values. */
  ssrTextMatchesAttributes: boolean;
  /** Client props (attribute replay) equal the SSR attribute values. */
  clientPropsMatch: boolean;
  /** Live shadow text equals the SSR text (content not re-rendered). */
  contentStableAfterUpgrade: boolean;
  /** The page light child is projected by the host's own slot after upgrade. */
  lightChildProjected: boolean;
  /** M09-2e / #1803 + P-1b: one marked link per delivered sheet before AND after claim. */
  styleLinkCount: number;
  /** The marked stylesheet hrefs in the shadow root after claim (seeded order). */
  styleLinkHrefs: readonly string[];
  /** The intended count (authored sheets + the shared component sheet). */
  styleLinkExpected: number;
  /** The declared sheet applied from the DSD link (computed color before definition). */
  styleApplied: boolean;
  /** The claim kept the declared link: no duplicate, no delete. */
  styleSurvivedClaim: boolean;
}

export interface BrowserEvidence {
  browser: BrowserName;
  /** The exact engine build reported by Playwright (LOCAL evidence, not CI identity). */
  browserVersion: string;
  childHost: boolean;
  components: BrowserComponentEvidence[];
  fresh: BrowserFreshComponentEvidence[];
  generatedHost: GeneratedHostEvidence;
  generatedSsrHost: GeneratedSsrHostBrowserEvidence;
  upgradeOrder: string[];
  pageErrors: string[];
}

/** One negative proof: the new-host claim check MUST go red under this mutation. */
export interface GeneratedSsrHostNegativeEvidence {
  browser: BrowserName;
  mode: 'wrong-props' | 'no-client-registration';
  /** The qualification failed with the expected new-host claim diagnostic. */
  red: boolean;
  /** The observed failure line (truncated) for the audit record. */
  observedFailure: string;
}

export interface InteropQualificationEvidence {
  schemaVersion: 1;
  source: 'tests/fixtures/web-component-interop/qualify.ts';
  corpus: {
    frameworks: InteropFramework[];
    componentCount: number;
    probes: InteropProbe[];
    placements: InteropPlacement[];
  };
  cem: { schemaVersion: string; tags: string[] };
  ssr: SsrEvidence;
  admission: Record<string, SsrCapabilityDecision>;
  browsers: Record<BrowserName, BrowserEvidence>;
  /** Three-engine negative controls for the new-host claim assertions. */
  generatedSsrHostNegatives: GeneratedSsrHostNegativeEvidence[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringField(value: Record<string, unknown>, key: string): string | undefined {
  return typeof value[key] === 'string' ? (value[key] as string) : undefined;
}

export function equalArrays(left: readonly unknown[], right: readonly unknown[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function validCustomElementTag(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(value);
}

/**
 * Validate the deliberately small CEM surface regenerated from the interop
 * corpus, fail-closed. The upstream CEM schema (npm:custom-elements-manifest)
 * owns the interchange TYPES (see InteropCemManifest), but its draft-07 JSON
 * schema cannot express this contract: it accepts empty `modules`, empty
 * module paths, empty declaration names, duplicate or non-hyphenated tag
 * names, and any `schemaVersion` string (verified against
 * custom-elements-manifest@2.1.0 schema.json with ajv@8.17.1). Swapping this
 * validator for schema validation would break the fail-closed corpus
 * contract, and layering both would duplicate validation — so runtime
 * validation stays here until the upstream schema expresses these invariants.
 * The shape follows CEM 1.0.0: javascript modules, class declarations,
 * custom-element tags, members, attributes, events, slots and CSS parts.
 */
export function validateCemManifest(raw: unknown): string[] {
  const errors: string[] = [];
  if (!isRecord(raw)) return ['manifest must be an object'];
  if (raw.schemaVersion !== '1.0.0') {
    errors.push('schemaVersion must be "1.0.0"');
  }

  const modules = raw.modules;
  if (!Array.isArray(modules) || modules.length === 0) {
    errors.push('modules must be a non-empty array');
    return errors;
  }

  const tags = new Set<string>();
  for (const [moduleIndex, moduleValue] of modules.entries()) {
    const modulePath = `modules[${moduleIndex}]`;
    if (!isRecord(moduleValue)) {
      errors.push(`${modulePath} must be an object`);
      continue;
    }
    if (moduleValue.kind !== 'javascript-module') {
      errors.push(`${modulePath}.kind must be "javascript-module"`);
    }
    if (!stringField(moduleValue, 'path')) {
      errors.push(`${modulePath}.path must be a non-empty string`);
    }

    const declarations = moduleValue.declarations;
    if (!Array.isArray(declarations) || declarations.length === 0) {
      errors.push(`${modulePath}.declarations must be a non-empty array`);
      continue;
    }
    for (const [declarationIndex, declarationValue] of declarations.entries()) {
      const declarationPath = `${modulePath}.declarations[${declarationIndex}]`;
      if (!isRecord(declarationValue)) {
        errors.push(`${declarationPath} must be an object`);
        continue;
      }
      if (declarationValue.kind !== 'class') {
        errors.push(`${declarationPath}.kind must be "class"`);
      }
      if (declarationValue.customElement !== true) {
        errors.push(`${declarationPath}.customElement must be true`);
      }
      const tag = declarationValue.tagName;
      if (!validCustomElementTag(tag)) {
        errors.push(`${declarationPath}.tagName must be a lowercase hyphenated tag`);
      } else if (tags.has(tag)) {
        errors.push(`${declarationPath}.tagName duplicates ${tag}`);
      } else {
        tags.add(tag);
      }
      if (!stringField(declarationValue, 'name')) {
        errors.push(`${declarationPath}.name must be a non-empty string`);
      }

      const superclass = declarationValue.superclass;
      if (!isRecord(superclass) || !stringField(superclass, 'name')) {
        errors.push(`${declarationPath}.superclass.name must be a non-empty string`);
      }

      const members = declarationValue.members;
      if (!Array.isArray(members)) {
        errors.push(`${declarationPath}.members must be an array`);
      } else {
        for (const [memberIndex, memberValue] of members.entries()) {
          const memberPath = `${declarationPath}.members[${memberIndex}]`;
          if (!isRecord(memberValue)) {
            errors.push(`${memberPath} must be an object`);
            continue;
          }
          if (!['field', 'method', 'getter', 'setter'].includes(String(memberValue.kind))) {
            errors.push(`${memberPath}.kind is not a CEM member kind`);
          }
          if (!stringField(memberValue, 'name')) {
            errors.push(`${memberPath}.name must be a non-empty string`);
          }
          if ('attribute' in memberValue && typeof memberValue.attribute !== 'string') {
            errors.push(`${memberPath}.attribute must be a string when present`);
          }
          if ('reflects' in memberValue && typeof memberValue.reflects !== 'boolean') {
            errors.push(`${memberPath}.reflects must be boolean when present`);
          }
        }
      }

      for (const field of ['attributes', 'events', 'slots', 'cssParts'] as const) {
        const entries = declarationValue[field];
        if (!Array.isArray(entries)) {
          errors.push(`${declarationPath}.${field} must be an array`);
          continue;
        }
        for (const [entryIndex, entryValue] of entries.entries()) {
          const entryPath = `${declarationPath}.${field}[${entryIndex}]`;
          if (
            !isRecord(entryValue) ||
            typeof entryValue.name !== 'string' ||
            (field !== 'slots' && entryValue.name.length === 0)
          ) {
            errors.push(`${entryPath}.name must be a non-empty string`);
          }
        }
      }
    }
  }
  return errors;
}

export function customElementTags(raw: unknown): string[] {
  if (!isRecord(raw) || !Array.isArray(raw.modules)) return [];
  const tags: string[] = [];
  for (const moduleValue of raw.modules) {
    if (!isRecord(moduleValue) || !Array.isArray(moduleValue.declarations)) {
      continue;
    }
    for (const declarationValue of moduleValue.declarations) {
      if (!isRecord(declarationValue) || declarationValue.customElement !== true) continue;
      const tag = declarationValue.tagName;
      if (typeof tag === 'string') tags.push(tag);
    }
  }
  return tags;
}

export function validateCorpusConfig(raw: unknown): string[] {
  const errors: string[] = [];
  if (!isRecord(raw)) return ['corpus must be an object'];
  if (raw.schemaVersion !== 1) errors.push('corpus schemaVersion must be 1');
  if (!stringField(raw, 'cem')) {
    errors.push('corpus cem must be a relative manifest path');
  }

  const application = raw.application;
  if (!isRecord(application)) {
    errors.push('corpus application must be an object');
  } else {
    for (const field of [
      'route',
      'fixtureTag',
      'childHostTag',
      'childHostId',
      'dependencyRootId',
    ]) {
      if (!stringField(application, field)) {
        errors.push(`corpus application.${field} must be a string`);
      }
    }
  }

  const components = raw.components;
  if (!Array.isArray(components) || components.length !== requiredFrameworks.length) {
    errors.push(`corpus components must contain exactly ${requiredFrameworks.length} entries`);
    return errors;
  }
  const seenFrameworks = new Set<string>();
  const seenTags = new Set<string>();
  for (const [index, componentValue] of components.entries()) {
    const path = `corpus.components[${index}]`;
    if (!isRecord(componentValue)) {
      errors.push(`${path} must be an object`);
      continue;
    }
    const framework = stringField(componentValue, 'framework');
    if (!framework || !(requiredFrameworks as readonly string[]).includes(framework)) {
      errors.push(`${path}.framework is unsupported`);
    } else if (seenFrameworks.has(framework)) {
      errors.push(`${path}.framework duplicates ${framework}`);
    } else {
      seenFrameworks.add(framework);
    }
    const tag = stringField(componentValue, 'tag');
    if (!validCustomElementTag(tag)) {
      errors.push(`${path}.tag is not a valid custom-element tag`);
    } else if (seenTags.has(tag)) errors.push(`${path}.tag duplicates ${tag}`);
    else seenTags.add(tag);

    for (const field of ['className', 'property', 'attribute', 'event', 'slotText', 'cssPart']) {
      if (!stringField(componentValue, field)) {
        errors.push(`${path}.${field} must be a string`);
      }
    }
    const placements = componentValue.placements;
    if (!Array.isArray(placements) || !equalArrays(placements, requiredPlacements)) {
      errors.push(`${path}.placements must be child and application-dependency in order`);
    }
    const probes = componentValue.probes;
    if (!Array.isArray(probes) || !equalArrays(probes, requiredProbes)) {
      errors.push(`${path}.probes must list every required probe in order`);
    }
    const ids = componentValue.ids;
    if (!isRecord(ids)) {
      errors.push(`${path}.ids must contain both placement ids`);
    } else {
      for (const placement of requiredPlacements) {
        if (!stringField(ids, placement)) {
          errors.push(`${path}.ids.${placement} must be a string`);
        }
      }
    }
  }
  if (!equalArrays([...seenFrameworks], requiredFrameworks)) {
    errors.push('corpus framework order must be native, lit, fast, stencil');
  }

  // The M09-3 generated-host block is validated with the same fail-closed
  // discipline as the canonical corpus: it is hand-maintained source, and a
  // missing or colliding id would silently turn a browser probe into a no-op.
  const generatedHost = raw.generatedHost;
  if (!isRecord(generatedHost)) {
    errors.push('corpus generatedHost must be an object');
    return errors;
  }
  for (const field of [
    'tag',
    'id',
    'lightCaptionId',
    'captionSlotName',
    'controlId',
    'controlPart',
    'hitsStateKey',
  ]) {
    if (!stringField(generatedHost, field)) {
      errors.push(`corpus.generatedHost.${field} must be a string`);
    }
  }
  const generatedHostTag = stringField(generatedHost, 'tag');
  if (!validCustomElementTag(generatedHostTag)) {
    errors.push('corpus.generatedHost.tag is not a valid custom-element tag');
  } else if (seenTags.has(generatedHostTag)) {
    errors.push(`corpus.generatedHost.tag collides with corpus component ${generatedHostTag}`);
  }

  const generatedIds = generatedHost.ids;
  if (!isRecord(generatedIds)) {
    errors.push('corpus.generatedHost.ids must cover native, lit, fast, stencil');
    return errors;
  }
  const usedIds = new Set<string>();
  for (const field of ['id', 'lightCaptionId', 'controlId']) {
    const value = stringField(generatedHost, field);
    if (value !== undefined) usedIds.add(value);
  }
  for (const component of components) {
    if (!isRecord(component) || !isRecord(component.ids)) continue;
    for (const placement of requiredPlacements) {
      const value = stringField(component.ids, placement);
      if (value !== undefined) usedIds.add(value);
    }
  }
  for (const framework of requiredFrameworks) {
    const id = stringField(generatedIds, framework);
    if (id === undefined) {
      errors.push(`corpus.generatedHost.ids.${framework} must be a string`);
      continue;
    }
    if (usedIds.has(id)) {
      errors.push(`corpus.generatedHost.ids.${framework} duplicates the DOM id ${id}`);
    }
    usedIds.add(id);
  }

  // The M11 generated-ssr-host block's authored facts, including the intended
  // style-link delivery. The href count is the contract the DSD assertion reads,
  // so a malformed delivery fact must fail here instead of weakening the run.
  const generatedSsrHost = raw.generatedSsrHost;
  if (!isRecord(generatedSsrHost)) {
    errors.push('corpus generatedSsrHost must be an object');
    return errors;
  }
  for (const field of [
    'tag',
    'id',
    'title',
    'note',
    'lightChildSlot',
    'lightChildText',
    'styleClass',
    'styleColor',
  ]) {
    if (!stringField(generatedSsrHost, field)) {
      errors.push(`corpus.generatedSsrHost.${field} must be a string`);
    }
  }
  const styleDelivery = generatedSsrHost.styleDelivery;
  if (!isRecord(styleDelivery)) {
    errors.push('corpus.generatedSsrHost.styleDelivery must be an object');
  } else {
    const counts: number[] = [];
    for (const field of ['authored', 'sharedComponentSheets'] as const) {
      const value = styleDelivery[field];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        errors.push(
          `corpus.generatedSsrHost.styleDelivery.${field} must be a non-negative integer`,
        );
      } else {
        counts.push(value);
      }
    }
    if (counts.length === 2 && counts[0] === 0 && counts[1] === 0) {
      errors.push('corpus.generatedSsrHost.styleDelivery must deliver at least one sheet');
    }
  }
  return errors;
}

/**
 * Resolve SSR admission without inventing a fallback. A missing or unknown
 * capability is an explicit client-only decision with a stable diagnostic.
 */
