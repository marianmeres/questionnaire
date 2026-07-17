# API

Complete public API of `@marianmeres/questionnaire`.

```typescript
import {
	createQuestionnaire,
	evaluateCondition,
	evaluateExpression,
	extractAnswers,
	FIELD_TYPES,
	isFilled,
	normalizeValue,
	QuestionnaireConfigError,
	resolveVisibility,
	SUPPORTED_OPERATORS,
	validateAnswers,
	validateConfig,
	validateFieldValue,
} from "@marianmeres/questionnaire";
```

---

## The definition format

A questionnaire is plain JSON-serializable data:

```typescript
interface QuestionnaireConfig {
	id?: string;
	title?: string;
	description?: string;
	steps: StepConfig[]; // at least one
	ui?: Record<string, unknown>; // opaque passthrough
}

interface StepConfig {
	id: string; // unique
	title?: string;
	description?: string;
	showIf?: ConditionDump; // hides the whole step (and all its fields)
	fields: FieldConfig[];
	ui?: Record<string, unknown>;
}

interface FieldConfig {
	name: string; // unique across the WHOLE questionnaire (answers key)
	type: FieldType; // "text" | "number" | "boolean" | "choice" | "choices" | "date"
	title?: string;
	description?: string;
	required?: boolean; // default false
	options?: ChoiceOption[]; // required for choice/choices, disallowed otherwise
	showIf?: ConditionDump;
	validate?: ValidationRules;
	default?: FieldValue;
	ui?: Record<string, unknown>;
}

interface ChoiceOption {
	value: string | number | boolean; // unique within the field
	label: string;
	description?: string;
}
```

### Field types (semantic, not presentational)

Types describe what the answer IS; rendering hints belong into the opaque `ui`.

| type      | value shape                       | typical control             |
| --------- | --------------------------------- | --------------------------- |
| `text`    | `string`                          | input, textarea             |
| `number`  | `number`                          | input[type=number]          |
| `boolean` | `boolean`                         | checkbox, switch            |
| `choice`  | scalar, one of `options`          | radio group, select         |
| `choices` | scalar array, subset of `options` | checkbox group, multiselect |
| `date`    | `string` (ISO date)               | input[type=date]            |

### Validation rules

JSON-Schema-shaped, evaluated by this package's own tiny evaluator (no AJV).
Only rules applicable to the field's type are allowed — `validateConfig` flags
the rest. All bounds are inclusive.

| rule                    | applies to | note                                             |
| ----------------------- | ---------- | ------------------------------------------------ |
| `minLength`/`maxLength` | `text`     | string length                                    |
| `pattern`               | `text`     | unanchored RegExp source (JSON Schema semantics) |
| `format`                | `text`     | `"email"` or `"url"`                             |
| `minimum`/`maximum`     | `number`   | numbers                                          |
| `minimum`/`maximum`     | `date`     | ISO date strings                                 |
| `minItems`/`maxItems`   | `choices`  | selected count                                   |

Membership of `choice`/`choices` values in `options` is validated implicitly
(strictly, without coercion). Required-ness is the `required` flag, not a rule key.

### Conditions (`showIf`)

