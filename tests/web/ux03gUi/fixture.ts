import type { FieldView, FormCommand, FormView, GroupId, RepeaterView } from "../../../src/web/ux03gData/boundary";

// Synthetic responses of a synchronous draft owner. No storage, document or calculation code.
function field(groupId: GroupId, key: string, label: string, attrs: Partial<FieldView> = {}): FieldView {
  return { groupId, key, id: key, label, raw: "", visible: true, kind: "text", ...attrs };
}
function component(id: string, label: string) {
  return { id, label, fields: [
    field("instruments", "instrument", "Тип и модель прибора", { id: id + ".model" }),
    field("instruments", "instrumentId", "Номер прибора", { id: id + ".number" }),
    field("instruments", "certificate", "Свидетельство о поверке", { id: id + ".cert", secondary: true }),
  ] };
}
const yesNo = [{ value: "", label: "Не указано" }, { value: "yes", label: "Да" }, { value: "no", label: "Нет" }];
const required = [
  ["title", "Укажите название испытания"], ["date", "Укажите фактическую дату"],
  ["model", "Укажите модель станка"], ["serial", "Укажите заводской или инвентарный номер станка"],
] as const;

export function sample(training = false, long = false): FormView {
  const title = long ? "Контроль позиционирования продольно-фрезерного станка с числовым программным управлением · " + "Испытание".repeat(8)
    : training ? "Учебная серия" : "";
  const fields: FieldView[] = [
    field("general", "title", "Название испытания", { requiredGroup: "title", raw: title }),
    field("general", "date", "Фактическая дата", { requiredGroup: "date", kind: "date", raw: training ? "2026-01-12" : "" }),
    field("general", "model", "Модель станка", { requiredGroup: "model", raw: training ? "УЧ-01" : "" }),
    field("general", "controller", "ФИО контролёра", { hint: "Необязательно" }),
    field("general", "serial", "Заводской номер", { requiredGroup: "serial" }),
    field("general", "inventory", "Инвентарный номер", { requiredGroup: "serial" }),
    field("general", "notes", "Примечания", { kind: "long", secondary: true }),
    field("general", "startTime", "Начало испытания", { kind: "time", secondary: true }),
    field("instruments", "line", "Линия измерения"),
    field("corrections", "corrections", "Применялись коррекции ЧПУ", { kind: "choice", options: yesNo }),
    field("corrections", "correctionDetail", "Применённые коррекции", { kind: "long", visible: false }),
    field("regime", "axis", "Ось", { kind: "link", target: "T05", raw: "X" }),
    field("regime", "speed", "Подача", { kind: "decimal", unit: "мм/мин" }),
    field("regime", "dwell", "Выстой", { kind: "decimal", unit: "с" }),
    field("environment", "history", "Температурная стабильность", { kind: "long" }),
    field("environment", "temperature", "Температура в начале", { unit: "°C", kind: "decimal", secondary: true }),
    field("environment", "place", "Место контроля", { readOnly: true, raw: "Учебный стенд" }),
  ];
  const repeaters: RepeaterView[] = [
    { id: "extra", label: "Свои поля", groupId: "general", addLabel: "Добавить поле", rows: [] },
    { id: "meters", label: "Средства измерений", groupId: "instruments", addLabel: "Добавить прибор",
      rows: [component("first", "Прибор 1")] },
  ];
  return derive({
    trialId: training ? "sample" : "blank", training, title, revision: "0", entryMode: "deviation",
    saveLabel: "Не сохранено", axis: "X", editionLabel: "Редакция для испытания не подтверждена",
    fields, repeaters, missing: [], facts: [],
    statuses: {
      calculation: { label: "Расчёт доступен", reasons: [] },
      method: { label: "Нужна сверка", reasons: ["Редакция не подтверждена"] },
      uncertainty: { label: "Не оценена", reasons: [] },
      document: { label: "Черновик", reasons: ["Нет текущего снимка"] },
    },
  });
}

function derive(view: FormView): FormView {
  const raw = (id: string) => view.fields.find(f => f.id === id)?.raw ?? "";
  return {
    ...view, title: raw("title"),
    fields: view.fields.map(f => f.key === "correctionDetail" ? { ...f, visible: raw("corrections") === "yes" }
      : f.key === "speed" ? { ...f, error: f.raw === "-" ? "Завершите ввод подачи" : undefined } : f),
    missing: required.filter(([group]) => !raw(group).trim() && !(group === "serial" && raw("inventory").trim()))
      .map(([group, message]) => ({ group, fieldId: group, message })),
    facts: [
      { id: "climate", label: "Температура", status: raw("temperature") ? "confirmed" : "unknown",
        note: raw("temperature") ? raw("temperature") + " °C" : "Укажите начальное значение.", tab: "T04", fieldId: "temperature" },
      { id: "device", label: "Поверка прибора", status: "deviation", note: "Проверьте срок поверки.", tab: "T04", fieldId: view.repeaters.find(r => r.id === "meters")?.rows[0]?.fields.find(f => f.key === "certificate")?.id },
      { id: "travel", label: "Ось", status: "confirmed", note: "X · линейная", tab: "T05", fieldId: "axis" },
      { id: "rotary", label: "Угол поворота", status: "na", note: "Проверяется линейная ось.", tab: "T05" },
    ],
  };
}

export function respond(view: FormView, command: FormCommand): FormView {
  if (command.trialId !== view.trialId || command.revision !== view.revision) return view;
  const edit = command.edit;
  const revise = (f: FieldView) => edit.type === "edit" && edit.fieldId === f.id ? { ...f, raw: edit.raw } : f;
  const revision = String(Number(view.revision) + 1);
  const repeaters = view.repeaters.map(r => {
    if (edit.type === "edit") return { ...r, rows: r.rows.map(row => ({ ...row, fields: row.fields.map(revise) })) };
    if (edit.repeaterId !== r.id) return r;
    if (edit.type === "removeRow") return { ...r, rows: r.rows.filter(row => row.id !== edit.rowId) };
    const id = "row-" + revision;
    const added = r.id === "meters" ? component(id, "Прибор · " + id) : {
      id, label: "Дополнительное поле", fields: [
        field("general", "name", "Подпись", { id: id + ".label" }),
        field("general", "value", "Значение", { id: id + ".value" }),
        field("general", "unit", "Единица", { id: id + ".unit" }),
      ],
    };
    return { ...r, rows: [...r.rows, added] };
  });
  return derive({ ...view, fields: view.fields.map(revise), repeaters, revision, saveLabel: "Есть изменения" });
}
