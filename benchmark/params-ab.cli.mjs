import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { restBodies } from "./rest-bodies.mjs";
import { measureAllocations } from "./allocations.mjs";

const root = new URL("../../", import.meta.url);
const rounds = Number(process.env.BENCH_ROUNDS ?? 3);
const warmupMs = Number(process.env.BENCH_WARMUP_MS ?? 300);
const durationMs = Number(process.env.BENCH_DURATION_MS ?? 500);
const samples = Number(process.env.BENCH_LATENCY_SAMPLES ?? 10000);
const iterations = Number(process.env.BENCH_ALLOCATION_ITERATIONS ?? 10000);
for (const value of [rounds, warmupMs, durationMs, samples, iterations])
  assert.ok(Number.isSafeInteger(value) && value > 0);
const names = [
  ...Object.keys(restBodies).map((name) => `serializer/${name}`),
  "auth/empty",
  "auth/query",
  "receiver/ascii",
  "receiver/unicode",
];
const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

async function fixture(directory, backend, name) {
  const [kind, variant] = name.split("/");
  const module = await import(new URL(`${backend}-${kind}.mjs`, directory));
  if (kind === "serializer") {
    const body = restBodies[variant];
    const request = {
      protocol: "rest",
      input: {
        method: "POST",
        url: "https://bench.test/",
        body,
        headers: { "content-type": "application/x-www-form-urlencoded" },
      },
    };
    const plugin = module.withSerializer();
    const expected = new URLSearchParams(body).toString();
    return {
      run: () => plugin.onRequest(request),
      verify: (result) => {
        assert.equal(result.input.body, expected);
        assert.equal(request.input.body, body);
      },
    };
  }
  if (kind === "auth") {
    const query = variant === "empty" ? "" : "?tag=a&tag=b&q=hello+world&unicode=%F0%9F%94%90";
    const request = {
      protocol: "rest",
      input: { method: "GET", url: `https://bench.test/items${query}#section` },
    };
    const credentials = {
      type: "api-key",
      location: "query",
      name: "api-key",
      getValue: () => "test + 🔐",
    };
    const expected = new URL(request.input.url);
    expected.searchParams.set(credentials.name, credentials.getValue());
    return {
      run: () => module.applyCredentialsMaybe(request, credentials),
      verify: (result) => {
        assert.equal(result.input.url, expected.href);
      },
    };
  }
  const query =
    variant === "ascii"
      ? "tag=a&tag=b&q=hello+world"
      : "tag=a&tag=b&q=%D0%9F%D1%80%D0%B8%D0%B2%D0%B5%D1%82+%F0%9F%94%90&bad=%FF";
  const raw = { method: "GET", url: `/items?${query}`, headers: {} };
  const receiver = new module.RestReceiver();
  const context = { requestId: "bench", startTime: 0, meta: {}, state: {} };
  const expected = Object.create(null);
  for (const [key, value] of new URLSearchParams(query)) {
    if (expected[key] === undefined) expected[key] = value;
    else if (Array.isArray(expected[key])) expected[key].push(value);
    else expected[key] = [expected[key], value];
  }
  return {
    run: () => receiver.receive(raw, context),
    verify: (result) => assert.deepEqual(result.query, expected),
  };
}

