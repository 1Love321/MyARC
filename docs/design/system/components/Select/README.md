# Select

A select picks one answer from a list that is too long for radio buttons (a state, a month, a time zone).

**Build on:** `Select`, `Label`, `Button`, `SelectValue`, `Popover`, `ListBox`, `ListBoxItem`, `Text slot="description"` and `FieldError` from react-aria-components, styled with `ma-field`, `ma-label`, `ma-input`, `ma-help` and `ma-error`, plus `ma-select-button`, `ma-select-popover`, `ma-select-list` and `ma-select-option` in `src/ui/components.css`.

**The consumer provides:** the label, the options (an id and a label each), the value and its change handler, optional help text, the validation message, and a `name` when a form submits it.

- The closed select looks like a text field, with a chevron on the right, and is at least `control-height` tall.
- The label sits above and stays visible. An empty select shows "Select an item" in `ink-muted`, never instead of the label.
- Enter, Space or the down arrow opens the list; arrow keys move, Enter chooses, Escape closes. Typing a letter jumps to the first option that starts with it.
- The list opens below the button, never over the label; it scrolls when the room below is short.
- Each option is at least `control-height` tall. The chosen one gets `brand-soft`, `brand` text and a check icon; the focused one gets `surface-sunken`.
- Errors look as in TextField: a 2px `danger` edge and a message with an icon under the field, tied to the button by `aria-describedby`. A button may not carry `aria-invalid`, so the message is what tells screen readers.
- Use radio buttons for two to four choices that fit on screen, a select for more.
