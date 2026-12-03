/**
 * consumer-packaged-ui-app-sources.ts — the embedded appliance sources of the
 * packed-artifact UI-appliance consumer walkthrough
 * (tools/release/consumer-packaged-ui-app.ts).
 *
 * These are the exact source texts the leg writes into its scratch consumer:
 * the dependency-only utility-widget probe (S-C2/S-13), the UI-lab page and
 * route, and the anchors/markers the assembler and the build assertions rely
 * on. Keeping the texts next to their shared facts means a template drift is
 * visible here instead of spread through the lifecycle code.
 */

export const UTILITY_WIDGET_TAG = 'utility-widget';
/**
 * The widget's utility classes — the ONLY rules the component sheet may hold.
 * `bg-probe` is a role from THIS PACKAGE's declared theme source (ADR-0167): the
 * appliance declares no Tailwind configuration at all, so the rule can only
 * exist because the package declared both the requirement and the source.
 */
export const UTILITY_WIDGET_CANDIDATES = ['p-8', 'font-semibold', 'rotate-45', 'bg-probe'] as const;
/** The package-owned theme role the widget paints with. */
export const PROBE_ROLE = '--color-probe';
/** The role's declared value: a distinctive colour no default scale carries. */
export const PROBE_ROLE_VALUE = 'oklch(0.62 0.19 275)';
/** The widget's declared theme source (package-relative, shipped in the tarball). */
export const PROBE_THEME_SOURCE = './src/theme.css';
/** Utilities nothing in the appliance mentions: a full utility bundle would
 * carry them, a per-candidate compile cannot. */
export const ABSENT_UTILITY_PROBES = ['rotate-90', 'p-96', 'underline'] as const;
/** The light root's own utility: the document sheet compiles it, and the
 * component sheet carries it too (a light root can render inside a shadow
 * tree). */
export const LIGHT_ROOT_UTILITY = 'p-4';
/** The starter island's own utility: shadow-root component CSS from local source. */
export const STARTER_ISLAND_UTILITY = 'p-2';

export const UTILITY_WIDGET_COMPONENT = `/**
 * S-C2/S-13 probe: a shadow-root component whose only styling is Tailwind
 * utility classes (no authored .css file, no declared styles).
 *
 * Written in the GENERATED lane (Alpha16 retired the class lane): a sidecar plus a
 * default-exported function component. The probe's subject is unchanged — a
 * dependency whose component stylesheet can only come from its own compiled class
 * candidates travelling through packaging.
 */
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: '${UTILITY_WIDGET_TAG}', root: 'shadow' });
export default function UtilityWidget() {
  return <span class='${UTILITY_WIDGET_CANDIDATES.join(' ')}'>utility widget</span>;
}
`;

export const UI_LAB_COMPONENT = `/**
 * UI appliance page for the packed-consumer gate (#1558/KR-10): the SIX
 * @openelement/ui components the package README's packageIslands recipe is
 * supposed to deliver — styled here with NO application Tailwind
 * configuration, on the strength of the packages' own declarations.
 */
import { defineIslandConfig } from '@openelement/router';
import '@openelement/ui/open-button';
import '@openelement/ui/open-input';
import '@openelement/ui/open-theme-toggle';
import '@openelement/ui/open-code-block';
import '@openelement/ui/open-dialog';
import '@openelement/ui/open-dropdown';
import '@acme/utility-widget/utility-widget';

export const openElement = defineIslandConfig({
  tag: 'ui-lab',
  root: 'shadow',
});

export default function UiLab() {
  return (
    <div class='ui-lab ${LIGHT_ROOT_UTILITY}'>
      <h1>Packed UI appliance</h1>
      <open-button variant='primary'>packed button</open-button>
      <open-input label='Packed input' placeholder='type here'></open-input>
      <open-theme-toggle></open-theme-toggle>
      <open-dialog>
        <span slot='label'>packed dialog</span>
        <p>dialog body from the packed tarball</p>
      </open-dialog>
      <open-dropdown>
        {/* The trigger is the CONSUMER's element: the component wraps its
            slot in a presentational span and takes the keyboard affordance
            from what the consumer puts there. A non-focusable span made this
            appliance under-exercise the component — the behaviour rows below
            could not reach the trigger at all. */}
        <button slot='trigger' type='button'>packed dropdown</button>
        <p>dropdown content from the packed tarball</p>
      </open-dropdown>
      <open-code-block>
        <pre><code>const packed = true;</code></pre>
      </open-code-block>
      <utility-widget></utility-widget>
    </div>
  );
}
`;

export const UI_LAB_ROUTE = `import { definePage } from '@openelement/router';
import UiLab from '../components/ui-lab.tsx';

export default definePage(UiLab, {
  head: { title: 'Packed UI appliance' },
});
`;

/** Anchors the appliance writes rely on; a template drift fails loudly here. */
export const CONFIG_ANCHOR = 'export default defineConfig({';

export const UI_SHEET_MARKERS = ['.control:focus-visible', '.btn[hidden]'] as const;
