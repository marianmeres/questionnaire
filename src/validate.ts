/**
 * Stateless validation and resolution helpers. Everything here is a pure
 * function of `(config, values)` — the runtime engine in `questionnaire.ts`
 * is a thin reactive shell around these, and a server can call them directly
 * to re-validate a submitted answers payload without instantiating anything.
 *
 * @module
 */

import { evaluateCondition, SUPPORTED_OPERATORS } from "./condition.ts";
import type {
	ConditionDump,
	ConfigIssue,
	FieldConfig,
	FieldError,
	FieldType,
	FieldValue,
	QuestionnaireConfig,
	Values,
	Visibility,
} from "./types.ts";

/** All known field types. */
export const FIELD_TYPES: ReadonlySet<string> = new Set([
	"text",
	"number",
	"boolean",
	"choice",
	"choices",
	"date",
]);

/** Which validation rules are applicable to which field type. */
const RULES_BY_TYPE: Record<FieldType, ReadonlySet<string>> = {
	text: new Set(["minLength", "maxLength", "pattern", "format"]),
	number: new Set(["minimum", "maximum"]),
	boolean: new Set<string>([]),
	date: new Set(["minimum", "maximum"]),
	choice: new Set<string>([]),
	choices: new Set(["minItems", "maxItems"]),
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Whether a value counts as "answered".
 *
 * `undefined`, `null`, `""` and `[]` are NOT filled; everything else —
 * including `false` and `0`, which are real answers — IS.
 */
export function isFilled(value: FieldValue): boolean {
	if (value === undefined || value === null) return false;
	if (typeof value === "string") return value !== "";
	if (Array.isArray(value)) return value.length > 0;
	return true;
}

/**
 * Normalize a raw field value before it is validated, evaluated by conditions,
 * or collected into the submittable answers. Currently this trims `text`
 * answers: leading/trailing whitespace never counts toward `required` /
 * `minLength` / `pattern` / `format`, and never leaks into the extracted
 * answers — so a whitespace-only string reads as unanswered.
 *
 * Applied in the stateless layer only. The runtime engine keeps the raw,
 * untrimmed value in its state and normalizes on read (at validation and
 * extraction), so live typing — e.g. the trailing space in `"John "` before
 * typing a surname — and hidden-value restoration are unaffected.
 *
 * Non-`text` values are returned unchanged: `choice`/`choices` must match
 * their `options` verbatim, and `number`/`boolean`/`date` carry no whitespace
 * semantics.
 */
export function normalizeValue(field: FieldConfig, value: FieldValue): FieldValue {
	if (field.type === "text" && typeof value === "string") return value.trim();
	return value;
}

function err(
	field: string | null,
	rule: string,
	message: string,
	params?: Record<string, unknown>,
): FieldError {
	return { field, rule, message, ...(params ? { params } : {}) };
}

function isScalar(v: unknown): v is string | number | boolean {
	return (
		typeof v === "string" || typeof v === "number" || typeof v === "boolean"
	);
}

/** Parse a date-ish input to a timestamp, `NaN` when unparsable. */
function toTime(v: unknown): number {
	if (typeof v !== "string" || v === "") return NaN;
	return Date.parse(v);
}

/**
 * Own-property read. Field names are arbitrary strings — without this guard,
 * a field named e.g. `constructor` or `toString` would read inherited
 * `Object.prototype` members off plain values objects.
 */
function ownValue(values: Values, name: string): FieldValue {
	return Object.hasOwn(values ?? {}, name) ? values[name] : undefined;
}

/** A fresh `null`-prototype record — safe against `__proto__` etc. keys. */
function blank<T>(): Record<string, T> {
	return Object.create(null);
}

/**
 * Validate a single field's value against its definition. Ignores
 * visibility — the callers ({@linkcode validateAnswers}, the engine) skip
 * hidden fields.
 *
 * Semantics:
 * - An unfilled value only ever produces a `required` error (when the field
 *   is required); no other rules run on empty.
 * - A type mismatch short-circuits: rule errors are not piled on top.
 * - `choice`/`choices` membership is validated implicitly from `options`.
 *
 * @example
 * ```ts
 * import { validateFieldValue } from "@marianmeres/questionnaire";
 *
 * validateFieldValue({ name: "age", type: "number", validate: { minimum: 18 } }, 15);
 * // [{ field: "age", rule: "minimum", message: "Must be at least 18", params: { minimum: 18 } }]
 * ```
 */
export function validateFieldValue(
	field: FieldConfig,
	value: FieldValue,
): FieldError[] {
	const { name, type, required, options, validate: rules = {} } = field;

	// trim text up front so `required` and every string rule below agree with
	// the extracted answers (see normalizeValue).
	value = normalizeValue(field, value);

	if (!isFilled(value)) {
		return required ? [err(name, "required", "Required")] : [];
	}

	const errors: FieldError[] = [];

	// --- type (+ options membership) check — short-circuits rules on failure
	switch (type) {
		case "text": {
			if (typeof value !== "string") {
				return [err(name, "type", "Must be a string", { type })];
			}
			break;
		}
		case "number": {
			if (typeof value !== "number" || Number.isNaN(value)) {
				return [err(name, "type", "Must be a number", { type })];
			}
			break;
		}
		case "boolean": {
			if (typeof value !== "boolean") {
				return [err(name, "type", "Must be a boolean", { type })];
			}
			break;
		}
		case "date": {
			if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
				return [err(name, "type", "Must be a valid date string", { type })];
			}
			break;
		}
		case "choice": {
			if (!isScalar(value) || !options?.some((o) => o.value === value)) {
				return [
					err(name, "options", "Must be one of the allowed options", {
						allowed: options?.map((o) => o.value),
					}),
				];
			}
			break;
		}
		case "choices": {
			if (!Array.isArray(value)) {
				return [err(name, "type", "Must be an array of values", { type })];
			}
			const invalid = value.filter(
				(v) => !isScalar(v) || !options?.some((o) => o.value === v),
			);
			if (invalid.length) {
				return [
					err(name, "options", "Must only contain allowed options", {
						allowed: options?.map((o) => o.value),
						invalid,
					}),
				];
			}
			break;
		}
	}

	// --- rules (JSON-Schema-shaped, all inclusive bounds)
	if (typeof value === "string") {
		if (rules.minLength !== undefined && value.length < rules.minLength) {
			errors.push(
				err(name, "minLength", `Must be at least ${rules.minLength} characters`, {
					minLength: rules.minLength,
				}),
			);
		}
		if (rules.maxLength !== undefined && value.length > rules.maxLength) {
			errors.push(
				err(name, "maxLength", `Must be at most ${rules.maxLength} characters`, {
					maxLength: rules.maxLength,
				}),
			);
		}
		if (rules.pattern !== undefined && !new RegExp(rules.pattern).test(value)) {
			errors.push(
				err(name, "pattern", "Must match the required pattern", {
					pattern: rules.pattern,
				}),
			);
		}
		if (rules.format === "email" && !EMAIL_RE.test(value)) {
			errors.push(err(name, "format", "Must be a valid email address", {
				format: "email",
			}));
		}
		if (rules.format === "url" && !URL.canParse(value)) {
			errors.push(err(name, "format", "Must be a valid URL", { format: "url" }));
		}
	}

	if (type === "number" && typeof value === "number") {
		if (rules.minimum !== undefined && value < Number(rules.minimum)) {
			errors.push(
				err(name, "minimum", `Must be at least ${rules.minimum}`, {
					minimum: rules.minimum,
				}),
			);
		}
		if (rules.maximum !== undefined && value > Number(rules.maximum)) {
			errors.push(
				err(name, "maximum", `Must be at most ${rules.maximum}`, {
					maximum: rules.maximum,
				}),
			);
		}
	}

	if (type === "date" && typeof value === "string") {
		const t = Date.parse(value);
		if (rules.minimum !== undefined && t < toTime(rules.minimum)) {
			errors.push(
				err(name, "minimum", `Must not be before ${rules.minimum}`, {
					minimum: rules.minimum,
				}),
			);
		}
		if (rules.maximum !== undefined && t > toTime(rules.maximum)) {
			errors.push(
				err(name, "maximum", `Must not be after ${rules.maximum}`, {
					maximum: rules.maximum,
				}),
			);
		}
	}

	if (Array.isArray(value)) {
		if (rules.minItems !== undefined && value.length < rules.minItems) {
			errors.push(
				err(name, "minItems", `Must have at least ${rules.minItems} items`, {
					minItems: rules.minItems,
				}),
			);
		}
		if (rules.maxItems !== undefined && value.length > rules.maxItems) {
			errors.push(
				err(name, "maxItems", `Must have at most ${rules.maxItems} items`, {
					maxItems: rules.maxItems,
				}),
			);
		}
	}

	return errors;
}

