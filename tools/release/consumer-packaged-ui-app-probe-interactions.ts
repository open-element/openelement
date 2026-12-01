/**
 * consumer-packaged-ui-app-probe-interactions.ts — the second half of the
 * browser computed-style matrix probe of the packed-artifact UI-appliance
 * consumer walkthrough (tools/release/consumer-packaged-ui-app.ts).
 *
 * This is the embedded Playwright program's real-keyboard half plus its
 * verdict: a top-layer dialog and a popover close through the user agent's own
 * Escape handling, the open-button keyboard rows, and the final PASS/FAIL
 * report. It continues the template literal started in
 * consumer-packaged-ui-app-probe-computed-styles.ts; the two constants are
 * concatenated by the runner into the original program text.
 */

export const UI_UTILITY_PROBE_SCRIPT_INTERACTIONS = `  // ── The keyboard half of the behaviour matrix (alpha15 A14) ──────────────
  // Real keys, driven from here: a top-layer <dialog> and a popover both close
  // through the user agent's own Escape handling, which a synthetic
  // KeyboardEvent dispatched in the page never reaches.
  const keys = await page.evaluate(() => {
    const a14 = globalThis.__a14;
    if (!a14 || !a14.dialogHost || !a14.dropdownHost) return null;
    // Open the dialog with the documented property, from a known focused
    // element, so "focus returned" has a target to return to.
    let element = document.activeElement;
    while (element && element.shadowRoot && element.shadowRoot.activeElement) {
      element = element.shadowRoot.activeElement;
    }
    a14.focusBefore = element;
    a14.opener.focus();
    a14.dialogHost.open = true;
    return { before: document.activeElement === a14.opener };
  });
  const dialogOpened = keys
    ? await page.evaluate(() => {
        const a14 = globalThis.__a14;
        return { open: a14.dialogEl.open, modal: a14.dialogEl.matches(':modal') };
      })
    : null;

  if (keys) await page.keyboard.press('Escape');
  const dialogAfterEscape = keys
    ? await page.evaluate(() => {
        const a14 = globalThis.__a14;
        return {
          open: a14.dialogEl.open,
          openFlag: a14.dialogHost.open,
          focusOnOpener: document.activeElement === a14.opener,
        };
      })
    : null;

  const dropdownFocused = keys
    ? await page.evaluate(() => {
        const a14 = globalThis.__a14;
        a14.trigger.focus();
        return {
          focused: a14.deepActive() === a14.trigger,
          contentOpen: a14.content.matches(':popover-open'),
        };
      })
    : null;
  // A real Enter on the trigger opens the popover; a real Escape closes it and
  // the user agent returns focus to the trigger.
  if (keys) await page.keyboard.press('Enter');
  const dropdownAfterEnter = keys
    ? await page.evaluate(() => {
        const a14 = globalThis.__a14;
        return { contentOpen: a14.content.matches(':popover-open') };
      })
    : null;
  if (keys) await page.keyboard.press('Escape');
  const dropdownAfterEscape = keys
    ? await page.evaluate(() => {
        const a14 = globalThis.__a14;
        return {
          contentOpen: a14.content.matches(':popover-open'),
          focusOnTrigger: a14.deepActive() === a14.trigger,
        };
      })
    : null;

  // open-button keyboard rows (alpha15): the control takes focus and a real
  // Enter fires the delegated click (counted on the host's open-click).
  const buttonFocused = keys
    ? await page.evaluate(() => {
        const a14 = globalThis.__a14;
        if (!a14.buttonEl) return null;
        a14.buttonEl.focus();
        return {
          focused: a14.deepActive() === a14.buttonEl,
          clicksBefore: a14.buttonClicks(),
        };
      })
    : null;
  if (keys && buttonFocused) await page.keyboard.press('Enter');
  const buttonAfterEnter = buttonFocused
    ? await page.evaluate(() => {
        const a14 = globalThis.__a14;
        return { clicks: a14.buttonClicks() };
      })
    : null;

  await page.goto(baseUrl + '/', { waitUntil: 'load' });
  await page.evaluate(DEEP);
  const home = await page.evaluate(() => {
    const counter = globalThis.__deepFind('my-counter');
    // The island's root element: its render is one wrapper div, and the probe
    // utility is injected into that element's class list below.
    const row = counter?.shadowRoot?.querySelector('div');
    return {
      counterFound: counter !== null,
      counterPaddingTop: row ? getComputedStyle(row).paddingTop : 'missing',
    };
  });

  const measured = {
    lab,
    home,
    keys: {
      dialogOpened,
      dialogAfterEscape,
      dropdownFocused,
      dropdownAfterEnter,
      dropdownAfterEscape,
      buttonFocused,
      buttonAfterEnter,
    },
  };
  const failures = [];
  if (!lab.widgetFound) failures.push('utility-widget was not found on /ui-lab');
  if (lab.widgetPaddingTop !== '32px') failures.push('p-8 padding-top=' + lab.widgetPaddingTop);
  if (lab.widgetFontWeight !== '600') failures.push('font-semibold weight=' + lab.widgetFontWeight);
  // The declared theme source reached the component sheet: the bg-probe role
  // painted a real colour inside the shadow tree. The computed value is
  // engine-normalized oklch, so this asserts "a real colour", while the
  // sheet-text assertion in the harness pins the exact role declaration.
  if (/^(?:rgba?\\(0, 0, 0, 0\\)|transparent)$/.test(lab.widgetBackground)) {
    failures.push('the declared package theme role did not paint: ' + lab.widgetBackground);
  }
  // The six @openelement/ui components, in an application with NO Tailwind
  // configuration: each value below is generated from the migrated utilities
  // (or from a retained sheet rule) and delivered by the packages' own
  // declarations.
  const components = lab.components ?? {};
  const expectComputed = (label, actual, expected) => {
    if (actual !== expected) failures.push(label + ' = ' + actual + ' (expected ' + expected + ')');
  };
  if (!components.buttonControl) failures.push('open-button was not found on /ui-lab');
  else {
    expectComputed('open-button control display', components.buttonControl.display, 'inline-flex');
    // font-sans: the theme's sans stack, resolved by the engine.
    if (!String(components.buttonControl.fontFamily).includes('sans-serif')) {
      failures.push('open-button font-sans utility did not apply: ' + components.buttonControl.fontFamily);
    }
  }
  if (!components.inputControl) failures.push('open-input was not found on /ui-lab');
  else {
    expectComputed('open-input control padding-top', components.inputControl.paddingTop, '8px');
    if (components.inputControl.width === '0px' || components.inputControl.width === 'auto') {
      failures.push('open-input w-full utility did not apply: ' + components.inputControl.width);
    }
  }
  if (!components.themeToggle) failures.push('open-theme-toggle was not found on /ui-lab');
  else {
    expectComputed('open-theme-toggle button width', components.themeToggle.width, '38px');
    // rounded-full: a pill, so the resolved radius is at least half the 38px box
    // (engines report 9999px, or a clamped value).
    const radius = Number.parseFloat(String(components.themeToggle.borderRadius));
    if (!Number.isFinite(radius) || radius < 19) {
      failures.push('open-theme-toggle rounded-full did not apply: ' + components.themeToggle.borderRadius);
    }
  }
  if (!components.codeChip) failures.push('open-code-block copy chip was not found on /ui-lab');
  else {
    expectComputed('open-code-block chip position', components.codeChip.position, 'absolute');
    expectComputed('open-code-block chip top', components.codeChip.top, '8px');
  }
  if (!components.dialogHeader) failures.push('open-dialog header was not found on /ui-lab');
  else {
    expectComputed('open-dialog header display', components.dialogHeader.display, 'flex');
    expectComputed('open-dialog header margin-bottom', components.dialogHeader.marginBottom, '16px');
  }
  if (!components.dropdownContent) failures.push('open-dropdown content was not found on /ui-lab');
  else {
    expectComputed('open-dropdown content min-width', components.dropdownContent.minWidth, '192px');
    expectComputed('open-dropdown content padding-top', components.dropdownContent.paddingTop, '8px');
  }
  // ── Behaviour for the three components the Site does not render (A14) ────
  // A green Site matrix covers open-button, open-code-block and
  // open-theme-toggle. These three render only on this artifact, so their
  // acceptance is here or nowhere.
  const behaviour = lab.behaviour ?? {};
  const expectValue = (label, actual, expected) => {
    if (actual !== expected) {
      failures.push(label + ' = ' + JSON.stringify(actual) + ' (expected ' + JSON.stringify(expected) + ')');
    }
  };
  const notUpgraded = (behaviour.upgraded ?? []).filter((tag) => String(tag).endsWith(':never'));
  if (notUpgraded.length > 0) {
    failures.push('packed components never upgraded: ' + notUpgraded.join(', '));
  }
  const input = behaviour.input;
  if (!input?.found) failures.push('open-input was not found on /ui-lab');
  else {
    expectValue('open-input label association', input.labelled, true);
    expectValue('open-input control focus', input.focused, true);
    expectValue('open-input value reached the host', input.valueOnHost, 'typed by the probe');
    if (!(input.eventCount >= 1)) {
      failures.push('open-input did not announce its change: ' + input.eventCount);
    }
    expectValue('open-input disabled reached the control', input.disabledControl, true);
    expectValue('open-input ::part(control)', input.controlPart, true);
    expectValue('open-input ::part(label)', input.labelPart, true);
  }

  const dialog = behaviour.dialog;
  const dialogKeys = measured.keys?.dialogOpened;
  const dialogAfter = measured.keys?.dialogAfterEscape;
  if (!dialog?.found) failures.push('open-dialog was not found on /ui-lab');
  else if (!dialogKeys || !dialogAfter) {
    // The keyboard half could not run: the handles were missing. Say so rather
    // than pass a half-measured row.
    failures.push('open-dialog keyboard rows did not run (the probe handles were missing)');
  } else {
    expectValue('open-dialog opened', dialogKeys.open, true);
    expectValue('open-dialog used the modal top layer', dialogKeys.modal, true);
    expectValue('open-dialog closed on a real Escape', dialogAfter.open, false);
    expectValue('open-dialog open flag followed', dialogAfter.openFlag, false);
    expectValue('open-dialog returned focus to its opener', dialogAfter.focusOnOpener, true);
    expectValue('open-dialog ::part(header)', dialog.hasHeaderPart, true);
    expectValue('open-dialog ::part(overlay)', dialog.hasOverlayPart, true);
  }

  const dropdown = behaviour.dropdown;
  const dropdownFocus = measured.keys?.dropdownFocused;
  const dropdownEnter = measured.keys?.dropdownAfterEnter;
  const dropdownEscape = measured.keys?.dropdownAfterEscape;
  if (!dropdown?.found) failures.push('open-dropdown was not found on /ui-lab');
  else if (!dropdownFocus || !dropdownEnter || !dropdownEscape) {
    failures.push('open-dropdown keyboard rows did not run (the probe handles were missing)');
  } else {
    expectValue('open-dropdown trigger tabindex', dropdown.triggerTabIndex, 0);
    expectValue('open-dropdown trigger takes focus', dropdownFocus.focused, true);
    expectValue('open-dropdown starts closed', dropdownFocus.contentOpen, false);
    expectValue('open-dropdown opened on a real Enter', dropdownEnter.contentOpen, true);
    expectValue('open-dropdown closed on a real Escape', dropdownEscape.contentOpen, false);
    expectValue('open-dropdown returned focus to its trigger', dropdownEscape.focusOnTrigger, true);
  }

  // ── open-button single-slot rows (alpha15, PR #1611 audit) ────────────────
  // One control element per state, no hidden sibling, and the user text both
  // ASSIGNED into the slot and RENDERED by the visible control — the two
  // readings the twin-sibling shape failed (assignment went to the hidden
  // anchor's slot; the visible button was blank).
  const button = behaviour.button;
  const buttonFocus = measured.keys?.buttonFocused;
  const buttonEnter = measured.keys?.buttonAfterEnter;
  if (!button?.found) failures.push('open-button was not found on /ui-lab');
  else {
    expectValue('open-button emitted one control', button.controlCount, 1);
    expectValue('open-button rendered the button branch', button.buttonTag, 'button');
    expectValue('open-button anchor branch absent', button.anchorPresent, false);
    expectValue('open-button hidden sibling absent', button.hiddenSibling, false);
    expectValue('open-button slot assignedText', button.assignedText, 'packed button');
    expectValue('open-button renderedText', button.renderedText, 'packed button');
    if (!buttonFocus || !buttonEnter) {
      failures.push('open-button keyboard rows did not run (the probe handles were missing)');
    } else {
      expectValue('open-button control takes focus', buttonFocus.focused, true);
      // The synthetic probe proves the delegated listener path; the delta
      // proves a REAL keyboard Enter fired the UA click on the control.
      expectValue('open-button probe click reached the host', button.probeClicks, 1);
      if (!(buttonEnter.clicks - buttonFocus.clicksBefore >= 1)) {
        failures.push(
          'open-button real Enter fired no click: ' +
            JSON.stringify({
              before: buttonFocus.clicksBefore,
              after: buttonEnter.clicks,
              probeClickError: button.probeClickError,
              pageErrors: (globalThis.__pageErrors ?? []).slice(0, 3),
            }),
        );
      }
    }
  }

  // A document-level "::part()" rule reaches every declared control part
  // through the shadow boundary. "missing" would mean the part no longer
  // exists; any other value means the consumer rule applied.
  const partRows = [
    ['open-button ::part(control)', lab.parts.buttonControl],
    ['open-theme-toggle ::part(toggle)', lab.parts.themeToggle],
    ['open-code-block ::part(copy)', lab.parts.codeCopy],
  ];
  for (const row of partRows) {
    if (row[1] === 'missing') failures.push(row[0] + ' is not exposed on its host');
    else expectComputed(row[0] + ' consumer outline', String(row[1]), 'solid 3px');
  }
  // The discriminator is the MEASURED application, not CSS.supports: this
  // WebKit build reports support for the rotate property yet ignores it in an
  // adopted sheet (and in the delivered shadow link), so support claims are not
  // evidence.
  const engineAppliesRotate =
    String(lab.engineRotateProperty) === '45deg' ||
    String(lab.engineRotateProperty).startsWith('matrix(');
  if (engineAppliesRotate) {
    const rotated = lab.widgetRotate === '45deg' || String(lab.widgetTransform).startsWith('matrix(');
    if (!rotated) failures.push('rotate-45 apply: rotate=' + lab.widgetRotate + ' transform=' + lab.widgetTransform);
  } else {
    // Reported platform boundary, measured: this engine does not implement the
    // independent rotate property that Tailwind v4 lowers rotate-45 to. The
    // delivered rule is verified by the artifact assertion; the lane does not
    // rewrite Tailwind's output into a transform fallback (no measured need).
    console.log('[' + browserName + '] rotate-45 not applied: engine lacks the rotate property (rule delivered, engine ignores it)');
  }
  if (!home.counterFound) failures.push('my-counter was not found on /');
  if (home.counterPaddingTop !== '8px') failures.push('starter island p-2 padding-top=' + home.counterPaddingTop);
  if (lab.lightTransform !== 'none') failures.push('component sheet leaked rotate-45 into the document: ' + lab.lightTransform);
  if (lab.lightPaddingTop !== '0px') failures.push('component sheet leaked p-8 into the document: ' + lab.lightPaddingTop);
  // ADR-0167 §5: the automatic entry must not reset the host document. This
  // appliance declares no 'tailwind' key, so every UA default below must be the
  // one the platform gave the runtime-created probe: preflight would have
  // replaced each with an inherited or zeroed value.
  const reset = measured.lab.resetProbe;
  if (reset.h1FontSize === '16px') failures.push('document reset leaked: h1 font-size was inherited (' + reset.h1FontSize + ')');
  if (reset.h1FontWeight === '400') failures.push('document reset leaked: h1 font-weight was inherited (' + reset.h1FontWeight + ')');
  if (reset.h1MarginTop === '0px') failures.push('document reset leaked: the h1 margin was zeroed');
  if (reset.inputBorderTopWidth === '0px') failures.push('document reset leaked: the native input border was stripped');
  if (reset.listStyleType === 'none') failures.push('document reset leaked: list markers were removed');
  if (lab.sheetStatus !== 200) failures.push('component sheet href did not load: ' + lab.sheetHref + ' status=' + lab.sheetStatus);
  if (!lab.sheetType.includes('text/css')) failures.push('component sheet content-type=' + lab.sheetType);
  if (failures.length > 0) throw new Error('[' + browserName + '] ' + failures.join(' | ') + ' :: ' + JSON.stringify(measured));
  console.log('UI-UTILITY-OK ' + browserName + ' ' + browser.version() + ' ' + JSON.stringify(measured));
  console.log('[rotate-ab:' + browserName + '] ' + JSON.stringify(measured.lab.rotateAb) + ' engine=' + browser.version());
} finally {
  await browser.close();
}
`;
