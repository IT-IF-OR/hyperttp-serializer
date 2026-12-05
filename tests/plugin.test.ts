import type { RequestContext, SendRequest } from "@hyperttp/types";
import { FormParams, serializeForm as publishedSerializeForm } from "hformen";
import { describe, expect, it, vi } from "vitest";
import { withSerializer } from "../src/index.js";
import { serializeForm } from "../src/hformen.js";

type RestInput = {
  body?: unknown;
  headers?: Record<string, string | string[]>;
};

function context(): RequestContext {
  return {
    requestId: "request-id",
    startTime: performance.now(),
    meta: {},
    state: {},
  };
}

async function serializeRest(input: RestInput): Promise<SendRequest<RestInput> | void> {
  const plugin = withSerializer<RestInput>();
  return plugin.onRequest?.({ protocol: "rest", input }) as
    | SendRequest<RestInput>
    | void
    | Promise<SendRequest<RestInput> | void>;
}

describe("serializeForm", () => {
  it("re-exports the published serializer for existing consumers", () => {
    expect(serializeForm).toBe(publishedSerializeForm);
  });

  it("preserves string-hint coercion and propagates getter errors", () => {
    const events: string[] = [];
    const body = {
      get first() {
        events.push("get");
        return {
          [Symbol.toPrimitive](hint: string) {
            events.push(hint);
            return "a + 🔐";
          },
        };
      },
      get second() {
        events.push("throw");
        throw new Error("getter failure");
      },
    };
    expect(() => new URLSearchParams(body as unknown as Record<string, string>)).toThrow(
      "getter failure",
    );
    const expected = events.splice(0);
    expect(() => serializeForm(body)).toThrow("getter failure");
    expect(events).toEqual(expected);
  });

  it("keeps well-formed emoji keys on the fast path without losing native key semantics", () => {
    for (const key of ["🔐", "a🔐b", "😀🔐", "\ud800x", "x\udfff", "\ud800\ud800\udc00"]) {
      const body = { [key]: "Привет 🔐", "\ufffd": "replacement" };
      expect(serializeForm(body)).toBe(new URLSearchParams(body).toString());
    }
    const collision = { "\ud800": "first", "\udfff": "second", "\ufffd": "last", "🔐": "emoji" };
    expect(serializeForm(collision)).toBe(new URLSearchParams(collision).toString());
  });

  it("works independently of plugin request and context", () => {
    expect(serializeForm({ q: "hello world", tags: ["a", "b"], unicode: "🔐" })).toBe(
      "q=hello+world&tags=a%2Cb&unicode=%F0%9F%94%90",
    );
    expect(serializeForm(new Map([["q", "hello world"]]))).toBe("q=hello+world");
    expect(() => serializeForm({ value: Symbol("invalid") })).toThrow(TypeError);
  });
});

