import { useLayoutEffect, useRef, useState } from "react";
import type { BudgetProps } from "./contract";
import { usePort, Issues } from "./navigation";
import { AssessmentView } from "./projection";

export function BudgetPane({port, form, field}: BudgetProps) {
  const root = useRef<HTMLDivElement>(null);
  const [missing, flag] = useState(false);
  const {go, send, notice} = usePort(port);
  const requested=field?.replace(/^u\//,"");
  useLayoutEffect(() => {
    flag(false);
    if (!requested || !root.current) return;
    const parent = root.current;
    let frame:number|undefined;
    function focus() {
      const input=requested==="external"
        ? parent.querySelector<HTMLElement>('[data-group="external"] > summary')
        : parent.querySelector<HTMLElement>("[data-u-focus] :is(input,select,textarea)") ??
          (requested==="method" ? parent.querySelector<HTMLElement>("[data-u=proof]") : null);
      if (!input || input.matches(":disabled")) {
        flag(true);
        parent.focus();
        return !!parent.querySelector(".u-form, [data-u=proof]");
      }
      flag(false);
      for (let el=input.parentElement; el && el!==parent; el=el.parentElement)
        if (el instanceof HTMLDetailsElement) el.open=true;
      function reveal(node:HTMLElement) {
        node.focus({preventScroll:true});
        node.scrollIntoView?.({block:"center"});
      }
      reveal(input);
      // A deferred generic focus from the PR-C hook must not replace the
      // explicit address. Never steal focus back from a user-edited field.
      frame=requestAnimationFrame(()=>{
        if (input.isConnected && parent.contains(document.activeElement) &&
          document.activeElement?.matches("[data-u-section=budget]")) reveal(input);
      });
      return true;
    }
    const observer=new MutationObserver(()=>{if(focus())observer.disconnect();});
    if (!focus()) observer.observe(parent,{childList:true,subtree:true});
    return ()=>{
      observer.disconnect();
      if(frame!==undefined)cancelAnimationFrame(frame);
    };
  }, [requested,port.key,!!form]);
  return <div className="vsz06-results" ref={root} tabIndex={-1} aria-label="Бюджет неопределённости">
    {notice}
    {field && <button type="button" onClick={() => send("return")}>← К оценке U в разделе 7</button>}
    {missing && <p role="status">{requested==="V" ?
      "Поле серии недоступно или причина неоднозначна. Сверьте источник, серию и E_VE в группе 04." :
      "Поле недоступно или адрес относится к нескольким значениям. Проверьте выбранный метод и активные поля бюджета."}
      {" "}Вернитесь в раздел 7 для повторной оценки.</p>}
    <Issues items={port.blocks.budget ?? []} go={go} />
    <AssessmentView.Provider value={{requested}}>{form ?? <p>Форма недоступна. {port.statuses.uncertainty.reasons.join(" ")}</p>}</AssessmentView.Provider>
  </div>;
}
