/**
 * Example-only browser bundle entry: the questionnaire library itself plus
 * `@marianmeres/vanilla` (the tiny reactive DOM library the examples are
 * wired with). Build with `deno task example:build`.
 *
 * NOTE: the library's `src/` stays zero-dependency — vanilla is bundled here
 * for the examples only.
 */
export * from "../src/mod.ts";
export * from "@marianmeres/vanilla";
