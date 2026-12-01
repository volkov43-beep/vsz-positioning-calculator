export type Area = "machine" | "conditions" | "reportMeta";
export const groups = {"trial": "Сведения об испытании", "machine": "Сведения о станке", "instrument": "Измерительные средства", "preparation": "Подготовка станка", "motion": "Режим измерений", "environment": "Окружающая среда"} as const;
export type Group = keyof typeof groups;
export type Kind = "date" | "time" | "long" | "year" | "positive" | "nonnegative" | "percent" | "unit" | "fact";
export interface FieldDefinition {
  key: string;
  label: string;
  group: Group;
  area: Area;
  optional?: boolean;
  identity?: boolean;
  kind?: Kind;
  when?: readonly [string, readonly string[]];
}
export const fields: readonly FieldDefinition[] = [
  {"key": "title", "label": "Наименование испытания", "group": "trial", "area": "reportMeta", "optional": true},
  {"key": "number", "label": "Номер отчёта или протокола", "group": "trial", "area": "reportMeta"},
  {"key": "date", "label": "Дата фактического испытания", "group": "trial", "area": "reportMeta", "kind": "date"},
  {"key": "startTime", "label": "Начало испытания, местное время", "group": "trial", "area": "reportMeta", "optional": true, "kind": "time"},
  {"key": "endTime", "label": "Окончание испытания, местное время", "group": "trial", "area": "reportMeta", "optional": true, "kind": "time"},
  {"key": "timeZone", "label": "Часовой пояс испытания", "group": "trial", "area": "reportMeta", "optional": true},
  {"key": "organization", "label": "Предприятие или подразделение", "group": "trial", "area": "reportMeta"},
  {"key": "operator", "label": "ФИО исполнителя", "group": "trial", "area": "reportMeta"},
  {"key": "reviewer", "label": "ФИО проверяющего", "group": "trial", "area": "reportMeta", "optional": true},
  {"key": "basis", "label": "Основание проведения испытания", "group": "trial", "area": "reportMeta", "optional": true},
  {"key": "notes", "label": "Примечания", "group": "trial", "area": "reportMeta", "optional": true, "kind": "long"},
  {"key": "name", "label": "Наименование оборудования", "group": "machine", "area": "machine", "identity": true},
  {"key": "type", "label": "Тип станка", "group": "machine", "area": "machine", "identity": true},
  {"key": "model", "label": "Модель станка", "group": "machine", "area": "machine", "identity": true},
  {"key": "manufacturer", "label": "Производитель станка", "group": "machine", "area": "machine", "optional": true, "identity": true},
  {"key": "serial", "label": "Заводской номер станка", "group": "machine", "area": "machine", "identity": true},
  {"key": "year", "label": "Год выпуска", "group": "machine", "area": "machine", "optional": true, "kind": "year"},
  {"key": "inventory", "label": "Инвентарный номер", "group": "machine", "area": "machine", "optional": true, "identity": true},
  {"key": "spindle", "label": "Ориентация шпинделя", "group": "machine", "area": "machine"},
  {"key": "travels", "label": "Наибольшие перемещения узлов с осями и единицами", "group": "machine", "area": "machine", "kind": "long"},
  {"key": "positioner", "label": "Устройство позиционирования оси", "group": "machine", "area": "machine", "identity": true},
  {"key": "scale", "label": "Шкала или система отсчёта станка", "group": "machine", "area": "machine", "identity": true},
  {"key": "machineNote", "label": "Дополнительные сведения о станке", "group": "machine", "area": "machine", "optional": true, "kind": "long"},
  {"key": "maker", "label": "Изготовитель измерительного прибора", "group": "instrument", "area": "conditions", "identity": true},
  {"key": "instrument", "label": "Тип и модель прибора", "group": "instrument", "area": "conditions", "identity": true},
  {"key": "instrumentId", "label": "Идентификационный номер прибора", "group": "instrument", "area": "conditions", "identity": true},
  {"key": "components", "label": "Компоненты системы, типы и номера", "group": "instrument", "area": "conditions", "kind": "long", "identity": true},
  {"key": "placement", "label": "Положение прибора", "group": "instrument", "area": "conditions"},
  {"key": "line", "label": "Линия измерения", "group": "instrument", "area": "conditions"},
  {"key": "setup", "label": "Текстовое описание схемы установки", "group": "instrument", "area": "conditions", "kind": "long"},
  {"key": "accuracy", "label": "Метрологические характеристики прибора", "group": "instrument", "area": "conditions"},
  {"key": "calibration", "label": "Сведения о поверке или калибровке", "group": "instrument", "area": "conditions"},
  {"key": "certificate", "label": "Обозначение или ссылка на документ", "group": "instrument", "area": "conditions", "optional": true},
  {"key": "source", "label": "Источник исходных отклонений", "group": "instrument", "area": "conditions", "identity": true},
  {"key": "sign", "label": "Связь знака показаний с положительным направлением оси", "group": "instrument", "area": "conditions", "identity": true},
  {"key": "ready", "label": "Состояние и готовность станка", "group": "preparation", "area": "conditions"},
  {"key": "unloaded", "label": "Работа без детали", "group": "preparation", "area": "conditions", "kind": "fact"},
  {"key": "unloadedNote", "label": "Пояснение о нагрузке", "group": "preparation", "area": "conditions", "when": ["unloaded", ["no", "na"]]},
  {"key": "geometry", "label": "Установка и геометрия станка", "group": "preparation", "area": "conditions", "kind": "long"},
  {"key": "warmup", "label": "Режим прогрева", "group": "preparation", "area": "conditions"},
  {"key": "warmupDuration", "label": "Продолжительность или число циклов прогрева", "group": "preparation", "area": "conditions"},
  {"key": "otherAxes", "label": "Положения остальных осей и узлов с единицами", "group": "preparation", "area": "conditions", "kind": "long"},
  {"key": "speed", "label": "Скорость позиционирования", "group": "motion", "area": "conditions", "kind": "positive"},
  {"key": "speedUnit", "label": "Единица скорости", "group": "motion", "area": "conditions", "kind": "unit"},
  {"key": "dwell", "label": "Время выдержки в позиции, с", "group": "motion", "area": "conditions", "kind": "nonnegative"},
  {"key": "cycle", "label": "Цикл измерений", "group": "motion", "area": "conditions", "kind": "long"},
  {"key": "corrections", "label": "Встроенные коррекции использовались", "group": "motion", "area": "conditions", "kind": "fact"},
  {"key": "correctionDetail", "label": "Коррекции или причина неприменимости", "group": "motion", "area": "conditions", "when": ["corrections", ["yes", "na"]]},
  {"key": "motionNote", "label": "Дополнительные условия движения", "group": "motion", "area": "conditions", "optional": true, "kind": "long"},
  {"key": "history", "label": "Температурная стабильность и предыстория", "group": "environment", "area": "conditions", "kind": "long"},
  {"key": "pressure", "label": "Требуется регистрация давления", "group": "environment", "area": "conditions", "kind": "fact"},
  {"key": "pressureStart", "label": "Давление в начале, кПа", "group": "environment", "area": "conditions", "when": ["pressure", ["yes"]], "kind": "positive"},
  {"key": "pressureEnd", "label": "Давление в конце, кПа", "group": "environment", "area": "conditions", "when": ["pressure", ["yes"]], "kind": "positive"},
  {"key": "pressureNote", "label": "Основание неприменимости давления", "group": "environment", "area": "conditions", "when": ["pressure", ["na"]]},
  {"key": "humidity", "label": "Требуется регистрация влажности", "group": "environment", "area": "conditions", "kind": "fact"},
  {"key": "humidityStart", "label": "Влажность в начале, %", "group": "environment", "area": "conditions", "when": ["humidity", ["yes"]], "kind": "percent"},
  {"key": "humidityEnd", "label": "Влажность в конце, %", "group": "environment", "area": "conditions", "when": ["humidity", ["yes"]], "kind": "percent"},
  {"key": "humidityNote", "label": "Основание неприменимости влажности", "group": "environment", "area": "conditions", "when": ["humidity", ["na"]]},
  {"key": "air", "label": "Применялся обдув или орошение", "group": "environment", "area": "conditions", "kind": "fact"},
  {"key": "airDetail", "label": "Обдув, орошение или причина неприменимости", "group": "environment", "area": "conditions", "when": ["air", ["yes", "na"]]},
  {"key": "environmentNote", "label": "Дополнительные сведения о среде", "group": "environment", "area": "conditions", "optional": true, "kind": "long"},
];
