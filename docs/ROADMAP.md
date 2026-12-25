# Дорожная карта

[PR-D №28](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/28) · [Обновление интерфейса](iterations/ux06.md). Владелец принял UX-06.5 FIX1 v02 после независимой локальной проверки. Форма протокола и производственный допуск остаются открытыми.

Этап 00 создаёт основу репозитория. На этапах PRO и Chat Astra подэтап **А** проходит в соответствующем аналитическом чате. После утверждения результата подэтап **Б** выполняет Work Astra и передаёт материалы на проверку через Draft PR. Запись в GitHub ведёт Work. Этап 04 по заданию владельца разделён на четыре части с общей веткой и одним Draft PR. Все четыре части вошли в основную ветку через [PR № 5](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/5). Этап 05 выполнен тремя частями 05-1–05-3 в одной ветке. Все три части объединены через [PR № 6](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/6). [Отчёт этапа 04](iterations/04-product-ux.md) и [отчёт этапа 05](iterations/05-architecture.md).

| № | Исполнитель | Ожидаемый результат | Статус |
| --- | --- | --- | --- |
| 00 | Work Astra | Структура GitHub, документация и правила проекта | Завершён |
| 01А | PRO | Подготовлена нормативная спецификация 0.1. Пользователь согласовал публикацию аналитического результата | Завершён |
| 01Б | Work Astra | Нормативная спецификация 0.1 вошла в основную ветку через PR № 2 | Завершён |
| 02А | PRO | Подготовлены математическая спецификация и обезличенное заключение по Excel, обе версии 0.1 | Завершён |
| 02Б | Work Astra | Математическая спецификация и заключение по Excel вошли в основную ветку через PR № 3 | Завершён |
| 03А | PRO | Подготовлены и независимо проверены синтетические контрольные данные и эталоны | Завершён |
| 03Б | Work Astra | Синтетические эталоны и отчёт о воспроизведении вошли в основную ветку через PR № 4 | Завершён |
| 04-1 | Work Astra | [Функциональные требования v1](product/requirements.md) и основа UX-документации | Завершён |
| 04-2 | Work Astra | [Пользовательские сценарии, ввод измерений и обработка ошибок](product/user-flows.md) | Завершён |
| 04-3 | Work Astra | [Настольные схемы экранов, таблицы и представление результатов](product/ui-wireframes.md) | Завершён |
| 04-4 | Work Astra | [Мобильная компоновка и доступность](product/ui-wireframes.md#ввод-на-смартфоне), [сквозная проверка требований MVP](iterations/04-product-ux.md#матрица-соответствия-mvp) | Завершён |
| 05-1 | Work Astra | [Техническая архитектура](architecture/architecture.md) и [проект ADR-0001](decisions/ADR-0001-application-architecture.md) | Завершён |
| 05-2 | Work Astra | [Модель данных испытания](architecture/data-model.md) и [контракты компонентов](architecture/contracts.md) | Завершён |
| 05-3 | Work Astra | [Заключение по архитектуре и 23 требованиям MVP](architecture/architecture-review.md) и [план реализации](architecture/implementation-plan.md) в общем PR № 6 | Завершён |
| PRE-06 | PRO / Work Astra | [Проект численной политики и независимая проверка](validation/pre06-numerical-policy-verification.md), [отчёт](iterations/pre06-numerical-policy.md), [PR №7](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/7) | Завершён |
| 06 | Work Astra | [Независимый контроль на Python](iterations/06-independent-control.md). [06-1](validation/06-reference-certification.md), [06-2](validation/06-input-loss-and-failures.md) и [06-3](validation/06-final-verification.md) объединены через [PR №8](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/8). Отдельное решение о допуске производственного №07 открыто | Ожидает проверки |
| 07 | Work Astra | Производственные вычисления для одной позиции по согласованной политике | Заблокирован |
| 07-Д1 | Work Astra | [Экспериментальная позиция TypeScript](iterations/07-demo-calculator.md), отдельная ветка по решению владельца, [PR №9](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/9) | Завершён |
| 07-Д2 | Work Astra | [Расчёт всей оси и независимая побитовая сверка](iterations/07-demo-calculator.md#07-д2--расчёт-всей-оси) в PR №9 | Завершён |
| 07-Д3 | Work Astra | [Веб-прототип, браузерная проверка T06 и скриншоты](iterations/07-demo-calculator.md#07-д3--живой-веб-прототип) в PR №9 | Завершён |
| DEMO-08А | Work Astra | [Браузерный аудит и скриншоты](demo-readiness/audit.md) экспериментального прототипа, объединённого через PR №9 | Завершён |
| DEMO-08Б | Work Astra | [Исправления по реестру и браузерная проверка](demo-readiness/fixes.md) в объединённом PR №10 | Завершён |
| DEMO-08В | Work Astra | Проверенные сборки, локальный запуск, [сценарий и чек-лист](demo-readiness/release-checklist.md) в объединённом PR №10 | Завершён |
| DEMO-09 | Work Astra | [Публикация демонстрационной версии на GitHub Pages](demo-readiness/github-pages-deployment.md) | Опубликована из main через PR №11 |
| DEMO-10 | Work Astra | [Отдельная демонстрационная UX-итерация](iterations/demo-10-input-ux.md). А — назначение полей, Б — проверка ввода, В — итоговая браузерная проверка | Завершён. А, Б и В вошли в main через PR №12 |
| MEETING-01 | Work Astra | [Нормативная ревизия, независимая проверка А.1 и контракт планирования](iterations/meeting-01.md) | Завершён. Обе части вошли в main через [PR №13](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/13) |
| MEETING-02 | Work Astra | [Планировщик целевых позиций](iterations/meeting-02.md). Модель, генерация, проверка и подготовка применения, затем интерфейс | Части А–В вошли в main через [PR №14](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/14). [Приёмка интерфейса, 14 сценариев планирования, 8 сценариев защиты и чек-лист публикации](meeting-02/browser-qa.md) |
| MEETING-03 | Work Astra | [Инженерный отчёт](iterations/meeting-03.md) | 03А, [03Б](meeting-03/report-content.md) и [03В](meeting-03/pdf-generation.md) подготовлены в [Draft PR №15](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/15). [03Г прошла сквозную приёмку](meeting-03/final-acceptance.md). [03Д закрыла замечания по применимости и предельной компоновке](meeting-03/issue-register.md#meeting-03д--адресная-коррекция-перед-объединением). PR №15 объединён. [Публичная проверка пройдена](meeting-04/meeting-03-release.md). |
| MEETING-04 | Work Astra | [Хранение, восстановление и перенос испытаний](iterations/meeting-04.md) | [Приёмка А–Г пройдена](meeting-04/final-acceptance.md), блокирующий дефект транзакции исправлен. [В 04Д](meeting-04/final-acceptance.md#meeting-04д--результаты-адресной-корректировки) подтверждены защита исторических целей и предельных редакций, 821/821 тестов. [PR №16](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/16) объединён. [Публичная приёмка](meeting-04/release-acceptance.md) завершена, 15/15 и 2/2 PASS. |
| MEETING-05 | Владелец и Work | [Пользовательское тестирование и итоговые улучшения](iterations/meeting-05.md) | А — комплект подготовлен. Б и В отложены владельцем. |
| DESIGN-01 | Work и владелец | [Фирменная визуальная доработка калькулятора](iterations/design-01.md) | Ожидает визуального согласования владельцем. |
| EXCEL-01А и 01А.1 | Work и владелец | [Контракт Excel и корректировка по результатам приёмки](iterations/excel-01a-1.md) | Завершён. [PR №22](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/22) объединён. |
| EXCEL-01Б | Work, инженер и владелец | [Excel в рабочем сценарии инженера](iterations/excel-01b.md) | Ожидает проверки. Браузер и LibreOffice Calc проверены. Инженер проводит [прогон в настольном Excel ВСЗ](excel-01b/factory-check.md). |
| UX-03Г.4–8 | Work и владелец | Семь разделов испытания, планирование, горизонтальный Excel, показатели и графики | [PR-A №25](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/25) объединён. [PR-B №26](iterations/ux-03g-prb.md) объединён и опубликован. Производственный этап 07 остаётся заблокированным. |
| UX-03Г.9–10 | Work и владелец | [Профили осей, неопределённость и история расчётов](iterations/ux-03g-prc.md) | [PR-C №27](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/27) объединён и опубликован для демонстрации. |
| UX-06 | Work и владелец | Единый интерфейс семи разделов | [PR-D №28](https://github.com/volkov43-beep/vsz-positioning-calculator/pull/28). Локальная приёмка завершена. Work 11.2 приостановлен до выбора формы и отдельного поручения. Work 12 не начат. |
| 08 | Work Astra | Итоговые показатели оси | Запланирован |
| 09А | PRO | Независимый аудит расчётного ядра | Запланирован |
| 09Б | Work Astra | Утверждённые результаты аудита и выявленные расхождения зафиксированы | Запланирован |
| 10 | Work Astra | Интерфейс ввода измерений | Запланирован |
| 11 | Work Astra | Представление результатов и графики | Запланирован |
| 12 | Work Astra | Импорт и экспорт данных | Запланирован |
| 13 | Work Astra | Формирование протокола и PDF | Запланирован |
| 14 | Work Astra | Комплексные проверки приложения | Запланирован |
| 15А | PRO | Финальный метрологический аудит | Запланирован |
| 15Б | Work Astra | Утверждённое заключение аудита и ограничения зафиксированы | Запланирован |
| 16А | Chat Astra | Сценарий демонстрации директору | Запланирован |
| 16Б | Work Astra | Согласованный сценарий демонстрации сохранён | Запланирован |
| 17 | Work Astra | Демонстрационная сборка | Запланирован |
| 18 | Work Astra | Публичный выпуск | Запланирован |

Три части DEMO-08 используют ветку `feature/demo-readiness-08` и один Draft PR. Статус производственных этапов 07–08 определяется отдельно. [Отчёт DEMO-08](iterations/demo-08-readiness.md).

В 06-1 переиспользованы [инструменты 03А](architecture/implementation-plan.md#этап-06-и-существующие-средства-проверки) и добавлен независимый контроль ячеек округления. Перед 07–08 владелец принимает результат 06 после рассмотрения [условий перехода](validation/06-final-verification.md#14-условия-перехода-к-07) и согласования численной политики с метрологом. Исходное требование этапа 05 зафиксировано в [задаче PRO и Work по §9.2, §9.4 и методу s](architecture/implementation-plan.md#обязательная-задача-pro-и-work).

Допустимые статусы этапа — «Запланирован», «Выполняется», «Ожидает проверки», «Завершён» и «Заблокирован». Основание для изменения статуса фиксируется в [отчёте итерации](iterations/README.md). Ближайшая задача и открытые вопросы перечислены в [STATUS](STATUS.md).
