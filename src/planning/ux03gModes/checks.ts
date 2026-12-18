import { Q } from "../../core/rational";
import { decimal } from "../../core/ux03gModes/decimal";
import type { ModePlan, ModeSpec } from "../../core/ux03gModes/types";
import { quantize } from "../decimal";
import { floor, integer, list, requirePlan, type Geometry } from "./profile";

export type Findings = Pick<ModePlan, "warnings" | "blockers" | "notes">;

export function checkProcedure(s: ModeSpec, g: Geometry, f: Findings) {
  const { rotary, newEdition, full, section, multi, long } = g;
  const {warnings, blockers, notes} = f;
  requirePlan(s.axisName.trim() && s.frame.trim() && s.positive.trim(),
    "Укажите одну ось, систему отсчёта и положительное направление.");
  requirePlan(rotary ? s.unwrapped : !s.unwrapped, rotary ?
    "Подтвердите развёрнутую систему отсчёта и номера оборотов." :
    "Развёртка оборотов применима только к вращению.");
  requirePlan(s.sourceUnit === g.unit || (s.entry === "deviation" && s.sourceUnit === (rotary ? "arcsec" : "um")),
    "Сверьте тип ввода и единицу с видом оси.");
  if (!s.travelSource.trim()) warnings.push("Полный ход не подтверждён паспортом.");
  if (!s.agreement.trim()) warnings.push(section ?
    "Отсутствует соглашение об участке. Только исследовательская арифметика." :
    "Не подтверждены программа, границы и крайние цели.");
  if (!s.decisionBy.trim() || !s.decisionDate.trim()) warnings.push("Не записаны автор и дата решения.");
  if (!s.conditions.trim()) warnings.push("Не подтверждены фактические условия.");
  if (!s.sequence.trim()) warnings.push("Не записана фактическая последовательность подходов.");
  if (newEdition && (long || section || multi) && !s.placement.trim()) {
    warnings.push(!rotary && full!.cmp(integer(4000)) > 0 ?
      "Свыше 4000 мм требуется отдельное соглашение о числе и размещении испытаний." :
      "Не подтверждено расположение дополнительного испытания в рабочей зоне.");
  }
  if (rotary && (!full || full.cmp(integer(1800)) > 0)) {
    requirePlan(s.travelSource.trim() && s.agreement.trim() && s.remainder.trim(),
      "Для хода свыше 1800° или без верхнего предела нужны источник, соглашение об участке и описание остатка.");
    if (!full) warnings.push("Полный ход неограничен. Передача контекста U без конечного хода недоступна.");
  }
  if (multi && g.span.div(integer(360)).d !== 1n) {
    requirePlan(s.agreement.trim() && s.remainder.trim(),
      "Для неполного оборота укажите соглашение и порядок учёта остатка.");
    warnings.push("Неполный оборот оценивается по отдельному соглашению. Методика требует проверки метролога.");
  }
  if (multi && full && full.cmp(integer(1800)) <= 0 && full.cmp(g.span) !== 0)
    requirePlan(s.agreement.trim() && s.remainder.trim(),
      "Измерительный ход короче полного. Нужны соглашение о пределах и основание для остатка.");
  if (s.cycle !== "standard") blockers.push(s.cycle === "stepped" ?
    "Ступенчатый цикл приложения B 2016 хранится отдельно. Расчёт по стандартному циклу исключён." :
    "Иной цикл требует отдельного решения метролога.");
  if (s.method !== "sample") blockers.push(newEdition ?
    "Метод размаха не предусмотрен в редакции 2016." :
    "Метод размаха 2006 требует решения метролога. Коэффициент a₁₀ не исправлялся.");
  if (s.directions !== "both") blockers.push("Односторонние измерения сохраните без расчёта до решения метролога.");
  if (s.repeats !== g.n) blockers.push("Для этого профиля требуется " + g.n + " подходов на направление. " +
    "Сохраняются все введённые подходы без изменения режима.");
  if (s.choice === "fixed") {
    requirePlan(s.targets.trim() && s.constraint.trim(), "Для фиксированного размещения введите цели и основание ограничения.");
    notes.push("Фиксированный выбор. Смещения приведены для справки, предел свободного выбора не применяется.");
  }
  if (s.principal === "limited" && rotary && !multi) {
    requirePlan(s.principalReason.trim(), "Обоснуйте ограничения достижимости основных углов.");
    warnings.push("Ограничения основных углов требуют проверки специалиста.");
  }
  if (long && !s.segments.trim()) warnings.push("Сегментация преобразователя не подтверждена. Задайте внутренние границы или «нет».");
  requirePlan(long || !s.segments.trim(), "Сегменты полного линейного хода проверяются в отдельном профиле 1+1.");
}

