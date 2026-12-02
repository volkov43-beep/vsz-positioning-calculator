# Файл испытания vsz-trial 1.0

## Конверт

Один файл UTF-8 переносит одну линию испытания. На верхнем уровне обязательны ровно четыре ключа. Читатель возвращает полностью проверенную отдельную запись либо адресную диагностику. Действующее испытание в операцию чтения не передаётся. [Исполняемый контракт](../../src/storage/file.ts)

| Ключ | Значение |
| --- | --- |
| `format`, `formatVersion` | Строки `"vsz-trial"`, `"1.0"`. |
| `payload.trial` | Текущая редакция исходников, реквизитов и сеанса планирования. |
| `payload.runs`, `payload.reports` | Упорядоченные массивы зафиксированной истории. Для нового черновика оба равны `[]`. |
| `integrity.algorithm`, `integrity.digest` | `SHA-256` и 64 строчные шестнадцатеричные цифры. Вход хеша — UTF-8 канонического JSON (RFC 8785) объекта `{format, formatVersion, payload}`. |

Порядок ключей и внешние пробелы JSON на хеш не влияют. Порядок элементов массива и каждая кодовая точка строк влияют. Для `inputDigest` ядро по-прежнему хеширует отдельный `AxisInputs` соответствующей редакции. Источником доверия к автору ни один из этих хешей не служит. [Проверки чтения](storage-validation.md)

Полный синтетический черновик содержит обе серии и вычисленную контрольную сумму `d8c5d4f03ce97eb3e0d520ca9b97f69c0b43db58369f200720fe2ce335b6e80f`. Его открывает тот же читатель, что обрабатывает остальные проверочные записи. [Скачать пример](examples/synthetic-draft.json) · [Проверка примера](../../tests/storage/file.test.ts)

## Исходники и запись

В колонке «Файл» пути даны от `payload.trial`. Для перечисленных неизменённых полей при чтении создаётся отдельная копия с тем же типом и значением. Объекты закрыты по составу ключей. Проект 05-2 описывал предметные сущности до появления работающего редактора. Контракт уточнён до первого публичного выпуска обмена. Пример 05-2 с пустыми `axis`, `method` и плоским `observations` текущий читатель отклоняет. Автоматической миграции такой структуры нет. [Проект 05-2](../architecture/data-model.md) · [Адаптер испытания](../../src/storage/trial.ts)