describe("withSerializer", () => {
  it("runs in the FORMAT phase in blocking mode", () => {
    const plugin = withSerializer();

    expect(plugin.name).toBe("hyperttp-serializer");
    expect(plugin.phase).toBe("FORMAT");
    expect(plugin.mode).toBe("blocking");
    expect(plugin.enabled?.({})).toBe(true);
  });
  it("serializes REST input.body as JSON and adds the default header", async () => {
    const input: RestInput = { body: { name: "Ada" }, headers: { accept: "application/json" } };
    const result = await serializeRest(input);

    expect(result?.input).toEqual({
      body: '{"name":"Ada"}',
      headers: { accept: "application/json", "content-type": "application/json" },
    });
    expect(input.body).toEqual({ name: "Ada" });
    expect(result?.metadata?.timings).toMatchObject({ serializationMs: expect.any(Number) });
  });

  it("preserves REST form serialization based on headers", async () => {
    const result = await serializeRest({
      body: { query: "hello world", page: "2" },
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=utf-8" },
    });

    expect(result?.input.body).toBe("query=hello+world&page=2");
    expect(result?.input.headers).toEqual({
      "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
    });
  });

  it("matches native form encoding for records and iterable bodies", async () => {
    const inherited = Object.create({ ignored: "value" });
    Object.assign(inherited, { own: "yes" });
    Object.defineProperty(inherited, "hidden", { value: "no", enumerable: false });
    const bodies = [
      {},
      inherited,
      {
        "a b+&=~!*'()": "привет 🔐\r\n",
        empty: "",
        nil: null,
        missing: undefined,
        bool: true,
        number: 42,
        array: [1, 2],
      },
      { "\ud800": "first", "\udfff": "second", "\ufffd": "last" },
      [
        ["a", "1"],
        ["a", "2"],
      ],
      new Map([["a", "hello world"]]),
    ];
    for (const body of bodies) {
      const expected = new URLSearchParams(body as Record<string, string>).toString();
      const result = await serializeRest({
        body,
        headers: { "content-type": "application/x-www-form-urlencoded" },
      });
      expect(result?.input.body).toBe(expected);
    }
  });

  it("matches native form encoding across UTF-16 and generated strings", async () => {
    const check = async (body: Record<string, unknown>) => {
      const result = await serializeRest({
        body,
        headers: { "content-type": "application/x-www-form-urlencoded" },
      });
      expect(result?.input.body).toBe(
        new URLSearchParams(body as Record<string, string>).toString(),
      );
    };
    // Exercise every UTF-16 code unit, including unpaired surrogates, in bounded batches.
    for (let start = 0; start < 65536; start += 256) {
      await check(
        Object.fromEntries(
          Array.from({ length: 256 }, (_, i) => [`field${i}`, String.fromCharCode(start + i)]),
        ),
      );
    }
    let seed = 0x12345678;
    const unit = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed & 0xffff;
    };
    for (let batch = 0; batch < 32; batch++) {
      const body: Record<string, unknown> = Object.create(null);
      for (let i = 0; i < 32; i++) {
        const value = String.fromCharCode(...Array.from({ length: 16 }, unit));
        body[`field${i} +&=é🔐`] = value;
      }
      await check(body);
    }
    await check({ "": "", "a&=+%": "\u0000\r\n~!*'()", value: "\ud800a\udfff\ud800\udc00" });
    await check({ bigint: 123n, nan: NaN, infinity: Infinity, negativeZero: -0 });
  });

  it("preserves form conversion ordering and errors", async () => {
    const events: string[] = [];
    const body = {
      get first() {
        events.push("get first");
        return {
          toString() {
            events.push("convert first");
            return "1";
          },
        };
      },
      get second() {
        events.push("get second");
        return "2";
      },
    };
    new URLSearchParams(body as unknown as Record<string, string>);
    const expected = events.splice(0);
    await serializeRest({ body, headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(events).toEqual(expected);

    for (const invalid of [
      { value: Symbol("secret") },
      { [Symbol("key")]: "value" },
      { [Symbol.iterator]: undefined, id: "1" },
      [["too-short"]],
    ]) {
      await expect(
        serializeRest({
          body: invalid,
          headers: { "content-type": "application/x-www-form-urlencoded" },
        }),
      ).rejects.toBeInstanceOf(TypeError);
    }
    let accessed = false;
    const symbolKey = {
      get [Symbol("key")]() {
        accessed = true;
        return "value";
      },
    };
    await expect(
      serializeRest({
        body: symbolKey,
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }),
    ).rejects.toBeInstanceOf(TypeError);
    expect(accessed).toBe(false);
  });

  it("ignores inherited and non-enumerable content-type headers", async () => {
    const headers = Object.create({ "Content-Type": "application/x-www-form-urlencoded" });
    Object.defineProperty(headers, "CONTENT-TYPE", { value: "text/plain", enumerable: false });
    headers.accept = "application/json";
    const result = await serializeRest({ body: { id: 1 }, headers });
    expect(result?.input.body).toBe('{"id":1}');
    expect(result?.input.headers).toEqual({
      accept: "application/json",
      "content-type": "application/json",
    });
    expect(Object.hasOwn(headers, "content-type")).toBe(false);
  });

  it("uses the first case-insensitive content-type and its first array value", async () => {
    const headers = {
      "Content-Type": ["application/x-www-form-urlencoded", "application/json"],
      "CONTENT-TYPE": "text/plain",
    };
    const result = await serializeRest({ body: { id: "1" }, headers });
    expect(result?.input.body).toBe("id=1");
    expect(result?.input.headers).toEqual(headers);
    expect(result?.input.headers).not.toBe(headers);
  });

  it("does not serialize non-REST requests or already serialized REST bodies by default", async () => {
    const plugin = withSerializer();

    expect(
      await plugin.onRequest?.({ protocol: "rpc", input: { body: { value: 1 } } }),
    ).toBeUndefined();
    expect(
      await plugin.onRequest?.({ protocol: "rest", input: { body: "already serialized" } }),
    ).toBeUndefined();
  });

  it("leaves native URLSearchParams bodies at the native fetch boundary", async () => {
    const body = new URLSearchParams([
      ["q", "hello world"],
      ["q", "🔐"],
    ]);
    for (const headers of [undefined, { "content-type": "application/x-www-form-urlencoded" }]) {
      expect(await serializeRest({ body, headers })).toBeUndefined();
    }
    const request = new Request("https://example.test/", { method: "POST", body });
    expect(request.headers.get("content-type")).toBe(
      "application/x-www-form-urlencoded;charset=UTF-8",
    );
    expect(await request.text()).toBe(body.toString());
  });

  it("serializes FormParams to a string instead of passing it through as a native body", async () => {
    const body = new FormParams([
      ["q", "hello world"],
      ["q", "🔐"],
    ]);
    const result = await serializeRest({
      body,
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(result?.input.body).toBe(new URLSearchParams(Array.from(body)).toString());
    expect(Array.from(body)).toEqual([
      ["q", "hello world"],
      ["q", "🔐"],
    ]);
    const request = new Request("https://example.test/", {
      method: "POST",
      headers: result?.input.headers as Record<string, string>,
      body: result?.input.body as string,
    });
    expect(request.headers.get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(await request.text()).toBe("q=hello+world&q=%F0%9F%94%90");
  });

  it("supports protocol-neutral body callbacks", async () => {
    type RpcInput = { payload: unknown; encoding?: string };
    const requestCtx = context();
    const shouldSerialize = vi.fn(
      (request: SendRequest<RpcInput>, ctx?: RequestContext): boolean => {
        expect(ctx).toBe(requestCtx);
        return request.protocol === "rpc";
      },
    );
    const getBody = vi.fn((request: SendRequest<RpcInput>) => request.input.payload);
    const serialize = vi.fn((body: unknown) => `encoded:${JSON.stringify(body)}`);
    const setBody = vi.fn(
      (request: SendRequest<RpcInput>, body: string): SendRequest<RpcInput> => ({
        ...request,
        input: { ...request.input, payload: body, encoding: "custom" },
      }),
    );
    const plugin = withSerializer<RpcInput, string>({
      shouldSerialize,
      getBody,
      serialize,
      setBody,
    });
    const request: SendRequest<RpcInput> = {
      protocol: "rpc",
      input: { payload: { id: 3 } },
    };

    const result = await plugin.onRequest?.(request, undefined, requestCtx);

    expect(result && "input" in result ? result.input : undefined).toEqual({
      payload: 'encoded:{"id":3}',
      encoding: "custom",
    });
    expect(shouldSerialize).toHaveBeenCalledWith(request, requestCtx);
    expect(getBody).toHaveBeenCalledWith(request, requestCtx);
    expect(serialize).toHaveBeenCalledWith({ id: 3 }, request, requestCtx);
    expect(setBody).toHaveBeenCalledWith(request, 'encoded:{"id":3}', requestCtx);
    expect(requestCtx.meta.serializationMs).toEqual(expect.any(Number));
  });

  it("keeps frozen original request, headers and timing metadata unchanged", async () => {
    const timings = Object.freeze({ beforeMs: 1 });
    const metadata = Object.freeze({ source: "original", timings });
    const headers = Object.freeze({ accept: "application/json" });
    const input = Object.freeze({ body: Object.freeze({ id: 1 }), headers });
    const request = Object.freeze({ protocol: "rest", input, metadata });
    const plugin = withSerializer();
    const result = await plugin.onRequest?.(request);
    expect(result && "input" in result ? result.input : undefined).toEqual({
      body: '{"id":1}',
      headers: { accept: "application/json", "content-type": "application/json" },
    });
    expect(result && "metadata" in result ? result.metadata : undefined).toMatchObject({
      source: "original",
      timings: { beforeMs: 1, serializationMs: expect.any(Number) },
    });
    expect(request.metadata).toBe(metadata);
    expect(request.metadata.timings).toBe(timings);
    expect(request.input.headers).toBe(headers);
    expect(timings).toEqual({ beforeMs: 1 });
  });

  it("does not mutate a frozen request returned by a custom setter", async () => {
    const metadata = Object.freeze({ source: "custom", timings: Object.freeze({ beforeMs: 1 }) });
    const shared = Object.freeze({ protocol: "custom", input: "encoded", metadata });
    const plugin = withSerializer<number | string, string>({
      shouldSerialize: () => true,
      serialize: () => "encoded",
      setBody: () => shared,
    });
    const result = await plugin.onRequest?.({ protocol: "custom", input: 42 });
    expect(result).not.toBe(shared);
    expect(shared.metadata).toBe(metadata);
    expect(shared.metadata.timings).toEqual({ beforeMs: 1 });
    expect(result && "metadata" in result ? result.metadata : undefined).toMatchObject({
      source: "custom",
      timings: { beforeMs: 1, serializationMs: expect.any(Number) },
    });
  });

  it("keeps metadata returned by a custom setBody callback", async () => {
    type Input = { value: unknown };
    const plugin = withSerializer<Input, string>({
      shouldSerialize: () => true,
      getBody: (request) => request.input.value,
      serialize: String,
      setBody: (request, body) => ({
        ...request,
        input: { value: body },
        metadata: { source: "custom", timings: { beforeMs: 1 } },
      }),
    });

    const result = await plugin.onRequest?.({ protocol: "custom", input: { value: 42 } });

    expect(result && "metadata" in result ? result.metadata : undefined).toMatchObject({
      source: "custom",
      timings: { beforeMs: 1, serializationMs: expect.any(Number) },
    });
  });
});
