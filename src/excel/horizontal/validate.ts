import type { Observation } from "../../core/contracts";
import { normalize } from "../../core/input";
import { blocks, caption, displayTarget, formula, hints, labels, mirror } from "./layout";
import { arrow, convert, conversionVersion, directions, mm, pair, type Code, type Plan } from "./plan";
import type { Cell, Grid } from "./cells";

export interface Diagnostic {
  code: Code;
  at: string;
  expected: string;
  actual: string;
  fix: string;
}
export interface Reading {
  sha256: string;
  sheet: string;
  address: string;
  positionId: string;
  ordinal: number;
  direction: "down" | "up";
  arrow: string;
  repeat: number;
  targetMm: string;
  targetLexeme: string;
  targetType: string;
  mode: Plan["mode"];
  unit: Plan["unit"];
  type: string;
  lexeme: string | null;
  canonical: string | null;
  deviationUm: string | null;
  observation: Observation;
  conversionVersion: string;
}

const legacyLabels = ["Номер заданной позиции i", "Целевая позиция Рi, мм", "Направление подхода"];
const legacyTitle = "Достигнутая позиция (ВВОДИМ ВРУЧНУЮ), ММ";
const directTitle = "Позиционные отклонения, мкм";
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
const describe = (c?: Cell) => c ? c.kind + "/" + c.type + " " + c.raw.slice(0, 160) : "пусто";
const repair = "Сверьте с исходной книгой и перенесите данные в заново выданный шаблон.";

function decimal(cell: Cell | undefined, unit: "mm" | "um") {
  if (!cell || !["number", "text"].includes(cell.kind)) return null;
  try {
    const source = normalize(cell.raw, unit, { field: "source" }, unit);
    // Work 2: numeric Excel cells denote IEEE-754 numbers. Keep the XML verbatim
    // and use the shortest round-tripping decimal, never a formatted display string.
    return cell.kind === "number" ? normalize(String(source.binary64), unit, { field: "source" }, unit).normalized
      : source.normalized;
  } catch { return null; }
}

