import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { stringify as querystring } from "node:querystring";
import qs from "fast-querystring";
import { withSerializer } from "../src/index.ts";
import { measureAllocations } from "./allocations.mjs";

const integer = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
};
const iterations = integer("BENCH_ALLOCATION_ITERATIONS", 50000);
const rounds = integer("BENCH_ROUNDS", 3);
const warmup = integer("BENCH_WARMUP_MS", 300);
const duration = integer("BENCH_DURATION_MS", 500);
const body = Object.freeze({ id: 1 });
const headers = Object.freeze({ accept: "application/json", authorization: "Bearer synthetic" });
const request = Object.freeze({ protocol: "rest", input: Object.freeze({ body, headers }) });
const json = JSON.stringify(body);
const hook = (options, input = request) => {
  const plugin = withSerializer(options);
  return () => plugin.onRequest(input);
};
const formBody = Object.freeze({ id: "1" });
function fillParams(value) {
  if (Symbol.iterator in value) return new URLSearchParams(value);
  const params = new URLSearchParams();
  for (const key of Reflect.ownKeys(value)) {
    if (Object.prototype.propertyIsEnumerable.call(value, key)) params.set(key, value[key]);
  }
  return params;
}
const surrogateKey = /[\uD800-\uDFFF]/;
function appendParams(value) {
  if (Symbol.iterator in value) return new URLSearchParams(value);
  const keys = Reflect.ownKeys(value);
  for (const key of keys) {
    if (typeof key === "symbol" || surrogateKey.test(key)) {
      return new URLSearchParams(value);
    }
  }
  const params = new URLSearchParams();
  for (const key of keys) {
    if (Object.prototype.propertyIsEnumerable.call(value, key)) params.append(key, value[key]);
  }
  return params;
}
function fillForm(value) {
  return fillParams(value).toString();
}
const formVariants = {
  escaped: Object.freeze({
    query: "hello world + & =",
    unicode: "Привет 🔐",
    punctuation: "~!*'()",
  }),
  large: Object.freeze(
    Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`field${i}`, `value ${i}`])),
  ),
  many: Object.freeze(
    Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`field${i}`, `value ${i}`])),
  ),
};
const cases = {
  "control/value": () => request,
  "stage/stringify": () => JSON.stringify(body),
  "stage/header-copy": () => ({ ...headers, "content-type": "application/json" }),
  "stage/request-copy": () => ({ ...request, input: { ...request.input, body: json } }),
  "stage/form-constructor": () => new URLSearchParams(formBody).toString(),
  "stage/form-fill": () => fillForm(formBody),
  "plugin/form-candidate": hook(
    { serialize: fillForm },
    {
      protocol: "rest",
      input: { body: formBody, headers: { "Content-Type": "application/x-www-form-urlencoded" } },
    },
  ),
  "stage/timing": () => performance.now(),
  "plugin/default": hook(),
  "plugin/no-headers": hook(undefined, { protocol: "rest", input: { body } }),
  "plugin/json-header": hook(undefined, {
    protocol: "rest",
    input: { body, headers: { "Content-Type": "application/json" } },
  }),
  "plugin/form": hook(undefined, {
    protocol: "rest",
    input: { body: { id: "1" }, headers: { "Content-Type": "application/x-www-form-urlencoded" } },
  }),
  "plugin/metadata": hook(undefined, {
    ...request,
    metadata: Object.freeze({ source: "bench", timings: Object.freeze({ beforeMs: 1 }) }),
  }),
  "plugin/custom-serialize": hook({ serialize: () => json }),
  "plugin/custom-setter": hook({
    setBody: (req, value) => ({ ...req, input: { ...req.input, body: value } }),
  }),
  "plugin/skip-string": hook(undefined, { protocol: "rest", input: { body: json } }),
  "plugin/skip-bytes": hook(undefined, { protocol: "rest", input: { body: new Uint8Array([1]) } }),
};
const comparisonExpectations = new Map();
const formComponent = (value) =>
  encodeURIComponent(`${value}`.toWellFormed()).replace(/[!'()~]|%20/g, (part) =>
    part === "%20" ? "+" : `%${part.charCodeAt(0).toString(16).toUpperCase()}`,
  );
function manualForm(value) {
  let result = "";
  for (const key of Object.keys(value)) {
    if (result) result += "&";
    result += `${formComponent(key)}=${formComponent(value[key])}`;
  }
  return result;
}
for (const size of [1, 4, 8, 16]) {
  for (const kind of ["ascii", "unicode", "arrays"]) {
    const value = Object.freeze(
      Object.fromEntries(
        Array.from({ length: size }, (_, i) => [
          `field${i}`,
          kind === "arrays"
            ? ["typescript", "bun"]
            : kind === "unicode"
              ? "Привет 🔐 +~"
              : `value ${i}`,
        ]),
      ),
    );
    const expected = new URLSearchParams(value).toString();
    const variants = {
      url: () => new URLSearchParams(value).toString(),
      querystring: () => querystring(value),
      fast: () => qs.stringify(value),
      manual: () => manualForm(value),
      append: () => appendParams(value).toString(),
      production: hook(undefined, {
        protocol: "rest",
        input: { body: value, headers: { "content-type": "application/x-www-form-urlencoded" } },
      }),
    };
    for (const [backend, run] of Object.entries(variants)) {
      const name = `compare/${size}/${kind}/${backend}`;
      cases[name] = run;
      comparisonExpectations.set(name, {
        expected: backend === "querystring" || backend === "fast" ? querystring(value) : expected,
        production: backend === "production",
      });
    }
  }
}
const stageExpectations = new Map();
for (const [name, value] of Object.entries({ small: formBody, ...formVariants })) {
  const prepared = new URLSearchParams(value);
  const expected = prepared.toString();
  const firstKey = Object.keys(value)[0];
  const stages = {
    construct: () => new URLSearchParams(value),
    fill: () => fillParams(value),
    "encode-cached": () => prepared.toString(),
    "encode-invalidated": () => {
      prepared.set(firstKey, value[firstKey]);
      return prepared.toString();
    },
    keys: () => Reflect.ownKeys(value),
    empty: () => new URLSearchParams(),
  };
  for (const [stage, run] of Object.entries(stages)) {
    const label = `form-stage/${name}/${stage}`;
    cases[label] = run;
    stageExpectations.set(label, { stage, expected, keys: Reflect.ownKeys(value) });
  }
}
for (const [name, value] of Object.entries(formVariants)) {
  cases[`stage/form-constructor-${name}`] = () => new URLSearchParams(value).toString();
  cases[`plugin/form-append-${name}`] = hook(
    { serialize: (body) => appendParams(body).toString() },
    {
      protocol: "rest",
      input: { body: value, headers: { "content-type": "application/x-www-form-urlencoded" } },
    },
  );
  cases[`plugin/form-set-${name}`] = hook(
    { serialize: fillForm },
    {
      protocol: "rest",
      input: { body: value, headers: { "content-type": "application/x-www-form-urlencoded" } },
    },
  );
  cases[`plugin/form-native-${name}`] = hook(
    { serialize: (body) => new URLSearchParams(body).toString() },
    {
      protocol: "rest",
      input: { body: value, headers: { "content-type": "application/x-www-form-urlencoded" } },
    },
  );
  cases[`plugin/form-${name}`] = hook(undefined, {
    protocol: "rest",
    input: { body: value, headers: { "content-type": "application/x-www-form-urlencoded" } },
  });
}
function validate(name, value) {
  const comparison = comparisonExpectations.get(name);
  if (comparison)
    assert.equal(comparison.production ? value.input.body : value, comparison.expected);
  const stage = stageExpectations.get(name);
  if (stage) {
    if (stage.stage === "keys") assert.deepEqual(value, stage.keys);
    else
      assert.equal(
        value instanceof URLSearchParams ? value.toString() : value,
        stage.stage === "empty" ? "" : stage.expected,
      );
  }
  if (name.startsWith("plugin/skip")) assert.equal(value, undefined);
  else if (name.startsWith("plugin/")) {
    const variant = Object.entries(formVariants).find(([key]) => name.endsWith(`-${key}`));
    const expected = name.startsWith("plugin/form")
      ? new URLSearchParams(variant?.[1] ?? formBody).toString()
      : json;
    assert.equal(value.input.body, expected);
    assert.equal(typeof value.metadata.timings.serializationMs, "number");
    if (name === "plugin/default")
      assert.equal(value.input.headers["content-type"], "application/json");
    if (name === "plugin/metadata") {
      assert.equal(value.metadata.source, "bench");
      assert.equal(value.metadata.timings.beforeMs, 1);
    }
  }
  assert.deepEqual(request.input, { body: { id: 1 }, headers });
}
async function child(name) {
  const run = cases[name];
  assert.ok(run, "Unknown scenario");
  validate(name, await run());
  let deadline = performance.now() + warmup;
  do {
    for (let i = 0; i < 128; i++) await run();
  } while (performance.now() < deadline);
  let count = 0;
  const start = performance.now();
  deadline = start + duration;
  do {
    for (let i = 0; i < 128; i++) {
      await run();
      count++;
    }
  } while (performance.now() < deadline);
  const opsPerSecond = (count * 1000) / (performance.now() - start);
  validate(name, await run());
  const allocation = await measureAllocations(run, iterations, {
    profilePath: process.env.BENCH_HEAP_PROFILE,
  });
  validate(name, await run());
  console.log(JSON.stringify({ name, opsPerSecond, ...allocation }));
}
if (process.argv[2] === "--case") await child(process.argv[3]);
else {
  assert.ok(!process.env.BENCH_HEAP_PROFILE, "Use --case for heap profiles");
  const selected = Object.keys(cases).filter(
    (name) => !process.env.BENCH_FILTER || new RegExp(process.env.BENCH_FILTER).test(name),
  );
  assert.ok(selected.length, "No matching scenarios");
  const results = new Map(selected.map((name) => [name, []]));
  console.log(
    `Node ${process.version}; ${rounds} rounds; ${iterations} allocation operations; local sources`,
  );
  for (let round = 0; round < rounds; round++) {
    const offset = round % selected.length;
    for (const name of selected.slice(offset).concat(selected.slice(0, offset))) {
      const result = spawnSync(
        process.execPath,
        [...process.execArgv, fileURLToPath(import.meta.url), "--case", name],
        { encoding: "utf8", env: process.env, timeout: 60000 },
      );
      if (result.error || result.status !== 0)
        throw new Error(`${name}: ${result.error ?? result.stderr}`);
      const row = JSON.parse(result.stdout.trim());
      results.get(name).push(row);
      console.log(JSON.stringify({ round: round + 1, ...row }));
    }
  }
  const median = (values) => {
    values.sort((a, b) => a - b);
    const mid = Math.floor(values.length / 2);
    return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
  };
  const summary = [...results].map(([name, rows]) => ({
    name,
    opsPerSecond: Math.round(median(rows.map((r) => r.opsPerSecond))),
    bytesPerOperation: median(rows.map((r) => r.bytesPerOperation)),
  }));
  console.table(summary);
  if (process.env.BENCH_JSON_PATH)
    await writeFile(
      process.env.BENCH_JSON_PATH,
      JSON.stringify(
        {
          runtime: process.version,
          iterations,
          rounds,
          warmup,
          duration,
          summary,
          results: [...results],
        },
        null,
        2,
      ),
    );
}
