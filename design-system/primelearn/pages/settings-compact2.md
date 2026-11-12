# Settings Compact2 Page Overrides

> **PROJECT:** PrimeLearn
> **Generated:** 2026-11-12 19:51:41
> **Page Type:** Settings / Profile

> ⚠️ **IMPORTANT:** Rules in this file **override** the Master file (`design-system/MASTER.md`).
> Only deviations from the Master are documented here. For all other rules, refer to the Master.

---

## Page-Specific Rules

### Layout Overrides

- **Max Width:** 1400px or full-width
- **Grid:** 12-column grid for data flexibility
- **Sections:** Hero > Bento Grid (Key Features) > Detail Cards > Tech Specs > CTA

### Spacing Overrides

- **Content Density:** High — optimize for information display

### Typography Overrides

- No overrides — use Master typography

### Color Overrides

- **Strategy:** Card backgrounds: #F5F5F7 or Glass. Icons: Vibrant brand colors. Text: Dark.

### Component Overrides

- Avoid: Depend on animationend or transitionend for required state correctness
- Avoid: Make every pill clickable or encode status with color alone
- Avoid: Use a clickable div or reveal the only action on hover

---

## Page-Specific Components

- No unique components for this page

---

## Recommendations

- Effects: grid-template with varied spans, rounded-xl (16px), subtle shadows, hover scale (1.02), smooth transitions
- Animation: Cancel or replace prior motion; set the final semantic state directly and handle cancellation cleanup
- Content: Choose static or interactive markup from the label's meaning and ownership
- Accessibility: Prefer a button and expose pressed or selected state that matches the visible label
- CTA Placement: Floating Action Button or Bottom of Grid
