/**
 * ui dogfood — open-input/open-button form participation evidence (#1226).
 *
 * Observed in a real browser on the compiled framework:
 * - form association: FormData carries open-input values (including the
 *   initial value synced at activation);
 * - constraint validation: required + empty -> valueMissing on the host;
 * - formResetCallback clears values; formDisabledCallback mirrors a disabled
 *   fieldset (and the control drops out of FormData);
 * - open-button type="submit" runs the composed-submit choreography;
 * - delegatesFocus moves host focus onto the inner control; the open-input
 *   custom event fires per input.
 *
 * The page shell is a shadow-open DSD element, so document-level queries go
 * through the shadow-walker helpers (helpers.ts).
 */
import { expect, type Page, test } from '@playwright/test';
import { deepFirstExpr } from './helpers.ts';

/** Waits until the ui elements and the form-probe island are live. */
async function waitForForm(page: Page): Promise<void> {
  await page.waitForFunction(
    `customElements.get('open-input') !== undefined && ` +
      `customElements.get('open-button') !== undefined && ` +
      `${deepFirstExpr('form-probe')}` +
      `?.shadowRoot?.querySelector('#probe-status')?.textContent === 'probe-wired'`,
  );
}

/** FormData entries of #dogfood-form as a plain object (page context). */
const formDataJsonExpr = `(() => {
  const form = ${deepFirstExpr('#dogfood-form')};
  return form ? Object.fromEntries(new FormData(form).entries()) : null;
})()`;

