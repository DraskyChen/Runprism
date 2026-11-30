# Runprism Brand Guide

Status: brand kit v0.1

## Positioning

Runprism is the open-source observability and evaluation workspace for AI
agents. It connects a real execution to inspectable evidence, reusable
datasets, and repeatable regression tests.

## Core Message

> See the run. Prove the change.

Supporting line:

> Open by design. Yours to run.

## Logo

The master mark is [mark.svg](../apps/web/public/brand/mark.svg). All other
variants derive from it.

- Use the horizontal lockup for product navigation and documentation.
- Use the favicon variant at 16-32px.
- Keep clear space of at least one quarter of the mark's height.
- Do not stretch, recolor, add shadows, or place the color mark over complex
  photography.

Web assets live in `apps/web/public/brand/`. GitHub assets live in
`.github/assets/brand/`.

## Color

| Token | Value | Use |
| --- | --- | --- |
| Prism Blue | `#2D8CFF` | Logo, illustration, primary data series |
| Prism Blue Deep | `#1A66D6` | Buttons, links, accessible text |
| Prism Blue Light | `#65B9F5` | Decorative highlights and fills |
| Eval Coral | `#FF8A5B` | Logo leg, evaluation emphasis, tagline accent |
| Overlap Violet | `#8B7CF6` | Logo overlap only |
| Evidence Black | `#17191D` | Text and dark surfaces |
| Canvas White | `#F4F6F8` | Page background |
| Slate | `#6B7280` | Secondary text |

Semantic UI status colors are separate from brand colors:

| State | Light theme | Dark theme |
| --- | --- | --- |
| Success | `#1F9D63` | `#42C984` |
| Warning | `#B87900` | `#F0BD4F` |
| Failure | `#D92D3A` | `#FF6673` |
| Information | `#1A66D6` | `#65B9F5` |

Eval Coral must not communicate failure. Status must always include text or an
icon in addition to color.

## Typography

- Brand and product headings: Inter Medium or Bold.
- Terminal, CLI, and package names: monospace.
- Use lowercase `runprism` in terminal contexts.
- Use `Runprism` at the start of prose.

## Voice

Runprism is clear, calm, open, and evidence-led. Prefer observable facts over
claims about hidden reasoning. Describe what happened, where it failed, and
how a change was verified.
