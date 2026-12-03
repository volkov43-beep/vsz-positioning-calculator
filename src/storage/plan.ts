import { canonicalSnapshot } from "../core/snapshot";
import {
  algorithmVersion,
  maxPositions,
  validate,
  type Approach,
  type Frame,
  type PlanBase,
  type PlanRequest,
  type PlanRow,
  type Proposal,
  type Review,
} from "../planning";
import type { PlanForm, PlanSession } from "../web/planModel";
import { counter, fail, id, list, object, oneOf, string } from "./validation";

function nullable(v: unknown, p: string) {
  return v === null ? null : string(v, p);
}
function flag(v: unknown, p: string) {
  if (typeof v !== "boolean") fail(p, "Требуется логическое значение.");
  return v;
}
function texts(v: unknown, p: string) {
  return list(v, p).map((s, i) => string(s, p + "[" + i + "]"));
}

function frame(v: unknown, p: string): Frame | null {
  if (v === null) return null;
  const f = object(v, p, ["system", "positiveDirection"]);
  return {
    system: string(f.system, p + ".system"),
    positiveDirection: string(f.positiveDirection, p + ".positiveDirection"),
  };
}
function approach(v: unknown, p: string): Approach {
  const a = object(v, p, ["bothSides", "availableMm", "requiredMm", "basis"]);
  return {
    bothSides: oneOf(a.bothSides, p + ".bothSides", ["unknown", "possible", "impossible"] as const),
    availableMm: nullable(a.availableMm, p + ".availableMm"),
    requiredMm: nullable(a.requiredMm, p + ".requiredMm"),
    basis: nullable(a.basis, p + ".basis"),
  };
}

const formText = [
  "source",
  "system",
  "positive",
  "min",
  "max",
  "start",
  "end",
  "left",
  "right",
  "count",
  "constraint",
  "gridOrigin",
  "gridStep",
  "places",
] as const;
function form(v: unknown, p: string): PlanForm {
  const f = object(v, p, [...formText, "example", "confirmed", "choice", "leftApproach", "rightApproach"]);
  const text = Object.fromEntries(formText.map((k) => [k, string(f[k], p + "." + k)])) as Record<
    (typeof formText)[number],
    string
  >;
  return {
    ...text,
    example: flag(f.example, p + ".example"),
    confirmed: flag(f.confirmed, p + ".confirmed"),
    choice: oneOf(f.choice, p + ".choice", ["free", "fixed", "unknown"] as const),
    leftApproach: approach(f.leftApproach, p + ".leftApproach"),
    rightApproach: approach(f.rightApproach, p + ".rightApproach"),
  };
}

function base(b: Record<string, unknown>, p: string): PlanBase {
  const inputRevision = counter(b.inputRevision, p + ".inputRevision");
  const inputDigest = string(b.inputDigest, p + ".inputDigest");
  const conditionsVersion = string(b.conditionsVersion, p + ".conditionsVersion");
  if (
    inputRevision < 1 ||
    !/^[1-9]\d*$/.test(conditionsVersion) ||
    !Number.isSafeInteger(Number(conditionsVersion))
  )
    fail(p, "Некорректная версия входов или условий планирования.");
  if (!/^[0-9a-f]{64}$/.test(inputDigest)) fail(p + ".inputDigest", "Ожидается SHA-256.");
  return { trialId: id(b.trialId, p + ".trialId"), inputRevision, inputDigest, conditionsVersion };
}
const baseKeys = ["trialId", "inputRevision", "inputDigest", "conditionsVersion"];

