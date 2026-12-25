/**
 * open-copy-button — Lit T0 progressive-enhancement copy control.
 *
 * Declarative LitElement in light DOM (inherits document CSS). Reads the
 * rendered target element text by id so copied bytes never drift from visible
 * text, announces outcomes in a polite live region (with VoiceOver repeat
 * deduplication), returns to idle after 2 s, and lets readers dismiss errors.
 */
import { html, LitElement } from 'lit';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'open-copy-button',
  root: 'light',
  hydrate: 'visible',
  ssr: false,
});

type CopyState = 'idle' | 'copied' | 'failed';

export default class OpenCopyButton extends LitElement {
  static override properties = {
    target: { type: String },
    label: { type: String },
    copied: { type: String },
    announce: { type: String },
    failed: { type: String },
    dismiss: { type: String },
    accessibleName: { type: String, attribute: 'accessible-name' },
    copyState: { state: true },
    statusMessage: { state: true },
  };

  declare target: string;
  declare label: string;
  declare copied: string;
  declare announce: string;
  declare failed: string;
  declare dismiss: string;
  declare accessibleName: string;
  declare private copyState: CopyState;
  declare private statusMessage: string;

  private lastSpoken = '';
  private idleTimer: ReturnType<typeof globalThis.setTimeout> | undefined;

  constructor() {
    super();
    this.target = '';
    this.label = 'Copy';
    this.copied = 'Copied';
    this.announce = 'Copied to clipboard';
    this.failed = 'Copy failed — select the text manually';
    this.dismiss = 'Dismiss copy error';
    this.accessibleName = 'Copy';
    this.copyState = 'idle';
    this.statusMessage = '';
  }

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  override disconnectedCallback(): void {
    this.clearIdleTimer();
    super.disconnectedCallback();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== undefined) {
      globalThis.clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
  }

  private setStatus(message: string): void {
    if (message === '') {
      this.statusMessage = '';
      return;
    }
    let spoken = message;
    if (this.lastSpoken === spoken) spoken += '\u00A0';
    this.lastSpoken = spoken;
    this.statusMessage = spoken;
  }

  private fail(): void {
    this.clearIdleTimer();
    this.copyState = 'failed';
    this.setStatus(this.failed);
  }

  private onCopy = (): void => {
    this.clearIdleTimer();
    this.copyState = 'idle';
    this.setStatus('');

    const doc = this.ownerDocument ?? globalThis.document;
    const targetEl = this.target ? doc.getElementById(this.target) : null;
    const text = targetEl?.textContent?.trimEnd() ?? '';
    if (!text) {
      this.fail();
      return;
    }
    try {
      const clipboard = globalThis.navigator?.clipboard;
      if (!clipboard?.writeText) {
        this.fail();
        return;
      }
      clipboard.writeText(text).then(
        () => {
          this.copyState = 'copied';
          this.setStatus(this.announce);
          this.idleTimer = globalThis.setTimeout(() => {
            this.copyState = 'idle';
            this.setStatus('');
            this.idleTimer = undefined;
          }, 2000);
        },
        () => this.fail(),
      );
    } catch {
      this.fail();
    }
  };

  private onDismiss = (): void => {
    this.clearIdleTimer();
    this.querySelector<HTMLButtonElement>('.home-copy')?.focus({ preventScroll: true });
    this.copyState = 'idle';
    this.setStatus('');
  };

  protected override render() {
    return html`<span class="home-copy-wrap" data-state=${this.copyState}
      ><button
        type="button"
        class="home-copy"
        part="button"
        aria-label=${this.accessibleName}
        @click=${this.onCopy}
      >
        ${this.copyState === 'copied' ? this.copied : this.label}</button
      ><span class="home-copy-status" role="status" aria-live="polite" aria-atomic="true"
        >${this.statusMessage}</span
      ><button
        type="button"
        class="home-copy-dismiss"
        aria-label=${this.dismiss}
        @click=${this.onDismiss}
      >
        ×
      </button></span
    >`;
  }
}
