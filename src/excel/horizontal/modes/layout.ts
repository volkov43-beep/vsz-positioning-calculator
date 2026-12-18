import { snapshotDigest } from "../../../core/snapshot";
import type { ModeBinding, ModePlan, Unit } from "../../../core/ux03gModes/types";
import { verifyBinding, policy } from "../../../core/ux03gModes/run";
import { bound, limits } from "../../schema";
import { arrow, directions, pair } from "../plan";

const format = "vsz-horizontal-modes", version = "1.0";
export const units: Record<Unit, string> = { mm: "мм", deg: "°", um: "мкм", arcsec: "″" };
export type Side = (typeof directions)[number];

export function textForBook(value: string, at: string) {
  if (typeof value !== "string" || !value.trim() || value.length > limits.text ||
      /[\u0000-\u001f\ufffe\uffff]|_x[0-9a-f]{4}_/i.test(value))
    throw Error(at + " — требуется однозначная текстовая запись XLSX без управляющих кодов.");
  return value;
}

/** Only the exact, accepted plan is passed by the owner after the storage checks. */
export async function layout(binding: ModeBinding) {
  const { trialId, inputRevision, recordRevision, basisRevision, planDigest, plan } = binding;
  await verifyBinding(binding);
  const { spec, positions, n } = plan;
  bound(positions.length, limits.positions, "Позиции");
  if (plan.blockers.length || spec.cycle !== "standard" || spec.directions !== "both" ||
      spec.method !== "sample" || (n !== 1 && n !== 5) || n !== spec.repeats)
    throw Error("Выгрузка и перенос доступны для стандартного плана 1+1 или 5+5 без блокировок.");
  // The digest binds all facts, including raw commands, cycle, sign and the execution grid.
  const templateId = await snapshotDigest({ format, version, trialId, inputRevision, recordRevision, basisRevision, planDigest });
  const passport: string[][] = [
    ["format", format], ["version", version], ["kind", "measurements"], ["entry", spec.entry],
    ["sourceUnit", spec.sourceUnit], ["templateId", templateId], ["trialId", trialId],
    ["recordRevision", String(recordRevision)], ["basisRevision", String(basisRevision)],
    ["planDigest", planDigest], ["inputRevision", String(inputRevision)], ["profileId", plan.profileId],
    ["profileVersion", plan.profileVersion], ["edition", spec.edition], ["mode", spec.kind],
    ["axisKind", plan.axisKind], ["axis", spec.axisName], ["targetUnit", plan.targetUnit],
    ["deviationUnit", plan.deviationUnit], ["fullTravel", spec.unlimited ? "unlimited" : plan.fullTravel],
    ["extent", plan.extent], ["rangeStart", plan.rangeStart], ["rangeEnd", plan.rangeEnd],
    ["frame", spec.frame], ["positive", spec.positive], ["unwrapped", String(spec.unwrapped)],
    ["cycle", spec.cycle], ["order", "↓ ↑"], ["repeats", String(n)], ["count", String(positions.length)],
    ["numericalPolicyVersion", policy], ["positionId", "target", "turn"],
    ...positions.map(p => [p.positionId, p.target, plan.axisKind === "rotary" ? String(p.turn) : "—"]),
  ];
  return { plan, templateId, passport, ...headings(plan) };
}

function headings({ spec, positions, n, targetUnit, deviationUnit }: ModePlan) {
  const fixed = new Map<string, string | number>();
  const merges = new Set<string>(["A1:B1", "A2:B2", "A3:B3"]);
  const achieved = spec.entry === "achieved";
  fixed.set("A1", "Номер позиции");
  fixed.set("A2", "Цель, " + units[targetUnit]);
  fixed.set("A3", "Последний подход");
  fixed.set("A4", (achieved ? "Достигнутая позиция, " : "Отклонение, ") + units[spec.sourceUnit]);
  if (n > 1) merges.add("A4:A" + (3 + n));
  for (let j = 1; j <= n; j++) fixed.set("B" + (j + 3), j);
  positions.forEach(({ target }, i) => {
    const [a, b] = pair(i);
    merges.add(a + "1:" + b + "1");
    merges.add(a + "2:" + b + "2");
    fixed.set(a + "1", i + 1);
    fixed.set(a + "2", target);
    fixed.set(a + "3", arrow.down);
    fixed.set(b + "3", arrow.up);
  });
  const hints = [
    "Ось " + spec.axisName + "  ·  Редакция " + spec.edition + "  ·  " + n + "+" + n +
      "  ·  " + positions.length + " поз.  ·  Единица результата " + units[deviationUnit],
    "Вводите в голубые поля " + (achieved ? "достигнутые позиции" : "отклонения") +
      " в " + units[spec.sourceUnit] + ". Слева ↓, справа ↑. Первая строка ввода соответствует j = 1.",
    "Оставьте пропуски пустыми. Ноль учитывается. Сверьте паспорт перед переносом. Расчёт выполняется в калькуляторе.",
  ];
  if (targetUnit === "deg") hints.push(achieved
    ? "Продолжайте развёрнутый отсчёт в градусах через 360°. Если используете DMS, укажите все три знака ° ′ ″."
    : "Угловая ось. Используйте единицу ввода в заголовке. Для DMS укажите все три знака ° ′ ″.");
  hints.forEach((text, i) => {
    const r = 4 + n + i;
    fixed.set("A" + r, text);
    merges.add("A" + r + ":H" + r);
  });
  return { merges, fixed, height: 3 + n + hints.length };
}

export function slots(plan: ModePlan, visit: (i: number, side: Side, j: number, address: string) => void) {
  plan.positions.forEach((_, i) => {
    const cols = pair(i);
    directions.forEach((side, col) => {
      for (let j = 0; j < plan.n; j++) visit(i, side, j, cols[col] + (j + 4));
    });
  });
}

export type Layout = Awaited<ReturnType<typeof layout>>;
