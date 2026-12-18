import { Q, zero } from "../../core/rational";
import { decimal } from "../../core/ux03gModes/decimal";
import type { ModeSpec, ModeTarget } from "../../core/ux03gModes/types";
import { nearestTick, quantize } from "../decimal";
import { maxPositions } from "../types";
import { checkReversal, correctionMap, verifyCoverage, type Findings } from "./checks";
import { floor, integer, list, represented, requirePlan, type Geometry } from "./profile";

const two = integer(2);
const quarter = integer(90);
const turn = integer(360);
const minimum = (a: Q, b: Q) => a.cmp(b) <= 0 ? a : b;
function exact(q: Q) {
  try { return decimal(q); } catch { return q.toString(); }
}

function principalAngles(s: ModeSpec, g: Geometry) {
  const result: Q[] = [];
  if (g.rotary && !g.multi && (s.principal === "required" || (g.newEdition && s.principal === "possible"))) {
    // At most one representative per principal angle. All actual commands remain unwrapped.
    for (let k = -floor(g.start.neg().div(quarter)); result.length < 4; k++) {
      const x = quarter.mul(new Q(k));
      if (x.cmp(g.end) > 0) break;
      result.push(x);
    }
  }
  return result;
}

function layout(s: ModeSpec, g: Geometry, count: number, grid: Q, f: Findings) {
  const n = integer(count), gaps = integer(count - 1);
  const average = integer(250);
  // §5.2 nominal lattice and §5.3.3 mean of the executed gaps are separate quantities.
  // In 2006 p=250 in both roles would force the two endpoint offsets to coincide.
  const rotaryCircle = g.rotary && g.span.cmp(turn) === 0;
  let denominator = g.multi || rotaryCircle ? n : gaps;
  if (g.rotary && !g.multi && !g.newEdition && s.principal === "required")
    denominator = denominator.add(new Q(1n,4n));
  const pitch = s.pitch.trim() ? g.read(s.pitch, "Номинальный интервал") :
    g.long ? (g.newEdition ? average : average.sub(minimum(grid, integer(25).div(gaps)))) :
    g.span.div(denominator);
  requirePlan(pitch.n > 0n, "Номинальный интервал должен быть положительным.");
  let nominalStart = s.nominalStart.trim() ? g.read(s.nominalStart, "Начало разметки") :
    g.long ? g.low.add(g.high.sub(g.low).sub(average.mul(gaps)).div(two)) :
    g.multi ? g.start.add(pitch.div(two)) : g.start;
  let bound: Q | null = null;
  if (g.newEdition && s.choice === "free") {
    requirePlan(s.period !== "unspecified", "Уточните, подтверждён ли период ошибки.");
    if (s.period === "known") {
      bound = g.read(s.tau, "Период τ");
      requirePlan(bound.n > 0n && s.periodSource.trim(), "Нужны положительный период τ и его источник.");
      f.notes.push("Предел смещения после сетки — подтверждённый период " + exact(bound) + ".");
    } else {
      requirePlan(!s.tau.trim(), "Указан период τ. Подтвердите его с источником или очистите поле.");
      bound = pitch.mul(new Q(3n,10n));
      f.notes.push("Период неизвестен. Предел смещения после сетки — 30 % p, то есть " + exact(bound) + ".");
    }
  }
  if (bound && g.rotary && !g.multi && !s.nominalStart.trim()) {
    // Choose O before generating targets. A quarter-step phase may put the
    // requested cardinal angles inside the limit without changing m or p.
    const angles = principalAngles(s, g);
    for (const factor of [zero, new Q(1n,4n), new Q(-1n,4n)]) {
      const candidate = g.start.add(factor.mul(pitch));
      const fits = angles.every(x => {
        const i = nearestTick(x.sub(candidate).div(pitch));
        return i >= 0n && i < BigInt(count) && x.sub(candidate).sub(pitch.mul(new Q(i))).abs().cmp(bound!) <= 0;
      });
      if (fits) { nominalStart = candidate; break; }
    }
  }
  f.notes.push("Разметка §5.2, O = " + exact(nominalStart) + ", p = " + exact(pitch) + " " +
    (g.rotary ? "°" : "мм") + ". Смещения отсчитываются по исполняемым целям.");
  return { pitch, nominalStart, bound, average };
}

