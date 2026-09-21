import { strict as assert } from "node:assert";
import { test } from "node:test";

import Inidot, {
	toDotNotation,
	getProperty,
	setProperty,
	deleteProperty,
	hasProperty,
	paths,
} from "../src/index";

// ---------------------------------------------------------------------------
// toDotNotation
// ---------------------------------------------------------------------------

await test("toDotNotation", async (t) => {
	await t.test("keeps a flat object unchanged", () => {
		assert.deepEqual(toDotNotation({ a: 1, b: "x" }), { a: 1, b: "x" });
	});

	await t.test("converts nested objects to dot notation", () => {
		assert.deepEqual(
			toDotNotation({ a: { b: { c: 1 } } }),
			{ "a.b.c": 1 },
		);
	});

	await t.test("flattens arrays of primitives into numeric keys", () => {
		assert.deepEqual(
			toDotNotation({ a: [1, 2] }),
			{ "a.0": 1, "a.1": 2 },
		);
	});

	await t.test("flattens arrays of objects into indexed dot keys", () => {
		assert.deepEqual(
			toDotNotation({ a: [{ b: 1 }] }),
			{ "a.0.b": 1 },
		);
	});

	await t.test("keeps empty arrays as-is", () => {
		assert.deepEqual(toDotNotation({ a: [] }), { a: [] });
	});

	await t.test("drops empty objects entirely", () => {
		assert.deepEqual(toDotNotation({ a: {} }), {});
	});

	await t.test("falsy values are kept as leaves", () => {
		assert.deepEqual(
			toDotNotation({ a: null, b: 0, c: false, d: "" }),
			{ a: null, b: 0, c: false, d: "" },
		);
	});

	await t.test("supports a custom prefix", () => {
		assert.deepEqual(
			toDotNotation({ a: { b: 1 } }, "root"),
			{ "root.a.b": 1 },
		);
	});

	await t.test("handles falsy roots gracefully", () => {
		assert.deepEqual(toDotNotation(undefined), {});
		assert.deepEqual(toDotNotation(null), {});
	});
});

// ---------------------------------------------------------------------------
// getProperty
// ---------------------------------------------------------------------------

await test("getProperty", async (t) => {
	const deep = { a: { b: { c: "x" } } };

	await t.test("gets a deeply nested value", () => {
		assert.equal(getProperty(deep, "a.b.c"), "x");
	});

	await t.test("returns undefined for a missing key", () => {
		assert.equal(getProperty(deep, "a.b.missing"), undefined);
	});

	await t.test("returns the default for a missing key", () => {
		assert.equal(getProperty(deep, "a.b.missing", "fallback"), "fallback");
	});

	await t.test("does NOT replace null with the default", () => {
		assert.equal(getProperty({ a: null }, "a", "fallback"), null);
	});

	await t.test("replaces an explicit undefined with the default", () => {
		assert.equal(
			getProperty({ a: undefined }, "a", "fallback"),
			"fallback",
		);
	});

	await t.test("default is only used when the root is missing", () => {
		assert.equal(getProperty(deep, "missing", "d"), "d");
	});

	await t.test("reads array elements by numeric index", () => {
		assert.equal(getProperty({ a: [10, 20] }, "a.1"), 20);
	});

	await t.test("extracts a key across an array of objects", () => {
		assert.deepEqual(
			getProperty({ a: [{ name: "A" }, { name: "B" }] }, "a.name"),
			["A", "B"],
		);
	});

	await t.test("supports the * wildcard over arrays", () => {
		assert.deepEqual(
			getProperty({ a: [{ name: "A" }, { name: "B" }] }, "a.*.name"),
			["A", "B"],
		);
	});

	await t.test("wildcard over primitives returns the array itself", () => {
		assert.deepEqual(getProperty({ a: [1, 2] }, "a.*"), [1, 2]);
	});

	await t.test("supports escaped dots in keys", () => {
		assert.equal(getProperty({ "a.b": 1 }, "a\\.b"), 1);
	});

	await t.test("returns undefined for an empty path", () => {
		assert.equal(getProperty(deep, ""), undefined);
	});

	await t.test("collapses empty path segments", () => {
		assert.equal(getProperty({ a: { b: 1 } }, "a..b"), 1);
	});

	await t.test("returns undefined when an intermediate is missing", () => {
		assert.equal(getProperty({ a: 1 }, "a.b.c"), undefined);
	});

	await t.test("returns falsy values instead of undefined", () => {
		const obj = { a: 0, b: false, c: "" };
		assert.equal(getProperty(obj, "a"), 0);
		assert.equal(getProperty(obj, "b"), false);
		assert.equal(getProperty(obj, "c"), "");
	});

	await t.test("rejects prototype-polluting paths", () => {
		// A rejected path short-circuits at parse time, so even the default is
		// not applied.
		assert.equal(getProperty({}, "__proto__.polluted", 1), undefined);
		assert.equal(getProperty({}, "constructor.prototype.x"), undefined);
		assert.equal(getProperty({}, "prototype.x"), undefined);
		assert.equal(getProperty({}, "__proto__"), undefined);
	});

	await t.test("can reach inherited properties via the prototype chain", () => {
		assert.equal(typeof getProperty({}, "toString"), "function");
	});
});