test.describe('open-input / open-button form participation', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/form');
    await waitForForm(page);
  });

  test('FormData carries open-input values, including the activation-time initial value', async ({
    page,
  }) => {
    await expect(page.locator('#email input')).toHaveValue('ada@example.com');
    expect(await page.evaluate(formDataJsonExpr)).toEqual({
      username: '',
      email: 'ada@example.com',
    });

    await page.locator('#username input').fill('ada');
    expect(await page.evaluate(formDataJsonExpr)).toEqual({
      username: 'ada',
      email: 'ada@example.com',
    });
  });

  test('the outer form applies native email constraints to the generated input', async ({
    page,
  }) => {
    await page.locator('#username input').fill('Ada');
    const email = page.locator('open-input#email');
    await email.locator('input').fill('not-an-email');
    await expect(email).toHaveJSProperty('value', 'not-an-email');
    await page.locator('#submit-native').click();
    await expect(page.locator('#form-output')).toBeEmpty();
    expect(await email.evaluate((host) => host.closest('form')!.checkValidity())).toBe(false);

    const transitions = await email.evaluate((node) => {
      const host = node as HTMLElement & { value: string; type: string; required: boolean };
      const form = host.closest('form')!;
      host.type = 'text';
      const textAccepted = form.checkValidity();
      host.setAttribute('type', 'EMAIL');
      const emailRejected = !form.checkValidity();
      host.value = '';
      const optionalEmptyAccepted = form.checkValidity();
      host.required = true;
      const requiredEmptyRejected = !form.checkValidity();
      host.value = 'ada@example.com';
      return { textAccepted, emailRejected, optionalEmptyAccepted, requiredEmptyRejected };
    });
    expect(transitions).toEqual({
      textAccepted: true,
      emailRejected: true,
      optionalEmptyAccepted: true,
      requiredEmptyRejected: true,
    });
    await page.locator('#submit-native').click();
    await expect(page.locator('#form-output')).toHaveText(
      '{"username":"Ada","email":"ada@example.com"}',
    );
  });

  test('email validity applies at hydration and fresh mount, and clears on reset', async ({
    page,
  }) => {
    const validity = await page.locator('#initial-email-form').evaluate((node) => {
      const form = node as HTMLFormElement;
      const ssrSeedRejected = !form.checkValidity();
      form.reset();
      const resetAccepted = form.checkValidity();
      const fresh = document.createElement('open-input');
      fresh.setAttribute('name', 'email');
      fresh.setAttribute('type', 'email');
      fresh.setAttribute('value', 'bad-email');
      form.append(fresh);
      return { ssrSeedRejected, resetAccepted, freshSeedRejected: !form.checkValidity() };
    });
    expect(validity).toEqual({
      ssrSeedRejected: true,
      resetAccepted: true,
      freshSeedRejected: true,
    });
  });

  test('open-button type=submit submits the form with the ui values', async ({ page }) => {
    await page.locator('#username input').fill('ada');
    await page.locator('#submit-open button').click();
    // The probe preventDefaults and echoes FormData: no navigation happens.
    await expect(page).toHaveURL(/\/form$/);
    await expect(page.locator('#form-output')).toHaveText(
      '{"username":"ada","email":"ada@example.com"}',
    );
  });

  test('open-button preserves constraint validation before a form submit event', async ({
    page,
  }) => {
    await page.locator('#submit-open button').click();
    const state = await page.evaluate(`(() => {
      const form = ${deepFirstExpr('#dogfood-form')};
      return { valid: form?.checkValidity() ?? true };
    })()`);
    expect(state).toEqual({ valid: false });
    await expect(page.locator('#form-output')).toHaveText('');
  });

  test('open-button delivers one native submit event for an ordinary form', async ({ page }) => {
    await page.evaluate(`(() => {
      const form = ${deepFirstExpr('#single-delivery-form')};
      window.__singleDeliverySubmits = 0;
      form?.addEventListener('submit', () => { window.__singleDeliverySubmits++; });
    })()`);
    await page.locator('#single-delivery-submit button').click();

    const state = await page.evaluate(`(() => ({
      submits: window.__singleDeliverySubmits,
      dialogOpen: ${deepFirstExpr('#single-delivery-dialog')}?.hasAttribute('open') ?? false,
    }))()`);
    expect(state).toEqual({ submits: 1, dialogOpen: false });
  });

  test('open-button validates enhanced forms before dispatching from a shadow root', async ({
    page,
  }) => {
    let posts = 0;
    await page.route('**/form', async (route) => {
      if (route.request().method() === 'POST') posts++;
      await route.continue();
    });

    await page.locator('#enhanced-submit button').click();
    expect(await page.evaluate(`${deepFirstExpr('#enhanced-form')}?.checkValidity() ?? true`)).toBe(
      false,
    );
    expect(posts).toBe(0);
  });

  test('open-button enhancement intercepts one valid submit inside page shadow DOM', async ({
    page,
  }) => {
    // outerHTML omits the page's shadow tree. Replay the SSR response
    // and wait for the returned content before checking the POST count.
    const response = await page.request.get('/form');
    expect(response.ok()).toBe(true);
    const html = (await response.text()).replace(
      '<h1>ui dogfood — form</h1>',
      '<h1>Submitted</h1>',
    );
    const posts: string[] = [];
    await page.route('**/form', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      posts.push(route.request().resourceType());
      await route.fulfill({ status: 200, contentType: 'text/html', body: html });
    });

    await page.locator('#enhanced-required').fill('ready');
    await page.locator('#enhanced-submit button').click();
    await expect(page.locator('form-page h1')).toHaveText('Submitted');
    expect(posts).toEqual(['fetch']);
    await expect(page).toHaveURL(/\/form$/);
  });

  test('required + empty maps to valueMissing and blocks native submission', async ({ page }) => {
    await page.locator('#submit-native').click();
    const validity = await page.evaluate<{ invalid: boolean; formValid: boolean }>(`(() => {
      const host = ${deepFirstExpr('#username')};
      const form = ${deepFirstExpr('#dogfood-form')};
      return {
        invalid: host?.matches(':invalid') ?? false,
        formValid: form?.checkValidity() ?? true,
      };
    })()`);
    expect(validity.invalid).toBe(true);
    expect(validity.formValid).toBe(false);
    // The blocked submission never reached the probe.
    await expect(page.locator('#form-output')).toHaveText('');
  });

  test('form reset clears values through formResetCallback', async ({ page }) => {
    await page.locator('#username input').fill('ada');
    await page.locator('#reset-native').click();
    await expect(page.locator('#form-output')).toHaveText('{"username":"","email":""}');
    await expect(page.locator('#username input')).toHaveValue('');
    expect(await page.evaluate(formDataJsonExpr)).toEqual({ username: '', email: '' });
  });

  test('a disabled fieldset seats the effective state, refuses input, and drops out of FormData', async ({
    page,
  }) => {
    const locked = await page.evaluate(`(() => {
      const host = ${deepFirstExpr('#locked')};
      const inner = host?.shadowRoot?.querySelector('input');
      return {
        stateDisabled: host?.matches(':state(disabled)') ?? false,
        authorDisabled: host?.disabled ?? null,
        innerDisabled: inner?.disabled ?? null,
      };
    })()`);
    expect(locked).toEqual({ stateDisabled: true, authorDisabled: false, innerDisabled: true });

    expect(await page.evaluate(formDataJsonExpr)).not.toHaveProperty('locked');
    await page.locator('#locked input').focus();
    await expect(page.locator('#locked input')).not.toBeFocused();
    await page.keyboard.type('hacked');
    const afterTyping = await page.evaluate(`(() => {
      const host = ${deepFirstExpr('#locked')};
      return {
        hostValue: host?.value ?? null,
        inputValue: host?.shadowRoot?.querySelector('input')?.value ?? null,
      };
    })()`);
    expect(afterTyping, 'a locked field must not accept or publish input').toEqual({
      hostValue: '',
      inputValue: '',
    });

    // Re-enable the fieldset: the control rejoins the form (#1226: the
    // re-enable only works because the effective state stays separate from the
    // author property — an own `disabled` attribute would lock the state).
    await page.evaluate(`${deepFirstExpr('#locked-group')}?.removeAttribute('disabled')`);
    await expect
      .poll(() => page.evaluate(`${deepFirstExpr('#locked')}?.matches(':state(disabled)') ?? true`))
      .toBe(false);
    expect(await page.evaluate(formDataJsonExpr)).toHaveProperty('locked', '');
    // …and the control accepts input again.
    await page.locator('#locked input').focus();
    await page.keyboard.type('ok');
    expect(await page.evaluate(`${deepFirstExpr('#locked')}?.value ?? null`)).toBe('ok');
  });

  test('delegatesFocus lands host focus on the inner control; open-input fires per input', async ({
    page,
  }) => {
    await page.evaluate(`(() => {
      const w = window;
      w.__inputEvents = [];
      document.addEventListener('open-input', (event) => {
        w.__inputEvents.push(String(event.detail?.value));
      });
      ${deepFirstExpr('#username')}.focus();
    })()`);
    const focusedTag = await page.evaluate(
      `${deepFirstExpr('#username')}?.shadowRoot?.activeElement?.tagName ?? ''`,
    );
    expect(focusedTag).toBe('INPUT');

    await page.keyboard.type('abc');
    const events = await page.evaluate(`window.__inputEvents`);
    expect(events).toEqual(['a', 'ab', 'abc']);
  });
});
