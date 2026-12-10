/** Drive generated claim scenarios and record mutations, identity and ownership. */

import ts from 'typescript';
import { __h, __t } from '../../../element/src/server.ts';
import * as compiledRuntime from '../../../element/src/internal/compiled/leaf-runtime.ts';
import { compileServerComponentModule } from '../../src/internal/compiler/semantic-core/server-component.ts';
import {
  FILE,
  SOURCE,
  SYNC_LEAF_SOURCE,
  buildNodeSsr,
  generatedModule,
  harnessModule,
} from './generated-leaf.claim.browser-testlib.ts';
import type { MutationNote, RangeNote, SiteNote } from './generated-leaf.claim.browser-testlib.ts';

export interface ClaimStep {
  readonly mutations: readonly MutationNote[];
  readonly error: string | null;
  readonly labels: readonly string[];
  readonly interiors: readonly (readonly string[])[];
  readonly texts: readonly string[];
  readonly checks: Readonly<Record<string, boolean>>;
  readonly sites: readonly SiteNote[];
  readonly ranges: readonly RangeNote[];
  readonly subscriptions: number;
  readonly unsubscribed: number;
  readonly html: string;
}

export interface ClaimRun {
  readonly steps: readonly ClaimStep[];
}

export async function runClaim(
  page: Page,
  moduleCode: string,
  scenario: string,
  html = '',
): Promise<ClaimRun> {
  await page.addScriptTag({ content: harnessModule(moduleCode, { exposeRangeClaims: true }) });
  return page.evaluate(
    ({ scenario, html }) => {
      interface SignalLike<T> {
        value: T;
      }
      interface Scope {
        readonly disposed: boolean;
        dispose(detach?: boolean): void;
      }
      interface Projection {
        readonly region: number;
        readonly owner: Scope;
        readonly nodes: readonly Node[];
        dispose(detach?: boolean): void;
      }
      interface ClaimRecord {
        readonly projection: Projection;
        readonly subscriptions: number;
      }
      interface RangeClaim {
        readonly ordinal: number;
        readonly owner: Scope;
        readonly start: Node;
        readonly end: Node;
        readonly interior: readonly Node[];
      }
      interface Probe {
        readonly subscriptions: number;
        readonly unsubscribed: number;
      }
      interface Runtime {
        claimRecipe(owner: unknown, recipe: unknown, parent: Node): Projection;
        insertRecipe(owner: unknown, recipe: unknown, parent: Node): Projection;
        claimLog: ClaimRecord[];
        LifetimeScope: new () => Scope;
        signal<T>(value: T): SignalLike<T>;
        runtimeProbe: { snapshot(): Probe; reset(): void };
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (
        window as unknown as {
          __oeModule: Record<string, (owner: unknown, host: unknown) => unknown>;
        }
      ).__oeModule;
      const ranges = () => (window as unknown as { __oeRangeClaims: RangeClaim[] }).__oeRangeClaims;
      const host = document.getElementById('host') as HTMLElement;
      const emptyChecks: Record<string, boolean> = {};

      function hostFor(
        bindings: Record<string, unknown> = {},
        props: Record<string, unknown> = {},
      ) {
        return { props, bindings, propsChanged: runtime.signal(0) };
      }
      function labelOf(node: Node): string {
        if (node.nodeType === 8) return node.nodeValue ?? '';
        if (node.nodeType === 3) return JSON.stringify(node.nodeValue);
        if (node.nodeType === 1) return (node as Element).localName;
        return String(node.nodeType);
      }
      function labels(node: Node): string[] {
        return [...node.childNodes].map(labelOf);
      }
      function nestedMarkers(node: Node): string[] {
        const found: string[] = [];
        const walk = (current: Node, top: boolean) => {
          for (const child of current.childNodes) {
            if (!top && child.nodeType === 8) {
              const value = child.nodeValue ?? '';
              if (value.startsWith('oe:r:') || value.startsWith('oe:/r:')) found.push(value);
            }
            if (child.nodeType === 1) walk(child, false);
          }
        };
        walk(node, true);
        return found;
      }
      function sameList(before: readonly Node[], parent: Node): boolean {
        const after = [...parent.childNodes];
        return (
          before.length === after.length && before.every((node, index) => node === after[index])
        );
      }
      function resetLogs(): void {
        runtime.claimLog.length = 0;
        ranges().length = 0;
        runtime.runtimeProbe.reset();
      }
      function noteOf(record: MutationRecord): MutationNote {
        return {
          type: record.type,
          target: record.target.nodeName,
          attribute: record.attributeName,
        };
      }
      function observe(
        root: Node,
        fn: () => void,
      ): { notes: MutationNote[]; error: string | null } {
        const notes: MutationNote[] = [];
        const observer = new MutationObserver((list) => {
          for (const record of list) notes.push(noteOf(record));
        });
        observer.observe(root, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
        });
        let error: string | null = null;
        try {
          fn();
        } catch (caught) {
          error = caught instanceof Error ? caught.message : String(caught);
        }
        for (const record of observer.takeRecords()) notes.push(noteOf(record));
        observer.disconnect();
        return { notes, error };
      }
      function sitesOf(claimed: Projection): SiteNote[] {
        const inners = runtime.claimLog.filter((record) => record.projection !== claimed);
        return inners.map((record, index) => ({
          region: record.projection.region,
          subscriptions: record.subscriptions,
          distinctFromRoot:
            record.projection.owner !== claimed.owner &&
            record.projection.region !== claimed.region,
          distinctFromOthers: inners.every(
            (other, otherIndex) =>
              otherIndex === index ||
              (other.projection.owner !== record.projection.owner &&
                other.projection.region !== record.projection.region),
          ),
        }));
      }
      function rangesOf(rootOwner: Scope): RangeNote[] {
        return ranges().map((range, index, all) => ({
          ordinal: range.ordinal,
          distinctOwner:
            range.owner !== rootOwner &&
            all.every((other, otherIndex) => otherIndex === index || other.owner !== range.owner),
        }));
      }
      function stepFrom(
        observed: { notes: MutationNote[]; error: string | null },
        claimed: Projection | undefined,
        fields: Partial<ClaimStep> = {},
      ): ClaimStep {
        const probe = runtime.runtimeProbe.snapshot();
        return {
          mutations: observed.notes,
          error: observed.error,
          labels: fields.labels ?? [],
          interiors: fields.interiors ?? [],
          texts: fields.texts ?? [],
          checks: fields.checks ?? emptyChecks,
          sites: claimed === undefined ? [] : sitesOf(claimed),
          ranges: claimed === undefined ? [] : rangesOf(claimed.owner),
          subscriptions: probe.subscriptions,
          unsubscribed: fields.unsubscribed ?? probe.unsubscribed,
          html: host.innerHTML,
        };
      }
      function mountOf(create: (owner: Scope) => unknown): {
        scope: Scope;
        recipe: unknown;
        mounted: Projection;
      } {
        host.replaceChildren();
        const scope = new runtime.LifetimeScope();
        const recipe = create(scope);
        const mounted = runtime.insertRecipe(scope, recipe, host);
        return { scope, recipe, mounted };
      }

      if (scenario === 'empty' || scenario === 'empty-extra' || scenario === 'cased') {
        host.innerHTML = html;
        const scope = new runtime.LifetimeScope();
        const factory =
          scenario === 'cased' ? factories.createCasedRecipe! : factories.createEmptyRecipe!;
        const recipe = factory(scope, hostFor());
        const nodes = [...host.childNodes];
        resetLogs();
        let claimed: Projection | undefined;
        const observed = observe(host, () => {
          claimed = runtime.claimRecipe(scope, recipe, host);
        });
        const checks = {
          unchanged: sameList(nodes, host),
          adopted:
            claimed !== undefined && claimed.nodes.every((node, index) => node === nodes[index]),
        };
        claimed?.dispose(false);
        scope.dispose(false);
        return { steps: [stepFrom(observed, claimed, { checks })] };
      }

      if (scenario === 'twice' || scenario === 'flat' || scenario === 'flat-swapped') {
        const factory =
          scenario === 'twice' ? factories.createTwiceRecipe! : factories.createFlatRecipe!;
        const { scope, recipe, mounted } = mountOf((owner) => factory(owner, hostFor()));
        const div = mounted.nodes[0]!;
        const before = [...div.childNodes];
        mounted.dispose(false);
        if (scenario === 'flat-swapped') before[0]!.appendChild(before[0]!.firstChild!);
        const interiorsBefore = before.map((span) => [...span.childNodes]);
        resetLogs();
        let claimed: Projection | undefined;
        const observed = observe(host, () => {
          claimed = runtime.claimRecipe(scope, recipe, host);
        });
        if (claimed === undefined) {
          const checks = {
            unchanged: sameList(before, div),
            interiors: interiorsBefore.every((children, index) =>
              sameList(children, before[index]!),
            ),
          };
          return { steps: [stepFrom(observed, undefined, { checks })] };
        }
        const inners = runtime.claimLog.filter((record) => record.projection !== claimed);
        const marker = 'oe:r:0|b|oe:/r:0|oe:r:1|i|oe:/r:1';
        const flat = '"x"|i';
        const checks: Record<string, boolean> = {
          rootIdentity: claimed.nodes[0] === div,
          childIdentity: sameList(before, div),
          interiors: interiorsBefore.every((children, index) => sameList(children, before[index]!)),
          twoSites: inners.length === 2,
        };
        const labelsNow = labels(div);
        const interiorsNow = before.map((span) => labels(span));
        const textsNow = before.flatMap((span) =>
          [...span.childNodes]
            .filter((node) => node.nodeType === 1)
            .map((node) => node.textContent ?? ''),
        );
        inners[0]?.projection.dispose(true);
        const second = inners[1]?.projection.nodes[0];
        checks.firstDetached = inners[0]?.projection.nodes[0]?.parentNode === null;
        checks.secondStays = second?.parentNode === div;
        checks.secondLive = inners[1]?.projection.owner.disposed === false;
        checks.secondOrder =
          (second === undefined ? '' : labels(second).join('|')) ===
          (scenario === 'twice' ? marker : flat);
        return {
          steps: [
            stepFrom(observed, claimed, {
              labels: labelsNow,
              interiors: interiorsNow,
              texts: textsNow,
              checks,
            }),
          ],
        };
      }

      if (scenario === 'repeat' || scenario === 'repeat-subscriptions') {
        const label = runtime.signal('a');
        const { scope, recipe, mounted } = mountOf((owner) =>
          factories.createRepeatRecipe!(owner, hostFor({ label })),
        );
        const root = mounted.nodes[0]!;
        const section = root.childNodes[0]!;
        const aside = root.childNodes[1]!;
        const sectionBefore = [...section.childNodes];
        const asideBefore = [...aside.childNodes];
        mounted.dispose(false);
        resetLogs();
        let claimed: Projection | undefined;
        const observed = observe(host, () => {
          claimed = runtime.claimRecipe(scope, recipe, host);
        });
        if (claimed === undefined) return { steps: [stepFrom(observed, undefined)] };
        const inners = runtime.claimLog.filter((record) => record.projection !== claimed);
        const sectionSite = inners.find(
          (record) => record.projection.nodes[0] === sectionBefore[0],
        );
        const asideSite = inners.find((record) => record.projection.nodes[0] === asideBefore[0]);
        let unsubscribed = 0;
        const checks: Record<string, boolean> = {
          rootIdentity: claimed.nodes[0] === root,
          sectionIdentity: sameList(sectionBefore, section),
          asideIdentity: sameList(asideBefore, aside),
          twoSites: sectionSite !== undefined && asideSite !== undefined,
          distinctOwners: sectionSite?.projection.owner !== asideSite?.projection.owner,
          distinctRegions: sectionSite?.projection.region !== asideSite?.projection.region,
          order: labels(section).join('|') === 'b|i' && labels(aside).join('|') === 'b|i',
          nestedClear: nestedMarkers(root).length === 0,
        };
        const labelsNow = labels(root);
        const interiorsNow = [labels(section), labels(aside)];
        if (scenario === 'repeat') {
          label.value = 'z';
          checks.bothUpdated =
            sectionBefore[0]?.textContent === 'z' && asideBefore[0]?.textContent === 'z';
          checks.orderAfterUpdate =
            sameList(sectionBefore, section) && sameList(asideBefore, aside);
          sectionSite?.projection.dispose(true);
          checks.sectionCleared = section.childNodes.length === 0;
          checks.asideStays = sameList(asideBefore, aside);
          checks.asideLive = asideSite?.projection.owner.disposed === false;
          label.value = 'q';
          checks.asideOnly = asideBefore[0]?.textContent === 'q';
        } else {
          const beforeClose = runtime.runtimeProbe.snapshot().unsubscribed;
          claimed.dispose(false);
          unsubscribed = runtime.runtimeProbe.snapshot().unsubscribed - beforeClose;
          label.value = 'z';
          checks.closed =
            sectionBefore[0]?.textContent === 'a' && asideBefore[0]?.textContent === 'a';
          checks.domStays = sameList(sectionBefore, section) && sameList(asideBefore, aside);
        }
        return {
          steps: [
            stepFrom(observed, claimed, {
              labels: labelsNow,
              interiors: interiorsNow,
              texts: [sectionBefore[0]?.textContent ?? '', asideBefore[0]?.textContent ?? ''],
              checks,
              unsubscribed,
            }),
          ],
        };
      }

      if (scenario === 'adversarial') {
        const steps: ClaimStep[] = [];
        const runShape = (create: (owner: Scope) => unknown, outer: boolean) => {
          const { scope, recipe, mounted } = mountOf(create);
          const div = mounted.nodes[0]!;
          const target = outer ? div.childNodes[0]! : div;
          const before = [...target.childNodes];
          mounted.dispose(false);
          resetLogs();
          let claimed: Projection | undefined;
          const observed = observe(host, () => {
            claimed = runtime.claimRecipe(scope, recipe, host);
          });
          if (claimed === undefined) {
            steps.push(stepFrom(observed, undefined));
            return;
          }
          const paragraph = before[1];
          const section = before[4];
          const inner = section?.childNodes[0];
          steps.push(
            stepFrom(observed, claimed, {
              labels: labels(target),
              interiors: inner === undefined ? [] : [labels(inner)],
              texts: [paragraph?.textContent ?? '', inner?.textContent ?? ''],
              checks: {
                identity: sameList(before, target),
                oneLayer: nestedMarkers(target).length === 0,
                paragraph: paragraph?.textContent === 'a',
                innerOrder: inner === undefined ? false : labels(inner).join('|') === 'b|i',
                wrappedChild: outer
                  ? div.childNodes.length === 1 && claimed.nodes[0] === div
                  : true,
              },
            }),
          );
        };
        runShape((owner) => factories.createAdversarialRecipe!(owner, hostFor()), false);
        runShape((owner) => factories.createWrappedRecipe!(owner, hostFor()), true);
        return { steps };
      }

      if (scenario === 'mixed') {
        const { scope, recipe, mounted } = mountOf((owner) =>
          factories.createMixedRecipe!(owner, hostFor()),
        );
        const div = mounted.nodes[0]!;
        const before = [...div.childNodes];
        mounted.dispose(false);
        resetLogs();
        let claimed: Projection | undefined;
        const observed = observe(host, () => {
          claimed = runtime.claimRecipe(scope, recipe, host);
        });
        if (claimed === undefined) return { steps: [stepFrom(observed, undefined)] };
        const chip = runtime.claimLog.find(
          (record) => record.projection !== claimed && record.projection.nodes[0] === before[1],
        );
        return {
          steps: [
            stepFrom(observed, claimed, {
              labels: labels(div),
              texts: before.map((node) => node.textContent ?? ''),
              checks: {
                identity: sameList(before, div),
                rootIdentity: claimed.nodes[0] === div,
                chip: chip !== undefined,
                chipOwner: chip !== undefined && chip.projection.owner !== claimed.owner,
                chipRegion: chip !== undefined && chip.projection.region !== claimed.region,
                chipNode: chip?.projection.nodes[0] === before[1],
              },
            }),
          ],
        };
      }

      if (scenario === 'bound') {
        const label = runtime.signal('a');
        const flag = runtime.signal(false);
        const { scope, recipe, mounted } = mountOf((owner) =>
          factories.createBoundRecipe!(owner, hostFor({ label, flag })),
        );
        const paragraph = mounted.nodes[0] as HTMLElement;
        const text = paragraph.firstChild;
        mounted.dispose(false);
        resetLogs();
        let claimed: Projection | undefined;
        const observed = observe(host, () => {
          claimed = runtime.claimRecipe(scope, recipe, host);
        });
        if (claimed === undefined) return { steps: [stepFrom(observed, undefined)] };
        const opened = runtime.runtimeProbe.snapshot().subscriptions;
        label.value = 'b';
        flag.value = true;
        const liveText = paragraph.textContent;
        const liveAttr = paragraph.getAttribute('data-n');
        const liveHidden = paragraph.hasAttribute('hidden');
        const beforeClose = runtime.runtimeProbe.snapshot().unsubscribed;
        claimed.dispose(false);
        const closed = runtime.runtimeProbe.snapshot().unsubscribed - beforeClose;
        label.value = 'c';
        flag.value = false;
        return {
          steps: [
            stepFrom(observed, claimed, {
              labels: labels(host),
              texts: [liveText ?? '', paragraph.textContent ?? ''],
              checks: {
                identity: claimed.nodes[0] === paragraph && paragraph.firstChild === text,
                textUpdated: liveText === 'b',
                attributeUpdated: liveAttr === 'b',
                hiddenOn: liveHidden,
                frozenText: paragraph.textContent === 'b',
                frozenAttr: paragraph.getAttribute('data-n') === 'b',
                frozenHidden: paragraph.hasAttribute('hidden'),
                domStays: host.firstChild === paragraph,
              },
              unsubscribed: closed,
              subscriptions: opened,
            }),
          ],
        };
      }

      if (scenario === 'echo') {
        const label = runtime.signal('a');
        const { scope, recipe, mounted } = mountOf((owner) =>
          factories.createEchoRecipe!(owner, hostFor({ label })),
        );
        const div = mounted.nodes[0]!;
        const before = [...div.childNodes];
        mounted.dispose(false);
        resetLogs();
        let claimed: Projection | undefined;
        const observed = observe(host, () => {
          claimed = runtime.claimRecipe(scope, recipe, host);
        });
        if (claimed === undefined) return { steps: [stepFrom(observed, undefined)] };
        const inners = runtime.claimLog.filter((record) => record.projection !== claimed);
        const beforeClose = runtime.runtimeProbe.snapshot().unsubscribed;
        inners[0]?.projection.dispose(false);
        const closedOne = runtime.runtimeProbe.snapshot().unsubscribed - beforeClose;
        label.value = 'q';
        const firstText = before[0]?.textContent ?? '';
        const secondText = before[1]?.textContent ?? '';
        const beforeRest = runtime.runtimeProbe.snapshot().unsubscribed;
        claimed.dispose(false);
        const closedRest = runtime.runtimeProbe.snapshot().unsubscribed - beforeRest;
        label.value = 'r';
        return {
          steps: [
            stepFrom(observed, claimed, {
              labels: labels(div),
              texts: [firstText, secondText, before[1]?.textContent ?? ''],
              checks: {
                identity: sameList(before, div),
                twoSites: inners.length === 2,
                firstFrozen: firstText === 'a',
                secondUpdated: secondText === 'q',
                restFrozen: before[1]?.textContent === 'q',
                domStays: sameList(before, div),
              },
              unsubscribed: closedOne + closedRest,
            }),
          ],
        };
      }

      if (scenario === 'focus') {
        const { scope, recipe, mounted } = mountOf((owner) =>
          factories.createFieldRecipe!(owner, hostFor()),
        );
        const input = mounted.nodes[0] as HTMLInputElement;
        mounted.dispose(false);
        input.focus();
        input.setSelectionRange(1, 4);
        resetLogs();
        let claimed: Projection | undefined;
        const observed = observe(host, () => {
          claimed = runtime.claimRecipe(scope, recipe, host);
        });
        if (claimed === undefined) return { steps: [stepFrom(observed, undefined)] };
        return {
          steps: [
            stepFrom(observed, claimed, {
              labels: labels(host),
              texts: [input.value, String(input.selectionStart), String(input.selectionEnd)],
              checks: {
                sameNode: claimed.nodes[0] === input && host.firstChild === input,
                focused: document.activeElement === input,
                selection: input.selectionStart === 1 && input.selectionEnd === 4,
                value: input.value === 'hello',
              },
            }),
          ],
        };
      }

      if (scenario === 'sync') {
        host.innerHTML = html;
        const paragraph = host.firstElementChild as HTMLElement;
        const text = [...paragraph.childNodes].find((node) => node.nodeType === 3) ?? null;
        let name = 'seed';
        let reads = 0;
        const props = {
          get name() {
            reads += 1;
            return name;
          },
        };
        const propsChanged = runtime.signal(0);
        const scope = new runtime.LifetimeScope();
        const liveRecipe = factories.createLeafRecipe!(scope, {
          props,
          bindings: {},
          propsChanged,
        });
        resetLogs();
        let claimed: Projection | undefined;
        const observed = observe(host, () => {
          claimed = runtime.claimRecipe(scope, liveRecipe, host);
        });
        if (claimed === undefined) return { steps: [stepFrom(observed, undefined)] };
        const opened = runtime.runtimeProbe.snapshot().subscriptions;
        const seedText = text?.nodeValue ?? '';
        const claimReads = reads;
        name = 'next';
        const update = observe(host, () => {
          propsChanged.value += 1;
        });
        const updatedOnce =
          update.error === null &&
          update.notes.length === 1 &&
          update.notes[0]!.type === 'characterData';
        const updateReads = reads - claimReads;
        const nextText = text?.nodeValue ?? '';
        const beforeClose = runtime.runtimeProbe.snapshot().unsubscribed;
        claimed.dispose(false);
        const closed = runtime.runtimeProbe.snapshot().unsubscribed - beforeClose;
        name = 'later';
        propsChanged.value += 1;
        return {
          steps: [
            stepFrom(observed, claimed, {
              labels: labels(host),
              texts: [seedText, nextText, text?.nodeValue ?? ''],
              checks: {
                sameParagraph: claimed.nodes[0] === paragraph,
                sameText: text !== null && paragraph.contains(text),
                seed: seedText === 'seed',
                next: nextText === 'next',
                updatedOnce,
                claimReadOnce: claimReads === 1,
                updateReadOnce: updateReads === 1,
                closed: text?.nodeValue === 'next',
                id: paragraph.getAttribute('id') === 'leaf',
              },
              subscriptions: opened,
              unsubscribed: closed,
            }),
          ],
        };
      }

      if (scenario === 'ssr-directory') {
        // `html` was produced by the generated `Deep__ssr()` in Node and is
        // only parsed here. No mount runs in this branch: every node below is
        // the browser parser's product of the server bytes.
        host.innerHTML = html;
        const div = host.firstElementChild as HTMLElement;
        const divChildren = [...div.childNodes];
        const article = div.children[0] as HTMLElement;
        const aside = div.children[1] as HTMLElement;
        const articleChildren = [...article.childNodes];
        const asideChildren = [...aside.childNodes];
        const scope = new runtime.LifetimeScope();
        const recipe = factories.createDeepRecipe!(scope, hostFor());
        resetLogs();
        let claimed: Projection | undefined;
        const observed = observe(host, () => {
          claimed = runtime.claimRecipe(scope, recipe, host);
        });
        if (claimed === undefined) return { steps: [stepFrom(observed, undefined)] };
        const claims = ranges();
        const first = claims[0];
        const second = claims[1];
        const checks: Record<string, boolean> = {
          parsedIdentity: claimed.nodes[0] === div && host.firstChild === div,
          twoRanges: claims.length === 2,
          ordinalOrder: claims.map((range) => range.ordinal).join(',') === '0,1',
          startEndIdentity:
            first?.start === divChildren[0] &&
            first?.end === divChildren[2] &&
            second?.start === divChildren[3] &&
            second?.end === divChildren[5],
          interiorIdentity: first?.interior[0] === article && second?.interior[0] === aside,
          deepIdentity: sameList(articleChildren, article) && sameList(asideChildren, aside),
          deepOrder:
            labels(article).join('|') === 'p|p' &&
            labels(aside).join('|') === 'i|i' &&
            articleChildren.map((node) => node.textContent).join('|') === 'one|two' &&
            asideChildren.map((node) => node.textContent).join('|') === 'a|b',
          noNestedMarkers: nestedMarkers(div).length === 0,
          rangeOwners:
            first !== undefined &&
            second !== undefined &&
            first.owner !== claimed.owner &&
            second.owner !== claimed.owner &&
            first.owner !== second.owner,
        };
        claimed.dispose(false);
        checks.domStaysAfterDispose = host.firstChild === div && sameList(divChildren, div);
        checks.ownersClosed =
          claimed.owner.disposed &&
          first?.owner.disposed === true &&
          second?.owner.disposed === true;

        // The same server bytes go through a second parse to prove detach
        // dispose; the input is still SSR HTML, not a generated mount tree.
        const detachHost = document.createElement('div');
        detachHost.innerHTML = html;
        document.body.appendChild(detachHost);
        const detachScope = new runtime.LifetimeScope();
        const detachRecipe = factories.createDeepRecipe!(detachScope, hostFor());
        resetLogs();
        let detached: Projection | undefined;
        const detachObserved = observe(detachHost, () => {
          detached = runtime.claimRecipe(detachScope, detachRecipe, detachHost);
        });
        if (detached === undefined) {
          return {
            steps: [stepFrom(observed, claimed, { checks }), stepFrom(detachObserved, undefined)],
          };
        }
        const detachClaims = ranges();
        const detachChecks: Record<string, boolean> = {
          claimClean: detachObserved.error === null && detachObserved.notes.length === 0,
        };
        detached.dispose(true);
        detachChecks.detachCleared = detachHost.childNodes.length === 0;
        detachChecks.rootDisposed = detached.owner.disposed;
        detachChecks.rangesDisposed = detachClaims.every((range) => range.owner.disposed);
        detachHost.remove();
        return {
          steps: [
            stepFrom(observed, claimed, {
              labels: labels(div),
              interiors: [labels(article), labels(aside)],
              texts: [article.textContent ?? '', aside.textContent ?? ''],
              checks,
            }),
            stepFrom(detachObserved, detached, { checks: detachChecks }),
          ],
        };
      }

      return { steps: [] };
    },
    { scenario, html },
  );
}