/**
 * The values conditions "see" and the answers a dump contains: visible AND
 * filled fields only, in definition order.
 */
function effectiveAnswers(
	config: QuestionnaireConfig,
	values: Values,
	fieldVisibility: Record<string, boolean>,
): Values {
	const out: Values = blank();
	for (const step of config.steps) {
		for (const field of step.fields) {
			const value = normalizeValue(field, ownValue(values, field.name));
			if (fieldVisibility[field.name] && isFilled(value)) {
				out[field.name] = value;
			}
		}
	}
	return out;
}

/**
 * Resolve visibility of every step and field for the given raw values.
 *
 * Conditions are evaluated against the *effective* answers — hidden or
 * unfilled fields read as `undefined` — so hiding cascades: when A hides B,
 * B's (preserved) value can no longer keep C visible. Resolution iterates to
 * a fixpoint; for the acyclic configs {@linkcode validateConfig} enforces
 * this always converges.
 */
export function resolveVisibility(
	config: QuestionnaireConfig,
	values: Values,
): Visibility {
	const steps: Record<string, boolean> = blank();
	const fields: Record<string, boolean> = blank();
	let total = 0;
	for (const step of config.steps) {
		steps[step.id] = true;
		for (const field of step.fields) {
			fields[field.name] = true;
			total++;
		}
	}
	// Acyclic dependency chains stabilize in at most chain-depth iterations;
	// the cap only guards against (config-validation-rejected) cycles.
	const maxIterations = total + config.steps.length + 2;
	for (let i = 0; i < maxIterations; i++) {
		let changed = false;
		const effective = effectiveAnswers(config, values, fields);
		for (const step of config.steps) {
			const stepVisible = evaluateCondition(step.showIf, effective);
			if (steps[step.id] !== stepVisible) {
				steps[step.id] = stepVisible;
				changed = true;
			}
			for (const field of step.fields) {
				const fieldVisible = stepVisible &&
					evaluateCondition(field.showIf, effective);
				if (fields[field.name] !== fieldVisible) {
					fields[field.name] = fieldVisible;
					changed = true;
				}
			}
		}
		if (!changed) break;
	}
	return { steps, fields };
}

