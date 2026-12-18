import { describe, expect, it } from "vitest";
import { legacyUContext, verifyLegacyUContext } from "../../../src/core/ux03gModes/legacy";
import { legacyFixture } from "./legacyFixture";

const live = () => true;
type Fixture = Awaited<ReturnType<typeof legacyFixture>>;

describe("PR-B → UContext, синтетическая Y2", () => {
  it.each(["achieved", "deviation"] as const)("проецирует результат 5+5 в мкм один раз, %s", async mode => {
    const c = await legacyFixture(mode);
    const u = await legacyUContext(c, live);
    expect(u).toMatchObject({
      schema: "vsz-uncertainty-context-1", edition: "2006", axisKind: "linear", axisName: "Y2",
      fullTravel: "1000", extent: "unknown", rangeStart: "10", rangeEnd: "980",
      targetUnit: "mm", deviationUnit: "um", repeats: { up: 5, down: 5 }, cycle: "standard",
      metrics: { Bbar: "-3", B: "3" }, applicability: "unconfirmed", trialId: c.request.trialId,
      runId: c.request.runId, inputRevision: c.request.inputRevision, inputDigest: c.current.key.inputDigest,
      recordRevision: c.record.recordRevision, basisRevision: c.record.basisRevision,
    });
    expect(c.planning.accepted!.targetSpanMm).toBe("940");
    expect(u).not.toHaveProperty("L");
    expect(Object.keys(u.metrics)).toHaveLength(12);
    expect(u.series).toHaveLength(5);
    expect(u.series![0]).toEqual({ positionId: "synthetic-1", reversal: "-3",
      upSd: String(Math.sqrt(2.5)), downSd: String(Math.sqrt(2.5)) });
    expect([u, u.series, ...u.series!, u.metrics, u.repeats].every(Object.isFrozen)).toBe(true);
    expect(JSON.parse(JSON.stringify(u))).toEqual(u);
  });

  const invalid: [string, (c: Fixture) => void][] = [
    ["устаревший расчёт", c => { Object.assign(c, { stale: true }); }],
    ["черновик", c => { c.request.runId = "draft"; }],
    ["испытание", c => { c.snapshot.runKey.trialId = "other"; }],
    ["идентификатор попытки", c => { c.request.runId = "other"; }],
    ["редакция входов", c => { c.request.inputRevision++; }],
    ["редакция записи", c => { c.record.recordRevision = "other"; }],
    ["основание", c => { c.record.basisRevision = "other"; }],
    ["профиль", c => { Object.assign(c.request.inputs.profile, { profileVersion: "2" }); }],
    ["редакция стандарта", c => { c.referenceEdition = "2016"; }],
    ["цикл не указан", c => { delete c.record.conditions.fields.cycle; }],
    ["иной цикл", c => { c.record.conditions.fields.cycle = "Ступенчатый"; }],
    ["принятый план отозван", c => { delete c.planning.accepted; }],
    ["квитанция", c => { c.planning.receipt!.proposalVersion = "other"; }],
    ["параметры формы", c => { c.planning.form.start = "0"; }],
    ["рукописная геометрия", c => { c.planning.accepted!.sectionLengthMm = "900"; }],
    ["версия формата", c => { c.snapshot.outputVersion = "meeting-03/1"; }],
    ["единицы", c => { Object.assign(c.snapshot.result.units, { axis: "arcsec" }); }],
    ["разные итоги", c => { c.snapshot.result.axis.Bbar = 3; }],
    ["подмена в обеих копиях", c => { c.current.axis.Bbar = c.snapshot.result.axis.Bbar = 3; }],
    ["подмена повтора", c => { c.snapshot.rows[0].up[0].um = 99; }],
    ["подмена хеша", c => {
      c.snapshot.runKey.inputDigest = c.snapshot.result.key.inputDigest = c.current.key.inputDigest = "0".repeat(64);
    }],
    ["подмена ввода без смены редакции", c => { c.request.inputs.positions[0].observations.up[0].raw = "99"; }],
  ];
  it.each(invalid)("отказ при несовпадении — %s", async (_, change) => {
    const c = structuredClone(await legacyFixture());
    change(c);
    await expect(legacyUContext(c, live)).rejects.toThrow();
  });
  it("принимает только тождественную копию контекста и возвращает неизменяемый снимок", async () => {
    const c = await legacyFixture();
    const copy = JSON.parse(JSON.stringify(await legacyUContext(c, live)));
    const u = await verifyLegacyUContext(copy, c, live);
    expect(u).toEqual(copy);
    expect(u).not.toBe(copy);
    expect(Object.isFrozen(u)).toBe(true);
  });
  it.each(["schema", "trialId", "runId", "inputRevision", "inputDigest", "recordRevision",
    "basisRevision", "targetUnit", "deviationUnit", "profileId", "profileVersion", "numericalPolicyVersion"
  ])("отвергает чужое поле контекста %s", async key => {
    const c = await legacyFixture();
    const changed = { ...await legacyUContext(c, live), [key]: "other" };
    await expect(verifyLegacyUContext(changed, c, live)).rejects.toThrow(/Снимок/);
  });
  it("не принимает подменённую первичную координату", async () => {
    const c = await legacyFixture("achieved");
    c.record.protocol!.coordinates[0].raw = "20.002";
    await expect(legacyUContext(c, live)).rejects.toThrow();
  });
  it("не принимает отсутствующий снимок или результат", async () => {
    const c = await legacyFixture();
    await expect(legacyUContext({ ...c, snapshot: null }, live)).rejects.toThrow();
    await expect(legacyUContext({ ...c, current: null }, live)).rejects.toThrow();
  });
  it("отзывает контекст при смене испытания во время проверки", async () => {
    const c = await legacyFixture();
    let open = true;
    const pending = legacyUContext(c, () => open);
    open = false;
    await expect(pending).rejects.toThrow(/изменилось/);
  });
});
