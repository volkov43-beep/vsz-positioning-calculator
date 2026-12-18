import { fromBits, rationalBits } from "../../core/binary64";
import { Q } from "../../core/rational";
import { decimal, quantity } from "../../core/ux03gModes/decimal";
import type { Edition, ModeKind, ModeSpec } from "../../core/ux03gModes/types";
import { maxPositions } from "../types";

const examples: Record<ModeKind, [string, string, string]> = {
  "linear-short": ["1000", "10", "990"],
  "linear-long": ["2600", "0", "2600"],
  "linear-section": ["4500", "1000", "3000"],
  "rotary-short": ["180", "-10", "170"],
  "rotary-multi": ["720", "0", "720"],
  "rotary-section": ["720", "-10", "350"],
};

export const integer = (n: number) => new Q(BigInt(n));
export function floor(q: Q): bigint {
  return q.n >= 0n ? q.n / q.d : -((-q.n + q.d - 1n) / q.d);
}
export function requirePlan(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
export function represented(q: Q, label: string) {
  const bits = rationalBits(q);
  const value = fromBits(bits);
  requirePlan(Number.isFinite(value) && !(value === 0 && q.n !== 0n),
    label + ". Потеря ненулевого значения или переполнение binary64.");
  return bits;
}
export function list(text: string, label: string) {
  if (!text.trim()) return [];
  const rows = text.trim().split(/;|\r\n?|\n/).map(t => t.trim());
  requirePlan(rows.length <= maxPositions, label + ". Лимит — 2048 строк.");
  requirePlan(rows.every(Boolean), label + ". Заполните пустую строку или удалите лишний разделитель.");
  return rows;
}

export function defaults(kind: ModeKind, edition: Edition): ModeSpec {
  requirePlan(Object.hasOwn(examples, kind) && (edition === "2006" || edition === "2016"),
    "Выберите существующий профиль и редакцию.");
  const [fullTravel, rangeStart, rangeEnd] = examples[kind];
  const rotary = kind.startsWith("rotary");
  return {
    kind, edition, axisName: rotary ? "C" : "X", fullTravel, unlimited: false,
    travelSource: "", rangeStart, rangeEnd, frame: "Учебная база", positive: "По возрастанию координаты",
    unwrapped: false, entry: "deviation", sourceUnit: rotary ? "arcsec" : "um", cycle: "standard",
    sequence: "", conditions: "", directions: "both", repeats: kind === "linear-long" || kind === "rotary-multi" ? 1 : 5,
    method: "sample", purpose: "research", agreement: "", placement: "", remainder: "",
    decisionBy: "", decisionDate: "", grid: "0.0001", gridOrigin: "0", nominalStart: "",
    pitch: "", count: 0, targets: "", choice: "free", constraint: "",
    period: "unknown", tau: "", periodSource: "", correction: "unknown", correctionPoints: "",
    correctionVersion: "", correctionSource: "", segments: "", principal: "possible",
    principalReason: "", reverseLow: "", reverseHigh: "", clearance: "", reachEvidence: "",
  };
}

const choices = {
  entry: ["deviation", "achieved"], sourceUnit: ["mm", "um", "deg", "arcsec"],
  cycle: ["standard", "stepped", "other"], directions: ["both", "up", "down"],
  method: ["sample", "range"], purpose: ["acceptance", "periodic", "research"],
  choice: ["free", "fixed"], period: ["known", "unknown", "unspecified"],
  correction: ["none", "table", "unknown"], principal: ["required", "possible", "limited"],
};

export function validateSpec(s: ModeSpec) {
  requirePlan(s && typeof s === "object" && !Array.isArray(s) && typeof s.kind === "string", "Нужен паспорт профиля.");
  const shape = defaults(s.kind, s.edition);
  for (const [key, sample] of Object.entries(shape)) {
    const value = s[key as keyof ModeSpec];
    requirePlan(Object.hasOwn(s, key) && typeof value === typeof sample, "Проверьте поле паспорта " + key + ".");
    if (typeof value === "string") {
      const limit = ["targets", "correctionPoints", "segments"].includes(key) ? maxPositions * 130 :
        key === "sequence" ? 262144 : 4096;
      requirePlan(value.length <= limit && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF]/u.test(value),
        key + ". Недопустимый символ или превышена длина " + limit + ".");
    }
  }
  for (const key of Object.keys(s)) {
    if (key === "passportDigest")
      requirePlan(typeof s.passportDigest === "string" && /^[0-9a-f]{64}$/.test(s.passportDigest), "Некорректный SHA-256 паспорта.");
    else requirePlan(Object.hasOwn(shape, key), "В паспорте есть неизвестное поле.");
  }
  for (const [key, allowed] of Object.entries(choices)) {
    requirePlan((allowed as string[]).includes(s[key as keyof typeof choices]), "Неизвестный вариант поля " + key + ".");
  }
  requirePlan(Number.isInteger(s.count) && s.count >= 0 && s.count <= maxPositions, "Задайте 0 для автовыбора или до 2048 целей.");
  requirePlan(Number.isInteger(s.repeats) && s.repeats >= 1 && s.repeats <= 20, "Допустимо хранить от 1 до 20 подходов на направление.");
  if (s.decisionDate.trim()) {
    const date = new Date(s.decisionDate);
    requirePlan(/^\d{4}-\d{2}-\d{2}$/.test(s.decisionDate) && Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === s.decisionDate, "Дата решения должна существовать и иметь вид ГГГГ-ММ-ДД.");
  }
}

