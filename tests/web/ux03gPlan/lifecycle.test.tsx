// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Planner } from "../../../src/web/Planner";
import { focusPlanField } from "../../../src/web/PlanSettings";
import { PlanEdits } from "../../../src/web/ux03gPlan/edits";
import { draft } from "../../../src/web/model";
import { freshSession, type CommitPlan } from "../../../src/web/planModel";

let host:HTMLDivElement, root:Root;
beforeEach(()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("crypto",webcrypto);
  vi.stubGlobal("requestAnimationFrame",(cb:FrameRequestCallback)=>cb(0));
  host=document.createElement("div");
  document.body.append(host);
  root=createRoot(host);
});
afterEach(()=>{
  act(()=>root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function open(n:number,commit:CommitPlan=async()=>"blocked") {
  const req=draft(false), session=freshSession();
  req.inputs.axis.fullTravelMm="1000";
  session.form={...session.form,source:"Стенд",confirmed:true,system:"X",positive:"Вправо",
    start:"10",end:"990",left:"10",right:"990",choice:"free",count:String(n)};
  const edits=new PlanEdits(req.trialId);
  const show=(shown:boolean)=>act(()=>{
    root.render(shown ? <Planner edits={edits} req={req} session={session}
      change={()=>null} commit={commit}/> : null);
  });
  show(true);
  async function click(name:string) {
    const b=[...host.querySelectorAll("button")].find(el=>el.textContent===name);
    expect(b?.disabled).toBe(false);
    await act(async()=>{
      b!.click();
      for (let i=0; i<100 && ["checking","applying"].includes(edits.proposal?.phase ?? ""); i++)
        await new Promise(resolve=>setTimeout(resolve,5));
    });
  }
  return { edits,show,click,reason:()=>edits.reason(req,session) };
}

it.each([25,49])("resets page and focuses the rendered row on replacement of %i positions",async n=>{
  const {click}=open(n);
  await click("Предложить координаты");
  expect(document.activeElement?.id).toBe("plan-row-0");
  await click("К последней");
  expect(document.getElementById("plan-row-"+(n-1))).not.toBeNull();
  await click("Проверить правки");
  expect(document.getElementById("plan-row-"+(n-1))).not.toBeNull();
  await click("Ввести вручную");
  expect(document.activeElement?.id).toBe("plan-row-0");
});
it("routes the travel diagnostic to the first available action",()=>{
  host.innerHTML='<input id="plan-source"><input type="checkbox" id="plan-confirm" disabled>';
  focusPlanField("plan-confirm");
  expect(document.activeElement?.id).toBe("plan-source");
  host.querySelector<HTMLInputElement>("#plan-confirm")!.disabled=false;
  focusPlanField("plan-confirm");
  expect(document.activeElement?.id).toBe("plan-confirm");
});

it.each([true,false])("blocks both orders of sort and blank manual draft, blank first = %s",async first=>{
  const {edits,show,click,reason}=open(5);
  for (const manual of [first,!first]) {
    await click(manual ? "Ввести вручную" : "Предложить координаты");
    expect(reason()).toBeTruthy();
    if (!manual) await click("По возрастанию");
    expect(edits.proposal?.phase).toBe("editing");
    const preview=edits.proposal?.preview;
    if (manual) expect(preview?.rows[1].rawMm).toBe("");
    show(false);
    expect(reason()).toBeTruthy();
    show(true);
    expect(edits.proposal?.preview).toBe(preview);
    await click("Проверить правки");
    expect(reason()).toBeTruthy();
    await click("Отмена");
    expect(reason()).toBe("");
  }
});
it.each(["protected","conflict","blocked"] as const)("keeps the proposal on %s and recovers after cancellation",async outcome=>{
  const {click,reason,edits}=open(5,async()=>outcome);
  await click("Предложить координаты");
  await click("Применить план");
  expect(reason()).toBeTruthy();
  expect(edits.proposal?.preview?.rows).toHaveLength(5);
  await click("Отмена");
  expect(reason()).toBe("");
});

it("an interrupted request cannot silently unlock exchange on navigation",async()=>{
  const {show,edits,reason,click}=open(5);
  act(()=>host.querySelector<HTMLButtonElement>("#plan-propose")!.click());
  show(false);
  expect(edits.proposal?.phase).toBe("interrupted");
  await act(async()=>{ await new Promise(resolve=>setTimeout(resolve,20)); });
  show(true);
  expect(reason()).toContain("прервана");
  await click("Отмена");
  expect(reason()).toBe("");
});
