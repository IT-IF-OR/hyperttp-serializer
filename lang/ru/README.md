# @hyperttp/serializer

[English](https://github.com/IT-IF-OR/hyperttp-serializer) · [Русский](https://github.com/IT-IF-OR/hyperttp-serializer/blob/main/lang/ru/README.md)

Сериализация тела запроса для Hyperttp. По умолчанию обрабатываются REST JSON и URL-кодированные формы; синхронные callback адаптируют извлечение, кодирование и запись для других протоколов. Плагин не разбирает ответы.

## Установка

```bash
npm install @hyperttp/serializer
# или
bun add @hyperttp/serializer
```

Текущая peer dependency — `@hyperttp/types` `^0.5.8`; кодирование форм использует runtime-зависимость `hformen` `^0.1.3`. Для примеров с клиентом также нужен `hyperttp`.

## Использование

```ts
import { HyperClient } from "hyperttp";
import { withSerializer } from "@hyperttp/serializer";

const client = new HyperClient({
  builtInPlugins: false,
  plugins: [withSerializer()],
});
```

Пример отключает автоматические встроенные плагины для явной регистрации. Текущий `HyperClient` уже регистрирует этот плагин по умолчанию и передаёт фабрике конфигурацию `serializer`. При включённых встроенных плагинах настраивайте это поле вместо регистрации второго экземпляра. Вручную зарегистрированный `withSerializer()` читает только параметры своей фабрики, а не конфигурацию клиента. Создавайте отдельный плагин для независимого Core; для производных ядер используйте фабрики.

После регистрации плагин всегда включён, работает в фазе `FORMAT` и режиме `blocking`, настройки `enabled` нет. Чтобы пропускать запросы, используйте `shouldSerialize`, либо не регистрируйте плагин вовсе.

## Стандартное поведение REST

- Преобразуются только запросы `protocol === "rest"` с подходящим объектом в `input.body`. Запросы не-REST, примитивы и уже сериализованные строки пропускаются.
- Стандартная проверка исключает `Uint8Array` (включая Node Buffer), ArrayBuffer, URLSearchParams, FormData, Blob и объекты с вызываемым `pipe`. Это **не** универсальная проверка потоков или бинарных данных: другие типизированные представления, Web ReadableStream и произвольные классы могут пройти её. Для явной передачи таких значений без преобразования задайте собственный `shouldSerialize`.
- Без Content-Type либо при наличии регистрозависимой подстроки `application/json` используется `JSON.stringify`. Setter записывает строчный `content-type: application/json`, заменяя параметры в этой записи; существующие ключи другого регистра сохраняются.
- Значение с подстрокой `application/x-www-form-urlencoded` использует `hformen.serializeForm`. Имена заголовков сравниваются без учёта регистра; берётся первый подходящий собственный перечисляемый ключ и первое значение его массива. Регистр значений media type не нормализуется.
- При других Content-Type тело не меняется, хотя выбранный запрос всё равно копируется и получает тайминг. Кодирования multipart нет.

Для URL-кодированной формы явно задайте Content-Type:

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
// Закодированное тело: query=hello+world&page=2
```

Преобразование формы использует строковое приведение в стиле URLSearchParams, а не рекурсивный JSON или скобочную нотацию. Массивы в значениях объекта превращаются в строки через запятую; `null` и `undefined` — в соответствующие строковые литералы. Итерируемые пары позволяют повторять ключи. Нативные тела URLSearchParams передаются транспорту без преобразования; объекты hformen FormParams кодируются в строки. Некорректные значения/getter могут вызвать исключения.

## Настройки и другие протоколы

Из корня экспортируются `withSerializer`, `SerializerOptions<TInput = unknown, TSerialized = unknown>` и `SerializableRequest` (последние два — типы). `SerializableRequest` описывает REST-запрос с объектным входом, необязательным телом и заголовками в виде record. Публичного экспорта пакета `serializeForm` или `./hformen` нет; для отдельного кодировщика используйте непосредственно пакет `hformen`.

Все callback **синхронные** и получают один и тот же необязательный `RequestContext`. Возврат Promise не является API асинхронной сериализации.

| Настройка | По умолчанию | Контракт |
| --- | --- | --- |
| `shouldSerialize(request, context?)` | Проверка объектного тела REST | Булево значение; при false кодирование и измерение не выполняются. |
| `getBody(request, context?)` | REST `input.body` | Извлекает значение для кодирования. |
| `serialize(body, request, context?)` | Выбор JSON/формы выше | Возвращает `TSerialized`. |
| `setBody(request, body, context?)` | Копирование REST input и headers | Возвращает обновлённый `SendRequest<TInput>`. |

Для другого протокола переопределяйте выбор, извлечение и запись вместе:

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

Это политика сериализации, а не RPC-протокол или транспорт. Соответствующий протокол/транспорт регистрируется отдельно. Переопределение только `serialize` не заставит стандартную REST-проверку принимать другие протоколы.

## Мутация, ошибки и тайминг

Стандартный setter возвращает поверхностные копии запроса, input и headers, не изменяя оригиналы. Вложенное тело глубоко не копируется; за мутации внутри пользовательских callback отвечает вызывающий код. Запрос, возвращённый пользовательским setter, также копируется перед добавлением метаданных тайминга с сохранением остальных полей metadata/timings.

Выбранные запросы получают `metadata.timings.serializationMs`; при наличии RequestContext также записывается `context.meta.serializationMs`. Измеряемый интервал включает извлечение тела, сериализацию и запись, но исключает проверку выбора и последующую сборку метаданных. Это длительность по часам среды, а не измерение аллокаций или гарантия производительности.

Исключения callback и ошибки JSON/формы распространяются через pipeline запроса. Циклический JSON, неподдерживаемые JSON-значения вроде BigInt и выбрасывающие исключения getter не восстанавливаются молча. За безопасность потоков и прикладное кодирование отвечает вызывающий код.

## Тестирование

Установите зависимости разработки: `bun install`. Установите Node.js, Bun и Deno, затем один раз установите Chromium: `bunx playwright install chromium` (в CI могут также потребоваться системные зависимости: `bunx playwright install-deps chromium`). Deno запускается с полными разрешениями (`-A`) и использует существующий локальный `node_modules`.

Один и тот же общий набор тестов запускается в Node.js, Bun, Deno и настоящем headless Chromium. Конфигурация браузера объединяется с базовой без полифиллов Node и исключения тестов.

```sh
bun run test:node
bun run test:bun
bun run test:deno
bun run test:browser
bun run test:all
```

## Лицензия

MIT © dirold2
