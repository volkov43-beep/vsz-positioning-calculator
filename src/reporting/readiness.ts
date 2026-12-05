import type { TrialRecord } from "../web/reportRecord";

export const incompleteReportMessage = "Для скачивания отчёта заполните обязательные сведения об испытании";
export type RequiredField = "title" | "date" | "model" | "serial";
type Status = "present" | "missing" | "invalid";

export function dateStatus(raw: string): Status {
  if (!raw.trim()) return "missing";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || raw.startsWith("0000")) return "invalid";
  const date = new Date(raw + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === raw ? "present" : "invalid";
}

/** Product requirements for issuing a document. Independent of historical assessment and arithmetic. */
export function documentReadiness({ reportMeta, machine }: TrialRecord) {
  const groups: { field: RequiredField; label: string; status: Status }[] = [
    { field: "title", label: "Название испытания", status: reportMeta.title?.trim() ? "present" : "missing" },
    { field: "date", label: "Дата испытания", status: dateStatus(reportMeta.date ?? "") },
    { field: "model", label: "Модель станка", status: machine.model?.trim() ? "present" : "missing" },
    { field: "serial", label: "Заводской или инвентарный номер", status: machine.serial?.trim() || machine.inventory?.trim() ? "present" : "missing" },
  ];
  const filled = groups.filter(group => group.status === "present").length;
  return { groups, filled, ready: filled === groups.length,
    summary: `Заполнено ${filled} из ${groups.length} обязательных групп сведений` };
}

export function requireDocumentReady(record: TrialRecord) {
  if (!documentReadiness(record).ready) throw Error(incompleteReportMessage);
}
