import { describe, expect, it } from "vitest";
import { calculateAxis } from "../../src/core/axis";
import { bitPattern } from "../../src/core/binary64";
import { snapshotDigest } from "../../src/core/snapshot";
import { draft } from "../../src/web/model";
import { captureRun, decodeBinary64, encodeBinary64, readRun, restoreRunResult, type StoredRun } from "../../src/storage/runs";

async function t06() {
  const request = { ...draft(true), runId: "synthetic-run-1" };
  const result = await calculateAxis(request);
  const stored = await captureRun(result);
  if (stored.state !== "research-computed" || result.state !== "research-computed") throw Error("T06 failed");
  return { request, result, stored };
}

describe("попытки в файле испытания", () => {
  it("восстанавливает T06, все числовые биты, определения экстремумов и адреса по собственному снимку", async () => {
    const { stored, result, request } = await t06();
    expect(stored.axis).toMatchObject({ B: "4", Bbar: "0.8", M: "2" });
    expect(Object.keys(stored.axis)).toHaveLength(12);
    expect(stored.positions[0].up.variance).toBeTypeOf("string");
    const old = await readRun(JSON.parse(JSON.stringify(stored)), request.trialId);
    expect(restoreRunResult(old)).toStrictEqual(result);
    request.inputs.positions[2].observations.up[4].raw = "0";
    request.inputRevision++;
    request.runId = "synthetic-run-2";
    const next = await captureRun(await calculateAxis(request));
    if (next.state !== "research-computed") throw Error("T06-edit failed");
    expect(Object.values(next.axis)).toEqual(Array(12).fill("0"));
    expect(next.inputDigest).not.toBe(stored.inputDigest);
    expect(old.inputSnapshot.positions[2].observations.up[4].raw).toBe("20");
  });

  it("сохраняет различимые конечные binary64 с обоими нулями независимо от исходного написания", () => {
    for (const n of [0, -0, 0.1, -Number.MIN_VALUE, Number.MIN_VALUE, Number.MAX_VALUE, 1 + Number.EPSILON,
      -1.234567890123456e-5, 1e21]) {
      expect(bitPattern(decodeBinary64(encodeBinary64(n)))).toBe(bitPattern(n));
    }
    for (const text of [12, "", " ", "1.0", "+1", "0x01", "1e999", "NaN", "-Infinity"])
      expect(() => decodeBinary64(text)).toThrow();
    expect(() => encodeBinary64(Infinity)).toThrow();
  });

  it("сохраняет диагностические завершения notStarted и failed без полей числового успеха", async () => {
    const request = draft(true);
    for (const raw of ["abc", "1e-500", "1e9999"]) {
      request.inputs.positions[0].observations.down[3].raw = raw;
      const failed = await calculateAxis(request);
      const stored = await captureRun(failed);
      expect(stored.state).toBe(raw === "abc" ? "notStarted" : "failed");
      expect(restoreRunResult(stored)).toStrictEqual(failed);
      for (const field of ["positions", "extrema", "axis"]) expect(stored).not.toHaveProperty(field);
      await expect(readRun({ ...stored, axis: {} }, stored.trialId)).rejects.toThrow();
      if (stored.state === "research-computed") throw Error("expected diagnostic");
      stored.errors[0].field.positionId = "unknown";
      await expect(readRun(stored, stored.trialId)).rejects.toThrow();
    }
  });
});

type Success = Extract<StoredRun, { state: "research-computed" }>;
const changes: [string, (record: Success) => void][] = [
  ["чужое испытание", s => { s.trialId = "elsewhere"; }],
  ["чужой digest", s => { s.inputDigest = "0".repeat(64); }],
  ["версии", s => { s.algorithmVersion = "v999"; }],
  ["ссылка экстремума", s => { s.extrema.B_abs_max[0].positionId = "unknown"; }],
  ["направление экстремума", s => { s.extrema.B_abs_max[0].direction = "up"; }],
  ["повторная ссылка экстремума", s => { s.extrema.B_abs_max.push(s.extrema.B_abs_max[0]); }],
  ["позиция результата", s => { s.positions[0].positionId = s.positions[1].positionId; }],
  ["пропуск характеристики", s => { Reflect.deleteProperty(s.axis, "Bbar"); }],
  ["дробная редакция", s => { s.inputRevision = 1.5; }],
  ["лишняя ветвь", s => { s.positions[0].activeCandidates.push("cross"); }],
  ["неверное число измерений", s => { s.observationCount = 51; }],
  ["неверная единица дисперсии", s => { Reflect.set(s.units, "variance", "mm2"); }],
  ["нечисловая величина", s => { s.axis.M = "NaN"; }],
];

