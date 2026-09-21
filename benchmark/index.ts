#!/usr/bin/env node
/**
 * Benchmark for inidot dot-notation helpers.
 *
 * Compares get / set / delete / has / flatten / paths against a naive
 * implementation and popular alternatives (lodash, dot-prop, dlv, dset, flat,
 * get-value, object-path) across wide, deep, and mixed (array) workloads.
 *
 * Run with: `pnpm benchmark` (adds --expose-gc for consistent GC).
 */
import { Console } from "node:console";

import lodash from "lodash";
import dlv from "dlv";
import getValue from "get-value";
import objectPath from "object-path";
import { dset } from "dset";
import { flatten } from "flat";
import {
	getProperty as dotGet,
	setProperty as dotSet,
	deleteProperty as dotDelete,
	hasProperty as dotHas,
} from "dot-prop";

import {
	toDotNotation,
	getProperty,
	setProperty,
	deleteProperty,
	hasProperty,
	paths,
} from "../src/index";

const logger = new Console({ stdout: process.stdout, stderr: process.stderr });

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const gc = () => {
	if (typeof global.gc === "function") global.gc();
};

const measure = (
	fn: () => unknown,
	iterations: number,
): { msPerOp: number; opsPerSec: number } => {
	// Warmup (excludes JIT/parse overhead from the measurement).
	for (let i = 0; i < Math.min(iterations, 2000); i++) fn();

	gc();
	const start = process.hrtime.bigint();
	for (let i = 0; i < iterations; i++) fn();
	const totalMs = Number(process.hrtime.bigint() - start) / 1e6;

	return {
		msPerOp: totalMs / iterations,
		opsPerSec: iterations / (totalMs / 1000),
	};
};

interface Impl {
	label: string;
	fn: () => unknown;
}

const run = (
	name: string,
	iterations: number,
	inidotImpl: Impl,
	others: Impl[],
) => {
	const rows: Record<string, string | number>[] = [];
	let inidotOps = 0;

	for (const impl of [inidotImpl, ...others]) {
		const { msPerOp, opsPerSec } = measure(impl.fn, iterations);
		if (impl === inidotImpl) inidotOps = opsPerSec;
		rows.push({
			impl: impl.label,
			"ops/sec": Math.round(opsPerSec).toLocaleString(),
			"ms/op": msPerOp.toFixed(4),
			"vs inidot": (opsPerSec / inidotOps).toFixed(2) + "x",
		});
	}

	logger.log(`\n${name}:`);
	logger.table(rows);
};

// ---------------------------------------------------------------------------
// Workloads (factories are re-invoked for write ops so every impl mutates a
// fresh object inside the measured region).
// ---------------------------------------------------------------------------

const WIDE_KEYS = 1000;
const wideFactory = () =>
	Object.fromEntries(
		Array.from({ length: WIDE_KEYS }, (_, i) => [`k${i}`, i]),
	);
const WIDE_PATH = "k512";

const DEEP_LEVELS = 25;
const deepFactory = () => {
	let value: any = "end";
	for (let i = DEEP_LEVELS - 1; i >= 0; i--) value = { [`l${i}`]: value };
	return value;
};
const DEEP_PATH = Array.from({ length: DEEP_LEVELS }, (_, i) => `l${i}`).join(
	".",
);

const mixedFactory = () => ({
	users: Array.from({ length: 10 }, (_, i) => ({
		name: `user${i}`,
		age: 20 + i,
		address: { city: `city${i}` },
	})),
});
const MIXED_PATH = "users.5.address.city";
const MIXED_WILDCARD = "users.*.name";

// ---------------------------------------------------------------------------
// Naive implementations (validated against the same inputs as inidot)
// ---------------------------------------------------------------------------

const naiveGet = (obj: any, path: string) =>
	path.split(".").reduce((o, k) => (o == null ? o : o[k]), obj);

const naiveGetWildcard = (obj: any, path: string) => {
	const [root, , ...rest] = path.split(".").filter(Boolean);
	const key = rest.join(".");
	if (!key) return obj[root];
	return obj[root].map((item: any) => naiveGet(item, key));
};

const naiveSet = (obj: any, path: string, value: any) => {
	const parts = path.split(".");
	let cur = obj;
	for (let i = 0; i < parts.length - 1; i++) {
		const key = parts[i];
		if (cur[key] === undefined) cur[key] = {};
		cur = cur[key];
	}
	cur[parts[parts.length - 1]] = value;
};

const naiveDelete = (obj: any, path: string) => {
	const parts = path.split(".");
	let cur = obj;
	for (let i = 0; i < parts.length - 1; i++) cur = cur?.[parts[i]];
	if (cur) delete cur[parts[parts.length - 1]];
};

