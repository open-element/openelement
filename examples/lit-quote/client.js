import '@lit-labs/ssr-client/lit-element-hydrate-support.js';
import { QuoteEditor, editorKey } from './editor.js';

// This example has one public reference and one quantity. Keep the
// selection even after the user tabs from the input to the submit button.
function readDraft(root) {
  const input = root.querySelector('input[name=reference]');
  return {
    reference: input?.value,
    quantity: root.querySelector('select[name=quantity]')?.value,
    active: root.activeElement?.localName,
    selection: input && [input.selectionStart, input.selectionEnd, input.selectionDirection],
  };
}

function restoreCursor(root, { active, selection }) {
  if (document.activeElement !== document.body) return;
  if (['input', 'button', 'select'].includes(active)) root.querySelector(active)?.focus();
  if (selection) root.querySelector('input[name=reference]')?.setSelectionRange(...selection);
}

function replaceStaleEditor() {
  if (document.querySelector('meta[name="quote-editor"]')?.content === editorKey) return;
  // An edit landed between SSR and this module. A fresh host lets Lit render
  // the new template instead of hydrating an incompatible shadow tree.
  const old = document.querySelector('quote-editor');
  if (!old?.shadowRoot) return;
  const draft = readDraft(old.shadowRoot);
  const fresh = old.cloneNode(false);
  if (draft.quantity !== undefined) fresh.quantity = Number(draft.quantity);
  if (draft.reference !== undefined) fresh.reference = draft.reference;
  old.replaceWith(fresh);
  return async () => {
    await fresh.updateComplete;
    restoreCursor(fresh.shadowRoot, draft);
  };
}

if (import.meta.hot) {
  const editorRoot = () => document.querySelector('quote-editor')?.shadowRoot;
  const { quoteDraft, ...state } = history.state ?? {};
  if (quoteDraft) {
    history.replaceState(Object.keys(state).length ? state : null, '');
    // A newer edit in the server form takes precedence while JS is loading.
    const root = editorRoot();
    const input = root?.querySelector('input[name=reference]');
    const select = root?.querySelector('select[name=quantity]');
    const unchanged = input && input.value === input.defaultValue && !input.matches(':focus');
    if (unchanged && quoteDraft.reference !== undefined) input.value = quoteDraft.reference;
    if (
      select?.selectedOptions[0]?.defaultSelected &&
      !select.matches(':focus') &&
      quoteDraft.quantity !== undefined
    ) {
      select.value = quoteDraft.quantity;
    }
    if (unchanged) restoreCursor(root, quoteDraft);
  }
  import.meta.hot.on('vite:beforeFullReload', () => {
    const root = editorRoot();
    if (root) history.replaceState({ ...history.state, quoteDraft: readDraft(root) }, '');
  });
}

const restore = import.meta.hot ? replaceStaleEditor() : undefined;
customElements.define('quote-editor', QuoteEditor);
restore?.();
