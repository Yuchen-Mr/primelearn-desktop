# Settings Compact Page Overrides

> **PROJECT:** PrimeLearn
> **Generated:** 2026-11-12 19:47:46
> **Page Type:** Settings / Profile

> ⚠️ **IMPORTANT:** Rules in this file **override** the Master file (`design-system/MASTER.md`).
> Only deviations from the Master are documented here. For all other rules, refer to the Master.

---

## Page-Specific Rules

### Layout Overrides

- **Max Width:** 1400px or full-width
- **Grid:** 12-column grid for data flexibility

### Spacing Overrides

- **Content Density:** High — optimize for information display

### Typography Overrides

- No overrides — use Master typography

### Color Overrides

- No overrides — use Master colors

### Component Overrides

- Avoid: Depend on animationend or transitionend for required state correctness
- Avoid: Make every pill clickable or encode status with color alone
- Avoid: Use a clickable div or reveal the only action on hover

---

## Page-Specific Components

- No unique components for this page

---

## Recommendations

- Effects: Smooth scroll, reveal on scroll, parallax images, text animations, page-flip transitions
- Animation: Cancel or replace prior motion; set the final semantic state directly and handle cancellation cleanup
- Content: Choose static or interactive markup from the label's meaning and ownership
- Accessibility: Prefer a button and expose pressed or selected state that matches the visible label
