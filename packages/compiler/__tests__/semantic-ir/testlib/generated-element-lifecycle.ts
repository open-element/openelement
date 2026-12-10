import type { Page } from 'playwright';
import { expect } from 'vitest';
import {
  CompiledElementError,
  type ElementCompilerDiagnostic,
} from '../../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileGeneratedElementIfAdmitted } from '../../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  bundleTestIsland,
  useGeneratedElementBrowser,
  type SsrIslandWindow,
} from './generated-element-browser.ts';

function compileShadowIsland(tag: string, source: string) {
  const file = `/proj/${tag}.tsx`;
  const compiled = compileGeneratedElementIfAdmitted(source, file, {
    site: { tag, root: 'shadow' },
  });
  if (compiled === null) throw new Error(`the lane did not own ${file}`);
  return compiled;
}

export function shadowIslandOutcome(tag: string, source: string) {
  try {
    return { compiled: compileShadowIsland(tag, source) } as const;
  } catch (error) {
    if (error instanceof CompiledElementError) return { diagnostics: error.diagnostics } as const;
    throw error;
  }
}

export function describeDiagnostics(diagnostics: readonly ElementCompilerDiagnostic[]): string {
  return diagnostics
    .map(
      (diagnostic) =>
        `${diagnostic.code} @ ${diagnostic.file}:${diagnostic.line}:${diagnostic.character} [${diagnostic.start}-${diagnostic.end}] ${diagnostic.message}`,
    )
    .join(' | ');
}

export function compileShadowSsrIsland(tag: string, source: string) {
  const outcome = shadowIslandOutcome(tag, source);
  if (outcome.diagnostics !== undefined) {
    throw new Error(`${tag} was refused: ${describeDiagnostics(outcome.diagnostics)}`);
  }
  expect(
    outcome.compiled.ssrHostExport,
    `${tag}: the island must emit an SSR host producer`,
  ).toEqual(expect.any(String));
  return outcome.compiled;
}

export type LifecycleStep =
  | { readonly kind: 'update'; readonly props: Record<string, unknown> }
  | { readonly kind: 'disconnect' }
  | { readonly kind: 'reconnect' };

interface LifecycleInput {
  tag: string;
  phase: 'claim' | 'mount';
  ssrProps: Record<string, unknown>;
  steps: readonly LifecycleStep[];
}

