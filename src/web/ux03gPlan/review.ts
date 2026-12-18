import { demoProfile, type AxisRequest } from "../../core/axis";
import { Q } from "../../core/rational";
import { decimalString, readMm } from "../../planning/decimal";
import { maxPositions, type ActiveTrial, type PlanRow, type Proposal } from "../../planning";
import { emptyPlanForm, type PlanForm, type PlanSession } from "../planModel";

// The editor owns the axis. Do not infer its type from its name or from the target span.
export function unsupported(inputs: AxisRequest["inputs"]) {
  if (inputs.axis.kind !== "linear") return "Для угловой оси требуется другая методика. Здесь доступны только линейные координаты в мм.";
  if (inputs.profile.profileId !== demoProfile.profileId || inputs.profile.profileVersion !== demoProfile.profileVersion)
    return "Неизвестный профиль. Доступна только демонстрационная схема 2006.";
  for (const row of inputs.positions) for (const side of ["up", "down"] as const) {
    const series = row.observations[side];
    if (series.length !== 5) return "Для другого числа подходов нужен отдельный режим.";
    if (series.some(cell => cell.sourceUnit !== "mm" && cell.sourceUnit !== "um"))
      return "Неизвестная единица измерения. Проверьте исходную запись перед заменой целей.";
  }
  return "";
}

export function matchingPlan(req: AxisRequest, session: PlanSession) {
  const p = session.accepted, { axis, positions } = req.inputs;
  if (!p || p.request.base.trialId !== req.trialId || p.request.passport.name !== axis.name ||
      p.request.passport.fullTravelMm !== axis.fullTravelMm || p.positions.length !== positions.length) return;
  if (p.positions.every((row,i) => row.positionId === positions[i].positionId &&
      (row.executableMm ?? row.rawMm) === positions[i].targetMm)) return p;
}

// Reopen the original strings for checking, even if the matrix contains rounded commands.
export function reopen(plan: Proposal): PlanForm {
  const { passport, section, ends, grid, desiredCount, decimalPlaces } = plan.request;
  return {
    ...emptyPlanForm(), example: ends.left.basis === "Учебный план",
    source: passport.travelSource ?? "", confirmed: passport.travelConfirmed,
    system: passport.frame?.system ?? "", positive: passport.frame?.positiveDirection ?? "",
    min: passport.limits?.minMm ?? "", max: passport.limits?.maxMm ?? "",
    start: section.startMm ?? "", end: section.endMm ?? "", choice: section.choice,
    constraint: section.constraints.join("\n"), left: ends.left.rawMm ?? "", right: ends.right.rawMm ?? "",
    leftApproach: section.approach.left, rightApproach: section.approach.right,
    gridOrigin: grid?.originMm ?? "", gridStep: grid?.stepMm ?? "",
    count: desiredCount === "recommended" ? "" : String(desiredCount), places: String(decimalPlaces),
  };
}

export function countValue(raw: string, fallback: number | null) {
  if (raw === "") return fallback;
  const n = /^\d+$/.test(raw.trim()) ? Number(raw) : NaN;
  return n >= 2 && n <= maxPositions ? n : null;
}
export function blankRow(): PlanRow {
  // proposeRows assigns an ID using current and historical addresses when checked.
  return { rawMm: "", positionId: "", origin: "manual" };
}
export function manualRows(count: number, form: PlanForm) {
  return Array.from({ length: count }, (_,i) => ({
    ...blankRow(), rawMm: i === 0 ? form.left : i === count - 1 ? form.right : "",
  }));
}

export function orderByTarget(rows: PlanRow[]) {
  const values = rows.map(r => readMm(r.rawMm, "rawMm", [])?.d);
  if (values.some(x => !x)) return null;
  return values.map((_, i) => i).sort((a,b) => values[a]!.cmp(values[b]!));
}

export function outdated(active: ActiveTrial, plan: Proposal, inputs: ActiveTrial["inputs"]) {
  const base = plan.request.base;
  return base.trialId !== active.trialId || base.inputRevision !== active.inputRevision || inputs !== active.inputs;
}

export function describe(code: string, message: string) {
  switch (code) {
    case "GRID_DUP": return "После округления две цели попали в один узел сетки. Разнесите их или уточните шаг станка.";
    case "COORD_DUP": return "Две исходные координаты совпадают. Измените или удалите одну из них.";
    case "COORD_ORDER": return "Цели должны возрастать. Исправьте координаты или отсортируйте строки.";
    case "END_MISMATCH": return "Крайняя строка отличается от цели в параметрах. Сверьте их и подтвердите нужное значение.";
    case "COUNT_RANGE": return "Укажите целое число от 2 до 2048 или очистите поле для подбора.";
    case "COUNT_MISMATCH": return "Число строк отличается от запроса. Согласуйте количество или очистите поле.";
    case "FIXED_BASIS": return "Укажите причину фиксированного размещения в поле ограничений.";
    case "SPACING": return message + " При свободном выборе измените расстояния между целями.";
    default: return message;
  }
}

// An explanatory reference lattice, never an input to the generator or to the calculation.
// Show an exact fraction when the nominal spacing has no finite decimal expansion.
export function placement(plan: Proposal) {
  if (plan.state !== "draft" || plan.count < 2) return null;
  const start = readMm(plan.request.section.startMm,"start",[])!.d;
  const length = readMm(plan.request.section.endMm,"end",[])!.d.sub(start);
  const pitch = length.div(new Q(BigInt(plan.count - 1)));
  function exact(x: Q) {
    let d = x.d;
    for (const factor of [2n,5n]) while (d % factor === 0n) d /= factor;
    return d === 1n ? decimalString(x) : x.toString();
  }
  return { pitch: exact(pitch), points: plan.positions.map((row,i) => {
    const target = readMm(row.executableMm ?? row.rawMm,"rawMm",[])!.d;
    const relative = target.sub(start);
    const fraction = relative.div(length);
    return { offset: exact(relative.sub(pitch.mul(new Q(BigInt(i))))),
      percent: Number(fraction.n * 100000n / fraction.d) / 1000 };
  }) };
}
