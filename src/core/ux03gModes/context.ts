export type MetricKey = "A" | "A_up" | "A_down" | "E" | "E_up" | "E_down" | "M" | "R" | "R_up" | "R_down" | "B" | "Bbar";
export type AxisKind = "linear" | "rotary";
export type Cycle = "standard" | "stepped" | "other";
export type UContext = Readonly<{
  schema: "vsz-uncertainty-context-1";
  trialId: string; runId: string; inputRevision: number; inputDigest: string;
  recordRevision: string; basisRevision: string; // строковое каноническое представление фактических версий
  profileId: string; profileVersion: string; numericalPolicyVersion: string;
  edition: "2006" | "2016"; axisKind: AxisKind; axisName: string;
  targetUnit: "mm" | "deg"; deviationUnit: "um" | "arcsec";
  fullTravel: string; // исходная или точная нормализованная десятичная строка в targetUnit
  extent: "full" | "agreed-section" | "unknown";
  rangeStart: string; rangeEnd: string; // точные команды в targetUnit, развёрнутые для вращения
  cycle: Cycle; repeats: Readonly<{up: number; down: number}>;
  applicability: "confirmed" | "unconfirmed" | "outOfScope";
  metrics: Readonly<Partial<Record<MetricKey, string>>>;
  series?: readonly Readonly<{positionId: string; upSd?: string; downSd?: string; reversal?: string}>[];
}>;

import { canonicalSnapshot, snapshotDigest } from "../snapshot";
import { calculateMode, captureInput, immutable, type ModeInput, type ModeRun, policy } from "./run";

export interface LiveMode extends ModeInput { activeRunId: string | null; passport: Record<string,string> }

/** Consumers must supply the current state and recheck liveness after each asynchronous operation. */
export async function modeUContext(state: LiveMode, saved: ModeRun, live: () => boolean): Promise<UContext> {
  if (!live() || !saved || state.activeRunId !== saved.runId)
    throw Error("Нет актуального расчёта этого испытания.");
  const source = captureInput(state);
  const passport = structuredClone(state.passport);
  const {plan, trialId, inputRevision, recordRevision, basisRevision} = source;
  const {spec, profileId, profileVersion, axisKind, targetUnit, deviationUnit, fullTravel, rangeStart, rangeEnd, extent} = plan;
  if (spec.unlimited || !fullTravel)
    throw Error("Для передачи требуется конечный полный ход. Длина участка его не заменяет.");
  if (spec.cycle !== "standard" || ![1,5].includes(plan.n) || spec.directions !== "both" ||
      spec.method !== "sample" || !spec.axisName.trim()) throw Error("Процедура не поддержана для передачи.");
  if (!spec.passportDigest || await snapshotDigest(passport) !== spec.passportDigest)
    throw Error("Паспорт станка изменился. Проверьте принадлежность измерений.");
  const {run, math} = await calculateMode(source, saved.runId, saved.createdAt);
  if (!live() || state.activeRunId !== run.runId || canonicalSnapshot(captureInput(state)) !== canonicalSnapshot(source) ||
    canonicalSnapshot(state.passport) !== canonicalSnapshot(passport) || canonicalSnapshot(run) !== canonicalSnapshot(saved))
    throw Error("Расчёт или его исходные данные изменились. Выполните расчёт заново.");
  return immutable<UContext>({
    schema: "vsz-uncertainty-context-1", trialId, runId: run.runId, inputRevision, inputDigest: run.inputDigest,
    recordRevision: String(recordRevision), basisRevision: String(basisRevision),
    profileId, profileVersion, numericalPolicyVersion: policy, edition: spec.edition, axisKind, axisName: spec.axisName,
    targetUnit, deviationUnit, fullTravel, extent, rangeStart, rangeEnd, cycle: spec.cycle,
    repeats: {up: plan.n, down: plan.n}, applicability: plan.warnings.length ? "unconfirmed" : "confirmed",
    metrics: run.metrics, series: math.positions.map(p => ({
      positionId: p.positionId, reversal: String(p.reversal),
      ...(plan.n === 5 ? {upSd: String(p.up.sd), downSd: String(p.down.sd)} : {}),
    })),
  });
}

export async function verifyUContext(candidate: unknown, state: LiveMode, run: ModeRun, live: () => boolean) {
  const reference = await modeUContext(state, run, live);
  if (!live() || canonicalSnapshot(candidate) !== canonicalSnapshot(reference))
    throw Error("Снимок не соответствует актуальному расчёту и его единицам.");
  return reference;
}
