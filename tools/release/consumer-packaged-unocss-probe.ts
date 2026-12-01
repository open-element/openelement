/**
 * consumer-packaged-unocss-probe.ts — the three-engine computed-style probe of
 * the packed-artifact UnoCSS consumer walkthrough
 * (tools/release/consumer-packaged-unocss.ts).
 *
 * The engine probe: computed values, read in the engine's own three builds.
 * Every expectation is a value an emitted sheet MUST produce — a text assertion
 * would pass on a sheet that arrived unparsed.
 */

/**
 * The engine probe: computed values, read in the engine's own three builds.
 * Every expectation is a value an emitted sheet MUST produce — a text assertion
 * would pass on a sheet that arrived unparsed.
 */
export const PROBE = `import { chromium, firefox, webkit } from '@playwright/test';

const [baseUrl, browserName] = process.argv.slice(2);
const browserType = { chromium, firefox, webkit }[browserName];
if (!baseUrl || !browserType) throw new Error('usage: probe.mjs <baseUrl> <engine>');

const DEEP = \`(function () {
  const find = (root, selector) => {
    const direct = root.querySelector(selector);
    if (direct) return direct;
    for (const element of root.querySelectorAll('*')) {
      if (!element.shadowRoot) continue;
      const found = find(element.shadowRoot, selector);
      if (found) return found;
    }
    return null;
  };
  globalThis.__deepFind = (selector) => find(document, selector);
})()\`;

const browser = await browserType.launch({ headless: true });
try {
  const page = await browser.newPage();
  const failures = [];
  page.on('pageerror', (error) => failures.push('page error: ' + error.message));
  await page.goto(baseUrl + '/', { waitUntil: 'load' });
  await page.evaluate(DEEP);
  await page.waitForFunction(
    () => {
      const lab = globalThis.__deepFind('packed-lab');
      const card = globalThis.__deepFind('probe-card');
      const layout = globalThis.__deepFind('probe-shadow-layout');
      const nestedPage = layout?.shadowRoot?.querySelector('probe-nested-page');
      return (
        lab !== null &&
        lab.constructor === customElements.get('packed-lab') &&
        lab.querySelector('.packed-lab') !== null &&
        card !== null &&
        card.constructor === customElements.get('probe-card') &&
        card.shadowRoot !== null &&
        card.shadowRoot.querySelector('.probe-shadow-utility') !== null &&
        layout !== null &&
        layout.shadowRoot !== null &&
        layout.shadowRoot.querySelector('.probe-layout-shell') !== null &&
        nestedPage !== null &&
        nestedPage.querySelector('.probe-nested-utility') !== null
      );
    },
    undefined,
    { timeout: 60000 },
  );

  const measured = await page.evaluate(() => {
    const lab = globalThis.__deepFind('packed-lab');
    const documentUtility = globalThis.__deepFind('.probe-document-utility');
    const card = globalThis.__deepFind('probe-card');
    const shadowUtility = card?.shadowRoot?.querySelector('.probe-shadow-utility') ?? null;
    const cardWrapper = card?.shadowRoot?.querySelector('.probe-card') ?? null;
    // The SHADOW LAYOUT: a light-root page whose host lives inside an
    // enclosing shadow tree. A document-head stylesheet can never match an
    // element there, so the nested page's unique utility is deliverable only
    // through the sheets the layout's own DSD declares.
    const layout = globalThis.__deepFind('probe-shadow-layout');
    const layoutRoot = layout?.shadowRoot ?? null;
    const nestedPage = layoutRoot?.querySelector('probe-nested-page') ?? null;
    const nestedUtility = nestedPage?.querySelector('.probe-nested-utility') ?? null;
    const layoutShell = layoutRoot?.querySelector('.probe-layout-shell') ?? null;
    const read = (element) => {
      if (!element) return null;
      const style = getComputedStyle(element);
      return {
        marginTop: style.marginTop,
        paddingTop: style.paddingTop,
        paddingBottom: style.paddingBottom,
        gap: style.gap,
        color: style.color,
        backgroundColor: style.backgroundColor,
        display: style.display,
      };
    };
    return {
      // The generated light-root island upgrades as a real custom element;
      // measure its compiled DOM root inside the host.
      labUpgraded: lab !== null && lab.constructor === customElements.get('packed-lab'),
      labRoot: read(lab?.shadowRoot?.querySelector('div') ?? lab?.querySelector('div') ?? lab),
      documentUtility: read(documentUtility),
      shadowUtility: read(shadowUtility),
      cardWrapper: read(cardWrapper),
      layoutShell: read(layoutShell),
      nestedUtility: read(nestedUtility),
      // The theme source's role, computed where it is DECLARED (the document
      // root) and where it is CONSUMED inside the enclosing shadow (custom
      // properties inherit across the shadow boundary).
      documentToken: getComputedStyle(document.documentElement).getPropertyValue('--probe-paper').trim(),
      nestedToken: nestedUtility
        ? getComputedStyle(nestedUtility).getPropertyValue('--probe-paper').trim()
        : '',
      // The document reset the application never asked for must be absent: a
      // runtime-created heading outside every shadow tree keeps the UA's own
      // margins and sizes when no preflight reset is in force.
      resetProbe: (() => {
        const heading = document.createElement('h1');
        const list = document.createElement('ul');
        list.appendChild(document.createElement('li'));
        document.body.append(heading, list);
        return {
          h1MarginTop: getComputedStyle(heading).marginTop,
          listStyleType: getComputedStyle(list).listStyleType,
        };
      })(),
      // The token source reached the document: the role the utility names
      // resolves to a real colour rather than to nothing.
      brand: getComputedStyle(document.documentElement).getPropertyValue('--probe-brand').trim(),
      stylesheetHrefs: [...document.querySelectorAll('link[rel=stylesheet]')].map((link) => link.getAttribute('href')),
      cardSheetHref: card?.shadowRoot?.querySelector('link[data-oe-static-styles]')?.getAttribute('href') ?? null,
      // The probe-card's own authored sheet (bound through static styles) is a
      // separate delivery from the compiled component sheet.
      cardOwnSheet: card?.shadowRoot?.querySelectorAll('link[rel=stylesheet]').length ?? 0,
      cardSheetUrls: [...(card?.shadowRoot?.querySelectorAll('link[rel=stylesheet]') ?? [])].map(
        (link) => link.getAttribute('href'),
      ),
      // The sheets the SHADOW LAYOUT's DSD declares — the shadow delivery
      // channel its nested light page depends on.
      layoutSheetUrls: [...(layoutRoot?.querySelectorAll('link[rel=stylesheet]') ?? [])].map(
        (link) => link.getAttribute('href'),
      ),
      shadowUtilityCarriers: [],
      shadowUtilitySheet: null,
      nestedUtilityCarriers: [],
      nestedUtilitySheet: null,
      componentSheetCss: null,
    };
  });

  // The component sheet's own bytes, fetched from the URL the DSD declares.
  const componentCss = measured.cardSheetHref
    ? await fetch(baseUrl + measured.cardSheetHref).then((response) => response.text())
    : '';
  measured.componentSheetCssLength = componentCss.length;
  measured.componentSheetHasReset = /box-sizing:\\s*border-box/.test(componentCss);

  // Every sheet the page delivers, from BOTH channels: the document's own links
  // and every link each shadow root declares. Which compile carries the shadow
  // root's utility is the ENGINE's division to make (this adapter hands the
  // document compile the light candidates AND the tokens the engine's
  // extractors find in the walked module texts), so the row proves the utility
  // is DELIVERED — by whichever sheet carries its rule — rather than naming a
  // channel the engine is free to choose.
  const sheetUrls = [
    ...(measured.stylesheetHrefs ?? []),
    ...(measured.cardSheetUrls ?? []),
    ...(measured.layoutSheetUrls ?? []),
  ].filter((href, index, all) => typeof href === 'string' && all.indexOf(href) === index);
  const sheetBodies = new Map();
  for (const href of sheetUrls) {
    sheetBodies.set(href, await fetch(baseUrl + href).then((response) => response.text()));
  }
  // The utility the shadow span carries: the class p-4 compiles to the padding
  // shorthand the row below measures.
  const carriers = [...sheetBodies.entries()]
    .filter(([, css]) => /\.p-4\s*\{/.test(css))
    .map(([href]) => href);
  measured.shadowUtilityCarriers = carriers;
  measured.shadowUtilitySheet = carriers.length > 0 ? 'delivered' : 'absent';
  if (measured.shadowUtilitySheet === 'absent') {
    failures.push(
      'no delivered sheet carries the shadow utility rule (sheets: ' + sheetUrls.join(', ') + ')',
    );
  }
  // The NESTED light page's unique utility, as delivered INSIDE the enclosing
  // shadow: only sheets the layout's own DSD declares can style that tree — a
  // document-head sheet is unreachable from shadow DOM by definition.
  const nestedCarriers = (measured.layoutSheetUrls ?? []).filter((href) =>
    /\\.p-9\\s*\\{/.test(sheetBodies.get(href) ?? ''),
  );
  measured.nestedUtilityCarriers = nestedCarriers;
  measured.nestedUtilitySheet = nestedCarriers.length > 0 ? 'delivered' : 'absent';

  const expect = (label, actual, wanted) => {
    if (actual !== wanted) {
      failures.push(label + ' = ' + JSON.stringify(actual) + ' (expected ' + JSON.stringify(wanted) + ')');
    }
  };

  // The light root's own utility: p-6 in a build whose default preset is
  // presetWind4.
  if (measured.labUpgraded !== true) failures.push('the light-root packed-lab island never upgraded');
  expect('light root p-6 padding', measured.labRoot?.paddingTop, '24px');
  // A utility on a plain child of that root.
  expect('document utility mt-3 margin', measured.documentUtility?.marginTop, '12px');
  // The SHADOW root's utility (the component channel's reason to exist).
  expect('shadow utility p-4 padding', measured.shadowUtility?.paddingTop, '16px');
  // The declared shortcut from uno.config.ts, compiled by the engine.
  expect('declared shortcut rounded-lg padding', measured.cardWrapper?.paddingTop, '12px');
  expect('declared shortcut gap', measured.cardWrapper?.gap, '8px');
  // The SHADOW LAYOUT: the shell's own utility inside its shadow, and the
  // nested light page's UNIQUE utility. The class p-9 compiles to 36px and
  // appears in no other app source (the staging-time uniqueness guard
  // enforces that), so no rule the parent carries can be mistaken for the
  // delivery.
  expect('shadow layout shell p-5 padding', measured.layoutShell?.paddingTop, '20px');
  expect(
    'nested light page p-9 padding inside the enclosing shadow',
    measured.nestedUtility?.paddingTop,
    '36px',
  );
  // The theme source resolves inside the enclosing shadow too: bg-paper rides
  // the token chain to the Open Props gray-0 value. The utility compiles to a
  // color-mix at 100% opacity, which every engine serializes as an opaque
  // sRGB colour — spelled rgb()/rgba() by older engines and color(srgb …) by
  // CSS Color 4 serializers; the comparison normalizes all three to the sRGB
  // triple and tolerates nothing else.
  const toSrgbTriple = (value) => {
    const raw = String(value ?? '').trim();
    let match = /^rgba?\\(\\s*([\\d.]+)\\s*,\\s*([\\d.]+)\\s*,\\s*([\\d.]+)/.exec(raw);
    if (match) return match.slice(1, 4).map(Number).map(Math.round).join(',');
    match = /^color\\(srgb\\s+([\\d.e+-]+)\\s+([\\d.e+-]+)\\s+([\\d.e+-]+)/.exec(raw);
    if (match) return match.slice(1, 4).map(Number).map((c) => Math.round(c * 255)).join(',');
    return null;
  };
  const nestedPaper = toSrgbTriple(measured.nestedUtility?.backgroundColor);
  if (nestedPaper !== '248,249,250') {
    failures.push(
      'nested light page bg-paper = ' +
        JSON.stringify(measured.nestedUtility?.backgroundColor) +
        ' (expected the Open Props gray-0 colour through the inherited token chain)',
    );
  }
  // Tokens: the declared source resolves to the substituted value at the
  // document root, and the same computed value inherits across the shadow
  // boundary into the tree that consumes it.
  if (measured.documentToken !== '#f8f9fa') {
    failures.push(
      '--probe-paper at the document root = ' +
        JSON.stringify(measured.documentToken) +
        ' (expected the substituted Open Props gray-0 value)',
    );
  }
  if (measured.nestedToken === '') {
    failures.push('the token source did not reach the enclosing shadow');
  }
  if (measured.nestedToken !== measured.documentToken) {
    failures.push(
      'the token did not inherit into the enclosing shadow: ' +
        JSON.stringify(measured.nestedToken) +
        ' (document root: ' + JSON.stringify(measured.documentToken) + ')',
    );
  }
  // The shadow delivery channel, observed: the layout's DSD must declare the
  // sheets its tree consumes, and one of them must carry the nested utility.
  if (!Array.isArray(measured.layoutSheetUrls) || measured.layoutSheetUrls.length === 0) {
    failures.push('the shadow layout DSD declares no stylesheet link');
  }
  if (measured.nestedUtilitySheet === 'absent') {
    failures.push(
      'no sheet declared inside the enclosing shadow carries the nested light page utility ' +
        '(links: ' + (measured.layoutSheetUrls ?? []).join(', ') + ')',
    );
  }
  // The token source's role reaches the document: a bare-import composition
  // inlined and the role resolved to a real colour.
  if (measured.brand === '') failures.push('the declared token source did not reach the document');
  // The document sheet is the one the head links, and the component sheet is
  // the one the DSD declares: two deliveries, both present, both fetched.
  if (!Array.isArray(measured.stylesheetHrefs) || measured.stylesheetHrefs.length === 0) {
    failures.push('the built document links no stylesheet');
  }
  if (!measured.cardSheetHref) {
    failures.push('the DSD declared no component sheet link');
  }
  if (measured.componentSheetCssLength === 0) {
    failures.push('the DSD declared a component sheet URL that serves nothing');
  }
  // Which sheet carries the shadow utility is the ENGINE's division to make
  // (this adapter hands the document compile the admitted light candidates AND
  // the tokens the engine's extractors find in the walked module texts, so a
  // shadow utility can legitimately land there). What must hold is that it is
  // delivered and that the COMPONENT sheet carries no document reset.
  expect('component sheet carries no reset', measured.componentSheetHasReset, false);
  // This application DECLARES the engine, so it owns the document and the
  // reset is the application's to have (ADR-0167 §5): preflight rewrites the
  // runtime-created heading and list, which is the positive form of the same
  // probe the packaged UI appliance asserts in its reduced-entry form.
  expect('document reset present (h1 margin collapsed)', measured.resetProbe.h1MarginTop, '0px');
  expect('document reset present (list marker stripped)', measured.resetProbe.listStyleType, 'none');

  if (failures.length > 0) {
    throw new Error('[' + browserName + '] ' + failures.join(' | ') + ' :: ' + JSON.stringify(measured));
  }
  console.log('PASS packed UnoCSS consumer / ' + browserName);
} finally {
  await browser.close();
}
`;
