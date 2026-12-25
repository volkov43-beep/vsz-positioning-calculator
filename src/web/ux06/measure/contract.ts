import type { Edition, ModeKind, ModeSpec } from "../../../core/ux03gModes/types";
import type { TabId } from "../../ux03gData";

type Branch = "legacy" | "mode";
export type Cell = {positionId:string; direction:"down"|"up"; repeat:number};
export type Point = {runId:string; metric:string; series:string; positionId:string;
  direction:Cell["direction"]|"both"; repeat:number|null};
export type Target = {tab:TabId; fieldId:string|null; cell:Cell|null; point:Point|null};
export type Issue = {code:string; reason:string; fix:string; target:Target};
type Action =
  | {type:"open"; payload:{branch:Branch; trialId:string; version:string}}
  | {type:"name"; payload:{raw:string}}
  | {type:"go"; payload:{target:Target; back:Target|null}}
  | {type:"requestProfile"; payload:{branch:Branch; kind:ModeKind; edition:Edition; entry:ModeSpec["entry"]|null}}
  | {type:"draftField"|"commitField"; payload:{fieldId:string; raw:string}}
  | {type:"moveRow"; payload:{repeaterId:string; rowId:string; beforeId:string|null}}
  | {type:"cancelField"; payload:{fieldId:string}}
  | {type:"return"|"save"|"discard"|"run"|"preview"|"legacyReport"; payload:null};
export type Command = {key:string; stamp:string} & Action;
export type Reply = {status:"applied"|"cancelled"|"blocked"|"stale"|"conflict"|"failed"; stamp:string; issues:Issue[]};
type Operation = "save"|"blank"|"compare"|"applyImport"|"run"|"budget"|"preview"|"issue";
export type Port = Readonly<{
  branch:Branch; key:string; stamp:string; label:string; busy:boolean;
  plan:"empty"|"proposed"|"accepted"|"saved"|"stale"; pendingCount:number;
  drafts:readonly {fieldId:string;raw:string;issue:Issue|null}[];
  statuses:Readonly<Record<"calculation"|"method"|"uncertainty"|"document"|"conformity",
    {label:string; reasons:readonly string[]}>>;
  blocks:Readonly<Partial<Record<Operation,readonly Issue[]>>>;
  send:(message:Command)=>Promise<Reply>;
}>;

export function blockedBy(port:Port|undefined, operation:Operation) {
  if (!port) return "";
  const first = port.blocks[operation]?.[0];
  if (first) return first.reason+" "+first.fix;
  if (operation==="blank" || operation==="compare" || operation==="applyImport") {
    if (port.pendingCount) return "Завершите правки или отмените их перед обменом.";
    if (port.plan!=="saved") return "Проверьте, примите и сохраните текущий план.";
  }
  return "";
}
export const destination = (tab:TabId):Target => ({tab,fieldId:null,cell:null,point:null});
export function go(port:Port,target:Target) {
  return port.send({key:port.key,stamp:port.stamp,type:"go",payload:{target,back:null}});
}
