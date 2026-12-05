// Local-only entry for browser acceptance. Production, Pages and the portable HTML use src/web/main.tsx.
import { createRoot } from "react-dom/client";
import { calculateAxis, isCurrentAxisResult } from "../../src/core/axis";
import { prepareReport } from "../../src/reporting/snapshot";
import { ReportOutput } from "../../src/web/ReportOutput";
import { draft, editorPosition } from "../../src/web/model";
import { freshSession } from "../../src/web/planModel";
import { fields, type FieldDefinition } from "../../src/web/reportFields";
import { newRecord, updateRecord } from "../../src/web/reportRecord";
import "../../src/web/style.css";
import "../../src/web/report.css";

const counts: Record<string, number> = {
  uneven: 8,
  full: 11,
  missing: 5,
  negativeB: 5,
  precision: 5,
  negativeX: 8,
  matrix64: 64,
  matrix100: 100,
  raw1000: 5,
  raw4096: 5,
  multilineNotes: 5,
  multilineComponents: 5,
  ties100: 100,
  ties256: 256,
};
function field(f: FieldDefinition) {
  if (f.key === "title") return "Учебная проверка линейной оси X";
  if (f.key === "organization") return "Учебная лаборатория ВСЗ";
  if (f.key === "operator") return "Синтетический исполнитель";
  if (f.key === "number") return "СИН-ПДФ-011";
  if (f.key === "notes")
    return "Синтетический пример. Символы ↑ ↓ B̄ μ ν ± − ². Строка <учебный тег> напечатана как текст.";
  if (f.kind === "fact") return f.key === "air" ? "na" : "yes";
  if (f.kind === "date") return "2025-03-17";
  if (f.kind === "time") return f.key === "endTime" ? "11:30" : "09:00";
  if (f.kind === "unit") return "мм/мин";
  if (f.kind === "year") return "2025";
  if (["percent", "positive", "nonnegative"].includes(f.kind ?? "")) return "25,000";
  return "Учебные сведения · " + f.label;
}
async function main() {
  const name = location.hash.slice(1) || "full",
    n = counts[name];
  if (!n) throw Error("Неизвестный контрольный пример");
  const req = draft(false);
  req.runId = crypto.randomUUID();
  req.origin = { kind: "synthetic", sourceId: "PDF-QA-" + name };
  req.inputs.axis.fullTravelMm = "2000";
  let record = newRecord(req.trialId);
  for (const f of fields.filter(f => ["title", "date", "model", "serial"].includes(f.key)))
    record = updateRecord(record, req.inputs, { key: f.key, value: field(f) });
  if (name === "full") {
    for (const f of fields) record = updateRecord(record, req.inputs, { key: f.key, value: field(f) });
    record = updateRecord(record, req.inputs, {
      temperatures: [{ id: "t1", location: "Учебная станина", start: "20,0100", end: "20,0200" }],
    });
  }
  if (name === "multilineNotes" || name === "multilineComponents") {
    const key = name === "multilineNotes" ? "notes" : "components";
    const value = Array.from({ length: 240 }, (_, i) =>
      `Строка ${String(i + 1).padStart(3, "0")} · синтетическое описание ${key}`
    ).join("\n");
    record = updateRecord(record, req.inputs, { key, value });
  }
  record = updateRecord(record, req.inputs, { view: "showObservations", enabled: true });
  record = updateRecord(record, req.inputs, { view: "showMeanBoth", enabled: true });
  req.inputs.positions = Array.from({ length: n }, (_, i) => {
    const ties = name === "ties100" || name === "ties256";
    const x = ties ? i : i * 15 + (i % 3) * 2 - (name === "negativeX" ? 51 : 0);
    const values = (d: number) => Array.from({ length: 5 }, (_, j) => ties ? "0" : String((i * 10 + j + 1) * d));
    const row = editorPosition("p" + String(i + 1).padStart(3, "0"), String(x), values(-1), values(1));
    if ((name === "raw1000" || name === "raw4096") && i === 1) {
      const length = name === "raw1000" ? 1000 : 4096;
      row.observations.up[2].raw = "12.5".padEnd(length, "0");
    }
    if (name === "precision" && i === 1)
      Object.assign(row.observations.up[2], {
        raw: "−0,000000000000000000123456789012345678900000000000000000000000",
        sourceUnit: "mm",
      });
    return row;
  });
  const result = await calculateAxis(req);
  if (result.state !== "research-computed") throw Error(JSON.stringify(result.errors));
  const snapshot = await prepareReport(record, req, result, freshSession(), () => true);
  if (!snapshot || (name === "full" && snapshot.assessment.missing.length))
    throw Error("Неполный контрольный снимок");
  createRoot(document.getElementById("root")!).render(
    <ReportOutput
      snapshot={snapshot}
      showErrors={false}
      onIncomplete={() => { throw Error("Контрольный снимок должен быть готов к выдаче"); }}
      edit={() => { throw Error("В контрольном снимке нет редактируемых реквизитов"); }}
      isLive={() => true}
      validate={() => isCurrentAxisResult(result, req)}
    />,
  );
}
main().catch((error) => {
  document.getElementById("root")!.textContent = String(error);
});
