import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { createQuestionnaire, QuestionnaireConfigError } from "../src/mod.ts";
import type { QuestionnaireConfig, QuestionnaireState } from "../src/mod.ts";

const showIfEq = (key: string, value: unknown) => [
	{ expression: { key, operator: "eq", value }, operator: "and" as const },
];

/** Mirrors the counseling-intake screenshot use case. */
const CONFIG: QuestionnaireConfig = {
	id: "intake",
	title: "Counseling questionnaire",
	steps: [
		{
			id: "about",
			fields: [
				{
					name: "name",
					type: "text",
					required: true,
					validate: { minLength: 2 },
				},
				{ name: "age", type: "number", validate: { minimum: 1, maximum: 120 } },
			],
		},
		{
			id: "lifestyle",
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
				{ name: "smoker", type: "boolean", default: false },
			],
		},
		{
			id: "smoking",
			showIf: showIfEq("smoker", true),
			fields: [{ name: "cigarettes_per_day", type: "number", required: true }],
		},
	],
};

Deno.test("invalid config throws QuestionnaireConfigError (opt-out possible)", () => {
	const bad = { steps: [{ id: "s", fields: [{ name: "a", type: "nope" }] }] };
	const e = assertThrows(
		() => createQuestionnaire(bad as unknown as QuestionnaireConfig),
		QuestionnaireConfigError,
		"Invalid questionnaire config",
	);
	assertEquals(e.issues.length, 1);
	// opt-out for pre-validated configs — but unknown types are then the caller's problem
	assert(
		createQuestionnaire(bad as unknown as QuestionnaireConfig, {
			assertValidConfig: false,
		}),
	);
});

Deno.test("initial state: defaults + initialValues (unknown keys ignored)", () => {
	const q = createQuestionnaire(CONFIG, {
		initialValues: { name: "John", ghost: "ignored" },
	});
	const s = q.get();
	assertEquals(s.values.name, "John");
	assertEquals(s.values.smoker, false); // from field default
	assertEquals(s.values.ghost, undefined);
	assertEquals(s.answers, { name: "John", smoker: false });
	assertFalse(s.fields.diet_detail.visible);
	assertFalse(s.steps[2].visible);
});

Deno.test("config is defensively cloned", () => {
	const config = structuredClone(CONFIG);
	const q = createQuestionnaire(config);
	config.steps[0].fields[0].required = false;
	config.steps[0].fields.push({ name: "sneaky", type: "text" });
	assert(q.get().fields.name.config.required);
	assertThrows(() => q.setValue("sneaky", "x"), Error, "Unknown field");
});

Deno.test("subscribe: immediate call, notifications, unsubscribe", () => {
	const q = createQuestionnaire(CONFIG);
	const seen: QuestionnaireState[] = [];
	const off = q.subscribe((s) => seen.push(s));
	assertEquals(seen.length, 1); // svelte store contract: immediate
	q.setValue("name", "Jo");
	assertEquals(seen.length, 2);
	assertEquals(seen[1].values.name, "Jo");
	off();
	q.setValue("name", "Joe");
	assertEquals(seen.length, 2);
});

Deno.test("setValue: unknown field name throws; setValues notifies once", () => {
	const q = createQuestionnaire(CONFIG);
	assertThrows(() => q.setValue("nope", 1), Error, 'Unknown field name "nope"');
	let n = 0;
	q.subscribe(() => n++);
	q.setValues({ name: "John", age: 44 });
	assertEquals(n, 2); // 1 immediate + 1 for the batch
	assertThrows(() => q.setValues({ name: "x", nope: 1 }), Error, "Unknown field");
});

Deno.test("touched: markTouched / touchAll / cleared by reset+hydrate", () => {
	const q = createQuestionnaire(CONFIG);
	assertFalse(q.get().fields.name.touched);
	q.markTouched("name");
	assert(q.get().fields.name.touched);
	q.markTouched("name", false);
	assertFalse(q.get().fields.name.touched);
	q.touchAll();
	assert(Object.values(q.get().fields).every((f) => f.touched));
	q.reset();
	assertFalse(Object.values(q.get().fields).some((f) => f.touched));
	q.touchAll();
	q.hydrate({ name: "X" });
	assertFalse(Object.values(q.get().fields).some((f) => f.touched));
});

Deno.test("conditional visibility: preserve value in state, exclude from answers", () => {
	const q = createQuestionnaire(CONFIG);
	q.setValue("diet", "yes");
	assert(q.get().fields.diet_detail.visible);
	q.setValue("diet_detail", "vegan");
	assertEquals(q.dump().diet_detail, "vegan");

	// flip back — hidden: value preserved, answer gone, not validated
	q.setValue("diet", "no");
	const s = q.get();
	assertFalse(s.fields.diet_detail.visible);
	assertEquals(s.values.diet_detail, "vegan"); // preserved raw
	assertEquals(s.answers.diet_detail, undefined); // excluded
	assertEquals(s.fields.diet_detail.errors, []); // required, but hidden → not validated

	// flip forth — the value "reappears"
	q.setValue("diet", "yes");
	assertEquals(q.dump().diet_detail, "vegan");
});

