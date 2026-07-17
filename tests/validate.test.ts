import { assert, assertEquals, assertFalse } from "@std/assert";
import {
	extractAnswers,
	isFilled,
	normalizeValue,
	resolveVisibility,
	validateAnswers,
	validateFieldValue,
} from "../src/mod.ts";
import type { FieldConfig, QuestionnaireConfig } from "../src/mod.ts";

const rules = (errors: { rule: string }[]): string[] => errors.map((e) => e.rule);

Deno.test("isFilled: false and 0 ARE answers; '', [], null, undefined are not", () => {
	assertFalse(isFilled(undefined));
	assertFalse(isFilled(null));
	assertFalse(isFilled(""));
	assertFalse(isFilled([]));
	assert(isFilled(false));
	assert(isFilled(0));
	assert(isFilled("no"));
	assert(isFilled(["a"]));
});

Deno.test("validateFieldValue: required only fires on unfilled", () => {
	const f: FieldConfig = { name: "x", type: "text", required: true };
	assertEquals(rules(validateFieldValue(f, undefined)), ["required"]);
	assertEquals(rules(validateFieldValue(f, "")), ["required"]);
	assertEquals(validateFieldValue(f, "hi"), []);
	// optional empty → no errors at all, even with rules present
	const opt: FieldConfig = { name: "x", type: "text", validate: { minLength: 5 } };
	assertEquals(validateFieldValue(opt, ""), []);
	assertEquals(validateFieldValue(opt, undefined), []);
});

Deno.test("validateFieldValue: required boolean is satisfied by false", () => {
	const f: FieldConfig = { name: "x", type: "boolean", required: true };
	assertEquals(validateFieldValue(f, false), []);
	assertEquals(rules(validateFieldValue(f, undefined)), ["required"]);
});

Deno.test("validateFieldValue: type checks short-circuit rules", () => {
	assertEquals(
		rules(validateFieldValue({ name: "x", type: "number" }, "42")),
		["type"],
	);
	assertEquals(
		rules(validateFieldValue({ name: "x", type: "number" }, NaN)),
		["type"],
	);
	assertEquals(
		rules(validateFieldValue({ name: "x", type: "boolean" }, "true")),
		["type"],
	);
	assertEquals(
		rules(validateFieldValue({ name: "x", type: "date" }, "not-a-date")),
		["type"],
	);
	assertEquals(
		rules(validateFieldValue(
			{ name: "x", type: "text", validate: { minLength: 99 } },
			42 as unknown as string,
		)),
		["type"], // minLength NOT piled on top
	);
});

Deno.test("validateFieldValue: text rules", () => {
	const f: FieldConfig = {
		name: "x",
		type: "text",
		validate: { minLength: 3, maxLength: 5, pattern: "^[a-z]+$" },
	};
	assertEquals(validateFieldValue(f, "abc"), []);
	assertEquals(rules(validateFieldValue(f, "ab")), ["minLength"]);
	assertEquals(rules(validateFieldValue(f, "abcdef")), ["maxLength"]);
	assertEquals(rules(validateFieldValue(f, "ABC")), ["pattern"]);
	// pattern is unanchored (JSON Schema semantics)
	assertEquals(
		validateFieldValue(
			{ name: "x", type: "text", validate: { pattern: "b" } },
			"abc",
		),
		[],
	);
});

Deno.test("normalizeValue: trims text, leaves other types verbatim", () => {
	assertEquals(normalizeValue({ name: "x", type: "text" }, "  hi  "), "hi");
	assertEquals(normalizeValue({ name: "x", type: "text" }, "   "), "");
	// non-text is untouched: choice values must match `options` verbatim
	assertEquals(normalizeValue({ name: "x", type: "choice" }, " yes "), " yes ");
	assertEquals(normalizeValue({ name: "x", type: "number" }, 42), 42);
	// non-string values pass through
	assertEquals(normalizeValue({ name: "x", type: "text" }, undefined), undefined);
	assertEquals(normalizeValue({ name: "x", type: "text" }, null), null);
});

