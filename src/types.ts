/**
 * Public types for the questionnaire definition format and runtime state.
 *
 * The definition format is plain JSON-serializable data — it can live in a
 * `.json` file, a database column, or be generated programmatically.
 *
 * @module
 */

/** Scalar answer building block. */
export type Scalar = string | number | boolean;

/**
 * A single field's value. Multi-choice fields hold arrays of scalars,
 * everything else holds a single scalar. `null`/`undefined` mean "not answered".
 */
export type FieldValue = Scalar | Scalar[] | null | undefined;

/** Map of field `name` → value. */
export type Values = Record<string, FieldValue>;

/**
 * Semantic field types — they describe what the answer IS, not which HTML
 * control renders it. Rendering hints belong into the opaque {@linkcode FieldConfig.ui}.
 *
 * | type      | value shape          | typical control        |
 * | --------- | -------------------- | ---------------------- |
 * | `text`    | `string`             | input, textarea        |
 * | `number`  | `number`             | input[type=number]     |
 * | `boolean` | `boolean`            | checkbox, switch       |
 * | `choice`  | `Scalar` (one of options)   | radio group, select    |
 * | `choices` | `Scalar[]` (subset of options) | checkbox group, multiselect |
 * | `date`    | `string` (ISO date)  | input[type=date]       |
 */
export type FieldType = "text" | "number" | "boolean" | "choice" | "choices" | "date";

/** One selectable option of a `choice`/`choices` field. */
export interface ChoiceOption {
	/** Machine value stored as the answer. Must be unique within the field. */
	value: Scalar;
	/** Human label to render. */
	label: string;
	/** Optional longer description of the option. */
	description?: string;
}

/**
 * Logical join operator between two condition items. Mirrors
 * `@marianmeres/condition-builder`'s `ConditionJoinOperator`.
 */
export type ConditionJoinOperator = "and" | "or" | "andNot" | "orNot";

/**
 * A single `key operator value` comparison. Mirrors
 * `@marianmeres/condition-builder`'s `ExpressionContext`.
 *
 * `key` refers to a field `name`; the comparison reads that field's current
 * *effective* value (hidden fields read as `undefined`).
 */
export interface ConditionExpression {
	key: string;
	operator: string;
	value: unknown;
}

/**
 * Serializable condition — structurally identical to
 * `@marianmeres/condition-builder`'s `ConditionDump` (its `toJSON()` output)
 * and to `@marianmeres/condition-parser`'s `parsed` output, so conditions can
 * be authored as human-friendly strings (`"diet:yes"`) and parsed at
 * authoring time.
 *
 * Invariant (inherited from condition-builder): `dump[i].operator` is the
 * join operator between item `i` and item `i + 1` — the operator on the last
 * item is unused. Items are combined left-associatively, so
 * `a or b and c` evaluates as `(a or b) and c`.
 *
 * Each item carries either an `expression` (a leaf comparison) or a
 * `condition` (a nested, parenthesized group).
 */
export type ConditionDump = {
	operator: ConditionJoinOperator;
	condition?: ConditionDump;
	expression?: ConditionExpression;
}[];

/**
 * JSON-Schema-shaped per-field validation constraints, evaluated by this
 * package's own small evaluator (no AJV involved). Only rules applicable to
 * the field's type are allowed — {@linkcode validateConfig} flags the rest.
 *
 * | rule                  | applies to        |
 * | --------------------- | ----------------- |
 * | `minLength`/`maxLength`/`pattern`/`format` | `text` |
 * | `minimum`/`maximum` (numbers)              | `number` |
 * | `minimum`/`maximum` (ISO date strings)     | `date` |
 * | `minItems`/`maxItems`                      | `choices` |
 */
export interface ValidationRules {
	/** Minimum string length (inclusive). */
	minLength?: number;
	/** Maximum string length (inclusive). */
	maxLength?: number;
	/** Unanchored regular expression source the string must match (JSON Schema semantics). */
	pattern?: string;
	/** Named format the string must satisfy. */
	format?: "email" | "url";
	/** Minimum value (inclusive). Number for `number` fields, ISO date string for `date` fields. */
	minimum?: number | string;
	/** Maximum value (inclusive). Number for `number` fields, ISO date string for `date` fields. */
	maximum?: number | string;
	/** Minimum number of selected items (inclusive). */
	minItems?: number;
	/** Maximum number of selected items (inclusive). */
	maxItems?: number;
}

