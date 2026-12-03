import { expect, it } from "vitest";
import { editorPosition } from "../../src/web/model";
import { exampleRows, prepareApply, propose, proposeRows, sourceRow, validate } from "../../src/planning";
import { readProposal } from "../../src/storage/plan";
import { trial } from "./sample";

it("в истории ID резервируется без фиктивных целей, живая цель сохраняет ID при точном совпадении", async () => {
  const current = editorPosition("plan-9", "40,0000", ["0"]);
  const { r, active } = await trial([current]);
  r.base.conditionsVersion = active.conditionsVersion = "1";
  const reserved = new Set(["plan-1", "plan-2", "plan-9"]);
  r.previousTargets = { axisName: "X", frame: active.frame, positions: [{ positionId: current.positionId, targetMm: current.targetMm }] };
  const first = await propose(r, reserved), second = await propose(r, reserved);
  expect(first).toEqual(second);
  expect(first.positions.map(p => p.positionId)).toEqual(["plan-9", "plan-3", "plan-4", "plan-5", "plan-6"]);
  expect(first.request.previousTargets?.positions).toHaveLength(1);
  expect(await readProposal(first)).toEqual(first);
  const op = await prepareApply({ ...active, reservedPositionIds: reserved }, first, first.version);
  expect(op.state).toBe("ready");
  if (op.state === "ready") expect(op.inputs.positions[0].observations).toEqual(current.observations);
});

it("учебный ID из архива и ручная правка действующей цели получают свободные ID", async () => {
  const current = editorPosition("plan-9", "261.25");
  const { r, active } = await trial([current]);
  r.previousTargets = { axisName: "X", frame: active.frame, positions: [{ positionId: current.positionId, targetMm: current.targetMm }] };
  r.base.conditionsVersion = active.conditionsVersion = "1";
  const reserved = new Set(["plan-9", "plan-x-01", "plan-1"]);
  const example = await proposeRows(r, exampleRows, reserved);
  expect(example.positions[0].positionId).toBe("plan-2");
  expect(example.positions[1].positionId).toBe("plan-9");
  const edited = example.positions.map(sourceRow);
  edited[1] = { ...edited[1], origin: "edited-proposal", originalProposalMm: edited[1].rawMm, rawMm: "263.00" };
  const reviewed = await proposeRows(r, edited, reserved);
  expect(reviewed.positions[1].positionId).toBe("plan-3");
  expect(await proposeRows(r, reviewed.positions.map(sourceRow), reserved)).toEqual(reviewed);
  expect(await readProposal(reviewed)).toEqual(reviewed);
});

it("применение старого корректного предложения отдельно проверяет реестр действующего испытания", async () => {
  const { r, active } = await trial();
  r.base.conditionsVersion = active.conditionsVersion = "1";
  const old = await validate(r, exampleRows);
  expect(await readProposal(old)).toEqual(old);
  expect((await prepareApply({ ...active, reservedPositionIds: new Set(["plan-x-02"]) }, old, old.version)).state).toBe("conflict");
  expect((await prepareApply(active, old, old.version)).state).toBe("ready");
});
