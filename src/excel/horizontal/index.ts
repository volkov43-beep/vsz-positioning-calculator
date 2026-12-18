import { snapshotDigest } from "../../core/snapshot";
import { FileValidationError } from "../../storage/validation";
import type { StoredTrial } from "../../storage/trial";
import { bound, limits } from "../schema";
import { format, version, accepted, Problem, requireMode, type Mode, type Unit } from "./plan";
import { readCells } from "./cells";
import { validate, type Diagnostic, type Reading } from "./validate";

export { template } from "./write";
export { achievedMm, convert, conversionVersion, format, version, Problem, type Mode, type Unit } from "./plan";
export type { Diagnostic, Reading } from "./validate";

export type Selection = { mode: Mode; unit: Unit } & (
  { format: "horizontal" } |
  { format: "legacy"; confirmTypeAndUnit: true; axis: string; origin: "example" | "measurement"; order: "↓ ↑" }
);
export interface Context {
  trial: StoredTrial;
  storageVersion: string;
  draftRevision: string;
  /** Opt-in for a separately confirmed review against the current saved edition. */
  compareEarlier?: boolean;
}
export type Confirmation = "physical-association" | "scope" | "preserve-draft" | "legacy-source" | "earlier-edition";
type Frozen<T> = { readonly [K in keyof T]: Frozen<T[K]> };
function freeze<T>(value: T): Frozen<T> {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
function failure(errors: Diagnostic[]) {
  return freeze({ state: "rejected" as const, errors, planDifferences: errors.filter(e => e.code === "G2-PLAN"),
    candidate: null });
}
function diagnostic(e: unknown): Diagnostic {
  return { code: e instanceof Problem ? e.code : e instanceof FileValidationError && e.path.startsWith("trial") ?
    "G2-PLAN" : "G2-STRUCTURE",
    at: e instanceof Problem ? e.at : e instanceof FileValidationError ? e.path : "XLSX",
    actual: e instanceof Error ? e.message : "Не удалось прочитать книгу.",
    expected: "Допустимая книга и актуальный сохранённый план.",
    fix: "Проверьте режим и план. При повреждении используйте исходную копию." };
}
async function digest(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}
const key = (v: Pick<Reading, "positionId" | "direction" | "repeat">) =>
  JSON.stringify([v.positionId, v.direction, v.repeat]);

export async function preview(bytes: Uint8Array, context: Context, choice: Selection) {
  try {
    bound(bytes.byteLength, limits.fileBytes, "ZIP");
    const copy = new Uint8Array(bytes);
    const selection = structuredClone(choice);
    const { storageVersion, draftRevision, compareEarlier } = context;
    if (!storageVersion?.trim() || !draftRevision?.trim())
      throw new Problem("G2-STALE", "context", "Нужны версии хранилища и черновика.");
    const legacy = selection?.format === "legacy";
    if (!legacy && selection?.format !== "horizontal")
      throw new Problem("G2-FORMAT", "format", "Выберите формат явно.");
    requireMode(selection.mode, selection.unit);
    if (legacy && (selection.confirmTypeAndUnit !== true || selection.order !== "↓ ↑" ||
        !["example", "measurement"].includes(selection.origin) || selection.axis !== context.trial.inputs.axis.name))
      throw new Problem("G2-CONFIRM", "legacy", "Подтвердите тип, единицы, ось, происхождение и порядок ↓ ↑.");
    const plan = await accepted(context.trial, selection.mode);
    const { trial, basis, fingerprint, protocol } = plan;
    const sha256 = await digest(copy);
    const grids = await readCells(copy, legacy);
    // B8 belongs to the issued file. Verify its B6 with the original revision
    // and the live, exact binding. Never substitute old data into the live trial.
    const issued = grids[1]?.cells.get("B8");
    const earlier = !legacy && compareEarlier === true && issued?.kind === "text" &&
      !!issued.raw.trim() && issued.raw !== trial.recordRevision;
    if (earlier) {
      if (String(trial.planning.serial) !== plan.receipt.conditionsVersion)
        throw new Problem("G2-PLAN", "planning", "Изменились параметры принятого плана.");
      plan.templateId = await snapshotDigest({ format, version, fingerprint, mode: plan.mode, unit: plan.unit,
        receipt: plan.receipt, recordRevision: issued.raw });
      plan.rows[5][1] = plan.templateId;
      plan.rows[7][1] = issued.raw;
    }
    const { readings, errors, warnings } = validate(grids, plan, sha256);
    if (errors.length) return failure(errors);
    const guard = { issuedRevision: legacy ? null : issued!.raw, trialId: trial.trialId, recordRevision: trial.recordRevision,
      inputRevision: trial.inputRevision, inputDigest: await snapshotDigest(trial.inputs),
      trialDigest: await snapshotDigest(trial), serial: trial.planning.serial,
      planBasisRevision: trial.planBasisRevision, fingerprint, storageVersion, draftRevision, sha256 };
    const token = await snapshotDigest({ guard, selection });
    const coords = new Map(protocol.coordinates.map(x => [key(x), x]));
    const changes = readings.flatMap(r => {
      const position = trial.inputs.positions[r.ordinal - 1];
      const id = position.positionId;
      const existing = selection.mode === "achieved" ? coords.get(key({ ...r, positionId: id })) :
        position.observations[r.direction].find(o => o.repeat === r.repeat);
      const before = { raw: existing?.raw ?? null, unit: existing?.sourceUnit ?? selection.unit };
      const after = { raw: r.type === "n" ? r.canonical : r.lexeme, unit: r.unit };
      if (r.lexeme === null || (before.raw === after.raw && before.unit === after.unit)) return [];
      return [{ address: r.address, comparedPositionId: id, direction: r.direction, repeat: r.repeat,
        before, after, deviationUm: r.deviationUm,
        replaces: before.raw !== null && before.raw !== "" }];
    });
    const gaps = readings.filter(r => r.lexeme === null).map(r => r.address);
    const required: Confirmation[] = ["physical-association", "scope", "preserve-draft"];
    if (earlier) required.push("earlier-edition");
    if (legacy) required.push("legacy-source");
    if (gaps.length) warnings.push({ code: "G2-INCOMPLETE", at: grids[0].name + "!" + gaps[0],
      expected: String(readings.length), actual: String(readings.length - gaps.length),
      fix: "Сохраните как черновик или дополните пропуски. Пустые поля не стирают ручной ввод." });
    const candidate = { token, guard, selection, readings, templateId: legacy ? null : plan.templateId,
      association: legacy ? "detached" as const : "plan-matched" as const, comparisonPlan: basis,
      comparisonReceipt: plan.receipt, status: gaps.length ? "draft" as const : "complete-input" as const,
      applicability: "unconfirmed" as const, productionEligible: false as const };
    return freeze({ state: "preview" as const, token, candidate, required, changes, gaps, warnings,
      entered: readings.length - gaps.length, errors: [] as Diagnostic[], planDifferences: [] as Diagnostic[] });
  } catch (e) {
    return failure([diagnostic(e)]);
  }
}
export type Preview = Awaited<ReturnType<typeof preview>>;

// A pure, repeatable check for a reviewed file. No transaction, target replacement or implicit legacy binding.
export async function recheck(bytes: Uint8Array, context: Context, selection: Selection,
  decision: { token: string; confirmations: readonly Confirmation[] }) {
  const { token, confirmations } = structuredClone(decision ?? {});
  const fresh = await preview(bytes, context, selection);
  if (fresh.state !== "preview" || fresh.token !== token)
    return failure([diagnostic(new Problem("G2-STALE", "token", "Изменились файл, выбор или редакция. Повторите просмотр.")),
      ...fresh.errors]);
  if (!Array.isArray(confirmations) || fresh.required.some(k => !confirmations.includes(k)))
    return failure([diagnostic(new Problem("G2-CONFIRM", "confirmations", "Подтвердите принадлежность и объём изменений."))]);
  return freeze({ state: "reviewed" as const, candidate: fresh.candidate, changes: fresh.changes,
    gaps: fresh.gaps, warnings: fresh.warnings });
}
