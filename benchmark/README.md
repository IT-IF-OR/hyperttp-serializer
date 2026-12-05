# Serializer benchmarks

This directory contains synthetic microbenchmarks for the serializer and related parameter paths. They are local measurements, not application, network, or production-performance results.

## Run

Install dependencies with Bun, then run the current harnesses from the package root:

```sh
# Isolated serializer stages and form-encoding comparisons
bun run benchmark

# Focus the stage harness and shorten a local smoke run
BENCH_FILTER='^plugin/default$' BENCH_ROUNDS=1 BENCH_WARMUP_MS=10 BENCH_DURATION_MS=20 BENCH_ALLOCATION_ITERATIONS=10 bun run benchmark

# Controlled hformen-versus-native parameter comparison
node --import tsx benchmark/params-ab.cli.mjs

# Focus and shorten the controlled comparison
BENCH_FILTER='^serializer/login$' BENCH_ROUNDS=1 BENCH_WARMUP_MS=10 BENCH_DURATION_MS=20 BENCH_LATENCY_SAMPLES=10 BENCH_ALLOCATION_ITERATIONS=10 node --import tsx benchmark/params-ab.cli.mjs
```

Both runnable harnesses accept these environment variables where applicable:

- `BENCH_FILTER`: regular expression selecting scenario names.
- `BENCH_ROUNDS`: number of complete rounds.
- `BENCH_WARMUP_MS` and `BENCH_DURATION_MS`: warm-up and timed-throughput durations in milliseconds.
- `BENCH_ALLOCATION_ITERATIONS`: operations sampled for allocation estimates.
- `BENCH_JSON_PATH`: write the complete results as JSON.
- `BENCH_LATENCY_SAMPLES`: number of per-operation latency samples in `params-ab.cli.mjs`.
- `BENCH_HEAP_PROFILE`: stage-harness heap profile path; use only with `stages.bench.mjs --case <scenario>`.
- `HFORMEN_PATH`: optional module path, relative to the package root, used by the hformen side of `params-ab.cli.mjs`.

Examples:

```sh
BENCH_FILTER='^compare/8/(ascii|unicode)/' BENCH_ROUNDS=5 BENCH_JSON_PATH=/tmp/serializer-stages.json bun run benchmark

HFORMEN_PATH=../hformen/dist/index.js BENCH_JSON_PATH=/tmp/serializer-params.json node --import tsx benchmark/params-ab.cli.mjs
```

## Harnesses and interpretation

- `stages.bench.mjs` measures serializer stages, plugin paths, and form-encoding controls. It validates output outside the timed loop and runs each scenario in a fresh child process for every round. Its `fast-querystring` and Node `querystring` controls use their own output contracts; only like-for-like outputs should be compared.
- `params-ab.cli.mjs` bundles the same source for two backends. The native control replaces the `hformen` import with `URLSearchParams`; it then alternates backend order and uses a fresh child process per case and round. This is the controlled native comparison, not a comparison with unrelated plugin builds.
- `allocations.mjs` uses V8 heap sampling. `sampled B/op` is an estimate based on sampled allocations, not an exact allocation counter. Treat small differences as noise unless repeated runs agree.
- `rest-bodies.mjs` contains frozen, synthetic request-shaped fixtures only. They do not contain captured credentials or personal data, and they do not represent the RestSender, transport, or network pipeline.

The stage figures are intentionally **non-additive**: isolated operations and complete hooks allocate and execute in different contexts. Throughput, latency, and allocation samples are separate measurements. All benchmark controls are called synchronously where their API is synchronous; the harness awaits results only to support the plugin interface consistently. Do not infer end-to-end latency, GC behavior, or cross-runtime performance from a single run. Repeat representative commands on the target runtime and machine, retain raw JSON, and compare medians across equivalent configurations.
