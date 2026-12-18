import { describe, expect, it } from "vitest";
import { CoreIssue } from "../../../src/core/diagnostics";
import { Q } from "../../../src/core/rational";
import { decimal, quantity } from "../../../src/core/ux03gModes/decimal";
import { deviation, evaluateMode, validateCell, validateRowsForExchange } from "../../../src/core/ux03gModes/math";
import type { ModeKind, ModePlan, ModeRow } from "../../../src/core/ux03gModes/types";
import { defaults } from "../../../src/planning/ux03gModes/profile";

// This isolated arithmetic fixture supplies exact commands. Validating physical plans belongs to T05.
function fixture(kind: ModeKind = "linear-long") {
  const spec = defaults(kind, "2016");
  const rotary = kind.startsWith("rotary");
  spec.unwrapped = rotary;
  const n = spec.repeats;
  const commands = rotary ? ["0", "90", "180", "270", "359.999"] : ["0", "250", "500", "750", "1000"];
  const plan: ModePlan = {
    spec, profileId: `vsz-2016-${kind}-v1`, profileVersion: "1", axisKind: rotary ? "rotary" : "linear",
    targetUnit: rotary ? "deg" : "mm", deviationUnit: rotary ? "arcsec" : "um", extent: "full",
    rangeStart: spec.rangeStart, rangeEnd: spec.rangeEnd, fullTravel: spec.fullTravel, n,
    positions: commands.map((target, i) => ({ positionId: "p" + (i + 1), raw: target, target, turn: 0, offset: "0" })),
    warnings: [], blockers: [], notes: [],
  };
  const rows: ModeRow[] = plan.positions.map(({ positionId }) => ({
    positionId, down: Array(n).fill("1"), up: Array(n).fill("0"),
  }));
  return { plan, rows };
}

describe("Work 9 • exact coordinates and conversion", () => {
  it.each([
    ["−0° 30′ 0″", "-0.5"], ["+1° 15' 0\"", "1.25"], ["0°0′3,6″", "0.001"],
    ["360,001°", "360.001"], ["−0,0", "0"], [".100e-1", "0.01"], ["-45° 0′ 1.8″", "-45.0005"],
  ])("DMS or decimal %s", (value, expected) => {
    expect(decimal(quantity(value, "deg"))).toBe(expected);
  });
  it("keeps a recurring angle exact and accepts the same DMS in seconds", () => {
    const value = "−0° 0′ 1″";
    expect(quantity(value, "deg")).toEqual(new Q(-1n, 3600n));
    expect(() => decimal(quantity(value, "deg"))).toThrow(/конечной/);
    expect(decimal(quantity(value, "arcsec"))).toBe("-1");
  });
  it.each(["", " ", "0° 60′ 0″", "12° 2′ 60″", "0° −10′ 30″", "0° 0.3′ 0″", "1.5° 1′ 2″", "1 2 3",
    "1° 5′", "1° 2′ -1″", "11,", "11.", "11,°", "11.e-3", "0° 0′ 3,″", "1.2,3", "1e4097", "NaN", "Infinity", "0".repeat(4097)])("rejects malformed %#", raw => {
    expect(() => quantity(raw, "deg")).toThrow(CoreIssue);
  });
  it.each(["mm", "um"] as const)("does not accept angular syntax for %s", unit => {
    expect(() => quantity("0° 1′ 2″", unit)).toThrow(CoreIssue);
    expect(() => quantity("1″", unit)).toThrow(CoreIssue);
  });
  it.each(["11.", "11,", "11, ", "1.e3", "5E-", "0° 0′ 1,″"])("B-02 rejects incomplete entry %s", raw => {
    for (const kind of ["linear-long", "rotary-multi"] as const) {
      const { plan, rows } = fixture(kind);
      expect(() => validateCell(plan, plan.positions[1], raw)).toThrow(CoreIssue);
      rows[1].down[0] = raw;
      expect(() => evaluateMode(plan, rows)).toThrow(CoreIssue);
    }
  });
  it("uses one signed conversion for marked angular deviations, with no second scaling", () => {
    const { plan } = fixture("rotary-multi");
    const p = plan.positions[0];
    expect(deviation(plan, p, "3.6″")).toBe("3.6");
    expect(deviation(plan, p, "−0° 1′ 0″")).toBe("-60");
    expect(() => deviation(plan, p, "0.001°")).toThrow();
    plan.spec.sourceUnit = "deg";
    expect(deviation(plan, p, "0.001°")).toBe("3.6");
    expect(deviation(plan, p, "0° 0′ 1″")).toBe("1");
  });
  it("rejects the north crossing unless both coordinates are unwrapped", () => {
    const { plan } = fixture("rotary-multi");
    const p = plan.positions[4];
    Object.assign(plan.spec, { entry: "achieved", sourceUnit: "deg" });
    expect(deviation(plan, p, "360.001")).toBe("7.2");
    expect(deviation(plan, p, "360° 0′ 3.6″")).toBe("7.2");
    expect(deviation(plan, p, "359.999")).toBe("0");
    for (const x of ["0.001", "179.999", "539.999"]) expect(() => validateCell(plan, p, x)).toThrow(/оборот/);
    plan.spec.unwrapped = false;
    expect(() => validateCell(plan, p, "360.001")).toThrow(/развёртку/);
  });
  it("subtracts exactly before scaling and machine representation", () => {
    const { plan } = fixture();
    const p = { ...plan.positions[0], target: "999999999999999.0001" };
    plan.spec.sourceUnit = "mm";
    expect(deviation(plan, p, "-0,0023")).toBe("-2.3");
    plan.spec.entry = "achieved";
    expect(deviation(plan, p, "999999999999999.0024")).toBe("2.3");
    expect(deviation(plan, p, "999999999999999")).toBe("-0.1");
  });
});