interface Input { raw: string; value: Q; extra: boolean }
function generate(g: Geometry, count: number, l: ReturnType<typeof layout>, origin: Q, grid: Q, angles: Q[]) {
  const {pitch, nominalStart, bound, average} = l;
  if (g.multi && g.newEdition && g.span.div(turn).d !== 1n)
    requirePlan(false, "Для неполного оборота введите согласованные цели вручную.");
  const anchor = new Map<number,Q>();
  for (const angle of angles) {
    const slot = Number(nearestTick(angle.sub(nominalStart).div(pitch)));
    const index = Math.min(count - 1, Math.max(0, slot));
    requirePlan(!anchor.has(index), "Не удалось включить основные углы. Измените разметку или задайте согласованные цели вручную.");
    anchor.set(index, angle);
  }
  let amplitude = pitch.div(integer(10));
  if (bound) amplitude = minimum(amplitude, bound.div(two));
  if (g.multi && !g.newEdition) {
    const slack = integer(45).sub(pitch);
    requirePlan(slack.n > 0n, "Для этой генерации с интервалами до 45° увеличьте число целей или задайте их вручную.");
    amplitude = minimum(amplitude, slack.div(integer(3)));
  }
  const sourceStep = grid.div(integer(1000));
  return Array.from({length: count}, (_, i) => {
    // Reproducible alternating offsets; do not silently move a requested principal angle.
    const sign = i % 2 || i === count - 1 ? -1 : 1;
    const r = g.long && (i === 0 || i === count - 1) ? zero :
      amplitude.mul(new Q(BigInt(sign * (count + i)), BigInt(2 * count)));
    let ideal = anchor.get(i) ?? nominalStart.add(integer(i).mul(g.long ? average : pitch)).add(r);
    if (g.rotary && !g.multi && !anchor.has(i)) {
      if (i === 0 && ideal.cmp(g.start) < 0) ideal = g.start;
      if (i === count - 1 && ideal.cmp(g.end) > 0) ideal = g.end;
    }
    const candidate = quantize(ideal, origin, sourceStep);
    // Avoid double rounding across a grid midpoint.
    const tick = quantize(ideal, origin, grid);
    const value = anchor.get(i) ?? (quantize(candidate, origin, grid).cmp(tick) ? tick : candidate);
    return { value, raw: decimal(value), extra: false };
  });
}

function segmentBounds(s: ModeSpec, g: Geometry) {
  if (!g.long || !s.segments.trim() || s.segments.trim().toLowerCase() === "нет") return [];
  const bounds = [g.start];
  const rows = list(s.segments, "Границы сегментов");
  requirePlan(rows.length < maxPositions, "Для покрытия сегментов нужно более 2048 целей.");
  rows.forEach((text, i) => {
    const x = g.read(text, "Граница сегмента №" + (i + 1));
    requirePlan(x.cmp(bounds.at(-1)!) > 0 && x.cmp(g.end) < 0, "Введите возрастающие внутренние границы сегментов измерительного хода.");
    bounds.push(x);
  });
  return [...bounds, g.end];
}
function segmentIndex(bounds: Q[], x: Q) {
  let a = 0, b = bounds.length - 1;
  while (b - a > 1) {
    const middle = (a + b) >> 1;
    if (x.cmp(bounds[middle]) < 0) b = middle;
    else a = middle;
  }
  return a;
}

