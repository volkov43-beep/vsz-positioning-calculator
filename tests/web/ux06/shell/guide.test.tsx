// @vitest-environment jsdom
import { createRoot } from "react-dom/client";
import { act } from "react";
import { expect, it } from "vitest";
import { TrialShell } from "../../../../src/web/ux06/shell";
import { Bench } from "./bench";

it("M03 · empty facts do not remove T03 to T04 and the addressed return",async()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  const owner=new Bench(), el=document.createElement("div");
  document.body.append(el);
  const root=createRoot(el);
  const render=()=>act(()=>root.render(<TrialShell port={owner.port} onAction={owner.action}
    view={{...owner.o.view,facts:[]}} active={owner.page.tab} focusId={owner.page.fieldId ?? undefined}
    canReturn={!!owner.back.length} slots={{T05:null,T06:null,T07:null}}/>));
  const origin='[data-ux-target="topic-2-warmup"]';
  try {
    owner.action({type:"go",tab:"T03"});render();
    act(()=>el.querySelector<HTMLButtonElement>(origin)!.click());render();
    expect(document.activeElement?.getAttribute("data-ux-target")).toBe("warmup");
    act(()=>Array.from(el.querySelectorAll("button")).find(b=>b.textContent.includes("Вернуться к источнику"))!.click());
    render();
    expect(document.activeElement).toBe(el.querySelector(origin));
  } finally {act(()=>root.unmount());el.remove();}
});