/**
 * Extract the effective answers — what should actually be submitted: values
 * of visible AND filled fields only ("only filled answers are submitted").
 *
 * @param visibility - pass a pre-resolved visibility to avoid re-resolving.
 */
export function extractAnswers(
	config: QuestionnaireConfig,
	values: Values,
	visibility?: Visibility,
): Values {
	visibility ??= resolveVisibility(config, values);
	return effectiveAnswers(config, values, visibility.fields);
}

/**
 * Validate a whole answers payload against a questionnaire definition —
 * the server-side twin of the runtime engine's continuous validation.
 * Resolves visibility first: hidden fields are never validated.
 *
 * @example
 * ```ts
 * import { validateAnswers } from "@marianmeres/questionnaire";
 *
 * const errors = validateAnswers(config, submittedValues);
 * if (errors.length) throw new Error("Invalid submission");
 * ```
 */
export function validateAnswers(
	config: QuestionnaireConfig,
	values: Values,
	options?: {
		/** Questionnaire-level custom validator (see `QuestionnaireOptions.validate`). */
		validate?: (answers: Values) => true | string | string[] | null | undefined;
	},
): FieldError[] {
	const visibility = resolveVisibility(config, values);
	const errors: FieldError[] = [];
	for (const step of config.steps) {
		for (const field of step.fields) {
			if (visibility.fields[field.name]) {
				errors.push(...validateFieldValue(field, ownValue(values, field.name)));
			}
		}
	}
	if (options?.validate) {
		const res = options.validate(effectiveAnswers(config, values, visibility.fields));
		if (typeof res === "string") {
			errors.push(err(null, "custom", res));
		} else if (Array.isArray(res)) {
			errors.push(...res.map((m) => err(null, "custom", m)));
		}
	}
	return errors;
}

