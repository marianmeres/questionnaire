# Agent Context: @marianmeres/questionnaire

## Package Identity

- **Name**: `@marianmeres/questionnaire`
- **License**: MIT
- **Registry**: JSR (primary), NPM (secondary)
- **Runtime**: Deno, Node.js, Browser
- **Dependencies**: none (zero-dep by design; `@marianmeres/vanilla` is example-only)

## Quick Reference

- **Test**: `deno task test` | **Format**: `deno fmt` | **Lint**: `deno lint`
- **Example bundle**: `deno task example:build` | **Serve**: `deno task example:serve`
- **Publish**: `deno task rp` (release + JSR + NPM)

## Purpose

Low-level, framework-agnostic primitive for multi-step forms ("questionnaires")
defined as plain serializable JSON. NOT a form builder — no UI, no rendering.
Three layers:

1. **Definition format** — `steps[]` → `fields[]`, semantic types, JSON-Schema-shaped
   validation rules, `showIf` conditions in condition-builder dump format
2. **Stateless helpers** — pure `(config, values)` functions (server-side usable)
3. **Runtime engine** — reactive state container (Svelte store contract)

## Architecture

```
src/
├── mod.ts            # Entry point, re-exports
├── types.ts          # All public types (definition format + runtime state)
├── condition.ts      # In-memory evaluator for condition-builder dumps
├── validate.ts       # Pure helpers: isFilled, normalizeValue, validateFieldValue,
│                     #   resolveVisibility, extractAnswers, validateAnswers, validateConfig
└── questionnaire.ts  # createQuestionnaire() — thin reactive shell over validate.ts

tests/                # condition, validate, validate-config, questionnaire
example/              # browser demos built with @marianmeres/vanilla
```

## Core Concepts

### Filled semantics

`isFilled`: `undefined`/`null`/`""`/`[]` are NOT filled; `false` and `0` ARE
(real answers). `required` defaults to `false` ("only filled answers are submitted").

`normalizeValue`: `text` is trimmed before validation/extraction (whitespace-only
→ unfilled; padded answers submitted trimmed); other types verbatim. Stateless
layer only — the engine keeps the raw value in state (live typing unaffected) and
normalizes on read.

### Validation model

- Rules run only on visible AND filled values; unfilled → only `required` can fire.
- `text` is trimmed first, so `minLength`/`pattern`/`format` see the trimmed value.
- Required-empty IS a validation error (pristine form with required fields is
  `valid: false`); UIs reveal errors via `touched` (set by `markTouched`/`touchAll`).
- Type mismatch short-circuits rule errors. `choice(s)` membership is strict
  (no coercion).
- Errors carry `{ field, rule, message, params }` — apps localize via `rule`+`params`.

### Conditions

- `showIf` holds a `ConditionDump` — same shape as condition-builder `toJSON()` /
  condition-parser `parsed`.
- `dump[i].operator` joins item `i` with item `i+1` (last item's operator unused);
  left-associative folding: `a or b and c` = `(a or b) and c`.
- `eq` is string-coerced (parser emits strings); negatives are pure complements;
  `is null` = unanswered. `contains`/`ncontains` are local extensions for
  multi-choice.
- Conditions evaluate against EFFECTIVE answers: hidden or unfilled fields read as
  `undefined` → hiding cascades through chains.

### Visibility

- `resolveVisibility` iterates to a fixpoint; convergence is guaranteed because
  `validateConfig` rejects circular `showIf` dependencies (field- and step-level;
  a step's `showIf` counts as a dependency of every field inside it).
- Hidden fields: value preserved in raw `values`, excluded from `answers`/`dump()`,
  not validated, invisible to conditions.

### Engine

- `createQuestionnaire(config, { initialValues, validate, assertValidConfig })`.
- Config is structurally validated (throws `QuestionnaireConfigError`) and
  defensively `structuredClone`d.
- Owns only raw `values` + `touched`; EVERYTHING else is recomputed per mutation
  (eager, fine for questionnaire-scale field counts).
- `subscribe` = Svelte store contract (immediate call). One notification per
  mutating method call.
- `setValue`/`setValues` throw on unknown names (programmer error);
  `initialValues`/`hydrate` silently ignore unknown keys (data loading is lenient).
- `hydrate(values)` REPLACES (defaults + values, touched cleared); `reset()` goes
  back to defaults + initialValues.
- NO step navigation — that is `@marianmeres/wizard`'s (or the app's) job; gate on
  `StepState.complete`.

## Critical Conventions

1. Zero runtime dependencies in `src/` — do not add any.
2. Field `name` is globally unique (answers key); step `id` unique.
3. Semantic field types only — rendering hints go to the opaque `ui` bag.
4. All texts are plain strings (i18n = one config per locale, upstream).
5. `deno fmt` settings: tabs, lineWidth 90 (see deno.json).

## Ecosystem Relations

- `@marianmeres/condition-builder`/`condition-parser` — `showIf` format source;
  this package adds the in-memory evaluator they lack.
- `@marianmeres/wizard` — step navigation layer to pair with.
- `@marianmeres/modelize` — related but NOT used here (AJV dep; dirty ≠ touched).
- `@marianmeres/vanilla` — used by `example/` only.

## Before Making Changes

- [ ] Run `deno task test` (all suites must pass)
- [ ] Keep stateless helpers pure — no state in `validate.ts`/`condition.ts`
- [ ] New validation rules: update `RULES_BY_TYPE` + `validateConfig` + API.md tables
- [ ] New operators: update `SUPPORTED_OPERATORS` + `evaluateExpression` + API.md
- [ ] Rebuild example bundle if `src/` changed (`deno task example:build`)

## Documentation Index

- [README.md](./README.md) — human intro + semantics summary
- [API.md](./API.md) — complete public API reference
- [docs/QUESTIONNAIRE_CONFIG_GUIDE.md](./docs/QUESTIONNAIRE_CONFIG_GUIDE.md) —
  self-contained, field-by-field config authoring reference (every type, validation
  rule, `showIf` operator, answers shape). Use this when generating or validating
  config JSON without reading `src/`.
- [example/](./example/) — browser demos (vanilla)
