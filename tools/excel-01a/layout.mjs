// Optional bootstrap of the approved empty master. All source strings are written by package.py.
import fs from "node:fs/promises";
import { Workbook, SpreadsheetFile } from "@oai/artifact-tool";

const [schemaPath, logoPath, output] = process.argv.slice(2);
const schema = JSON.parse(await fs.readFile(schemaPath, "utf8")), wb = Workbook.create();
const red = "#C9281D", navy = "#0F2440", ink = "#1B2430", grey = "#E6EBF2";
const muted = "#5A6779", line = "#B8C2CF", green = "#F0F8F3", greenInk = "#215B42";
const font = (size = 10, color = ink, bold = false) => ({ name: "Open Sans", size, color, bold });
const [guide, trial, matrix, conditions, meta] =
  ["Инструкция", "Испытание", "Измерения", "Условия", "_ВСЗ"].map(name => wb.worksheets.add(name));
function put(s, cell, value) { s.getRange(cell).values = [[value]]; }
function width(s, column, pixels) { s.getRange(column + "1").format.columnWidthPx = pixels; }
function joined(s, range, value) { s.getRange(range).merge(); put(s, range.split(":")[0], value); }
function base(s, last, bottom, title) {
  s.showGridLines = false;
  s.getRange("A1:" + last + bottom).format.font = font();
  s.getRange("A1:" + last + bottom).format.verticalAlignment = "center";
  s.getRange("A1:" + last + bottom).format.rowHeight = 18;
  width(s, "A", 15);
  s.getRange("A1").format.rowHeight = 9;
  s.getRange("B2:" + last + "2").format.font = font(15, navy, true);
  s.getRange("B2:" + last + "2").format.borders = { bottom: { style: "medium", color: red } };
  s.getRange("B2").format.rowHeight = 28;
  put(s, "B2", title);
  put(s, "B3", s.name);
  s.getRange("B3").format.font = font(9, muted);
  s.getRange("B4").format.rowHeight = 6;
}
function band(s, row, end, label) {
  const r = s.getRange("B" + row + ":" + end + row);
  r.format.fill = grey; r.format.font = font(10, navy, true); r.format.rowHeight = 21;
  put(s, "B" + row, label);
}
function editable(s, address) {
  const r = s.getRange(address);
  r.format.fill = green; r.format.font = font(10, greenInk);
  r.format.borders = { preset: "all", style: "thin", color: line };
  r.setNumberFormat("@");
}
base(guide, "C", 21, "");
width(guide, "B", 192); width(guide, "C", 665);
put(guide, "B3", null); put(guide, "C2", "Испытание точности позиционирования");
put(guide, "C3", "Вятский станкостроительный завод");
guide.getRange("C3").format.font = font(10, muted);
guide.getRange("B2").format.rowHeight = 32; guide.getRange("B3").format.rowHeight = 21;
guide.images.add({ dataUrl: "data:image/png;base64," + (await fs.readFile(logoPath)).toString("base64"),
  anchor: { from: { row: 1, col: 1, rowOffsetPx: 4, colOffsetPx: 1 }, extent: { widthPx: 59, heightPx: 59 } } });
band(guide, 5, "C", "Вид книги"); put(guide, "C5", "Шаблон испытания");
joined(guide, "B7:C7", "Все расчёты выполняются в калькуляторе ВСЗ. В этой книге заполняются исходные данные испытания");
guide.getRange("B7:C7").format = { fill: "#FDF1EF", font: font(11, "#8E1B14", true), wrapText: true, rowHeight: 34, verticalAlignment: "center" };
const guideRows = [
  ["Реквизиты", "На листе «Испытание» заполните зелёные поля. Для выдачи PDF нужны название, дата, модель станка и хотя бы один из двух номеров. Черновик можно оставить неполным."],
  ["Координаты", "На листе «Измерения» введите координату каждой позиции в мм. Для дополнительной позиции скопируйте обе строки в конец таблицы и укажите следующий номер."],
  ["Подходы и повторы", "Для каждой цели запишите пять отклонений при подходе в положительном направлении (↑) и пять при подходе в отрицательном (↓). Сохраняйте знак показания."],
  ["Единицы", "Под каждым показанием указана его единица. В новом шаблоне это мкм. Если прибор выдаёт мм, впишите мм под соответствующим значением."],
  ["Запись с прибора", "Вводите показания как текст вместе со знаком и всеми нулями. Формулы в полях измерений не допускаются. Вставляя число из другой таблицы, сверьте текст с исходной записью."],
  ["Пустая запись", "Пустая ячейка означает отсутствие значения. Две кавычки «» обозначают сохранённую строку нулевой длины. Чтобы очистить ячейку, нажмите Delete."],
  ["Условия испытания", "На листе «Условия» укажите измерительную систему и условия работы. В конце листа можно добавить точки контроля температуры."],
  ["Открытие файла", "Сохраните книгу в формате .xlsx. После подключения Excel выберите в калькуляторе «Загрузить испытание из Excel», проверьте предпросмотр и подтвердите открытие."],
  ["Архив и выдача", "Для резервной копии выбирайте полное испытание с историей. В сохранённых реквизитах и старых отчётах могут быть персональные сведения. Для просмотра и печати выдайте PDF из калькулятора."],
  ["Применимость", "Демонстрационный расчёт охватывает одну линейную ось, полный ход до 2000 мм. Методика и численная политика проходят согласование. Для приёмки станков расчёт не применяется."],
];
guideRows.forEach(([label, text], i) => {
  const row = 9 + i;
  put(guide, "B" + row, label); put(guide, "C" + row, text);
  const r = guide.getRange("B" + row + ":C" + row);
  r.format.wrapText = true; r.format.rowHeight = 42;
  r.format.borders = { bottom: { style: "thin", color: "#D5DCE6" } };
  guide.getRange("B" + row).format.font = font(10, navy, true);
});

