# RadioGroup

A radio group picks exactly one of a few options that a person should compare side by side, such as the membership types on the public application form.

**Build on:** `RadioGroup` and `Radio` from react-aria-components, styled with `ma-radios` and `ma-radio`.

**The consumer provides:** the group's label, the options (each with a label and optional details), the chosen value and its change handler.

- Each option is a bordered row at least `control-height` tall; the whole row is clickable, and its details (price, term, who it is for) are read with its label.
- The dot is 24px with a 2px `line-strong` border; the chosen option gets a `brand` dot and a `brand` border, so the choice shows by shape as well as color.
- Arrow keys move between options and choose; Tab moves into and out of the group.
- Use it for up to about seven options whose details matter for the choice. Use a `Select` for a long list or when the labels say enough.
