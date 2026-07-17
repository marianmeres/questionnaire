/**
 * In-memory evaluator for serialized conditions in the
 * `@marianmeres/condition-builder` dump format (which is also what
 * `@marianmeres/condition-parser` produces). Those packages build and render
 * conditions (e.g. to SQL) — this module answers the question "is this
 * condition true for this plain object?".
 *
 * Items are combined left-associatively using the join operator BETWEEN
 * items (`dump[i].operator` joins item `i` with item `i + 1`), matching the
 * condition-builder semantics where `a or b and c` reads as `(a or b) and c`.
 *
 * Comparison semantics (designed for questionnaire answers):
 * - `eq` compares scalars string-coerced (`5` equals `"5"`, `true` equals
 *   `"true"`), so conditions authored via condition-parser (which produces
 *   string values) behave naturally. `null`/`undefined` never `eq` anything —
 *   use `is` for answered/unanswered checks.
 * - Negative operators (`neq`, `nin`, `ncontains`, `nlike`, `nmatch`, `nis`)
 *   are pure complements of their positive counterparts — e.g. `neq` against
 *   an unanswered field is `true`.
 * - `gt`/`gte`/`lt`/`lte` coerce both sides to numbers; any `NaN` yields `false`.
 * - `in`/`nin` accept an array value or a comma-separated string. When the
 *   field value itself is an array (multi-choice), `in` is true when ANY
 *   element is in the list.
 * - `contains`/`ncontains` (extensions, not in condition-builder's built-in
 *   operator list): array membership for array values, case-insensitive
 *   substring for strings.
 * - `like`/`nlike` follow SQL `ilike`: case-insensitive full match with
 *   `%`/`_` wildcards. `match`/`nmatch` are case-insensitive regex tests
 *   (pg `~*`).
 * - `is`/`nis` accept `null`, `true` or `false` (or their string forms):
 *   `is null` means "unanswered" (`null` or `undefined`).
 *
 * @module
 */

import type {
	ConditionDump,
	ConditionExpression,
	ConditionJoinOperator,
} from "./types.ts";

/** Operators {@linkcode evaluateExpression} understands. */
export const SUPPORTED_OPERATORS: ReadonlySet<string> = new Set([
	"eq",
	"neq",
	"gt",
	"gte",
	"lt",
	"lte",
	"in",
	"nin",
	"contains",
	"ncontains",
	"like",
	"nlike",
	"match",
	"nmatch",
	"is",
	"nis",
]);

/** String-coerced scalar equality. `null`/`undefined` never equal anything. */
function scalarEq(a: unknown, b: unknown): boolean {
	if (a === null || a === undefined || b === null || b === undefined) return false;
	return String(a) === String(b);
}

function toNumber(v: unknown): number {
	if (typeof v === "number") return v;
	if (v === null || v === undefined || v === "") return NaN;
	return Number(v);
}

/** Normalize an `in`/`nin` value into a list. */
function toList(value: unknown): unknown[] {
	if (Array.isArray(value)) return value;
	if (typeof value === "string") return value.split(",").map((s) => s.trim());
	return [value];
}

/** Translate a SQL LIKE pattern (`%`, `_`) into an anchored case-insensitive RegExp. */
function likeToRegExp(pattern: string): RegExp {
	const src = pattern
		.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
		.replaceAll("%", ".*")
		.replaceAll("_", ".");
	return new RegExp(`^${src}$`, "i");
}

function evalIn(actual: unknown, value: unknown): boolean {
	const list = toList(value);
	if (Array.isArray(actual)) {
		return actual.some((a) => list.some((v) => scalarEq(a, v)));
	}
	return list.some((v) => scalarEq(actual, v));
}

function evalContains(actual: unknown, value: unknown): boolean {
	if (Array.isArray(actual)) return actual.some((a) => scalarEq(a, value));
	if (typeof actual === "string") {
		return actual.toLowerCase().includes(String(value).toLowerCase());
	}
	return false;
}

function evalIs(actual: unknown, value: unknown): boolean {
	const v = typeof value === "string" ? value.toLowerCase() : value;
	if (v === null || v === "null") return actual === null || actual === undefined;
	if (v === true || v === "true") return actual === true;
	if (v === false || v === "false") return actual === false;
	throw new TypeError(
		`Unsupported "is" comparison value (expecting null|true|false): ${value}`,
	);
}

/**
 * Evaluate a single `key operator value` expression against `values`.
 *
 * @throws {TypeError} on an operator outside {@linkcode SUPPORTED_OPERATORS}.
 */