base(trial, "D", 22, "Паспорт испытания");
width(trial, "B", 260); width(trial, "C", 357); width(trial, "D", 330);
band(trial, 5, "D", "Основные сведения"); band(trial, 13, "D", "Параметры оси");
put(trial, "D7", "ГГГГ-ММ-ДД (2026-12-05)");
put(trial, "D9", "Номер в исходном написании"); put(trial, "D10", "Для PDF нужен один номер");
trial.getRange("D6:D21").format.font = font(9, muted);
base(conditions, "D", 72, "Условия и оборудование");
width(conditions, "B", 395); width(conditions, "C", 345); width(conditions, "D", 150);
for (const section of schema.sections) band(conditions, section.row, "D", section.title);
for (const f of schema.fields) {
  const s = f.sheet === "Испытание" ? trial : conditions;
  put(s, "B" + f.row, f.label); editable(s, "C" + f.row);
  s.getRange("B" + f.row).format.wrapText = true;
  s.getRange("C" + f.row).format.wrapText = true;
  s.getRange("B" + f.row).format.rowHeight = f.label.length > 49 || f.key === "notes" ? 33 : 22;
  if (f.fact) { put(s, "D" + f.row, "Да / Нет / Неизвестно / Неприменимо");
    s.getRange("D" + f.row).format.font = font(8, muted); s.getRange("D" + f.row).format.wrapText = true; }
}
band(conditions, 70, "D", "Точки контроля температуры");
conditions.getRange("B71:D71").values = [["Место измерения", "В начале, °C", "В конце, °C"]];
editable(conditions, "B72:D72");
base(matrix, "M", 9, "");
joined(matrix, "B2:M2", "Исходные измерения");
width(matrix, "B", 112); width(matrix, "C", 175);
for (const c of "DEFGHIJKLM") width(matrix, c, 101);
joined(matrix, "B5:M5", "Введите показания как текст. Единица указана в ячейке под каждым показанием.");
matrix.getRange("B5:M5").format.font = font(10, muted);
joined(matrix, "D6:H6", "Подход в положительном направлении");
joined(matrix, "I6:M6", "Подход в отрицательном направлении");
matrix.getRange("D6:M6").format.fill = grey; matrix.getRange("D6:M6").format.horizontalAlignment = "center";
matrix.getRange("B7:M7").values = [schema.header];
matrix.getRange("B7:M7").format = { fill: navy, font: font(10, "#FFFFFF", true), horizontalAlignment: "center", verticalAlignment: "center", rowHeight: 23 };
editable(matrix, "C8:M8"); editable(matrix, "D9:M9");
matrix.getRange("D9:M9").format.font = font(8, greenInk);
matrix.getRange("B8").format.rowHeight = 24; matrix.getRange("B9").format.rowHeight = 15;
put(matrix, "B8", 1); put(matrix, "C9", "Единица");
matrix.getRange("C9").format.font = font(8, muted);
matrix.getRange("D9:M9").values = [Array(10).fill("мкм")];
matrix.getRange("B8:M9").format.horizontalAlignment = "center";
matrix.getRange("B7:M7").format.borders = { insideVertical: { style: "thin", color: "#B8C2CF" } };
matrix.freezePanes.freezeRows(7);
for (const [i, key] of ["format", "version", "kind"].entries()) put(meta, "A" + (i + 1), key);
wb.recalculate();
await (await SpreadsheetFile.exportXlsx(wb)).save(output);