/** Record the real parser's output before upgrade, claim writes and identity, and live DOM after each step. */
function observeIslandLifecycle(page: Page, input: LifecycleInput) {
  return page.evaluate(async ({ phase, tag, ssrProps, steps }) => {
    const api = (window as unknown as SsrIslandWindow).__oeTestIsland;
    const errors: Array<{ message: string; code: string | null }> = [];
    window.addEventListener('error', (event) => {
      const failure = event.error as { message?: string; code?: string } | undefined;
      errors.push({ message: failure?.message ?? event.message, code: failure?.code ?? null });
    });

    // Custom-element reaction exceptions arrive as queued tasks.
    const settle = async () => {
      for (let i = 0; i < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const describeDom = (root: ShadowRoot | null) => {
      if (root === null) return { structure: 'NO_SHADOW_ROOT', text: '' };
      const structure = Array.from(
        root.querySelectorAll('*'),
        (child) =>
          child.tagName.toLowerCase() + (child.className === '' ? '' : `.${child.className}`),
      ).join(' ');
      return { structure, text: root.textContent ?? '' };
    };
    const allNodes = (root: ShadowRoot | null): Node[] => {
      const nodes: Node[] = [];
      if (root !== null) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode())
          nodes.push(node);
      }
      return nodes;
    };

    const frame = document.createElement('div');
    if (phase === 'claim') frame.setHTMLUnsafe(api.ssrHost(ssrProps));
    else frame.append(document.createElement(tag));
    const host = frame.firstElementChild as HTMLElement & Record<string, unknown>;
    const serverRoot = phase === 'claim' ? host.shadowRoot : null;
    const serverNodes = allNodes(serverRoot);
    const server = phase === 'claim' ? describeDom(serverRoot) : null;

    let claimMutations = 0;
    const observer = new MutationObserver((records) => {
      claimMutations += records.length;
    });
    if (serverRoot !== null) {
      observer.observe(serverRoot, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
    }

    Object.assign(host, ssrProps);
    customElements.define(tag, api.Element);
    document.body.append(frame);
    await settle();
    claimMutations += observer.takeRecords().length;
    observer.disconnect();

    const root = host.shadowRoot;
    const claimedNodes = allNodes(root);
    const sameNodes =
      root === serverRoot &&
      serverNodes.length > 0 &&
      serverNodes.length === claimedNodes.length &&
      serverNodes.every((node, index) => node === claimedNodes[index]);
    const initial = describeDom(root);

    const stages = [];
    for (const step of steps) {
      if (step.kind === 'update') Object.assign(host, step.props);
      else if (step.kind === 'disconnect') frame.remove();
      else document.body.append(frame);
      await settle();
      stages.push({
        kind: step.kind,
        attached: host.isConnected,
        dom: describeDom(host.shadowRoot),
      });
    }
    return { errors, server, initial, sameNodes, claimMutations, stages };
  }, input);
}

export function useShadowClaimLifecycle() {
  const withIslandPage = useGeneratedElementBrowser();
  return async (
    tag: string,
    source: string,
    ssrProps: Record<string, unknown>,
    steps: readonly LifecycleStep[],
  ) => {
    const code = await bundleTestIsland(compileShadowSsrIsland(tag, source));
    const { result, pageErrors } = await withIslandPage(code, (page) =>
      observeIslandLifecycle(page, { tag, phase: 'claim', ssrProps, steps }),
    );
    return { ...result, pageErrors };
  };
}

interface DomView {
  structure: string;
  text: string;
}

type ListLifecycleObservation = Awaited<ReturnType<typeof observeIslandLifecycle>> & {
  pageErrors: string[];
  native: DomView;
  expectedStages: DomView[];
};

export function useListLifecycle() {
  const withIslandPage = useGeneratedElementBrowser();
  return async <Row>(
    code: string,
    tag: string,
    phase: LifecycleInput['phase'],
    items: readonly Row[],
    steps: readonly LifecycleStep[],
    nativeViews: (page: Page, inputs: readonly (readonly Row[])[]) => Promise<DomView[]>,
  ): Promise<ListLifecycleObservation> => {
    const { result, pageErrors } = await withIslandPage(code, async (page) => {
      // The oracle sees the same input at each stage, including disconnect and reconnect.
      const inputs = [items];
      let current = items;
      for (const step of steps) {
        if (step.kind === 'update') current = step.props.items as readonly Row[];
        inputs.push(current);
      }
      const [native, ...expectedStages] = await nativeViews(page, inputs);
      const lifecycle = await observeIslandLifecycle(page, {
        tag,
        phase,
        ssrProps: { items },
        steps,
      });
      return { ...lifecycle, native, expectedStages };
    });
    return { ...result, pageErrors };
  };
}

export function expectListLifecycle(
  phase: LifecycleInput['phase'],
  result: ListLifecycleObservation,
  expectedInitial: DomView,
) {
  expect(result.pageErrors, 'the page must report no uncaught error').toEqual([]);
  expect(result.errors, 'the window must report no uncaught error').toEqual([]);
  expect(result.native, 'the native reference shape and text').toEqual(expectedInitial);
  if (phase === 'claim') {
    expect(result.server, 'the SSR bytes must render what native JavaScript renders').toEqual(
      result.native,
    );
    expect(result.initial, 'the claim must keep the server DOM').toEqual(result.server);
    expect(result.sameNodes, 'the claim must adopt every server node').toBe(true);
    expect(result.claimMutations, 'the claim must not write matching server DOM').toBe(0);
  } else {
    expect(result.server, 'a mount has no server bytes').toBeNull();
    expect(result.initial, 'the mount must render what native JavaScript renders').toEqual(
      result.native,
    );
  }
  expect(
    result.stages.map((stage) => stage.kind),
    'the lifecycle order',
  ).toEqual(['update', 'disconnect', 'reconnect', 'update']);
  expect(
    result.stages.map((stage) => stage.attached),
    'the host must disconnect and reconnect',
  ).toEqual([true, false, true, true]);
  expect(
    result.stages.map((stage) => stage.dom),
    `${phase}: DOM through the whole lifecycle`,
  ).toEqual(result.expectedStages);
}
