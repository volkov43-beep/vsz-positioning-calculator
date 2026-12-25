import type { Edition, ModeKind, ModeSpec } from "../../../core/ux03gModes/types";
import type { FormView, TabId } from "../../ux03gData/boundary";
import type { ShellProps } from "../../ux03gUi/CalculatorShell";

export type Branch = "legacy" | "mode";
type Cell = Readonly<{ positionId: string; direction: "down" | "up"; repeat: number }>;
type Point = Readonly<{
  runId: string; metric: string; series: string; positionId: string;
  direction: Cell["direction"] | "both"; repeat: number | null;
}>;
export type Target = Readonly<{ tab: TabId; fieldId: string | null; cell: Cell | null; point: Point | null }>;
export type Issue = Readonly<{ code: string; reason: string; fix: string; target: Target }>;
export type Entry = Readonly<{
  branch: Branch; trialId: string; version: string; label: string; summary: string; unavailableReason: string | null;
}>;
export type Profile = Readonly<{
  branch: Branch; kind: ModeKind; edition: Edition; entry: ModeSpec["entry"] | null;
}>;
export type Message =
  | { type: "open"; payload: Pick<Entry,"branch" | "trialId" | "version"> }
  | { type: "name"; payload: { raw: string } }
  | { type: "go"; payload: { target: Target; back: Target | null } }
  | { type: "requestProfile"; payload: Profile }
  | { type: "draftField" | "commitField"; payload: { fieldId: string; raw: string } }
  | { type: "cancelField"; payload: { fieldId: string } }
  | { type: "moveRow"; payload: { repeaterId: string; rowId: string; beforeId: string | null } }
  | { type: "return" | "save" | "discard" | "run" | "preview" | "legacyReport"; payload: null };
export type Command = Readonly<Message & { key: string; stamp: string }>;
export type Reply = Readonly<{
  status: "applied" | "cancelled" | "blocked" | "stale" | "conflict" | "failed";
  stamp: string; issues: readonly Issue[];
}>;
export type Draft = Readonly<{fieldId: string; raw: string; issue: Issue | null}>;
export type Port = Readonly<{
  branch: Branch; key: string; stamp: string; label: string; busy: boolean;
  plan: "empty" | "proposed" | "accepted" | "saved" | "stale";
  pendingCount: number; drafts: readonly Draft[];
  statuses: FormView["statuses"] & {readonly conformity: FormView["statuses"]["method"]};
  blocks: Readonly<Partial<Record<"save" | "blank" | "compare" | "applyImport" | "run" | "budget" | "preview" | "issue",readonly Issue[]>>>;
  send: (command: Command) => Promise<Reply>;
}>;
export type TrialShellProps = ShellProps & { port: Port };
export function target(tab: TabId, fieldId: string | null = null): Target {
  return { tab, fieldId, cell: null, point: null };
}
export function send(port: Port, action: Message) {
  return port.send({ ...action, key: port.key, stamp: port.stamp });
}
export function go(port: Port, tab: TabId, fieldId: string | null = null, back: Target | null = null) {
  return send(port, { type:"go", payload:{ target:target(tab,fieldId), back } });
}
