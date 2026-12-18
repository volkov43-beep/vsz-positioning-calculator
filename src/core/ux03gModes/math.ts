import { aggregate, axisFields, type AxisField, type Extremum, type Source } from "../aggregate";
import { exactBinary, fromBits, rationalBits } from "../binary64";
import { CoreIssue, invalid, type Address, type Direction } from "../diagnostics";
import { compare, Expr, rounded } from "../expression";
import { exactPosition, present } from "../position";
import { Q, zero } from "../rational";
import { series } from "../series";
import { decimal, quantity } from "./decimal";
import type { ModeMath, ModePlan, ModePosition, ModeRow, ModeTarget } from "./types";

const linearScale = new Q(1000n);
const angularScale = new Q(3600n);
const halfTurn = new Q(180n);
const directions = ["up", "down"] as const;
type Reading = { d: Q; b: Q; binary: number; address: Address };
type Prepared = { positionId: string; up: Reading[]; down: Reading[] };
type Exact = Partial<Record<AxisField, Expr>>;

function checkUnits(plan: ModePlan) {
  const { axisKind, targetUnit, deviationUnit, spec } = plan;
  const pair = axisKind === "linear"
    ? targetUnit === "mm" && deviationUnit === "um"
    : axisKind === "rotary" && targetUnit === "deg" && deviationUnit === "arcsec";
  if (!pair || (spec.entry !== "achieved" && spec.entry !== "deviation")
      || (spec.sourceUnit !== targetUnit && !(spec.entry === "deviation" && spec.sourceUnit === deviationUnit)))
    invalid({ field: "sourceUnit" }, "MODE_UNIT", "Проверьте вид ввода и единицы выбранной оси.");
  if (axisKind === "rotary" && spec.unwrapped !== true)
    invalid({ field: "unwrapped" }, "MODE_WRAP", "Подтвердите развёртку углов и систему координат.");
}

// As in legacy, only the exact normalized deviation d is rounded to the working input b.
function represent(d: Q, address: Address): Reading {
  const x = fromBits(rationalBits(d));
  if (!Number.isFinite(x))
    throw new CoreIssue("conversion", "input-nonfinite", "Значение вне численного диапазона.", address);
  if (d.n !== 0n && x === 0)
    throw new CoreIssue("conversion", "input-nonzero-to-zero", "Ненулевое значение округляется в ноль.", address);
  return { d, b: exactBinary(x), binary: x, address };
}

function reading(plan: ModePlan, target: Q, raw: string, address: Address) {
  const { entry, sourceUnit } = plan.spec;
  const rotary = plan.axisKind === "rotary";
  const value = quantity(raw, sourceUnit, address);
  const delta = entry === "achieved" ? value.sub(target) : value;
  // Demo ambiguity guard, not a tolerance of the machine. Never use modulo or a shortest arc.
  if (entry === "achieved" && rotary && delta.abs().cmp(halfTurn) >= 0)
    invalid(address, "MODE_WRAP", "Разница ≥ 180°. Сверьте оборот и введите достигнутое в явной развёртке.");
  const d = sourceUnit === plan.deviationUnit ? delta : delta.mul(rotary ? angularScale : linearScale);
  return represent(d, address);
}

function singleCell(plan: ModePlan, position: ModeTarget, raw: string) {
  checkUnits(plan);
  const address = { positionId: position.positionId, field: "target" };
  const target = quantity(position.target, plan.targetUnit, address);
  represent(target, address);
  return reading(plan, target, raw, { ...address, field: "raw" });
}

export function validateCell(plan: ModePlan, position: ModeTarget, raw: string): void {
  singleCell(plan, position, raw);
}

export function deviation(plan: ModePlan, position: ModeTarget, raw: string): string {
  return decimal(singleCell(plan, position, raw).d);
}

/** Blank cells may be exchanged, although an incomplete matrix is never calculated. */
export function validateRowsForExchange(plan: ModePlan, rows: readonly ModeRow[]): void {
  prepare(plan, rows, true);
}

function cellAddress(a: Address) {
  return a.positionId + " " + (a.direction === "up" ? "↑" : "↓") + ", подход " + a.repeat;
}

