# Palette and elevation

Every Ruu app draws its own colours today, so two apps in one day do not look related. This page is
the rule set that fixes that without making them identical: one neutral ramp per mode, one elevation
rule, one accent per app.

The numbers below are not preferences. Each role has a contrast ratio it has to hit, measured the way
a person sees it: WCAG contrast between the ink colour and the surface actually behind it. A role
that misses its number is a defect, and the same way a failing test is.

## The rule set

| role | what it is | must hit |
| --- | --- | --- |
| page | the surface everything sits on | - |
| card | the surface a row or a panel sits on | **1.25-1.45:1 above the page** |
| raised | a card that has to stand out from other cards | **a border at 1.45:1, or a 1.5-unit accent edge** |
| border | the line that separates two surfaces | **1.45-1.55:1 against the surface it bounds** |
| text | primary text | **>= 12:1** |
| muted | secondary text, labels | **>= 6:1** |
| hint | the smallest text on the screen | **>= 4.5:1** |
| accent | the one thing on the screen that matters | **>= 6:1 on the card it sits on** |
| control | a ring, a field border, a switch | **>= 3:1 against the surface behind it** |

### Why raised is a border and never a value step

Value runs out in both directions. In a light theme the card is already near white, so the next
surface up can only reach 1.05:1. In a dark theme the card is already lifted off the page, so the
next surface up reaches 1.16:1. Neither is visible. A surface that has to stand out gets a border or
an accent edge, because those carry a hard edge that value cannot.

This is the rule that was missing, and it is why two unrelated apps failed by the same amount: the
web shopping list at 1.11:1 and the prayer app at 1.14:1, both with a "highlighted" row at 1.16:1
and 1.20:1. Same fault, same cause, two authors.

## The ramp

One ramp per mode. Hex values, with the ratio each one measures against the card.

### Light

| role | value | measures |
| --- | --- | --- |
| page | `#F4F1E8` | card sits 1.11:1 above it - the card needs the border |
| card | `#FFFDF7` | 1.11:1 above the page |
| border | `#D5CEBB` | 1.54:1 on the card - this is what makes the card a card |
| text | `#1C1E1C` | 16.5:1 |
| muted | `#5F6159` | 6.2:1 |
| hint | `#6B6D64` | 5.2:1 |
| accent | `#1C5C3C` | 7.8:1 |
| control | `#8A8F84` | 3.25:1 - rings, field borders |

### Dark

| role | value | measures |
| --- | --- | --- |
| page | `#0A0F18` | card sits 1.44:1 above it |
| card | `#26303F` | 1.44:1 above the page |
| raised | card + 1.5-unit accent edge | a value step here reaches only 1.16:1 |
| border | `#3E4A5C` | 1.48:1 on the card |
| text | `#F2F5FA` | 12.2:1 |
| muted | `#A7B2C4` | 6.2:1 |
| hint | `#9AA5B6` | 5.4:1 |
| accent | `#D8B260` | 6.6:1 |
| control | `#A7B2C4` | 6.2:1 |

A mode is a ramp, not a mood: both columns above are the same eight roles, so a screen moved from
one to the other keeps its structure.

## The accent

One accent per app, from a fixed pair: green for the light suite, gold for the dark one. The accent
marks **the one thing on the screen whose state changes by itself and which the person must act on
soonest**. Everything else - a total, a count, a setting that is merely true - gets text or muted
colour, never the accent.

That tie-break is the judgement the rule delegates, and it is the part an app author gets wrong:

- A shopping list has an add action and a total. The **add action** takes the accent: it is the only
  thing the screen asks a person to do. The total is a result that is always there and needs no
  decision, so it stays in text at 16.5:1, which is enough for a number that size.
- A prayer app has the next prayer and a settings toggle. The **next prayer** takes the accent: its
  value changes by itself and a person acts on it within minutes. The toggle is a setting, not a
  moment.

If two candidates both change by themselves, the one that changes sooner wins. If neither changes,
the screen has no accent and that is correct.

## How to check a screen

Measure, do not eyeball. Take a screenshot at the device's real resolution, read the ink colour at
the core of the glyph strokes and the background colour directly behind it, and compute the ratio.
A screenshot at desktop scale is not evidence: a role can pass on a 360-px canvas and fail at 1080.
Report the number with the picture, in the same sentence.
