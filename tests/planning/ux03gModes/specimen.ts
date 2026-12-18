import type { Edition, ModeKind, ModeSpec } from "../../../src/core/ux03gModes/types";
import { defaults } from "../../../src/planning/ux03gModes";

/** Synthetic attestations for tests only. Never install these as user defaults. */
export function specimen(kind: ModeKind, edition: Edition): ModeSpec {
  const s = defaults(kind, edition);
  return {
    ...s,
    unwrapped: kind.startsWith("rotary"),
    travelSource: "Синтетический паспорт S-01",
    conditions: "Стенд S-01, режим и условия по программе S-02",
    sequence: "Каждая пара проходов в порядке ↑ по возрастанию, затем ↓ по убыванию.",
    agreement: "Стенд S-01, края и участие сторон по программе S-02",
    placement: "Стенд S-01, два участка по приложению S-03",
    remainder: "Стенд S-01, края и остаток согласованы по S-04",
    decisionBy: "Синтетический оператор",
    decisionDate: "2026-12-18",
    reverseLow: s.rangeStart,
    reverseHigh: s.rangeEnd,
    clearance: "1",
    reachEvidence: "Обе стороны по симуляции S-05",
    segments: kind === "linear-long" ? "нет" : "",
  };
}
