import { assert, assertEquals } from "@std/assert";
import { validateConfig } from "../src/mod.ts";
import type { QuestionnaireConfig } from "../src/mod.ts";

const paths = (config: QuestionnaireConfig): string[] =>
	validateConfig(config).map((i) => i.path);

const messages = (config: QuestionnaireConfig): string =>
	validateConfig(config).map((i) => i.message).join("\n");

const minimal = (fields: unknown[] = [{ name: "a", type: "text" }]) =>
	({ steps: [{ id: "s1", fields }] }) as QuestionnaireConfig;

Deno.test("valid config produces no issues", () => {
	const config: QuestionnaireConfig = {
		id: "intake",
		steps: [
			{
				id: "one",
				title: "Step one",
				fields: [
					{
						name: "name",
						type: "text",
						validate: { minLength: 2, maxLength: 50 },
					},
					{
						name: "age",
						type: "number",
						validate: { minimum: 0, maximum: 120 },
					},
					{ name: "dob", type: "date", validate: { minimum: "1900-01-01" } },
					{ name: "smoker", type: "boolean", default: false },
					{
						name: "diet",
						type: "choice",
						default: "no",
						options: [
							{ value: "yes", label: "yes" },
							{ value: "no", label: "no" },
						],
					},
					{
						name: "allergies",
						type: "choices",
						options: [
							{ value: "nuts", label: "nuts" },
							{ value: "dairy", label: "dairy" },
						],
						validate: { minItems: 0, maxItems: 2 },
					},
					{
						name: "diet_detail",
						type: "text",
						showIf: [{
							expression: { key: "diet", operator: "eq", value: "yes" },
							operator: "and",
						}],
					},
				],
			},
		],
	};
	assertEquals(validateConfig(config), []);
});

Deno.test("structural basics", () => {
	assertEquals(
		validateConfig(null as unknown as QuestionnaireConfig)[0].message,
		"Config must be an object",
	);
	assertEquals(paths({ steps: [] } as unknown as QuestionnaireConfig), ["steps"]);
	assertEquals(
		paths({} as QuestionnaireConfig),
		["steps"],
	);
	assert(
		messages({ steps: [{ fields: [] }] } as unknown as QuestionnaireConfig)
			.includes("Step id must be a non-empty string"),
	);
	assert(
		messages({ steps: [{ id: "s" }] } as unknown as QuestionnaireConfig)
			.includes("Step fields must be an array"),
	);
});

Deno.test("duplicate step ids and field names", () => {
	const config = {
		steps: [
			{ id: "s", fields: [{ name: "a", type: "text" }] },
			{ id: "s", fields: [{ name: "a", type: "text" }] },
		],
	} as QuestionnaireConfig;
	const msgs = messages(config);
	assert(msgs.includes('Duplicate step id "s"'));
	assert(msgs.includes('Duplicate field name "a"'));
});

Deno.test("unknown field type", () => {
	assert(
		messages(minimal([{ name: "a", type: "textarea" }]))
			.includes('Unknown field type "textarea"'),
	);
});

Deno.test("options: required for choice/choices, disallowed elsewhere", () => {
	assert(
		messages(minimal([{ name: "a", type: "choice" }]))
			.includes("requires a non-empty options array"),
	);
	assert(
		messages(minimal([{ name: "a", type: "choices", options: [] }]))
			.includes("requires a non-empty options array"),
	);
	assert(
		messages(minimal([
			{ name: "a", type: "text", options: [{ value: "x", label: "x" }] },
		])).includes("Options are only allowed on choice/choices"),
	);
	assert(
		messages(minimal([
			{
				name: "a",
				type: "choice",
				options: [{ value: "x", label: "x" }, { value: "x", label: "y" }],
			},
		])).includes('Duplicate option value "x"'),
	);
	assert(
		messages(minimal([
			{ name: "a", type: "choice", options: [{ value: {}, label: "x" }] },
		])).includes("Option must be an object with a scalar value"),
	);
});

Deno.test("validation rules: applicability and sanity", () => {
	assert(
		messages(minimal([{ name: "a", type: "number", validate: { minLength: 1 } }]))
			.includes('Rule "minLength" is not applicable to field type "number"'),
	);
	assert(
		messages(minimal([{ name: "a", type: "boolean", validate: { pattern: "x" } }]))
			.includes('not applicable to field type "boolean"'),
	);
	assert(
		messages(minimal([{ name: "a", type: "text", validate: { minLength: -1 } }]))
			.includes('Rule "minLength" must be a non-negative integer'),
	);
	assert(
		messages(minimal([{ name: "a", type: "text", validate: { pattern: "(" } }]))
			.includes('Invalid pattern "("'),
	);
	assert(
		messages(minimal([{ name: "a", type: "text", validate: { format: "uuid" } }]))
			.includes('Unknown format "uuid"'),
	);
	assert(
		messages(minimal([{ name: "a", type: "number", validate: { minimum: "1" } }]))
			.includes('Rule "minimum" must be a number for number fields'),
	);
	assert(
		messages(minimal([{ name: "a", type: "date", validate: { minimum: "nope" } }]))
			.includes('Rule "minimum" must be a parsable date string'),
	);
	assert(
		messages(minimal([
			{ name: "a", type: "text", validate: { minLength: 5, maxLength: 2 } },
		])).includes('Rule "minLength" (5) must not exceed "maxLength" (2)'),
	);
	assert(
		messages(minimal([
			{ name: "a", type: "number", validate: { minimum: 10, maximum: 5 } },
		])).includes('Rule "minimum" (10) must not exceed "maximum" (5)'),
	);
});

