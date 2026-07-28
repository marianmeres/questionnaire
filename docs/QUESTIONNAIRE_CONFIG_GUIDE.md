# Questionnaire Config — Authoring Guide

Instructions for producing a **questionnaire definition** (the config JSON) that
the consuming app feeds into `@marianmeres/questionnaire`. This is the contract
between the team that _generates_ the config and the team that _consumes_ it.

You produce one JSON document. It is validated on the consumer side by
`validateConfig()`; **a config that fails any rule in this guide is rejected
outright** (the consumer throws `QuestionnaireConfigError` with a list of
issues). Everything here is derived from that validator — treat it as normative.

---

## Table of contents

1. [The shape at a glance](#1-the-shape-at-a-glance)
2. [General rules (JSON, naming, IDs)](#2-general-rules)
3. [`QuestionnaireConfig` (root)](#3-questionnaireconfig-root)
4. [`StepConfig`](#4-stepconfig)
5. [`FieldConfig`](#5-fieldconfig)
6. [Field types & value shapes](#6-field-types--value-shapes)
7. [`ChoiceOption` (options)](#7-choiceoption-options)
8. [Validation rules (`validate`)](#8-validation-rules-validate)
9. [Conditional visibility (`showIf`)](#9-conditional-visibility-showif)
10. [The `ui` field (rendering hints)](#10-the-ui-field-rendering-hints)
11. [Answer semantics you must understand](#11-answer-semantics-you-must-understand)
12. [Complete worked example](#12-complete-worked-example)
13. [What the submission looks like (the dump)](#13-what-the-submission-looks-like-the-dump)
14. [Pre-delivery checklist](#14-pre-delivery-checklist)

---

## 1. The shape at a glance

A config is a tree: **one questionnaire → many steps → many fields**.

```
QuestionnaireConfig
├── id?, title?, description?, ui?
└── steps: StepConfig[]            (≥ 1, ordered)
    ├── id, title?, description?, showIf?, ui?
    └── fields: FieldConfig[]      (ordered)
        ├── name, type
        ├── title?, description?, required?
        ├── options?               (choice/choices only)
        ├── validate?              (type-specific rules)
        ├── showIf?                (conditional visibility)
        ├── default?
        └── ui?
```

Reference TypeScript interfaces (this is exactly the JSON you produce — every
type below is JSON-serializable):

```ts
interface QuestionnaireConfig {
	id?: string;
	title?: string;
	description?: string;
	steps: StepConfig[]; // at least one
	ui?: Record<string, unknown>;
}

interface StepConfig {
	id: string; // unique across steps
	title?: string;
	description?: string;
	showIf?: ConditionDump; // hides the whole step + its fields
	fields: FieldConfig[]; // in render order
	ui?: Record<string, unknown>;
}

interface FieldConfig {
	name: string; // UNIQUE across the WHOLE questionnaire
	type: "text" | "number" | "boolean" | "choice" | "choices" | "date";
	title?: string;
	description?: string;
	required?: boolean; // default false
	options?: ChoiceOption[]; // required for choice/choices, forbidden otherwise
	showIf?: ConditionDump;
	validate?: ValidationRules;
	default?: string | number | boolean | (string | number | boolean)[] | null;
	ui?: Record<string, unknown>;
}

interface ChoiceOption {
	value: string | number | boolean; // stored answer; unique within the field
	label: string; // human label (required)
	description?: string;
}

interface ValidationRules {
	minLength?: number; // text
	maxLength?: number; // text
	pattern?: string; // text (regex source)
	format?: "email" | "url"; // text
	minimum?: number | string; // number (number) / date (ISO string)
	maximum?: number | string; // number (number) / date (ISO string)
	minItems?: number; // choices
	maxItems?: number; // choices
}
```

`ConditionDump` (the `showIf` format) is documented in [§9](#9-conditional-visibility-showif).

---

## 2. General rules

- **Pure JSON.** No functions, no comments in the delivered artifact, no
  `undefined`. To omit an optional field, **leave the key out** — do not send
  `null` (except where a value legitimately is `null`, e.g. an `is` condition
  value). Dates are **strings**, never JSON date objects.
- **Field `name` is the identity.** It is the key answers are stored under and
  the key `showIf` conditions reference. It must be a **non-empty string** and
  **globally unique across the entire questionnaire** — not just within its
  step. Two fields in different steps may not share a name.
- **Step `id` must be a non-empty string, unique across steps.**
- Prefer stable, machine-friendly `name`/`id` values (`snake_case` or
  `kebab-case`), not human sentences — they may end up in URLs, storage columns,
  and analytics. Titles/labels are where human text goes.
- **Ordering is meaningful.** Steps render in array order; fields render in
  array order within their step.

---

## 3. `QuestionnaireConfig` (root)

| Field         | Type           | Required | Notes                                                                 |
| ------------- | -------------- | :------: | --------------------------------------------------------------------- |
| `id`          | string         |    no    | Optional identifier (e.g. for persistence/versioning).                |
| `title`       | string         |    no    | Questionnaire heading.                                                |
| `description` | string         |    no    | Longer intro text.                                                    |
| `steps`       | `StepConfig[]` | **yes**  | **At least one step.** An empty or missing array is rejected.         |
| `ui`          | object         |    no    | Opaque rendering hints — see [§10](#10-the-ui-field-rendering-hints). |

---

## 4. `StepConfig`

A step is a page/group of fields.

| Field         | Type            | Required | Notes                                                                                                                                 |
| ------------- | --------------- | :------: | ------------------------------------------------------------------------------------------------------------------------------------- |
| `id`          | string          | **yes**  | Non-empty, unique across all steps.                                                                                                   |
| `title`       | string          |    no    | Step heading.                                                                                                                         |
| `description` | string          |    no    | Step description.                                                                                                                     |
| `showIf`      | `ConditionDump` |    no    | If present and evaluates falsy, the **entire step is hidden**, along with all its fields. See [§9](#9-conditional-visibility-showif). |
| `fields`      | `FieldConfig[]` | **yes**  | Must be an array (may be empty, though an empty step is pointless). Fields render in order.                                           |
| `ui`          | object          |    no    | Opaque rendering hints.                                                                                                               |

**Hidden step = hidden fields.** A field is only visible when its step is
visible _and_ its own `showIf` passes. Hiding a step therefore removes all its
fields from validation and from the submitted answers.

---

## 5. `FieldConfig`

One field = one question.

| Field         | Type              | Required | Notes                                                                                                       |
| ------------- | ----------------- | :------: | ----------------------------------------------------------------------------------------------------------- |
| `name`        | string            | **yes**  | Non-empty, **globally unique**. The answer key + condition key.                                             |
| `type`        | `FieldType`       | **yes**  | One of `text`, `number`, `boolean`, `choice`, `choices`, `date`. See [§6](#6-field-types--value-shapes).    |
| `title`       | string            |    no    | The question text.                                                                                          |
| `description` | string            |    no    | Longer help text under the title.                                                                           |
| `required`    | boolean           |    no    | **Defaults to `false`.** See the required semantics below.                                                  |
| `options`     | `ChoiceOption[]`  |  cond.   | **Required** for `choice`/`choices`; **forbidden** for every other type. See [§7](#7-choiceoption-options). |
| `showIf`      | `ConditionDump`   |    no    | Conditional visibility. See [§9](#9-conditional-visibility-showif).                                         |
| `validate`    | `ValidationRules` |    no    | Type-specific constraints. See [§8](#8-validation-rules-validate).                                          |
| `default`     | value             |    no    | Initial value; must satisfy the field's type/options/rules (but need not satisfy `required`).               |
| `ui`          | object            |    no    | Opaque rendering hints.                                                                                     |

**`required` semantics:**

- Default is `false`. The whole system follows _"only filled answers are
  submitted"_ — a non-required, unanswered field simply doesn't appear in the
  result.
- For **`boolean`** fields, `false` is a valid, filled answer and **satisfies
  `required`**. If you need "must opt in / must consent" semantics, do **not**
  use `required` on a boolean — use a `choice` (yes/no) or express it as a
  constraint that only the consumer's cross-field validator can enforce (that
  logic lives in code on the consumer side, not in this JSON).

**`default`:** Must conform to the field's `type`, its `options` (for
choice/choices), and its `validate` rules. It is checked as if the field were
not required, so an "empty" default is allowed. Types must match exactly — e.g.
a `default` for a `choice` must be **one of the option `value`s, with the same
JSON type** (see the strict-equality note in [§7](#7-choiceoption-options)).

---

## 6. Field types & value shapes

Types are **semantic** — they describe what the answer _is_, not which HTML
control renders it (that's a `ui` concern, [§10](#10-the-ui-field-rendering-hints)).

| `type`    | Answer JSON shape                        | Valid?                                                     | Example answer |
| --------- | ---------------------------------------- | ---------------------------------------------------------- | -------------- |
| `text`    | `string`                                 | any string; **trimmed** before validation & submission     | `"Jane"`       |
| `number`  | `number`                                 | must be a real JSON number; `NaN` rejected                 | `42`           |
| `boolean` | `boolean`                                | `true` or `false`                                          | `true`         |
| `choice`  | one scalar equal to an option `value`    | must match an option (strict `===`)                        | `"medium"`     |
| `choices` | array of scalars, each an option `value` | every element must match an option                         | `["a","c"]`    |
| `date`    | `string` parseable as a date             | anything `Date.parse()` accepts — **use ISO `YYYY-MM-DD`** | `"2026-07-17"` |

Notes:

- **`text` is trimmed.** Leading/trailing whitespace is stripped before
  `required`/`minLength`/`pattern`/`format` are checked and before the answer is
  submitted. A whitespace-only string counts as **unanswered**.
- **`date` uses `Date.parse`.** That is lenient; to avoid ambiguity always emit
  ISO date strings (`YYYY-MM-DD`, or full ISO datetime if you truly need time).
- **`choice`/`choices` membership is strict.** The stored value must `===` an
  option `value` — same JSON type included (see [§7](#7-choiceoption-options)).

---

## 7. `ChoiceOption` (options)

Required for `choice` and `choices`; must be a **non-empty array**. Forbidden on
all other types (including one on a `text` field is a config error).

| Field         | Type                        | Required | Notes                                                                |
| ------------- | --------------------------- | :------: | -------------------------------------------------------------------- |
| `value`       | string \| number \| boolean | **yes**  | The machine value stored as the answer. **Unique within the field.** |
| `label`       | string                      | **yes**  | Human-readable label. Must be a string.                              |
| `description` | string                      |    no    | Optional longer per-option description.                              |

Rules & gotchas:

- **Uniqueness is type-sensitive.** Uniqueness is keyed on `type:value`, so
  option values `1` (number) and `"1"` (string) are treated as _different_
  options. Don't rely on that — keep values distinct and unambiguous.
- **Membership is strict (`===`).** When an answer is validated, it must
  strictly equal an option `value`. If your option values are numbers, the
  stored answer must also be a number — a `"1"` string will fail against a `1`
  number option. **Recommendation: use string `value`s** unless you have a real
  reason to use numbers/booleans, and keep `default`s the same type.
  _(Note the asymmetry: `showIf` comparisons like `eq` are string-coerced and
  will match across types, but stored-answer validation is strict. Staying
  string-typed avoids ever having to reason about this.)_
- `choices` answers are arrays; each element is validated for membership
  independently.

Example:

```json
{
	"name": "size",
	"type": "choice",
	"title": "T-shirt size",
	"options": [
		{ "value": "s", "label": "Small" },
		{ "value": "m", "label": "Medium" },
		{ "value": "l", "label": "Large", "description": "Runs large" }
	]
}
```

---

## 8. Validation rules (`validate`)

`validate` is an object of JSON-Schema-shaped constraints. **Only rules
applicable to the field's `type` are allowed** — an inapplicable rule is a
config error (e.g. `minLength` on a `number`).

| Rule        | Applies to | Value                 | Meaning                                |
| ----------- | ---------- | --------------------- | -------------------------------------- |
| `minLength` | `text`     | non-negative integer  | Min string length (inclusive).         |
| `maxLength` | `text`     | non-negative integer  | Max string length (inclusive).         |
| `pattern`   | `text`     | string (regex source) | Must match. **Unanchored** — see note. |
| `format`    | `text`     | `"email"` \| `"url"`  | Named format check.                    |
| `minimum`   | `number`   | number                | Value ≥ minimum.                       |
| `maximum`   | `number`   | number                | Value ≤ maximum.                       |
| `minimum`   | `date`     | ISO date string       | Date not before this.                  |
| `maximum`   | `date`     | ISO date string       | Date not after this.                   |
| `minItems`  | `choices`  | non-negative integer  | At least N selected.                   |
| `maxItems`  | `choices`  | non-negative integer  | At most N selected.                    |

`boolean` and `choice` accept **no** validation rules (`choice` membership comes
from `options`; boolean has nothing to constrain).

Config-time constraints the validator enforces on your rules:

- `minLength`/`maxLength`/`minItems`/`maxItems` must be **non-negative
  integers**.
- `pattern` must be a **valid regular expression** source (it's compiled with
  `new RegExp(pattern)`).
- `format` must be exactly `"email"` or `"url"`.
- For `number` fields, `minimum`/`maximum` must be **numbers**.
- For `date` fields, `minimum`/`maximum` must be **parseable date strings**.
- **Min must not exceed max** when both are present (`minLength ≤ maxLength`,
  `minItems ≤ maxItems`, `minimum ≤ maximum`). Violations are rejected.

Runtime behaviour (how the consumer applies these — informs your intent):

- **Rules run only on visible _and_ filled fields.** An unanswered field never
  triggers a rule; the only error an empty field can produce is `required`.
- A **type mismatch short-circuits** — if the answer is the wrong type, you get
  a single `type`/`options` error and no rule errors stacked on top.
- **`pattern` is unanchored.** It is applied as `new RegExp(pattern).test(value)`
  — a partial match passes. If you need a full-string match, anchor it yourself
  with `^…$`. Example: `"^[A-Z]{2}\\d{4}$"`. Remember to double-escape
  backslashes in JSON.
- `format: "email"` uses a pragmatic `x@y.z` check; `format: "url"` accepts
  anything the platform `URL` parser accepts.
- Bounds are **inclusive** everywhere.

Example:

```json
{
	"name": "email",
	"type": "text",
	"title": "Email",
	"required": true,
	"validate": { "format": "email", "maxLength": 254 }
}
```

**Cross-field validation is out of scope for this JSON.** Rules like "end date
must be after start date" or "at least one of A/B is filled" cannot be expressed
here — they are enforced by a custom validator function on the consumer side.
If your questionnaire needs such rules, list them separately for the consuming
team; do not attempt to encode them in `validate` or `showIf`.

---

## 9. Conditional visibility (`showIf`)

`showIf` makes a field (or a whole step) appear only when a condition over
**other fields' current answers** holds. When absent, the field/step is always
visible.

When a `showIf` evaluates falsy, the field is hidden — and hidden means: **not
validated, not included in answers, and reads as `undefined` for other
conditions.** Hiding therefore cascades (if A hides B, B can no longer keep C
visible).

### 9.1 The `ConditionDump` format

`showIf` is an **array of items**. Each item is either a **leaf comparison**
(`expression`) or a **nested group** (`condition`), plus a **join operator** to
the _next_ item:

```ts
type ConditionDump = Array<{
	operator: "and" | "or" | "andNot" | "orNot"; // joins THIS item to the NEXT
	expression?: { key: string; operator: string; value: unknown };
	condition?: ConditionDump; // nested group (parentheses)
}>;
```

Rules:

- Each item has **exactly one** of `expression` or `condition` (never both,
  never neither).
- `operator` is the join **between this item and the following one**. The
  operator on the **last item is ignored** — but always include one anyway
  (use `"and"`); it keeps items uniform and matches the tooling's output.
- Items combine **left-associatively**: `a or b and c` evaluates as
  `(a or b) and c`. Use a nested `condition` group when you need different
  grouping.
- An **empty array** `[]` means "always visible" (vacuously true) — equivalent
  to omitting `showIf`.

The simplest possible condition — _show when field `diet` equals `"yes"`_:

```json
"showIf": [
  { "expression": { "key": "diet", "operator": "eq", "value": "yes" }, "operator": "and" }
]
```

### 9.2 Expression: `key`, `operator`, `value`

- **`key`** — the `name` of another field. Must reference an **existing field**
  (forward references to fields defined later are allowed). Referencing an
  unknown name is a config error.
- **`value`** — the comparison operand (string/number/boolean/array/null,
  depending on the operator).
- **`operator`** — one of the following. The `key` reads the field's _effective_
  value (an unanswered or hidden field reads as `undefined`):

| Operator                 | Meaning                                                                                                                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eq` / `neq`             | Scalar equality, **string-coerced** (`5` equals `"5"`, `true` equals `"true"`). `null`/`undefined` never `eq` anything.                                                                  |
| `gt` `gte` `lt` `lte`    | Numeric comparison; both sides coerced to number; any `NaN` → `false`.                                                                                                                   |
| `in` / `nin`             | `value` is an array or comma-separated string; true if the field value is in the list. If the field is a **`choices` array**, `in` is true when **any** selected element is in the list. |
| `contains` / `ncontains` | For array field values: membership. For string field values: **case-insensitive substring**.                                                                                             |
| `like` / `nlike`         | SQL `ILIKE`: case-insensitive **full** match with `%` (any run) and `_` (any char) wildcards.                                                                                            |
| `match` / `nmatch`       | Case-insensitive **regex** test. `value` must be a valid regex.                                                                                                                          |
| `is` / `nis`             | `value` must be `null`, `true`, or `false` (or their string forms). **`is null` = "unanswered"** (field is `null`/`undefined`). `is true`/`is false` test booleans.                      |

Config-time checks on expressions:

- `operator` must be one of the above (anything else is rejected).
- For `is`/`nis`, `value` must be `null`, `true`, `false`, `"null"`, `"true"`,
  or `"false"` — anything else is rejected.
- For `match`/`nmatch`, `value` must compile as a regex.

Notes that matter in practice:

- Because `eq` is **string-coerced**, comparing against `choice` values works
  regardless of whether the option value is `"1"` or `1`. But prefer to write
  the `value` the way the answer is stored.
- To test "was this answered at all", use `is`:
  `{ "key": "phone", "operator": "nis", "value": null }` → true when `phone` is
  filled.
- ⚠️ **Write reveal conditions positively.** Negative operators (`neq`, `nin`,
  `nis`, `ncontains`, `nlike`, `nmatch`) are pure complements, so they evaluate
  **`true` against an unanswered field** — the field doesn't equal the value
  because it has no value. A field gated on `neq "no"` is therefore visible from
  the very first paint, before the user has touched anything, which is almost
  never what "show this only if they said yes" means.

  ```json
  // ✅ shows only after the user picks "yes"
  { "key": "diet", "operator": "eq", "value": "yes" }

  // ❌ visible immediately, and stays visible until "no" is picked
  { "key": "diet", "operator": "neq", "value": "no" }
  ```

  If you genuinely need "anything except X", combine the negative with an
  answered-check: `nis null` AND `neq "x"`.

### 9.3 Nested groups

Use a `condition` item to parenthesize. _Show when
`role` is `admin` **OR** (`role` is `editor` **AND** `verified` is true)_:

```json
"showIf": [
  { "expression": { "key": "role", "operator": "eq", "value": "admin" }, "operator": "or" },
  {
    "condition": [
      { "expression": { "key": "role",     "operator": "eq", "value": "editor" }, "operator": "and" },
      { "expression": { "key": "verified", "operator": "is", "value": true      }, "operator": "and" }
    ],
    "operator": "and"
  }
]
```

### 9.4 No circular dependencies

Visibility is resolved to a fixpoint, which requires the `showIf` dependency
graph to be **acyclic**. If field A's visibility depends on B and B's depends on
A (directly or transitively, including via a step's `showIf`), the config is
**rejected**. Design conditions to flow one way (earlier answers gate later
fields).

### 9.5 Authoring shorthand (optional)

The `ConditionDump` format is intentionally identical to the output of
`@marianmeres/condition-parser`, so instead of hand-writing the AST you may
author conditions as short strings (e.g. `"diet:yes"`, `"role:admin or role:editor"`)
and run them through that parser at build time to emit the JSON above. Either
way, **the delivered config must contain the resolved JSON AST**, not the string.

---

## 10. The `ui` field (rendering hints)

`ui` exists on the questionnaire, each step, and each field. It is an **opaque
pass-through object** — the questionnaire engine never reads it. It carries hints
for the rendering layer (which control to draw, placeholder text, column layout,
etc.).

> ⚠️ **Coordinate the exact `ui` keys with the consuming team.** Because the
> engine ignores `ui`, its meaning is 100% a convention between you and the app
> that renders the form. Nothing here is validated, and **nothing here is
> honoured by the engine** — that includes any layout hint (grouping, column
> widths, headings, media). If the renderer doesn't implement a key, the key
> does nothing. Agree the vocabulary before shipping.

Only these four hints are near-universal — they map onto a single input element
and mean roughly the same thing in any renderer:

| Key            | Example                                         | Purpose                              |
| -------------- | ----------------------------------------------- | ------------------------------------ |
| `control`      | `"radio"`, `"select"`, `"textarea"`, `"switch"` | Preferred input widget for the type. |
| `placeholder`  | `"you@example.com"`                             | Input placeholder.                   |
| `rows`         | `5`                                             | Textarea height for `text`.          |
| `autocomplete` | `"email"`                                       | HTML autocomplete token.             |

```json
{
	"name": "comments",
	"type": "text",
	"title": "Anything else?",
	"ui": { "control": "textarea", "rows": 5, "placeholder": "Optional" }
}
```

If you don't need any hints, **omit `ui` entirely.**

### 10.1 What a real contract looks like

Anything beyond the four keys above is renderer-shaped, so don't try to guess it
up front — let the renderer's layout model dictate it. A production integration
(a card-per-question mobile form) settled on this vocabulary, which is offered as
a _model of the right level of detail_, not as a standard to copy:

- `group` / `groupTitle` / `groupDescription` — merge **consecutive visible**
  fields sharing a group id into one card, with a shared heading. This is how
  "Height (cm)" and "Weight (kg)" end up under one title.
- `heading: false` — suppress the field's heading and render its `title` as an
  inline label instead. Used for conditionally-revealed sub-questions.
- `media: { src, alt? }` — an image rendered with the question.
- `inputmode` — mobile keyboard hint for `number`.

Note what that list is _not_: it contains no `width` or `help`, which are the
first two keys most people invent. Hints only earn their place once a renderer
actually needs them.

### 10.2 Root `ui`: chrome labels

The one convention worth adopting deliberately is putting the renderer's own
strings — the ones that are _not_ in the config, like Next/Back/Submit — under
the root `ui`, so a questionnaire can localize its own chrome without a client
release:

```json
{ "ui": { "labels": { "next": "Continue", "back": "Back", "submit": "Send" } } }
```

The engine does not read this either; the renderer merges it over its built-in
defaults. Recommended because every renderer needs these strings from somewhere,
and it carries no assumptions about the layout model.

---

## 11. Answer semantics you must understand

These behaviours shape how you should design the config. They are the consumer's
runtime rules, but they change what's correct to author.

- **Only filled, visible answers are submitted.** The result contains a field
  only if it is visible _and_ filled. `required` defaults to `false`, so an
  untouched optional field just won't be in the payload — don't design around
  "empty string" placeholders.
- **What counts as "filled":** `false` and `0` **are** answers. `""`, `[]`,
  `null`, and `undefined` are **not**. So a `boolean` left at `false` is a real
  answer; a `text` left blank is not.
- **`text` is trimmed** on read — whitespace-only is unanswered, padded answers
  are submitted trimmed.
- **Hidden ≠ deleted, but hidden = absent from answers.** A field hidden by
  `showIf` is never validated and never submitted; its typed-in value is kept in
  memory only so it can reappear if the condition flips back. Don't rely on
  hidden fields contributing to the result.
- **A pristine required field is invalid.** A required field with no answer is a
  validation error from the start (the UI reveals it only after interaction).
  This is expected — it's how "you must fill this" is enforced.

---

## 12. Complete worked example

A small but complete, valid two-step questionnaire exercising most features:

```json
{
	"id": "onboarding-2026",
	"title": "Account setup",
	"description": "Tell us a little about you.",
	"steps": [
		{
			"id": "profile",
			"title": "Your profile",
			"fields": [
				{
					"name": "full_name",
					"type": "text",
					"title": "Full name",
					"required": true,
					"validate": { "minLength": 2, "maxLength": 100 },
					"ui": { "autocomplete": "name" }
				},
				{
					"name": "email",
					"type": "text",
					"title": "Email",
					"required": true,
					"validate": { "format": "email", "maxLength": 254 },
					"ui": {
						"control": "input",
						"placeholder": "you@example.com",
						"autocomplete": "email"
					}
				},
				{
					"name": "birth_date",
					"type": "date",
					"title": "Date of birth",
					"validate": { "maximum": "2010-01-01" }
				},
				{
					"name": "account_type",
					"type": "choice",
					"title": "Account type",
					"required": true,
					"default": "personal",
					"options": [
						{ "value": "personal", "label": "Personal" },
						{ "value": "business", "label": "Business" }
					],
					"ui": { "control": "radio" }
				},
				{
					"name": "company_name",
					"type": "text",
					"title": "Company name",
					"required": true,
					"showIf": [
						{
							"expression": {
								"key": "account_type",
								"operator": "eq",
								"value": "business"
							},
							"operator": "and"
						}
					]
				}
			]
		},
		{
			"id": "preferences",
			"title": "Preferences",
			"fields": [
				{
					"name": "interests",
					"type": "choices",
					"title": "What are you interested in?",
					"description": "Pick up to three.",
					"validate": { "minItems": 1, "maxItems": 3 },
					"options": [
						{ "value": "news", "label": "Product news" },
						{ "value": "tips", "label": "Tips & tutorials" },
						{ "value": "offers", "label": "Offers" },
						{ "value": "research", "label": "Research invites" }
					],
					"ui": { "control": "checkbox-group" }
				},
				{
					"name": "newsletter",
					"type": "boolean",
					"title": "Subscribe to the newsletter?",
					"default": false,
					"ui": { "control": "switch" }
				},
				{
					"name": "frequency",
					"type": "choice",
					"title": "How often?",
					"options": [
						{ "value": "weekly", "label": "Weekly" },
						{ "value": "monthly", "label": "Monthly" }
					],
					"showIf": [
						{
							"expression": {
								"key": "newsletter",
								"operator": "is",
								"value": true
							},
							"operator": "and"
						}
					]
				},
				{
					"name": "comments",
					"type": "text",
					"title": "Anything else?",
					"validate": { "maxLength": 1000 },
					"ui": { "control": "textarea", "rows": 5 }
				}
			]
		}
	]
}
```

What this demonstrates: required + optional fields; `text` format/length rules;
a `date` upper bound; `choice` with a `default`; a `choices` field with
`minItems`/`maxItems`; a `boolean`; two `showIf` conditions (`eq` on a choice,
`is true` on a boolean); and `ui` hints throughout.

---

## 13. What the submission looks like (the dump)

When the user finishes, the consumer extracts the answers (`dump()` /
`extractAnswers()`) and this is the payload you receive back for storage and/or
re-validation. Knowing its exact shape lets you design storage columns and
server-side checks.

### 13.1 Shape

The dump is a **single flat object** — `fieldName → answer value`:

```ts
type Answers = Record<string, string | number | boolean | (string | number | boolean)[]>;
```

- **Flat, not nested by step.** There is no step nesting in the output — that's
  exactly why field `name`s must be globally unique. The key is the field
  `name`; the value is the answer.
- **Values match the field type** (see the table in [§13.3](#133-value-shape-per-type)).
- **Order** follows definition order (steps, then fields within a step), though
  you should treat it as an unordered map for storage purposes.

### 13.2 What is and isn't in it

This is the single most important thing to internalise: **the dump contains
only _visible_ and _filled_ fields.**

- A field the user didn't answer is **absent** — there is **no key** for it.
  There is no `null`, no `""`, no placeholder. Absence _is_ the "unanswered"
  signal.
- A field hidden by `showIf` (or by a hidden step) is **absent**, even if it
  once held a value.
- `false` and `0` **are** present — they're real answers.
- `text` values are **trimmed**.

So: don't expect a fixed set of keys. **Every optional/conditional field may or
may not appear.** Only the always-visible required fields are guaranteed present
in a valid submission.

### 13.3 Value shape per type

| Field `type` | Value in the dump                  | Example                |
| ------------ | ---------------------------------- | ---------------------- |
| `text`       | `string` (trimmed)                 | `"Jane Doe"`           |
| `number`     | `number`                           | `42`                   |
| `boolean`    | `boolean`                          | `false`                |
| `choice`     | one scalar (an option `value`)     | `"business"`           |
| `choices`    | array of scalars (option `value`s) | `["news", "research"]` |
| `date`       | `string`                           | `"1990-05-12"`         |

### 13.4 Concrete examples

Both outputs below are produced by the engine from the [§12 config](#12-complete-worked-example) — verbatim.

**Scenario A** — business account, newsletter on. Note `full_name` was entered as
`"  Jane Doe  "` and arrives trimmed; `company_name` and `frequency` are present
because their `showIf` conditions are met; `comments` was left blank so it's
absent:

```json
{
	"full_name": "Jane Doe",
	"email": "jane@example.com",
	"birth_date": "1990-05-12",
	"account_type": "business",
	"company_name": "Acme Inc.",
	"interests": ["news", "research"],
	"newsletter": true,
	"frequency": "weekly"
}
```

**Scenario B** — personal account, newsletter off, only the minimum filled in.
`company_name` is **absent** (hidden — `account_type` isn't `"business"`) _even
though a value was typed_; `frequency` is absent (hidden — `newsletter` isn't
`true`); `birth_date`, `interests`, and `comments` are absent (unanswered). But
`newsletter: false` **is** present because `false` is a real answer:

```json
{
	"full_name": "Bob",
	"email": "bob@example.com",
	"account_type": "personal",
	"newsletter": false
}
```

### 13.5 Notes for the receiving server

- **Re-validate on the server.** The dump can be re-checked against the same
  config with the package's `validateAnswers(config, answers)` — it re-resolves
  visibility (stripping hidden fields) and applies the same rules. Client-side
  validation is a UX convenience, not a trust boundary.
- **The dump is the raw answers map — there is no envelope by default.** If you
  expect a wrapper such as `{ questionnaireId, submittedAt, answers: { … } }`,
  that is an app-level convention the consuming team adds around the dump.
  **Confirm the envelope (and whether the config `id`/version travels with the
  submission) with the consuming team** — this guide only specifies the inner
  answers object.

---

## 14. Pre-delivery checklist

Run through this before handing over the config. Each item maps to a rule the
consumer's `validateConfig()` enforces — failing any one rejects the whole
config.

**Structure**

- [ ] Root has a `steps` array with **at least one** step.
- [ ] Every step has a non-empty `id`; **all step ids are unique**.
- [ ] Every step has a `fields` array.

**Fields**

- [ ] Every field has a non-empty `name`; **all field names are unique across
      the whole questionnaire** (not just per step).
- [ ] Every field `type` is one of `text`, `number`, `boolean`, `choice`,
      `choices`, `date`.
- [ ] `choice`/`choices` fields have a **non-empty `options`** array; no other
      type has `options`.
- [ ] Each option has a scalar `value` and a string `label`; option values are
      **unique within the field**.
- [ ] Every `default` conforms to its field's type, options, and rules.

**Validation rules**

- [ ] Each `validate` rule is **applicable to its field's type** (see [§8](#8-validation-rules-validate)).
- [ ] `minLength`/`maxLength`/`minItems`/`maxItems` are non-negative integers.
- [ ] `pattern` compiles as a regex; anchor with `^…$` if you need a full match;
      backslashes are double-escaped in JSON.
- [ ] `format` is `"email"` or `"url"`.
- [ ] `number` min/max are numbers; `date` min/max are parseable date strings.
- [ ] For every present min/max pair, **min ≤ max**.

**Conditions (`showIf`)**

- [ ] Every item has **exactly one** of `expression` / `condition`.
- [ ] Every item has an `operator` (`and`/`or`/`andNot`/`orNot`).
- [ ] Every expression `key` references an **existing field name**.
- [ ] Every expression `operator` is a supported one ([§9.2](#92-expression-key-operator-value)).
- [ ] `is`/`nis` values are `null`/`true`/`false`; `match`/`nmatch` values are
      valid regexes.
- [ ] **No circular `showIf` dependencies** (including via step-level `showIf`).

**Hygiene**

- [ ] Delivered artifact is valid JSON — no comments, no trailing commas, no
      `undefined`; optional fields omitted rather than set to `null`.
- [ ] Dates are ISO strings (`YYYY-MM-DD`).
- [ ] `ui` key conventions were confirmed with the consuming team (or `ui`
      omitted).
- [ ] Any **cross-field** rules that can't be expressed here were listed
      separately for the consumer's custom validator.
