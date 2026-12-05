import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";
import { readExchangeFile } from "../../src/storage/exchange";
import type { StoredPayload } from "../../src/storage/file";
import { inspectFileTarget } from "../../src/web/fileTarget";
import { checkHistoryBudget, unpackArchive, packArchive } from "../../src/excel/archive";
import { blankRow, decodeCellText, encodeCellText, projectTrial, readVisible } from "../../src/excel/projection";
import { checkPackageUsage, fieldsV1, limits, measurementAddress, type PackageUsage } from "../../src/excel/schema";
import { acceptedPlanTemplate, compareProjection, emptyTemplate, exportWorkbook, prepareCandidate,
  previewWorkbook, type Workbook } from "../../src/excel/workbook";

async function source(name: string) {
  const bytes = await readFile("docs/meeting-04/acceptance-examples/" + name + ".vsz-trial.json");
  return (await readExchangeFile(bytes)).payload;
}
let history: StoredPayload, planned: StoredPayload, full: Workbook;
beforeAll(async () => {
  history = await source("03-t06-history");
  planned = await source("04-planned");
  full = await exportWorkbook(history, "history");
});
async function preview(book: unknown) {
  const result = await previewWorkbook(book);
  if (result.state === "rejected") throw Error(result.message);
  return result;
}

