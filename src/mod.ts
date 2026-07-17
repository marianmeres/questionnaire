/**
 * # @marianmeres/questionnaire
 *
 * Low-level, framework-agnostic primitive for building multi-step forms
 * ("questionnaires") from serializable definitions. Not a form builder —
 * the layer a form builder would sit on top of:
 *
 * - **Definition format** — plain JSON: `steps[]` → `fields[]` with semantic
 *   types, JSON-Schema-shaped validation rules and conditional visibility in
 *   the `@marianmeres/condition-builder` dump format.
 * - **Stateless helpers** — pure `(config, values)` functions: validate a
 *   definition, resolve visibility, validate answers (e.g. server-side),
 *   extract the submittable answers.
 * - **Runtime engine** — a reactive (Svelte store contract) state container:
 *   values, touched, errors, visibility, per-step `complete` gating.
 *
 * @example
 * ```ts
 * import { createQuestionnaire } from "@marianmeres/questionnaire";
 *
 * const q = createQuestionnaire({
 * 	steps: [{
 * 		id: "lifestyle",
 * 		fields: [
 * 			{
 * 				name: "diet",
 * 				type: "choice",
 * 				title: "Any diet or dietary restrictions?",
 * 				options: [
 * 					{ value: "yes", label: "yes" },
 * 					{ value: "no", label: "no" },
 * 				],
 * 			},
 * 			{
 * 				name: "diet_detail",
 * 				type: "text",
 * 				title: "Please specify",
 * 				showIf: [{
 * 					expression: { key: "diet", operator: "eq", value: "yes" },
 * 					operator: "and",
 * 				}],
 * 			},
 * 		],
 * 	}],
 * });
 *
 * q.setValue("diet", "yes");
 * q.get().fields.diet_detail.visible; // true
 * q.setValue("diet_detail", "vegan");
 * q.dump(); // { diet: "yes", diet_detail: "vegan" }
 * ```
 *
 * @module
 */

export * from "./types.ts";
export {
	evaluateCondition,
	evaluateExpression,
	SUPPORTED_OPERATORS,
} from "./condition.ts";
export {
	extractAnswers,
	FIELD_TYPES,
	isFilled,
	normalizeValue,
	QuestionnaireConfigError,
	resolveVisibility,
	validateAnswers,
	validateConfig,
	validateFieldValue,
} from "./validate.ts";
export { createQuestionnaire } from "./questionnaire.ts";
