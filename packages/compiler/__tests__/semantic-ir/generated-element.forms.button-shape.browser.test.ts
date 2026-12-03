/**
 * Button-shape generated-element form association (real Chromium, LOCAL).
 *
 * Split from `generated-element.forms.browser.test.ts` (Alpha18 wave 3b): the
 * describe area keeps its original name and its seven tests are moved verbatim,
 * so the registered test ids are unchanged. Shared helpers live in
 * `generated-element.forms-testlib.ts`.
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import {
  BUTTON_SITE,
  SETUPSUITE_TIMEOUT,
  buttonBundleFile,
  openPage,
  setupSuite,
  teardownSuite,
} from './generated-element.forms-testlib.ts';
import type { ButtonHost } from './generated-element.forms-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('button-shape generated element form association (Chromium)', () => {
  test('form.elements membership, external form=id, no published value, no validity claim', async () => {
    const page = await openPage(buttonBundleFile);
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeFormsButton;
        const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
        customElements.define(tagName, mod.ButtonElement);
        const form = document.createElement('form');
        const host = document.createElement(tagName);
        host.setAttribute('name', 'b');
        form.append(host);
        document.body.append(form);
        await tick();
        const ancestor = {
          staticFormAssociated:
            (mod.ButtonElement as unknown as { formAssociated?: boolean }).formAssociated === true,
          listed: Array.from(form.elements).includes(host),
          formDataKeys: Array.from(new FormData(form).keys()),
          checkValidity: form.checkValidity(),
          valid: host.matches(':valid'),
        };
        const externalForm = document.createElement('form');
        externalForm.id = 'external-form';
        document.body.append(externalForm);
        host.setAttribute('form', 'external-form');
        await tick();
        const external = {
          ancestorStillLists: Array.from(form.elements).includes(host),
          externalLists: Array.from(externalForm.elements).includes(host),
          externalKeys: Array.from(new FormData(externalForm).keys()),
        };
        return { ancestor, external };
      }, BUTTON_SITE.tag);
      expect(result.ancestor).toEqual({
        staticFormAssociated: true,
        listed: true,
        formDataKeys: [],
        checkValidity: true,
        valid: true,
      });
      expect(result.external).toEqual({
        ancestorStillLists: false,
        externalLists: true,
        externalKeys: [],
      });
    } finally {
      await page.close();
    }
  });

  test('disabled reflects to the host attribute and drives the custom states reversibly', async () => {
    const page = await openPage(buttonBundleFile);
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeFormsButton;
        const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
        customElements.define(tagName, mod.ButtonElement);
        const form = document.createElement('form');
        const fieldset = document.createElement('fieldset');
        const host = document.createElement(tagName) as unknown as ButtonHost;
        host.setAttribute('name', 'b');
        fieldset.append(host);
        form.append(fieldset);
        document.body.append(form);
        await tick();
        const customStates = (): { disabled: boolean; enabled: boolean } => ({
          disabled: host.matches(':state(disabled)'),
          enabled: host.matches(':state(enabled)'),
        });
        const snapshot = (): {
          disabled: boolean;
          attribute: boolean;
          states: { disabled: boolean; enabled: boolean };
        } => ({
          disabled: host.disabled,
          attribute: host.hasAttribute('disabled'),
          states: customStates(),
        });
        const initial = snapshot();
        host.disabled = true;
        await tick();
        const authored = snapshot();
        host.disabled = false;
        await tick();
        const cleared = snapshot();
        host.setAttribute('disabled', '');
        await tick();
        const attributeWrite = snapshot();
        host.removeAttribute('disabled');
        await tick();
        const attributeRemove = snapshot();
        fieldset.disabled = true;
        await tick();
        const fieldsetDisabled = snapshot();
        fieldset.disabled = false;
        await tick();
        const fieldsetEnabled = snapshot();
        return {
          initial,
          authored,
          cleared,
          attributeWrite,
          attributeRemove,
          fieldsetDisabled,
          fieldsetEnabled,
        };
      }, BUTTON_SITE.tag);
      expect(result.initial).toEqual({
        disabled: false,
        attribute: false,
        states: { disabled: false, enabled: true },
      });
      expect(result.authored).toEqual({
        disabled: true,
        attribute: true,
        states: { disabled: true, enabled: false },
      });
      expect(result.cleared).toEqual({
        disabled: false,
        attribute: false,
        states: { disabled: false, enabled: true },
      });
      expect(result.attributeWrite).toEqual({
        disabled: true,
        attribute: true,
        states: { disabled: true, enabled: false },
      });
      expect(result.attributeRemove).toEqual({
        disabled: false,
        attribute: false,
        states: { disabled: false, enabled: true },
      });
      // The fieldset-effective state is separate from the author property: the
      // reflecting row's attribute is never written by the callback, so the
      // authored state stays reversible (F2).
      expect(result.fieldsetDisabled).toEqual({
        disabled: false,
        attribute: false,
        states: { disabled: true, enabled: false },
      });
      expect(result.fieldsetEnabled).toEqual({
        disabled: false,
        attribute: false,
        states: { disabled: false, enabled: true },
      });
    } finally {
      await page.close();
    }
  });

  test('reset and restore are no-ops: the button configuration is untouched', async () => {
    const page = await openPage(buttonBundleFile);
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeFormsButton;
        const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
        customElements.define(tagName, mod.ButtonElement);
        const form = document.createElement('form');
        const host = document.createElement(tagName) as unknown as ButtonHost & { label: string };
        host.setAttribute('name', 'b');
        host.label = 'Send it';
        form.append(host);
        document.body.append(form);
        await tick();
        const before = {
          label: host.label,
          disabled: host.disabled,
          attribute: host.hasAttribute('disabled'),
          states: {
            disabled: host.matches(':state(disabled)'),
            enabled: host.matches(':state(enabled)'),
          },
        };
        host.formResetCallback();
        host.formStateRestoreCallback('restored', 'restore');
        host.formStateRestoreCallback(new File(['x'], 'x.txt'), 'restore');
        host.formStateRestoreCallback(new FormData(), 'restore');
        await tick();
        return {
          before,
          after: {
            label: host.label,
            disabled: host.disabled,
            attribute: host.hasAttribute('disabled'),
            states: {
              disabled: host.matches(':state(disabled)'),
              enabled: host.matches(':state(enabled)'),
            },
          },
          formDataKeys: Array.from(new FormData(form).keys()),
        };
      }, BUTTON_SITE.tag);
      expect(result.after).toEqual(result.before);
      expect(result.before).toEqual({
        label: 'Send it',
        disabled: false,
        attribute: false,
        states: { disabled: false, enabled: true },
      });
      expect(result.formDataKeys).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test('pre-upgrade disabled attribute replays into the reflecting property and states', async () => {
    const page = await openPage(buttonBundleFile);
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeFormsButton;
        const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
        const host = document.createElement(tagName) as unknown as ButtonHost;
        host.setAttribute('disabled', '');
        customElements.define(tagName, mod.ButtonElement);
        const form = document.createElement('form');
        form.append(host);
        document.body.append(form);
        await tick();
        return {
          disabled: host.disabled,
          attribute: host.hasAttribute('disabled'),
          formDataKeys: Array.from(new FormData(form).keys()),
          states: {
            disabled: host.matches(':state(disabled)'),
            enabled: host.matches(':state(enabled)'),
          },
        };
      }, BUTTON_SITE.tag);
      expect(result).toEqual({
        disabled: true,
        attribute: true,
        formDataKeys: [],
        states: { disabled: true, enabled: false },
      });
    } finally {
      await page.close();
    }
  });

  test('fieldset × author disabled interleavings end fully re-enabled; the fieldset path never writes the attribute', async () => {
    const page = await openPage(buttonBundleFile);
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeFormsButton;
        const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
        customElements.define(tagName, mod.ButtonElement);
        const snapshot = (
          host: ButtonHost,
        ): {
          disabled: boolean;
          attribute: boolean;
          states: { disabled: boolean; enabled: boolean };
        } => ({
          disabled: host.disabled,
          attribute: host.hasAttribute('disabled'),
          states: {
            disabled: host.matches(':state(disabled)'),
            enabled: host.matches(':state(enabled)'),
          },
        });
        // Order 1: author first, then the fieldset toggles around it.
        const formA = document.createElement('form');
        const fieldsetA = document.createElement('fieldset');
        const hostA = document.createElement(tagName) as unknown as ButtonHost;
        fieldsetA.append(hostA);
        formA.append(fieldsetA);
        document.body.append(formA);
        await tick();
        const aInitial = snapshot(hostA);
        hostA.disabled = true;
        await tick();
        const aAuthored = snapshot(hostA);
        fieldsetA.disabled = true;
        await tick();
        const aAuthoredPlusFieldset = snapshot(hostA);
        hostA.disabled = false;
        await tick();
        const aAuthorClearedUnderFieldset = snapshot(hostA);
        fieldsetA.disabled = false;
        await tick();
        const aFullyReenabled = snapshot(hostA);
        // Order 2: fieldset first, then the author toggles around it.
        const formB = document.createElement('form');
        const fieldsetB = document.createElement('fieldset');
        const hostB = document.createElement(tagName) as unknown as ButtonHost;
        fieldsetB.append(hostB);
        formB.append(fieldsetB);
        document.body.append(formB);
        await tick();
        fieldsetB.disabled = true;
        await tick();
        const bFieldset = snapshot(hostB);
        hostB.disabled = true;
        await tick();
        const bFieldsetPlusAuthored = snapshot(hostB);
        fieldsetB.disabled = false;
        await tick();
        const bFieldsetClearedUnderAuthor = snapshot(hostB);
        hostB.disabled = false;
        await tick();
        const bFullyReenabled = snapshot(hostB);
        return {
          order1: {
            aInitial,
            aAuthored,
            aAuthoredPlusFieldset,
            aAuthorClearedUnderFieldset,
            aFullyReenabled,
          },
          order2: {
            bFieldset,
            bFieldsetPlusAuthored,
            bFieldsetClearedUnderAuthor,
            bFullyReenabled,
          },
        };
      }, BUTTON_SITE.tag);
      // Order 1: the author attribute is the only attribute ever written; the
      // fieldset's effective state holds separately and clears cleanly.
      expect(result.order1.aInitial).toEqual({
        disabled: false,
        attribute: false,
        states: { disabled: false, enabled: true },
      });
      expect(result.order1.aAuthored).toEqual({
        disabled: true,
        attribute: true,
        states: { disabled: true, enabled: false },
      });
      expect(result.order1.aAuthoredPlusFieldset).toEqual({
        disabled: true,
        attribute: true,
        states: { disabled: true, enabled: false },
      });
      // The author clears while the fieldset is still disabled: the reflecting
      // row goes back to property=false/attribute-absent, the effective state
      // holds separately — this is exactly where a callback writing the
      // reflecting attribute would latch a permanent disable (F2 negative).
      expect(result.order1.aAuthorClearedUnderFieldset).toEqual({
        disabled: false,
        attribute: false,
        states: { disabled: true, enabled: false },
      });
      expect(result.order1.aFullyReenabled).toEqual({
        disabled: false,
        attribute: false,
        states: { disabled: false, enabled: true },
      });
      // Order 2: the fieldset disable never writes the reflecting attribute.
      expect(result.order2.bFieldset).toEqual({
        disabled: false,
        attribute: false,
        states: { disabled: true, enabled: false },
      });
      expect(result.order2.bFieldsetPlusAuthored).toEqual({
        disabled: true,
        attribute: true,
        states: { disabled: true, enabled: false },
      });
      expect(result.order2.bFieldsetClearedUnderAuthor).toEqual({
        disabled: true,
        attribute: true,
        states: { disabled: true, enabled: false },
      });
      expect(result.order2.bFullyReenabled).toEqual({
        disabled: false,
        attribute: false,
        states: { disabled: false, enabled: true },
      });
    } finally {
      await page.close();
    }
  });

  test('listing is not submitter identity: requestSubmit(host) refuses and no implicit submission fires', async () => {
    const page = await openPage(buttonBundleFile);
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeFormsButton;
        const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
        customElements.define(tagName, mod.ButtonElement);
        const form = document.createElement('form');
        const host = document.createElement(tagName);
        host.setAttribute('name', 'b');
        form.append(host);
        document.body.append(form);
        await tick();
        let submitEvents = 0;
        form.addEventListener('submit', () => submitEvents++);
        let thrown: { name: string | null; message: string | null } | null = null;
        try {
          form.requestSubmit(host);
        } catch (error) {
          thrown = {
            name: error instanceof Error ? error.name : null,
            message: error instanceof Error ? error.message : String(error),
          };
        }
        await tick();
        const afterRequestSubmitHost = { thrown, submitEvents };
        host.click();
        await tick();
        const afterHostClick = submitEvents;
        return {
          afterRequestSubmitHost,
          afterHostClick,
          listed: Array.from(form.elements).includes(host),
        };
      }, BUTTON_SITE.tag);
      expect(result.afterRequestSubmitHost.thrown).toEqual({
        name: 'TypeError',
        message: expect.stringContaining('submit button'),
      });
      expect(result.afterRequestSubmitHost.submitEvents).toBe(0);
      expect(result.afterHostClick).toBe(0);
      expect(result.listed).toBe(true);
    } finally {
      await page.close();
    }
  });

  test('the handler consumes the effective-disabled state at event time; the props sink does not update on fieldset changes', async () => {
    const page = await openPage(buttonBundleFile);
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeFormsButton;
        const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
        customElements.define(tagName, mod.ButtonElement);
        let openClicks = 0;
        document.addEventListener('open-click', () => openClicks++);
        const form = document.createElement('form');
        const fieldset = document.createElement('fieldset');
        const host = document.createElement(tagName) as HTMLElement & {
          disabled: boolean;
          label: string;
        };
        host.setAttribute('name', 'b');
        host.setAttribute('label', 'Send');
        fieldset.append(host);
        form.append(fieldset);
        document.body.append(form);
        await tick();
        const inner = host.shadowRoot?.querySelector('button.real') as HTMLButtonElement;
        let innerClicks = 0;
        inner.addEventListener('click', () => innerClicks++);
        // Baseline: the interactive path works while enabled.
        inner.click();
        await tick();
        const baseline = { openClicks, innerClicks, innerDisabled: inner.disabled };
        innerClicks = 0;
        // Fieldset-disable the host. The author property and the reflecting
        // attribute stay untouched; the props-disabled sink on the inner
        // button does NOT change (the recorded visual gap) — but the handler
        // reads the host's `:state(disabled)` at EVENT TIME, which is the
        // same CustomStateSet the shell writes from
        // authorDisabled || effectiveDisabled (the set the lifecycle env
        // exposes as env.states). The effective state is therefore visible
        // to the handler without any captured snapshot.
        fieldset.disabled = true;
        await tick();
        const fieldsetDisabled = {
          authorProperty: host.disabled,
          reflectingAttribute: host.hasAttribute('disabled'),
          innerSinkDisabled: inner.disabled,
          customState: host.matches(':state(disabled)'),
        };
        inner.click();
        await tick();
        // The DOM click DID reach the inner control (this is NOT platform
        // click suppression); the handler refused through the standard
        // :state() read — no open-click was dispatched.
        const guarded = { openClicks, innerClicks };
        innerClicks = 0;
        fieldset.disabled = false;
        await tick();
        inner.click();
        await tick();
        const reenabled = { openClicks, innerClicks };
        innerClicks = 0;
        // The author path still drives the sink normally: disabling through
        // the property renders the inner button natively disabled (its click
        // is not even dispatched).
        host.disabled = true;
        await tick();
        const authorDisabled = {
          innerSinkDisabled: inner.disabled,
          stateDisabled: host.matches(':state(disabled)'),
          reflectingAttribute: host.hasAttribute('disabled'),
        };
        let clickDuringAuthorDisabled = false;
        const probe = (): void => {
          clickDuringAuthorDisabled = true;
        };
        inner.addEventListener('click', probe);
        inner.click();
        inner.removeEventListener('click', probe);
        const openClicksAfterAuthor = openClicks;
        host.disabled = false;
        await tick();
        inner.click();
        await tick();
        return {
          baseline,
          fieldsetDisabled,
          guarded,
          reenabled,
          authorDisabled,
          clickDuringAuthorDisabled,
          openClicksAfterAuthor,
          openClicksFinal: openClicks,
        };
      }, BUTTON_SITE.tag);
      expect(result.baseline).toEqual({ openClicks: 1, innerClicks: 1, innerDisabled: false });
      expect(result.fieldsetDisabled).toEqual({
        authorProperty: false,
        reflectingAttribute: false,
        // The props sink does not change on a fieldset disable — exactly why
        // the handler must consume the effective state instead.
        innerSinkDisabled: false,
        customState: true,
      });
      // DOM click reached the inner control; the handler guard refused it.
      expect(result.guarded).toEqual({ openClicks: 1, innerClicks: 1 });
      expect(result.reenabled).toEqual({ openClicks: 2, innerClicks: 1 });
      expect(result.authorDisabled).toEqual({
        innerSinkDisabled: true,
        stateDisabled: true,
        reflectingAttribute: true,
      });
      expect(result.clickDuringAuthorDisabled).toBe(false);
      expect(result.openClicksAfterAuthor).toBe(2);
      expect(result.openClicksFinal).toBe(3);
    } finally {
      await page.close();
    }
  });
});