export function serverLeaf(): { code: string; html: string; generatedHasHtmlReturn: boolean } {
  const compiled = compileServerComponentModule(SYNC_LEAF_SOURCE, FILE);
  if (compiled === null) throw new Error('server compiler returned null for the synchronous leaf');
  const withoutImport = compiled.code.replace(/^import .*$/m, '');
  const javascript = ts
    .transpileModule(withoutImport, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    })
    .outputText.replace(/^export function /m, 'function ');
  const render = new Function('__h', '__t', `${javascript}\nreturn Leaf;`) as (
    h: typeof __h,
    t: typeof __t,
  ) => (props: { name: string }) => unknown;
  const html = render(__h, __t)({ name: 'seed' });
  if (typeof html !== 'string') throw new Error(`server leaf returned ${typeof html}`);
  return {
    code: compiled.code,
    html,
    generatedHasHtmlReturn: generatedModule(SYNC_LEAF_SOURCE).includes('__h('),
  };
}

export const ORDER_MODULE = generatedModule(SOURCE);

export const SYNC_MODULE = generatedModule(SYNC_LEAF_SOURCE);

export const SSR_EXPORT = /^export function ([\w$]+)\(/gm;

export const RUNTIME_IMPORT = /^import \{([^}]+)\} from [^;]+;$/m;