it.each(changes)("отклоняет нарушенную связь или структуру: %s", async (_, change) => {
  const { stored, request } = await t06();
  change(stored);
  await expect(readRun(stored, request.trialId)).rejects.toMatchObject({ code: "FILE_STRUCTURE" });
});

it("отклоняет заявленный успех с собственным хешем, но нечисловым наблюдением", async () => {
  const { stored } = await t06();
  stored.inputSnapshot.positions[0].observations.up[2].raw = "abc";
  stored.inputDigest = await snapshotDigest(stored.inputSnapshot);
  await expect(readRun(stored, stored.trialId)).rejects.toMatchObject({ code: "FILE_STRUCTURE" });
});

it.each([
  [4, "1000", [], ["PLAN_TOO_SHORT"]],
  [5, "2000", [], []],
  [5, "2000,0001", [], ["OUTSIDE_TRAVEL_PROFILE"]],
  [5, "0", [], ["OUTSIDE_TRAVEL_PROFILE"]],
  [5, "-1", ["instrument"], ["OUTSIDE_TRAVEL_PROFILE", "CONDITIONS_UNCONFIRMED"]],
  [5, null, ["temperature"], ["TRAVEL_UNCONFIRMED", "CONDITIONS_UNCONFIRMED"]],
  [5, "не указан", [], ["TRAVEL_UNCONFIRMED"]],
] as const)("проверяет историческую применимость по %i позициям, ходу %s и пропускам %j", async (m, travel, missing, issues) => {
  const request = draft(true);
  request.inputs.positions = request.inputs.positions.slice(0, m);
  request.inputs.axis.fullTravelMm = travel;
  request.missingReportFields = missing;
  const result = await calculateAxis(request);
  expect(result.applicability.issues).toEqual(issues);
  const run = await captureRun(result);
  const falseState = run.applicability.state === "outOfScope" ? "unconfirmed" : "outOfScope";
  await expect(readRun({ ...run, applicability: { ...run.applicability, state: falseState } }, run.trialId)).rejects.toThrow();
  await expect(readRun({ ...run, applicability: { ...run.applicability, issues: ["UNKNOWN"] } }, run.trialId)).rejects.toThrow();
  const falseReport = run.report.state === "notAssessed" ? "incomplete" : "notAssessed";
  await expect(readRun({ ...run, report: { ...run.report, state: falseReport } }, run.trialId)).rejects.toThrow();
});

it.each([["−0,000", "0", "-0"], ["0,100000000000000000001", "0.1", "0.2"]])(
  "сохраняет физическую цель графика для исходной строки %s", async (raw, binary, incorrect) => {
    const request = draft(true);
    request.inputs.positions[0].targetMm = raw;
    const stored = await captureRun(await calculateAxis(request));
    if (stored.state !== "research-computed") throw Error("expected numeric result");
    expect(stored.inputSnapshot.positions[0].targetMm).toBe(raw);
    expect(stored.positions[0].targetMm).toBe(binary);
    stored.positions[0].targetMm = incorrect;
    await expect(readRun(stored, stored.trialId)).rejects.toMatchObject({ code: "FILE_STRUCTURE" });
  },
);

it.each([["abc", "parse"], ["1e-400", "conversion"], [String(2 ** -600), "rounding"]])(
  "сопоставляет системную рекомендацию, состояние и свидетельство отказа с исходным случаем %s", async (raw, stage) => {
    const request = draft(true);
    request.inputs.positions[0].observations.up[2].raw = raw;
    const run = await captureRun(await calculateAxis(request));
    if (run.state === "research-computed") throw Error("expected refusal");
    expect(run.errors[0].stage).toBe(stage);
    for (const change of [{ code: "APPROVED" }, { reason: "MEASUREMENT_CERTIFIED" }, { message: "Методика согласована" },
      { action: "Принять результат" }, { field: { field: "APPROVED" } }, { evidence: { bits: "7ff0000000000000", exactZero: false } }]) {
      const errors = [{ ...run.errors[0], ...change }];
      await expect(readRun({ ...run, errors }, run.trialId)).rejects.toMatchObject({ code: "FILE_STRUCTURE" });
    }
  },
);
