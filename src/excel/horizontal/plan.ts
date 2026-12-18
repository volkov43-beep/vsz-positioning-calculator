import { normalize } from "../../core/input";
import { Q } from "../../core/rational";
import { snapshotDigest } from "../../core/snapshot";
import { decimalString } from "../../planning/decimal";
import { readTrial, type StoredTrial } from "../../storage/trial";
import { protocolOf } from "../../web/ux03gData/schema";
import { limits } from "../schema";

export type Mode = "achieved" | "deviation";
export type Unit = "mm" | "um";
export const conversionVersion = "decimal-g2-1";
export const format = "vsz-horizontal";
export const version = "1.0";
export const matrix = "Ввод";
export const passport = "Паспорт";
export const directions = ["down", "up"] as const;
export const arrow = { down: "↓", up: "↑" };
export function column(index: number): string {
  let s = "";
  for (let i = index; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s;
  return s;
}
export const pair = (i: number) => [column(3 + 2 * i), column(4 + 2 * i)] as const;
export const unitFor = (mode: Mode): Unit => mode === "achieved" ? "mm" : "um";

export type Code = "G2-UNIT" | "G2-PLAN" | "G2-UNSUPPORTED" | "G2-MIXED" | "G2-ORDER" |
  "G2-STRUCTURE" | "G2-FORMAT" | "G2-CONFIRM" | "G2-DIRECTION" | "G2-TYPE" |
  "G2-DERIVED" | "G2-STALE" | "G2-INCOMPLETE";
export class Problem extends Error {
  constructor(readonly code: Code, readonly at: string, message: string) {
    super(message);
  }
}
export function requireMode(mode: Mode, unit: Unit) {
  if (mode !== "achieved" && mode !== "deviation")
    throw new Problem("G2-MIXED", "mode", "Выберите один вид измерений.");
  if (unit !== unitFor(mode)) throw new Problem("G2-UNIT", "unit", "Проверьте тип и единицу ввода.");
}

export const mm = (raw: string) => normalize(raw, "mm", { field: "targetMm" }, "mm");
const scale = new Q(1000n);
/** Also supports explicit deviation/mm in memory. It is not a third template. */
export function convert(mode: Mode, unit: Unit, raw: string | null, targetMm: string | null) {
  if (!(mode === "deviation" && unit === "mm")) requireMode(mode, unit);
  if (raw === null || targetMm === null) return null;
  const target = mm(targetMm).d;
  const source = normalize(raw, unit, { field: "reading" }, unit);
  const value = mode === "achieved" ? source.d.sub(target).mul(scale)
    : unit === "mm" ? source.d.mul(scale) : source.d;
  const um = decimalString(value);
  normalize(um, "um", { field: "deviationUm" }); // Check core limits without using binary64 for arithmetic.
  return um;
}
export function achievedMm(targetMm: string, deviationUm: string) {
  return decimalString(mm(targetMm).d.add(normalize(deviationUm, "um", { field: "deviationUm" }).d.div(scale)));
}

export async function accepted(source: StoredTrial, mode: Mode) {
  requireMode(mode, unitFor(mode));
  if (source?.inputs?.axis?.kind !== "linear")
    throw new Problem("G2-UNSUPPORTED", "axis", "Поддерживается только короткая линейная ось.");
  const trial = await readTrial(structuredClone(source));
  const { planning, inputs, trialId, planBasisRevision, basisRevision, recordRevision } = trial;
  const { receipt, frame, accepted: proposal } = planning;
  const protocol = protocolOf(trial);
  if (protocol.edition !== "2006" || proposal?.profile.state === "outside")
    throw new Problem("G2-UNSUPPORTED", "profile", "Требуется базовый профиль 2006 до 2 000 мм.");
  if (mode !== protocol.entryMode)
    throw new Problem("G2-MIXED", "entryMode", "Режим файла и выбор в испытании должны совпадать.");
  if (!receipt || !planBasisRevision || planBasisRevision !== basisRevision || proposal?.state !== "draft" ||
      proposal.profile.state !== "short" || !frame?.system.trim() || !frame.positiveDirection.trim() ||
      !inputs.axis.name.trim() || inputs.positions.length < 5 || inputs.positions.length > limits.positions)
    throw new Problem("G2-PLAN", "planning", "Нужен действующий принятый план с квитанцией и системой координат.");
  const positions = inputs.positions.map(({ positionId, targetMm }) => ({ positionId, targetMm }));
  const basis = { normalization: "g2-plan-1", trialId, planBasisRevision, profile: inputs.profile,
    axis: inputs.axis, frame, proposalVersion: proposal.version, positions };
  const fingerprint = await snapshotDigest(basis);
  const unit = unitFor(mode);
  const templateId = await snapshotDigest({ format, version, fingerprint, mode, unit, receipt, recordRevision });
  const rows = [
    ["format", format], ["version", version], ["kind", "measurements"], ["mode", mode], ["unit", unit],
    ["templateId", templateId], ["trialId", trialId], ["recordRevision", recordRevision],
    ["planBasisRevision", planBasisRevision], ["normalization", basis.normalization], ["fingerprint", fingerprint],
    ["profileId", inputs.profile.profileId], ["profileVersion", inputs.profile.profileVersion],
    ["axis", inputs.axis.name], ["axisKind", inputs.axis.kind], ["fullTravelMm", inputs.axis.fullTravelMm!],
    ["system", frame.system], ["positiveDirection", frame.positiveDirection], ["order", "↓ ↑"],
    ["repeats", "5"], ["count", String(positions.length)], ["conversion", conversionVersion],
    ["receipt.trialId", receipt.trialId], ["receipt.proposalVersion", receipt.proposalVersion],
    ["receipt.inputRevision", String(receipt.inputRevision)], ["receipt.inputDigest", receipt.inputDigest],
    ["receipt.conditionsVersion", receipt.conditionsVersion], ["positionId", "targetMm"],
    ...positions.map(p => [p.positionId, p.targetMm]),
  ];
  if (rows.flat().some(s => !s || s.length > limits.text || /[\u0000-\u001f]|_x[\da-f]{4}_/i.test(s)))
    throw new Problem("G2-PLAN", passport, "Реквизит нельзя однозначно представить в паспорте XLSX.");
  return { trial, protocol, rows, fingerprint, templateId, mode, unit, basis, receipt };
}
export type Plan = Awaited<ReturnType<typeof accepted>>;