/** Thrown by `createQuestionnaire` when the config has issues. */
export class QuestionnaireConfigError extends Error {
	override name = "QuestionnaireConfigError";
	/** The individual problems found. */
	issues: ConfigIssue[];
	constructor(issues: ConfigIssue[]) {
		super(
			`Invalid questionnaire config (${issues.length} issue${
				issues.length === 1 ? "" : "s"
			}):\n` + issues.map((i) => `- ${i.path}: ${i.message}`).join("\n"),
		);
		this.issues = issues;
	}
}

/** Structural + semantic validation of a `showIf` condition dump. */
function validateConditionDump(
	dump: unknown,
	path: string,
	knownNames: ReadonlySet<string>,
	issues: ConfigIssue[],
): void {
	if (!Array.isArray(dump)) {
		issues.push({ path, message: "Condition must be an array" });
		return;
	}
	// NOTE: empty condition arrays are legal — condition-builder emits them
	// (empty sub-conditions) and the evaluator skips them like its renderer.
	dump.forEach((item, i) => {
		const p = `${path}[${i}]`;
		if (!item || typeof item !== "object") {
			issues.push({ path: p, message: "Condition item must be an object" });
			return;
		}
		const hasExpr = item.expression !== undefined && item.expression !== null;
		const hasCond = item.condition !== undefined && item.condition !== null;
		if (hasExpr === hasCond) {
			issues.push({
				path: p,
				message:
					'Condition item must have exactly one of "expression" or "condition"',
			});
			return;
		}
		if (
			item.operator !== undefined &&
			!["and", "or", "andNot", "orNot"].includes(item.operator)
		) {
			issues.push({
				path: `${p}.operator`,
				message: `Unknown join operator "${item.operator}"`,
			});
		}
		if (hasCond) {
			validateConditionDump(item.condition, `${p}.condition`, knownNames, issues);
			return;
		}
		const expr = item.expression;
		if (typeof expr?.key !== "string" || !expr.key) {
			issues.push({
				path: `${p}.expression.key`,
				message: "Expression key must be a non-empty string",
			});
		} else if (!knownNames.has(expr.key)) {
			issues.push({
				path: `${p}.expression.key`,
				message: `Expression references unknown field "${expr.key}"`,
			});
		}
		if (!SUPPORTED_OPERATORS.has(expr?.operator)) {
			issues.push({
				path: `${p}.expression.operator`,
				message: `Unsupported expression operator "${expr?.operator}"`,
			});
		} else if (["is", "nis"].includes(expr.operator)) {
			// an invalid `is` value would only throw later, at evaluation time
			const v = typeof expr.value === "string"
				? expr.value.toLowerCase()
				: expr.value;
			if (![null, true, false, "null", "true", "false"].includes(v)) {
				issues.push({
					path: `${p}.expression.value`,
					message:
						`"${expr.operator}" comparison value must be null, true or false`,
				});
			}
		} else if (["match", "nmatch"].includes(expr.operator)) {
			// an invalid regex would only throw later, at evaluation time
			try {
				new RegExp(String(expr.value));
			} catch {
				issues.push({
					path: `${p}.expression.value`,
					message:
						`"${expr.operator}" value is not a valid regular expression: "${expr.value}"`,
				});
			}
		}
	});
}

/** Collect field names referenced by a (structurally valid) condition dump. */
function collectConditionKeys(dump: ConditionDump | undefined, out: Set<string>): void {
	if (!Array.isArray(dump)) return;
	for (const item of dump) {
		if (item?.expression?.key) out.add(item.expression.key);
		if (item?.condition) collectConditionKeys(item.condition, out);
	}
}