export function targets(s: ModeSpec, g: Geometry, f: Findings): ModeTarget[] {
  const grid = g.read(s.grid, "Шаг сетки");
  requirePlan(grid.n > 0n, "Шаг сетки должен быть положительным.");
  const origin = g.read(s.gridOrigin, "Начало сетки");
  decimal(grid);
  decimal(origin);
  const snap = (x: Q) => quantize(x, origin, grid);
  const corrections = correctionMap(s, g, grid, origin, f);
  const angles = principalAngles(s, g);
  const bounds = segmentBounds(s, g);
  const manual = list(s.targets, "Цели").map((text, i) => {
    const extra = text.startsWith("*");
    requirePlan(!extra || bounds.length > 0, "Знак * обозначает дополнительную цель сегмента полного линейного хода.");
    const raw = extra ? text.slice(1).trim() : text;
    return { raw, value: g.read(raw, "Цель №" + (i+1)), extra };
  });
  const count = manual.length ? manual.filter(v => !v.extra).length : s.count || (g.multi && !g.newEdition ? g.min + 2 : g.min);
  requirePlan(!manual.length || !s.count || manual.length === s.count, "Число введённых целей отличается от указанного. Для автоматического подсчёта задайте 0.");
  requirePlan(count >= g.min, "Недостаточно основных целей. Для указанной программы нужно от " + g.min + ", получено " + count + ".");
  const l = layout(s, g, count, grid, f);
  const rows: Input[] = manual.length ? manual : generate(g, count, l, origin, grid, angles);
  f.notes.push((manual.length ? "Ручной ввод." : "Детерминированное предложение v1.") +
    " Округление к ближайшему узлу, при равенстве — от начала сетки.");

  if (bounds.length) {
    const segments = Array<number>(bounds.length - 1).fill(0);
    for (const row of rows) {
      if (!row.extra) segments[segmentIndex(bounds, snap(row.value))]++;
    }
    for (const row of rows) {
      if (!row.extra) continue;
      const slot = segmentIndex(bounds, snap(row.value));
      requirePlan(!segments[slot], "Сегмент №" + (slot+1) + " уже охвачен. Знак * допустим лишь для ранее пустого сегмента.");
      segments[slot]++;
    }
    for (let j = 0; j < segments.length; j++) {
      if (segments[j]) continue;
      requirePlan(!manual.length, "Сегмент №" + (j + 1) + " не охвачен. Укажите дополнительную цель с префиксом *.");
      const x = snap(bounds[j].add(bounds[j+1]).div(two));
      requirePlan(segmentIndex(bounds,x) === j, "Нет предложенной исполняемой цели сегмента №" + (j+1) + ". Уточните сетку и задайте цель вручную.");
      rows.push({value:x, raw:decimal(x), extra:true});
    }
    requirePlan(rows.length <= maxPositions, "С дополнительными целями сегментов превышен предел 2048.");
    if (!manual.length) rows.sort((a,b) => a.value.cmp(b.value));
    f.notes.push("Охвачено сегментов преобразователя — " + segments.length +
      ". Внутренняя граница относится к следующему сегменту.");
  }
  const points: ModeTarget[] = [];
  const all: Q[] = [], main: Q[] = [];
  const offsets = new Set<string>();
  const gaps = new Set<string>();
  let priorRaw: bigint | undefined, priorCommand: bigint | undefined;
  for (const [i, row] of rows.entries()) {
    const location = "Цель №" + (i+1) + ". ";
    const x = snap(row.value);
    for (const v of [row.value, x])
      requirePlan(v.cmp(g.start) >= 0 && v.cmp(g.end) <= 0, location + "Проверьте границы участка до и после приведения к сетке.");
    if (i) {
      requirePlan(row.value.cmp(rows[i-1].value) > 0, location + "Повтор или нарушение возрастания исходных координат.");
      requirePlan(x.cmp(all[i-1]) > 0, location + "Цели совпадают на исполняемой сетке.");
    }
    const rawBits = represented(row.value, location);
    const bits = represented(x, location);
    requirePlan(rawBits !== priorRaw && bits !== priorCommand, location + "Разные цели получили одно представление binary64.");
    priorRaw = rawBits;
    priorCommand = bits;
    const correction = corrections.get(x.toString());
    requirePlan(!correction, location + "Совпадение на сетке с точкой коррекции ЧПУ №" + correction + ". Измените разметку или задайте другую цель.");
    const turnNumber = g.rotary ? Number(floor(x.div(turn))) : 0;
    requirePlan(Number.isSafeInteger(turnNumber), location + "Номер оборота за пределами допустимого диапазона.");
    const index = row.extra ? new Q(nearestTick(x.sub(l.nominalStart).div(l.pitch))) : integer(main.length);
    const offset = x.sub(l.nominalStart).sub(l.pitch.mul(index));
    if (s.choice === "free") {
      if (l.bound) requirePlan(offset.abs().cmp(l.bound) <= 0,
        location + "Смещение " + exact(offset) + " после сетки превышает предел " + exact(l.bound) + " по модулю.");
      if (!g.newEdition) {
        requirePlan(!offsets.has(offset.toString()), location + "Для свободного выбора 2006 нужны различные смещения. Проверьте O и p.");
        offsets.add(offset.toString());
      }
    }
    if (!row.extra) {
      if (main.length) gaps.add(x.sub(main.at(-1)!).toString());
      main.push(x);
    } else {
      f.notes.push(location + "Дополнительная для сегмента №" + (segmentIndex(bounds,x)+1) +
        ". Смещение от ближайшего узла разметки, учёт отдельно от основного среднего.");
    }
    all.push(x);
    points.push({
      positionId: "p-" + g.unit + "-" + bits.toString(16),
      raw:row.raw, target:decimal(x), turn:turnNumber, offset:exact(offset),
    });
  }
  if (s.choice === "free" && !g.newEdition)
    requirePlan(gaps.size > 1, "Для свободного выбора 2006 нужны неодинаковые интервалы.");
  for (const angle of angles) {
    requirePlan(all.some(x => x.cmp(angle) === 0),
      "Не включён основной угол " + decimal(angle) + "°. Проверьте сетку, допустимые смещения и достижимость.");
  }
  verifyCoverage(s, g, all, main, f);
  checkReversal(s, g, all[0], all.at(-1)!, f);
  return points;
}
