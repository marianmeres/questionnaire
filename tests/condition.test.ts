import { assert, assertFalse, assertThrows } from "@std/assert";
import { evaluateCondition, evaluateExpression } from "../src/mod.ts";
import type { ConditionDump, ConditionJoinOperator } from "../src/mod.ts";

/** Shorthand: one expression item. `join` is the operator joining to the NEXT item. */
const expr = (
	key: string,
	operator: string,
	value: unknown,
	join: ConditionJoinOperator = "and",
): ConditionDump[number] => ({ expression: { key, operator, value }, operator: join });

const ev = (op: string, actual: unknown, value: unknown): boolean =>
	evaluateExpression({ key: "x", operator: op, value }, { x: actual });

Deno.test("empty or nullish condition is vacuously true", () => {
	assert(evaluateCondition(undefined, {}));
	assert(evaluateCondition(null, {}));
	assert(evaluateCondition([], {}));
});

Deno.test("eq: string-coerced scalar equality", () => {
	assert(ev("eq", "yes", "yes"));
	assertFalse(ev("eq", "no", "yes"));
	// condition-parser produces string values — coercion expected
	assert(ev("eq", 5, "5"));
	assert(ev("eq", true, "true"));
	assert(ev("eq", false, "false"));
	assertFalse(ev("eq", 5, "6"));
});

Deno.test("eq: null/undefined never equal anything (use `is`)", () => {
	assertFalse(ev("eq", undefined, "yes"));
	assertFalse(ev("eq", null, "yes"));
	assertFalse(ev("eq", null, null));
	assertFalse(ev("eq", undefined, "undefined"));
	// missing key altogether
	assertFalse(evaluateExpression({ key: "nope", operator: "eq", value: "x" }, {}));
});

Deno.test("neq is the pure complement of eq", () => {
	assert(ev("neq", "no", "yes"));
	assertFalse(ev("neq", "yes", "yes"));
	// unanswered field is "not equal" — documented complement semantics
	assert(ev("neq", undefined, "yes"));
	assert(ev("neq", null, "yes"));
});

Deno.test("gt/gte/lt/lte: numeric coercion, NaN yields false", () => {
	assert(ev("gt", 5, 3));
	assert(ev("gt", "5", "3"));
	assertFalse(ev("gt", 3, 5));
	assert(ev("gte", 5, 5));
	assert(ev("lt", 3, 5));
	assert(ev("lte", 5, "5"));
	assertFalse(ev("gt", undefined, 3));
	assertFalse(ev("lt", undefined, 3));
	assertFalse(ev("gt", "abc", 3));
	assertFalse(ev("lte", "", 3)); // empty string is NOT 0
});

Deno.test("in/nin: array value, comma-string value, array actual (any-of)", () => {
	assert(ev("in", "b", ["a", "b"]));
	assertFalse(ev("in", "c", ["a", "b"]));
	assert(ev("in", "b", "a, b")); // comma string, trimmed
	assert(ev("in", 2, "1,2,3")); // coerced
	assertFalse(ev("in", undefined, ["a", "b"]));
	// multi-choice actual: true when ANY element is in the list
	assert(ev("in", ["x", "b"], ["a", "b"]));
	assertFalse(ev("in", ["x", "y"], ["a", "b"]));
	assert(ev("nin", "c", ["a", "b"]));
	assert(ev("nin", undefined, ["a", "b"]));
	assertFalse(ev("nin", "a", ["a", "b"]));
});

Deno.test("contains/ncontains: array membership or ci substring", () => {
	assert(ev("contains", ["nuts", "other"], "other"));
	assertFalse(ev("contains", ["nuts"], "other"));
	assert(ev("contains", "Hello World", "world"));
	assertFalse(ev("contains", "Hello", "world"));
	assertFalse(ev("contains", 42, "2") === true); // number actual → false
	assertFalse(ev("contains", undefined, "x"));
	assert(ev("ncontains", ["nuts"], "other"));
	assert(ev("ncontains", undefined, "x"));
});

Deno.test("like/nlike: SQL ilike semantics (%, _, anchored, ci)", () => {
	assert(ev("like", "vegan", "veg%"));
	assert(ev("like", "VEGAN", "veg%"));
	assert(ev("like", "vegan", "%gan"));
	assert(ev("like", "vegan", "v_gan"));
	assertFalse(ev("like", "vegan", "veg")); // no wildcard → exact (ci) match
	assert(ev("like", "Veg", "veg"));
	assertFalse(ev("like", undefined, "%"));
	assert(ev("nlike", "carnivore", "veg%"));
	assert(ev("nlike", undefined, "%"));
	// regex specials in the pattern are literal
	assert(ev("like", "a.b", "a.b"));
	assertFalse(ev("like", "aXb", "a.b"));
});