| Сущность 05-2 | Действующая модель | Файл и восстановление |
| --- | --- | --- |
| Идентичность, редакции, даты | `AxisRequest.trialId/inputRevision/origin`, `TrialRecord.trialId/recordRevision/basisRevision/planBasisRevision/createdAt/updatedAt` | Одно поле `trialId` для двух владельцев. `inputRevision` — безопасное целое от 1. Остальные редакции — непустые строковые токены, `planBasisRevision` допускает `null`. UTC-время с `Z` хранится исходной строкой. `origin` равен `{kind:"measurement"}` либо `{kind:"synthetic",sourceId}`. Источник T06 обязателен и наследуется. |
| Состояние ввода, наименование, дата измерения | В UI ещё нет отдельной команды «передано на проверку». Наименование и дату пользователь вводит в `TrialRecord.reportMeta` | `entryStatus` принимает `draft` по умолчанию или явно заданный `submitted` и возвращается отдельно. `reportMeta.title/date` — единственные исходные строки этих реквизитов. Некорректная календарная строка в пользовательском поле остаётся доступной для исправления. |
| `method`, вид, обозначение и полный ход оси | `AxisInputs.profile/axis` | `inputs.profile` содержит `executionPurpose=research-demo`, `profileId=gost-27843-2006-linear-axis-le-2000-v1`, `profileVersion=1` (строка), `sdMethod=sample-n-minus-1`, `numericalPolicyVersion=vsz-num-0.2`. В `inputs.axis` — `kind=linear`, `name` и `fullTravelMm` (строка либо `null`). Исходная единица хода и целей закреплена именами полей в мм. Утверждение метода или одобрение бюджета из файла недоступно. |
| Строка позиции, `order`, координата | Элемент `AxisInputs.positions` | `inputs.positions[]` хранит уникальный `positionId`, исходный `targetMm` и две серии. Порядок задаёт индекс массива. Одинаковые физические координаты с разными ID или незаконченная строка координаты сохраняются как данные черновика. |
| `observations`, адрес, исходник, единица | `PositionInput.observations.{up,down}`, `Observation` | В каждой серии ровно пять объектов `{repeat,raw,sourceUnit}`. `repeat` — уникальное целое 1–5 внутри серии. Адрес складывается из ID родительской позиции, направления и номера повтора. Исходный порядок массива сохраняется, включая случай переставленных повторов. `raw` — любая допустимая строка JSON в пределах ресурсов или `null`. `sourceUnit` — `mm` или `um`. |
| Признак валидности и нормализованная величина | Вычисляются проверкой ввода и ядром по требованию | Читатель не дописывает `state` и `normalized` в исходник. Черновик допускает пропуск, пробел, буквы, `-0`, `1e-`, `−0,00100` и длинные строки. При следующей проверке приложение использует тот же адрес, единицу и исходную строку. |
| Неразобранный пакет `pendingBatches` | Отдельной очереди в редакторе нет | Адресный конфликт, неизвестная единица, отсутствующий обязательный ключ, тип вне схемы или пакет `pendingBatches` дают отказ до замены записи. Часть строк из отклонённого файла в действующую матрицу не переносится. |
| Паспорт, прибор, условия, отчётные реквизиты | `TrialRecord.machine`, `conditions.fields`, `reportMeta` | Три раздельных словаря. Каждый присутствующий ключ должен принадлежать своей группе реестра. Все значения — исходные строки. Пустая строка и отсутствие ключа различимы. Свободный текст, единицы и основания возвращаются в исходное поле. |
| Температурные точки | `TrialRecord.conditions.temperatures` | Упорядоченные `{id,location,start,end}`. Непустые ID уникальны внутри записи. `start/end` — введённые строки температуры в °C. |
| Представление и округление | `TrialRecord.presentation` | Три независимых булевых параметра `downFirst/showObservations/showMeanBoth`. Поддержанный набор `locale=ru-RU`, `coordinateUnit=mm`, `deviationUnit=um`, `formatterVersion=demo-1`, `displayStep=null`. Повторное отображение использует эту конфигурацию. |
| Оперативный запрос и состояние экрана | `AxisRequest.runId/missingReportFields`, фокус, выделение, буфер защищённой координаты, открытые окна | `restoreTrial` собирает запрос с `runId="draft"`. Для новой попытки приложение заново определяет реквизиты и запрашивает новый `runId`. Снимок содержит последнюю принятую координату. Выдаваемого результата, временных URI и буфера редактора в нём нет. |

Пример одной серии внутри синтетической позиции `p03`. Смена единицы, знака, состава Unicode или формата отсчёта изменит исходники, даже если после пересчёта часть чисел совпадёт.

```json
[
  {"repeat":1,"raw":"−0,00100","sourceUnit":"mm"},
  {"repeat":2,"raw":"-0","sourceUnit":"um"},
  {"repeat":3,"raw":"1e-","sourceUnit":"um"},
  {"repeat":4,"raw":" ","sourceUnit":"mm"},
  {"repeat":5,"raw":null,"sourceUnit":"um"}
]
```

### Соответствие реквизитов

Имена в средней колонке исчерпывают нынешние поля формы. У каждого ключа источник и место восстановления совпадают. Реестр определяет подпись, единицу, условия показа, группу, принадлежность к защищённой идентичности. [Реестр полей](../../src/web/reportFields.ts) · [Контракт MEETING-03](../meeting-03/report-metadata-contract.md)