const naiveDeleteWildcard = (obj: any, path: string) => {
	const [root, , ...rest] = path.split(".").filter(Boolean);
	if (Array.isArray(obj[root]))
		for (const item of obj[root]) naiveDelete(item, rest.join("."));
};

const naiveHas = (obj: any, path: string) => naiveGet(obj, path) !== undefined;

const naiveFlatten = (obj: any, prefix = ""): Record<string, any> => {
	const out: Record<string, any> = {};
	for (const key of Object.keys(obj)) {
		const value = obj[key];
		const path = prefix ? `${prefix}.${key}` : key;
		if (
			value &&
			typeof value === "object" &&
			(!Array.isArray(value) || value.length)
		) {
			Object.assign(out, naiveFlatten(value, path));
		} else {
			out[path] = value;
		}
	}
	return out;
};

const naivePaths = (obj: any, lead: string[] = []): string[] => {
	let output: string[] = [];
	for (const key in obj) {
		if (obj[key] === undefined) continue;
		if (
			typeof obj[key] === "object" &&
			Object.prototype.toString.call(obj[key]) === "[object Object]"
		) {
			lead.push(key);
			output = output.concat(naivePaths(obj[key], lead));
			lead.pop();
		} else {
			output.push(lead.length ? `${lead.join(".")}.${key}` : key);
		}
	}
	return output;
};

const GET_ITERS = 200_000;
const WRITE_ITERS = 50_000;
const FLATTEN_ITERS = 10_000;
const FLATTEN_WIDE_ITERS = 1_000;

// ---------------------------------------------------------------------------
// getProperty
// ---------------------------------------------------------------------------

const wideGet = wideFactory();
run(
	"getProperty — wide leaf (1000 keys)",
	GET_ITERS,
	{ label: "inidot", fn: () => getProperty(wideGet, WIDE_PATH) },
	[
		{ label: "naive", fn: () => naiveGet(wideGet, WIDE_PATH) },
		{ label: "lodash.get", fn: () => lodash.get(wideGet, WIDE_PATH) },
		{ label: "dot-prop", fn: () => dotGet(wideGet, WIDE_PATH) },
		{ label: "dlv", fn: () => dlv(wideGet, WIDE_PATH) },
		{ label: "get-value", fn: () => getValue(wideGet, WIDE_PATH) },
		{ label: "object-path", fn: () => objectPath.get(wideGet, WIDE_PATH) },
	],
);

const deepGet = deepFactory();
run(
	`getProperty — deep leaf (${DEEP_LEVELS} levels)`,
	GET_ITERS,
	{ label: "inidot", fn: () => getProperty(deepGet, DEEP_PATH) },
	[
		{ label: "naive", fn: () => naiveGet(deepGet, DEEP_PATH) },
		{ label: "lodash.get", fn: () => lodash.get(deepGet, DEEP_PATH) },
		{ label: "dot-prop", fn: () => dotGet(deepGet, DEEP_PATH) },
		{ label: "dlv", fn: () => dlv(deepGet, DEEP_PATH) },
		{ label: "get-value", fn: () => getValue(deepGet, DEEP_PATH) },
		{ label: "object-path", fn: () => objectPath.get(deepGet, DEEP_PATH) },
	],
);

const mixedGet = mixedFactory();
run(
	"getProperty — mixed path over arrays",
	GET_ITERS,
	{ label: "inidot", fn: () => getProperty(mixedGet, MIXED_PATH) },
	[
		{ label: "naive", fn: () => naiveGet(mixedGet, MIXED_PATH) },
		{ label: "lodash.get", fn: () => lodash.get(mixedGet, MIXED_PATH) },
		{ label: "dot-prop", fn: () => dotGet(mixedGet, MIXED_PATH) },
		{ label: "dlv", fn: () => dlv(mixedGet, MIXED_PATH) },
		{ label: "get-value", fn: () => getValue(mixedGet, MIXED_PATH) },
		{ label: "object-path", fn: () => objectPath.get(mixedGet, MIXED_PATH) },
	],
);

run(
	"getProperty — wildcard over arrays (*)",
	GET_ITERS,
	{ label: "inidot", fn: () => getProperty(mixedGet, MIXED_WILDCARD) },
	[{ label: "naive", fn: () => naiveGetWildcard(mixedGet, MIXED_WILDCARD) }],
);

// ---------------------------------------------------------------------------
// setProperty
// ---------------------------------------------------------------------------

run(
	`setProperty — build ${DEEP_LEVELS}-level chain from {}`,
	WRITE_ITERS,
	{ label: "inidot", fn: () => setProperty({}, DEEP_PATH, "end") },
	[
		{ label: "naive", fn: () => naiveSet({}, DEEP_PATH, "end") },
		{ label: "lodash.set", fn: () => lodash.set({}, DEEP_PATH, "end") },
		{ label: "dot-prop", fn: () => dotSet({}, DEEP_PATH, "end") },
		{ label: "dset", fn: () => dset({}, DEEP_PATH, "end") },
		{ label: "object-path", fn: () => objectPath.set({}, DEEP_PATH, "end") },
	],
);

