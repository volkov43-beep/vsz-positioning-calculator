import { useState } from "react";
import { propose, type Proposal } from "../../../planning";
import { draft } from "../../model";
import { activeTrial, freshSession, planRequest } from "../../planModel";
import { Targets } from "../../ux03gPlan/Overview";

// Deliberately no editor, storage or commit callback in this illustration.
export function Teaching() {
  const [plan,show]=useState<Proposal>();
  const [failed,fail]=useState(false);
  async function generate(count:string) {
    const request=draft(false), local=freshSession();
    request.inputs.axis.fullTravelMm="2000";
    const form={...local.form,source:"Учебные данные",confirmed:true,system:"Учебная X",positive:"Вправо",
      start:"10",end:"1990",left:"10",right:"1990",min:"0",max:"2000",gridOrigin:"0",gridStep:"0.01",
      choice:"free" as const,count};
    try {
      const result=await propose(await planRequest(activeTrial(request,local),form));
      if (result.state!=="draft") throw Error();
      show(result); fail(false);
    } catch { fail(true); }
  }
  return <details className="plan-fold">
    <summary>Учебный пример · 2 000 мм</summary>
    <p>Синтетическая ось X, цели от 10 до 1 990 мм. Текущая запись не меняется. Полный ход в примере директора неизвестен.</p>
    <button onClick={()=>void generate("")}>Минимум · 10</button>{" "}
    <button onClick={()=>void generate("11")}>Показать 11 целей</button>
    {plan && <><p>{plan.count} целей · {plan.count*10} отсчётов</p><Targets plan={plan} list/></>}
    {failed && <p role="alert">Проверьте доступность Web Crypto и повторите.</p>}
  </details>;
}
