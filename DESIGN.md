---
version: alpha
name: VoIP SaaS Telecom & Ledger Spec
description: Dark slate infrastructure specification for VoIP SaaS Platform — deep slate #0B0D10 canvas, 1px structural hairlines, crisp E.164 LPM / Telnyx Ed25519 / atomic Stripe PostgreSQL ledger diagram, and tabular telemetry in Inter + JetBrains Mono.
---

# VoIP SaaS Platform Design System

## Overview

VoIP SaaS Platform is a full-stack multi-tenant telephony reference architecture (Express API with JWT rotation, Telnyx Call Control & Ed25519 webhooks, atomic PostgreSQL prepaid wallet + Stripe HMAC verification, React/Expo clients, and the optional `voip-fast` Rust N-API v3 crate). Both its architecture spec page and web client use a disciplined dark-slate telemetry register: flat stepped surfaces, crisp `1px` hairlines, zero neon glow shadows, zero backdrop-blur glassmorphism, and zero gradient-clipped logo text.

## Colors

- **Slate Canvas (`#0b0d10`)**: Primary application and documentation canvas.
- **Slate Surface (`#12161c`)**: Elevated panels, API matrices, and control cards.
- **Slate Deep (`#080a0d`)**: Code blocks, diagram wells, and recessed ledger cells.
- **Hairline (`rgba(255, 255, 255, 0.09)`)** and **Hairline Strong (`rgba(255, 255, 255, 0.16)`)**: 1 px borders replacing drop-shadow glows.
- **Ink (`#f3f5f8`)**, **Body (`#a0a8b4`)**, **Muted (`#727b88`)**: Three-tier slate text ramp.
- **Telecom Cobalt (`#2589f5`)**: Primary action and routing signal indicator.
- **Ledger Emerald (`#22c55e`)**: Atomic wallet settlement and test-gate pass indicator.
- **Semantic Danger (`#ef4444`)** and **Warning (`#eab308`)**: Hangup, error, and rate-limit indicators.

```yaml
colors:
  primary: "#2589f5"
  on-primary: "#ffffff"
  canvas: "#0b0d10"
  surface: "#12161c"
  surface-deep: "#080a0d"
  surface-raised: "#191f28"
  hairline: "rgba(255, 255, 255, 0.09)"
  hairline-strong: "rgba(255, 255, 255, 0.16)"
  ink: "#f3f5f8"
  body: "#a0a8b4"
  muted: "#727b88"
  emerald: "#22c55e"
  emerald-soft: "rgba(34, 197, 94, 0.12)"
  danger: "#ef4444"
  warning: "#eab308"
```

## Typography

**Inter** (`400`, `500`, `600`) carries interface headings and API descriptions; **JetBrains Mono** (`400`, `500`) carries E.164 prefixes, HTTP routes, SQL ledger guarantees, and benchmark timings (`tnum`).

```yaml
typography:
  display-lg:
    fontFamily: "'Inter', system-ui, -apple-system, sans-serif"
    fontSize: 40px
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: -0.025em
  heading-md:
    fontFamily: "'Inter', system-ui, -apple-system, sans-serif"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 1.25
  body-md:
    fontFamily: "'Inter', system-ui, -apple-system, sans-serif"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.55
  mono-tabular:
    fontFamily: "'JetBrains Mono', ui-monospace, monospace"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
```

## Layout

- **Max Width**: 1160 px container, 24 px desktop padding, 16 px mobile padding.
- **Architecture Flow Band**: Crisp horizontal 3-stage pipeline (`Dial-Plan & Auth` -> `Telnyx Call Control` -> `Atomic Stripe & PostgreSQL Ledger`) rendered as sharp SVG/HTML nodes without glow shadows.
- **API & Kernel Matrices**: 6-module REST endpoint ledger (30 endpoints + `/health`) alongside the 5-kernel `voip-fast` N-API v3 parity benchmark table.

```yaml
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  section: 56px
```

## Elevation & Depth

Stepped slate layers (`#0b0d10` -> `#12161c` -> `#191f28`) with `1px` translucent hairlines and `inset 0 1px 0 rgba(255,255,255,0.08)` top highlights. Zero `box-shadow` color glows and zero `backdrop-filter: blur`.

## Shapes

Consistent `6px` control radius (`--radius-md`) and `8px` panel radius (`--radius-lg`).

```yaml
rounded:
  xs: 4px
  sm: 6px
  md: 8px
```

## Motion & Micro-interaction

Deterministic `150ms cubic-bezier(0.22, 1, 0.36, 1)` transitions on color, border-color, and background-color. Zero bounce overshoots, zero animated gradient blobs, zero pulsing shadows.

```yaml
motion:
  state-change:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
```

## Voice & Content Strategy

- Honest reference-architecture labeling: states clearly what is verified against PostgreSQL/supertest (`210 backend + 26 frontend` tests) and what uses mocked Telnyx/Stripe fixtures.
- Zero gradient logo text, zero inline `shields.io` badge strips, zero emojis.

## Components

```yaml
components:
  btn-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.body-md}"
    rounded: "{rounded.sm}"
    padding: "10px 16px"
  spec-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    padding: "{spacing.lg}"
```

## Do's and Don'ts

- **Do** set all currency balances, call durations, and benchmark timings in `tabular-nums`.
- **Do** use solid ink `#f3f5f8` for wordmarks instead of gradient text clips.
- **Don't** use `backdrop-filter` glass blur, colored glow shadows (`--shadow-glow`), or pulsing animations.