function request(v: unknown, p: string): PlanRequest {
  const r = object(
    v,
    p,
    ["base", "passport", "section", "ends", "grid", "desiredCount", "algorithmVersion", "decimalPlaces"],
    ["previousTargets"],
  );
  const a = object(r.passport, p + ".passport", [
    "name",
    "kind",
    "fullTravelMm",
    "travelSource",
    "travelConfirmed",
    "frame",
    "limits",
  ]);
  const lim = a.limits === null ? null : object(a.limits, p + ".passport.limits", ["minMm", "maxMm"]);
  const s = object(r.section, p + ".section", ["startMm", "endMm", "source", "choice", "constraints", "approach"]);
  const ap = object(s.approach, p + ".section.approach", ["left", "right"]);
  const ends = object(r.ends, p + ".ends", ["left", "right"]);
  function target(k: "left" | "right") {
    const path = p + ".ends." + k,
      t = object(ends[k], path, ["rawMm", "basis", "status"]);
    return {
      rawMm: nullable(t.rawMm, path + ".rawMm"),
      basis: nullable(t.basis, path + ".basis"),
      status: oneOf(t.status, path + ".status", ["preliminary", "agreed"] as const),
    };
  }
  const grid = r.grid === null ? null : object(r.grid, p + ".grid", ["originMm", "stepMm", "rounding"]);
  const wanted = r.desiredCount === "recommended" ? r.desiredCount : counter(r.desiredCount, p + ".desiredCount");
  if (wanted !== "recommended" && (wanted < 2 || wanted > maxPositions))
    fail(p + ".desiredCount", "Количество вне диапазона планировщика.");
  const precision = counter(r.decimalPlaces, p + ".decimalPlaces");
  if (precision > 12) fail(p + ".decimalPlaces", "Неподдерживаемая точность планировщика.");
  const result: PlanRequest = {
    base: base(object(r.base, p + ".base", baseKeys), p + ".base"),
    passport: {
      name: string(a.name, p + ".passport.name"),
      kind: oneOf(a.kind, p + ".passport.kind", ["linear"] as const),
      fullTravelMm: nullable(a.fullTravelMm, p + ".passport.fullTravelMm"),
      travelSource: nullable(a.travelSource, p + ".passport.travelSource"),
      travelConfirmed: flag(a.travelConfirmed, p + ".passport.travelConfirmed"),
      frame: frame(a.frame, p + ".passport.frame"),
      limits: lim && {
        minMm: nullable(lim.minMm, p + ".passport.limits.minMm"),
        maxMm: nullable(lim.maxMm, p + ".passport.limits.maxMm"),
      },
    },
    section: {
      startMm: nullable(s.startMm, p + ".section.startMm"),
      endMm: nullable(s.endMm, p + ".section.endMm"),
      source: nullable(s.source, p + ".section.source"),
      choice: oneOf(s.choice, p + ".section.choice", ["fixed", "free", "unknown"] as const),
      constraints: texts(s.constraints, p + ".section.constraints"),
      approach: {
        left: approach(ap.left, p + ".section.approach.left"),
        right: approach(ap.right, p + ".section.approach.right"),
      },
    },
    ends: { left: target("left"), right: target("right") },
    grid: grid && {
      originMm: nullable(grid.originMm, p + ".grid.originMm"),
      stepMm: nullable(grid.stepMm, p + ".grid.stepMm"),
      rounding: oneOf(grid.rounding, p + ".grid.rounding", ["nearest-ties-away-from-origin"] as const),
    },
    desiredCount: wanted,
    decimalPlaces: precision,
    algorithmVersion: oneOf(r.algorithmVersion, p + ".algorithmVersion", [algorithmVersion] as const),
  };
  if (Object.hasOwn(r, "previousTargets")) {
    const path = p + ".previousTargets",
      prior = object(r.previousTargets, path, ["axisName", "frame", "positions"]);
    const seen = new Set<string>();
    const positions = list(prior.positions, path + ".positions").map((item, i) => {
      const addr = path + ".positions[" + i + "]",
        row = object(item, addr, ["positionId", "targetMm"]);
      const positionId = id(row.positionId, addr + ".positionId");
      if (seen.has(positionId)) fail(addr + ".positionId", "Повтор ID исходной позиции.");
      seen.add(positionId);
      return { positionId, targetMm: string(row.targetMm, addr + ".targetMm") };
    });
    result.previousTargets = {
      axisName: string(prior.axisName, path + ".axisName"),
      frame: frame(prior.frame, path + ".frame"),
      positions,
    };
  }
  return result;
}

function review(v: unknown, p: string): Review | undefined {
  if (v === null) return undefined;
  const r = object(v, p, ["proposalVersion", "conditions", "decision", "basis"]);
  return {
    proposalVersion: string(r.proposalVersion, p + ".proposalVersion"),
    conditions: texts(r.conditions, p + ".conditions"),
    decision: oneOf(r.decision, p + ".decision", ["confirmed-listed", "rejected"] as const),
    basis: string(r.basis, p + ".basis"),
  };
}

/** Rebuild derived fields using the same versioned planner that was used at acceptance. */
export async function readProposal(value: unknown, p = "accepted"): Promise<Proposal> {
  const obj = object(value, p, [
    "state",
    "version",
    "request",
    "structure",
    "profile",
    "rules",
    "engineering",
    "review",
    "findings",
    "recommendation",
    "methodStatus",
    "numericalPolicy",
    "sectionLengthMm",
    "targetSpanMm",
    "positions",
    "count",
    "intervalsMm",
    "reversal",
    "pendingConditions",
  ]);
  const req = request(obj.request, p + ".request");
  const positions = list(obj.positions, p + ".positions");
  if (!positions.length || positions.length > maxPositions)
    fail(p + ".positions", "Количество строк принятого плана вне диапазона.");
  const rows: PlanRow[] = positions.map((row, i) => {
    const path = p + ".positions[" + i + "]";
    const r = object(
      row,
      path,
      ["positionId", "rawMm", "origin", "order", "executableMm"],
      ["originalProposalMm"],
    );
    return {
      positionId: id(r.positionId, path + ".positionId"),
      rawMm: string(r.rawMm, path + ".rawMm"),
      origin: oneOf(r.origin, path + ".origin", ["manual", "proposed", "edited-proposal"] as const),
      ...(Object.hasOwn(r, "originalProposalMm") && {
        originalProposalMm: string(r.originalProposalMm, path + ".originalProposalMm"),
      }),
    };
  });
  const expected = await validate(req, rows, review(obj.review, p + ".review"));
  if (expected.state !== "draft" || canonicalSnapshot(expected) !== canonicalSnapshot(obj))
    fail(p, "Содержимое снимка расходится с проверкой применённого плана.");
  return expected;
}

export async function readPlanSession(value: unknown, p = "planning"): Promise<PlanSession> {
  const s = object(value, p, ["form", "serial", "frame"], ["manualForm", "accepted", "receipt"]);
  const serial = counter(s.serial, p + ".serial");
  if (!serial) fail(p + ".serial", "Версия условий начинается с 1.");
  const result: PlanSession = { form: form(s.form, p + ".form"), serial, frame: frame(s.frame, p + ".frame") };
  if (Object.hasOwn(s, "manualForm")) result.manualForm = form(s.manualForm, p + ".manualForm");
  if (Object.hasOwn(s, "receipt")) {
    const path = p + ".receipt",
      r = object(s.receipt, path, [...baseKeys, "proposalVersion"]);
    result.receipt = { ...base(r, path), proposalVersion: string(r.proposalVersion, path + ".proposalVersion") };
  }
  if (Object.hasOwn(s, "accepted")) result.accepted = await readProposal(s.accepted, p + ".accepted");
  return result;
}