export function geometry(s: ModeSpec) {
  validateSpec(s);
  const rotary = s.kind.startsWith("rotary");
  const section = s.kind.endsWith("section");
  const long = s.kind === "linear-long";
  const multi = s.kind === "rotary-multi";
  const newEdition = s.edition === "2016";
  const unit = rotary ? "deg" : "mm";
  const read = (input: string, label: string) => {
    requirePlan(input.length <= 128, label + ". Лимит записи координаты — 128 символов.");
    try {
      const value = quantity(input, unit);
      requirePlan(value.d.toString().length <= 340, "Превышена точность плана.");
      represented(value, label);
      return value;
    } catch (e) {
      throw new Error(label + ". " + (e instanceof Error ? e.message : "Проверьте число."));
    }
  };
  const start = read(s.rangeStart, "Начало участка");
  const end = read(s.rangeEnd, "Конец участка");
  const span = end.sub(start);
  requirePlan(span.n > 0n, "Конец участка должен быть больше начала. Для вращения укажите развёрнутые координаты.");
  requirePlan(!s.unlimited || (rotary && (section || multi) && !s.fullTravel.trim()),
    "Для неограниченного вращения выберите многооборотную ось или её участок и оставьте числовой ход пустым.");
  const full = s.unlimited ? null : read(s.fullTravel, "Полный ход");
  requirePlan(!full || full.n > 0n, "Полный ход должен быть положительным.");
  requirePlan(!full || span.cmp(full) <= 0, "Измерительный участок длиннее полного хода.");
  // A range used by the interface must have an exact decimal representation.
  for (const v of [start, end, full]) if (v) decimal(v);
  const beyond = !full || full.cmp(integer(rotary ? 360 : 2000)) > 0;
  requirePlan(beyond === (long || multi || section), rotary ?
    "Сопоставьте полный ход с границей 360° и выберите соответствующий профиль." :
    "Сопоставьте полный ход с границей 2000 мм и выберите соответствующий профиль.");
  const notes: string[] = [];
  let min: number;
  let low = start, high = end;
  if (!rotary) {
    if (long) {
      // Project proposal, not a normative rounding rule for an incomplete interval.
      const grid = read(s.grid, "Шаг сетки");
      const origin = read(s.gridOrigin, "Начало сетки");
      requirePlan(grid.n > 0n, "Шаг сетки должен быть положительным.");
      const margin = s.clearance.trim() ? read(s.clearance,"Запас реверса") : grid;
      requirePlan(margin.n >= 0n, "Запас реверса должен быть неотрицательным.");
      const required = margin.n === 0n ? grid : margin;
      if (s.reverseLow.trim()) {
        const left = read(s.reverseLow,"Левый реверс").add(required);
        if (left.cmp(low) > 0) low = left;
      }
      if (s.reverseHigh.trim()) {
        const right = read(s.reverseHigh,"Правый реверс").sub(required);
        if (right.cmp(high) < 0) high = right;
      }
      low = origin.add(grid.mul(new Q(-floor(low.sub(origin).neg().div(grid)))));
      high = origin.add(grid.mul(new Q(floor(high.sub(origin).div(grid)))));
      const intervals = floor(high.sub(low).div(integer(250)));
      requirePlan(intervals > 0n, "Для проверки среднего интервала 250 мм нужно минимум 250 мм между исполняемыми целями с учётом реверсов.");
      min = Number(intervals + 1n);
      notes.push("Основа предложения — средний интервал 250 мм. Уточните остаток и границы сегментов преобразователя.");
    } else {
      requirePlan(!section || span.cmp(integer(2000)) <= 0, "Дополнительный линейный участок должен быть не длиннее 2000 мм.");
      min = Math.max(5, Number(-floor((section ? span : full!).neg().div(integer(200)))));
    }
    if (beyond) {
      notes.push(newEdition ? "Отдельно требуется согласованная проверка рабочей зоны по §5.3.2." :
        "Проверка рабочего участка по §5.3.2 возможна по дополнительному соглашению.");
      if (newEdition && full!.cmp(integer(4000)) > 0)
        notes.push("Ход свыше 4000 мм. Согласуйте число и размещение дополнительных испытаний.");
    }
  } else {
    if (multi) {
      requirePlan(span.cmp(integer(360)) > 0 && span.cmp(integer(1800)) <= 0,
        "Для многооборотного испытания задайте развёрнутый участок свыше 360° и до 1800° включительно. Остаток согласуйте отдельно.");
      min = newEdition ? 8 * Number(floor(span.div(integer(360)))) :
        Number(-floor(span.neg().div(integer(45)))) - 1;
      notes.push(newEdition ? "Каждый полный оборот требует не менее восьми целей." :
        "Все интервалы, включая края, должны быть не более 45°.");
      if (span.div(integer(360)).d !== 1n) notes.push("Для неполного оборота отдельно согласуйте охват, границы и распределение целей.");
    } else {
      requirePlan(!section || span.cmp(integer(360)) === 0, "Дополнительная угловая проверка выполняется на участке ровно 360°.");
      min = span.cmp(integer(90)) <= 0 ? 3 : span.cmp(integer(180)) <= 0 ? 5 : 8;
      notes.push(newEdition ? "Включите по возможности основные углы 0°, 90°, 180° и 270°." :
        "Основные углы 0°, 90°, 180° и 270° нужны при особо оговорённой точности.");
    }
    if (beyond) notes.push(newEdition ? "Нужна отдельная согласованная проверка участка 360° по §5.3.4." :
      "Дополнительная проверка участка 360° возможна по соглашению.");
    if (!full || full.cmp(integer(1800)) > 0) notes.push("Согласуйте конечный участок и неохваченный остаток. Выводы относятся только к участку.");
  }
  requirePlan(min <= maxPositions, "Для этого диапазона превышен предел 2048 целей. Обратитесь к метрологу.");
  return { rotary, section, long, multi, newEdition, unit, read, start, end, span, low, high, full, min,
    n: long || multi ? 1 : 5, notes };
}
export type Geometry = ReturnType<typeof geometry>;

export function preliminary(s: ModeSpec): {min: number; n: number; notes: string[]} {
  try {
    const { min, n, notes } = geometry(s);
    return { min, n, notes };
  } catch (e) {
    return { min: 0, n: 0, notes: [e instanceof Error ? e.message : "Проверьте паспорт."] };
  }
}
