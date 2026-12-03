# Отрицательные синтетические файлы · только для проверки отказа

Перед выбором откройте своё учебное испытание. Каждый из этих файлов должен оставить его прежние исходники и отчёт доступными.

| Файл | Причина отказа | Ожидаемый код |
| --- | --- | --- |
| [altered-result-rehashed](altered-result-rehashed.vsz-trial.json) | Историческая B изменена, сумма пересчитана. Повтор ядра обнаруживает расхождение. | FILE_STRUCTURE |
| [changed-raw-old-hash](changed-raw-old-hash.vsz-trial.json) | Исходная строка изменена после вычисления суммы. | FILE_INTEGRITY |
| [duplicate-escaped-key](duplicate-escaped-key.vsz-trial.json) | Два имени одного ключа совпадают после декодирования JSON. | FILE_STRUCTURE |
| [future-version](future-version.vsz-trial.json) | Указана неподдерживаемая версия формата. | FILE_VERSION |

[Протокол отказов и сохранности прежнего испытания](../../exchange-qa.md#отказы-до-открытия).
