// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { belongsTo, displayName, planLabel, target, TrialShell,
  type LabelRow, type Identity, PassportFocusAttempt } from "../../../../src/web/ux06/shell";
import { Bench, sample } from "./bench";

const head:Identity={trialId:"X",branch:"legacy",version:"head1",generation:"base1"};
const winner:LabelRow={...head,token:"new",label:"Смена А • станок 17"};
const old:LabelRow={...head,token:"old",label:"Прежнее имя"};
it.each([null,old])("R1 · data only uses the current label, opening %j",observed=>{
  expect(planLabel(head,observed,winner,null)).toEqual({kind:"carry",expected:"new",label:winner.label});
  expect(planLabel(head,observed,winner,"Вкладка Б")).toEqual({kind:"conflict"});
});
it.each([{generation:"base2"},{branch:"mode" as const},{version:"head2"},{trialId:"copy"}])(
  "R1 · no cross-binding %j",changed=>{
    const foreign={...head,...changed};
    expect(belongsTo(foreign,winner)).toBe(false);
    expect(displayName(foreign,winner,"резерв")).toBe("резерв");
    expect(planLabel(foreign,old,winner,null)).toEqual({kind:"none"});
  });
it.each([null,{...winner,label:null},{...winner,label:"   "}])("R1 · deletion survives stale writer %j",latest=>{
  expect(planLabel(head,old,latest,null)).toEqual({kind:"none"});
});
it("R1 · an intentional rename keeps CAS, including clearing and tombstones",()=>{
  expect(planLabel(head,winner,winner,"")).toEqual({kind:"rename",expected:"new",label:""});
  const tombstone={...winner,label:null,token:"deleted"};
  expect(planLabel(head,null,tombstone,"Текст").kind).toBe("conflict");
  expect(planLabel(head,tombstone,tombstone,"Б")).toEqual({kind:"rename",expected:"deleted",label:"Б"});
});
it("R1 · new copy or recovery cannot inherit even a matching old name",()=>{
  expect(planLabel(null,winner,winner,null)).toEqual({kind:"none"});
  expect(planLabel(null,winner,winner,"Копия")).toEqual({kind:"rename",expected:null,label:"Копия"});
});
it("R1 · legacy v01 label requires the exact same storage version",()=>{
  const legacy={...winner,generation:undefined};
  expect(displayName(head,legacy,"X")).toBe(winner.label);
  expect(displayName({...head,version:"changed"},legacy,"X")).toBe("X");
});
it.each([["year","20хх"],["speed","-2"],["speed","0"]])("R2 · explicit attempt returns to %s %s, passive changes never move focus",async(id,raw)=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  const host=new Bench();
  host.o.c=sample();host.o.version="12345678abcd";
  host.page=target("T04");
  const rootEl=document.createElement("div");
  document.body.append(rootEl);
  const root=createRoot(rootEl);
  const el=(s:string)=>rootEl.querySelector<HTMLElement>(s)!;
  const mount=()=>act(()=>root.render(<PassportFocusAttempt.Provider value={host.focusAttempt}>
    <TrialShell canReturn={false} port={host.port} active={host.page.tab} focusId={host.page.fieldId??undefined} view={host.o.view}
      onAction={host.action} slots={{T05:null,T06:null,T07:null}}/></PassportFocusAttempt.Provider>));
  const input=()=>el('[data-ux-target="'+id+'"]') as HTMLInputElement;
  const group=()=>el(".s6-groups button:last-child");
  const commit=async(type:"draftField"|"commitField")=>host.send({
    key:host.o.key,stamp:host.stamp,type,payload:{fieldId:id,raw}});
  try {
    await commit("draftField");await commit("commitField");
    const scroll=vi.fn();
    Object.defineProperty(rootEl.ownerDocument.defaultView!.HTMLElement.prototype,"scrollIntoView",{configurable:true,value:scroll});
    for(let round=1;round<=3;round++){
      expect((await host.save()).status).toBe("blocked");
      mount();
      expect(host.focusAttempt).toBe(round);
      expect(document.activeElement).toBe(input());
      expect(input().value).toBe(raw);
      expect(input().closest("details")?.open??true).toBe(true);
      expect(el(".s6-foot small").textContent).toContain("Правки не сохранены");
      expect(el(".s6-foot small").textContent).not.toContain("Сохранено");
      expect(host.message).toContain("12345678");
      expect(scroll).toHaveBeenCalledTimes(round);
      act(()=>{group().focus();group().click();});
      host.refresh();mount();
      expect(document.activeElement).toBe(group());
      expect((await host.save(false)).status).toBe("blocked");
      mount();expect(host.focusAttempt).toBe(round);
      expect(document.activeElement).toBe(group());
      expect(host.o.version).toBe("12345678abcd");
    }
  } finally {
    act(()=>root.unmount());rootEl.remove();
    Reflect.deleteProperty(HTMLElement.prototype,"scrollIntoView");
  }
});