Deno.test("validateFieldValue: text is trimmed before validating", () => {
	// whitespace-only does NOT satisfy required
	const req: FieldConfig = { name: "x", type: "text", required: true };
	assertEquals(rules(validateFieldValue(req, "   ")), ["required"]);
	assertEquals(validateFieldValue(req, "  hi  "), []);
	// string rules measure the trimmed value, not the raw one
	const f: FieldConfig = {
		name: "x",
		type: "text",
		validate: { minLength: 3, pattern: "^[a-z]+$" },
	};
	assertEquals(rules(validateFieldValue(f, "  a  ")), ["minLength"]); // "a" is 1 char
	assertEquals(validateFieldValue(f, "  abc  "), []); // pattern sees "abc", not " abc "
});

Deno.test("extractAnswers: submitted text answers are trimmed", () => {
	const config: QuestionnaireConfig = {
		steps: [{
			id: "s",
			fields: [
				{ name: "name", type: "text" },
				{ name: "blank", type: "text" },
			],
		}],
	};
	const answers = extractAnswers(config, { name: "  John  ", blank: "   " });
	assertEquals(answers.name, "John"); // padding does not leak into the answer
	assertFalse("blank" in answers); // whitespace-only is not a submitted answer
});

Deno.test("validateFieldValue: formats", () => {
	const email: FieldConfig = { name: "x", type: "text", validate: { format: "email" } };
	assertEquals(validateFieldValue(email, "a@b.co"), []);
	assertEquals(rules(validateFieldValue(email, "nope")), ["format"]);
	const url: FieldConfig = { name: "x", type: "text", validate: { format: "url" } };
	assertEquals(validateFieldValue(url, "https://example.com"), []);
	assertEquals(rules(validateFieldValue(url, "not a url")), ["format"]);
});

Deno.test("validateFieldValue: number bounds (inclusive)", () => {
	const f: FieldConfig = {
		name: "x",
		type: "number",
		validate: { minimum: 18, maximum: 99 },
	};
	assertEquals(validateFieldValue(f, 18), []);
	assertEquals(validateFieldValue(f, 99), []);
	assertEquals(rules(validateFieldValue(f, 17)), ["minimum"]);
	assertEquals(rules(validateFieldValue(f, 100)), ["maximum"]);
	// 0 is filled and validated
	assertEquals(rules(validateFieldValue(f, 0)), ["minimum"]);
});

Deno.test("validateFieldValue: date type + date bounds", () => {
	const f: FieldConfig = {
		name: "x",
		type: "date",
		validate: { minimum: "2020-01-01", maximum: "2025-12-31" },
	};
	assertEquals(validateFieldValue(f, "2023-06-15"), []);
	assertEquals(rules(validateFieldValue(f, "2019-12-31")), ["minimum"]);
	assertEquals(rules(validateFieldValue(f, "2026-01-01")), ["maximum"]);
	// bounds are inclusive — exact boundary values pass
	assertEquals(validateFieldValue(f, "2020-01-01"), []);
	assertEquals(validateFieldValue(f, "2025-12-31"), []);
});

Deno.test("validateFieldValue: choice/choices membership + items bounds", () => {
	const choice: FieldConfig = {
		name: "x",
		type: "choice",
		options: [{ value: "a", label: "A" }, { value: "b", label: "B" }],
	};
	assertEquals(validateFieldValue(choice, "a"), []);
	assertEquals(rules(validateFieldValue(choice, "z")), ["options"]);
	// strict membership — no string coercion here ("1" is not 1)
	const numChoice: FieldConfig = {
		name: "x",
		type: "choice",
		options: [{ value: 1, label: "One" }],
	};
	assertEquals(rules(validateFieldValue(numChoice, "1")), ["options"]);
	assertEquals(validateFieldValue(numChoice, 1), []);

	const choices: FieldConfig = {
		name: "x",
		type: "choices",
		options: [
			{ value: "a", label: "A" },
			{ value: "b", label: "B" },
			{ value: "c", label: "C" },
		],
		validate: { minItems: 2, maxItems: 3 },
	};
	assertEquals(rules(validateFieldValue(choices, "a" as unknown as string[])), [
		"type",
	]);
	assertEquals(rules(validateFieldValue(choices, ["a", "z"])), ["options"]);
	assertEquals(rules(validateFieldValue(choices, ["a"])), ["minItems"]);
	assertEquals(validateFieldValue(choices, ["a", "b"]), []);
});

// --- visibility / answers ----------------------------------------------------

