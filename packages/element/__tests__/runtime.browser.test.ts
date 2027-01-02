import { afterEach, describe, expect, test } from 'vitest';
import { LitElement, html } from 'lit';
import { OpenElementError } from '@openelement/protocol/errors';
import {
  LitContextController,
  attachContextProvider,
  at,
  bindRef,
  blk,
  createContext,
  defineIsland,
  each,
  effect,
  emit,
  moveBefore,
  on,
  onCleanup,
  onConnect,
  onDispose,
  onError,
  onPropertyChange,
  provideContext,
  ref,
  setHtml,
  signal,
  tpl,
  trustedHtml,
  tx,
  useContext,
  useFormInternals,
  useHost,
  walk,
  type FormInternals,
  type TrustedHtml,
} from '../src/runtime/index.ts';

let seq = 0;
const tag = (name: string): string => `x-${name}-${++seq}`;

afterEach(() => {
  document.body.replaceChildren();
  delete document.documentElement.dataset.theme;
});

describe('island host DOM runtime', () => {
  test('Light DOM SSR hydration preserves node identity, focus and bindings', () => {
    const name = tag('light-counter');
    document.body.innerHTML =
      `<${name} data-oe-ssr="" data-oe-props='{"start":5}'>` +
      '<button type="button" class="dec">-</button>' +
      '<output>5</output>' +
      '<button type="button" class="inc">+</button>' +
      '<button type="button" class="reset" disabled>Reset</button>' +
      `</${name}>`;
    const host = document.body.firstElementChild as HTMLElement;
    const dec = host.querySelector('.dec') as HTMLButtonElement;
    const outputBefore = host.querySelector('output') as HTMLOutputElement;
    const inc = host.querySelector('.inc') as HTMLButtonElement;
    const reset = host.querySelector('.reset') as HTMLButtonElement;
    let hydrateSeen = false;
    let resetRef: { current: HTMLButtonElement | null } | undefined;
    let countSignal: ReturnType<typeof signal<number>> | undefined;
    defineIsland(name, {
      mount({ root, hydrate, props }) {
        hydrateSeen = hydrate;
        const start = (props.start as number) ?? 0;
        const count = signal(start);
        countSignal = count;
        const handle = ref<HTMLButtonElement>();
        resetRef = handle;
        const d = walk(root, [0]) as HTMLButtonElement;
        const out = walk(root, [1]) as HTMLOutputElement;
        const i = walk(root, [2]) as HTMLButtonElement;
        const r = walk(root, [3]) as HTMLButtonElement;
        bindRef(handle, i);
        tx(out, () => count.value);
        at(r, 'disabled', () => count.value === start);
        at(r, 'aria-label', () => count.value > 0);
        on(d, 'click', () => count.value--);
        on(i, 'click', () => count.value++);
        on(r, 'click', () => {
          count.value = start;
          handle.current?.focus();
        });
      },
    });
    expect(hydrateSeen).toBe(true);
    expect(host.querySelector('output')).toBe(outputBefore);
    expect(outputBefore.textContent).toBe('5');
    expect(reset.disabled).toBe(true);
    expect(reset.hasAttribute('disabled')).toBe(true);
    inc.focus();
    inc.click();
    expect(outputBefore.textContent).toBe('6');
    expect(host.querySelector('output')).toBe(outputBefore);
    expect(countSignal?.value).toBe(6);
    expect(reset.disabled).toBe(false);
    expect(reset.hasAttribute('disabled')).toBe(false);
    expect(reset.getAttribute('aria-label')).toBe('true');
    reset.click();
    expect(outputBefore.textContent).toBe('5');
    expect(resetRef?.current).toBe(inc);
    expect(host.shadowRoot?.activeElement ?? document.activeElement).toBe(inc);
    dec.focus();
    dec.click();
    expect(outputBefore.textContent).toBe('4');
    expect(reset.getAttribute('aria-label')).toBe('true');
  });

  test('Shadow DOM DSD hydration skips leading style link and never duplicates links', () => {
    const name = tag('dsd-counter');
    const container = document.createElement('div');
    container.setHTMLUnsafe(
      `<${name} data-oe-ssr=""><template shadowrootmode="open">` +
        '<link rel="stylesheet" href="/counter.css" data-oe-static-styles>' +
        '<button type="button" class="dec">-</button>' +
        '<output>0</output>' +
        '<button type="button" class="inc">+</button>' +
        `</template></${name}>`,
    );
    document.body.append(container);
    const host = container.firstElementChild as HTMLElement;
    expect(host.shadowRoot).not.toBeNull();
    const root = host.shadowRoot!;
    const outputBefore = root.querySelector('output') as HTMLOutputElement;
    let hydrateSeen = false;
    defineIsland(name, {
      root: 'shadow',
      styles: ['/counter.css'],
      mount({ root: mountRoot, hydrate }) {
        hydrateSeen = hydrate;
        const count = signal(0);
        const d = walk(mountRoot, [0]) as HTMLButtonElement;
        const out = walk(mountRoot, [1]) as HTMLOutputElement;
        const i = walk(mountRoot, [2]) as HTMLButtonElement;
        tx(out, () => count.value);
        on(d, 'click', () => count.value--);
        on(i, 'click', () => count.value++);
      },
    });
    expect(hydrateSeen).toBe(true);
    expect(root.querySelectorAll('link[data-oe-static-styles]')).toHaveLength(1);
    expect(root.querySelectorAll('button')).toHaveLength(2);
    expect(root.querySelector('output')).toBe(outputBefore);
    (root.querySelector('.inc') as HTMLButtonElement).click();
    expect(root.querySelector('output')).toBe(outputBefore);
    expect(outputBefore.textContent).toBe('1');
  });

  test('client Shadow DOM bindings cover styles, aria, URL sink, value, class and trusted HTML', () => {
    const name = tag('client-shadow');
    const buttonRef = ref<HTMLButtonElement>();
    let htmlSignal: ReturnType<typeof signal<TrustedHtml | null>> | undefined;
    let panelSignals: Record<string, { value: unknown }> | undefined;
    defineIsland(name, {
      root: 'shadow',
      styles: ['/client.css'],
      mount({ root, hydrate }) {
        expect(hydrate).toBe(false);
        root.appendChild(
          tpl(
            '<div><button type="button">go</button><a href="/ok">link</a>' +
              '<span></span><input type="text"><div class="html"></div></div>',
          )(),
        );
        const wrap = walk(root, [0]) as HTMLElement;
        const button = walk(wrap, [0]) as HTMLButtonElement;
        const link = walk(wrap, [1]) as HTMLAnchorElement;
        const styleEl = walk(wrap, [2]) as HTMLSpanElement;
        const input = walk(wrap, [3]) as HTMLInputElement;
        const htmlEl = walk(wrap, [4]) as HTMLDivElement;
        bindRef(buttonRef, button);
        button.focus();
        const disabled = signal(true);
        const pressed = signal(false);
        const url = signal('javascript:alert(1)');
        const styleValue = signal<string | Record<string, unknown>>('color: blue');
        const classValue = signal('one two');
        const inputValue = signal('ab');
        htmlSignal = signal<TrustedHtml | null>(trustedHtml('<b class="trusted">bold</b>'));
        at(button, 'disabled', () => disabled.value);
        at(button, 'aria-pressed', () => pressed.value);
        at(link, 'href', () => url.value);
        at(styleEl, 'style', () => styleValue.value);
        at(styleEl, 'class', () => classValue.value);
        at(input, 'value', () => inputValue.value);
        setHtml(htmlEl, () => htmlSignal!.value);
        panelSignals = {
          disabled,
          pressed,
          url,
          styleValue,
          classValue,
          inputValue,
        };
      },
    });
    const host = document.createElement(name) as HTMLElement;
    document.body.append(host);
    const root = host.shadowRoot!;
    expect(root.querySelectorAll('link[data-oe-static-styles]')).toHaveLength(1);
    const button = root.querySelector('button') as HTMLButtonElement;
    const link = root.querySelector('a') as HTMLAnchorElement;
    const span = root.querySelector('span') as HTMLSpanElement;
    const input = root.querySelector('input') as HTMLInputElement;
    const htmlEl = root.querySelector('.html') as HTMLDivElement;
    expect(buttonRef.current).toBe(button);
    expect(button.disabled).toBe(true);
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(link.hasAttribute('href')).toBe(false);
    expect(span.getAttribute('style')).toBe('color: blue');
    expect(span.getAttribute('class')).toBe('one two');
    expect(input.value).toBe('ab');
    expect(htmlEl.innerHTML).toBe('<b class="trusted">bold</b>');
    const signals = panelSignals!;
    signals.disabled!.value = false;
    expect(button.disabled).toBe(false);
    expect(button.hasAttribute('disabled')).toBe(false);
    button.focus();
    expect(root.activeElement).toBe(button);
    signals.pressed!.value = true;
    expect(button.getAttribute('aria-pressed')).toBe('true');
    signals.url!.value = '  JAVA\tSCRIPT:alert(1)';
    expect(link.hasAttribute('href')).toBe(false);
    signals.url!.value = '/safe';
    expect(link.getAttribute('href')).toBe('/safe');
    signals.styleValue!.value = { color: 'red', opacity: 0.5 };
    expect(span.style.color).toBe('red');
    expect(span.style.opacity).toBe('0.5');
    signals.classValue!.value = '';
    expect(span.hasAttribute('class')).toBe(false);
    input.value = 'ab';
    input.setSelectionRange(1, 1);
    input.value = 'typed-by-user';
    signals.inputValue!.value = 'ab';
    expect(input.value).toBe('typed-by-user');
    signals.inputValue!.value = 'cd';
    expect(input.value).toBe('cd');
    expect(() => {
      htmlSignal!.value = 'raw <b>not trusted</b>' as unknown as TrustedHtml;
    }).toThrowError(OpenElementError);
    expect(htmlEl.innerHTML).toBe('<b class="trusted">bold</b>');
  });

  test('blk switches branches, adopts hydrated SSR node and disposes branch scopes', () => {
    const name = tag('cond');
    const show = signal<boolean | null>(true);
    const cleanups: string[] = [];
    defineIsland(name, {
      mount({ root }) {
        const anchor = document.createComment('oe:b:start');
        root.appendChild(anchor);
        blk(anchor, () => {
          if (show.value === null) return null;
          return show.value
            ? () => {
                const el = document.createElement('span');
                el.className = 'branch-a';
                onCleanup(() => cleanups.push('a'));
                tx(el, () => 'A');
                return el;
              }
            : () => {
                const el = document.createElement('span');
                el.className = 'branch-b';
                onCleanup(() => cleanups.push('b'));
                tx(el, () => 'B');
                return el;
              };
        });
      },
    });
    const host = document.createElement(name) as HTMLElement;
    document.body.append(host);
    expect(host.querySelector('.branch-a')?.textContent).toBe('A');
    show.value = false;
    expect(host.querySelector('.branch-a')).toBeNull();
    expect(host.querySelector('.branch-b')?.textContent).toBe('B');
    expect(cleanups).toEqual(['a']);
    show.value = null;
    expect(host.querySelector('.branch-b')).toBeNull();
    expect(cleanups).toEqual(['a', 'b']);
    show.value = true;
    expect(host.querySelector('.branch-a')?.textContent).toBe('A');
    host.remove();
    expect(cleanups).toEqual(['a', 'b', 'a']);
  });

  test('blk adopts existing SSR nodes with hydrate=true', () => {
    const name = tag('cond-ssr');
    const label = signal('hydrated');
    document.body.innerHTML = `<${name} data-oe-ssr=""><!--oe:b:start--><em class="ssr-node">old</em><!--oe:b:end--></${name}>`;
    const host = document.body.firstElementChild as HTMLElement;
    const ssrNode = host.querySelector('.ssr-node')!;
    defineIsland(name, {
      mount({ root, hydrate }) {
        const anchor = walk(root, [0]) as Comment;
        blk(
          anchor,
          () => () => {
            const existing = host.querySelector('.ssr-node') as HTMLElement | null;
            if (existing) {
              tx(existing, () => label.value);
              return existing;
            }
            const fresh = document.createElement('em');
            fresh.className = 'ssr-node';
            tx(fresh, () => label.value);
            return fresh;
          },
          hydrate,
        );
      },
    });
    expect(host.querySelector('.ssr-node')).toBe(ssrNode);
    expect(ssrNode.textContent).toBe('hydrated');
  });

  test('each uses moveBefore to preserve focus and triggers connectedMoveCallback', () => {
    const probeTag = tag('move-probe');
    const counts = { connect: 0, disconnect: 0, move: 0 };
    class MoveProbe extends HTMLElement {
      connectedCallback(): void {
        counts.connect++;
      }
      disconnectedCallback(): void {
        counts.disconnect++;
      }
      connectedMoveCallback(): void {
        counts.move++;
      }
    }
    customElements.define(probeTag, MoveProbe);
    interface Row {
      id: string;
      label: string;
    }
    const items = signal<Row[]>([
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
      { id: 'c', label: 'C' },
    ]);
    const cleanups: string[] = [];
    const name = tag('list');
    defineIsland(name, {
      mount({ root }) {
        const anchor = document.createComment('oe:b:start');
        root.appendChild(anchor);
        each(
          anchor,
          () => items.value,
          (item) => item.id,
          (item, index) => {
            const row = document.createElement('div');
            row.className = 'row';
            row.dataset.id = item.peek().id;
            const input = document.createElement('input');
            row.appendChild(input);
            const label = document.createElement('span');
            tx(label, () => `${item.value.label}:${index.value}`);
            row.appendChild(label);
            row.appendChild(document.createElement(probeTag));
            onCleanup(() => cleanups.push(item.peek().id));
            return row;
          },
        );
      },
    });
    const host = document.createElement(name) as HTMLElement;
    document.body.append(host);
    const rows = () => [...host.querySelectorAll<HTMLElement>('.row')];
    expect(rows().map((row) => row.dataset.id)).toEqual(['a', 'b', 'c']);
    const inputA = rows()[0]!.querySelector('input')!;
    inputA.focus();
    inputA.value = 'typed-value';
    expect(counts.connect).toBe(3);
    items.value = [
      { id: 'c', label: 'C' },
      { id: 'b', label: 'B' },
      { id: 'a', label: 'A' },
    ];
    expect(rows().map((row) => row.dataset.id)).toEqual(['c', 'b', 'a']);
    expect(rows()[2]!.querySelector('input')).toBe(inputA);
    expect(inputA.value).toBe('typed-value');
    const platformMoveBefore =
      typeof (document.body as HTMLElement & { moveBefore?: unknown }).moveBefore === 'function';
    if (platformMoveBefore) {
      expect(document.activeElement).toBe(inputA);
      expect(counts.move).toBeGreaterThan(0);
      expect(counts.disconnect).toBe(0);
    }
    expect(rows().map((row) => row.querySelector('span')?.textContent)).toEqual([
      'C:0',
      'B:1',
      'A:2',
    ]);
    items.value = [
      { id: 'c', label: 'C' },
      { id: 'b', label: 'B2' },
      { id: 'a', label: 'A' },
    ];
    expect(rows()[1]!.querySelector('span')?.textContent).toBe('B2:1');
    items.value = [
      { id: 'c', label: 'C' },
      { id: 'a', label: 'A' },
    ];
    expect(rows().map((row) => row.dataset.id)).toEqual(['c', 'a']);
    expect(cleanups).toContain('b');
    host.remove();
    expect(cleanups).toEqual(expect.arrayContaining(['c', 'a', 'b']));
  });

  test('context protocol works synchronously, reactively, through shadow DOM, for late providers and with Lit', async () => {
    const ctx = createContext<string>('test-theme-context', 'light');
    const consumerTag = tag('ctx-consumer');
    defineIsland(consumerTag, {
      mount({ root }) {
        const value = useContext(ctx);
        const out = document.createElement('output');
        root.appendChild(out);
        tx(out, () => value.value);
      },
    });

    const providerTag = tag('ctx-provider');
    const theme = signal('light');
    defineIsland(providerTag, {
      mount({ root }) {
        provideContext(ctx, theme);
        root.appendChild(document.createElement(consumerTag));
      },
    });
    const provider = document.createElement(providerTag);
    document.body.append(provider);
    const syncOut = provider.querySelector(`${consumerTag} output`) as HTMLOutputElement;
    expect(syncOut.textContent).toBe('light');
    theme.value = 'dark';
    expect(syncOut.textContent).toBe('dark');
    provider.remove();

    const shadowProviderTag = tag('ctx-shadow-provider');
    const shadowTheme = signal('open-light');
    defineIsland(shadowProviderTag, {
      root: 'shadow',
      mount({ root }) {
        provideContext(ctx, shadowTheme);
        root.appendChild(document.createElement(consumerTag));
      },
    });
    const shadowProvider = document.createElement(shadowProviderTag);
    document.body.append(shadowProvider);
    const shadowOut = shadowProvider.shadowRoot!.querySelector(
      `${consumerTag} output`,
    ) as HTMLOutputElement;
    expect(shadowOut.textContent).toBe('open-light');
    shadowTheme.value = 'open-dark';
    expect(shadowOut.textContent).toBe('open-dark');
    shadowProvider.remove();

    const lateProviderTag = tag('ctx-late-provider');
    const lateTheme = signal('late-light');
    const lateWrap = document.createElement(lateProviderTag) as HTMLElement;
    lateWrap.innerHTML = `<${consumerTag}></${consumerTag}>`;
    document.body.append(lateWrap);
    const lateConsumer = lateWrap.querySelector(consumerTag) as HTMLElement;
    expect(lateConsumer.querySelector('output')?.textContent).toBe('light');
    defineIsland(lateProviderTag, {
      root: 'shadow',
      mount() {
        provideContext(ctx, lateTheme);
      },
    });
    expect(lateConsumer.querySelector('output')?.textContent).toBe('late-light');
    lateTheme.value = 'late-dark';
    expect(lateConsumer.querySelector('output')?.textContent).toBe('late-dark');
    lateWrap.remove();

    const litTag = tag('lit-reader');
    class LitReader extends LitElement {
      label = '';
      constructor() {
        super();
        new LitContextController(this, ctx, (value) => {
          this.label = value;
        });
      }
      protected render(): unknown {
        return html`<span class="lit-label">${this.label}</span>`;
      }
    }
    customElements.define(litTag, LitReader);
    const holder = document.createElement('div');
    const providerValue = signal('lit-one');
    attachContextProvider(holder, ctx, providerValue);
    const reader = document.createElement(litTag) as LitElement;
    holder.appendChild(reader);
    document.body.appendChild(holder);
    await reader.updateComplete;
    expect(reader.shadowRoot?.querySelector('.lit-label')?.textContent).toBe('lit-one');
    providerValue.value = 'lit-two';
    await reader.updateComplete;
    expect(reader.shadowRoot?.querySelector('.lit-label')?.textContent).toBe('lit-two');
    holder.remove();
  });

  test('useFormInternals manages FACE value, validation and non-premature invalid state', () => {
    const name = tag('field');
    const form = document.createElement('form');
    const host = document.createElement(name);
    host.setAttribute('name', 'field');
    form.appendChild(host);
    document.body.appendChild(form);
    let internals!: FormInternals;
    defineIsland(name, {
      formAssociated: true,
      mount({ root }) {
        internals = useFormInternals();
        const input = document.createElement('input');
        root.appendChild(input);
        const value = signal('');
        effect(() => {
          const current = value.value;
          internals.setFormValue(current);
          internals.setValidity(current ? {} : { valueMissing: true });
        });
        on(input, 'input', () => {
          value.value = input.value;
        });
      },
    });
    expect(internals).toBeDefined();
    expect(internals.form).toBe(form);
    expect(host.matches(':state(invalid)')).toBe(false);
    expect(internals.validity.valueMissing).toBe(true);
    const probe = document.createElement('input');
    probe.required = true;
    expect(internals.validationMessage).toBe(probe.validationMessage);
    expect(internals.validationMessage.length).toBeGreaterThan(0);
    host.dispatchEvent(new Event('input', { bubbles: true }));
    expect(host.matches(':state(invalid)')).toBe(true);
    const input = host.querySelector('input')!;
    input.value = 'ok';
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    expect(host.matches(':state(invalid)')).toBe(false);
    expect(new FormData(form).get('field')).toBe('ok');
    expect(internals.checkValidity()).toBe(true);
    expect(internals.reportValidity()).toBe(true);
  });

  test('pre-upgrade queue replay, property change hooks, theme mirroring and reconnect lifecycle', async () => {
    const replayTag = tag('replay');
    const queueHost = document.createElement(replayTag) as HTMLElement & {
      __oeQueue?: unknown[];
    };
    queueHost.__oeQueue = [
      { type: 'click', detail: 'queued-1' },
      { type: 'click', detail: 'queued-2' },
    ];
    document.body.append(queueHost);
    const clicked: unknown[] = [];
    defineIsland(replayTag, {
      observedAttributes: ['count-value'],
      mount() {
        const host = useHost();
        on(host, 'click', (event) => clicked.push((event as CustomEvent).detail));
        onPropertyChange('countValue', (value) => changes.push(value));
      },
    });
    const changes: unknown[] = [];
    expect(clicked).toEqual(['queued-1', 'queued-2']);
    expect(queueHost.__oeQueue).toBeUndefined();
    queueHost.setAttribute('count-value', '2');
    expect(changes).toEqual(['2']);
    (queueHost as unknown as Record<string, unknown>).countValue = 3;
    expect(changes).toEqual(['2', 3]);
    queueHost.remove();
    document.body.append(queueHost);
    expect(clicked).toEqual(['queued-1', 'queued-2']);
    queueHost.remove();

    const propsTag = tag('props');
    const propHost = document.createElement(propsTag) as HTMLElement & { start?: number };
    propHost.start = 9;
    propHost.setAttribute('data-oe-props', '{"start":3,"nested":{"ok":true}}');
    document.body.append(propHost);
    let hydratedProps: Record<string, unknown> | undefined;
    defineIsland(propsTag, {
      observedAttributes: ['start'],
      mount({ props }) {
        hydratedProps = props;
      },
    });
    expect(hydratedProps!.start).toBe(9);
    expect(hydratedProps!.nested).toEqual({ ok: true });
    propHost.remove();

    document.documentElement.dataset.theme = 'dark';
    const themeTag = tag('themed');
    defineIsland(themeTag, { mount() {} });
    const themed = document.createElement(themeTag);
    document.body.append(themed);
    expect(themed.dataset.theme).toBe('dark');
    document.documentElement.dataset.theme = 'light';
    await Promise.resolve();
    expect(themed.dataset.theme).toBe('light');
    const override = document.createElement(themeTag);
    override.dataset.theme = 'custom';
    document.body.append(override);
    document.documentElement.dataset.theme = 'dark';
    await Promise.resolve();
    expect(override.dataset.theme).toBe('custom');
    themed.remove();
    override.remove();

    const lifeTag = tag('life');
    let mounts = 0;
    let connects = 0;
    let disposes = 0;
    let clicks = 0;
    let valueSignal: ReturnType<typeof signal<number>> | undefined;
    let effectRuns = 0;
    defineIsland(lifeTag, {
      mount({ root }) {
        mounts++;
        const value = signal(0);
        valueSignal = value;
        effect(() => {
          effectRuns++;
          void value.value;
        });
        const button = document.createElement('button');
        button.textContent = 'inc';
        root.appendChild(button);
        on(button, 'click', () => {
          clicks++;
          value.value++;
        });
        onConnect(() => {
          connects++;
        });
        onDispose(() => {
          disposes++;
        });
      },
    });
    const life = document.createElement(lifeTag);
    document.body.append(life);
    expect([mounts, connects, disposes, effectRuns]).toEqual([1, 1, 0, 1]);
    (life.querySelector('button') as HTMLButtonElement).click();
    expect(clicks).toBe(1);
    expect(effectRuns).toBe(2);
    const beforeMove = Array.from(life.children);
    const anchor = document.createElement('span');
    document.body.prepend(anchor);
    const sibling = document.createElement('div');
    document.body.appendChild(sibling);
    if (
      typeof (document.body as HTMLElement & { moveBefore?: unknown }).moveBefore === 'function'
    ) {
      document.body.moveBefore(life, anchor);
      expect([mounts, connects, disposes]).toEqual([1, 1, 0]);
      expect(Array.from(life.children)).toEqual(beforeMove);
    }
    (life.querySelector('button') as HTMLButtonElement).click();
    expect(clicks).toBe(2);
    life.remove();
    expect([mounts, connects, disposes]).toEqual([1, 1, 1]);
    valueSignal!.value = 99;
    expect(effectRuns).toBe(3);
    document.body.append(life);
    expect([mounts, connects, disposes]).toEqual([2, 2, 1]);
    (life.querySelector('button') as HTMLButtonElement).click();
    expect(clicks).toBe(3);
    // only the new listener is live after reconnect
    expect(clicks).toBe(3);
    life.remove();
  });

  test('onError routes mount failures and emit dispatches from handlers', () => {
    const errTag = tag('error');
    const errors: unknown[] = [];
    defineIsland(errTag, {
      mount() {
        onError((error) => errors.push(error));
        throw new Error('mount-boom');
      },
    });
    const errHost = document.createElement(errTag);
    expect(() => document.body.append(errHost)).not.toThrow();
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe('mount-boom');
    errHost.remove();

    const emitTag = tag('emit');
    const received: unknown[] = [];
    defineIsland(emitTag, {
      mount({ root }) {
        const button = document.createElement('button');
        root.appendChild(button);
        on(button, 'click', () => {
          emit('ping', { value: 3 });
        });
      },
    });
    const emitHost = document.createElement(emitTag);
    emitHost.addEventListener('ping', (event) => {
      received.push((event as CustomEvent).detail);
    });
    document.body.append(emitHost);
    (emitHost.querySelector('button') as HTMLButtonElement).click();
    expect(received).toEqual([{ value: 3 }]);
  });
});

