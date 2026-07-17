/**
 * The questionnaire runtime engine — a small, framework-agnostic, reactive
 * (Svelte store contract compatible) shell around the pure helpers in
 * `validate.ts`. It owns raw values and touched flags; everything else in
 * the published state (visibility, errors, answers, per-step aggregates) is
 * derived on every change.
 *
 * It deliberately does NOT navigate between steps — pair it with
 * `@marianmeres/wizard` (or a few lines of app code) and gate forward
 * navigation on `StepState.complete`.
 *
 * @module
 */

import {
	extractAnswers,
	isFilled,
	normalizeValue,
	QuestionnaireConfigError,
	resolveVisibility,
	validateConfig,
	validateFieldValue,
} from "./validate.ts";
import type {
	FieldConfig,
	FieldError,
	FieldState,
	FieldValue,
	Questionnaire,
	QuestionnaireConfig,
	QuestionnaireOptions,
	QuestionnaireState,
	StepState,
	Subscriber,
	Values,
} from "./types.ts";

/**
 * Create a questionnaire runtime engine from a definition.
 *
 * @example
 * ```ts
 * import { createQuestionnaire } from "@marianmeres/questionnaire";
 *
 * const q = createQuestionnaire(config, { initialValues: saved });
 *
 * const unsubscribe = q.subscribe(({ steps, answers, valid, complete }) => {
 * 	// render...
 * });
 *
 * q.setValue("diet", "yes");
 * q.markTouched("diet"); // typically on blur
 *
 * if (q.get().complete) submit(q.dump()); // only visible + filled answers
 * ```
 *
 * @throws {QuestionnaireConfigError} when the config is invalid (unless
 * `options.assertValidConfig` is `false`).
 */
export function createQuestionnaire(
	config: QuestionnaireConfig,
	options: QuestionnaireOptions = {},
): Questionnaire {
	if (options.assertValidConfig !== false) {
		const issues = validateConfig(config);
		if (issues.length) throw new QuestionnaireConfigError(issues);
	}

	// Defensive clone — definitions are JSON-serializable by design, and the
	// engine must not be affected by later external mutations of the config.
	const _config: QuestionnaireConfig = structuredClone(config);

	// Field names are arbitrary strings (`__proto__`, `constructor`, ... are
	// legal), so every internal record is `null`-prototype.
	const _blank = <T>(...sources: Record<string, T>[]): Record<string, T> =>
		Object.assign(Object.create(null), ...sources);

	// name -> config lookup (also: the authority on known field names)
	const _fields = new Map<string, { field: FieldConfig; stepId: string }>();
	const _defaults: Values = _blank();
	for (const step of _config.steps) {
		for (const field of step.fields) {
			_fields.set(field.name, { field, stepId: step.id });
			if (field.default !== undefined) _defaults[field.name] = field.default;
		}
	}

	const _pickKnown = (values: Values | undefined): Values => {
		const out: Values = _blank();
		for (const [k, v] of Object.entries(values ?? {})) {
			if (_fields.has(k)) out[k] = v;
		}
		return out;
	};

	// Unknown keys in initialValues are ignored by design (data loaded from
	// persistence may predate the current definition revision).
	const _initial: Values = _blank(_defaults, _pickKnown(options.initialValues));

	let _values: Values = _blank(_initial);
	let _touched = new Set<string>();

	const _assertKnown = (name: string): void => {
		if (!_fields.has(name)) {
			throw new Error(`Unknown field name "${name}"`);
		}
	};

	const _compute = (): QuestionnaireState => {
		const visibility = resolveVisibility(_config, _values);
		const answers = extractAnswers(_config, _values, visibility);

		const fields: Record<string, FieldState> = _blank();
		const steps: StepState[] = [];
		const errors: FieldError[] = [];

		for (const step of _config.steps) {
			const stepVisible = visibility.steps[step.id];
			const fieldStates: FieldState[] = [];
			let stepValid = true;
			let stepComplete = true;
			for (const field of step.fields) {
				const value = _values[field.name];
				const visible = visibility.fields[field.name];
				const fieldErrors = visible ? validateFieldValue(field, value) : [];
				const state: FieldState = {
					config: field,
					stepId: step.id,
					value,
					touched: _touched.has(field.name),
					visible,
					filled: isFilled(normalizeValue(field, value)),
					errors: fieldErrors,
					valid: !fieldErrors.length,
				};
				fields[field.name] = state;
				fieldStates.push(state);
				if (visible) {
					if (fieldErrors.length) stepValid = false;
					if (field.required && !state.filled) stepComplete = false;
					errors.push(...fieldErrors);
				}
			}
			steps.push({
				config: step,
				visible: stepVisible,
				fields: fieldStates,
				valid: stepValid,
				complete: stepValid && stepComplete,
			});
		}

		if (options.validate) {
			const res = options.validate(answers);
			if (typeof res === "string") {
				errors.push({ field: null, rule: "custom", message: res });
			} else if (Array.isArray(res)) {
				errors.push(
					...res.map((m) => ({ field: null, rule: "custom", message: m })),
				);
			}
		}

		const valid = !errors.length;
		return {
			config: _config,
			steps,
			fields,
			values: _blank(_values),
			answers,
			errors,
			valid,
			complete: valid && steps.every((s) => s.complete),
		};
	};

	let _state = _compute();
	const _subscribers = new Set<Subscriber>();

	const _publish = (): void => {
		_state = _compute();
		for (const cb of _subscribers) cb(_state);
	};

	return {
		get config(): QuestionnaireConfig {
			return _config;
		},
		get: () => _state,
		subscribe(cb: Subscriber): () => void {
			_subscribers.add(cb);
			cb(_state);
			return () => {
				_subscribers.delete(cb);
			};
		},
		setValue(name: string, value: FieldValue): void {
			_assertKnown(name);
			_values[name] = value;
			_publish();
		},
		setValues(values: Values): void {
			for (const name of Object.keys(values)) _assertKnown(name);
			Object.assign(_values, values);
			_publish();
		},
		markTouched(name: string, touched = true): void {
			_assertKnown(name);
			if (touched) _touched.add(name);
			else _touched.delete(name);
			_publish();
		},
		touchAll(): void {
			_touched = new Set(_fields.keys());
			_publish();
		},
		dump(): Values {
			return _blank(_state.answers);
		},
		hydrate(values: Values): void {
			_values = _blank(_defaults, _pickKnown(values));
			_touched = new Set();
			_publish();
		},
		reset(): void {
			_values = _blank(_initial);
			_touched = new Set();
			_publish();
		},
		getField(name: string): FieldState | undefined {
			return _state.fields[name];
		},
	};
}