/** Definition of a single questionnaire field (one question). */
export interface FieldConfig {
	/**
	 * Unique identifier across the WHOLE questionnaire (not just its step) —
	 * it is the key in the answers map and in condition expressions.
	 */
	name: string;
	/** Semantic data type of the answer. */
	type: FieldType;
	/** The question text. */
	title?: string;
	/** Longer explanation rendered below the title. */
	description?: string;
	/**
	 * Whether an answer is required for the step/questionnaire to be
	 * `complete`. Defaults to `false` — see the "only filled answers are
	 * submitted" philosophy in the package README.
	 *
	 * Note: for `boolean` fields `false` IS a valid answer and satisfies
	 * `required` (use a `choice` or a custom validator for "must consent"
	 * semantics).
	 */
	required?: boolean;
	/** Selectable options. Required for `choice`/`choices`, disallowed otherwise. */
	options?: ChoiceOption[];
	/**
	 * Conditional visibility. When the condition evaluates falsy against the
	 * current effective values the field is hidden: it is not validated, not
	 * included in answers, and its value reads as `undefined` for OTHER
	 * conditions — but the raw value is preserved in state and restored when
	 * the field becomes visible again.
	 */
	showIf?: ConditionDump;
	/** Validation constraints (applied only when the field is visible and filled). */
	validate?: ValidationRules;
	/** Initial value (must satisfy the field's type/options). */
	default?: FieldValue;
	/**
	 * Opaque UI hints passed through untouched — the engine never reads them.
	 * E.g. `{ control: "radio" }`, `{ rows: 5 }`, `{ placeholder: "..." }`.
	 */
	ui?: Record<string, unknown>;
}

/** Definition of one questionnaire step (a page of fields). */
export interface StepConfig {
	/** Unique step identifier. */
	id: string;
	/** Step heading. */
	title?: string;
	/** Longer step description. */
	description?: string;
	/**
	 * Conditional visibility of the whole step. A hidden step hides all its
	 * fields (same semantics as field-level {@linkcode FieldConfig.showIf}).
	 */
	showIf?: ConditionDump;
	/** Fields of this step, in render order. */
	fields: FieldConfig[];
	/** Opaque UI hints passed through untouched. */
	ui?: Record<string, unknown>;
}

/** The root questionnaire definition. */
export interface QuestionnaireConfig {
	/** Optional questionnaire identifier (e.g. for persistence). */
	id?: string;
	/** Questionnaire title. */
	title?: string;
	/** Questionnaire description. */
	description?: string;
	/** Steps in order. At least one is required. */
	steps: StepConfig[];
	/** Opaque UI hints passed through untouched. */
	ui?: Record<string, unknown>;
}

/**
 * A single validation error.
 *
 * `rule` identifies the failed constraint (`"required"`, `"type"`,
 * `"options"`, `"minLength"`, ..., `"custom"`) and together with `params`
 * allows apps to produce localized messages; `message` is a neutral English
 * fallback.
 */
export interface FieldError {
	/** Field `name`, or `null` for questionnaire-level (custom validator) errors. */
	field: string | null;
	/** Identifier of the failed rule. */
	rule: string;
	/** Neutral English human-readable message. */
	message: string;
	/** Rule parameters useful for building custom/localized messages. */
	params?: Record<string, unknown>;
}

/** A single problem found in a {@linkcode QuestionnaireConfig} by {@linkcode validateConfig}. */
export interface ConfigIssue {
	/** Human-readable path into the config, e.g. `steps[1].fields[0].options`. */
	path: string;
	/** Description of the problem. */
	message: string;
}

/** Resolved visibility of every step and field (by id/name). */
export interface Visibility {
	steps: Record<string, boolean>;
	fields: Record<string, boolean>;
}

/** Runtime state of a single field. */
export interface FieldState {
	/** The field's definition. */
	config: FieldConfig;
	/** Id of the step the field belongs to. */
	stepId: string;
	/** Raw current value (present even when the field is hidden). */
	value: FieldValue;
	/** Whether the UI reported user interaction via `markTouched()`. */
	touched: boolean;
	/** Resolved visibility (own `showIf` AND parent step's `showIf`). */
	visible: boolean;
	/** Whether the raw value counts as answered (note: `false` and `0` DO count). */
	filled: boolean;
	/** Validation errors. Always empty for hidden fields. */
	errors: FieldError[];
	/** `errors.length === 0`. */
	valid: boolean;
}