if (process.argv[2] === "--case") {
  const [, , , directory, backend, name] = process.argv;
  const { run, verify } = await fixture(directory, backend, name);
  let sink = run();
  verify(sink);
  const batch = () => {
    for (let i = 0; i < 128; i++) sink = run();
  };
  let deadline = performance.now() + warmupMs;
  do {
    batch();
  } while (performance.now() < deadline);
  let count = 0;
  const start = performance.now();
  do {
    batch();
    count += 128;
  } while (performance.now() - start < durationMs);
  const ops = (count * 1000) / (performance.now() - start);
  const latency = [];
  for (let i = 0; i < samples; i++) {
    const before = performance.now();
    sink = run();
    latency.push((performance.now() - before) * 1000);
  }
  verify(sink);
  latency.sort((a, b) => a - b);
  const allocation = await measureAllocations(
    () => {
      sink = run();
    },
    iterations,
    { synchronous: true },
  );
  verify(sink);
  console.log(
    JSON.stringify({
      ops,
      p50: latency[Math.ceil(samples * 0.5) - 1],
      p95: latency[Math.ceil(samples * 0.95) - 1],
      bytes: allocation.bytesPerOperation,
    }),
  );
} else {
  // Bundle the same source twice; only the hformen import changes in the native control.
  const temporary = await mkdtemp(fileURLToPath(new URL(".params-ab-", import.meta.url)));
  const directory = new URL(`file://${temporary}/`);
  try {
    for (const backend of ["native", "hformen"]) {
      for (const [kind, source] of Object.entries({
        serializer: "hyperttp-serializer/src/plugin.ts",
        auth: "hyperttp-auth/src/auth.ts",
        receiver: "hyperttp-protocol-rest/src/receiver.ts",
      })) {
        await build({
          entryPoints: [fileURLToPath(new URL(source, root))],
          outfile: fileURLToPath(new URL(`${backend}-${kind}.mjs`, directory)),
          bundle: true,
          platform: "neutral",
          format: "esm",
          target: "es2023",
          packages: "external",
          logLevel: "silent",
          plugins:
            backend === "native"
              ? [
                  {
                    name: "native-control",
                    setup(builder) {
                      builder.onResolve({ filter: /^hformen$/ }, () => ({
                        path: "native",
                        namespace: "params-control",
                      }));
                      builder.onLoad({ filter: /.*/, namespace: "params-control" }, () => ({
                        contents:
                          "export const FormParams = URLSearchParams; export const serializeForm = body => new URLSearchParams(body).toString(); export const visitForm = (input, append) => { for (const [key, value] of new URLSearchParams(input)) append(key, value); };",
                        loader: "js",
                      }));
                    },
                  },
                ]
              : process.env.HFORMEN_PATH
                ? [
                    {
                      name: "local-hformen",
                      setup(builder) {
                        builder.onResolve({ filter: /^hformen$/ }, () => ({
                          path: fileURLToPath(new URL(process.env.HFORMEN_PATH, root)),
                          external: true,
                        }));
                      },
                    },
                  ]
                : [],
        });
      }
    }
    const selected = names.filter(
      (name) => !process.env.BENCH_FILTER || new RegExp(process.env.BENCH_FILTER).test(name),
    );
    assert.ok(selected.length, "No matching cases");
    const results = new Map();
    for (let round = 0; round < rounds; round++) {
      for (const name of selected) {
        for (const backend of round % 2 ? ["hformen", "native"] : ["native", "hformen"]) {
          const child = spawnSync(
            process.execPath,
            [fileURLToPath(import.meta.url), "--case", directory.href, backend, name],
            { encoding: "utf8", env: process.env, timeout: 60000 },
          );
          assert.equal(child.status, 0, child.error?.message ?? child.stderr);
          const key = `${name}/${backend}`;
          if (!results.has(key)) results.set(key, []);
          results.get(key).push(JSON.parse(child.stdout));
        }
      }
    }
    const summary = [...results].map(([name, rows]) => ({
      name,
      "ops/s": Math.round(median(rows.map((r) => r.ops))),
      "p50 µs": Number(median(rows.map((r) => r.p50)).toFixed(3)),
      "p95 µs": Number(median(rows.map((r) => r.p95)).toFixed(3)),
      "sampled B/op": Number(median(rows.map((r) => r.bytes)).toFixed(2)),
    }));
    console.log(
      `Node ${process.version}; ${rounds} rounds; fresh process per case/round; identical plugin source; native backend control`,
    );
    console.table(summary);
    if (process.env.BENCH_JSON_PATH)
      await writeFile(
        process.env.BENCH_JSON_PATH,
        JSON.stringify(
          {
            runtime: process.version,
            rounds,
            warmupMs,
            durationMs,
            samples,
            iterations,
            summary,
            results: Object.fromEntries(results),
          },
          null,
          2,
        ),
      );
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