| Группа 05-2 | Ключи действующей формы и файла | Смысл при восстановлении |
| --- | --- | --- |
| Паспорт, ориентация, максимальные перемещения, позиционирование | `machine.{name,type,model,manufacturer,serial,year,inventory,spindle,travels,positioner,scale,machineNote}` | Строки идентичности, описания и максимальных перемещений с обозначениями и единицами. |
| Прибор, измерительная линия, точность, основание знака | `conditions.fields.{maker,instrument,instrumentId,components,placement,line,setup,accuracy,calibration,certificate,source,sign}` | Компоненты, номера и установка хранятся как введённый текст. Ссылка на свидетельство — строка. |
| Подготовка, режим | `conditions.fields.{ready,unloaded,unloadedNote,geometry,warmup,warmupDuration,otherAxes,speed,speedUnit,dwell,cycle,corrections,correctionDetail,motionNote}` | Значения фактов, пояснения и единицы восстанавливаются отдельно. Явный ответ о работе с нагрузкой доступен проверке применимости. |
| Среда | `conditions.fields.{history,pressure,pressureStart,pressureEnd,pressureNote,humidity,humidityStart,humidityEnd,humidityNote,air,airDetail,environmentNote}` плюс `temperatures` | Сохраняются все сообщённые сведения, в том числе строки условно скрытых полей. |
| Отчётные сведения | `reportMeta.{title,number,date,startTime,endTime,timeZone,organization,operator,reviewer,basis,notes}` | Из местных времени и часового пояса фильтр чтения не выводит точный UTC-момент. Строку замечания не делит на авторов. |

Предложенные в 05-2 типы `description/evidenceRef`, массивы авторов, отдельное `conditions.assessment` с инженерной подписью, `approvalRef`, `protocolPreparation` и `protocolDraft` выходят за модель текущего редактора. Данных для их обратимого построения нет. Расширение схемы требует версии и проверяемого перехода.

## Сеанс планирования

`planning` имеет форму `PlanSession`. Содержимое `form` и, при наличии, `manualForm` — сырой ввод. Отдельный `accepted` описывает фактически применённое предложение. Новая введённая граница или размер сетки не меняет принятое предложение, пока инженер не применит проверенный план. [Модель редактора](../../src/web/planModel.ts) · [Проверка плана в файле](../../src/storage/plan.ts)

| Сущность | Ключи | Чтение |
| --- | --- | --- |
| Рабочие условия | `form`, опциональный `manualForm` со всеми полями `source/system/positive/min/max/start/end/left/right/count/constraint/gridOrigin/gridStep/places`, `choice`, `example/confirmed`, `leftApproach/rightApproach` | Строковые значения, включая неполные числа, остаются в форме. У подхода сохраняются `bothSides/availableMm/requiredMm/basis`. `manualForm` хранит ручные настройки при показе учебного примера. |
| Версия и система отсчёта | `serial`, `frame` | `serial` — безопасное целое от 1. При создании запроса планировщик записывает его строку как `base.conditionsVersion`. `frame` — `null` либо `{system,positiveDirection}`. |
| Основание принятого плана | `accepted.request.{base,passport,section,ends,grid,desiredCount,algorithmVersion,decimalPlaces,previousTargets?}` | База содержит испытание, редакцию входов, её SHA и версию условий. Паспорт содержит имя, вид, ход, основание и подтверждение хода, систему и пределы. Участок хранит границы, источник, выбор, ограничения и сведения о реверсе. У крайних целей `rawMm/basis/status`, у сетки `originMm/stepMm/rounding`. Предыдущие цели представлены ID и строками координат внутри исходной системы. |
| Принятые строки и инженерное рассмотрение | `accepted.positions[].{positionId,order,rawMm,executableMm,origin,originalProposalMm?}`, `review` | Сохраняется порядок, исходная и исполнительная координата и история происхождения. У отметки рассмотрения — `proposalVersion/conditions/decision/basis`. Для переноса допустим применимый в интерфейсе `state=draft`. |
| Производные принятого плана | `state/version/structure/profile/rules/engineering/findings/recommendation/methodStatus/numericalPolicy/sectionLengthMm/targetSpanMm/count/intervalsMm/reversal/pendingConditions` | `validate` существующего планировщика пересобирает снимок из проверенного запроса, строк и рассмотрения. Сравнивается весь представленный снимок. Текущая версия генерации `weighted-decimal-1`, правило плотности `full-travel-ceil-1`. |
| Применение | `receipt?`, `basisRevision/planBasisRevision` | Квитанция содержит `trialId/inputRevision/inputDigest/conditionsVersion/proposalVersion`. Проверяются связь с версией, текущими ID и целями, осью и системой отсчёта. Реквизиты инженерного основания могут погасить квитанцию и сделать оценку принятого плана требующей повторного рассмотрения. Последующая правка геометрии может удалить `accepted`, сохранив сведения о прежнем основании. |