describe('at/connect/control regressions', () => {
  test('at refuses unsafe attribute names and serializes enumerated booleans and hidden strings', () => {
    const el = document.createElement('div');
    for (const name of ['srcdoc', 'onclick', 'onerror', 'innerHTML', 'outerHTML', 'bad name']) {
      let caught: unknown;
      try {
        at(el, name, () => 'x');
      } catch (error) {
        caught = error;
      }
      expect(caught, name).toBeInstanceOf(OpenElementError);
      expect((caught as OpenElementError).code, name).toBe('OE_UNSAFE_ATTR_NAME');
    }
    at(el, 'title', () => 'ok');
    expect(el.getAttribute('title')).toBe('ok');

    const spell = signal<unknown>(false);
    at(el, 'spellcheck', () => spell.value);
    expect(el.getAttribute('spellcheck')).toBe('false');
    spell.value = true;
    expect(el.getAttribute('spellcheck')).toBe('true');
    spell.value = null;
    expect(el.hasAttribute('spellcheck')).toBe(false);

    at(el, 'draggable', () => false);
    expect(el.getAttribute('draggable')).toBe('false');
    at(el, 'contenteditable', () => false);
    expect(el.getAttribute('contenteditable')).toBe('false');
    at(el, 'contenteditable', () => 'plaintext-only');
    expect(el.getAttribute('contenteditable')).toBe('plaintext-only');

    const hidden = signal<unknown>('until-found');
    at(el, 'hidden', () => hidden.value);
    expect(el.getAttribute('hidden')).toBe('until-found');
    hidden.value = true;
    expect(el.getAttribute('hidden')).toBe('');
    hidden.value = false;
    expect(el.hasAttribute('hidden')).toBe(false);
  });

  test('closed declarative shadow DOM hydrates in place and preserves SSR DOM', () => {
    const name = tag('closed-dsd');
    const container = document.createElement('div');
    container.setHTMLUnsafe(
      `<${name} data-oe-ssr=""><template shadowrootmode="closed">` +
        `<output>0</output><button type="button">+</button></template></${name}>`,
    );
    document.body.append(container);
    const host = container.firstElementChild as HTMLElement;
    expect(host.shadowRoot).toBeNull();
    let hydrateSeen = false;
    let mountedRoot: ShadowRoot | null = null;
    let outputBefore: HTMLOutputElement | null = null;
    defineIsland(name, {
      root: 'closed',
      mount({ root, hydrate }) {
        hydrateSeen = hydrate;
        mountedRoot = root as ShadowRoot;
        const count = signal(0);
        const output = root.querySelector('output') as HTMLOutputElement;
        outputBefore = output;
        const button = root.querySelector('button') as HTMLButtonElement;
        tx(output, () => count.value);
        on(button, 'click', () => count.value++);
      },
    });
    expect(hydrateSeen).toBe(true);
    expect(mountedRoot).not.toBeNull();
    expect(outputBefore?.textContent).toBe('0');
    (mountedRoot!.querySelector('button') as HTMLButtonElement).click();
    expect(mountedRoot!.querySelector('output')).toBe(outputBefore);
    expect(outputBefore?.textContent).toBe('1');
  });

  test('onConnect runs after mount so bound refs and mounted DOM are populated', () => {
    const name = tag('connect-ref');
    let seen: HTMLButtonElement | null = null;
    let cleaned = 0;
    defineIsland(name, {
      mount({ root }) {
        const button = document.createElement('button');
        root.appendChild(button);
        const handle = ref<HTMLButtonElement>();
        onConnect(() => {
          seen = handle.current;
          return () => {
            cleaned++;
          };
        });
        bindRef(handle, button);
      },
    });
    const host = document.createElement(name);
    document.body.append(host);
    expect(seen).toBe(host.querySelector('button'));
    host.remove();
    expect(cleaned).toBe(1);
  });

  test('mirrored document theme is cleared on disconnect and resumes on reconnect', async () => {
    document.documentElement.dataset.theme = 'dark';
    const name = tag('theme-reconnect');
    defineIsland(name, { mount() {} });
    const host = document.createElement(name);
    document.body.append(host);
    expect(host.dataset.theme).toBe('dark');
    host.remove();
    expect(host.hasAttribute('data-theme')).toBe(false);
    document.body.append(host);
    expect(host.dataset.theme).toBe('dark');
    document.documentElement.dataset.theme = 'light';
    await Promise.resolve();
    expect(host.dataset.theme).toBe('light');
  });

  test('useFormInternals listens for invalid events and clears invalid state on cleanup', () => {
    const name = tag('form-invalid-event');
    const form = document.createElement('form');
    const host = document.createElement(name);
    form.appendChild(host);
    document.body.append(form);
    let internals!: FormInternals;
    defineIsland(name, {
      formAssociated: true,
      mount() {
        internals = useFormInternals();
        internals.setValidity({ valueMissing: true });
      },
    });
    expect(host.matches(':state(invalid)')).toBe(false);
    host.dispatchEvent(new Event('invalid'));
    expect(internals.states.has('invalid')).toBe(true);
    expect(host.matches(':state(invalid)')).toBe(true);
    internals.setValidity({ badInput: true });
    expect(internals.validationMessage).toBe('Invalid value.');
    host.remove();
    expect(internals.states.has('invalid')).toBe(false);
  });

  test('host prop stores use null-prototype objects and skip forbidden keys', () => {
    const name = tag('prop-guard');
    let captured: Record<string, unknown> | null = null;
    defineIsland(name, {
      observedAttributes: ['constructor'],
      mount({ props }) {
        captured = props;
      },
    });
    const host = document.createElement(name);
    host.setAttribute('constructor', 'blocked');
    document.body.append(host);
    expect(captured).not.toBeNull();
    expect(Object.getPrototypeOf(captured)).toBeNull();
    expect(Object.hasOwn(captured!, 'constructor')).toBe(false);
  });

  test('moveBefore falls back to insertBefore for disconnected nodes', () => {
    const parent = document.createElement('div');
    const first = document.createElement('span');
    const second = document.createElement('span');
    parent.append(first, second);
    expect(() => moveBefore(parent, second, first)).not.toThrow();
    expect(parent.firstChild).toBe(second);
    const detachedParent = document.createElement('div');
    const sibling = document.createElement('p');
    const moving = document.createElement('p');
    detachedParent.append(sibling);
    expect(() => moveBefore(detachedParent, moving, sibling)).not.toThrow();
    expect(detachedParent.firstChild).toBe(moving);
  });
});
