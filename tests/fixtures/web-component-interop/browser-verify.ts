/**
 * Browser contract of the interop qualification (ADR-0189 split of qualify.ts):
 * drive one real engine over the built app, install the atomic pre-definition
 * host capture, run the injected-client probe script, and assert both the
 * class-page probes and the generated-host/DSD claim. The two in-page scripts
 * are their own modules so this one holds orchestration and assertions only.
 */
import { launchQualifyBrowser } from '../../lib/qualify-harness/drive-chromium.ts';
import { installGeneratedHostCapture } from './browser-host-capture.ts';
import { runBrowserProbeScript } from './browser-probe-script.ts';
import { GENERATED_HOST_CLIENT_ONLY_REASON } from './corpus-schema.ts';
import type { BrowserEvidence, BrowserName, InteropCorpus } from './corpus-schema.ts';

export async function verifyBrowser(
  distDir: string,
  corpus: InteropCorpus,
  browserName: BrowserName,
): Promise<BrowserEvidence> {
  const session = await launchQualifyBrowser({ distDir, browserName });
  try {
    const page = await session.browser.newPage();
    session.watchPageErrors(page);
    const pageErrors = session.pageErrors;
    // M11 new-host claim: snapshot the parser-adopted DSD shadow root BEFORE the
    // generated island client entry defines/upgrades the host. This is the one
    // pre-definition window the claim assertion can compare against.
    // The host lives inside the class page's own DSD shadow tree, so the
    // snapshot walk must cross shadow boundaries: a document-only observer
    // never sees the nested insertion. Every discovered shadow root joins the
    // observation set, and the walk runs from the document and every known
    // root until the host's parser-adopted DSD is found (still pre-definition:
    // module scripts are deferred, so the observer microtask wins).
    // Atomic pre-definition capture (agent-6 cross-check): the DSD snapshot is
    // taken SYNCHRONOUSLY inside the `customElements.define` call for the
    // target tag, before the class exists and before the upgrade reactions run.
    // Document parsing has completed for deferred module scripts, so the host's
    // whole parser-adopted shadow tree (including the appended marked style
    // link) is present — a document MutationObserver capture can otherwise run
    // mid-parse and record a partial tree, making the parser's own later nodes
    // look like claim mutations. The claim-mutation observer starts at this
    // same atomic point; the zero-mutation and node-identity assertions are
    // unchanged.
    await page.addInitScript(installGeneratedHostCapture, {
      tag: corpus.generatedSsrHost.tag,
      lightChildSlot: corpus.generatedSsrHost.lightChildSlot,
      styleClass: corpus.generatedSsrHost.styleClass,
    });
    await page.goto(`${session.origin}/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(
      () =>
        (
          globalThis as typeof globalThis & {
            __interopState?: { ready?: boolean };
          }
        ).__interopState?.ready === true,
      undefined,
      { timeout: 20_000 },
    );

    // The generated host is a real compiled Native CE registered by its island
    // client entry; its shadow root is mounted by the shell on upgrade. Wait
    // for both facts with a bounded, fail-closed timeout: a missing define or
    // shadow root must report the generated host boundary, never silently skip
    // the M09-3 probes.
    const generatedHostInput = {
      tag: corpus.generatedHost.tag,
      id: corpus.generatedHost.id,
      lightCaptionId: corpus.generatedHost.lightCaptionId,
      captionSlotName: corpus.generatedHost.captionSlotName,
      controlId: corpus.generatedHost.controlId,
      controlPart: corpus.generatedHost.controlPart,
      hitsStateKey: corpus.generatedHost.hitsStateKey,
      ids: corpus.generatedHost.ids,
    };
    try {
      await page.waitForFunction(
        (tag) => {
          if (customElements.get(tag) === undefined) return false;
          const find = (root: Document | ShadowRoot): HTMLElement | null => {
            const direct = root.querySelector(tag) as HTMLElement | null;
            if (direct) return direct;
            for (const element of root.querySelectorAll('*')) {
              const shadow = (element as HTMLElement).shadowRoot;
              if (!shadow) continue;
              const found = find(shadow);
              if (found) return found;
            }
            return null;
          };
          const host = find(document);
          return host !== null && host.shadowRoot !== null;
        },
        generatedHostInput.tag,
        { timeout: 20_000 },
      );
    } catch (error) {
      // Fail closed with the tag and the recorded admission boundary instead
      // of a bare timeout: a generated island that never defines, or defines
      // without a mounted shadow root, must be named here.
      throw new Error(
        `${browserName}: generated host <${generatedHostInput.tag}> did not define a mounted ` +
          `shadow root within the bounded wait (client-only island, admission reason ` +
          `${JSON.stringify(GENERATED_HOST_CLIENT_ONLY_REASON)}; entry-level DSD SSR is M11 wiring): ` +
          (error instanceof Error ? error.message : String(error)),
      );
    }

    const components = corpus.components.map((component) => ({
      framework: component.framework,
      tag: component.tag,
      property: component.property,
      attribute: component.attribute,
      event: component.event,
      slotText: component.slotText,
      cssPart: component.cssPart,
      ids: component.ids,
      placements: component.placements,
    }));
    const generatedSsrHostInput = {
      tag: corpus.generatedSsrHost.tag,
      id: corpus.generatedSsrHost.id,
      title: corpus.generatedSsrHost.title,
      note: corpus.generatedSsrHost.note,
      lightChildSlot: corpus.generatedSsrHost.lightChildSlot,
      lightChildText: corpus.generatedSsrHost.lightChildText,
      styleClass: corpus.generatedSsrHost.styleClass,
      styleColor: corpus.generatedSsrHost.styleColor,
      styleDelivery: corpus.generatedSsrHost.styleDelivery,
    };
    const evaluateInput = {
      components,
      generatedHost: generatedHostInput,
      generatedSsrHost: generatedSsrHostInput,
    };
    const observed = await page.evaluate(runBrowserProbeScript, evaluateInput);

    if (pageErrors.length > 0) {
      throw new Error(`${browserName}: browser errors: ${pageErrors.join(' | ')}`);
    }
    // M11 new-host claim assertions: the SSR DSD must be captured BEFORE the
    // class definition, upgraded in place on the SAME nodes, and its SSR
    // content must equal the client props/content after claim.
    const ssrHostClaim = observed.generatedSsrHost;
    const ssrHostFailures: string[] = [];
    if (ssrHostClaim.captureMissing) {
      ssrHostFailures.push(
        'no pre-definition DSD snapshot was captured ' +
          `(observed defines: ${JSON.stringify(ssrHostClaim.observedDefineNames ?? [])}, ` +
          `SSR host present at evaluation: ${ssrHostClaim.hostPresentAtEvaluation === true})`,
      );
    }
    if (!ssrHostClaim.upgraded) {
      ssrHostFailures.push(
        'the generated class did not upgrade the SSR host in place (client registration missing)',
      );
    }
    if (ssrHostClaim.preDefinedBeforePatch) {
      ssrHostFailures.push(
        'the target class was already registered before the capture patch was installed ' +
          '(the atomic pre-definition capture point was unreachable)',
      );
    }
    if (!ssrHostClaim.documentParsed) {
      ssrHostFailures.push(
        `the pre-definition capture was taken before document parsing completed ` +
          `(readyState=${JSON.stringify(ssrHostClaim.readyState)}; partial DSD tree)`,
      );
    }
    if (ssrHostClaim.hostMissingAtDefine) {
      ssrHostFailures.push(
        'the target tag was defined before its SSR host existed in the parsed document',
      );
    }
    if (ssrHostClaim.hostId !== corpus.generatedSsrHost.id) {
      ssrHostFailures.push(
        `the captured host id is ${JSON.stringify(ssrHostClaim.hostId)}, expected ` +
          `${JSON.stringify(corpus.generatedSsrHost.id)} (wrong or ambiguous SSR host instance)`,
      );
    }
    if (!ssrHostClaim.ssrRootBeforeDefinition) {
      ssrHostFailures.push(
        'the DSD shadow root was not captured before the generated class definition',
      );
    }
    if (ssrHostClaim.shadowRootMode !== 'open') {
      ssrHostFailures.push(`shadow root mode is ${JSON.stringify(ssrHostClaim.shadowRootMode)}`);
    }
    if (!ssrHostClaim.shadowRootIdentityPreserved) {
      ssrHostFailures.push('the shadow root object identity changed across upgrade');
    }
    if (!ssrHostClaim.shadowNodesIdentityPreserved) {
      ssrHostFailures.push('the shadow node identities changed across upgrade (re-mount)');
    }
    if (ssrHostClaim.claimMutations !== 0) {
      ssrHostFailures.push(
        `the claim period mutated the SSR shadow tree ${ssrHostClaim.claimMutations} time(s)`,
      );
    }
    if (!ssrHostClaim.ssrMarkupPreserved) {
      ssrHostFailures.push('the SSR shadow markup was re-rendered during upgrade');
    }
    if (!ssrHostClaim.ssrTextMatchesAttributes) {
      ssrHostFailures.push('the SSR content does not carry the authored literal attribute values');
    }
    if (!ssrHostClaim.clientPropsMatch) {
      ssrHostFailures.push('client props do not match the SSR attribute values');
    }
    if (!ssrHostClaim.contentStableAfterUpgrade) {
      ssrHostFailures.push('the live shadow content differs from the SSR content');
    }
    if (!ssrHostClaim.lightChildProjected) {
      ssrHostFailures.push('the page light child is not projected by the host slot after upgrade');
    }
    const expectedStyleLinks =
      corpus.generatedSsrHost.styleDelivery.authored +
      corpus.generatedSsrHost.styleDelivery.sharedComponentSheets;
    if (ssrHostClaim.styleLinkExpected !== expectedStyleLinks) {
      ssrHostFailures.push(
        `the probe expected ${ssrHostClaim.styleLinkExpected} DSD stylesheet link(s), the corpus ` +
          `styleDelivery declares ${expectedStyleLinks}`,
      );
    }
    if (ssrHostClaim.styleLinkCount !== expectedStyleLinks) {
      ssrHostFailures.push(
        `the DSD shadow root declares ${ssrHostClaim.styleLinkCount} marked stylesheet link(s) ` +
          `${JSON.stringify(ssrHostClaim.styleLinkHrefs)}; the authored delivery is ` +
          `${expectedStyleLinks} (authored + shared component sheet)`,
      );
    }
    if (new Set(ssrHostClaim.styleLinkHrefs).size !== ssrHostClaim.styleLinkHrefs.length) {
      ssrHostFailures.push(
        `the DSD shadow root declares duplicate marked stylesheet links ` +
          `${JSON.stringify(ssrHostClaim.styleLinkHrefs)}`,
      );
    }
    if (!ssrHostClaim.styleApplied) {
      ssrHostFailures.push(
        `the declared stylesheet did not apply from the DSD link (class ${generatedSsrHostInput.styleClass})`,
      );
    }
    if (!ssrHostClaim.styleSurvivedClaim) {
      ssrHostFailures.push(
        'the claim changed the declared stylesheet state (before/after count mismatch, duplicate, or the sheet stopped applying)',
      );
    }
    if (ssrHostFailures.length > 0) {
      throw new Error(
        `${browserName}: generated SSR host claim probes failed: ${JSON.stringify({
          tag: ssrHostClaim.tag,
          failures: ssrHostFailures,
        })}`,
      );
    }
    const failedComponents = observed.components.filter(
      (component) =>
        !component.upgraded ||
        !component.propertyAttribute ||
        !component.event ||
        !component.slot ||
        !component.cssPart ||
        !component.root ||
        !component.upgradeOrder ||
        !component.identityPreserved ||
        !component.liveStatePreserved,
    );
    if (!observed.childHost) {
      throw new Error(`${browserName}: child/dependency placement probe failed`);
    }
    const failedFresh = observed.fresh.filter(
      (component) =>
        !component.upgraded ||
        !component.propertyAttribute ||
        !component.event ||
        !component.slot ||
        !component.cssPart ||
        !component.root ||
        !component.upgradeOrder,
    );
    if (!observed.freshRoot || failedFresh.length > 0) {
      throw new Error(`${browserName}: fresh DOM probes failed: ${JSON.stringify(failedFresh)}`);
    }
    if (failedComponents.length > 0) {
      throw new Error(
        `${browserName}: component probes failed: ${JSON.stringify(failedComponents)}`,
      );
    }
    const generated = observed.generatedHost;
    const generatedFailures: string[] = [];
    if (!generated.hostDefined) {
      generatedFailures.push(`${generated.tag}: generated host was not defined`);
    }
    if (!generated.hostUpgraded) {
      generatedFailures.push(`${generated.tag}: generated host did not upgrade in place`);
    }
    if (!generated.hostIdMatches) {
      generatedFailures.push(`${generated.tag}: host id does not match the corpus id`);
    }
    if (!generated.shadowRoot) {
      generatedFailures.push(`${generated.tag}: generated host shadow root is missing`);
    }
    if (!generated.captionSlotAssigned) {
      generatedFailures.push(`${generated.tag}: named-slot light child is not projected`);
    }
    if (!generated.defaultSlotAssigned) {
      generatedFailures.push(
        `${generated.tag}: default slot did not assign every foreign probe ` +
          `(assigned ${JSON.stringify(generated.defaultSlotAssignedIds)})`,
      );
    }
    if (!generated.controlPartPresent) {
      generatedFailures.push(`${generated.tag}: authored control part is missing or mis-tokened`);
    }
    if (!generated.authoredNoDomHandlerAttribute) {
      generatedFailures.push(`${generated.tag}: authored handler leaked to a DOM event attribute`);
    }
    if (generated.authoredHandlerHits !== 1) {
      generatedFailures.push(
        `${generated.tag}: authored onClick handler ran ${generated.authoredHandlerHits} time(s), expected 1`,
      );
    }
    if (!generated.authoredClickCrossedShadowBoundary) {
      generatedFailures.push(
        `${generated.tag}: composed click did not cross the generated host shadow boundary`,
      );
    }
    if (!generated.foreignTagsRegisteredBeforeFixtureClient) {
      generatedFailures.push(
        `${generated.tag}: a foreign probe tag was registered before the fixture client`,
      );
    }
    const failedGeneratedComponents = generated.components.filter(
      (component) =>
        !component.upgraded ||
        !component.propertyAttribute ||
        !component.event ||
        !component.slot ||
        !component.cssPart ||
        !component.root ||
        !component.upgradeOrder ||
        !component.identityPreserved ||
        !component.liveStatePreserved ||
        !component.eventReachedDocument,
    );
    if (generated.components.length !== corpus.components.length) {
      generatedFailures.push(
        `${generated.tag}: probed ${generated.components.length} of ${corpus.components.length} foreign children`,
      );
    }
    if (generatedFailures.length > 0 || failedGeneratedComponents.length > 0) {
      throw new Error(
        `${browserName}: generated host probes failed: ${JSON.stringify({
          host: generatedFailures,
          components: failedGeneratedComponents,
        })}`,
      );
    }
    return {
      browser: browserName,
      browserVersion: await session.browser.version(),
      childHost: observed.childHost,
      components: observed.components,
      fresh: observed.fresh,
      generatedHost: generated,
      generatedSsrHost: observed.generatedSsrHost,
      upgradeOrder: observed.upgradeOrder,
      pageErrors,
    };
  } finally {
    await session.close();
  }
}