describe("Схема и исходная запись", () => {
  it("закрепляет четыре группы PDF и исходные поля, исключает персональные поля из проекции", () => {
    expect(fieldsV1.slice(0, 8).map(f => [f.area, f.key, f.row])).toEqual([
      ["reportMeta","title",6], ["reportMeta","date",7], ["machine","model",8], ["machine","serial",9],
      ["machine","inventory",10], ["reportMeta","notes",11], ["axis","axisName",14], ["axis","fullTravelMm",15]]);
    expect(new Set(fieldsV1.map(f => f.key)).size).toBe(fieldsV1.length);
    expect(new Set(fieldsV1.map(f => f.sheet + f.row)).size).toBe(fieldsV1.length);
    expect(full.visible.fields).not.toHaveProperty("operator");
    expect(history.trial.reportMeta.operator).toBeTruthy();
  });
  it("различает адрес повтора и его индекс в исходном массиве", () => {
    const trial = structuredClone(history.trial), p = trial.inputs.positions[0];
    p.observations.down = [...p.observations.down].reverse().map(o => ({ ...o, raw: "r" + o.repeat, sourceUnit: "mm" }));
    const row = projectTrial(trial).rows[0];
    expect(row.values.slice(5)).toEqual(["r1","r2","r3","r4","r5"]);
    expect(row.units).toEqual([...Array(5).fill("мкм"), ...Array(5).fill("мм")]);
    expect(measurementAddress(1, 7)).toBe("Измерения!K10");
  });
  it.each(["0", "-0", "−0,00100", "40.000", "0,00001", "1e-12", "abc", "1e-", " ", "", null,
    "=1+1", "+2.0", "@текст", "_x000D_", "0." + "0".repeat(4093) + "1"])("сохраняет литерал примера %#", async value => {
    const w = emptyTemplate(); w.visible.rows.push(blankRow(1, "40.000")); w.visible.rows[0].values[7] = value;
    w.visible.fields.serial = "000014"; w.visible.fields.date = "2024-02-29";
    const { token } = await preview(w);
    const draft = await prepareCandidate(w, { token, action: "new-draft" });
    expect(draft.trial.inputs.positions[0].observations.down[2]).toEqual({ raw: value, repeat: 3, sourceUnit: "um" });
    expect(draft.trial.machine.serial).toBe("000014");
    expect(draft.trial.reportMeta.date).toBe("2024-02-29");
  });
  it.each([40, { formula: "1+1", cached: "2" }, true, { type: "error" }])("отказывает с адресом для нетекстового первичного значения %#", value => {
    const w = structuredClone(full);
    expect(() => readVisible({ ...w.visible, rows: [{ ...w.visible.rows[0], values: [value, ...w.visible.rows[0].values.slice(1)] }] })).toThrow("Измерения!D8");
  });
  it.each([null, "", "«»", "\\«»", "\\данные", "\\\\", "42", " "])("кодирует различимые состояния текстовой ячейки %#", value => {
    expect(decodeCellText(encodeCellText(value))).toBe(value);
    if (value === "") expect(encodeCellText(value)).toBe("«»");
  });
  it("видит отдельно очищенную ячейку, явную пустую строку и пробел", () => {
    const a = structuredClone(full.visible), b = structuredClone(a);
    a.rows[0].values[1] = ""; b.rows[0].values[1] = null;
    expect(compareProjection(a,b).addresses).toEqual(["Измерения!E8"]);
    b.rows[0].values[1] = " ";
    expect(compareProjection(a,b).groups).toEqual(["Наблюдения"]);
  });
  it("различает отсутствующий ключ и записанное пустое значение паспорта", async () => {
    const modified = structuredClone(full); modified.visible.fields.serial = "";
    expect((await preview(modified)).groups).toEqual(["Номера оборудования"]);
  });
  it("сохраняет исходное написание ответов об условиях", async () => {
    const trial = structuredClone(planned.trial);
    const invalid = emptyTemplate(); invalid.visible.fields.unloaded = "Как введено: yes";
    expect(() => readVisible(invalid.visible)).toThrow("Неоднозначная");
    for (const raw of ["yes", "no", "unknown", "na", "Да", "Как введено: x", ""]) {
      trial.conditions.fields.unloaded = raw;
      const w = emptyTemplate(); w.visible = projectTrial(trial);
      const draft = await prepareCandidate(w, { token: (await preview(w)).token, action: "new-draft" });
      expect(draft.trial.conditions.fields.unloaded).toBe(raw);
    }
  });
});
describe("Шаблон, план и агрегат", () => {
  it("оставляет обычный шаблон без принятых позиций и истории", () => {
    const w = emptyTemplate(); expect(w.archive).toBeNull(); expect(w.visible.rows).toEqual([]);
  });
  it("берёт восемь реальных координат принятого плана, очищает все 80 значений", async () => {
    const w = await acceptedPlanTemplate(planned.trial);
    expect(w.visible.rows.map(r => r.target)).toEqual(["40","182","395","679","821","1034","1318","1460"]);
    expect(w.visible.rows.flatMap(r => r.values)).toEqual(Array(80).fill(null));
    expect(w.visible.fields).toMatchObject({ axisName: "X", fullTravelMm: "1500", left: "40", right: "1460" });
    expect(w.archive).toBeNull();
  });
  it("отклоняет предпросмотр и несовместимый с матрицей принятый план", async () => {
    const trial = structuredClone(history.trial); trial.planning.form.left = "42";
    await expect(acceptedPlanTemplate(trial)).rejects.toThrow("примените план");
    const wrong = structuredClone(planned.trial); wrong.inputs.positions[0].targetMm = "123";
    await expect(acceptedPlanTemplate(wrong)).rejects.toThrow();
  });
  it("восстанавливает все данные T06 и все события выдачи", async () => {
    const p = await preview(full); expect(p.state).toBe("unchanged");
    const result = await prepareCandidate(full, { token: p.token, action: "restore" });
    expect(result).toEqual(history);
    expect(result.runs).toHaveLength(2); expect(result.reports.flatMap(r => r.issuances)).toHaveLength(3);
    expect(result.trial.reportMeta.operator).toBe(history.trial.reportMeta.operator);
  });
  it("сохраняет план, квитанцию и первичные строки при выгрузке исходников без истории", async () => {
    const w = await exportWorkbook(planned, "sources");
    const result = await prepareCandidate(w, { token: (await preview(w)).token, action: "restore" });
    expect(result).toEqual({ trial: planned.trial, runs: [], reports: [] });
  });
  it("сохраняет порядок канонических байтов полной резервной копии", async () => {
    const original = await readFile("docs/meeting-04/acceptance-examples/03-t06-history.vsz-trial.json");
    expect(Buffer.from(await unpackArchive(full.archive))).toEqual(original);
  });
  it("поддерживает 2048 строк и 20480 адресов при соблюдении байтовых пределов", () => {
    const w = emptyTemplate(); w.visible.rows = Array.from({length:2048}, (_, i) => blankRow(i+1));
    expect(readVisible(w.visible).rows).toHaveLength(2048);
    w.visible.rows.push(blankRow(2049)); expect(() => readVisible(w.visible)).toThrow("2048");
  });
  it("учитывает отсутствие истории при конфликте с полной локальной записью", async () => {
    const sources = await exportWorkbook(history, "sources");
    const file = await readExchangeFile(await unpackArchive(sources.archive));
    const localFull = await readExchangeFile(await unpackArchive(full.archive));
    const stored = { trialId: history.trial.trialId, savedAt: history.trial.updatedAt, runDates:{}, generation:"g", storageVersion:"v", contentDigest:localFull.digest, payload:history };
    const repo: Parameters<typeof inspectFileTarget>[0] = { fileSlot: async () => ({ ok:true, value: { generation:"g", head:{trialId:history.trial.trialId, deleted:false, storageVersion:"v"} } }),
      read: async () => ({ ok:true, value:stored }) };
    expect((await inspectFileTarget(repo, file)).kind).toBe("different");
    expect(history.reports).toHaveLength(3);
  });
});
describe("Редактирование", () => {
  it.each([
    ["title","Название",false], ["date","Дата",false], ["model","Модель станка",true],
    ["serial","Номера оборудования",true], ["inventory","Номера оборудования",true], ["axisName","Ось",true],
    ["fullTravelMm","Ось",true], ["system","Система отсчёта",true], ["positive","Направление и знак",true],
    ["sign","Измерительные средства",true], ["scale","Сведения о станке",true],
  ] as const)("проверяет группу %s", async (key, group, physical) => {
    const w = structuredClone(full); w.visible.fields[key] = key === "date" ? "2026-12-05" : "Изменено";
    const p = await preview(w);
    expect(p).toMatchObject({ state:"changed", physicalReview:physical, groups:[group] });
    await expect(prepareCandidate(w,{token:p.token, action:"restore"})).rejects.toThrow();
    if (physical) await expect(prepareCandidate(w,{token:p.token,action:"new-draft"})).rejects.toThrow("принадлежность");
    const draft = await prepareCandidate(w, {token:p.token,action:"new-draft", observationsBelongHere:true});
    expect(draft.trial.trialId).not.toBe(history.trial.trialId); expect(draft.trial.recordRevision).not.toBe(history.trial.recordRevision);
    expect(draft.trial.origin).toEqual(history.trial.origin);
    expect(draft.runs).toEqual([]); expect(draft.reports).toEqual([]); expect(draft.trial.planning.accepted).toBeUndefined();
    expect(projectTrial(draft.trial).fields[key]).toBe(w.visible.fields[key]);
  });
  it("сравнивает каждое отображаемое поле, включая поздние условия и температуру", () => {
    for (const f of fieldsV1) {
      const v = structuredClone(full.visible); v.fields[f.key] = "1";
      expect(compareProjection(full.visible, v).addresses).toEqual([f.sheet + "!C" + f.row]);
    }
    const v = structuredClone(full.visible); v.temperatures.push({ location:"Стол", start:"20,0", end:"21.00" });
    expect(compareProjection(full.visible,v).groups).toEqual(["Температурные точки"]);
  });
  const first = { location: "Стол", start: "20.01", end: "20.02" };
  const second = { location: "Опора", start: "21.01", end: "21.02" };
  const partial = { location: "Кожух", start: null, end: "22.875" };
  const blank = { location: null, start: null, end: null };
  it.each([
    { label: "конец первой точки", before: [first, second], after: [{ ...first, end: "20.025" }, second], cells: ["D72"] },
    { label: "два поля", before: [first, second], after: [{ ...first, start: "20.010" }, { ...second, end: "22.125" }], cells: ["C72", "D73"] },
    { label: "добавление", before: [first, second], after: [first, second, partial], cells: ["B74", "D74"] },
    { label: "удаление", before: [first, second], after: [first], cells: ["B73", "C73", "D73"] },
    { label: "удаление частичной точки", before: [first, partial], after: [first], cells: ["B73", "D73"] },
    { label: "явный пустой текст", before: [partial], after: [{ ...partial, start: "" }], cells: ["C72"] },
    { label: "пустая строка модели", before: [first], after: [first, blank], cells: ["B73:D73"] },
  ])("возвращает адреса температурных точек — $label", ({ before, after, cells }) => {
    const diff = compareProjection({ ...full.visible, temperatures: before }, { ...full.visible, temperatures: after });
    expect(diff).toEqual({ groups: ["Температурные точки"], addresses: cells.map(c => "Условия!" + c), physicalReview: false });
  });
  it("проверяет обе строки каждой позиции и порядок строк", async () => {
    const w = structuredClone(full);
    w.visible.rows[2].target = "500.00000000000000001";
    w.visible.rows[4].values[9] = "-0"; w.visible.rows[4].units[9] = "мм";
    [w.visible.rows[0],w.visible.rows[1]] = [w.visible.rows[1],w.visible.rows[0]];
    const p = await preview(w);
    expect(p.physicalReview).toBe(true); expect(p.groups).toEqual(expect.arrayContaining(["Координаты","Порядок позиций","Наблюдения","Единицы наблюдений"]));
    expect(p.addresses).toEqual(expect.arrayContaining(["Измерения!B8","Измерения!C12","Измерения!M16","Измерения!M17"]));
  });
  it("привязывает согласие к проверенной редакции книги", async () => {
    const w = structuredClone(full); w.visible.fields.serial = "001";
    const p = await preview(w); w.visible.fields.serial = "002";
    await expect(prepareCandidate(w,{token:p.token,action:"new-draft",observationsBelongHere:true})).rejects.toThrow("после просмотра");
  });
  it("не подхватывает изменения входного объекта во время асинхронной проверки", async () => {
    const w = structuredClone(full);
    const pending = previewWorkbook(w); w.visible.fields.model = "Другая модель";
    w.archive!.chunks[0].data = ""; expect((await pending).state).toBe("unchanged");
  });
});
describe("Отказы до подготовки кандидата", () => {
  it.each(["fragment", "order", "length", "checksum", "base64", "missing", "version", "scope", "caption", "sheet", "ordinal", "repeat", "unit", "long"])("отклоняет %s", async fault => {
    const w = structuredClone(full); const a = w.archive!;
    if (fault === "fragment") a.chunks.pop();
    if (fault === "order") a.chunks.reverse();
    if (fault === "length") a.chunks[0].bytes--;
    if (fault === "checksum") a.digest = "0".repeat(64);
    if (fault === "base64") a.chunks[0].data = " ".repeat(a.chunks[0].data.length);
    if (fault === "missing") w.archive = null;
    if (fault === "version") Object.assign(w,{version:"2.0"});
    if (fault === "scope") { w.kind = "sources"; w.caption = "Исходные данные"; }
    if (fault === "caption") w.caption = "Шаблон испытания";
    if (fault === "sheet") w.sheets.pop();
    if (fault === "ordinal") w.visible.rows[0].ordinal = 2;
    if (fault === "repeat") w.visible.rows[0].values.pop();
    if (fault === "unit") Object.assign(w.visible.rows[0].units,{0:"cm"});
    if (fault === "long") w.visible.rows[0].values[0] = "0".repeat(4097);
    expect((await previewWorkbook(w)).state).toBe("rejected");
    await expect(prepareCandidate(w,{action:"new-draft",token:"",observationsBelongHere:true})).rejects.toThrow();
  });
  it.each([["changed-raw-old-hash","FILE_INTEGRITY"],["altered-result-rehashed","FILE_STRUCTURE"]])("повторно проверяет %s даже после правки видимых полей", async (base, code) => {
    const bytes = await readFile("docs/meeting-04/exchange-examples/negative/" + base + ".vsz-trial.json");
    const w = structuredClone(full); w.archive = await packArchive(bytes); w.visible.fields.title = "Правка";
    expect(await previewWorkbook(w)).toMatchObject({ state:"rejected",code });
  });
  it.each(["2026-02-29", "12/05/2026", "46000"])("отклоняет неоднозначную или невозможную дату %s", async date => {
    const w = emptyTemplate(); w.visible.fields.date = date;
    expect(await previewWorkbook(w)).toMatchObject({state:"rejected",address:"Испытание!C7"});
  });
  it("сохраняет текст прежней даты в исходной редакции и сообщает о нём", async () => {
    const p = await source("02-t06"); p.trial.reportMeta.date = "04/05/2025";
    const w = await exportWorkbook(p,"sources"), review = await preview(w);
    expect(review.state).toBe("unchanged"); expect(review.warnings.length).toBe(1);
    expect(await prepareCandidate(w,{action:"restore",token:review.token})).toEqual(p);
  });
  it("ограничивает совокупный объём исходного текста до вычисления контрольных сумм", () => {
    const w = emptyTemplate(), raw = "1".repeat(4096);
    w.visible.rows = Array.from({length:410}, (_,i) => ({...blankRow(i+1),values:Array(10).fill(raw)}));
    expect(() => readVisible(w.visible)).toThrow("ресурс");
  });
  it("ограничивает стоимость повторного расчёта, восстановления отчётов и событий", () => {
    const run = { runId:"a", inputSnapshot:{ axis:{}, profile:{}, positions:Array(2048).fill(null) } };
    const report = { runId:"a", issuances:[] };
    const p = { trial:{}, runs:[run], reports:Array(15).fill(report) };
    expect(() => checkHistoryBudget(p)).not.toThrow();
    expect(() => checkHistoryBudget({...p,reports:Array(16).fill(report)})).toThrow("ресурс");
    expect(() => checkHistoryBudget({...p,runs:Array(257).fill(run)})).toThrow("ресурс");
    expect(() => checkHistoryBudget({...p,reports:Array(257).fill(report)})).toThrow("ресурс");
    expect(() => checkHistoryBudget({...p,reports:[{...report,issuances:Array(2049).fill(null)}]})).toThrow("ресурс");
  });
  it("проверяет каждую границу ресурсов до допуска данных", () => {
    const usage: PackageUsage = {fileBytes:1, inflatedBytes:1, partBytes:1, entries:1,sheets:1,depth:1,elements:1,cells:1};
    for (const name of Object.keys(usage) as (keyof PackageUsage)[]) {
      expect(() => checkPackageUsage({...usage,[name]:limits[name]})).not.toThrow();
      expect(() => checkPackageUsage({...usage,[name]:limits[name]+1})).toThrow("ресурс");
    }
  });
  it("не выделяет память под объявленный чрезмерный архив", async () => {
    await expect(unpackArchive({bytes:limits.archiveBytes+1,count:0,digest:"",chunks:[]})).rejects.toThrow("ресурс");
  });
});
