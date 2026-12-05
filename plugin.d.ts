import type { HyperPlugin, RequestContext, SendRequest } from "@hyperttp/types";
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
    setBody?: (request: SendRequest<TInput>, body: TSerialized, ctx?: RequestContext) => SendRequest<TInput>;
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
export interface SerializableRequest extends SendRequest<RestInput, "rest"> {
}
declare module "@hyperttp/types" {
    interface HyperClientOptions {
        serializer?: SerializerOptions;
    }
}
/**
 * @ru Создаёт блокирующий FORMAT-плагин сериализации тела запроса.
 * @en Creates a blocking FORMAT-phase request-body serialization plugin.
 */
export declare function withSerializer<TInput = unknown, TSerialized = unknown>(options?: SerializerOptions<TInput, TSerialized>): HyperPlugin<TInput>;
export {};
//# sourceMappingURL=plugin.d.ts.map