Deno.test("default value must conform to the field definition", () => {
	assert(
		messages(minimal([{ name: "a", type: "number", default: "42" }]))
			.includes('Default value violates "type"'),
	);
	assert(
		messages(minimal([
			{
				name: "a",
				type: "choice",
				default: "z",
				options: [{ value: "x", label: "x" }],
			},
		])).includes('Default value violates "options"'),
	);
	assert(
		messages(minimal([
			{ name: "a", type: "text", default: "ab", validate: { minLength: 3 } },
		])).includes('Default value violates "minLength"'),
	);
});

Deno.test("showIf: structure, references, operators", () => {
	assert(
		messages(minimal([{ name: "a", type: "text", showIf: {} }]))
			.includes("Condition must be an array"),
	);
	// empty conditions are legal — condition-builder emits them (skipped at eval)
	assertEquals(validateConfig(minimal([{ name: "a", type: "text", showIf: [] }])), []);
	assert(
		messages(minimal([{ name: "a", type: "text", showIf: [{ operator: "and" }] }]))
			.includes('exactly one of "expression" or "condition"'),
	);
	assert(
		messages(minimal([
			{ name: "a", type: "text" },
			{
				name: "b",
				type: "text",
				showIf: [{
					expression: { key: "nope", operator: "eq", value: 1 },
					operator: "and",
				}],
			},
		])).includes('references unknown field "nope"'),
	);
	assert(
		messages(minimal([
			{ name: "a", type: "text" },
			{
				name: "b",
				type: "text",
				showIf: [{
					expression: { key: "a", operator: "ltree", value: 1 },
					operator: "and",
				}],
			},
		])).includes('Unsupported expression operator "ltree"'),
	);
	assert(
		messages(minimal([
			{ name: "a", type: "text" },
			{
				name: "b",
				type: "text",
				showIf: [{
					expression: { key: "a", operator: "eq", value: 1 },
					operator: "xor",
				}],
			},
		])).includes('Unknown join operator "xor"'),
	);
	assert(
		messages(minimal([
			{ name: "a", type: "text" },
			{
				name: "b",
				type: "text",
				showIf: [{
					expression: { key: "a", operator: "is", value: "banana" },
					operator: "and",
				}],
			},
		])).includes('"is" comparison value must be null, true or false'),
	);
	// a broken match regex would otherwise throw only at evaluation time
	assert(
		messages(minimal([
			{ name: "a", type: "text" },
			{
				name: "b",
				type: "text",
				showIf: [{
					expression: { key: "a", operator: "match", value: "(" },
					operator: "and",
				}],
			},
		])).includes('"match" value is not a valid regular expression'),
	);
	// forward references are legal — validated against ALL field names
	assertEquals(
		validateConfig(minimal([
			{
				name: "a",
				type: "text",
				showIf: [{
					expression: { key: "later", operator: "is", value: null },
					operator: "and",
				}],
			},
			{ name: "later", type: "text" },
		])),
		[],
	);
});

Deno.test("circular showIf dependencies are detected", () => {
	// self-reference
	assert(
		messages(minimal([
			{
				name: "a",
				type: "text",
				showIf: [{
					expression: { key: "a", operator: "eq", value: 1 },
					operator: "and",
				}],
			},
		])).includes("Circular showIf dependency"),
	);
	// 2-cycle
	assert(
		messages(minimal([
			{
				name: "a",
				type: "text",
				showIf: [{
					expression: { key: "b", operator: "eq", value: 1 },
					operator: "and",
				}],
			},
			{
				name: "b",
				type: "text",
				showIf: [{
					expression: { key: "a", operator: "eq", value: 1 },
					operator: "and",
				}],
			},
		])).includes("Circular showIf dependency"),
	);
	// cycle through a STEP condition: step's showIf references a field inside it
	const viaStep = {
		steps: [
			{ id: "s1", fields: [{ name: "a", type: "text" }] },
			{
				id: "s2",
				showIf: [{
					expression: { key: "b", operator: "is", value: null },
					operator: "and",
				}],
				fields: [{ name: "b", type: "text" }],
			},
		],
	} as QuestionnaireConfig;
	assert(messages(viaStep).includes("Circular showIf dependency"));
	// acyclic chain is fine
	assertEquals(
		validateConfig(minimal([
			{ name: "a", type: "text" },
			{
				name: "b",
				type: "text",
				showIf: [{
					expression: { key: "a", operator: "eq", value: "x" },
					operator: "and",
				}],
			},
			{
				name: "c",
				type: "text",
				showIf: [{
					expression: { key: "b", operator: "eq", value: "y" },
					operator: "and",
				}],
			},
		])),
		[],
	);
});
