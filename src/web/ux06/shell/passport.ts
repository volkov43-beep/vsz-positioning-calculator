import { recorded } from "../../../storage/protocol";
import { revise } from "../../reportRecord";
import { applyFormCommand, buildFormView, protocolOf, revision } from "../../ux03gData";
import type { FieldView, FormCommand, FormContext, FormView, Outcome } from "../../ux03gData";
import { groupOrder, scalars, tables } from "../../ux03gData/schema";
import { target, type Issue, type Draft, type Port } from "./port";

export function activeFields(view: FormView) {
  return groupOrder.flatMap(group => [
    ...view.fields.filter(f => f.groupId === group),
    ...view.repeaters.filter(t => t.groupId === group).flatMap(t => t.rows.flatMap(r => r.fields)),
  ]).filter(f => f.visible && f.kind !== "link");
}
export function problemAt(id: string, reason: string, fix: string, code = "passport"): Issue {
  return {code, reason, fix, target:target("T04",id)};
}
function fieldIssue(f: FieldView, row = "") {
  const title = row + f.label;
  if (f.id === "year") return problemAt(f.id,title,"Введите четыре цифры, например 2020","F03");
  if (f.id === "speed") return problemAt(f.id,title,"Введите число больше нуля в выбранной единице","F04");
  const unit = f.unit ? " ("+f.unit+")" : "";
  return problemAt(f.id,title,f.error! + unit, f.id === "expansion" || f.id.startsWith("sensors/") ? "F01" : "passport");
}

// Input is a fresh PR-C projection of the candidate. Collapsing a section never changes applicability.
export function checkPassport({view,pending}: {view: FormView; pending: readonly Issue[]}) {
  const errors: Issue[] = [];
  const rows = new Map(view.repeaters.flatMap(t => t.rows.flatMap(r =>
    r.fields.map(f => [f.id, r.label + " · "] as const))));
  const byId = new Map<string,Issue>();
  for (const issue of pending) {
    const id = issue.target.fieldId;
    if (issue.target.tab === "T04" && id && !byId.has(id)) byId.set(id,issue);
  }
  for (const f of activeFields(view)) {
    const problem = byId.get(f.id) ?? (f.error && fieldIssue(f,rows.get(f.id)));
    if (problem) errors.push(problem);
  }
  return {errors, missing:view.missing};
}
export function passportGate(view: FormView, drafts: readonly Draft[]) {
  return checkPassport({view,pending:drafts.map(d => d.issue ??
    problemAt(d.fieldId,"Ввод не завершён","Завершите ввод или отмените правку","pending"))});
}

// This guard is additive to the editor's generation, storage and history checks.
export function livePassport(read: () => {port: Pick<Port,"key"|"stamp"|"drafts">; view: FormView}) {
  const {port:{key,stamp},view:{revision,trialId}} = read();
  return () => {
    const {port,view} = read();
    return key === port.key && stamp === port.stamp && revision === view.revision &&
      trialId === view.trialId && passportGate(view,port.drafts).errors.length === 0;
  };
}

// One instance per opening, owned above the shell. The host changes stamp synchronously on mutation.
export class PassportDrafts {
  private readonly edits = new Map<string,Draft & {original: string; revision: string}>();
  private name: string | null = null;
  constructor(readonly key: string) {}
  get fields(): readonly Draft[] { return Array.from(this.edits.values()); }
  get nameDraft() { return this.name; }
  rename(raw: string | null) { this.name = raw; }
  cancel(id: string) { this.edits.delete(id); }
  edit(view: FormView, fieldId: string, raw: string) {
    const f = activeFields(view).find(x => x.id === fieldId);
    if (!f || f.readOnly) return false;
    const old = this.edits.get(fieldId);
    this.edits.set(fieldId,{fieldId,raw,original:old?.original ?? f.raw,
      revision:old?.revision ?? view.revision,issue:null});
    return true;
  }
  matches(view: FormView, fieldId: string, raw: string) {
    const d = this.edits.get(fieldId);
    const f = activeFields(view).find(x => x.id === fieldId);
    return !!d && !!f && !f.readOnly && d.original === f.raw && d.raw === raw && d.revision === view.revision;
  }
  reject(id: string, issue: Issue) {
    const d = this.edits.get(id);
    if (d) this.edits.set(id,{...d,issue});
  }
  // Call only for own accepted local command, never after external replacement or version conflict.
  advance(previous: FormView, next: FormView) {
    if (previous.trialId !== next.trialId) return;
    for (const [id,d] of this.edits) {
      const f = next.fields.find(f => f.id === id);
      const active = activeFields(next).find(f => f.id === id);
      if (previous.revision === d.revision && (!active || active.raw === d.original) && !f?.readOnly)
        this.edits.set(id,{...d,revision:next.revision});
    }
  }
}

