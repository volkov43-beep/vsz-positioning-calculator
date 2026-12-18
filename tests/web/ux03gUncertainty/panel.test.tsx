import { renderToStaticMarkup } from "react-dom/server";
import {expect,it} from "vitest";
import {BudgetForm,UncertaintyPanel} from "../../../src/web/ux03gUncertainty";
import { fixture,sample } from "../../../src/web/ux03gUncertainty/fixtures";
import { evaluateUncertainty,editBudget } from "../../../src/uncertainty";
it.each(["short","rotary","multi","long"] as const)("controlled panel · %s",async key=>{
  const {profile,context}=await fixture(key),budget=sample(context,"complete");
  const result=await evaluateUncertainty(context,budget,profile);
  const props={profile,context,budget,result};
  const html=renderToStaticMarkup(<><BudgetForm {...props} onChange={()=>{}}/><UncertaintyPanel {...props}/></>);
  expect(html.match(/data-metric=/g)).toHaveLength(12);
  if (context.axisKind==="rotary") {
    expect(html).not.toContain("мкм");expect(html).toContain("угл. с");
  } else expect(html).toContain(key==="long"?"А.18":"А.19");
  const stale=renderToStaticMarkup(<UncertaintyPanel {...props} budget={editBudget(budget,1,x=>x.setup.basis="other")}/>);
  expect(stale).toContain("устарела");expect(stale).not.toContain("data-metric");
});