export function validate(grids: Grid[], plan: Plan, sha256: string) {
  const [g, meta] = grids;
  const legacy = !meta, { mode, unit, basis } = plan;
  const n = basis.positions.length, achieved = mode === "achieved";
  const errors: Diagnostic[] = [], warnings: Diagnostic[] = [], readings: Reading[] = [];
  const touched = new Set<string>();
  const spans = new Set<string>();
  const issue = (code: Code, addr: string, expected: string, actual = describe(g.cells.get(addr)), fix = repair) =>
    errors.push({ code, at: g.name + "!" + addr, expected, actual, fix });
  function get(at: string) {
    touched.add(at);
    return g.cells.get(at);
  }
  function label(at: string, expected: string, code: Code = "G2-STRUCTURE") {
    const c = get(at);
    if (c?.kind !== "text" || tidy(c.raw) !== expected) issue(code, at, expected);
  }
  function ordinal(at: string, expected: number) {
    const c = get(at);
    if (c?.kind !== "number" || c.raw !== String(expected)) issue("G2-ORDER", at, String(expected));
  }
  function derived(at: string, expected: string) {
    const c = get(at);
    if (c?.kind !== "formula" || c.raw !== expected)
      issue(c && c.kind !== "formula" ? "G2-MIXED" : "G2-DERIVED", at, "=" + expected);
  }

  if (meta) {
    const seen = new Set<string>();
    plan.rows.forEach(([key, value], i) => {
      for (const [at, expected] of [["A" + (i + 1), key], ["B" + (i + 1), value]]) {
        seen.add(at);
        const c = meta.cells.get(at);
        if (c?.kind === "text" && c.raw === expected) continue;
        const code: Code = i < 3 ? "G2-FORMAT" : i === 3 ? "G2-MIXED" : i === 4 ? "G2-UNIT" : "G2-PLAN";
        errors.push({ code, at: meta.name + "!" + at, expected, actual: describe(c), fix: repair });
      }
    });
    for (const at of [...meta.cells.keys(), ...meta.merges]) if (!seen.has(at))
      errors.push({ code: "G2-PLAN", at: meta.name + "!" + at, expected: "нет поля или объединения",
        actual: describe(meta.cells.get(at)), fix: repair });
  }

  const title = tidy(g.cells.get("A4")?.raw ?? "");
  const oldCoordinates = legacy && achieved && title === legacyTitle;
  const originalExample = legacy && !achieved && title === directTitle;
  let name = caption(mode);
  if (oldCoordinates) name = legacyTitle;
  if (legacy && !achieved) name = originalExample ? directTitle : "Ввод x, мкм";
  if (legacy && n !== 11) {
    issue("G2-PLAN", "C1", "11 позиций формы без паспорта", String(n));
    return { readings, errors, warnings };
  }
  for (const shift of achieved ? [0, 13] : [0]) {
    for (const span of blocks(n, shift)) spans.add(span);
    (legacy ? legacyLabels : labels).forEach((s, i) => label("A" + (shift + 1 + i), s));
    const header = shift ? (legacy ? directTitle : "Расчётное отклонение, мкм") : name;
    label("A" + (4 + shift), header, "G2-UNIT");
    for (let r = 1; r <= 5; r++) {
      const at = "B" + (shift + 3 + r);
      if (legacy && r === 1) label(at, "J = 1", "G2-ORDER");
      else ordinal(at, r);
    }
  }

  let previous: ReturnType<typeof mm> | undefined;
  basis.positions.forEach(({ positionId, targetMm }, i) => {
    const cols = pair(i), left = cols[0], target = get(left + "2");
    ordinal(left + "1", i + 1);
    const parsed = decimal(target, "mm");
    const current = parsed === null ? undefined : mm(parsed);
    const sameTarget = current && current.d.cmp(mm(targetMm).d) === 0;
    if (!sameTarget ||
        (!legacy && (target?.kind !== "text" || target.raw !== displayTarget(targetMm))))
      issue("G2-PLAN", left + "2", "точная цель " + targetMm + " мм");
    if (previous && current && current.d.cmp(previous.d) <= 0)
      issue("G2-ORDER", left + "2", "возрастающие цели без повторов");
    previous = current;
    if (achieved) {
      ordinal(left + "14", i + 1);
      if (oldCoordinates) {
        if (decimal(get(left + "15"), "mm") !== parsed) issue("G2-PLAN", left + "15", targetMm + " мм");
      } else derived(left + "15", mirror(left));
    }
    directions.forEach((direction, d) => {
      const col = cols[d];
      label(col + "3", arrow[direction], "G2-DIRECTION");
      if (achieved) label(col + "16", arrow[direction], "G2-DIRECTION");
      for (let repeat = 1; repeat <= 5; repeat++) {
        const address = col + (repeat + 3), c = get(address);
        if (achieved) {
          const lower = col + (repeat + 16);
          const old = address + "-" + left + "2";
          const corrected = 'IF(COUNT(' + address + ',' + left + '$2)=2,(' + address + '-' + left + '$2)*1000,"")';
          derived(lower, !legacy ? formula(address, left) : oldCoordinates ? old : corrected);
        }
        const canonical = decimal(c, unit);
        let deviationUm: string | null = null;
        try {
          if (c && canonical === null) throw Error();
          if (sameTarget) deviationUm = convert(mode, unit, canonical, parsed);
        } catch {
          issue("G2-TYPE", address, "конечное число или десятичный текст, " + (achieved ? "мм" : "мкм"),
            describe(c), "Введите значение без формулы, даты или разделителей групп. Пропуск оставьте пустым.");
          continue;
        }
        readings.push({ sha256, sheet: g.name, address, ordinal: i + 1,
          positionId: legacy ? "draft-" + sha256 + "-" + (i + 1) : positionId,
          direction, arrow: arrow[direction], repeat, targetMm: legacy ? parsed ?? "" : targetMm,
          targetLexeme: target?.raw ?? "", targetType: target?.type ?? "blank",
          mode, unit, type: c?.type ?? "blank", lexeme: c?.raw ?? null,
          canonical, deviationUm, conversionVersion,
          observation: { repeat, sourceUnit: "um", raw: !achieved && c?.kind === "text" ? c.raw : deviationUm } });
      }
    });
  });

  if (!legacy) {
    hints(mode).forEach((s, i) => {
      spans.add("A" + (9 + i) + ":H" + (9 + i));
      label("A" + (9 + i), s);
    });
  } else if (achieved) {
    for (const r of [9, 10, 22, 23, 24]) {
      const c = get("B" + r);
      if (!c || c.kind !== (r === 10 && !oldCoordinates ? "formula" : "text"))
        issue("G2-STRUCTURE", "B" + r, "подсказка бланка");
    }
    if (oldCoordinates) warnings.push({ code: "G2-DERIVED", at: g.name + "!C17:X21",
      expected: "мкм", actual: "исходные формулы в мм без проверки пустоты", fix: "Используйте пересчёт первичных координат." });
  } else {
    // Only the two known summary layouts. Results are never imported or evaluated.
    const summary = (at: string) => {
      const c = get(at);
      if (originalExample && at === "K9" && c?.kind === "number" && c.raw === "1") {
        warnings.push({ code: "G2-DERIVED", at: g.name + "!" + at, expected: "формула среднего",
          actual: "константа", fix: "Пересчитайте по первичным измерениям." });
      } else if (c?.kind !== "formula") issue("G2-DERIVED", at, "расчётная ячейка");
    };
    const note = (at: string) => {
      if (get(at)?.kind !== "text") issue("G2-STRUCTURE", at, "подпись");
    };
    for (let r = 9; r <= 20; r++) {
      spans.add("A" + r + ":B" + r);
      note("A" + r);
      for (let i = 0; i < 11; i++) {
        const [a, b] = pair(i);
        summary(a + r);
        if (r < 15) summary(b + r);
        else spans.add(a + r + ":" + b + r);
      }
    }
    for (let r = 21; r <= 27; r++) for (const [a, b] of [["A","F"],["G","L"],["M","R"],["S","X"]]) {
      spans.add(a + r + ":" + b + r);
      if (r === 21 || a === "A" || (r < 25 && a !== "S")) note(a + r);
      else summary(a + r);
    }
    for (const r of [28, 29, 30, 31]) {
      if (r === 29 && !originalExample) summary("B29");
      else note("B" + r);
    }
  }
  for (const span of spans) if (!g.merges.has(span)) issue("G2-STRUCTURE", span, "объединение");
  for (const span of g.merges) if (!spans.has(span)) issue("G2-STRUCTURE", span, "без объединения", "объединение");
  for (const at of g.cells.keys()) if (!touched.has(at))
    issue("G2-MIXED", at, "нет дополнительного блока или значения");
  return { readings, errors, warnings };
}