Deno.test("conditional step: visibility + step fields excluded", () => {
	const q = createQuestionnaire(CONFIG);
	assertFalse(q.get().steps[2].visible);
	q.setValue("cigarettes_per_day", 10); // settable while hidden
	assertEquals(q.dump().cigarettes_per_day, undefined);
	q.setValue("smoker", true);
	assert(q.get().steps[2].visible);
	assertEquals(q.dump().cigarettes_per_day, 10);
});

Deno.test("step valid/complete semantics", () => {
	const q = createQuestionnaire(CONFIG);
	let about = q.get().steps[0];
	// empty required field IS a validation error (UIs hide it until touched)
	assertFalse(about.valid);
	assertFalse(about.complete);
	assertEquals(about.fields[0].errors[0].rule, "required");
	assertFalse(about.fields[0].touched); // ...which is why touched exists

	q.setValue("name", "J"); // violates minLength
	about = q.get().steps[0];
	assertFalse(about.valid);
	assertFalse(about.complete);
	assertEquals(about.fields[0].errors[0].rule, "minLength");

	q.setValue("name", "John");
	about = q.get().steps[0];
	assert(about.valid);
	assert(about.complete); // age is optional

	// hidden step is vacuously valid + complete (required field inside!)
	assert(q.get().steps[2].valid);
	assert(q.get().steps[2].complete);
});

Deno.test("whitespace-only text: not filled, raw value preserved, trimmed answer", () => {
	const q = createQuestionnaire(CONFIG);
	q.setValue("name", "   ");
	let name = q.get().fields.name;
	// practically unanswered: required fires, step not complete
	assertFalse(name.filled);
	assertEquals(name.errors[0].rule, "required");
	assertFalse(q.get().steps[0].complete);
	// ...but the raw value is kept in state, so typing a trailing space works
	assertEquals(name.value, "   ");
	assertFalse("name" in q.dump()); // and never leaks into submitted answers

	// a padded real answer: trimmed on the way out, raw preserved in state
	q.setValue("name", "  John  ");
	name = q.get().fields.name;
	assert(name.filled);
	assertEquals(name.value, "  John  "); // raw preserved
	assertEquals(q.dump().name, "John"); // trimmed answer
});

Deno.test("questionnaire valid/complete + custom validator escape hatch", () => {
	const q = createQuestionnaire(CONFIG, {
		validate: (answers) =>
			answers.age !== undefined && (answers.age as number) > 100
				? "Age looks suspicious"
				: true,
	});
	assertFalse(q.get().complete); // name required
	q.setValue("name", "John");
	assert(q.get().valid);
	assert(q.get().complete);

	q.setValue("age", 120);
	const s = q.get();
	assertFalse(s.valid);
	assertFalse(s.complete);
	assertEquals(s.errors, [
		{ field: null, rule: "custom", message: "Age looks suspicious" },
	]);
});

Deno.test("dump: fresh copy, 'only filled answers are submitted'", () => {
	const q = createQuestionnaire(CONFIG, { initialValues: { name: "John" } });
	q.setValue("age", 0); // filled (0 is an answer) — though invalid per minimum:1
	q.setValue("diet", "");
	const dump = q.dump();
	assertEquals(dump, { name: "John", age: 0, smoker: false });
	dump.name = "mutated";
	assertEquals(q.get().answers.name, "John");
});

Deno.test("hydrate: defaults + given values, unknown ignored", () => {
	const q = createQuestionnaire(CONFIG, { initialValues: { name: "Initial" } });
	q.setValue("age", 33);
	q.hydrate({ name: "Loaded", ghost: 1 });
	const s = q.get();
	assertEquals(s.values.name, "Loaded");
	assertEquals(s.values.age, undefined); // hydrate REPLACES, not merges
	assertEquals(s.values.smoker, false); // defaults re-applied
});

Deno.test("reset: back to defaults + initialValues", () => {
	const q = createQuestionnaire(CONFIG, { initialValues: { name: "Initial" } });
	q.setValue("name", "Changed");
	q.setValue("smoker", true);
	q.reset();
	const s = q.get();
	assertEquals(s.values.name, "Initial");
	assertEquals(s.values.smoker, false);
});

Deno.test("getField convenience", () => {
	const q = createQuestionnaire(CONFIG);
	assertEquals(q.getField("name")?.config.type, "text");
	assertEquals(q.getField("nope"), undefined);
});

Deno.test("field names colliding with Object.prototype members are safe", () => {
	const q = createQuestionnaire({
		steps: [{
			id: "s",
			fields: [
				{ name: "constructor", type: "text" },
				{ name: "toString", type: "text", required: true },
			],
		}],
	});
	let s = q.get();
	// pristine: nothing inherited leaks in — only the genuine required error
	assertEquals(Object.keys(s.answers), []);
	assertFalse(s.fields["constructor"].filled);
	assertEquals(s.fields["constructor"].errors, []);
	assertEquals(s.errors, [
		{ field: "toString", rule: "required", message: "Required" },
	]);

	q.setValue("constructor", "hi");
	q.setValue("toString", "there");
	s = q.get();
	assert(s.valid && s.complete);
	assertEquals(q.dump()["constructor"], "hi");
	assertEquals(q.dump()["toString"], "there");
});

Deno.test("answers keep definition order regardless of fill order", () => {
	const q = createQuestionnaire(CONFIG);
	q.setValues({ age: 30, name: "John" });
	assertEquals(Object.keys(q.dump()), ["name", "age", "smoker"]);
});
