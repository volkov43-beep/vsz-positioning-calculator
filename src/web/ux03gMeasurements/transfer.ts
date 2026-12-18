import { checkAxisInputs } from "../../core/axis";
import { canonicalSnapshot } from "../../core/snapshot";
import { preview, recheck, type Confirmation, type Context, type Selection } from "../../excel/horizontal";
import { unitFor } from "../../excel/horizontal/plan";
import { archive, type Strategy } from "../../storage/measurementSource";
import { separateCopy } from "../../storage/repository";
import { captureTrial, restoreTrial, type StoredTrial } from "../../storage/trial";
import { protocolOf, type EntryMode } from "../ux03gData";
import { commitReadings } from "../ux03gData/commands";
import { addressKey, planReady } from "./projection";

export interface Decision { token: string; confirmations: Confirmation[]; strategy: Strategy }
export function contextFor(trial: StoredTrial, generation: string, storageVersion: string, draft: number): Context {
  if (!generation || !storageVersion || !planReady(trial,trial.inputs,trial.planning))
    throw Error("Проверьте параметры на вкладке 5, примите план и сохраните испытание.");
  return { trial, storageVersion, draftRevision: JSON.stringify([generation,draft]), compareEarlier: true };
}
export function selectionFor(mode: EntryMode, legacy?: { axis: string; origin: "example" | "measurement" }): Selection {
  const values = { mode, unit: unitFor(mode) };
  return legacy ? { ...values, format:"legacy", ...legacy, order:"↓ ↑", confirmTypeAndUnit:true }
    : { ...values, format:"horizontal" };
}

export async function inspect(bytes: Uint8Array, context: Context, selection: Selection) {
  if (!planReady(context.trial,context.trial.inputs,context.trial.planning)) throw Error("Требуется актуальный план.");
  return preview(bytes,context,selection);
}

/** One isolated batch. No active source, session, history or database is mutated. */
export async function stage(bytes: Uint8Array, context: Context, selection: Selection, decision: Decision) {
  const file = new Uint8Array(bytes);
  const live = structuredClone(context), choice = structuredClone(selection);
  const { strategy, token, confirmations } = structuredClone(decision);
  const trial = live.trial;
  if (!["replace","preserve","separate"].includes(strategy) || !planReady(trial,trial.inputs,trial.planning))
    throw Error("Выберите способ переноса для действующего плана.");
  if (choice.format === "legacy" && strategy !== "separate" &&
      (choice.origin === "example" || trial.origin.kind !== "measurement"))
    throw Error("Для этого источника допустим только отдельный черновик.");
  const fresh = await recheck(file,live,choice,{ token, confirmations });
  if (fresh.state !== "reviewed") throw Error(fresh.errors.map(e => e.at+" · "+e.actual).join(" "));
  const { candidate, changes } = fresh;
  const source = await archive(file,candidate,changes,strategy);
  const c = restoreTrial(trial);
  const p = protocolOf(c.record);
  const coordinates = new Map(p.coordinates.map(v => [addressKey(v), v]));
  const inputs = c.request.inputs;
  const positions = new Map(inputs.positions.map(row => [row.positionId,row]));
  const imported = new Set<string>();
  for (const change of changes) {
    if (change.replaces && strategy === "preserve") continue;
    const { comparedPositionId: positionId, repeat, direction, after } = change;
    const row = positions.get(positionId);
    if (!row || after.raw == null || after.unit !== choice.unit || imported.has(change.address))
      throw Error(change.address+" · проверьте адрес.");
    imported.add(change.address);
    if (choice.mode === "achieved") {
      const item = { positionId, targetMm:row.targetMm, direction, repeat, raw:after.raw, sourceUnit:"mm" as const };
      coordinates.set(addressKey(item),item);
    } else {
      const old = row.observations[direction].find(o => o.repeat === repeat);
      if (!old || old.sourceUnit !== after.unit) throw Error(change.address+" · другая исходная единица. Сохраните ручное значение.");
      old.raw = after.raw;
    }
  }
  if (!imported.size) throw Error("Нет новых значений для переноса. Исходная запись не изменена.");
  const outcome = commitReadings(c,{ ...p, coordinates:[...coordinates.values()], imports:[...(p.imports ?? []),source] },inputs);
  if (outcome.state !== "applied") throw Error(outcome.message);
  const { request, record, planning } = outcome.next;
  const result = await captureTrial(request,record,planning,"draft");
  const check = checkAxisInputs(result.inputs);
  if (!check.valid && check.issue.stage !== "parse") throw Error(check.issue.message);
  if (strategy !== "separate") return result;

  // Never transfer receipts, history or the identity of a parent to another trial.
  const draft = separateCopy({ trial:result,runs:[],reports:[] }, { trialId:crypto.randomUUID(),
    recordRevision:crypto.randomUUID(), createdAt:new Date().toISOString() }).trial;
  if (choice.format === "legacy" && choice.origin === "example")
    draft.origin = { kind:"synthetic",sourceId:"legacy-example" };
  draft.reportMeta.title = "Копия · "+(draft.reportMeta.title || draft.inputs.axis.name);
  return draft;
}

export function sameSource(expected: StoredTrial, actual: StoredTrial) {
  return canonicalSnapshot(expected) === canonicalSnapshot(actual);
}
