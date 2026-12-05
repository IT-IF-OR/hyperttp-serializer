# @hyperttp/serializer

[English](https://github.com/IT-IF-OR/hyperttp-serializer) · [Русский](https://github.com/IT-IF-OR/hyperttp-serializer/blob/main/lang/ru/README.md)

Request-body serialization for Hyperttp. Defaults handle REST JSON and URL-encoded forms; synchronous callbacks adapt extraction, encoding, and writing to other protocols. This plugin does not parse responses.

## Installation

```bash
npm install @hyperttp/serializer
# or
bun add @hyperttp/serializer
```

The current peer dependency is `@hyperttp/types` `^0.5.8`; form encoding uses the runtime dependency `hformen` `^0.1.3`. Client examples also require `hyperttp`.

## Usage

```ts
import { HyperClient } from "hyperttp";
import { withSerializer } from "@hyperttp/serializer";

const client = new HyperClient({
  builtInPlugins: false,
  plugins: [withSerializer()],
});
```

The example disables automatic built-ins to show explicit registration. The current `HyperClient` already registers this plugin by default and passes its `serializer` configuration to the factory. With built-ins enabled, configure that field instead of registering a second instance. A manually registered `withSerializer()` reads only its factory options, not client configuration. Create a fresh plugin per independent Core; use factories for derived cores.

The plugin is always enabled once registered, runs in phase `FORMAT` with mode `blocking`, and exposes no `enabled` option. Use `shouldSerialize` to skip selected requests or omit the plugin entirely.

## Default REST behavior

- Only `protocol === "rest"` requests with a selected object in `input.body` are transformed. Non-REST requests and primitive/already serialized string bodies are skipped.
- The default object guard excludes `Uint8Array` (including Node Buffer), ArrayBuffer, URLSearchParams, FormData, Blob, and objects with a callable `pipe`. It is **not** a general stream or binary detector: other typed views, Web ReadableStream, and arbitrary classes may pass the guard. Pass such values through explicitly with a custom `shouldSerialize` policy.
- With no Content-Type, or a value containing the case-sensitive substring `application/json`, encoding uses `JSON.stringify`. The setter writes lowercase `content-type: application/json`, replacing parameters in that entry; differently cased existing header keys are retained.
- A value containing `application/x-www-form-urlencoded` uses `hformen.serializeForm`. Header names are matched case-insensitively; the first matching own enumerable key and its first array value are used. Media-type values are not normalized for case.
- Other Content-Type values leave the body as-is, although the selected request still passes through copying and timing. No multipart encoding is provided.

For URL-encoded forms, set the Content-Type explicitly:

```ts
import { HyperClient } from "hyperttp";
import { withSerializer } from "@hyperttp/serializer";

const client = new HyperClient({
  builtInPlugins: false,
  plugins: [withSerializer()],
});

await client.post(
  "https://example.com/search",
  { query: "hello world", page: "2" },
  { headers: { "content-type": "application/x-www-form-urlencoded" } },
);
// Encoded body: query=hello+world&page=2
```

Form conversion follows URLSearchParams-style string coercion, not recursive JSON or bracket notation. Arrays in record values become comma-separated strings; `null` and `undefined` become literal strings. Iterable pairs can represent repeated keys. Native URLSearchParams bodies are passed through to the transport; hformen FormParams objects are encoded to strings. Invalid values/getters can throw.

## Options and custom protocols

The root exports `withSerializer`, `SerializerOptions<TInput = unknown, TSerialized = unknown>`, and `SerializableRequest` (the latter two are types). `SerializableRequest` describes a REST request with object input, optional body, and record headers. There is no public `serializeForm` or `./hformen` package export; use the `hformen` package directly if you need its encoder.

All callbacks are **synchronous** and receive the same optional `RequestContext`. Returning a Promise is not an asynchronous serialization API.

| Option | Default | Contract |
| --- | --- | --- |
| `shouldSerialize(request, context?)` | REST object-body guard | Boolean; when false, no encoding or timing is performed. |
| `getBody(request, context?)` | REST `input.body` | Extracts the value to encode. |
| `serialize(body, request, context?)` | JSON/form selection above | Returns `TSerialized`. |
| `setBody(request, body, context?)` | Copy REST input and headers | Returns the updated `SendRequest<TInput>`. |

For another protocol, override selection, extraction, and writing together:

```ts
import { withSerializer } from "@hyperttp/serializer";

type RpcInput = { payload: unknown; encoding?: string };

const plugin = withSerializer<RpcInput, string>({
  shouldSerialize: (request) => request.protocol === "rpc",
  getBody: (request) => request.input.payload,
  serialize: (body) => `encoded:${JSON.stringify(body)}`,
  setBody: (request, body) => ({
    ...request,
    input: { ...request.input, payload: body, encoding: "custom" },
  }),
});
```

This creates a serializer policy, not an RPC protocol or transport. Register the corresponding protocol/transport separately. Overriding only `serialize` does not make the default REST guard accept other protocols.

## Mutation, errors, and timing

The default setter returns shallow copies of the request, input, and headers rather than mutating them. Nested bodies are not deep-cloned; custom callbacks are responsible for their own mutations. A request returned by a custom setter is also copied before timing metadata is attached, preserving its other metadata/timing fields.

Selected requests receive `metadata.timings.serializationMs`; when a RequestContext exists, `context.meta.serializationMs` is also assigned. The measured interval includes body extraction, serialization, and writing, but excludes the guard and subsequent metadata assembly. It is a runtime-clock duration, not an allocation measurement or performance guarantee.

Callback exceptions and JSON/form serialization failures propagate through the request pipeline. Circular JSON, unsupported JSON values such as BigInt, and throwing getters are not silently recovered. Stream safety and application-specific encodings remain the caller's responsibility.

## Testing

Install development dependencies with `bun install`. Install Node.js, Bun, and Deno, then provision Chromium once with `bunx playwright install chromium` (CI hosts may also need `bunx playwright install-deps chromium`). Deno runs with full permissions (`-A`) and uses the existing local `node_modules`.

Run the same shared test suite in Node.js, Bun, Deno, and real headless Chromium. The browser config merges the base config without Node polyfills or test exclusions.

```sh
bun run test:node
bun run test:bun
bun run test:deno
bun run test:browser
bun run test:all
```

## License

MIT © dirold2
