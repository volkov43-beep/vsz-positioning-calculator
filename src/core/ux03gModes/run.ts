import { snapshotDigest } from "../snapshot";
import { verifyPlan } from "../../planning/ux03gModes";
import { evaluateMode } from "./math";
import type { ModeBinding, ModeMath, ModeRow } from "./types";

export const policy = "vsz-num-0.2";
export const algorithm = "vsz-modes-1";
export interface ModeInput extends ModeBinding { rows: ModeRow[] }
export interface ModeRun {
  runId: string;
  trialId: string;
  inputRevision: number;
  recordRevision: number;
  basisRevision: number;
  inputDigest: string;
  resultDigest: string;
  algorithm: typeof algorithm;
  policy: typeof policy;
  rows: ModeRow[];
  metrics: Record<string, string>;
  createdAt: string;
}
export function immutable<T>(item: T): T {
  if (item && typeof item === "object") {
    for (const v of Object.values(item)) immutable(v);
    Object.freeze(item);
  }
  return item;
}
export function revisionOk(n: number) {
  return Number.isSafeInteger(n) && n >= 1;
}
export async function verifyBinding(b: ModeBinding) {
  if (typeof b.trialId !== "string" || !b.trialId.trim() ||
    ![b.inputRevision,b.recordRevision,b.basisRevision].every(revisionOk) ||
    b.recordRevision < b.inputRevision || b.inputRevision < b.basisRevision)
    throw Error("Проверьте идентификатор испытания и редакции.");
  verifyPlan(b.plan);
  if (await snapshotDigest(b.plan) !== b.planDigest) throw Error("Нарушена привязка плана.");
}
function toStrings(math: ModeMath) {
  return Object.fromEntries(Object.entries(math.metrics).map(([k, v]) => [k, String(v)]));
}
export function captureInput({ trialId, plan, planDigest, inputRevision, recordRevision, basisRevision, rows }: ModeInput) {
  return structuredClone({trialId, plan, planDigest, inputRevision, recordRevision, basisRevision, rows});
}

/** All publications, including a replay, refer to the same pre-await copy. */
export async function calculateMode(source: ModeInput, runId = String(crypto.randomUUID()),
    createdAt = new Date().toISOString()) {
  const input = captureInput(source);
  if (typeof runId !== "string" || !runId.trim() || !Number.isFinite(Date.parse(createdAt)))
    throw Error("Не подтверждены номер или дата расчёта.");
  await verifyBinding(input);
  const {plan, rows, trialId, inputRevision, recordRevision, basisRevision} = input;
  if (plan.blockers.length) throw Error(plan.blockers.join(" "));
  const math = evaluateMode(plan, rows);
  const inputDigest = await snapshotDigest(input);
  const key = { runId, trialId, inputRevision, recordRevision, basisRevision, inputDigest, algorithm, policy, createdAt };
  const resultDigest = await snapshotDigest({ key, math });
  const run: ModeRun = { ...key, algorithm, policy, rows, resultDigest, metrics: toStrings(math) };
  return immutable({run, math});
}
