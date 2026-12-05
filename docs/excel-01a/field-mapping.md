# Реквизиты, физические адреса и единицы

| Поле инженера | Ячейка на листе «Испытание» | Внутренний источник |
| --- | --- | --- |
| Название испытания | C6 | `reportMeta.title` |
| Дата испытания | C7 | `reportMeta.date` |
| Модель станка | C8 | `machine.model` |
| Заводской номер | C9 | `machine.serial` |
| Инвентарный номер | C10 | `machine.inventory` |
| Краткое описание | C11 | `reportMeta.notes` |
| Обозначение оси | C14 | `inputs.axis.name` |
| Полный ход, мм | C15 | `inputs.axis.fullTravelMm` |
| Начало и конец участка, мм | C16, C17 | Применённый `request.section.startMm/endMm`, при его отсутствии черновые `planning.form.start/end` |
| Первая и последняя цель плана, мм | C18, C19 | Применённые `request.ends.left/right.rawMm`, иначе `planning.form.left/right` |
| Система координат и положительное направление | C20, C21 | Закреплённые `planning.frame.system/positiveDirection`. Если закреплённой системы и принятого плана нет, показываются поля формы `system/positive` |

Координата позиции берётся из `inputs.positions[i].targetMm`. Для принятого плана она должна совпасть с `executableMm ?? rawMm` строки с тем же ID. Крайние **цели плана** и фактические координаты матрицы могут иметь разное исходное написание. Сведения о черновом участке не означают применения плана. Текущие значения оси и полного хода заполняются в единственном месте.

| «Условия» | Поля модели в порядке строк |
| --- | --- |
| C6:C11 | `reportMeta` — number, startTime, endTime, timeZone, organization, basis |
| C14:C22 | `machine` — name, type, manufacturer, year, spindle, travels, positioner, scale, machineNote |
| C25:C36 | `conditions.fields` — maker, instrument, instrumentId, components, placement, line, setup, accuracy, calibration, certificate, source, sign |
| C39:C45 | ready, unloaded, unloadedNote, geometry, warmup, warmupDuration, otherAxes |
| C48:C54 | speed, speedUnit, dwell, cycle, corrections, correctionDetail, motionNote |
| C57:C68 | history, pressure, pressureStart, pressureEnd, pressureNote, humidity, humidityStart, humidityEnd, humidityNote, air, airDetail, environmentNote |
| B72:D… | `conditions.temperatures[i].location/start/end`. В восстановленной записи сохраняется исходный ID каждой точки |

Ответы `yes / no / unknown / na` записываются как «Да / Нет / Неизвестно / Неприменимо». Прежнюю произвольную строку сопровождает обратимый префикс «Как введено: ». Обе площадки реквизитов допускают незавершённое заполнение. Восстановление полного архива сохраняет и скрытые варианты условных полей.

Для каждого из пяти повторов поиск выполняется по тройке `positionId, direction, repeat`. Сортировка массива внутри снимка не переопределяет номер повтора. `raw` переносится буквально. `sourceUnit = mm` отображается как «мм», `sourceUnit = um` — как «мкм». Округления и смены единиц в проекции нет. При пересчёте импортированные данные проверяет штатное ядро.

Четыре группы для новой выдачи PDF — название, календарная дата, модель, заводской **или** инвентарный номер. Первое локальное сохранение запрашивает название в UX-01. Сотрудник не входит в обязательные группы. В книге отсутствуют поля исполнителя и проверяющего. В обеих архивных разновидностях прежние реквизиты сохраняются. Для новых самостоятельных черновиков используются видимые реквизиты. Историческая совместимость старой оценки полноты относится к UX-02. [Схема в TypeScript](../../src/excel/schema.ts) · [Модель ревизии DESIGN-01](../../src/web/reportRecord.ts)
