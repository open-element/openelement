import { expect, test } from '@playwright/test';
import errorCodes from '../content/reference/errors.json' with { type: 'json' };
import { recoveryFor } from '../app/site-ui/error-recovery.ts';

for (const { prefix, next, expected, evidence } of [
  {
    prefix: '',
    next: 'What to check',
    expected: 'The failure did not supply a more specific framework code.',
    evidence: 'Build diagnostic envelope',
  },
  {
    prefix: '/zh',
    next: '检查步骤',
    expected: '这次失败没有提供更具体的框架错误码。',
    evidence: '构建诊断信封',
  },
]) {
  test(`diagnostic recovery and its guide work on ${prefix}/errors/`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${prefix}/errors/#UNKNOWN`);

    const compiler = page.locator('#error-codes article');
    const runtime = page.locator('#runtime-codes article');
    await expect(compiler).toHaveCount(errorCodes.diagnostics.length);
    await expect(runtime).toHaveCount(errorCodes.runtime.length);
    await expect(compiler.locator('dt').filter({ hasText: next })).toHaveCount(
      errorCodes.diagnostics.length,
    );
    const locale = prefix ? 'zh' : 'en';
    const runtimeChecks = errorCodes.runtime.filter(
      ({ value, family }) => !recoveryFor(value, family, locale).fallbackStage,
    );
    await expect(runtime.locator('dt')).toHaveText(runtimeChecks.map(() => next));
    await expect(page.locator('#OEC9042 dd').first()).toContainText(
      prefix ? '不受支持' : 'unsupported',
    );
    const source = page.locator('#OE_CLAIM_DYNAMIC_NODE_IN_STATIC_REGION');
    for (const id of [
      'OE_WORKSPACE_ANCHOR_LOOKUP_FAILED',
      'OE_CLAIM_DYNAMIC_NODE_IN_STATIC_REGION',
    ]) {
      const record = errorCodes.runtime.find(({ value }) => value === id)!;
      const summary = page
        .locator(`article[id="${id}"]`)
        .getByText(record.summary.replaceAll('`', ''));
      await expect(summary).toBeVisible();
      expect(await summary.evaluate((node) => node.closest('[lang]')?.getAttribute('lang'))).toBe(
        'en',
      );
    }
    await expect(source).toContainText(
      'Bounded recovery met a dynamic node inside a static Block.',
    );
    const provenance = source.getByText('英文源码摘要', { exact: true });
    if (prefix) {
      await expect(provenance).toBeVisible();
      await expect(provenance).toHaveAttribute('lang', 'zh');
    } else {
      await expect(provenance).toBeHidden();
    }

    const unknown = page.locator('#UNKNOWN');
    await expect(unknown.getByText('英文源码摘要', { exact: true })).toBeHidden();
    await expect(unknown.getByText(expected, { exact: true })).toBeVisible();
    await unknown.getByRole('link', { name: evidence }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe(`${prefix}/guide/error-handling/`);
    await expect(
      page.locator(prefix ? '#机器可读的诊断信封' : '#the-machine-readable-envelope'),
    ).toBeVisible();
  });
}

test.describe('error registry without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  for (const prefix of ['', '/zh']) {
    test(`shared troubleshooting stays reachable on ${prefix}/errors/`, async ({ page }) => {
      const code = 'INVALID_CRITICAL_ASSETS';
      await page.goto(`${prefix}/errors/#${code}`);
      const row = page.locator(`article[id="${code}"]`);
      await expect(row).toBeInViewport();
      await expect(row).toContainText('… must be an object');
      await expect(row.getByRole('link', { name: code })).toHaveAttribute('href', `#${code}`);
      await expect(row.getByRole('link', { name: /GitHub/u })).toHaveAttribute(
        'href',
        /\/critical-assets\.ts#L\d+$/u,
      );

      const guide = row.getByRole('link', {
        name: prefix ? '构建诊断信封' : 'Build diagnostic envelope',
      });
      await expect(guide).toHaveAttribute('href', '#runtime-check-compiler');
      await guide.press('Enter');
      await expect(page).toHaveURL(/#runtime-check-compiler$/u);
      const check = page.locator('#runtime-check-compiler');
      await expect(check).toBeFocused();
      await expect(check).toContainText(
        prefix ? '先查看首条带源码位置的诊断' : 'Use the first source-located diagnostic',
      );
      await expect(check.getByRole('link')).toHaveAttribute(
        'href',
        `${prefix}/guide/error-handling/#${prefix ? '机器可读的诊断信封' : 'the-machine-readable-envelope'}`,
      );
      await page.locator('#runtime-codes > p > a[href="#error-lookup"]').click();
      await expect(page.locator('#error-lookup')).toBeFocused();
    });
  }
});

for (const { prefix, lookupName, check } of [
  { prefix: '', lookupName: 'Find an error code', check: 'What to check' },
  { prefix: '/zh', lookupName: '查找错误码', check: '检查步骤' },
]) {
  test(`build codes pasted from logs find their own anchors on ${prefix}/errors/`, async ({
    page,
  }) => {
    await page.goto(`${prefix}/errors/`);
    const lookup = page.getByRole('searchbox', { name: lookupName });
    for (const code of [
      'ROUTE_SCAN_ERROR',
      'OE_ROUTE_STYLE_UNRESOLVED_IMPORT',
      'OE_COMPONENT_PACKAGE_BUILD_STYLE_INVALID',
    ]) {
      await lookup.fill(`[${code}] build message`);
      await lookup.press('Enter');
      await expect(page).toHaveURL(new RegExp(`#${code}$`, 'u'));
      const row = page.locator(`article[id="${code}"]`);
      await expect(row).toBeFocused();
      await expect(row.getByText(check, { exact: true })).toBeVisible();
    }
    await page.goto(`${prefix}/errors/#internal-diagnostics`);
    const internal = page.locator('#internal-diagnostics');
    await expect(internal).toContainText('OEIR_*');
    await expect(internal.getByRole('link')).toHaveAttribute(
      'href',
      new RegExp(`^${prefix}/guide/error-handling/#`, 'u'),
    );
  });
}