function prepare(plan: ModePlan, rows: readonly ModeRow[], allowEmpty = false) {
  const { spec, n, positions } = plan;
  checkUnits(plan);
  if (!Array.isArray(plan.blockers) || plan.blockers.length)
    invalid({ field: "blockers" }, "MODE_BLOCKED", plan.blockers?.join(" ") || "Нужна проверка плана.");
  const single = spec.kind === "linear-long" || spec.kind === "rotary-multi";
  if (!["linear-long", "linear-short", "linear-section", "rotary-short", "rotary-multi", "rotary-section"].includes(spec.kind)
      || !spec.kind.startsWith(plan.axisKind) || !["2006", "2016"].includes(spec.edition)
      || plan.profileVersion !== "1" || plan.profileId !== `vsz-${spec.edition}-${spec.kind}-v1`
      || spec.method !== "sample" || spec.directions !== "both" || spec.cycle !== "standard"
      || spec.repeats !== n || n !== (single ? 1 : 5))
    invalid({ field: "profile" }, "MODE_PROFILE", "Проверьте профиль, цикл, метод и число подходов с обеих сторон.");
  if (!Array.isArray(positions) || !positions.length || positions.length > 2048
      || !Array.isArray(rows) || rows.length !== positions.length)
    invalid({ field: "positions" }, "MODE_COUNT", "Требуются данные всех позиций плана, не более 2 048.");

  let changed = 0;
  const ids = new Set<string>();
  const seen = new Map<number, Reading>();
  let prior: Reading | undefined;
  const prepared: Prepared[] = [];
  for (const [i, point] of positions.entries()) {
    const row = rows[i];
    const positionId = point?.positionId;
    const at = { positionId, field: "target" };
    if (typeof positionId !== "string" || !positionId.trim() || ids.has(positionId)
        || row?.positionId !== positionId || Object.keys(row).some(k => !["positionId", "up", "down"].includes(k)))
      invalid({ ...at, field: "positionId" }, "MODE_BINDING", "Сверьте адреса и порядок позиций с планом.");
    ids.add(positionId);
    const target = represent(quantity(point.target, plan.targetUnit, at), at);
    if (prior && prior.d.cmp(target.d) >= 0)
      invalid(at, "MODE_ORDER", "Исполняемые цели должны строго возрастать.");
    if (prior && prior.b.cmp(target.b) === 0)
      throw new CoreIssue("collision", "coordinate-collision",
        "У разных целей одно машинное представление.", at, { first: prior.address });
    prior = target;
    const item: Prepared = { positionId, up: [], down: [] };
    for (const direction of directions) {
      const values = row[direction];
      const address = { positionId, direction, field: "raw" };
      if (!Array.isArray(values) || values.length !== n)
        invalid(address, "MODE_SERIES", "Требуемое число подходов в направлении — " + n + ".");
      for (const [j, raw] of values.entries()) {
        if (allowEmpty && raw === "") continue;
        const obs = reading(plan, target.d, raw, { ...address, repeat: j + 1 });
        const { binary } = obs;
        const first = seen.get(binary);
        if (first && first.d.cmp(obs.d) !== 0)
          throw new CoreIssue("collision", "input-collision",
            "У разных отклонений одно машинное представление. Сверьте " +
              cellAddress(first.address) + " и " + cellAddress(obs.address) + ".",
            obs.address, { first: first.address, firstD: first.d.toString(), secondD: obs.d.toString() });
        if (!first) seen.set(binary, obs);
        if (obs.b.cmp(obs.d)) changed++;
        item[direction].push(obs);
      }
    }
    prepared.push(item);
  }
  return { prepared, changed };
}

function pair(row: Prepared, branch: "b" | "d") {
  const group = (direction: Direction) => series(row[direction].map(v => v[branch]));
  return { positionId: row.positionId, value: exactPosition(group("up"), group("down"), row.positionId) };
}

function output(value: Expr, source: Expr, address: Address) {
  if (value.isZero() && !source.isZero())
    throw new CoreIssue("representation", "derived-nonzero-to-zero",
      "Ненулевая характеристика исходных данных исчезла при представлении входов.", address);
  return rounded(value, address);
}

