# Отчёты по итерациям

Отчёт сохраняет исходный HEAD, объём выполненной работы, коммиты и PR, результаты проверок и открытые вопросы. При частичном выполнении в отчёте указывают достигнутый результат и оставшуюся работу.

| Итерация | Отчёт |
| --- | --- |
| UX-06.5 | [Семь разделов, интеграция v01, FIX1 v02 и приёмка](ux06.md) · [PR-D №28](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/28) |
| 00 | [Подготовка основы проекта](00-foundation.md) |
| 01Б | [Перенос нормативной спецификации версии 0.1](01-normative-scope.md) |
| 02Б | [Математическая спецификация и обезличенный аудит Excel](02-math-audit.md) |
| 03А | [Передача эталонного пакета из PRO](03a-handoff.md) |
| 03Б | [Проверка и публикация эталонных данных](03-reference-fixtures.md) |
| 04 | [Функциональные требования и UX, части 04-1–04-4](04-product-ux.md). Все четыре части объединены через [PR № 5](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/5). [Матрица соответствия MVP](04-product-ux.md#матрица-соответствия-mvp) |
| 05 | [Архитектура, модель данных и аудит](05-architecture.md). Все три части объединены в [PR № 6](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/6). |
| PRE-06 | [Перенос проекта политики и воспроизведение независимых проверок](pre06-numerical-policy.md). Решения владельца и метролога открыты. |
| 06 | [Независимый контроль на Python](06-independent-control.md). Все три части и [итоговое заключение](../validation/06-final-verification.md) объединены через [PR №8](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/8). |
| 07-Д | [Экспериментальный калькулятор](07-demo-calculator.md). Расчёт одной позиции в 07-Д1, [расчёт всей оси в 07-Д2](07-demo-calculator.md#07-д2--расчёт-всей-оси) и [живой веб-прототип 07-Д3](07-demo-calculator.md#07-д3--живой-веб-прототип) объединены через [PR №9](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/9). |
| DEMO-08 | [Подготовка к презентации](demo-08-readiness.md). DEMO-08А — [аудит и реестр замечаний](../demo-readiness/audit.md). [08Б — исправления и повторная проверка](../demo-readiness/fixes.md). [08В — проверенные сборки и запуск](../demo-readiness/runbook.md), [сценарий](../demo-readiness/director-demo-script.md) и [кадры репетиции](../demo-readiness/release-checklist.md). Все три части вошли в main через [PR №10](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/10). |
| DEMO-09 | [GitHub Pages — сборка, публикация и приёмка](../demo-readiness/github-pages-deployment.md). [PR №11](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/11), публикация из main состоялась. |
| DEMO-10 | [Эргономика ввода измерений](demo-10-input-ux.md). Отдельная демонстрационная UX-итерация, части А, Б и В вошли в main через PR №12. |
| MEETING-01 | [Нормативная ревизия и численный контроль А.1](meeting-01.md). Обе части вошли в main через [PR №13](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/13). [Критерии MEETING-02](../meeting-01/meeting-02-handoff.md). |
| MEETING-02 | [Планировщик целевых позиций](meeting-02.md). Части А–В вошли в main через [PR №14](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/14). [Модульные проверки](../meeting-02/planner-test-matrix.md) и [14 сценариев планирования и 8 сценариев защиты со снимками](../meeting-02/browser-qa.md). |
| MEETING-03 | [Инженерный отчёт](meeting-03.md). Часть А — реквизиты и условия. Часть Б — [содержание отчёта и проверки](../meeting-03/report-content-qa.md). Часть В — [локальный PDF и печать](../meeting-03/pdf-qa.md). Часть Г — [финальная приёмка](../meeting-03/final-acceptance.md) и [проверка после слияния](../meeting-03/post-merge-checklist.md). [Браузерная приёмка и снимки](../meeting-03/metadata-qa.md), [PR №15 объединён](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/15), [публичная проверка пройдена](../meeting-04/meeting-03-release.md). |
| MEETING-04 | [Сохранение, восстановление и перенос испытаний](meeting-04.md). Часть А — проверяемый формат записи, история расчётов и отчётов, контракт хранилища. Часть Б — [IndexedDB](../meeting-04/indexeddb-implementation.md) и [проверка восстановления и конфликтов](../meeting-04/storage-browser-qa.md). Часть Б.1 — [устранение двух замечаний приёмки](../meeting-04/issue-register.md). Часть В — [файловый обмен, контрольные файлы и браузерная проверка](../meeting-04/exchange-qa.md). Часть Г — [финальная приёмка, 813 тестов](../meeting-04/final-acceptance.md). |
| MEETING-05 | [Подготовка профессионального пользовательского тестирования](meeting-05.md). Пять заданий, ключи и отдельные материалы для участников. |
| DESIGN-01 | [Фирменная визуальная доработка пяти разделов](design-01.md). [Сравнения до и после](../design-01/before-after/README.md). |
| EXCEL-01А.1 | [Сохранность исходного текста, печать добавленных строк и адреса температурных точек](excel-01a-1.md). [Воспроизводимый протокол](../excel-01a/template-qa.md). |
| EXCEL-01Б | [Три действия Excel в редакторе и результаты приёмки](excel-01b.md). [Воспроизведение](../excel-01b/verification.md) · [Лист проверки на ВСЗ](../excel-01b/factory-check.md). |
| UX-02.1 | [Подсказки и подсветка при выдаче отчёта](ux-02-1.md). 18 браузерных сценариев и два кадра T06 на 360 px. |
| UX-03Г.6–8 | [Планировщик](ux-03g6.md), [формат Excel](ux-03g7-excel.md), [измерения и обмен](ux-03g7.md), [результаты](ux-03g8.md), [контроль правок FIX1](ux-03g-prb-fix1.md) и [интеграция PR-B](ux-03g-prb.md). |
| UX-03Г.9–10 | [PR-C. Профили осей, бюджет и оценка неопределённости](ux-03g-prc.md). |