Deno.test("match/nmatch: case-insensitive regex", () => {
	assert(ev("match", "vegan", "^veg"));
	assert(ev("match", "VEGAN", "^veg"));
	assertFalse(ev("match", "carnivore", "^veg"));
	assertFalse(ev("match", undefined, ".*"));
	assert(ev("nmatch", "carnivore", "^veg"));
	assert(ev("nmatch", undefined, ".*"));
});

Deno.test("is/nis: null | true | false (and string forms)", () => {
	assert(ev("is", undefined, null));
	assert(ev("is", null, "null"));
	assertFalse(ev("is", "", null)); // "" is not null (it is just unfilled)
	assert(ev("is", true, "true"));
	assert(ev("is", false, false));
	assertFalse(ev("is", "true", true)); // strict boolean check on the actual
	assert(ev("nis", "answered", null));
	assertFalse(ev("nis", undefined, null));
	assertThrows(() => ev("is", 1, "banana"), TypeError);
});

Deno.test("unsupported operator throws", () => {
	assertThrows(() => ev("ltree", "a", "b"), TypeError, "ltree");
});

Deno.test("items join left-associatively via the PREVIOUS item's operator", () => {
	// a or b and c === (a or b) and c — NOT a or (b and c)
	const dump: ConditionDump = [
		expr("a", "eq", "1", "or"),
		expr("b", "eq", "1", "and"),
		expr("c", "eq", "1"),
	];
	// left-assoc: (true or false) and false = false; right-assoc would be true
	assertFalse(evaluateCondition(dump, { a: "1", b: "0", c: "0" }));
	assert(evaluateCondition(dump, { a: "0", b: "1", c: "1" }));
	assert(evaluateCondition(dump, { a: "1", b: "0", c: "1" }));
});

Deno.test("andNot / orNot join operators", () => {
	// a andNot b
	const dump: ConditionDump = [
		expr("a", "eq", "1", "andNot"),
		expr("b", "eq", "1"),
	];
	assert(evaluateCondition(dump, { a: "1", b: "0" }));
	assertFalse(evaluateCondition(dump, { a: "1", b: "1" }));
	// a orNot b
	const dump2: ConditionDump = [
		expr("a", "eq", "1", "orNot"),
		expr("b", "eq", "1"),
	];
	assert(evaluateCondition(dump2, { a: "0", b: "0" }));
	assert(evaluateCondition(dump2, { a: "1", b: "1" }));
	assertFalse(evaluateCondition(dump2, { a: "0", b: "1" }));
});

Deno.test("nested condition groups are parenthesized", () => {
	// a and (b or c)
	const dump: ConditionDump = [
		expr("a", "eq", "1", "and"),
		{
			condition: [expr("b", "eq", "1", "or"), expr("c", "eq", "1")],
			operator: "and",
		},
	];
	assert(evaluateCondition(dump, { a: "1", b: "0", c: "1" }));
	assertFalse(evaluateCondition(dump, { a: "0", b: "1", c: "1" }));
	assertFalse(evaluateCondition(dump, { a: "1", b: "0", c: "0" }));
});

Deno.test("empty nested groups are skipped like condition-builder renders them", () => {
	// builder: new Condition().or("a","eq","1").or(new Condition())
	// renders "a=1" — the empty group contributes nothing
	const trailing: ConditionDump = [
		expr("a", "eq", "1", "or"),
		{ condition: [], operator: "or" },
	];
	assertFalse(evaluateCondition(trailing, { a: "2" }));
	assert(evaluateCondition(trailing, { a: "1" }));

	// builder: .or("a","eq","1").or(new Condition()).and("c","eq","3")
	// renders "a=1 or c=3" — the empty group must NOT consume the join slot
	const middle: ConditionDump = [
		expr("a", "eq", "1", "or"),
		{ condition: [], operator: "and" },
		expr("c", "eq", "3", "and"),
	];
	assert(evaluateCondition(middle, { a: "1", c: "x" })); // true or false
	assert(evaluateCondition(middle, { a: "0", c: "3" })); // false or true
	assertFalse(evaluateCondition(middle, { a: "0", c: "x" }));

	// leading empty group
	assert(
		evaluateCondition(
			[{ condition: [], operator: "and" }, expr("a", "eq", "1")],
			{ a: "1" },
		),
	);
	// recursively empty group is just as empty
	assertFalse(
		evaluateCondition(
			[
				expr("a", "eq", "1", "or"),
				{
					condition: [{ condition: [], operator: "and" }],
					operator: "or",
				},
			],
			{ a: "2" },
		),
	);
	// ALL empty -> vacuously true
	assert(evaluateCondition([{ condition: [], operator: "and" }], {}));
});

Deno.test("malformed condition item throws", () => {
	assertThrows(
		() => evaluateCondition([{ operator: "and" }] as ConditionDump, {}),
		TypeError,
		"Invalid condition item",
	);
});