## История расчётов и отчётов

| Проект 05-2 | Исполнение и путь в файле | Восстановление |
| --- | --- | --- |
| Ключ расчёта, исходный снимок | Из `AxisResult.key` в поля `runs[].trialId/runId/inputRevision/inputDigest/profileId/profileVersion/sdMethod/algorithmVersion/numericalPolicyVersion`. Поля результата `origin/inputSnapshot/executionPurpose/methodStatus/budgetStatus/productionEligible/applicability/report/state/inputStatus` сохраняются со своими именами | Полный ключ собирается обратно. Пересчитывается SHA по собственному `inputSnapshot` попытки. Текущий алгоритм `axis-demo-1`. К исполнению относятся `research-demo`, `proposed`, `budget-not-approved` и `false`. Прежняя применимость хранит `state/issues`, полнота — `state/missingFields`. |
| Позиционные и осевые характеристики | При `research-computed` сохраняются `units/positionCount/observationCount/positions/axis/extrema/representation`. У позиции — `positionId/targetMm/up/down/meanBoth/reversal/crossCandidate/repeatabilityBoth/activeCandidates`. В каждой серии восемь величин `mean/variance/sd/twoSd/lower/upper/range/repeatability`. В `axis` — все 12 ключей `A/A_up/A_down/E/E_up/E_down/M/R/R_up/R_down/B/Bbar` | Вычисленные числа записываются кратчайшими десятичными строками с обратимым преобразованием в те же конечные binary64. Знаковый ноль при наличии сохраняется специальной строкой `"-0"`. Счётчики — числа JSON. Единицы `mm/um/um2` сопоставляются с конкретным полем. Исторический `positions[].targetMm` — представленное число ядра, исходная координата остаётся в `inputSnapshot`. |
| Определяющие источники, представление | Все семейства `extrema` с каждой записью `{kind,positionId,direction,positionOrder}`, `representation.{changedObservations,changedAxisFields}` | Сверяются тип направления для данного экстремума, связи, порядок и отсутствие дубликатов. Состав семейств экстремумов и полей объявлен в [агрегаторе](../../src/core/aggregate.ts). |
| Отказ и диагностика | `notStarted` или `failed` с `errors[]`. Сохраняются `diagnosticId/runId/code/category/severity/stage/reason/field/message/action/evidence/effects` | Диагностика относится к собственной попытке и адресу. Отказ не содержит фиктивных числовых итогов. В историю попадает завершение, которое приложение приняло как актуальный ответ. Прерванные запросы и отброшенные поздние ответы новую попытку в истории не создают. |
| Фиксация отчёта | `ReportSnapshot` → `reports[].{reportId,runId,recordRevision,generatedAt,kind,outputVersion,reportSnapshot,issuances}`. Вид `calculationReport`, версия `meeting-03/1`. В снимке `runKey/origin/record/assessment/acceptedPlan` | Паспорт, условия, настройки и оценка восстанавливаются из исторической записи. Снимок связывается с успешной попыткой того же испытания. Строки таблиц и графика, `result` и признаки метода материализуются из этой попытки и форматировщика указанной версии. Текущая форма в восстановлении документа не участвует. |
| Выдача и повторная выдача | `issuances[].{eventId,at,action,source}` | Фиксация отделена от рендера. Передача PDF браузеру либо запрос печати отмечаются событием со своим ID и источником `current` или `historical`. Повтор формирования может восстановить содержание. Байты PDF и факт завершения физической печати не сохраняются. |

У одного `trialId` одна и та же `inputRevision` должна разрешаться в одинаковый `inputDigest`, а одна `recordRevision` — в согласованные входы и реквизиты. Даже файл с корректным SHA может содержать правдоподобную подмену результата. По `openTrialFile` попытки и отчёты доступны в `history`, а `currentResult` и `currentReport` равны `null`. Новая выдача текущего результата требует штатного расчёта. [Исторические попытки](../../src/storage/runs.ts) · [Отчётные снимки](../../src/storage/reports.ts)
