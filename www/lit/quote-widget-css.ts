/** Single owner of the Lit quote lane CSS, shared by the client widget and the DSD link emitter. */
export const LIT_QUOTE_CSS = `
    :host {
      display: block;
      color: var(--foreground, #191b24);
      font-family: var(--font-sans, system-ui, sans-serif);
    }
    *,
    *::before,
    *::after {
      box-sizing: border-box;
    }
    .lit-card {
      border: 1px solid var(--border, #e1e4ed);
      border-radius: var(--radius, 0.5rem);
      background: var(--card, #fff);
      color: var(--card-foreground, #191b24);
      padding: 1.15rem;
      font-size: 0.9rem;
    }
    .lit-top {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
    }
    .lit-badge {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      border: 1px solid var(--border, #e1e4ed);
      border-radius: 999px;
      padding: 0.2rem 0.55rem;
      color: var(--muted-foreground, #585e70);
      font-size: 0.68rem;
      font-weight: 600;
      letter-spacing: 0.05em;
      text-transform: uppercase;
    }
    .lit-tag {
      color: var(--muted-foreground, #585e70);
      font-family: var(--font-mono, ui-monospace, monospace);
      font-size: 0.7rem;
    }
    h3 {
      margin: 0.9rem 0 0.35rem;
      font-size: 1.125rem;
      font-weight: 640;
      letter-spacing: -0.01em;
    }
    p {
      margin: 0;
      color: var(--muted-foreground, #585e70);
      font-size: 0.85rem;
      line-height: 1.65;
    }
    .lit-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
      margin-top: 0.95rem;
    }
    @media (scripting: none) {
      .lit-actions {
        display: none;
      }
    }
    :host-context(html:not([data-js])) .lit-actions {
      display: none;
    }
    button {
      width: 2.3rem;
      height: 2.3rem;
      flex: none;
      border: 1px solid var(--border, #e1e4ed);
      border-radius: calc(var(--radius, 0.75rem) - 2px);
      background: var(--secondary, #f3f4f8);
      color: var(--secondary-foreground, #191b24);
      font: inherit;
      font-size: 1.05rem;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover {
      background: var(--muted, #f3f4f8);
    }
    button:disabled {
      opacity: 0.5;
      cursor: default;
    }
    button:focus-visible {
      outline: 2px solid var(--ring, #3845cf);
      outline-offset: 2px;
    }
    .lit-range {
      flex: 1;
      min-width: 0;
      height: 2.75rem;
      accent-color: var(--foreground, #151515);
      cursor: pointer;
    }
    .lit-range:focus-visible {
      outline: 2px solid var(--ring, #3845cf);
      outline-offset: 2px;
    }
    .lit-qty {
      margin-inline-start: auto;
      min-width: 2.5rem;
      text-align: end;
      font-family: var(--font-mono, ui-monospace, monospace);
      font-size: 0.8125rem;
      color: var(--muted-foreground, #585e70);
      font-variant-numeric: tabular-nums;
    }
    .lit-qty strong {
      font-size: 1rem;
      color: var(--foreground, #191b24);
      font-weight: 640;
    }
    .lit-total {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 1rem;
      margin-top: 1rem;
      padding-top: 0.8rem;
      border-top: 1px dashed var(--border, #e1e4ed);
    }
    .lit-total span {
      color: var(--muted-foreground, #585e70);
      font-size: 0.78rem;
    }
    output {
      font-size: 1.5rem;
      font-weight: 680;
      letter-spacing: -0.03em;
      font-variant-numeric: tabular-nums;
    }
    .lit-note {
      margin-top: 0.85rem;
      font-size: 0.74rem;
    }`;
