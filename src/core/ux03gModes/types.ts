import type { AxisField, Extremum, Source } from "../aggregate";
import type { Series, Branch } from "../contracts";

export type Edition = "2006" | "2016";
export type ModeKind = "linear-short" | "linear-long" | "linear-section" |
  "rotary-short" | "rotary-multi" | "rotary-section";
export type Unit = "mm" | "deg" | "um" | "arcsec";

export interface ModeSpec {
  passportDigest?: string;
  kind: ModeKind;
  edition: Edition;
  axisName: string;
  fullTravel: string;
  unlimited: boolean;
  travelSource: string;
  rangeStart: string;
  rangeEnd: string;
  frame: string;
  positive: string;
  unwrapped: boolean;
  entry: "deviation" | "achieved";
  sourceUnit: Unit;
  cycle: "standard" | "stepped" | "other";
  sequence: string;
  conditions: string;
  directions: "both" | "up" | "down";
  repeats: number;
  method: "sample" | "range";
  purpose: "acceptance" | "periodic" | "research";
  agreement: string;
  placement: string;
  remainder: string;
  decisionBy: string;
  decisionDate: string;
  grid: string;
  gridOrigin: string;
  nominalStart: string;
  pitch: string;
  count: number;
  targets: string;
  choice: "free" | "fixed";
  constraint: string;
  period: "known" | "unknown" | "unspecified";
  tau: string;
  periodSource: string;
  correction: "none" | "table" | "unknown";
  correctionPoints: string;
  correctionVersion: string;
  correctionSource: string;
  segments: string;
  principal: "required" | "possible" | "limited";
  principalReason: string;
  reverseLow: string;
  reverseHigh: string;
  clearance: string;
  reachEvidence: string;
}

export interface ModeTarget {
  positionId: string;
  raw: string;
  target: string;
  turn: number;
  offset: string;
}
export interface ModePlan {
  spec: ModeSpec;
  profileId: string;
  profileVersion: string;
  axisKind: "linear" | "rotary";
  targetUnit: "mm" | "deg";
  deviationUnit: "um" | "arcsec";
  extent: "full" | "agreed-section";
  rangeStart: string;
  rangeEnd: string;
  fullTravel: string;
  n: number;
  positions: ModeTarget[];
  warnings: string[];
  blockers: string[];
  notes: string[];
}
export interface ModeRow {
  positionId: string;
  down: string[];
  up: string[];
}
export interface ModeBinding {
  trialId: string;
  inputRevision: number;
  recordRevision: number;
  basisRevision: number;
  planDigest: string;
  plan: ModePlan;
}
export type ModeSeries = Pick<Series<number>, "mean"> & Partial<Series<number>>;
export interface ModePosition {
  positionId: string;
  up: ModeSeries;
  down: ModeSeries;
  meanBoth: number;
  reversal: number;
  repeatabilityBoth?: number;
  crossCandidate?: number;
  activeCandidates?: Branch[];
}
export interface ModeMath {
  metrics: Partial<Record<AxisField, number>>;
  positions: ModePosition[];
  extrema: Partial<Record<Extremum, Source[]>>;
  changedObservations: number;
  changedAxisFields: AxisField[];
}
