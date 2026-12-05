# UX-02 · передача для интеграции

Общая база трёх направлений — `11de33e48aaa18634021dfbdeaad04a095061c22`. Ветка — `feature/ux-02-report-readiness`. Числовые входы, исходные фикстуры, математическое ядро и схема локального хранения сохранены. [Контракт выдачи](report-readiness-contract.md) · [Совместимость](compatibility.md) · [Проверки и примеры](browser-qa.md).

## UX-01

Первое сохранение и каталог используют `reportMeta.title` и `reportMeta.notes` из текущего `TrialRecord`. Запись через существующий механизм изменения реквизитов обновляет редакцию записи и отзывает текущий снимок, сохраняя актуальный числовой результат. В UX-02 открытая форма — единственный редактор основных реквизитов на экране испытания. При интеграции в `main.tsx` нужно сохранить передачу текущей записи, проверку ссылок при выдаче и переход к `meta-<поле>` после рендера раздела «Испытание».

Изменения UX-02 в `main.tsx` ограничены импортом оценки и панели, строкой комплектности и переходом из отчёта к полю. Повторная приёмка общего результата должна охватить первое сохранение с названием, открытие из каталога, показ того же названия в отчёте и последующую смену редакции через форму UX-01.

## EXCEL-01А и EXCEL-01Б

| Данные в проектируемом обмене | Источник и тип | При переносе |
| --- | --- | --- |
| Название, описание | `reportMeta.title`, `reportMeta.notes`, строки | Описание необязательно |
| Фактическая дата | `reportMeta.date`, строка YYYY-MM-DD | Проверять календарную дату. Дату формирования берёт приложение |
| Модель | `machine.model`, строка | Учитывать защиту физического объекта после ввода измерений |
| Заводской, инвентарный номера | `machine.serial`, `machine.inventory`, две строки | Хранить как текст, разрешать оба номера. Для выдачи достаточно одного |
| Ось, полный ход | `inputs.axis.name`, `inputs.axis.fullTravelMm` | Использовать действующие параметры испытания |
| История отчётов | Перечисление `reports[].outputVersion` | Допустимы `meeting-03/1` и `ux-02/1`. Состав `reportSnapshot` и алгоритм исторической оценки одинаковы |

Четыре группы ограничивают выпуск PDF и печать. Рабочий шаблон может содержать незавершённые сведения. Поле исполнителя отсутствует в новом пользовательском представлении. Если открывается прежний файл, исходное значение остаётся в истории и в унаследованной записи. Вычисленную готовность и дату формирования не требуется копировать в отдельные редактируемые поля.

## Изменённые файлы

| Область | Пути в репозитории |
| --- | --- |
| Проверка и версия | `src/reporting/readiness.ts`, `src/reporting/outputVersion.ts`, `src/reporting/snapshot.ts`, `src/storage/reports.ts` |
| Интерфейс | `src/web/ReportMetadata.tsx`, `src/web/ReportReadiness.tsx`, `src/web/ReportOutput.tsx`, `src/web/Results.tsx`, `src/web/main.tsx` |
| Выдача и оформление | `src/reporting/pdf/export.ts`, `src/reporting/pdf/render.tsx`, `src/reporting/pdf/layout.ts`, `src/web/print.css`, `src/web/report.css`, `src/web/assets/vsz-round-print.png` |
| Программные проверки | `tests/web/document-readiness.test.tsx`, `tests/web/position-editor.test.tsx`, `tests/web/trial-history.test.tsx` |
| Браузерные и PDF-проверки | `tests/report-pdf/readiness_qa.py`, `tests/report-pdf/cases.tsx`, `tests/storage-browser/acceptance.py`, `tests/storage-browser/acceptance_ui.py`, `tests/storage-browser/corrections.py`, `tests/storage-browser/exchange.py`, `tests/storage-browser/scenarios.py`, `tests/storage-browser/standalone.py` |
| Документы | `docs/ux-02/report-readiness-contract.md`, `compatibility.md`, `browser-qa.md`, `integration-handoff.md` в том же каталоге |
| Доказательства | `docs/ux-02/T06-report.pdf` и четыре WebP в `docs/ux-02/screenshots/` — `incomplete-desktop`, `incomplete-360`, `ready-desktop`, `ready-320` |