export function checkReversal(s: ModeSpec, g: Geometry, first: Q, last: Q, f: Findings) {
  const required = s.clearance.trim() ? g.read(s.clearance, "Запас реверса") : null;
  requirePlan(!required || required.n >= 0n, "Запас реверса должен быть неотрицательным.");
  const left = s.reverseLow.trim() ? g.read(s.reverseLow, "Левый реверс") : null;
  const right = s.reverseHigh.trim() ? g.read(s.reverseHigh, "Правый реверс") : null;
  for (const [side, available] of [["Слева", left && first.sub(left)], ["Справа", right && right.sub(last)]] as const) {
    if (available) {
      requirePlan(available.n > 0n && (!required || available.cmp(required) >= 0),
        side + " недостаточно места для реверса. Доступно " + available.toString() + ".");
      f.notes.push(side + " до реверса " + available.toString() + " " + (g.rotary ? "°" : "мм") + ".");
    }
  }
  const min = left && left.cmp(g.start) < 0 ? left : g.start;
  const max = right && right.cmp(g.end) > 0 ? right : g.end;
  requirePlan(!g.full || max.sub(min).cmp(g.full) <= 0, "Границы реверса и участка шире полного хода.");
  if (!left || !right || !required || !s.reachEvidence.trim())
    f.warnings.push("Нужны границы обоих реверсов, запас и подтверждение достижимости с рабочей подачей.");
}

export function correctionMap(s: ModeSpec, g: Geometry, step: Q, origin: Q, f: Findings) {
  const required = g.newEdition && s.purpose !== "research";
  const out = new Map<string, number>();
  const points = list(s.correctionPoints, "Коррекция ЧПУ");
  requirePlan(s.correction === "table" || !points.length, "Для введённых точек коррекции ЧПУ выберите таблицу.");
  if (s.correction === "table") {
    requirePlan(points.length && s.correctionVersion.trim() && s.correctionSource.trim(),
      "Для коррекции ЧПУ нужны точки в выбранной системе оси, источник и версия таблицы.");
    points.forEach((raw, i) => {
      const point = quantize(g.read(raw, "Точка коррекции №" + (i+1)), origin, step);
      if (required) out.set(point.toString(), i+1);
    });
    if (required) f.notes.push("Совпадений с точками ЧПУ после приведения к общей сетке не найдено.");
  } else if (required) {
    if (s.correction === "none" && s.correctionSource.trim()) f.notes.push("Зафиксировано подтверждение отсутствия коррекции.");
    else f.warnings.push("Совпадения не проверены. Нужна таблица или основание отсутствия коррекции ЧПУ.");
  }
  if (!required) f.notes.push("В выбранной программе нормативный запрет совпадений с точками ЧПУ не применялся.");
  return out;
}

export function checkTurns(g: Geometry, coords: Q[], f: Findings) {
  if (!g.newEdition) {
    let previous = g.start;
    for (const [i, x] of [...coords, g.end].entries()) {
      requirePlan(x.sub(previous).cmp(integer(45)) <= 0,
        "Участок №" + (i + 1) + " с учётом краёв превышает 45° по редакции 2006.");
      previous = x;
    }
    f.notes.push("Все промежутки, включая края, не более 45°.");
    return;
  }
  const turns = g.span.div(integer(360));
  const count = Number(floor(turns));
  const byTurn = Array<number>(count + 1).fill(0);
  for (const x of coords) {
    const k = Number(floor(x.sub(g.start).div(integer(360))));
    // A boundary is never counted twice. Only the right edge of the test belongs to the previous turn.
    byTurn[k === count && turns.d === 1n ? k - 1 : k]++;
  }
  byTurn.slice(0,count).forEach((n, i) => {
    requirePlan(n >= 8, "Оборот №" + (i+1) + " содержит " + n + " целей. Нужно не менее восьми.");
  });
  f.notes.push("Полные обороты от начала участка, число целей — " + byTurn.slice(0,count).join(", ") +
    ". Промежуточная граница относится к следующему обороту, правая граница участка к последнему.");
  if (turns.d !== 1n) f.notes.push("В неполном обороте " + byTurn[count] + " целей. Основание указано отдельно.");
}

export function verifyCoverage(s: ModeSpec, g: Geometry, coords: Q[], main: Q[], f: Findings) {
  const left = coords[0].sub(g.start);
  const right = g.end.sub(coords.at(-1)!);
  const residual = left.add(right);
  const unit = g.rotary ? "°" : "мм";
  f.notes.push("Измерительный ход " + decimal(g.span) + ", размах целей " + decimal(g.span.sub(residual)) +
    ", до границ слева и справа " + decimal(left) + " и " + decimal(right) + " " + unit + ".");
  if (g.multi) checkTurns(g, coords, f);
  if (g.long) {
    const mainSpan = main.at(-1)!.sub(main[0]);
    const mean = mainSpan.div(integer(main.length - 1));
    requirePlan(mean.cmp(integer(250)) === 0,
      "Средний интервал основных целей должен быть 250 мм. Дополнительные цели сегментов отметьте * перед числом.");
    if ((g.full!.cmp(mainSpan) || g.full!.cmp(g.span)) && !s.remainder.trim())
      f.warnings.push("Согласуйте границы и остаток полного линейного хода.");
    f.notes.push("Проверенное среднее основных интервалов — 250 мм. Отдельные промежутки могут различаться.");
    if (main.length !== coords.length) {
      const combined = g.span.sub(residual).div(integer(coords.length - 1));
      f.notes.push("Размах основных целей " + decimal(mainSpan) + " мм. С дополнительными целями средний интервал " +
        combined.toString() + " мм. Порядок их учёта требует согласования.");
      if (!s.agreement.trim() || !s.remainder.trim())
        f.warnings.push("Не подтверждён порядок учёта дополнительных целей.");
    }
  }
}