export function generatedLeafSsr(): string {
  const exported = [...SYNC_MODULE.matchAll(SSR_EXPORT)].map((match) => match[1]!);
  const importMatch = SYNC_MODULE.match(RUNTIME_IMPORT);
  if (importMatch === null) throw new Error('generated leaf module has no runtime import');
  const imported = importMatch[1]!
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  const body = SYNC_MODULE.replace(
    RUNTIME_IMPORT,
    `const { ${imported.join(', ')} } = __oe_runtime;`,
  ).replace(/^export function /gm, 'function ');
  const factory = new Function(
    '__oe_runtime',
    `"use strict";\n${body}\nreturn { ${exported.join(', ')} };`,
  ) as (runtime: Record<string, unknown>) => Record<string, unknown>;
  const loaded = factory({ ...compiledRuntime });
  const render = loaded.Leaf__ssr;
  if (typeof render !== 'function') throw new Error('generated Leaf__ssr is missing');
  return (render as (props: Record<string, unknown>, host: unknown) => string)(
    { name: 'seed' },
    { bindings: {} },
  );
}

export let deepSsrPromise: Promise<string> | null = null;

export function deepSsr(): Promise<string> {
  deepSsrPromise ??= buildNodeSsr(ORDER_MODULE);
  return deepSsrPromise;
}