function isNonNegativeInt(v: unknown): boolean {
	return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

/**
 * Validate a questionnaire definition. Returns an empty array when the
 * config is valid; a list of {@linkcode ConfigIssue}s otherwise.
 *
 * Checks (non-exhaustive): required structure, unique step ids and globally
 * unique field names, known field types, `options` presence/shape for
 * `choice`/`choices`, validation-rule applicability and sanity, `default`
 * value conformity, `showIf` structure, references to existing fields and
 * — importantly — the absence of circular `showIf` dependencies (which
 * guarantees {@linkcode resolveVisibility} converges).
 *
 * @example
 * ```ts
 * import { validateConfig } from "@marianmeres/questionnaire";
 *
 * const issues = validateConfig(config);
 * if (issues.length) console.error(issues);
 * ```
 */
export function validateConfig(config: QuestionnaireConfig): ConfigIssue[] {
	const issues: ConfigIssue[] = [];

	if (!config || typeof config !== "object" || Array.isArray(config)) {
		return [{ path: "", message: "Config must be an object" }];
	}
	if (!Array.isArray(config.steps) || !config.steps.length) {
		return [{ path: "steps", message: "Config must have a non-empty steps array" }];
	}

	// --- collect names first (forward references in showIf are legal)
	const knownNames = new Set<string>();
	for (const step of config.steps) {
		for (const field of step?.fields ?? []) {
			if (typeof field?.name === "string" && field.name) knownNames.add(field.name);
		}
	}

	const seenStepIds = new Set<string>();
	const seenFieldNames = new Set<string>();

	config.steps.forEach((step, si) => {
		const sp = `steps[${si}]`;
		if (!step || typeof step !== "object") {
			issues.push({ path: sp, message: "Step must be an object" });
			return;
		}
		if (typeof step.id !== "string" || !step.id) {
			issues.push({
				path: `${sp}.id`,
				message: "Step id must be a non-empty string",
			});
		} else if (seenStepIds.has(step.id)) {
			issues.push({ path: `${sp}.id`, message: `Duplicate step id "${step.id}"` });
		} else {
			seenStepIds.add(step.id);
		}
		if (!Array.isArray(step.fields)) {
			issues.push({
				path: `${sp}.fields`,
				message: "Step fields must be an array",
			});
			return;
		}
		if (step.showIf !== undefined) {
			validateConditionDump(step.showIf, `${sp}.showIf`, knownNames, issues);
		}

		step.fields.forEach((field, fi) => {
			const fp = `${sp}.fields[${fi}]`;
			if (!field || typeof field !== "object") {
				issues.push({ path: fp, message: "Field must be an object" });
				return;
			}
			if (typeof field.name !== "string" || !field.name) {
				issues.push({
					path: `${fp}.name`,
					message: "Field name must be a non-empty string",
				});
				return;
			}
			if (seenFieldNames.has(field.name)) {
				issues.push({
					path: `${fp}.name`,
					message:
						`Duplicate field name "${field.name}" (names must be unique across the whole questionnaire)`,
				});
			} else {
				seenFieldNames.add(field.name);
			}

			if (!FIELD_TYPES.has(field.type)) {
				issues.push({
					path: `${fp}.type`,
					message: `Unknown field type "${field.type}"`,
				});
				return; // rules/options/default checks depend on a known type
			}

			// --- options
			const isChoice = field.type === "choice" || field.type === "choices";
			if (isChoice) {
				if (!Array.isArray(field.options) || !field.options.length) {
					issues.push({
						path: `${fp}.options`,
						message:
							`Field type "${field.type}" requires a non-empty options array`,
					});
				} else {
					const seenValues = new Set<string>();
					field.options.forEach((o, oi) => {
						const op = `${fp}.options[${oi}]`;
						if (!o || typeof o !== "object" || !isScalar(o.value)) {
							issues.push({
								path: op,
								message: "Option must be an object with a scalar value",
							});
							return;
						}
						if (typeof o.label !== "string") {
							issues.push({
								path: `${op}.label`,
								message: "Option label must be a string",
							});
						}
						const key = `${typeof o.value}:${o.value}`;
						if (seenValues.has(key)) {
							issues.push({
								path: `${op}.value`,
								message: `Duplicate option value "${o.value}"`,
							});
						}
						seenValues.add(key);
					});
				}
			} else if (field.options !== undefined) {
				issues.push({
					path: `${fp}.options`,
					message:
						`Options are only allowed on choice/choices fields (type is "${field.type}")`,
				});
			}

			// --- validation rules applicability + sanity
			const rules = field.validate;
			if (rules !== undefined) {
				if (!rules || typeof rules !== "object" || Array.isArray(rules)) {
					issues.push({
						path: `${fp}.validate`,
						message: "Validate must be an object",
					});
				} else {
					const applicable = RULES_BY_TYPE[field.type as FieldType];
					for (const key of Object.keys(rules)) {
						if (!applicable.has(key)) {
							issues.push({
								path: `${fp}.validate.${key}`,
								message:
									`Rule "${key}" is not applicable to field type "${field.type}"`,
							});
						}
					}
					for (
						const key of [
							"minLength",
							"maxLength",
							"minItems",
							"maxItems",
						] as const
					) {
						if (rules[key] !== undefined && !isNonNegativeInt(rules[key])) {
							issues.push({
								path: `${fp}.validate.${key}`,
								message: `Rule "${key}" must be a non-negative integer`,
							});
						}
					}
					if (rules.pattern !== undefined) {
						try {
							new RegExp(rules.pattern);
						} catch {
							issues.push({
								path: `${fp}.validate.pattern`,
								message: `Invalid pattern "${rules.pattern}"`,
							});
						}
					}
					if (
						rules.format !== undefined &&
						!["email", "url"].includes(rules.format)
					) {
						issues.push({
							path: `${fp}.validate.format`,
							message: `Unknown format "${rules.format}"`,
						});
					}
					if (field.type === "number") {
						for (const key of ["minimum", "maximum"] as const) {
							if (
								rules[key] !== undefined && typeof rules[key] !== "number"
							) {
								issues.push({
									path: `${fp}.validate.${key}`,
									message:
										`Rule "${key}" must be a number for number fields`,
								});
							}
						}
					}
					if (field.type === "date") {
						for (const key of ["minimum", "maximum"] as const) {
							if (
								rules[key] !== undefined &&
								Number.isNaN(toTime(rules[key]))
							) {
								issues.push({
									path: `${fp}.validate.${key}`,
									message:
										`Rule "${key}" must be a parsable date string for date fields`,
								});
							}
						}
					}
					// bounds sanity (only when both ends are themselves valid)
					const pairs = [
						["minLength", "maxLength"],
						["minItems", "maxItems"],
						["minimum", "maximum"],
					] as const;
					for (const [lo, hi] of pairs) {
						const a = rules[lo];
						const b = rules[hi];
						if (a === undefined || b === undefined) continue;
						const [na, nb] = field.type === "date"
							? [toTime(a), toTime(b)]
							: [Number(a), Number(b)];
						if (!Number.isNaN(na) && !Number.isNaN(nb) && na > nb) {
							issues.push({
								path: `${fp}.validate`,
								message:
									`Rule "${lo}" (${a}) must not exceed "${hi}" (${b})`,
							});
						}
					}
				}
			}

			// --- default value conformity (must pass everything but `required`)
			if (field.default !== undefined) {
				const defErrors = validateFieldValue(
					{ ...field, required: false },
					field.default,
				);
				for (const e of defErrors) {
					issues.push({
						path: `${fp}.default`,
						message: `Default value violates "${e.rule}": ${e.message}`,
					});
				}
			}

			// --- showIf
			if (field.showIf !== undefined) {
				validateConditionDump(field.showIf, `${fp}.showIf`, knownNames, issues);
			}
		});
	});

	// --- circular showIf dependency detection (guarantees visibility fixpoint)
	// deps(field) = keys referenced by its own showIf + by its step's showIf
	const deps = new Map<string, Set<string>>();
	for (const step of config.steps) {
		const stepKeys = new Set<string>();
		collectConditionKeys(step?.showIf, stepKeys);
		for (const field of step?.fields ?? []) {
			if (typeof field?.name !== "string" || !field.name) continue;
			const keys = new Set<string>(stepKeys);
			collectConditionKeys(field.showIf, keys);
			// only known names — unknown references are already reported above
			deps.set(
				field.name,
				new Set([...keys].filter((k) => knownNames.has(k))),
			);
		}
	}
	const WHITE = 0, GRAY = 1, BLACK = 2;
	const color = new Map<string, number>();
	const reportedCycles = new Set<string>();
	const visit = (name: string, stack: string[]): void => {
		color.set(name, GRAY);
		stack.push(name);
		for (const dep of deps.get(name) ?? []) {
			const c = color.get(dep) ?? WHITE;
			if (c === WHITE) {
				visit(dep, stack);
			} else if (c === GRAY) {
				const cycle = [...stack.slice(stack.indexOf(dep)), dep];
				const key = [...cycle].sort().join(",");
				if (!reportedCycles.has(key)) {
					reportedCycles.add(key);
					issues.push({
						path: "steps",
						message: `Circular showIf dependency: ${cycle.join(" → ")}`,
					});
				}
			}
		}
		stack.pop();
		color.set(name, BLACK);
	};
	for (const name of deps.keys()) {
		if ((color.get(name) ?? WHITE) === WHITE) visit(name, []);
	}

	return issues;
}