// PR-C enforces the same protections in applyFormCommand, including stale and forged commands.
export function legacyView(c: FormContext): FormView {
  const view = buildFormView(c);
  if (!recorded(c.record,c.request.inputs)) return view;
  function protect(f: FieldView, impact?: string): FieldView {
    return (impact === "correction" || impact === "identity") && f.raw.trim() &&
      !(f.kind === "choice" && f.raw === "unknown") ? {...f,readOnly:true} : f;
  }
  return {...view, fields:view.fields.map(f => protect(f,scalars.find(s => s.key === f.id)?.impact)),
    repeaters:view.repeaters.map(t => ({...t,rows:t.rows.map(r => ({...r,
      fields:r.fields.map(f => protect(f,tables.find(s => s.id === t.id)?.impact))}))}))};
}

type Decision = Extract<Outcome,{state:"confirm"}>;
type Result = Exclude<Outcome,Decision> | {state:"blocked"; issue:Issue} | {state:"cancelled"};
// The owner supplies a synchronous confirmation and a re-read of live state. No reusable permission.
export function checkedEdit(c: FormContext, command: FormCommand,
  ask: (message:string) => boolean, live: () => FormContext | null): Result {
  const edit = {...command.edit};
  let result = applyFormCommand(c,command);
  if (result.state === "confirm") {
    const detail = edit.type === "edit" ? " "+edit.fieldId+" = «"+edit.raw+"»" :
      edit.type === "removeRow" ? " "+edit.repeaterId+" / "+edit.rowId : "";
    if (!ask(result.message+detail)) return {state:"cancelled"};
    const current = live();
    if (!current) return {state:"rejected",code:"stale",message:"Повторите действие для текущей версии."};
    result = result.confirm(current);
    if (result.state === "confirm") return {state:"cancelled"};
  }
  if (result.state === "applied" && edit.type === "edit") {
    const issue = checkPassport({view:buildFormView(result.next),pending:[]}).errors
      .find(i => i.target.fieldId === edit.fieldId);
    if (issue) return {state:"blocked",issue};
  }
  return result;
}

export function moveExtra(c: FormContext, expected: Pick<FormView,"trialId"|"revision">,
  id: string, rowId: string, beforeId: string | null): Outcome {
  if (expected.trialId !== c.request.trialId || expected.revision !== revision(c))
    return {state:"rejected",code:"stale",message:"Сверьте версию испытания."};
  const table = buildFormView(c).repeaters.find(t => t.id === id && t.id.startsWith("custom-"));
  const p = protocolOf(c.record);
  const rows = table ? p.rows[id] ?? [] : [];
  const item = rows.find(r => r.id === rowId);
  const rest = rows.filter(r => r.id !== rowId);
  const index = beforeId === null ? rest.length : rest.findIndex(r => r.id === beforeId);
  if (!item || index < 0 || rest.length !== rows.length - 1)
    return {state:"rejected",code:"invalid",message:"Проверьте строку и место вставки."};
  if (index === rows.indexOf(item)) return {state:"applied",next:c,effect:"none"};
  rest.splice(index,0,item);
  const record = revise({...c.record,protocol:{...p,rows:{...p.rows,[id]:rest}}},"description");
  return {state:"applied",effect:"description",next:{...c,record,snapshot:null,
    save:{state:"dirty",dirty:true,savedAt:c.save?.savedAt ?? null}}};
}
