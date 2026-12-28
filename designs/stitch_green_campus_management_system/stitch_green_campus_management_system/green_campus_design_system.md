---
name: "Green Campus"
description: "Dark glassmorphic orbital UI for the Green Campus sustainability management system."
---

## Overview

Green Campus extends the dark orbital SDG interface into a full campus sustainability management system. It pairs a deep navy radial-gradient backdrop with frosted glass surfaces, thin-stroke line icons, and restrained semantic color coding for the four SDG pillars and issue tracking states.

- **Audience:** Campus students, sustainability coordinators, and facility administrators.
- **Style:** Dark Glassmorphism — translucent midnight-navy cards (`rgba(17, 26, 42, 0.88)`) with 16px backdrop blur, subtle hairline borders (`rgba(255, 255, 255, 0.14)`), and soft ambient shadows. No neon glows, no light mode.

## Colors

The palette preserves the exact orbital dark theme and semantic SDG pillar colors:

- **Background Gradient:** Deep radial gradient from `#12223f` (center) through `#091122` to `#050811` (outer).
- **Text:** `#f4f7fb` for primary text and `#93a4bc` for muted labels and metadata.
- **Actions:** `#2788dc` (hover `#3396ea`) for primary actions, `#259e58` for biosphere/sustainability actions, and `#ef6844` for destructive or overdue states.
- **SDG Pillars & Statuses:** Biosphere / Resolved `#32c36b`, Society `#e87735`, Economy / Pending / Medium `#d9a72c`, Partnership / In Progress `#2c88e0`, High / Overdue `#ef6844`, Low `#64748b`.

```yaml
colors:
  bg-inner: "#12223f"
  bg-mid: "#091122"
  bg-outer: "#050811"
  surface: "#091122"
  on-surface: "#f4f7fb"
  on-surface-muted: "#93a4bc"
  surface-card: "#111a2a"
  surface-sidebar: "#0f1624"
  surface-active: "#293852"
  surface-pill: "#0e1524"
  outline: "#334155"
  primary: "#2788dc"
  on-primary: "#1D1D1D"
  primary-hover: "#3396ea"
  green-action: "#259e58"
  on-green-action: "#242424"
  green-action-hover: "#2eb567"
  biosphere: "#32c36b"
  society: "#e87735"
  economy: "#d9a72c"
  partnership: "#2c88e0"
  status-pending: "#d9a72c"
  status-progress: "#2c88e0"
  status-resolved: "#32c36b"
  priority-low: "#64748b"
  priority-medium: "#d9a72c"
  priority-high: "#ef6844"
  overdue: "#ef6844"
  danger: "#ef6844"
```

## Typography

Clean sans-serif hierarchy using **Inter** with system UI / Segoe UI fallbacks for crisp legibility across desktop (1280px) and mobile (390px) viewports.

```yaml
typography:
  display-lg:
    fontFamily: "Inter"
    fontSize: 30px
    fontWeight: 700
    lineHeight: 36px
    letterSpacing: -0.018em
  headline-md:
    fontFamily: "Inter"
    fontSize: 20px
    fontWeight: 700
    lineHeight: 26px
    letterSpacing: -0.01em
  title-md:
    fontFamily: "Inter"
    fontSize: 17px
    fontWeight: 700
    lineHeight: 22px
    letterSpacing: 0em
  body-md:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 21px
    letterSpacing: 0em
  body-sm:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0.01em
  label-lg:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0em
  label-sm:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.06em
```

## Layout & Spacing

Desktop uses a 1280px viewport with a floating 204px left glass sidebar (`14px` margin) beside a fluid main stage. Mobile (390px) collapses the sidebar into a fixed `60px` bottom navigation bar.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 32px
  page-margin: 14px
```

## Elevation & Depth

Hierarchy is established through translucent dark glass layers (`backdrop-filter: blur(16px)`), 1px hairline borders (`rgba(255, 255, 255, 0.14)`), and soft dark drop shadows (`0 18px 46px rgba(0, 0, 0, 0.5)`).

## Shapes

Floating glass cards use a `15px` border radius, the sidebar uses `16px`, buttons and inputs use `9px`–`10px`, and status badges/pills use `9999px` (full pill).

```yaml
rounded:
  sm: 7px
  DEFAULT: 9px
  md: 10px
  card: 15px
  lg: 16px
  full: 9999px
```

## Motion & Micro-interaction

Transitions are crisp and understated (`180ms`–`250ms` `ease-out`) on background, border-color, and transform. Respect `prefers-reduced-motion`.

```yaml
motion:
  state-change:
    duration: 200ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 300ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
```

## Voice & Content Strategy

Clear, direct campus sustainability language. Sentence case for descriptions and form labels, concise action verbs on buttons ("Open Dashboard", "Explore scene", "Report Issue", "Retry"), and scannable metadata rows.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