/** One pass each way. No sample estimate exists, even for a constant series. */
function singles(rows: Prepared[], branch: "b" | "d") {
  const extrema: ModeMath["extrema"] = {};
  const best = new Map<Extremum, Q>();
  let sum = zero;
  const positions = rows.map(({ positionId, up, down }, positionOrder) => {
    function pick(kind: Extremum, value: Q, direction: Source["direction"]) {
      const current = best.get(kind);
      const order = current ? value.cmp(current) : 0;
      const source = { kind, positionId, positionOrder, direction };
      if (!current || (kind.includes("_min") ? order < 0 : order > 0)) {
        best.set(kind, value);
        extrema[kind] = [source];
      } else if (!order) extrema[kind]!.push(source);
    }
    const u = up[0][branch], d = down[0][branch];
    const reversal = u.sub(d), meanBoth = u.add(d).div(new Q(2n));
    sum = sum.add(reversal);
    for (const [direction, mean] of [["up", u], ["down", d]] as const) {
      pick("mean_min", mean, direction);
      pick("mean_max", mean, direction);
      pick(`mean_min_${direction}`, mean, direction);
      pick(`mean_max_${direction}`, mean, direction);
    }
    pick("mean_both_min", meanBoth, "both");
    pick("mean_both_max", meanBoth, "both");
    pick("B_abs_max", reversal.abs(), "both");
    return { positionId, up: new Expr(u), down: new Expr(d), meanBoth: new Expr(meanBoth), reversal: new Expr(reversal) };
  });
  const span = (hi: Extremum, lo: Extremum) => new Expr(best.get(hi)!.sub(best.get(lo)!));
  const exact = {
    E: span("mean_max", "mean_min"),
    E_up: span("mean_max_up", "mean_min_up"),
    E_down: span("mean_max_down", "mean_min_down"),
    M: span("mean_both_max", "mean_both_min"),
    B: new Expr(best.get("B_abs_max")!),
    Bbar: new Expr(sum.div(new Q(BigInt(rows.length)))),
  };
  return { exact, extrema, positions };
}

function finish(exact: Exact, source: Exact, positions: ModePosition[],
                extrema: ModeMath["extrema"], changedObservations: number): ModeMath {
  const metrics: ModeMath["metrics"] = {};
  const changedAxisFields: AxisField[] = [];
  function le(left: AxisField, right: AxisField) {
    const a = left === "Bbar" ? new Expr(exact.Bbar!.base.abs()) : exact[left]!;
    if (compare(a, exact[right]!, { field: right }) > 0)
      throw new CoreIssue("aggregation", "mode-invariant", "Нарушена связь показателей оси.", { field: right }, { left });
  }
  le("Bbar", "B"); le("B", "E"); le("M", "E"); le("E_up", "E"); le("E_down", "E");
  if (exact.A) {
    le("E", "A"); le("R", "A");
    for (const dir of directions) {
      le(`R_${dir}`, "R"); le(`A_${dir}`, "A");
      le(`E_${dir}`, `A_${dir}`); le(`R_${dir}`, `A_${dir}`);
    }
  }
  for (const field of axisFields) {
    const value = exact[field];
    if (!value) continue;
    const origin = source[field]!;
    if (changedObservations && !value.sub(origin).isZero()) changedAxisFields.push(field);
    metrics[field] = output(value, origin, { field });
  }
  return { metrics, positions, extrema, changedObservations, changedAxisFields };
}

/** Pure arithmetic for a previously checked plan. No partial result escapes a failed gate. */
export function evaluateMode(plan: ModePlan, rows: readonly ModeRow[]): ModeMath {
  const { prepared, changed } = prepare(plan, rows);
  if (plan.n === 1) {
    const b = singles(prepared, "b");
    const d = changed ? singles(prepared, "d") : b;
    const positions = b.positions.map((p, i) => {
      const single = (key: "up" | "down" | "meanBoth" | "reversal") =>
        output(p[key], d.positions[i][key], { field: key, positionId: p.positionId });
      return { positionId: p.positionId, up: { mean: single("up") }, down: { mean: single("down") },
        meanBoth: single("meanBoth"), reversal: single("reversal") };
    });
    return finish(b.exact, d.exact, positions, b.extrema, changed);
  }
  const b = prepared.map(row => pair(row, "b"));
  const d = changed ? prepared.map(row => pair(row, "d")) : b;
  const positions = b.map(({ positionId, value }, i) => ({
    positionId, ...present(value, positionId, changed ? d[i].value : undefined),
  }));
  const result = aggregate(b);
  return finish(result.exact, changed ? aggregate(d).exact : result.exact, positions, result.extrema, changed);
}
