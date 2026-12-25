import type { ReactNode } from "react";
import type { ModeKind, Edition, ModeSpec, ModeMath } from "../../../core/ux03gModes/types";
import type { ReportSnapshot } from "../../../reporting/snapshot";
import type { ModeTrial } from "../../../storage/modeTrial";
import type { TabId } from "../../ux03gData/boundary";
import type { PanelProps } from "../../ux03gResults/data";

type Branch = "legacy" | "mode";
export type Direction = "up" | "down";
export type Cell = { positionId: string; direction: Direction; repeat: number };
export type Point = {
  runId: string; metric: string; series: string; positionId: string;
  direction: Direction | "both"; repeat: number | null;
};
export type Target = { tab: TabId; fieldId: string | null; cell: Cell | null; point: Point | null };
export type Issue = { code: string; reason: string; fix: string; target: Target };
type Field = { fieldId: string; raw: string };
export type Command = { key: string; stamp: string } & (
  | { type: "open"; payload: { branch: Branch; trialId: string; version: string } }
  | { type: "name"; payload: { raw: string } }
  | { type: "go"; payload: { target: Target; back: Target | null } }
  | { type: "requestProfile"; payload: { branch: Branch; kind: ModeKind; edition: Edition; entry: ModeSpec["entry"] | null } }
  | { type: "draftField" | "commitField"; payload: Field }
  | { type: "moveRow"; payload: { repeaterId: string; rowId: string; beforeId: string | null } }
  | { type: "cancelField"; payload: { fieldId: string } }
  | { type: "return" | "save" | "discard" | "run" | "preview" | "legacyReport"; payload: null }
);
export type Reply = {
  status: "applied" | "cancelled" | "blocked" | "stale" | "conflict" | "failed";
  stamp: string; issues: readonly Issue[];
};
export type Port = {
  branch: Branch; key: string; stamp: string; label: string; busy: boolean;
  plan: "empty" | "proposed" | "accepted" | "saved" | "stale"; pendingCount: number;
  drafts: readonly (Field & { issue: Issue | null })[];
  statuses: Record<"calculation" | "method" | "uncertainty" | "document" | "conformity",
    { label: string; reasons: readonly string[] }>;
  blocks: Partial<Record<"save" | "blank" | "compare" | "applyImport" | "run" | "budget" | "preview" | "issue", readonly Issue[]>>;
  send: (command: Command) => Promise<Reply>;
};
export type Source =
  | ({ kind: "legacy"; snapshot: ReportSnapshot } & Pick<PanelProps, "selected" | "select">)
  | { kind: "mode"; trial: ModeTrial; math: ModeMath; runId: string };
export type ResultsProps = {
  port: Port; source: Source | null; selection: Point | null;
  assessment: ReactNode; history: ReactNode; legacyReport: ReactNode;
};
export type BudgetProps = { port: Port; form: ReactNode; field: string | null };
export const target = (tab: TabId, fieldId: string | null = null, cell: Cell | null = null,
  point: Point | null = null): Target => ({ tab, fieldId, cell, point });