// ---------------------------------------------------------------------------
// setProperty
// ---------------------------------------------------------------------------

await test("setProperty", async (t) => {
	await t.test("creates nested chains on an empty object", () => {
		const obj: any = {};
		setProperty(obj, "a.b.c", 1);
		assert.deepEqual(obj, { a: { b: { c: 1 } } });
	});

	await t.test("overwrites an existing leaf value", () => {
		const obj: any = { a: { b: 1 } };
		setProperty(obj, "a.b", 2);
		assert.deepEqual(obj, { a: { b: 2 } });
	});

	await t.test("replaces an existing leaf with a new object", () => {
		const obj: any = { a: { b: 1 } };
		setProperty(obj, "a", { x: 1 });
		assert.deepEqual(obj, { a: { x: 1 } });
	});

	await t.test("sets an array element by index", () => {
		const obj: any = { a: [0, 0] };
		setProperty(obj, "a.1", 5);
		assert.deepEqual(obj, { a: [0, 5] });
	});

	await t.test("creates intermediate objects inside arrays", () => {
		const obj: any = { a: [] };
		setProperty(obj, "a.0.b", 1);
		assert.deepEqual(obj, { a: [{ b: 1 }] });
	});

	await t.test("broadcasts * over an array of objects", () => {
		const obj: any = { a: [{ b: 1 }, { b: 2 }] };
		setProperty(obj, "a.*.b", 9);
		assert.deepEqual(obj, { a: [{ b: 9 }, { b: 9 }] });
	});

	await t.test("broadcast * supports deeper chains", () => {
		const obj: any = { a: [{}, {}] };
		setProperty(obj, "a.*.b.c", 1);
		assert.deepEqual(obj, { a: [{ b: { c: 1 } }, { b: { c: 1 } }] });
	});

	await t.test("supports escaped dot keys", () => {
		const obj: any = {};
		setProperty(obj, "a\\.b", 1);
		assert.deepEqual(obj, { "a.b": 1 });
	});

	await t.test("no-ops on empty paths", () => {
		const obj: any = {};
		setProperty(obj, "", 1);
		assert.deepEqual(obj, {});
	});

	await t.test("refuses to pollute the prototype", () => {
		const obj: any = {};
		setProperty(obj, "__proto__.polluted", 1);
		setProperty(obj, "constructor.prototype.polluted", 1);
		assert.deepEqual(obj, {});
		assert.equal(({} as any).polluted, undefined);
	});

	await t.test("can set an explicit undefined value", () => {
		const obj: any = {};
		setProperty(obj, "a", undefined);
		assert.ok("a" in obj);
		assert.equal(obj.a, undefined);
	});
});

// ---------------------------------------------------------------------------
// deleteProperty
// ---------------------------------------------------------------------------

await test("deleteProperty", async (t) => {
	await t.test("deletes a nested property", () => {
		const obj: any = { a: { b: 1, c: 2 } };
		deleteProperty(obj, "a.b");
		assert.deepEqual(obj, { a: { c: 2 } });
	});

	await t.test("no-ops on a missing nested key", () => {
		const obj: any = { a: {} };
		deleteProperty(obj, "a.b");
		assert.deepEqual(obj, { a: {} });
	});

	await t.test("no-ops on missing intermediate objects", () => {
		const obj: any = { a: {} };
		deleteProperty(obj, "x.y");
		assert.deepEqual(obj, { a: {} });
	});

	await t.test("splices arrays for numeric paths", () => {
		const obj: any = { a: [1, 2, 3] };
		deleteProperty(obj, "a.1");
		assert.deepEqual(obj, { a: [1, 3] });
	});

	await t.test("broadcasts * over an array of objects", () => {
		const obj: any = { a: [{ b: 1 }, { b: 2 }] };
		deleteProperty(obj, "a.*.b");
		assert.deepEqual(obj, { a: [{}, {}] });
	});

	await t.test("ignores * when the array does not contain objects", () => {
		const obj: any = { a: [1, 2] };
		deleteProperty(obj, "a.*.b");
		assert.deepEqual(obj, { a: [1, 2] });
	});

	await t.test("does not throw on non-objects", () => {
		assert.doesNotThrow(() => deleteProperty(42, "a.b"));
		assert.doesNotThrow(() => deleteProperty("str", "x.y"));
	});

	await t.test("deletes the whole leaf when the path targets a root key", () => {
		const obj: any = { a: 1, b: 2 };
		deleteProperty(obj, "a");
		assert.deepEqual(obj, { b: 2 });
	});

	await t.test("no-ops on empty and disallowed paths", () => {
		const obj: any = { a: 1 };
		deleteProperty(obj, "");
		deleteProperty(obj, "__proto__");
		deleteProperty(obj, "constructor.prototype.x");
		assert.deepEqual(obj, { a: 1 });
	});
});

