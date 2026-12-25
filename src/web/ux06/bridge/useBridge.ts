import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { passportGate, problemAt } from "../shell/passport";
import { target, type Issue, type Profile, type Target, type Entry } from "../shell/port";
import type { Port, Command, Reply } from "../measure/contract";
import type { TabId, FormView } from "../../ux03gData";
import { Opening } from "./record";

type Options = {
  session:Opening; view:FormView; tab:TabId; busy:boolean; token:string; plan:Port["plan"];
  pending:number; planReason?:string; planField?:string; run?:string; issue?:string;
  go:(tab:TabId,field?:string)=>void; notify:(s:string)=>void;
  save:()=>Promise<boolean|null>; open:(entry:Pick<Entry,"branch"|"trialId"|"version">)=>void;
  verify:()=>Promise<void>; profile:(p:Profile)=>void; calculate:()=>void;
  field:(id:string,raw:string)=>Issue|null;
  move?:(id:string,row:string,before:string|null)=>void;
  dismiss:()=>void; change?:()=>void;
};
export function useBridge(o:Options) {
  const {session:s,view,plan}=o;
  const revision=useSyncExternalStore(s.subscribe,s.state);
  const drafts=s.drafts, passport=passportGate(view,drafts.fields).errors;
  const [focusAttempt,focus]=useState(0);
  const [route,setRoute]=useState<{key:string;to:Target;stack:Target[]}|null>(null);
  const current=route?.key===s.key && route.to.tab===o.tab ? route : null;
  const back=current?.stack??[];
  const field=current?.to.fieldId;
  const stamp=JSON.stringify([s.key,revision,o.token,view.revision,o.run,plan]);
  const latest=useRef(stamp);
  useLayoutEffect(()=>{latest.current=stamp;},[stamp]);
  const live=()=>s.active && revision===s.state() && stamp===latest.current;
  const action=(reason:string,tab:TabId,id:string|null=null):Issue=>({
    code:tab,reason,fix:tab==="T05"?"Проверить план":tab==="T04"?"К сведениям":"К измерениям",target:target(tab,id)
  });
  const errors=o.planReason ? [...passport,action(o.planReason,"T05",o.planField)] : passport;
  const exchange=errors.length || plan==="saved" ? errors : [action(plan==="accepted" ?
    "Сохраните испытание перед обменом." : "Для обмена примите и сохраните план.","T05")];
  function visit(to:Target,stack:Target[]) {
    if (to.point && to.point.runId!==o.run) {
      setRoute(null); o.go("T07"); o.notify("Исходный запуск изменился. Для нового графика пересчитайте ось."); return;
    }
    setRoute({key:s.key,to,stack});
    o.go(to.tab,to.fieldId?.startsWith("u/") ? undefined : to.fieldId??undefined);
    if (to.tab==="T04") focus(n=>n+1);
  }
  function refuse() {
    const error=errors[0];
    if (!error) return false;
    o.dismiss(); visit(error.target,[]);
    o.notify(error.reason+". "+error.fix+". Правки не сохранены.");
    return true;
  }
  useLayoutEffect(()=>{
    // Child focus runs before the shell focuses its panel. Restore only the
    // selected series of the verified source after the panel has mounted.
    const point=current?.to.point;
    if (point && point.runId===o.run && o.tab==="T07") {
      const marker=document.querySelector<SVGElement>('.v6-chart [data-series] [aria-pressed="true"]');
      if (marker?.parentElement?.dataset.series===point.series) {
        marker.focus({preventScroll:true}); marker.scrollIntoView({block:"nearest",inline:"nearest"});
      }
    }
    if (!field) return;
    if (o.tab==="T04" && (field.startsWith("u/") || field==="budget")) {
      const summary=document.querySelector<HTMLElement>('[data-ux-target="budget"]');
      const details=summary?.closest("details");
      if (details) details.open=true;
      if (field==="budget") summary?.focus();
      else {
        const mapped=details?.querySelector<HTMLElement>(field==="u/external" ? '[data-group="external"] > summary' :
          '[data-u-focus] :is(input,select,textarea)');
        if (mapped) {mapped.focus();mapped.scrollIntoView({block:"center"});}
      }
    }
    if (o.tab==="T07" && (field==="uncertainty" || field==="document")) {
      const el=document.querySelector<HTMLElement>('[data-area="'+field+'"]');
      if (el instanceof HTMLDetailsElement) el.open=true;
      el?.focus(); el?.scrollIntoView({block:"start"});
    }
  },[field,route,o.tab,o.run]);
  function change() { s.tick(); o.change?.(); }
  function resetName() { drafts.rename(null); s.retry=undefined; s.warning=""; change(); }
  async function send(c:Command):Promise<Reply> {
    const reply=(status:Reply["status"]="applied",issues:Issue[]=[]):Reply=>({status,issues,stamp});
    if (!live() || c.key!==s.key || c.stamp!==stamp) return reply("stale");
    try {
      if (c.type==="go") {
        visit(c.payload.target,c.payload.back?[...back,c.payload.back]:[]);
        return reply();
      }
      if (c.type==="return") {
        const source=back.at(-1);
        if (!source) return reply("stale");
        visit(source,back.slice(0,-1)); return reply();
      }
      if (o.busy) return reply("blocked");
      switch(c.type) {
        case "name": drafts.rename(c.payload.raw); change(); break;
        case "discard":
          if (!window.confirm("Отменить незавершённый ввод имени и полей паспорта? Принятые изменения остаются в памяти.")) return reply("cancelled");
          if (s.retry) await s.discardPending();
          for (const f of drafts.fields) drafts.cancel(f.fieldId);
          resetName(); break;
        case "draftField":
          if (!drafts.edit(view,c.payload.fieldId,c.payload.raw)) return reply("blocked");
          change(); break;
        case "commitField": {
          const {fieldId,raw}=c.payload;
          if (!drafts.matches(view,fieldId,raw)) return reply("stale");
          const issue=o.field(fieldId,raw);
          if (issue) { drafts.reject(fieldId,issue); change(); return reply("blocked",[issue]); }
          drafts.cancel(fieldId); change(); break;
        }
        case "moveRow": o.move?.(c.payload.repeaterId,c.payload.rowId,c.payload.beforeId); break;
        case "cancelField": drafts.cancel(c.payload.fieldId); change(); break;
        case "save": {
          if (refuse()) return reply("blocked",errors);
          const ok=await o.save();
          return reply(ok?"applied":ok===null?"cancelled":"failed");
        }
        case "requestProfile":
          if (!window.confirm("Открыть отдельное испытание по выбранной программе "+c.payload.edition+"?")) return reply("cancelled");
          o.profile(c.payload); break;
        case "open": o.open(c.payload); break;
        case "run": if (refuse()) return reply("blocked",errors); o.calculate(); break;
        case "preview": case "legacyReport":
          if (errors.length || !o.run) return reply("blocked",errors);
          await o.verify();
          if (!live()) return reply("stale");
      }
      return reply();
    } catch(e) {
      const msg=e instanceof Error?e.message:"Операция не завершена.";
      o.notify(msg);
      return reply("failed",[problemAt("title",msg,"Проверьте запись")]);
    }
  }
  const port:Port={branch:s.branch,key:s.key,stamp,send,plan,busy:o.busy,
    label:s.label||view.title||"Новое испытание",pendingCount:o.pending+Number(drafts.nameDraft!==null),
    drafts:drafts.fields,statuses:{...view.statuses,conformity:{label:"Не установлено",reasons:["Решение принимает специалист."]}},
    blocks:{save:errors,blank:exchange,compare:exchange,applyImport:exchange,run:errors,
      preview:errors,issue:o.issue?[...errors,action(o.issue,"T04")]:errors,
      budget:o.run?[]:[action("Для бюджета нужен актуальный расчёт.","T06")]}};
  return {port,focusAttempt,refuse,resetName,live,visit,clear:()=>setRoute(null),back:back.length>0,
    cell:current?.to.cell??null,point:current?.to.point??null,budget:field?.startsWith("u/")?field:null};
}
