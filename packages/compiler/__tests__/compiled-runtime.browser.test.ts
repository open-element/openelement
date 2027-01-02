import { afterEach, describe, expect, test } from 'vitest';
import './fixtures/my-counter.tsx';
import './fixtures/live-timer.tsx';
import './fixtures/shadow-counter.tsx';
import './fixtures/control-lab.tsx';
import './fixtures/nested-control.tsx';
import './fixtures/context-provider.tsx';
import './fixtures/context-consumer.tsx';
import ssrFixtures from 'virtual:oe-test-ssr';

const fixtures = ssrFixtures as {
  readonly starterHtml: string;
  readonly shadowHtml: string;
  readonly labHtml: string;
  readonly nestedHtml: string;
  readonly contextHtml: string;
};

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('compiled runtime in real Chromium', () => {
  test('real starter MyCounter hydrates in place and preserves output identity', () => {
    document.body.innerHTML = fixtures.starterHtml;
    const host = document.querySelector('my-counter') as HTMLElement;
    expect(host).not.toBeNull();
    expect(host.hasAttribute('data-oe-ssr')).toBe(true);
    const outputBefore = host.querySelector('output') as HTMLOutputElement;
    const dec = host.querySelector('button[aria-label="Decrease count"]') as HTMLButtonElement;
    const inc = host.querySelector('button[aria-label="Increase count"]') as HTMLButtonElement;
    const reset = host.querySelector('button[aria-label="Reset count"]') as HTMLButtonElement;
    expect(outputBefore.textContent).toBe('0');
    expect(reset.disabled).toBe(true);
    expect(reset.hasAttribute('disabled')).toBe(true);

    inc.click();
    expect(host.querySelector('output')).toBe(outputBefore);
    expect(outputBefore.textContent).toBe('1');
    expect(reset.disabled).toBe(false);
    expect(reset.hasAttribute('disabled')).toBe(false);

    inc.click();
    expect(outputBefore.textContent).toBe('2');
    dec.click();
    expect(outputBefore.textContent).toBe('1');

    reset.click();
    expect(host.querySelector('output')).toBe(outputBefore);
    expect(outputBefore.textContent).toBe('0');
    expect(reset.disabled).toBe(true);
    expect(document.activeElement).toBe(inc);
  });

  test('real starter LiveTimer mounts client-only, ticks, pauses/resumes and disconnects cleanly', async () => {
    expect(fixtures.starterHtml).toContain('<live-timer data-oe-activate="only"></live-timer>');
    document.body.innerHTML = fixtures.starterHtml;
    const timer = document.querySelector('live-timer') as HTMLElement;
    expect(timer).not.toBeNull();
    expect(timer.hasAttribute('data-oe-ssr')).toBe(false);
    const value = timer.querySelector('[role="timer"] span') as HTMLElement;
    const pauseButton = timer.querySelector('button') as HTMLButtonElement;
    expect(pauseButton.textContent?.trim()).toBe('Pause');

    await wait(350);
    const tickingValue = value.textContent ?? '';
    expect(parseFloat(tickingValue)).toBeGreaterThan(0);

    pauseButton.click();
    expect(pauseButton.textContent?.trim()).toBe('Resume');
    const pausedValue = value.textContent;
    expect(pausedValue).toBe(tickingValue);
    await wait(250);
    expect(value.textContent).toBe(pausedValue);

    pauseButton.click();
    expect(pauseButton.textContent?.trim()).toBe('Pause');
    await wait(350);
    expect(value.textContent).not.toBe(pausedValue);

    const beforeDisconnect = value.textContent;
    timer.remove();
    await wait(300);
    expect(value.textContent).toBe(beforeDisconnect);
  });

  test('shadow DSD component hydrates existing shadowRoot without duplicating style links', () => {
    const container = document.createElement('div');
    container.setHTMLUnsafe(fixtures.shadowHtml);
    document.body.append(container);
    const host = container.querySelector('shadow-counter') as HTMLElement;
    expect(host).not.toBeNull();
    const root = host.shadowRoot;
    expect(root).not.toBeNull();
    const links = () => root!.querySelectorAll('link[data-oe-static-styles]');
    expect(links()).toHaveLength(1);
    expect(links()[0]!.getAttribute('href')).toBe('/__tests__/fixtures/shadow-counter.css');
    expect((root as ShadowRoot & { delegatesFocus?: boolean }).delegatesFocus).toBe(true);

    const outputBefore = root!.querySelector('output') as HTMLOutputElement;
    expect(outputBefore.textContent).toBe('0');
    expect(outputBefore.getAttribute('aria-label')).toBe('Count');
    const inc = root!.querySelector('button.inc') as HTMLButtonElement;
    const dec = root!.querySelector('button.dec') as HTMLButtonElement;
    inc.click();
    expect(root!.querySelector('output')).toBe(outputBefore);
    expect(outputBefore.textContent).toBe('1');
    expect(links()).toHaveLength(1);
    dec.click();
    expect(outputBefore.textContent).toBe('0');
    const slot = root!.querySelector('slot[name="footer"]');
    expect(slot).not.toBeNull();
  });

  test('compiled conditional and keyed list preserve focus and input value across moveBefore reordering', () => {
    expect(fixtures.labHtml).toContain('<!--oe:b:start-->');
    expect(fixtures.labHtml).toContain('<!--oe:b:end-->');
    expect(fixtures.labHtml).toContain('<!--oe:l:start-->');
    expect(fixtures.labHtml).toContain('<!--oe:l:end-->');
    document.body.innerHTML = fixtures.labHtml;
    const host = document.querySelector('control-lab') as HTMLElement;
    expect(host).not.toBeNull();
    const toggle = host.querySelector('button.toggle') as HTMLButtonElement;
    const cond = host.querySelector('.cond') as HTMLElement;
    const branchA = cond.querySelector('p.branch-a') as HTMLElement;
    expect(branchA.textContent).toBe('A: shown');
    toggle.click();
    expect(cond.querySelector('p.branch-a')).toBeNull();
    expect(cond.querySelector('p.branch-b')?.textContent).toBe('B');
    expect(branchA.isConnected).toBe(false);
    toggle.click();
    expect(cond.querySelector('p.branch-a')?.textContent).toBe('A: shown');

    const rows = () =>
      [...host.querySelectorAll<HTMLElement>('.rows .row')].map((row) => row.dataset.id);
    expect(rows()).toEqual(['a', 'b', 'c']);
    const inputA = host.querySelector('.row[data-id="a"] input') as HTMLInputElement;
    inputA.value = 'typed-value';
    inputA.focus();
    expect(document.activeElement).toBe(inputA);

    host.dispatchEvent(new CustomEvent('reverse-list', { bubbles: true, composed: true }));
    expect(rows()).toEqual(['c', 'b', 'a']);
    const movedRow = host.querySelector('.row[data-id="a"]') as HTMLElement;
    expect(movedRow.querySelector('input')).toBe(inputA);
    expect(inputA.value).toBe('typed-value');
    const supportsMoveBefore =
      typeof (document.body as HTMLElement & { moveBefore?: unknown }).moveBefore === 'function';
    if (supportsMoveBefore) expect(document.activeElement).toBe(inputA);
    expect(host.querySelector('.row[data-id="c"] span')?.textContent).toBe('Gamma:0');
    expect(host.querySelector('.row[data-id="b"] span')?.textContent).toBe('Beta:1');
    expect(host.querySelector('.row[data-id="a"] span')?.textContent).toBe('Alpha:2');

    host.dispatchEvent(new CustomEvent('reverse-list', { bubbles: true, composed: true }));
    expect(rows()).toEqual(['a', 'b', 'c']);
    expect(host.querySelector('.row[data-id="a"] input')).toBe(inputA);
    expect(inputA.value).toBe('typed-value');
    if (supportsMoveBefore) expect(document.activeElement).toBe(inputA);
    expect(host.querySelector('.row[data-id="a"] span')?.textContent).toBe('Alpha:0');
  });

  test('nested conditional and list hydration keep sibling nodes and survive branch switches', () => {
    document.body.innerHTML = fixtures.nestedHtml;
    const host = document.querySelector('nested-control') as HTMLElement;
    expect(host).not.toBeNull();
    expect(host.querySelector('.inner-label')?.textContent).toBe('inner');
    expect(host.querySelector('.deep')?.textContent).toBe('deep');
    expect(
      [...host.querySelectorAll('.nested-list .item')].map((item) => item.textContent),
    ).toEqual(['Alpha', 'Beta']);
    expect(host.querySelector('.sibling')?.textContent).toBe('sibling');

    const toggle = host.querySelector('button.toggle') as HTMLButtonElement;
    toggle.click();
    expect(host.querySelector('.off')?.textContent).toBe('off');
    expect(host.querySelector('.inner-wrap')).toBeNull();
    expect(host.querySelector('.sibling')?.textContent).toBe('sibling');

    toggle.click();
    expect(host.querySelector('.inner-label')?.textContent).toBe('inner');
    expect(host.querySelector('.deep')?.textContent).toBe('deep');
    expect(
      [...host.querySelectorAll('.nested-list .item')].map((item) => item.textContent),
    ).toEqual(['Alpha', 'Beta']);
    expect(host.querySelector('.sibling')?.textContent).toBe('sibling');
  });

  test('WCCG context flows across two compiled TSX components and reacts to updates', async () => {
    const container = document.createElement('div');
    container.setHTMLUnsafe(fixtures.contextHtml);
    document.body.append(container);
    const provider = container.querySelector('context-provider') as HTMLElement;
    const consumer = container.querySelector('context-consumer') as HTMLElement;
    expect(provider).not.toBeNull();
    expect(consumer).not.toBeNull();
    expect(provider.shadowRoot).not.toBeNull();
    await wait(0);
    const output = consumer.querySelector('.theme-value') as HTMLOutputElement;
    expect(output).not.toBeNull();
    expect(output.textContent).toBe('dark');

    const flip = provider.shadowRoot!.querySelector('button.flip') as HTMLButtonElement;
    expect(flip).not.toBeNull();
    flip.click();
    await wait(0);
    expect(output.textContent).toBe('light');
    flip.click();
    await wait(0);
    expect(output.textContent).toBe('dark');
  });
});
