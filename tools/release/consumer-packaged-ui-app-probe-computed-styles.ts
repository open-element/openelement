/**
 * consumer-packaged-ui-app-probe-computed-styles.ts — the first half of the
 * browser computed-style matrix probe of the packed-artifact UI-appliance
 * consumer walkthrough (tools/release/consumer-packaged-ui-app.ts).
 *
 * This is the embedded Playwright program's engine-side phase: cross-shadow
 * lookups, the packed page/component measurement and the computed-style rows.
 * The program is one string split at a blank-line boundary into two constants
 * so each source module stays under the file-size ceiling; the runner writes
 * `UI_UTILITY_PROBE_SCRIPT_COMPUTED_STYLES + UI_UTILITY_PROBE_SCRIPT_INTERACTIONS`,
 * which is byte-identical to the original single template literal.
 */

export const UI_UTILITY_PROBE_SCRIPT_COMPUTED_STYLES = `import { chromium, firefox, webkit } from '@playwright/test';

const [baseUrl, browserName] = process.argv.slice(2);
const browserType = browserName === 'chromium' ? chromium : browserName === 'firefox' ? firefox : browserName === 'webkit' ? webkit : null;
if (!baseUrl || !browserType) throw new Error('usage: pw-utility-probe.mjs <baseUrl> <chromium|firefox|webkit>');

// Islands live inside shadow trees (the layout is a shadow host and pages render
// through its slot), so every lookup pierces shadow roots.
const DEEP = \`(function () {
  const find = (root, selector) => {
    const direct = root.querySelector(selector);
    if (direct) return direct;
    for (const element of root.querySelectorAll('*')) {
      const shadow = element.shadowRoot;
      if (!shadow) continue;
      const found = find(shadow, selector);
      if (found) return found;
    }
    return null;
  };
  globalThis.__deepFind = (selector) => find(document, selector);
})()\`;

const browser = await browserType.launch({ headless: true });
try {
  const page = await browser.newPage();
  // Fail-safe diagnosis: any uncaught page error rides the measured result so
  // a failed behaviour row says WHY, not just THAT.
  const pageErrors = [];
  page.on('pageerror', (error) => { pageErrors.push(String(error?.message ?? error)); });
  globalThis.__pageErrors = pageErrors;

  await page.goto(baseUrl + '/ui-lab', { waitUntil: 'load' });
  await page.evaluate(DEEP);
  const lab = await page.evaluate(async () => {
    const widget = globalThis.__deepFind('utility-widget');
    const widgetSpan = widget?.shadowRoot?.querySelector('span');

    // Isolation probe: the class is added HERE, so no build-time scan saw it.
    const light = document.createElement('div');
    light.className = 'rotate-45 p-8';
    document.body.appendChild(light);

    // Document-reset probe (ADR-0167 §5). This appliance declares NO application
    // 'tailwind' key — an admitted package's requirement enabled the compile — so
    // the reduced entry must be in force and the document reset must be absent.
    // The elements are created at RUNTIME in the document (outside every shadow
    // root and every light-root component), so no authored sheet can reach them:
    // what they report is the UA default plus whatever the framework injected.
    // Each value below is exactly what preflight rewrites.
    const resetH1 = document.createElement('h1');
    resetH1.textContent = 'document reset probe';
    const resetList = document.createElement('ul');
    resetList.appendChild(document.createElement('li'));
    const resetInput = document.createElement('input');
    document.body.append(resetH1, resetList, resetInput);

    // ── WebKit rotate A/B (bounded): three delivery channels, both properties
    // and a GEOMETRIC read (a 100x100 box rotated 45deg has a ~141.4px bounding
    // box), so the verdict is the visual effect, not a support claim.
    const BOX = 'width:100px;height:100px;background:#123456;';
    const box = (selector) => {
      const element = document.createElement('div');
      element.style.cssText = BOX;
      element.className = selector;
      return element;
    };

    // Channel 1 — pure CSS, DOCUMENT stylesheet.
    const documentStyle = document.createElement('style');
    documentStyle.textContent = '.ab-doc-rotate { rotate: 45deg; } .ab-doc-transform { transform: rotate(45deg); }';
    document.head.appendChild(documentStyle);
    const docRotate = box('ab-doc-rotate');
    const docTransform = box('ab-doc-transform');
    const docPlain = box('');
    document.body.append(docRotate, docTransform, docPlain);

    // Channel 2 — pure CSS, SHADOW ROOT adopted constructed sheet.
    const shadowHost = document.createElement('div');
    const shadowRoot = shadowHost.attachShadow({ mode: 'open' });
    const shadowSheet = new CSSStyleSheet();
    shadowSheet.replaceSync('.ab-shadow-rotate { rotate: 45deg; } .ab-shadow-transform { transform: rotate(45deg); }');
    shadowRoot.adoptedStyleSheets = [shadowSheet];
    const shadowRotate = box('ab-shadow-rotate');
    const shadowTransform = box('ab-shadow-transform');
    const shadowPlain = box('');
    shadowRoot.append(shadowRotate, shadowTransform, shadowPlain);
    document.body.appendChild(shadowHost);

    // Channel 3 — the OpenElement-delivered packed component sheet, linked
    // inside a shadow root exactly as the widget's DSD declares it.
    const linkHost = document.createElement('div');
    const linkRoot = linkHost.attachShadow({ mode: 'open' });
    const widgetSheetHref = widget?.shadowRoot?.querySelector('link[data-oe-static-styles]')?.getAttribute('href') ?? '';
    if (widgetSheetHref) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = widgetSheetHref;
      linkRoot.appendChild(link);
    }
    const linkRotate = box('rotate-45');
    const linkPlain = box('');
    linkRoot.append(linkRotate, linkPlain);
    document.body.appendChild(linkHost);
    // A <link> applies asynchronously: wait for ITS sheet to be live before
    // measuring, bounded (the first measurement pass read a not-yet-applied
    // sheet and produced a false negative in chromium/webkit).
    const link = linkRoot.querySelector('link');
    if (link) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 2000);
        if (link.sheet) {
          clearTimeout(timer);
          resolve(undefined);
          return;
        }
        link.addEventListener('load', () => { clearTimeout(timer); resolve(undefined); }, { once: true });
      });
    }

    const geometry = (element) => {
      const rect = element.getBoundingClientRect();
      return { rotate: getComputedStyle(element).rotate, transform: getComputedStyle(element).transform, width: Math.round(rect.width * 10) / 10 };
    };
    const rotateAb = {
      documentRotate: geometry(docRotate),
      documentTransform: geometry(docTransform),
      documentPlain: geometry(docPlain),
      shadowRotate: geometry(shadowRotate),
      shadowTransform: geometry(shadowTransform),
      shadowPlain: geometry(shadowPlain),
      deliveredRotate: geometry(linkRotate),
      deliveredPlain: geometry(linkPlain),
      deliveredSheetHref: widgetSheetHref,
    };

    const capability = document.createElement('div');
    const capabilityRoot = capability.attachShadow({ mode: 'open' });
    const capabilitySheet = new CSSStyleSheet();
    capabilitySheet.replaceSync('.cap { rotate: 45deg; } .cap-transform { transform: rotate(45deg); }');
    capabilityRoot.adoptedStyleSheets = [capabilitySheet];
    const capRotate = document.createElement('span');
    capRotate.className = 'cap';
    const capTransform = document.createElement('span');
    capTransform.className = 'cap-transform';
    capabilityRoot.append(capRotate, capTransform);
    // Attached: computed styles of a detached subtree are empty.
    document.body.appendChild(capability);

    const sheetHref = widget?.shadowRoot?.querySelector('link[data-oe-static-styles]')?.getAttribute('href') ?? '';
    const sheetResponse = sheetHref ? await fetch(sheetHref) : null;

    // ── The six @openelement/ui components, styled with NO application
    // Tailwind configuration: one utility-derived computed value each, read
    // INSIDE the component's own shadow tree.
    const styleOf = (selector, inner) => {
      const host = globalThis.__deepFind(selector);
      const target = host?.shadowRoot?.querySelector(inner);
      return target ? getComputedStyle(target) : null;
    };
    const components = {
      buttonControl: (() => {
        const control = styleOf('open-button', 'button');
        return control ? { display: control.display, fontFamily: control.fontFamily } : null;
      })(),
      inputControl: (() => {
        const control = styleOf('open-input', 'input');
        return control ? { paddingTop: control.paddingTop, width: control.width } : null;
      })(),
      themeToggle: (() => {
        const toggle = styleOf('open-theme-toggle', 'button');
        return toggle ? { width: toggle.width, borderRadius: toggle.borderRadius } : null;
      })(),
      codeChip: (() => {
        const chip = styleOf('open-code-block', '.copy-btn');
        return chip ? { position: chip.position, top: chip.top } : null;
      })(),
      dialogHeader: (() => {
        const header = styleOf('open-dialog', '.dialog-header');
        return header ? { display: header.display, marginBottom: header.marginBottom } : null;
      })(),
      dropdownContent: (() => {
        const content = styleOf('open-dropdown', '.content');
        return content ? { minWidth: content.minWidth, paddingTop: content.paddingTop } : null;
      })(),
    };

    // ── Consumer-side ::part (alpha15 task 2) ──────────────────────────────
    // The declared part names are a PUBLIC contract (CUSTOMIZATION.md: they
    // never shrink), and the whole point of a part is that a DOCUMENT rule
    // reaches it through the shadow boundary. One consumer rule per declared
    // control part, then the computed value read back inside the shadow tree —
    // a sheet that stopped exposing the part would leave the outline unstyled.
    const partProbe = document.createElement('style');
    partProbe.textContent = [
      'open-button::part(control){outline:3px solid rgb(1, 2, 3)}',
      'open-theme-toggle::part(toggle){outline:3px solid rgb(1, 2, 3)}',
      'open-code-block::part(copy){outline:3px solid rgb(1, 2, 3)}',
    ].join('');
    // The rule has to live in the tree the host DOES: the lab page renders
    // inside the layout's shadow template (the starter ships a shadow-root
    // layout), so a document-head stylesheet would not match any of these
    // hosts at all — the same boundary the component sheet exists for.
    const partAnchor = globalThis.__deepFind('open-button');
    const partRoot = partAnchor ? partAnchor.getRootNode() : document;
    if (partRoot === document || partRoot === document.documentElement) {
      document.head.appendChild(partProbe);
    } else {
      partRoot.appendChild(partProbe);
    }
    const partOutline = (tag, part) => {
      const host = globalThis.__deepFind(tag);
      const exposed = host?.shadowRoot ? host.shadowRoot.querySelectorAll('[part]') : [];
      for (const node of exposed) {
        if (node.getAttribute('part') === part) {
          const style = getComputedStyle(node);
          return style.outlineStyle + ' ' + style.outlineWidth;
        }
      }
      return 'missing';
    };
    const parts = {
      buttonControl: partOutline('open-button', 'control'),
      themeToggle: partOutline('open-theme-toggle', 'toggle'),
      codeCopy: partOutline('open-code-block', 'copy'),
    };

    // ── Behaviour, not styles (alpha15 A14) ────────────────────────────────
    // The Site renders open-button, open-code-block and open-theme-toggle, so
    // its behaviour rows live in the Site's own matrix. open-input,
    // open-dialog and open-dropdown render ONLY here — computed styles say the
    // sheets arrived, these rows say the components work.
    //
    // The KEYBOARD half of each row is driven from the Playwright side (real
    // keys), not from synthetic KeyboardEvents here: a top-layer <dialog> and
    // a popover both close on the user agent's own Escape handling, which a
    // synthetic event never reaches — measured, chromium and firefox kept the
    // dialog open under a dispatched keydown while WebKit (whose path runs
    // through a listener) closed it. This block records the STATE; the driver
    // presses the keys.
    const behaviour = {};
    const upgraded = [];
    for (const tag of ['open-button', 'open-input', 'open-dialog', 'open-dropdown']) {
      upgraded.push(
        await customElements.whenDefined(tag).then(() => tag).catch(() => tag + ':never'),
      );
    }
    behaviour.upgraded = upgraded;

    const inputHost = globalThis.__deepFind('open-input');
    const inputControl = inputHost?.shadowRoot?.querySelector('input') ?? null;
    const inputLabel = inputHost?.shadowRoot?.querySelector('label') ?? null;
    let inputEvents = 0;
    if (inputHost) inputHost.addEventListener('open-input', () => { inputEvents += 1; });
    inputControl?.focus();
    const inputFocused = inputControl !== null && inputHost?.shadowRoot?.activeElement === inputControl;
    if (inputControl) {
      inputControl.value = 'typed by the probe';
      inputControl.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    if (inputHost) inputHost.disabled = true;
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    behaviour.input = {
      found: inputHost !== null,
      // The label must be ASSOCIATED with the control, not merely present.
      labelled: inputLabel !== null && inputControl !== null && inputLabel.control === inputControl,
      focused: inputFocused,
      valueOnHost: inputHost ? String(inputHost.value) : null,
      eventCount: inputEvents,
      disabledControl: inputControl?.disabled ?? null,
      controlPart: inputHost?.shadowRoot?.querySelector('[part=control]') !== null,
      labelPart: inputHost?.shadowRoot?.querySelector('[part=label]') !== null,
    };

    const dialogHost = globalThis.__deepFind('open-dialog');
    const dialogEl = dialogHost?.shadowRoot?.querySelector('dialog') ?? null;
    const opener = document.createElement('button');
    opener.id = 'a14-dialog-opener';
    document.body.appendChild(opener);
    behaviour.dialog = {
      found: dialogHost !== null,
      hasHeaderPart: dialogHost?.shadowRoot?.querySelector('[part=header]') !== null,
      hasOverlayPart: dialogHost?.shadowRoot?.querySelector('[part=overlay]') !== null,
      dialogPresent: dialogEl !== null,
    };

    const dropdownHost = globalThis.__deepFind('open-dropdown');
    // The focusable trigger is the consumer's slotted element, not the
    // presentational span the component wraps it in.
    const trigger =
      dropdownHost?.querySelector('[slot=trigger]') ??
      dropdownHost?.shadowRoot?.querySelector('[part=trigger]') ??
      null;
    const content = dropdownHost?.shadowRoot?.querySelector('[part=content]') ?? null;
    behaviour.dropdown = {
      found: dropdownHost !== null,
      triggerTag: trigger?.tagName.toLowerCase() ?? null,
      // A trigger the keyboard cannot reach is not a trigger. Its tabIndex and
      // resolved display are recorded so a failure says which one it is.
      triggerTabIndex: trigger?.tabIndex ?? null,
      triggerDisplay: trigger ? getComputedStyle(trigger).display : null,
      contentPresent: content !== null,
      contentTag: content?.tagName.toLowerCase() ?? null,
    };

    // ── open-button single-slot rows (alpha15, PR #1611 audit) ─────────────
    // The audit measured the OLD twin-sibling shape assigning the user's text
    // into the HIDDEN anchor's slot (same-name default slots assign by tree
    // order; hidden is not a slot force), leaving the visible button blank.
    // These rows prove the single-slot rewrite: exactly one control element,
    // no hidden sibling anywhere in the shadow root, the slot ASSIGNED the
    // user text, the control RENDERING it, and the control reachable by
    // keyboard (the click row is measured in the keyboard half below).
    const buttonHost = globalThis.__deepFind('open-button');
    const buttonEl = buttonHost?.shadowRoot?.querySelector('button') ?? null;
    const buttonAnchor = buttonHost?.shadowRoot?.querySelector('a') ?? null;
    const buttonSlot = buttonEl?.querySelector('slot') ?? null;
    let buttonClicks = 0;
    if (buttonHost) buttonHost.addEventListener('open-click', () => { buttonClicks += 1; });
    // Probe half: a synthetic click on the control itself. This separates
    // "the delegated listener is attached and open-click reaches the host"
    // from "a real keyboard Enter fired the UA click" — the keyboard half
    // below asserts the latter through its own click delta.
    let probeClicks = 0;
    if (buttonHost) buttonHost.addEventListener('open-click', () => { probeClicks += 1; });
    // What the control actually renders: the flattened text of the button,
    // resolving <slot> through its assigned nodes. (textContent alone
    // measures "" for slotted content — assigned light-DOM nodes are not
    // descendants — measured in chromium before wiring this row; a bare
    // textContent row would have asserted the blank-button bug as passing.)
    const flattenedText = (node) => {
      if (node.nodeType === 3) return node.textContent ?? '';
      if (node.tagName === 'SLOT') return node.assignedNodes().map(flattenedText).join('');
      let out = '';
      for (const child of node.childNodes) out += flattenedText(child);
      return out;
    };
    behaviour.button = {
      found: buttonHost !== null,
      controlCount: buttonHost?.shadowRoot?.querySelectorAll('[part=control]').length ?? 0,
      buttonTag: buttonEl?.tagName.toLowerCase() ?? null,
      anchorPresent: buttonAnchor !== null,
      hiddenSibling: (buttonHost?.shadowRoot?.querySelector('[hidden]')) !== null,
      assignedText: buttonSlot
        ? buttonSlot.assignedNodes().map((node) => node.textContent ?? '').join('')
        : null,
      renderedText: buttonEl ? flattenedText(buttonEl) : null,
      probeClicks: (function () {
        if (buttonEl) {
          try {
            buttonEl.click();
          } catch (error) {
            globalThis.__probeClickError = String(error?.message ?? error);
          }
        }
        return probeClicks;
      })(),
      probeClickError: globalThis.__probeClickError ?? null,
    };

    // Handles for the Playwright-driven keyboard half.
    // Focus retargeting hides the path from the document to a slotted element:
    // document.activeElement stops at the host, and the host shadow root's own
    // activeElement only ever names elements INSIDE that shadow root. The
    // consumer's trigger is neither. The walk below is the only honest way to
    // ask "is this exact element focused".
    const deepActive = () => {
      let node = document.activeElement;
      while (node && node.shadowRoot && node.shadowRoot.activeElement) {
        node = node.shadowRoot.activeElement;
      }
      return node;
    };
    globalThis.__a14 = {
      inputHost,
      dialogHost,
      dialogEl,
      dropdownHost,
      trigger,
      content,
      opener,
      deepActive,
      inputEvents: () => inputEvents,
      buttonEl,
      buttonClicks: () => buttonClicks,
    };

    return {
      widgetFound: widget !== null,
      behaviour,
      widgetPaddingTop: widgetSpan ? getComputedStyle(widgetSpan).paddingTop : 'missing',
      widgetFontWeight: widgetSpan ? getComputedStyle(widgetSpan).fontWeight : 'missing',
      // ADR-0167: the package-OWNED theme role. The appliance declares no
      // Tailwind configuration naming this source, so a non-transparent
      // background here is the declared-source path doing its job.
      widgetBackground: widgetSpan ? getComputedStyle(widgetSpan).backgroundColor : 'missing',
      components,
      parts,
      // Tailwind v4 lowers rotate-45 to the independent rotate property
      // (not transform), so both channels are read.
      widgetRotate: widgetSpan ? getComputedStyle(widgetSpan).rotate : 'missing',
      widgetTransform: widgetSpan ? getComputedStyle(widgetSpan).transform : 'missing',
      lightTransform: getComputedStyle(light).transform,
      lightPaddingTop: getComputedStyle(light).paddingTop,
      // ADR-0167 §5: preflight's four signatures, read from the runtime-created
      // document nodes above. A reset would inherit the heading's size and
      // weight, zero its margin, strip the native control's border and remove
      // the list marker.
      resetProbe: {
        h1FontSize: getComputedStyle(resetH1).fontSize,
        h1FontWeight: getComputedStyle(resetH1).fontWeight,
        h1MarginTop: getComputedStyle(resetH1).marginTop,
        inputBorderTopWidth: getComputedStyle(resetInput).borderTopWidth,
        listStyleType: getComputedStyle(resetList).listStyleType,
      },
      engineVersion: navigator.userAgent,
      rotateAb,
      rotatePropertySupported: CSS.supports('rotate', '45deg'),
      engineRotateProperty: getComputedStyle(capRotate).rotate,
      engineTransformProperty: getComputedStyle(capTransform).transform,
      sheetStatus: sheetResponse?.status ?? 0,
      sheetType: sheetResponse?.headers.get('content-type') ?? '',
      sheetHref,
    };
  });

`;
