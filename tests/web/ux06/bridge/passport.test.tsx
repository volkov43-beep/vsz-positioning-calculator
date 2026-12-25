// @vitest-environment jsdom
import { act } from "react";
import { expect, it, vi } from "vitest";

it("R03 · the actual shell commits a choice, hides dependent fields and validates them again",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("matchMedia",()=>({matches:false,addEventListener(){},removeEventListener(){}}));
  vi.stubGlobal("scrollTo",()=>{});
  document.body.innerHTML='<div id="root"></div>';
  await act(async()=>{await import("../../../../src/web/main");});
  const get=(id:string)=>document.querySelector<HTMLInputElement>('[data-ux-target="'+id+'"]');
  const button=(name:string)=>Array.from(document.querySelectorAll("button")).find(b=>b.textContent===name)!;
  act(()=>document.querySelector<HTMLButtonElement>('[data-tab="T04"]')!.click());
  act(()=>button("Среда").click());
  const humidity=(raw:string)=>act(()=>{
    const x=document.querySelector<HTMLSelectElement>('[data-ux-target="humidity"]')!;
    x.value=raw;x.dispatchEvent(new Event("change",{bubbles:true}));
  });
  expect(get("humidityEnd")).toBeNull();
  humidity("yes");
  for (const [id,raw] of [["humidityStart","50"],["humidityEnd","101"]]) {
    const x=get(id)!;
    act(()=>{x.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(x,raw);
      x.dispatchEvent(new InputEvent("input",{bubbles:true}));});
    act(()=>x.blur());
  }
  expect(get("humidityEnd")?.getAttribute("aria-invalid")).toBe("true");
  humidity("no");
  expect(get("humidityEnd")).toBeNull();
  expect(document.body.textContent).toContain("В памяти остались правки скрытых полей");
  humidity("yes");
  expect(get("humidityEnd")?.value).toBe("101");
  expect(get("humidityStart")?.value).toBe("50");
  act(()=>button("Станок").click());
  act(()=>button("Сохранить").click());
  expect(document.activeElement).toBe(get("humidityEnd"));
  vi.unstubAllGlobals();
});
