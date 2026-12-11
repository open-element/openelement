/** Browser claims of generated mount output and Node-produced server HTML. */
import { chromium, firefox, webkit, type Browser, type BrowserType, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildClaimFixture, type ClaimWindow } from './generated-leaf.claim-browser-fixture.ts';
import { engines } from './generated-leaf.claim.browser-testlib.ts';
import { registerCompositionSsrCases } from './generated-leaf.composition-ssr-browser-cases.ts';

const browserTypes = [chromium, firefox, webkit];
const browsers = new Map<BrowserType, Promise<Browser>>();
let fixture: Awaited<ReturnType<typeof buildClaimFixture>>;
beforeAll(async () => {
  fixture = await buildClaimFixture();
}, 180_000);
afterAll(async () => {
  for (const result of await Promise.allSettled(browsers.values())) {
    if (result.status === 'fulfilled') await result.value.close();
  }
});

function browserFor(type: BrowserType): Promise<Browser> {
  let launch = browsers.get(type);
  if (launch === undefined) {
    launch = type.launch();
    browsers.set(type, launch);
  }
  return launch;
}

async function runInFreshDocument<Result>(page: Page, run: (page: Page) => Promise<Result>) {
  // Reuse the tab. Navigation gives every scenario a fresh DOM and JS realm.
  await page.goto('data:text/html,<!doctype html><main></main>', { waitUntil: 'domcontentloaded' });
  await page.addScriptTag({ content: fixture.browser });
  return run(page);
}

