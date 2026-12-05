import type { HyperPlugin, RequestContext, SendRequest } from "@hyperttp/types";
import { serializeForm } from "hformen";

/**
 * @ru REST-заголовки, поддерживающие одиночные и многозначные значения.
 * @en REST headers supporting single and multi-value entries.
 */
type RestHeaders = Record<string, string | string[]>;
/**
 * @ru Объектный REST-вход, допускающий тело и заголовки.
 * @en Object REST input that can contain a body and headers.
 */
type RestInput = Record<string, unknown> & {
  /**
   * @ru Тело REST-запроса до или после сериализации.
   * @en REST request body before or after serialization.
   */
  body?: unknown;
  /**
   * @ru Заголовки REST-запроса, используемые для выбора формата.
   * @en REST request headers used to choose the format.
   */
  headers?: RestHeaders;
};

/**
 * @ru Настройки получения, сериализации и записи тела запроса.
 * @en Options for obtaining, serializing, and writing a request body.
 */
export interface SerializerOptions<TInput = unknown, TSerialized = unknown> {
  /**
   * @ru Определяет, требуется ли сериализовать данный запрос.
   * @en Determines whether this request should be serialized.
   */
  shouldSerialize?: (request: SendRequest<TInput>, ctx?: RequestContext) => boolean;
  /**
   * @ru Извлекает значение тела из запроса.
   * @en Extracts the body value from the request.
   */
  getBody?: (request: SendRequest<TInput>, ctx?: RequestContext) => unknown;
  /**
   * @ru Записывает сериализованное тело и возвращает обновлённый запрос.
   * @en Writes the serialized body and returns the updated request.
   */
  setBody?: (
    request: SendRequest<TInput>,
    body: TSerialized,
    ctx?: RequestContext,
  ) => SendRequest<TInput>;
  /**
   * @ru Преобразует извлечённое тело в передаваемое значение.
   * @en Converts the extracted body into the value to send.
   */
  serialize?: (body: unknown, request: SendRequest<TInput>, ctx?: RequestContext) => TSerialized;
}

/**
 * @ru REST-запрос с объектным входом, который может содержать тело и заголовки.
 * @en REST request with an object input that can contain a body and headers.
 */
export interface SerializableRequest extends SendRequest<RestInput, "rest"> {}

declare module "@hyperttp/types" {
  interface HyperClientOptions {
    serializer?: SerializerOptions;
  }
}

/**
 * @ru Возвращает объектный REST-вход или пустой объект для не-объектного входа.
 * @en Returns an object REST input or an empty object for non-object input.
 */
function restInput<TInput>(request: SendRequest<TInput>): RestInput {
  return request.input !== null && typeof request.input === "object"
    ? (request.input as RestInput)
    : {};
}

/**
 * @ru Находит первое собственное имя заголовка без учёта регистра.
 * @en Finds the first own header name case-insensitively.
 */
function getHeader(headers: RestHeaders, name: string): string | undefined {
  for (const key in headers) {
    if (Object.hasOwn(headers, key) && key.toLowerCase() === name) {
      const value = headers[key];
      return Array.isArray(value) ? value[0] : value;
    }
  }
  return undefined;
}

/**
 * @ru Проверяет, может ли значение быть сериализовано встроенным REST-сериализатором.
 * @en Checks whether a value can be serialized by the built-in REST serializer.
 */
function isSerializableObject(body: unknown): body is Record<string, unknown> {
  return (
    typeof body === "object" &&
    body !== null &&
    !(body instanceof Uint8Array) &&
    !(body instanceof ArrayBuffer) &&
    !(typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) &&
    !(typeof FormData !== "undefined" && body instanceof FormData) &&
    !(typeof Blob !== "undefined" && body instanceof Blob) &&
    !("pipe" in body && typeof body.pipe === "function")
  );
}

/**
 * @ru Извлекает тело из REST-запроса по умолчанию.
 * @en Extracts the body from a REST request by default.
 */
function defaultGetBody<TInput>(request: SendRequest<TInput>): unknown {
  return request.protocol === "rest" ? restInput(request).body : undefined;
}

/**
 * @ru Выбирает по умолчанию только REST-запросы с сериализуемым объектным телом.
 * @en Selects only REST requests with serializable object bodies by default.
 */
function defaultShouldSerialize<TInput>(request: SendRequest<TInput>): boolean {
  return request.protocol === "rest" && isSerializableObject(defaultGetBody(request));
}

/**
 * @ru Сериализует тело по умолчанию как JSON или URL-кодированную форму согласно Content-Type.
 * @en Serializes a body as JSON or a URL-encoded form according to Content-Type by default.
 */
function defaultSerialize<TInput>(body: unknown, request: SendRequest<TInput>): unknown {
  const contentType = getHeader(restInput(request).headers ?? {}, "content-type");
  if (!contentType || contentType.includes("application/json")) return JSON.stringify(body);
  if (contentType.includes("application/x-www-form-urlencoded")) {
    return serializeForm(body as object);
  }
  return body;
}

/**
 * @ru Возвращает копию REST-запроса с новым телом и JSON Content-Type при необходимости.
 * @en Returns a REST-request copy with a new body and JSON Content-Type when needed.
 */
function defaultSetBody<TInput>(request: SendRequest<TInput>, body: unknown): SendRequest<TInput> {
  const input = restInput(request);
  const headers = { ...input.headers };
  const contentType = getHeader(headers, "content-type");
  if (!contentType || contentType.includes("application/json")) {
    headers["content-type"] = "application/json";
  }

  return {
    ...request,
    input: { ...input, headers, body } as TInput,
  };
}

/**
 * @ru Создаёт блокирующий FORMAT-плагин сериализации тела запроса.
 * @en Creates a blocking FORMAT-phase request-body serialization plugin.
 */
export function withSerializer<TInput = unknown, TSerialized = unknown>(
  options: SerializerOptions<TInput, TSerialized> = {},
): HyperPlugin<TInput> {
  const shouldSerialize = options.shouldSerialize ?? defaultShouldSerialize;
  const getBody = options.getBody ?? defaultGetBody;
  const serialize = options.serialize ?? defaultSerialize;
  const setBody = options.setBody ?? defaultSetBody;

  return {
    name: "hyperttp-serializer",
    phase: "FORMAT",
    mode: "blocking",
    enabled: () => true,
    onRequest(request, _pluginCtx, requestCtx): SendRequest<TInput> | void {
      if (!shouldSerialize(request, requestCtx)) return;

      const start = performance.now();
      const serializedBody = serialize(getBody(request, requestCtx), request, requestCtx);
      const updatedRequest = setBody(request, serializedBody as TSerialized, requestCtx);
      const serializationMs = performance.now() - start;
      const metadata = {
        ...updatedRequest.metadata,
        timings: {
          ...((updatedRequest.metadata as Record<string, unknown> | undefined)?.timings as
            | object
            | undefined),
          serializationMs,
        },
      };
      if (requestCtx) requestCtx.meta.serializationMs = serializationMs;

      if (setBody === defaultSetBody) {
        // The default setter owns this new request; custom setters may return shared objects.
        (updatedRequest as { metadata?: SendRequest<TInput>["metadata"] }).metadata = metadata;
        return updatedRequest;
      }
      return { ...updatedRequest, metadata };
    },
  };
}