run(
	"setProperty — array index write (users.5.name)",
	WRITE_ITERS,
	{
		label: "inidot",
		fn: () => setProperty({ users: [] }, "users.5.name", "x"),
	},
	[
		{
			label: "naive",
			fn: () => naiveSet({ users: [] }, "users.5.name", "x"),
		},
		{
			label: "lodash.set",
			fn: () => lodash.set({ users: [] }, "users.5.name", "x"),
		},
		{
			label: "dot-prop",
			fn: () => dotSet({ users: [] }, "users.5.name", "x"),
		},
		{ label: "dset", fn: () => dset({ users: [] }, "users.5.name", "x") },
		{
			label: "object-path",
			fn: () => objectPath.set({ users: [] }, "users.5.name", "x"),
		},
	],
);

// ---------------------------------------------------------------------------
// deleteProperty
// ---------------------------------------------------------------------------

run(
	`deleteProperty — deep leaf (${DEEP_LEVELS} levels)`,
	WRITE_ITERS,
	{ label: "inidot", fn: () => deleteProperty(deepFactory(), DEEP_PATH) },
	[
		{ label: "naive", fn: () => naiveDelete(deepFactory(), DEEP_PATH) },
		{
			label: "lodash.unset",
			fn: () => lodash.unset(deepFactory(), DEEP_PATH),
		},
		{
			label: "dot-prop",
			fn: () => dotDelete(deepFactory(), DEEP_PATH),
		},
		{
			label: "object-path",
			fn: () => objectPath.del(deepFactory(), DEEP_PATH),
		},
	],
);

run(
	"deleteProperty — wildcard over array of objects (*)",
	WRITE_ITERS,
	{
		label: "inidot",
		fn: () => deleteProperty(mixedFactory(), "users.*.age"),
	},
	[
		{
			label: "naive",
			fn: () => naiveDeleteWildcard(mixedFactory(), "users.*.age"),
		},
	],
);

// ---------------------------------------------------------------------------
// hasProperty
// ---------------------------------------------------------------------------

run(
	`hasProperty — deep leaf (${DEEP_LEVELS} levels)`,
	GET_ITERS,
	{ label: "inidot", fn: () => hasProperty(deepGet, DEEP_PATH) },
	[
		{ label: "naive", fn: () => naiveHas(deepGet, DEEP_PATH) },
		{ label: "lodash.has", fn: () => lodash.has(deepGet, DEEP_PATH) },
		{ label: "dot-prop", fn: () => dotHas(deepGet, DEEP_PATH) },
		{ label: "object-path", fn: () => objectPath.has(deepGet, DEEP_PATH) },
	],
);

// ---------------------------------------------------------------------------
// toDotNotation (flatten)
// ---------------------------------------------------------------------------

run(
	`toDotNotation — deep (${DEEP_LEVELS} levels)`,
	FLATTEN_ITERS,
	{ label: "inidot", fn: () => toDotNotation(deepGet) },
	[
		{ label: "naive", fn: () => naiveFlatten(deepGet) },
		{ label: "flat", fn: () => flatten(deepGet) },
	],
);

run(
	`toDotNotation — wide (${WIDE_KEYS} keys)`,
	FLATTEN_WIDE_ITERS,
	{ label: "inidot", fn: () => toDotNotation(wideGet) },
	[
		{ label: "naive", fn: () => naiveFlatten(wideGet) },
		{ label: "flat", fn: () => flatten(wideGet) },
	],
);

run(
	"toDotNotation — mixed (arrays)",
	FLATTEN_ITERS,
	{ label: "inidot", fn: () => toDotNotation(mixedGet) },
	[
		{ label: "naive", fn: () => naiveFlatten(mixedGet) },
		{ label: "flat", fn: () => flatten(mixedGet) },
	],
);

// ---------------------------------------------------------------------------
// paths
// ---------------------------------------------------------------------------

run(
	`paths — deep (${DEEP_LEVELS} levels)`,
	FLATTEN_ITERS,
	{ label: "inidot", fn: () => paths(deepGet) },
	[{ label: "naive", fn: () => naivePaths(deepGet) }],
);

run(
	"paths — mixed (arrays are leaves)",
	FLATTEN_ITERS,
	{ label: "inidot", fn: () => paths(mixedGet) },
	[{ label: "naive", fn: () => naivePaths(mixedGet) }],
);

logger.log(`\nNode ${process.version} · ${process.platform} · ${process.arch}`);