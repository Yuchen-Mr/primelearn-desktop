# Dashboard Page Overrides

> **PROJECT:** PrimeLearn
> **Generated:** 2026-11-12 13:53:27
> **Page Type:** Dashboard / Data View

> ⚠️ **IMPORTANT:** Rules in this file **override** the Master file (`design-system/MASTER.md`).
> Only deviations from the Master are documented here. For all other rules, refer to the Master.

---

## Page-Specific Rules

### Layout Overrides

- **Max Width:** 1400px or full-width
- **Grid:** 12-column grid for data flexibility
- **Sections:** Hero (product + live preview or status) > Key metrics/indicators > How it works > CTA (Start trial / Contact)

### Spacing Overrides

- **Content Density:** High — optimize for information display

### Typography Overrides

- No overrides — use Master typography

### Color Overrides

- **Strategy:** Dark or neutral. Status colors (green/amber/red). Data-dense but scannable.

### Component Overrides

- Avoid: No indication of progress
- Avoid: No feedback after submit
- Avoid: Announce a bare number or make every badge a competing live region

---

## Page-Specific Components

- No unique components for this page

---

## Recommendations

- Effects: Hover tooltips, chart zoom on click, row highlighting on hover, smooth filter animations, data loading spinners
- Feedback: Step indicators or progress bar
- Forms: Show loading then success/error state
- Accessibility: Use one appropriate atomic status message such as 3 items in cart
- CTA Placement: Primary CTA in nav + After metrics