export function evaluateExpression(
	expression: ConditionExpression,
	values: Record<string, unknown>,
): boolean {
	const { key, operator, value } = expression;
	const actual = values?.[key];
	switch (operator) {
		case "eq":
			return scalarEq(actual, value);
		case "neq":
			return !scalarEq(actual, value);
		case "gt":
			return toNumber(actual) > toNumber(value);
		case "gte":
			return toNumber(actual) >= toNumber(value);
		case "lt":
			return toNumber(actual) < toNumber(value);
		case "lte":
			return toNumber(actual) <= toNumber(value);
		case "in":
			return evalIn(actual, value);
		case "nin":
			return !evalIn(actual, value);
		case "contains":
			return evalContains(actual, value);
		case "ncontains":
			return !evalContains(actual, value);
		case "like":
			if (actual === null || actual === undefined) return false;
			return likeToRegExp(String(value)).test(String(actual));
		case "nlike":
			if (actual === null || actual === undefined) return true;
			return !likeToRegExp(String(value)).test(String(actual));
		case "match":
			if (actual === null || actual === undefined) return false;
			return new RegExp(String(value), "i").test(String(actual));
		case "nmatch":
			if (actual === null || actual === undefined) return true;
			return !new RegExp(String(value), "i").test(String(actual));
		case "is":
			return evalIs(actual, value);
		case "nis":
			return !evalIs(actual, value);
		default:
			throw new TypeError(`Unsupported condition operator "${operator}"`);
	}
}

function join(a: boolean, b: boolean, op: ConditionJoinOperator): boolean {
	switch (op) {
		case "and":
			return a && b;
		case "or":
			return a || b;
		case "andNot":
			return a && !b;
		case "orNot":
			return a || !b;
		default:
			throw new TypeError(`Unknown condition join operator "${op}"`);
	}
}

/**
 * Is the group renderably empty (contains no expression at any depth)?
 * condition-builder legitimately emits `{ condition: [], operator }` items
 * (e.g. from dynamically built, empty sub-conditions) and its own rendering
 * skips them entirely — evaluation must do the same.
 */
function isEmptyGroup(dump: ConditionDump): boolean {
	return dump.every(
		(item) =>
			!item?.expression &&
			Array.isArray(item?.condition) &&
			isEmptyGroup(item.condition),
	);
}

/**
 * Evaluate a serialized condition (condition-builder `toJSON()` dump /
 * condition-parser `parsed` output) against a plain values object.
 *
 * An empty (or nullish) condition is vacuously `true`. Empty nested groups
 * are skipped — they neither contribute an operand nor consume a join slot —
 * matching how condition-builder renders them.
 *
 * @example
 * ```ts
 * import { evaluateCondition } from "@marianmeres/questionnaire";
 *
 * // "diet:yes" parsed via @marianmeres/condition-parser:
 * const showIf = [
 * 	{ expression: { key: "diet", operator: "eq", value: "yes" }, operator: "and" },
 * ];
 *
 * evaluateCondition(showIf, { diet: "yes" }); // true
 * evaluateCondition(showIf, { diet: "no" }); // false
 * evaluateCondition(showIf, {}); // false
 * ```
 *
 * @throws {TypeError} on malformed items (neither `expression` nor
 * `condition`) or unsupported operators.
 */
export function evaluateCondition(
	dump: ConditionDump | null | undefined,
	values: Record<string, unknown>,
): boolean {
	if (!dump?.length) return true;
	let acc: boolean | undefined = undefined;
	// `dump[i].operator` joins item i with item i+1, so the join operator for
	// the current item is the PREVIOUS item's one.
	let pendingJoin: ConditionJoinOperator = "and";
	for (const item of dump) {
		let current: boolean;
		if (item?.expression) {
			current = evaluateExpression(item.expression, values);
		} else if (item?.condition) {
			// skip renderably-empty groups: no operand, no join slot consumed
			// (survivors stay joined by the previous surviving item's operator)
			if (isEmptyGroup(item.condition)) continue;
			current = evaluateCondition(item.condition, values);
		} else {
			throw new TypeError(
				`Invalid condition item (expecting "expression" or "condition"): ${
					JSON.stringify(item)
				}`,
			);
		}
		acc = acc === undefined ? current : join(acc, current, pendingJoin);
		pendingJoin = item.operator ?? "and";
	}
	// every item was an empty group -> vacuously true
	return acc ?? true;
}
