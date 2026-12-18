export type MetricKey = "A" | "A_up" | "A_down" | "E" | "E_up" | "E_down" | "M" | "R" | "R_up" | "R_down" | "B" | "Bbar";
export type AxisKind = "linear" | "rotary";
export type Cycle = "standard" | "stepped" | "other";
export type UContext = Readonly<{
  schema: "vsz-uncertainty-context-1";
  trialId: string; runId: string; inputRevision: number; inputDigest: string;
  recordRevision: string; basisRevision: string; // строковое каноническое представление фактических версий
  profileId: string; profileVersion: string; numericalPolicyVersion: string;
  edition: "2006" | "2016"; axisKind: AxisKind; axisName: string;
  targetUnit: "mm" | "deg"; deviationUnit: "um" | "arcsec";
  fullTravel: string; // исходная или точная нормализованная десятичная строка в targetUnit
  extent: "full" | "agreed-section" | "unknown";
  rangeStart: string; rangeEnd: string; // точные команды в targetUnit, развёрнутые для вращения
  cycle: Cycle; repeats: Readonly<{up: number; down: number}>;
  applicability: "confirmed" | "unconfirmed" | "outOfScope";
  metrics: Readonly<Partial<Record<MetricKey, string>>>;
  series?: readonly Readonly<{positionId: string; upSd?: string; downSd?: string; reversal?: string}>[];
}>;

export const metrics: readonly MetricKey[] = ["A","A_up","A_down","E","E_up","E_down","M","R","R_up","R_down","B","Bbar"];
export const formulaVersion = "gost-iso-230-2-2016-annex-a/1" as const;
export type Profile = Pick<UContext, "profileId"|"profileVersion"|"numericalPolicyVersion"|"edition"|"axisKind"|"cycle">
  & { procedure: "short"|"long"|"section"|"unsupported" };
export const deviceUnit = "мкм/(м·°C)";
export const inputs = {
  L: ["Длина измерения L", "м"], q: ["Выверка q за длину L", "мм"],
  cal: ["Данные прибора", "мкм/м"],
  tempM: ["Температура станка", "°C"], alphaM: ["α станка", deviceUnit],
  rtM: ["Диапазон Rθ станка", "°C"], raM: ["Диапазон Rα станка", deviceUnit],
  tempP: ["Температура прибора", "°C"], alphaP: ["α прибора", deviceUnit],
  rtP: ["Диапазон Rθ прибора", "°C"], raP: ["Диапазон Rα прибора", deviceUnit],
  eve: ["Диапазон среды E_VE", "мкм"],
} as const;
export type Field = keyof typeof inputs;
export type Reading = {
  state: "known"|"unknown"|"excluded";
  raw: string; normalized: string | null; unit: string;
  kind: "value"|"half"|"full"|"unspecified";
  sourceId: string; basis: string;
};
export type Method = {
  choice: "none"|"annex"|"supplement";
  document: string; date: string; scope: string; engineer: string; confirmed: boolean;
  sectionBasis: string; sectionConfirmed: boolean;
};
export type External = {
  metric: MetricKey; raw: string; k: string; unit: UContext["deviationUnit"];
  method: string; document: string; scope: string; author: string; date: string;
  context: UContext;
};
export type Budget = {
  schema: "vsz-uncertainty-budget-1"; sourceId: string; budgetRevision: number;
  methodVersion: typeof formulaVersion; context: UContext;
  method: Method; history: { revision: number; version: typeof formulaVersion; method: Method }[];
  readings: Record<Field,Reading>;
  calibration: {
    branch: "unknown"|"absolute"|"specific"|"manufacturer"|"ambiguous";
    k: string; certificate: "yes"|"no"|"unknown"; date: string; scope: string;
  };
  setup: { within10: boolean; basis: string; resolutionChecked: boolean };
  thermal: {
    mode: "unknown"|"automatic"|"mathematical"|"none"|"duplicate";
    correction: string; trace: string; machineSeries: string; deviceSeries: string;
    Tp: "unknown"|"separate"|"inD"|"matched"; Kp: "unknown"|"separate"|"inD";
    tpBasis: string; kpBasis: string;
  };
  environment: {
    mode: "unknown"|"series"|"document"|"working"|"temperature";
    samples: string; layout: string; minutes: string; confirmed: boolean;
  };
  correction: { requested: boolean; basis: string };
  external: External[];
};
export type Component = "D"|"Q"|"Tm"|"Tp"|"Km"|"Kp"|"V";
export const components: Component[] = ["D","Q","Tm","Tp","Km","Kp","V"];
export type Problem = { field: string; message: string; review: boolean };
export type Contribution = { formula: string; sources: string[] } & (
  | { status: "known"; signed: number; magnitude: number; substitution: string; unit: "um"; k: 2 }
  | { status: "excluded"; basis: string }
  | { status: "missing"; problems: Problem[] });
export type Refusal = "INSUFFICIENT_DATA"|"NEEDS_METROLOGIST"|"NO_METHOD"|"UNAVAILABLE"|"STALE";
export type Estimate =
  | { status: "ESTIMATED"; value: number; unit: "um"; k: 2; formula: string; components: Component[];
      substitution: string; sources: string[]; precision: "RN64"; method: typeof formulaVersion }
  | { status: Refusal; reasons: string[]; missing: string[] };
export type CorrectedRow = {
  positionId: string; upSd: string; downSd: string; reversal: string;
  up: number; down: number; rUp: number; rDown: number; cross: number; both: number;
};
export type Correction =
  | { status: "OFF" }
  | { status: "BLOCKED"; reasons: string[] }
  | { status: "CORRECTED"; rows: CorrectedRow[]; R_up: number; R_down: number; R: number };
export type Summary = {
  metrics: Record<MetricKey, Estimate>; contributions: Partial<Record<Component, Contribution>>;
  problems: Problem[]; complete: boolean; correction: Correction; S?: number;
  external: { record: External; valid: boolean; reasons: string[] }[];
};
export type Evaluation = Readonly<Summary & {
  schema: "vsz-uncertainty-result-1"; budget: Budget; budgetDigest: string;
  contextDigest: string; budgetRevision: number; profile: Profile; context: UContext;
}>;