const showIfEq = (key: string, value: unknown) => [
	{ expression: { key, operator: "eq", value }, operator: "and" as const },
];

/** diet → diet_detail; smoker → step "smoking"; chain: a → b → c */
const CONFIG: QuestionnaireConfig = {
	steps: [
		{
			id: "one",
			fields: [
				{
					name: "diet",
					type: "choice",
					options: [{ value: "yes", label: "y" }, { value: "no", label: "n" }],
				},
				{
					name: "diet_detail",
					type: "text",
					required: true,
					showIf: showIfEq("diet", "yes"),
				},
				{ name: "smoker", type: "boolean" },
			],
		},
		{
			id: "smoking",
			showIf: showIfEq("smoker", true),
			fields: [{ name: "cigarettes_per_day", type: "number" }],
		},
	],
};

Deno.test("resolveVisibility: field and step conditions", () => {
	let v = resolveVisibility(CONFIG, {});
	assertFalse(v.fields.diet_detail);
	assertFalse(v.steps.smoking);
	assertFalse(v.fields.cigarettes_per_day); // hidden via its step

	v = resolveVisibility(CONFIG, { diet: "yes", smoker: true });
	assert(v.fields.diet_detail);
	assert(v.steps.smoking);
	assert(v.fields.cigarettes_per_day);
});

Deno.test("resolveVisibility: cascade — hiding A collapses the whole chain", () => {
	const chain: QuestionnaireConfig = {
		steps: [{
			id: "s",
			fields: [
				{
					name: "a",
					type: "choice",
					options: [{ value: "y", label: "y" }, { value: "n", label: "n" }],
				},
				{ name: "b", type: "text", showIf: showIfEq("a", "y") },
				// c depends on b's VALUE — must not survive b being hidden
				{ name: "c", type: "text", showIf: showIfEq("b", "x") },
			],
		}],
	};
	let v = resolveVisibility(chain, { a: "y", b: "x" });
	assert(v.fields.b);
	assert(v.fields.c);
	// flip a → b hides; b's preserved value "x" must NOT keep c visible
	v = resolveVisibility(chain, { a: "n", b: "x" });
	assertFalse(v.fields.b);
	assertFalse(v.fields.c);
});

Deno.test("resolveVisibility: conditions do not see unfilled values", () => {
	const cfg: QuestionnaireConfig = {
		steps: [{
			id: "s",
			fields: [
				{ name: "a", type: "text" },
				// visible only while `a` is unanswered
				{
					name: "b",
					type: "text",
					showIf: [{
						expression: { key: "a", operator: "is", value: null },
						operator: "and",
					}],
				},
			],
		}],
	};
	assert(resolveVisibility(cfg, {}).fields.b);
	assert(resolveVisibility(cfg, { a: "" }).fields.b); // "" is unfilled
	assertFalse(resolveVisibility(cfg, { a: "hi" }).fields.b);
});

Deno.test("extractAnswers: visible + filled only, in definition order", () => {
	const answers = extractAnswers(CONFIG, {
		diet: "no",
		diet_detail: "vegan", // hidden (diet != yes) → excluded despite being filled
		smoker: false, // false IS an answer → included
		cigarettes_per_day: 10, // step hidden → excluded
	});
	assertEquals(answers, { diet: "no", smoker: false });
	assertEquals(Object.keys(answers), ["diet", "smoker"]);
});

Deno.test("validateAnswers: hidden fields are not validated", () => {
	// diet_detail is required, but hidden while diet != yes
	assertEquals(validateAnswers(CONFIG, { diet: "no" }), []);
	const errors = validateAnswers(CONFIG, { diet: "yes" });
	assertEquals(errors.length, 1);
	assertEquals(errors[0], {
		field: "diet_detail",
		rule: "required",
		message: "Required",
	});
});

Deno.test("validateAnswers: custom questionnaire-level validator", () => {
	const errors = validateAnswers(CONFIG, { diet: "no" }, {
		validate: (answers) => (answers.smoker === undefined ? "Smoker is a must" : true),
	});
	assertEquals(errors, [{ field: null, rule: "custom", message: "Smoker is a must" }]);
	assertEquals(
		validateAnswers(CONFIG, { diet: "no", smoker: false }, {
			validate: () => ["e1", "e2"],
		}).length,
		2,
	);
});
