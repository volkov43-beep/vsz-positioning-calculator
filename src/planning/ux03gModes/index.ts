import { canonicalSnapshot } from "../../core/snapshot";
import { decimal } from "../../core/ux03gModes/decimal";
import type { ModePlan, ModeSpec } from "../../core/ux03gModes/types";
import { checkProcedure, type Findings } from "./checks";
import { geometry, integer, requirePlan } from "./profile";
import { targets } from "./targets";

export { defaults, preliminary, validateSpec } from "./profile";

export function propose(input: ModeSpec): ModePlan {
  const spec = structuredClone(input);
  const g = geometry(spec);
  const f: Findings = {warnings: [], blockers: [], notes: g.notes};
  checkProcedure(spec, g, f);
  const positions = targets(spec, g, f);
  const limited = g.section || (g.multi && (!g.full || g.full.cmp(integer(1800)) > 0 || g.full.cmp(g.span) !== 0));
  return {
    spec,
    profileId: "vsz-" + spec.edition + "-" + spec.kind + "-v1",
    profileVersion: "1",
    axisKind: g.rotary ? "rotary" : "linear",
    targetUnit: g.rotary ? "deg" : "mm",
    deviationUnit: g.rotary ? "arcsec" : "um",
    extent: limited ? "agreed-section" : "full",
    rangeStart: decimal(g.start), rangeEnd: decimal(g.end), fullTravel: g.full ? decimal(g.full) : "",
    n: spec.repeats, positions, ...f,
  };
}

export function verifyPlan(plan: ModePlan): void {
  requirePlan(plan && typeof plan === "object" && plan.spec, "Отсутствует план или паспорт.");
  const expected = propose(plan.spec);
  requirePlan(canonicalSnapshot(expected) === canonicalSnapshot(plan),
    "План не соответствует паспорту или версии алгоритма. Проверьте исходную запись.");
}