describe("Work 9 • completeness, units, extrema and representation", () => {
  it("EX-ONE from Work 2 has six fields, five ties and no dormant sample fields", () => {
    const { plan, rows } = fixture();
    const value = evaluateMode(plan, rows);
    expect(value.metrics).toEqual({ E: 1, E_up: 0, E_down: 0, B: 1, Bbar: -1, M: 0 });
    expect(value.positions[0]).toEqual({ positionId: "p1", up: { mean: 0 }, down: { mean: 1 },
      meanBoth: 0.5, reversal: -1 });
    expect(value.extrema.B_abs_max?.map(s => s.positionId)).toEqual(["p1", "p2", "p3", "p4", "p5"]);
    expect(Object.keys(value.extrema)).toHaveLength(9);
    expect(JSON.parse(JSON.stringify(value))).toEqual(value);
  });
  it("G2-T06 isolated outlier, five approaches and all three R branches at a constant pair", () => {
    const { plan, rows } = fixture("linear-short");
    for (const row of rows) row.down.fill("-0");
    rows[2].up[4] = "20";
    const v = evaluateMode(plan, rows);
    const r = 35.777087639996635;
    expect(v.metrics).toEqual({ E: 4, E_up: 4, E_down: 0, M: 2, B: 4, Bbar: 0.8, A: r, A_up: r,
      A_down: 0, R: r, R_up: r, R_down: 0 });
    expect(v.positions[2].up.variance).toBe(80);
    expect(v.positions[2].activeCandidates).toEqual(["up"]);
    expect(v.positions[0].activeCandidates).toEqual(["cross", "up", "down"]);
    expect(v.extrema.R_max).toEqual([{ kind: "R_max", positionId: "p3", positionOrder: 2, direction: "both" }]);
    expect(rows[0].down[0]).toBe("-0");
    expect(Object.is(v.positions[0].down.mean, 0)).toBe(true);
  });
  it("singletons on a short axis and partial series never become 1+1", () => {
    const { plan, rows } = fixture("linear-short");
    rows[0].up = ["1"];
    expect(() => evaluateMode(plan, rows)).toThrow(/подходов/);
    plan.n = plan.spec.repeats = 1;
    expect(() => evaluateMode(plan, rows)).toThrow(/профиль/);
  });
  it.each([0, 2, 3, 4, 6, 10])("rejects n = %i", n => {
    const { plan, rows } = fixture();
    plan.n = plan.spec.repeats = n;
    for (const row of rows) row.down = row.up = Array(n).fill("0");
    expect(() => evaluateMode(plan, rows)).toThrow(/профиль/);
  });
  it.each([["method", "range"], ["cycle", "stepped"], ["cycle", "other"],
    ["directions", "down"], ["directions", "up"], ["sourceUnit", "deg"], ["entry", "achieved"]])(
    "rejects unsupported %s = %s", (key, value) => {
      const { plan, rows } = fixture();
      Object.assign(plan.spec, { [key]: value });
      expect(() => evaluateMode(plan, rows)).toThrow(CoreIssue);
    });
  it("blocks a plan with unresolved conditions or a false profile", () => {
    const { plan, rows } = fixture();
    plan.blockers.push("Требуется согласование");
    expect(() => evaluateMode(plan, rows)).toThrow(/согласование/);
    plan.blockers = [];
    plan.profileId += "-other";
    expect(() => evaluateMode(plan, rows)).toThrow(/профиль/);
  });
  it.each(["", " ", "2oops", "NaN", "-Infinity", "1e500", "1e-500"])("reports the failed address for '%s'", raw => {
    const { plan, rows } = fixture("linear-short");
    rows[3].down[4] = raw;
    expect(() => evaluateMode(plan, rows)).toThrow(expect.objectContaining({
      address: { field: "raw", positionId: "p4", direction: "down", repeat: 5 },
    }));
  });
  it("rejects extra series, stale positions, gaps, overfilled series and wrong units", () => {
    const { plan, rows } = fixture("rotary-multi");
    expect(() => evaluateMode(plan, [])).toThrow();
    expect(() => evaluateMode(plan, [...rows].reverse())).toThrow();
    expect(() => evaluateMode(plan, rows.slice(1))).toThrow();
    const modified = structuredClone(rows);
    Object.assign(modified[0], { left: ["1"] });
    expect(() => evaluateMode(plan, modified)).toThrow();
    for (const up of [[], ["0", "0"], undefined]) {
      Object.assign(modified[0] = { ...rows[0] }, { up });
      expect(() => evaluateMode(plan, modified)).toThrow();
    }
    plan.targetUnit = "mm";
    expect(() => evaluateMode(plan, rows)).toThrow();
  });
  it("checks IDs, exact duplicates and binary64 target collisions independently", () => {
    const { plan, rows } = fixture();
    const p = plan.positions[1];
    p.target = "0.0";
    expect(() => evaluateMode(plan, rows)).toThrow(/возрастать/);
    p.target = "499.99999999999999999";
    expect(() => evaluateMode(plan, rows)).toThrow(/целей/);
    p.positionId = rows[1].positionId = rows[0].positionId;
    expect(() => evaluateMode(plan, rows)).toThrow(/адреса/);
  });
  it("allows equal decimal lexemes but blocks a d→b collision across positions and directions", () => {
    const { plan, rows } = fixture();
    rows[4].up[0] = "1,000";
    expect(evaluateMode(plan, rows).metrics.Bbar).toBe(-0.8);
    rows[4].up[0] = "1.0000000000000000001";
    expect(() => evaluateMode(plan, rows)).toThrow(expect.objectContaining({ reason: "input-collision" }));
  });
  it("allows blank Excel slots without allowing partial calculation or a cross-position collision", () => {
    const { plan, rows } = fixture("linear-short");
    rows[1].down[4] = "";
    expect(() => validateRowsForExchange(plan, rows)).not.toThrow();
    expect(() => evaluateMode(plan, rows)).toThrow(CoreIssue);
    rows[1].down[4] = " ";
    expect(() => validateRowsForExchange(plan, rows)).toThrow(CoreIssue);
    rows[1].down[4] = "";
    rows[4].up[2] = "1.0000000000000000001";
    expect(() => validateRowsForExchange(plan, rows)).toThrow(/p1 ↓, подход 1 и p5 ↑, подход 3/);
  });
  it("retains every tied 1+1 extremum at 2 048 positions and rejects one more position", () => {
    const { plan } = fixture();
    plan.fullTravel = plan.spec.fullTravel = plan.rangeEnd = plan.spec.rangeEnd = "511800";
    plan.positions = Array.from({ length: 2048 }, (_, i) => {
      const target = String(25 + i * 250);
      return { positionId: "t" + i, raw: target, target, offset: "0", turn: 0 };
    });
    const rows = plan.positions.map(({ positionId }) => ({ positionId, up: ["0"], down: ["-0"] }));
    const value = evaluateMode(plan, rows);
    expect(value.extrema.mean_min).toHaveLength(4096);
    expect(value.extrema.mean_max).toHaveLength(4096);
    expect(value.extrema.B_abs_max).toHaveLength(2048);
    expect(Object.values(value.metrics)).toEqual([0, 0, 0, 0, 0, 0]);
    plan.positions.push({ ...plan.positions[0], positionId: "extra", target: "511799" });
    rows.push({ positionId: "extra", up: ["0"], down: ["0"] });
    expect(() => evaluateMode(plan, rows)).toThrow(/2 048/);
  });
  it("detects nonzero Bbar lost without any input collision", () => {
    const { plan, rows } = fixture();
    const data = ["1.00000000000000001", "-1", "0", "0", "0"];
    rows.forEach((v, i) => { v.up = [data[i]]; v.down = ["0"]; });
    expect(() => evaluateMode(plan, rows)).toThrow(expect.objectContaining({ reason: "derived-nonzero-to-zero" }));
  });
  it("blocks non-normal output and finite inputs whose variance overflows", () => {
    const { plan, rows } = fixture();
    rows[0].up[0] = "1e-310";
    expect(() => evaluateMode(plan, rows)).toThrow(expect.objectContaining({ reason: "output-subnormal" }));
    const full = fixture("linear-short");
    full.rows[0].up[0] = "1e200";
    expect(() => evaluateMode(full.plan, full.rows)).toThrow(expect.objectContaining({ reason: "output-overflow" }));
  });
});