`ConditionDump` is structurally identical to
[condition-builder](https://github.com/marianmeres/condition-builder)'s `toJSON()`
output and [condition-parser](https://github.com/marianmeres/condition-parser)'s
`parsed` output — author conditions as human-friendly strings (`"diet:yes"`) and
parse them at authoring time if you prefer.

```typescript
type ConditionDump = {
	operator: "and" | "or" | "andNot" | "orNot"; // joins THIS item with the NEXT one
	condition?: ConditionDump; // nested (parenthesized) group…
	expression?: ConditionExpression; // …or a leaf comparison (exactly one of the two)
}[];

interface ConditionExpression {
	key: string; // a field name
	operator: string; // see SUPPORTED_OPERATORS
	value: unknown;
}
```

Items combine left-associatively (`a or b and c` = `(a or b) and c`), matching
condition-builder. `dump[i].operator` joins item `i` with item `i + 1`; the last
item's operator is unused. Empty nested groups (`{ condition: [] }`), which
condition-builder legitimately emits, are skipped exactly like its renderer
skips them — they neither contribute an operand nor consume a join slot.

#### Expression operators

Conditions read the _effective_ answers: hidden or unfilled fields are `undefined`.

| operator                 | semantics                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------- |
| `eq` / `neq`             | string-coerced scalar equality (`5` eq `"5"`); `null`/`undefined` never `eq`                |
| `gt` `gte` `lt` `lte`    | numeric coercion of both sides; any `NaN` → `false`                                         |
| `in` / `nin`             | value is an array or comma-string list; array answers match when ANY element is in the list |
| `contains` / `ncontains` | array answer: membership; string answer: case-insensitive substring                         |
| `like` / `nlike`         | SQL `ilike`: case-insensitive full match with `%`/`_` wildcards                             |
| `match` / `nmatch`       | case-insensitive regex test                                                                 |
| `is` / `nis`             | `null` (= unanswered), `true` or `false` (strict)                                           |

Negative operators are pure complements — e.g. `neq` against an unanswered field
is `true`.

---

## Functions

### `createQuestionnaire(config, options?)`

Creates the runtime engine.

**Parameters:**

- `config` (`QuestionnaireConfig`) — the definition; defensively cloned.
- `options` (`QuestionnaireOptions`, optional)
  - `initialValues` (`Values`) — merged over field `default`s. Unknown keys are
    silently ignored (loading answers saved against an older definition revision
    must not throw).
  - `validate` (`(answers) => true | string | string[] | null | undefined`) —
    questionnaire-level custom validator, the escape hatch for cross-field rules.
    Runs on every recompute against the effective answers; keep it pure and cheap.
  - `assertValidConfig` (`boolean`, default `true`) — validate the config and throw
    `QuestionnaireConfigError` when invalid.

**Returns:** `Questionnaire`

| method                        | description                                                                         |
| ----------------------------- | ----------------------------------------------------------------------------------- |
| `get()`                       | current `QuestionnaireState` snapshot                                               |
| `subscribe(cb)`               | Svelte store contract (immediate call); returns unsubscribe                         |
| `setValue(name, value)`       | set one value; throws on unknown `name`; does NOT mark touched                      |
| `setValues(values)`           | bulk set, single notification; throws on unknown names                              |
| `markTouched(name, touched?)` | flag UI interaction (typically on blur)                                             |
| `touchAll()`                  | mark everything touched (typically on a submit attempt)                             |
| `dump()`                      | effective answers — visible + filled only (fresh copy)                              |
| `hydrate(values)`             | defaults + `values` (REPLACES current values), clears touched; unknown keys ignored |
| `reset()`                     | back to defaults + `initialValues`, clears touched                                  |
| `getField(name)`              | `FieldState` lookup convenience                                                     |
| `config`                      | the (cloned) definition                                                             |

**Example:**

```typescript
const q = createQuestionnaire(config, { initialValues: saved });
q.subscribe(({ steps, valid, complete }) => render());
q.setValue("diet", "yes");
if (q.get().complete) await submit(q.dump());
```

The engine deliberately does NOT navigate between steps — pair it with
[@marianmeres/wizard](https://github.com/marianmeres/wizard) and gate `next()` on
`StepState.complete`.

---

### `validateConfig(config)`

Validates a definition. Returns `[]` when valid.

Checks: required structure, unique step ids, globally unique field names, known
field types, `options` presence/shape for `choice`/`choices`, rule applicability
and sanity (bounds, pattern compilation, formats), `default` value conformity,
`showIf` structure, references to existing fields, and the absence of circular
`showIf` dependencies (which guarantees visibility resolution converges).

**Parameters:**

- `config` (`QuestionnaireConfig`)

**Returns:** `ConfigIssue[]` — `{ path, message }` items, e.g.
`{ path: "steps[1].fields[0].options", message: "..." }`

---

### `validateAnswers(config, values, options?)`

Validates a whole answers payload — the server-side twin of the engine's
continuous validation. Resolves visibility first; hidden fields are never
validated.

**Parameters:**

- `config` (`QuestionnaireConfig`)
- `values` (`Values`)
- `options.validate` (optional) — same custom validator as in
  `createQuestionnaire`.

**Returns:** `FieldError[]`

**Example:**

```typescript
// e.g. in an HTTP handler:
const errors = validateAnswers(config, await req.json());
if (errors.length) return json({ errors }, 422);
```

---

### `validateFieldValue(field, value)`

Validates a single value against a single field definition (ignores visibility).

- `text` values are trimmed first (see `normalizeValue`), so a whitespace-only
  string is unfilled and `minLength`/`pattern`/`format` measure the trimmed value.
- Unfilled: only a `required` error is possible; rules never run on empty.
- Type mismatch short-circuits (no rule-error pile-up).
- `choice`/`choices` membership is validated strictly from `options`.

**Parameters:**

- `field` (`FieldConfig`)
- `value` (`FieldValue`)

**Returns:** `FieldError[]`

---

### `resolveVisibility(config, values)`

Resolves visibility of every step and field. Conditions are evaluated against the
effective answers (hidden/unfilled read as `undefined`), iterating to a fixpoint,
so hiding cascades through dependency chains deterministically.

**Returns:** `Visibility` — `{ steps: Record<id, boolean>, fields: Record<name, boolean> }`

---

### `extractAnswers(config, values, visibility?)`

The effective answers: values of visible AND filled fields only, in definition
order ("only filled answers are submitted"). `text` answers are trimmed (see
`normalizeValue`). Pass a pre-resolved `visibility` to avoid re-resolving.

**Returns:** `Values`

---

### `evaluateCondition(dump, values)`

Evaluates a serialized condition against a plain object. Empty/nullish conditions
are vacuously `true`. Throws `TypeError` on malformed items or unsupported
operators.

**Returns:** `boolean`

### `evaluateExpression(expression, values)`

Evaluates a single leaf comparison. See the operator table above.

**Returns:** `boolean`

---

### `isFilled(value)`

Whether a value counts as answered: `undefined`, `null`, `""` and `[]` are NOT
filled; everything else — including `false` and `0` — IS.

**Returns:** `boolean`

---

### `normalizeValue(field, value)`

Normalizes a raw value before validation, condition evaluation and extraction.
Currently: `text` values are trimmed (so whitespace-only reads as unanswered and
never leaks into the answers); every other type is returned verbatim —
`choice`/`choices` must match `options` exactly, and `number`/`boolean`/`date`
carry no whitespace semantics. Applied in the stateless layer only; the engine
keeps the raw value in state (live typing and hidden-value restoration are
unaffected) and normalizes on read.

**Returns:** `FieldValue`

---

## Classes

### `QuestionnaireConfigError`

Thrown by `createQuestionnaire` on an invalid config. Carries the individual
problems in `issues: ConfigIssue[]`; the message lists them all.

---

## Constants

### `SUPPORTED_OPERATORS`

`ReadonlySet<string>` — expression operators the evaluator understands (see table
above). `contains`/`ncontains` are extensions of the condition-builder vocabulary,
useful for multi-choice answers.

### `FIELD_TYPES`

`ReadonlySet<string>` — all known field types.

---

## Runtime state types

```typescript
interface QuestionnaireState {
	config: QuestionnaireConfig;
	steps: StepState[];
	fields: Record<string, FieldState>; // flat, by name
	values: Values; // raw — includes hidden/unfilled fields' values
	answers: Values; // effective — what dump() returns
	errors: FieldError[]; // visible fields' + questionnaire-level custom
	valid: boolean; // errors.length === 0
	complete: boolean; // valid AND all steps complete — the "may submit" flag
}

interface StepState {
	config: StepConfig;
	visible: boolean;
	fields: FieldState[];
	valid: boolean; // no errors among visible fields (hidden step: vacuously true)
	complete: boolean; // valid AND every visible required field filled — gate "next" on this
}

interface FieldState {
	config: FieldConfig;
	stepId: string;
	value: FieldValue; // raw (preserved even while hidden)
	touched: boolean;
	visible: boolean;
	filled: boolean;
	errors: FieldError[]; // always [] while hidden
	valid: boolean;
}

interface FieldError {
	field: string | null; // null = questionnaire-level (custom validator)
	rule: string; // "required" | "type" | "options" | "minLength" | ... | "custom"
	message: string; // neutral English fallback
	params?: Record<string, unknown>; // for building localized messages
}
```

### Semantics reference

- **Hidden ≠ deleted**: hidden fields keep their raw `value` in state, but are
  never validated, never in `answers`, and read as `undefined` for other
  conditions.
- **Required-empty IS a validation error**: a pristine questionnaire with required
  fields has `valid: false`. UIs reveal errors per-field once `touched` (or after
  `touchAll()` on a submit attempt).
- **`boolean` + `required`**: `false` is a real answer and satisfies `required` —
  use a `choice` or the custom validator for "must consent" semantics.
- **i18n**: all texts are plain strings by design — generate one config per locale
  (or translate before feeding the engine). For error messages, map
  `FieldError.rule` + `params` to your own translations.
- **No value coercion**: the engine stores what you pass. Coerce at the UI border
  (`input.valueAsNumber`, checkbox → boolean, etc.) — a `"42"` in a `number` field
  is a `type` error, deliberately.
