import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { evaluateMode } from "../../../src/core/ux03gModes/math";
import type { Edition, ModeKind, ModeRow } from "../../../src/core/ux03gModes/types";
import { propose } from "../../../src/planning/ux03gModes";
import { specimen } from "../../planning/ux03gModes/specimen";

const kinds: ModeKind[] = ["linear-short", "linear-long", "linear-section", "rotary-short", "rotary-multi", "rotary-section"];
const editions: Edition[] = ["2006", "2016"];
const inputs = editions.flatMap(edition => kinds.map(kind => {
  const plans = propose(specimen(kind, edition));
  return { kind, edition, targets: plans.positions.map(p => p.target) };
}));
type Observations = Omit<ModeRow, "positionId">[];
interface Reference {
  positions: Record<string, unknown>[];
  metrics: Record<string, string>;
  extrema: Record<string, [number, string][]>;
}
interface Sample {
  kind: ModeKind;
  edition: Edition;
  targets: string[];
  n: number;
  changed: number;
  deviation: Observations;
  achieved: Observations;
  delta: Observations;
  decimal: Reference;
  represented: Reference;
}

const oracle = fileURLToPath(new URL("./math_oracle.py", import.meta.url));
const cases: Sample[] = JSON.parse(execFileSync("python", ["-B", oracle], {
  input: JSON.stringify(inputs), encoding: "utf8", maxBuffer: 8 * 1024 * 1024,
}));

// Compare *every* emitted field, including variance and the local bounds. The two oracles
// check the same b with exact binary64 equality, and original decimal d with the task tolerance.
function compareFields(actual: unknown, b: unknown, d: unknown): number {
  if (typeof actual === "number") {
    expect(typeof b).toBe("string");
    expect(typeof d).toBe("string");
    expect(actual).toBe(Number(b));
    expect(Math.abs(actual - Number(d))).toBeLessThanOrEqual(1e-9);
    return 1;
  }
  if (Array.isArray(actual)) {
    expect(actual).toEqual(b);
    return 0;
  }
  const object = actual as Record<string, unknown>;
  const ref = b as Record<string, unknown>, source = d as Record<string, unknown>;
  expect(Object.keys(object).sort()).toEqual(Object.keys(ref).sort());
  expect(Object.keys(object).sort()).toEqual(Object.keys(source).sort());
  return Object.keys(object).reduce((n, k) => n + compareFields(object[k], ref[k], source[k]), 0);
}

describe("Work 9 • independent Decimal reference over source and represented readings", () => {
  it("covers all twelve versioned standard profiles", () => {
    expect(cases.map(({ kind, edition, targets }) => ({ kind, edition, targets }))).toEqual(inputs);
    expect(cases).toHaveLength(12);
  });
  for (const sample of cases) {
    const { kind, edition, n, decimal, represented } = sample;
    it.each(["deviation", "achieved", "delta"] as const)(edition + " " + kind + " • %s", input => {
      const spec = specimen(kind, edition);
      if (input === "achieved") spec.entry = "achieved";
      if (input !== "deviation") spec.sourceUnit = kind.startsWith("rotary") ? "deg" : "mm";
      const plan = propose(spec);
      expect(plan.blockers).toEqual([]);
      expect(plan.n).toBe(n);
      expect(plan.positions.map(p => p.target)).toEqual(sample.targets);
      const rows = plan.positions.map(({ positionId }, i) => ({ positionId, ...sample[input][i] }));
      const prior = JSON.stringify({ plan, rows });
      const result = evaluateMode(plan, rows);
      expect(JSON.stringify({ plan, rows })).toBe(prior);
      expect(result.changedObservations).toBe(sample.changed);
      expect(result.positions).toHaveLength(plan.positions.length);
      expect(compareFields(result.metrics, represented.metrics, decimal.metrics)).toBe(n === 1 ? 6 : 12);
      for (const [i, { positionId, ...values }] of result.positions.entries()) {
        expect(positionId).toBe(rows[i].positionId);
        expect(compareFields(values, represented.positions[i], decimal.positions[i])).toBe(n === 1 ? 4 : 20);
      }
      const extrema = Object.fromEntries(Object.entries(represented.extrema).map(([key, addresses]) => [
        key, addresses.map(([order, direction]) => ({
          positionId: rows[order].positionId, direction, kind: key, positionOrder: order,
        })),
      ]));
      expect(result.extrema).toEqual(extrema);
      expect(Object.keys(extrema)).toHaveLength(n === 1 ? 9 : 18);
      expect(result.metrics.Bbar).toBeLessThan(0);
      expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    });
  }
});
