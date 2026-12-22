# ADR-0201: Preserve drafts and native disabled behavior on generated controls

- Status: ACCEPTED
- Date: 2026-12-20

An input can show a user's edit while its form submits the server value.
A shadow control can also look disabled while the host still participates in
validation and submission. Both failures occurred in the installed UI build.

The application owns the declared property. Only an explicit reflecting
boolean `disabled` row on a value control may write the native `disabled`
attribute through reflection. The compiler and Element check the same
attribute name. Existing state-only declarations keep their behavior.
The browser supplies the effective disabled state through
`formDisabledCallback`, including the exception for a fieldset's first
legend. Copying that state back to the host attribute would keep the
element disabled after its fieldset was enabled.

The component marks a shadow input with `data-form-value` to adopt a
pre-upgrade edit. After the first claim, the form controller compares
the live input with its default and the reconciled model. When the model
still matches the default, a changed input becomes the form value before
event replay. The ordinary model update path handles later changes. This
avoids emitting an invented input event or recreating the control.

The component marks one shadow control with `data-form-disabled`.
The controller projects the effective state to an input or button.
A link must lose its destination while disabled. Restore only the URL
captured from that same link and run the normal URL guard on restoration.

Alpha20 Element rejects the new reflecting descriptor. Upgrade UI and
Element together and check the published minimum under
[ADR-0199](./ADR-0199-published-minimums.md). The
[packed UI journey](../../tools/release/consumer-packaged-ui.ts) checks
the install, delayed upgrade, keyboard, validation, focus, selection,
submission and branch changes against browser behavior.

## Amendment (2026-12-22): control metadata reflection and document theme

A form-associated generated control submits its host `name` attribute natively,
so the explicit `name` row on `open-input` also reflects to the host attribute:
property assignment must reach native `FormData` as an authored attribute does.
Only rows declared with `reflect: true` reflect. `disabled` keeps the
reflecting-boolean rule above; other state rows stay attribute-free.

`applyDocumentTheme` writes only `data-theme` on the document root. The theme
stylesheet maps `data-theme` to `color-scheme`; the function does not write an
inline `style.colorScheme`, so author styles and the pre-paint selection stay
untouched. The generated pre-paint script follows the same contract.