/** Runtime state of a single step. */
export interface StepState {
	/** The step's definition. */
	config: StepConfig;
	/** Resolved visibility of the step. */
	visible: boolean;
	/** Field states in definition order. */
	fields: FieldState[];
	/**
	 * No validation errors among visible fields. Note that an unfilled
	 * `required` field IS a validation error (a pristine step with required
	 * fields is invalid) — UIs typically reveal errors only for `touched`
	 * fields.
	 */
	valid: boolean;
	/** `valid` AND every visible `required` field is filled. Use for forward-gating. */
	complete: boolean;
}

/** Complete immutable runtime snapshot published to subscribers. */
export interface QuestionnaireState {
	/** The (defensively cloned) questionnaire definition. */
	config: QuestionnaireConfig;
	/** Step states in definition order. */
	steps: StepState[];
	/** Flat field states indexed by field `name`. */
	fields: Record<string, FieldState>;
	/** Raw values, including hidden/unfilled fields' ones. */
	values: Values;
	/**
	 * The effective answers: visible AND filled fields only, in definition
	 * order. This is exactly what `dump()` returns.
	 */
	answers: Values;
	/** All current errors: visible fields' + questionnaire-level custom ones. */
	errors: FieldError[];
	/** `errors.length === 0`. */
	valid: boolean;
	/** All steps `complete` AND `valid`. The "may submit" flag. */
	complete: boolean;
}

/** Options for {@linkcode createQuestionnaire}. */
export interface QuestionnaireOptions {
	/**
	 * Initial values merged over field `default`s. Keys not matching any
	 * field name are silently ignored (lenient by design — loading answers
	 * saved against an older revision of the definition must not throw).
	 */
	initialValues?: Values;
	/**
	 * Questionnaire-level custom validator — the escape hatch for
	 * cross-field rules. Receives the current effective answers. Return
	 * `true` (or `null`/`undefined`) when valid, an error message or an
	 * array of messages otherwise. Keep it pure and cheap — it runs on
	 * every recompute.
	 */
	validate?: (answers: Values) => true | string | string[] | null | undefined;
	/**
	 * Validate the config on creation and throw `QuestionnaireConfigError`
	 * when invalid (default `true`). Set to `false` only for configs already
	 * validated elsewhere.
	 */
	assertValidConfig?: boolean;
}

/** Subscriber callback. */
export type Subscriber = (state: QuestionnaireState) => void;

/** The questionnaire runtime engine — see {@linkcode createQuestionnaire}. */
export interface Questionnaire {
	/** The (defensively cloned) definition this engine runs on. */
	readonly config: QuestionnaireConfig;
	/** Current state snapshot (synchronous). */
	get(): QuestionnaireState;
	/**
	 * Svelte-store-contract subscription: calls back immediately with the
	 * current state and on every change. Returns an unsubscribe function.
	 */
	subscribe(cb: Subscriber): () => void;
	/**
	 * Set a single field's value. Throws on unknown field name (programmer
	 * error). Does NOT mark the field touched — call {@linkcode Questionnaire.markTouched}
	 * from the appropriate UI event (typically blur).
	 */
	setValue(name: string, value: FieldValue): void;
	/** Set multiple values atomically (single notification). Throws on unknown names. */
	setValues(values: Values): void;
	/** Mark a field as interacted-with (or un-mark with `false`). */
	markTouched(name: string, touched?: boolean): void;
	/** Mark ALL fields touched — typically on a submit attempt, to reveal all errors. */
	touchAll(): void;
	/** The effective answers (visible + filled only). Fresh shallow copy. */
	dump(): Values;
	/**
	 * Load answers: resets values to field defaults, applies `values` over
	 * them and clears all touched flags. Unknown keys are silently ignored.
	 */
	hydrate(values: Values): void;
	/** Reset to the initial state (defaults + `initialValues`), clear touched. */
	reset(): void;
	/** Convenience field state lookup. */
	getField(name: string): FieldState | undefined;
}