for (const engine of engines()) {
  const type = browserTypes.find((type) => type.name() === engine.name)!;
  describe(`M07-2 browser clean-path claim in ${engine.name}`, () => {
    let page: Page;
    beforeAll(async () => {
      page = await (await browserFor(type)).newPage();
    }, 180_000);
    afterAll(() => page?.close());

    const withPage = <Result>(run: (page: Page) => Promise<Result>) =>
      runInFreshDocument(page, run);

    test('same recipe inserted twice keeps order, identity, and independent owners with 0 mutations', async () => {
      for (const form of ['Twice', 'Flat'] as const) {
        const result = await withPage((page) => {
          expect(page.context().browser()?.version()).toBeTruthy();
          return page.evaluate((name) => {
            const runtime = (window as unknown as ClaimWindow).__oeClaim;
            const host = document.querySelector('main')!;
            const {
              scope,
              recipe,
              nodes: [div],
            } = runtime.mountThenBorrow(host, (owner) =>
              runtime[`create${name}Recipe`](owner, runtime.hostFor()),
            );
            const before = [...div!.childNodes];
            const children = before.map((span) => [...span.childNodes]);
            const {
              value: root,
              error,
              mutations,
            } = runtime.observe(host, () => runtime.claimRecipe(scope, recipe, host));
            const [first, second] = runtime.projections.filter((projection) => projection !== root);
            const labels = runtime.labels(div!);
            const interiors = before.map(runtime.labels);
            const texts = before.flatMap((span) =>
              [...span.childNodes]
                .filter((node) => node.nodeType === 1)
                .map((node) => node.textContent),
            );
            const identities =
              root?.nodes[0] === div &&
              runtime.sameNodes(before, div!) &&
              children.every((nodes, index) => runtime.sameNodes(nodes, before[index]!));
            const distinct =
              new Set([root?.owner, first?.owner, second?.owner]).size === 3 &&
              new Set([root?.region, first?.region, second?.region]).size === 3;
            first?.dispose(true);
            return {
              error,
              mutations,
              labels,
              interiors,
              texts,
              identities,
              distinct,
              sites: runtime.projections.length - 1,
              firstDetached: first?.nodes[0]?.parentNode === null,
              secondStays: second?.nodes[0]?.parentNode === div,
              secondLive: second?.owner.disposed === false,
              secondOrder: second && runtime.labels(second.nodes[0]!),
            };
          }, form);
        });
        const interior =
          form === 'Twice' ? ['oe:r:0', 'b', 'oe:/r:0', 'oe:r:1', 'i', 'oe:/r:1'] : ['"x"', 'i'];
        expect(result).toEqual({
          error: null,
          mutations: [],
          labels: ['span', 'span'],
          interiors: [interior, interior],
          texts: form === 'Twice' ? ['x', 'y', 'x', 'y'] : ['y', 'y'],
          identities: true,
          distinct: true,
          sites: 2,
          firstDetached: true,
          secondStays: true,
          secondLive: true,
          secondOrder: interior,
        });
      }
    });

    test('a reordered insertion fails before either projection writes', async () => {
      const result = await withPage((page) =>
        page.evaluate(() => {
          const runtime = (window as unknown as ClaimWindow).__oeClaim;
          const host = document.querySelector('main')!;
          const {
            scope,
            recipe,
            nodes: [div],
          } = runtime.mountThenBorrow(host, (owner) =>
            runtime.createFlatRecipe(owner, runtime.hostFor()),
          );
          const before = [...div!.childNodes];
          before[0]!.appendChild(before[0]!.firstChild!);
          const children = before.map((span) => [...span.childNodes]);
          const { error, mutations } = runtime.observe(host, () =>
            runtime.claimRecipe(scope, recipe, host),
          );
          return {
            error,
            mutations,
            subscriptions: runtime.runtimeProbe.snapshot().subscriptions,
            identity:
              runtime.sameNodes(before, div!) &&
              children.every((nodes, index) => runtime.sameNodes(nodes, before[index]!)),
          };
        }),
      );
      expect(result.error).toContain('OEIR_LEAF_CLAIM_MISMATCH');
      expect(result).toMatchObject({ mutations: [], subscriptions: 0, identity: true });
    });

    test('an empty fragment only adopts an empty parent', async () => {
      const result = await withPage((page) =>
        page.evaluate(() => {
          const runtime = (window as unknown as ClaimWindow).__oeClaim;
          const host = document.querySelector('main')!;
          return ['', 'x'].map((html) => {
            host.innerHTML = html;
            const scope = new runtime.LifetimeScope();
            const recipe = runtime.createEmptyRecipe(scope, runtime.hostFor());
            const before = [...host.childNodes];
            const { value, error, mutations } = runtime.observe(host, () =>
              runtime.claimRecipe(scope, recipe, host),
            );
            const identity = runtime.sameNodes(before, host);
            const adopted = value !== undefined && value.nodes.length === 0;
            value?.dispose(false);
            scope.dispose(false);
            return { error, mutations, identity, adopted };
          });
        }),
      );
      expect(result[0]).toEqual({ error: null, mutations: [], identity: true, adopted: true });
      expect(result[1]?.error).toContain('OEIR_LEAF_CLAIM_MISMATCH: extra node');
      expect(result[1]).toMatchObject({ mutations: [], identity: true, adopted: false });
    });

    test('claim adopts the HTML parser’s case-folded static attribute', async () => {
      const result = await withPage((page) =>
        page.evaluate(() => {
          const runtime = (window as unknown as ClaimWindow).__oeClaim;
          const host = document.querySelector('main')!;
          host.innerHTML = '<p id="a" data-Mixed="V">x</p>';
          const before = host.firstChild;
          const scope = new runtime.LifetimeScope();
          const recipe = runtime.createCasedRecipe(scope, runtime.hostFor());
          const { value, error, mutations } = runtime.observe(host, () =>
            runtime.claimRecipe(scope, recipe, host),
          );
          return {
            error,
            mutations,
            html: host.innerHTML,
            identity: value?.nodes[0] === before && host.firstChild === before,
          };
        }),
      );
      expect(result).toEqual({
        error: null,
        mutations: [],
        html: '<p id="a" data-mixed="V">x</p>',
        identity: true,
      });
    });

    test('repeatable children keep order, identity, and independent owners with 0 mutations', async () => {
      const result = await withPage((page) =>
        page.evaluate(() => {
          const runtime = (window as unknown as ClaimWindow).__oeClaim;
          const host = document.querySelector('main')!;
          const label = runtime.signal('a');
          const {
            scope,
            recipe,
            nodes: [root],
          } = runtime.mountThenBorrow(host, (owner) =>
            runtime.createRepeatRecipe(owner, runtime.hostFor({ label })),
          );
          const [section, aside] = root!.childNodes;
          const sectionBefore = [...section!.childNodes];
          const asideBefore = [...aside!.childNodes];
          const { value, error, mutations } = runtime.observe(host, () =>
            runtime.claimRecipe(scope, recipe, host),
          );
          const sectionSite = runtime.projections.find(
            (site) => site.nodes[0] === sectionBefore[0],
          );
          const asideSite = runtime.projections.find((site) => site.nodes[0] === asideBefore[0]);
          const identities =
            value?.nodes[0] === root &&
            runtime.sameNodes(sectionBefore, section!) &&
            runtime.sameNodes(asideBefore, aside!);
          const distinct =
            sectionSite !== undefined &&
            asideSite !== undefined &&
            sectionSite.owner !== asideSite.owner &&
            sectionSite.region !== asideSite.region;
          const labels = runtime.labels(root!);
          const interiors = [runtime.labels(section!), runtime.labels(aside!)];
          const nested = runtime.nestedMarkers(root!);
          const subscriptions = runtime.runtimeProbe.snapshot().subscriptions;
          const sites = runtime.projections.filter((site) => site !== value).length;
          const siteSubscriptions = [sectionSite, asideSite].map(
            (site) => site && runtime.subscriptionsUnder(site.owner),
          );
          label.value = 'z';
          const bothUpdated = [sectionBefore[0]?.textContent, asideBefore[0]?.textContent];
          const orderAfterUpdate =
            runtime.sameNodes(sectionBefore, section!) && runtime.sameNodes(asideBefore, aside!);
          sectionSite?.dispose(true);
          label.value = 'q';
          return {
            error,
            mutations,
            identities,
            distinct,
            labels,
            interiors,
            nested,
            subscriptions,
            sites,
            siteSubscriptions,
            bothUpdated,
            orderAfterUpdate,
            sectionCleared: section!.childNodes.length === 0,
            asideStays: runtime.sameNodes(asideBefore, aside!),
            asideLive: asideSite?.owner.disposed === false,
            asideText: asideBefore[0]?.textContent,
          };
        }),
      );
      expect(result).toEqual({
        error: null,
        mutations: [],
        identities: true,
        distinct: true,
        labels: ['section', 'aside'],
        interiors: [
          ['b', 'i'],
          ['b', 'i'],
        ],
        nested: [],
        subscriptions: 2,
        sites: 2,
        siteSubscriptions: [1, 1],
        bothUpdated: ['z', 'z'],
        orderAfterUpdate: true,
        sectionCleared: true,
        asideStays: true,
        asideLive: true,
        asideText: 'q',
      });
    });

    test('adversarial directory and one wrapping composition claim with 0 mutations', async () => {
      for (const outer of [false, true]) {
        const result = await withPage((page) =>
          page.evaluate((wrapped) => {
            const runtime = (window as unknown as ClaimWindow).__oeClaim;
            const host = document.querySelector('main')!;
            const create = wrapped ? runtime.createWrappedRecipe : runtime.createAdversarialRecipe;
            const {
              scope,
              recipe,
              nodes: [div],
            } = runtime.mountThenBorrow(host, (owner) => create(owner, runtime.hostFor()));
            const target = wrapped ? div!.firstChild! : div!;
            const before = [...target.childNodes];
            const { value, error, mutations } = runtime.observe(host, () =>
              runtime.claimRecipe(scope, recipe, host),
            );
            const inner = before[4]!.firstChild!;
            return {
              error,
              mutations,
              labels: runtime.labels(target),
              interior: runtime.labels(inner),
              texts: [before[1]!.textContent, inner.textContent],
              identity: runtime.sameNodes(before, target),
              markers: runtime.nestedMarkers(target),
              ordinals: runtime.ranges.map((range) => range.ordinal),
              distinctOwners:
                new Set([value?.owner, ...runtime.ranges.map((range) => range.owner)]).size === 3,
              wrappedChild: !wrapped || (div!.childNodes.length === 1 && value?.nodes[0] === div),
            };
          }, outer),
        );
        expect(result).toEqual({
          error: null,
          mutations: [],
          labels: ['oe:r:0', 'p', 'oe:/r:0', 'oe:r:1', 'section', 'oe:/r:1'],
          interior: ['b', 'i'],
          texts: ['a', 'xy'],
          identity: true,
          markers: [],
          ordinals: [0, 1],
          distinctOwners: true,
          wrappedChild: true,
        });
      }
    });

    test('mixed author order claims with 0 mutations and an independent chip owner', async () => {
      const result = await withPage((page) =>
        page.evaluate(() => {
          const runtime = (window as unknown as ClaimWindow).__oeClaim;
          const host = document.querySelector('main')!;
          const {
            scope,
            recipe,
            nodes: [div],
          } = runtime.mountThenBorrow(host, (owner) =>
            runtime.createMixedRecipe(owner, runtime.hostFor()),
          );
          const before = [...div!.childNodes];
          const { value, error, mutations } = runtime.observe(host, () =>
            runtime.claimRecipe(scope, recipe, host),
          );
          const chip = runtime.projections.find(
            (site) => site !== value && site.nodes[0] === before[1],
          );
          return {
            error,
            mutations,
            labels: runtime.labels(div!),
            texts: before.map((node) => node.textContent),
            identity: value?.nodes[0] === div && runtime.sameNodes(before, div!),
            chip:
              chip !== undefined && chip.owner !== value?.owner && chip.region !== value?.region,
          };
        }),
      );
      expect(result).toEqual({
        error: null,
        mutations: [],
        labels: ['b', 'i', 'em', 'u'],
        texts: ['b', 'c', 'k', 'u'],
        identity: true,
        chip: true,
      });
    });

    test('each logical dependency subscribes once and dispose(false) closes it', async () => {
      const result = await withPage((page) =>
        page.evaluate(() => {
          const runtime = (window as unknown as ClaimWindow).__oeClaim;
          const host = document.querySelector('main')!;
          const label = runtime.signal('a');
          const flag = runtime.signal(false);
          const {
            scope,
            recipe,
            nodes: [node],
          } = runtime.mountThenBorrow(host, (owner) =>
            runtime.createBoundRecipe(owner, runtime.hostFor({ label, flag })),
          );
          const paragraph = node as HTMLElement;
          const text = paragraph.firstChild;
          const { value, error, mutations } = runtime.observe(host, () =>
            runtime.claimRecipe(scope, recipe, host),
          );
          const subscriptions = runtime.runtimeProbe.snapshot().subscriptions;
          const snapshot = () => [
            paragraph.textContent,
            paragraph.getAttribute('data-n'),
            paragraph.hasAttribute('hidden'),
          ];
          label.value = 'b';
          flag.value = true;
          const live = snapshot();
          const before = runtime.runtimeProbe.snapshot().unsubscribed;
          value?.dispose(false);
          const closed = runtime.runtimeProbe.snapshot().unsubscribed - before;
          label.value = 'c';
          flag.value = false;
          return {
            error,
            mutations,
            subscriptions,
            live,
            closed,
            frozen: snapshot(),
            identity:
              value?.nodes[0] === paragraph &&
              paragraph.firstChild === text &&
              host.firstChild === paragraph,
          };
        }),
      );
      expect(result).toEqual({
        error: null,
        mutations: [],
        subscriptions: 3,
        closed: 3,
        live: ['b', 'b', true],
        frozen: ['b', 'b', true],
        identity: true,
      });
    });

    test('repeated insertion and two children sites do not share subscriptions', async () => {
      for (const form of ['Echo', 'Repeat'] as const) {
        const result = await withPage((page) =>
          page.evaluate((name) => {
            const runtime = (window as unknown as ClaimWindow).__oeClaim;
            const host = document.querySelector('main')!;
            const label = runtime.signal('a');
            const {
              scope,
              recipe,
              nodes: [div],
            } = runtime.mountThenBorrow(host, (owner) =>
              runtime[`create${name}Recipe`](owner, runtime.hostFor({ label })),
            );
            const parents = name === 'Echo' ? [div!, div!] : [...div!.childNodes];
            const children = parents.map((parent) => [...parent.childNodes]);
            const watched = name === 'Echo' ? children[0]! : children.map(([first]) => first!);
            const { value, error, mutations } = runtime.observe(host, () =>
              runtime.claimRecipe(scope, recipe, host),
            );
            const childrenSites = runtime.projections.filter((site) => site !== value);
            const subscriptions = runtime.runtimeProbe.snapshot().subscriptions;
            const siteSubscriptions = childrenSites.map((site) =>
              runtime.subscriptionsUnder(site.owner),
            );
            const before = runtime.runtimeProbe.snapshot().unsubscribed;
            if (name === 'Echo') {
              childrenSites[0]?.dispose(false);
              label.value = 'q';
            }
            const partial = watched.map((node) => node.textContent);
            value?.dispose(false);
            const closed = runtime.runtimeProbe.snapshot().unsubscribed - before;
            label.value = 'r';
            return {
              error,
              mutations,
              subscriptions,
              siteSubscriptions,
              closed,
              partial,
              frozen: watched.map((node) => node.textContent),
              identity: parents.every((parent, index) =>
                runtime.sameNodes(children[index]!, parent),
              ),
            };
          }, form),
        );
        const texts = form === 'Echo' ? ['a', 'q'] : ['a', 'a'];
        expect(result).toEqual({
          error: null,
          mutations: [],
          subscriptions: 2,
          siteSubscriptions: [1, 1],
          closed: 2,
          partial: texts,
          frozen: texts,
          identity: true,
        });
      }
    });

    test('focus and selection set before claim survive on the same node with 0 mutations', async () => {
      const result = await withPage((page) =>
        page.evaluate(() => {
          const runtime = (window as unknown as ClaimWindow).__oeClaim;
          const host = document.querySelector('main')!;
          const {
            scope,
            recipe,
            nodes: [node],
          } = runtime.mountThenBorrow(host, (owner) =>
            runtime.createFieldRecipe(owner, runtime.hostFor()),
          );
          const input = node as HTMLInputElement;
          input.focus();
          input.setSelectionRange(1, 4);
          const { value, error, mutations } = runtime.observe(host, () =>
            runtime.claimRecipe(scope, recipe, host),
          );
          return {
            error,
            mutations,
            labels: runtime.labels(host),
            selection: [input.selectionStart, input.selectionEnd],
            inputValue: input.value,
            identity: value?.nodes[0] === input && host.firstChild === input,
            focused: document.activeElement === input,
          };
        }),
      );
      expect(result).toEqual({
        error: null,
        mutations: [],
        labels: ['input'],
        selection: [1, 4],
        inputValue: 'hello',
        identity: true,
        focused: true,
      });
    });

    test('pair-free server-constructor output is refused; the generated SSR pair claims', async () => {
      const server = fixture.node.Leaf({ name: 'seed' });
      expect(server).toBe('<p id="leaf">seed</p>');
      const paired = fixture.node.Leaf__ssr({ name: 'seed' }, { bindings: {} });
      expect(paired).toBe('<p id="leaf"><!--oe:t:0-->seed<!--oe:/t:0--></p>');
      for (const html of [server, paired]) {
        const result = await withPage((page) =>
          page.evaluate((html) => {
            const runtime = (window as unknown as ClaimWindow).__oeClaim;
            const host = document.querySelector('main')!;
            host.innerHTML = html;
            const paragraph = host.firstElementChild!;
            const text = [...paragraph.childNodes].find((node) => node.nodeType === 3)!;
            let name = 'seed';
            let reads = 0;
            const props = {
              get name() {
                reads++;
                return name;
              },
            };
            const scope = new runtime.LifetimeScope();
            const record = runtime.hostFor({}, props);
            const recipe = runtime.createLeafRecipe(scope, record);
            const { value, error, mutations } = runtime.observe(host, () =>
              runtime.claimRecipe(scope, recipe, host),
            );
            if (value === undefined) return { error, mutations };
            const subscriptions = runtime.runtimeProbe.snapshot().subscriptions;
            const seed = text.nodeValue;
            const claimReads = reads;
            name = 'next';
            const update = runtime.observe(host, () => record.propsChanged.value++);
            const updateReads = reads - claimReads;
            const next = text.nodeValue;
            const before = runtime.runtimeProbe.snapshot().unsubscribed;
            value.dispose(false);
            const closed = runtime.runtimeProbe.snapshot().unsubscribed - before;
            name = 'later';
            record.propsChanged.value++;
            return {
              error,
              mutations,
              subscriptions,
              closed,
              claimReads,
              updateReads,
              updateError: update.error,
              updateMutations: update.mutations,
              texts: [seed, next, text.nodeValue],
              labels: runtime.labels(host),
              identity: value.nodes[0] === paragraph && paragraph.contains(text),
              id: paragraph.id,
            };
          }, html),
        );
        if (html === server) {
          expect(result.error).toContain('OEIR_LEAF_CLAIM_MISMATCH');
          expect(result.mutations).toEqual([]);
        } else {
          expect(result).toEqual({
            error: null,
            mutations: [],
            subscriptions: 1,
            closed: 1,
            claimReads: 1,
            updateReads: 1,
            updateError: null,
            updateMutations: ['characterData'],
            texts: ['seed', 'next', 'next'],
            labels: ['p'],
            identity: true,
            id: 'leaf',
          });
        }
      }
    });

    test.runIf(engine.name === 'chromium')(
      'Node-generated SSR HTML parsed by Chromium then claimed: deep directory, identity, 0 mutations, dispose',
      async () => {
        const html = fixture.node.Deep__ssr();
        expect([...html.matchAll(/<!--oe:r:(\d+)-->/gu)].map((match) => match[1])).toEqual([
          '0',
          '1',
        ]);
        expect([...html.matchAll(/<!--oe:\/r:(\d+)-->/gu)].map((match) => match[1])).toEqual([
          '0',
          '1',
        ]);
        for (const detach of [false, true]) {
          // SSR was executed by Node from a bundle exposing only the producers.
          // This page only parses and claims its bytes, without a mount pass.
          const result = await withPage((page) =>
            page.evaluate(
              ({ html, detach }) => {
                const runtime = (window as unknown as ClaimWindow).__oeClaim;
                const host = document.querySelector('main')!;
                host.innerHTML = html;
                const div = host.firstElementChild!;
                const children = [...div.childNodes];
                const [article, aside] = div.children;
                const deep = [article!, aside!].map((inner) => [...inner.childNodes]);
                const scope = new runtime.LifetimeScope();
                const recipe = runtime.createDeepRecipe(scope, runtime.hostFor());
                const { value, error, mutations } = runtime.observe(host, () =>
                  runtime.claimRecipe(scope, recipe, host),
                );
                const [first, second] = runtime.ranges;
                const identity =
                  value?.nodes[0] === div &&
                  host.firstChild === div &&
                  first?.start === children[0] &&
                  first?.end === children[2] &&
                  second?.start === children[3] &&
                  second?.end === children[5] &&
                  first?.interior[0] === article &&
                  second?.interior[0] === aside &&
                  runtime.sameNodes(deep[0]!, article!) &&
                  runtime.sameNodes(deep[1]!, aside!);
                const labels = runtime.labels(div);
                const interiors = [runtime.labels(article!), runtime.labels(aside!)];
                const texts = deep.map((nodes) => nodes.map((node) => node.textContent));
                const nested = runtime.nestedMarkers(div);
                const ordinals = runtime.ranges.map((range) => range.ordinal);
                const owners = new Set([value?.owner, first?.owner, second?.owner]).size === 3;
                value?.dispose(detach);
                return {
                  error,
                  mutations,
                  identity,
                  labels,
                  interiors,
                  texts,
                  nested,
                  ordinals,
                  owners,
                  closed: [value?.owner, first?.owner, second?.owner].every(
                    (owner) => owner?.disposed === true,
                  ),
                  dom: detach
                    ? !host.hasChildNodes()
                    : host.firstChild === div && runtime.sameNodes(children, div),
                };
              },
              { html, detach },
            ),
          );
          expect(result).toEqual({
            error: null,
            mutations: [],
            identity: true,
            labels: ['oe:r:0', 'article', 'oe:/r:0', 'oe:r:1', 'aside', 'oe:/r:1'],
            interiors: [
              ['p', 'p'],
              ['i', 'i'],
            ],
            texts: [
              ['one', 'two'],
              ['a', 'b'],
            ],
            nested: [],
            ordinals: [0, 1],
            owners: true,
            closed: true,
            dom: true,
          });
        }
      },
      180_000,
    );
  });
}

// Composition SSR was always a Chromium proof, including when the configured
// clean-path selector is Firefox or WebKit only.
registerCompositionSsrCases(
  async (run) => {
    const page = await (await browserFor(chromium)).newPage();
    try {
      return await runInFreshDocument(page, run);
    } finally {
      await page.close();
    }
  },
  () => fixture.node,
);