// ---------------------------------------------------------------------------
// hasProperty
// ---------------------------------------------------------------------------

await test("hasProperty", async (t) => {
	await t.test("returns true for existing keys", () => {
		assert.equal(hasProperty({ a: 1 }, "a"), true);
		assert.equal(hasProperty({ a: { b: 1 } }, "a.b"), true);
		assert.equal(hasProperty({ a: [1] }, "a.0"), true);
	});

	await t.test("returns false for missing keys", () => {
		assert.equal(hasProperty({ a: 1 }, "b"), false);
		assert.equal(hasProperty({ a: { b: 1 } }, "a.c"), false);
	});

	await t.test("returns true for null values", () => {
		assert.equal(hasProperty({ a: null }, "a"), true);
	});

	await t.test("returns false for explicit undefined values", () => {
		assert.equal(hasProperty({ a: undefined }, "a"), false);
	});

	await t.test("returns true for falsy values", () => {
		assert.equal(hasProperty({ a: 0 }, "a"), true);
		assert.equal(hasProperty({ a: false }, "a"), true);
		assert.equal(hasProperty({ a: "" }, "a"), true);
	});

	await t.test("returns true for wildcard paths over arrays", () => {
		assert.equal(
			hasProperty({ a: [{ b: 1 }] }, "a.*.b"),
			true,
		);
	});

	await t.test("returns false for disallowed paths", () => {
		assert.equal(hasProperty({}, "__proto__"), false);
		assert.equal(hasProperty({}, "constructor.prototype.x"), false);
	});
});

// ---------------------------------------------------------------------------
// paths
// ---------------------------------------------------------------------------

await test("paths", async (t) => {
	await t.test("lists leaf paths of a flat object", () => {
		assert.deepEqual(paths({ a: 1, b: 2 }).sort(), ["a", "b"]);
	});

	await t.test("lists nested paths", () => {
		assert.deepEqual(
			paths({ a: { b: { c: 1 }, d: 2 } }).sort(),
			["a.b.c", "a.d"],
		);
	});

	await t.test("treats arrays as terminal leaves", () => {
		assert.deepEqual(
			paths({ a: [1, 2], b: { c: [{ x: 1 }] } }).sort(),
			["a", "b.c"],
		);
	});

	await t.test("skips undefined values", () => {
		assert.deepEqual(
			paths({ a: 1, b: undefined }).sort(),
			["a"],
		);
	});

	await t.test("returns an empty array for empty objects", () => {
		assert.deepEqual(paths({}), []);
		assert.deepEqual(paths({ a: {} }), []);
	});
});

// ---------------------------------------------------------------------------
// Inidot (default export class)
// ---------------------------------------------------------------------------

await test("Inidot default class", async (t) => {
	await t.test("exposes every function as a static", () => {
		assert.equal(Inidot.toDotNotation, toDotNotation);
		assert.equal(Inidot.getProperty, getProperty);
		assert.equal(Inidot.setProperty, setProperty);
		assert.equal(Inidot.deleteProperty, deleteProperty);
		assert.equal(Inidot.hasProperty, hasProperty);
	});

	await t.test("statics behave like the named exports", () => {
		const obj: any = { a: { b: [1, 2] } };
		assert.equal(Inidot.getProperty(obj, "a.b.1"), 2);
		Inidot.setProperty(obj, "a.c", 3);
		assert.equal(Inidot.hasProperty(obj, "a.c"), true);
		Inidot.deleteProperty(obj, "a.b.0");
		assert.deepEqual(obj, { a: { b: [2], c: 3 } });
	});
});