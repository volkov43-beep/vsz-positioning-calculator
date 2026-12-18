import { snapshotDigest } from "../core/snapshot";
import { Expr } from "../core/expression";
import { assertBudget, checkExternal } from "./budget";
import { assertContext, ensure, freeze, same, text, validDate } from "./context";
import { computeParts } from "./contributions";
import { corrected } from "./correction";
import { output, q, square } from "./numeric";
import { components, formulaVersion, metrics, type Budget, type Estimate, type Evaluation,
  type MetricKey, type Problem, type Profile, type Refusal, type Summary, type UContext } from "./types";

function refuse(status: Refusal, ...reasons: string[]): Estimate {return {status,reasons,missing:[]};}
function missing(problems: Problem[]): Estimate {
  return {status:problems.some(v=>v.review)?"NEEDS_METROLOGIST":"INSUFFICIENT_DATA",
    missing:[...new Set(problems.map(v=>v.field))],reasons:[...new Set(problems.map(v=>v.message))]};
}
function inspect(c: UContext,b: Budget,p: Profile) {
  const {short,shortRange,overFour}=assertContext(c,p);
  assertBudget(b,p);
  const {method:m}=b;
  const single=p.procedure==="long";
  const section=p.procedure==="section";
  let stop:Estimate|undefined;
  if (!same(c,b.context)) stop=refuse("STALE","Бюджет закреплён за другим снимком.");
  else if (c.axisKind==="rotary") stop=refuse("NO_METHOD","Приложение А ограничено линейным позиционированием.");
  else if (c.cycle!=="standard" || p.procedure==="unsupported")
    stop=refuse("NO_METHOD","Для этой процедуры метод не предусмотрен.");
  else if (c.applicability!=="confirmed" || c.extent==="unknown")
    stop=refuse("NEEDS_METROLOGIST","Применимость процедуры не подтверждена.");
  else if (c.repeats.up!==(single?1:5) || c.repeats.down!==c.repeats.up ||
      (section ? short || !shortRange || c.extent!=="agreed-section" : short===single || c.extent!=="full"))
    stop=refuse("NEEDS_METROLOGIST","Профиль, полный ход, участок или число подходов не согласованы.");
  else if (c.edition==="2006" && (single || section || m.choice!=="supplement"))
    stop=refuse("NEEDS_METROLOGIST","Для 2006 допустима только явно обоснованная дополнительная оценка 5+5.");
  else if (c.edition==="2016" && m.choice!=="annex")
    stop=refuse("NEEDS_METROLOGIST","Выберите справочный метод редакции 2016.");
  else if ((section || (single && overFour)) && (!m.sectionConfirmed || !text(m.sectionBasis)))
    stop=refuse("NEEDS_METROLOGIST","Подтвердите отдельное соглашение об участках и применимости метода.");
  else if (!m.confirmed || ![m.document,m.engineer,m.scope].every(text) || !validDate(m.date))
    stop=missing([{field:"method",message:"Укажите документ, дату, область и подтверждение инженера.",review:false}]);
  const parts=!stop ? computeParts(b) : null;
  const problems=stop && stop.status!=="ESTIMATED"
    ? stop.reasons.map(message=>({field:"method",message,review:stop.status==="NEEDS_METROLOGIST"}))
    : parts!.problems;
  const external=b.external.map(e=>checkExternal(c,e));
  return {stop,problems,external,parts};
}
export function validateBudget(c: UContext,b: Budget,p: Profile) {
  const {complete,problems,contributions,external}=calculate(c,b,p);
  return {complete,problems,contributions,external};
}
function calculate(c: UContext,b: Budget,p: Profile): Summary {
  const v=inspect(c,b,p);
  const long=p.procedure==="long";
  const parts=v.parts;
  const V=parts?.V,S=parts?.S;
  const problems=[...v.problems];
  let sValue:number|undefined;
  if (S) try {sValue=output(S);} catch {problems.push({field:"S",message:"S вне диапазона численной политики.",review:true});}
  function estimate(k:MetricKey):Estimate {
    if (v.stop?.status==="STALE") return v.stop;
    if (c.metrics[k]===undefined) return refuse("UNAVAILABLE","В снимке нет этого показателя.");
    if (k==="Bbar") return refuse("NO_METHOD","Для B̄ в приложении А нет отдельной формулы U.");
    if (v.stop || !parts) return v.stop ?? refuse("NO_METHOD","Нет метода.");
    if (long && k==="M") return refuse("NEEDS_METROLOGIST","А.18 · перед Kₚ² напечатан минус. Решение требуется и при Kₚ = 0.");
    const onlyV=k==="B" || k.startsWith("R");
    const deps=onlyV ? ["V" as const] : [...components];
    const required=onlyV ? parts.contributions.V : null;
    if (required?.status==="missing") return missing(required.problems);
    if (!V || (!onlyV && (S===undefined || sValue===undefined))) return missing(problems);
    try {
      const n=output(V);
      let formula:string, substitution:string, value:number;
      if (onlyV) {
        const [f,multiplier]= k==="B" ? (long ? ["А.13",q(2)] : ["А.12",q(9,10)]) :
          k==="R" ? ["А.14",q(11,5)] : ["А.11",q(2)];
        value=output(V.mul(multiplier));
        formula=f+" · "+output(multiplier)+" V"; substitution=output(multiplier)+" × "+n;
      } else {
        const div=long?1:k==="M"?10:5;
        const sum=S!.add(square(V).div(q(div)));
        const a=k.startsWith("A");
        // A.19 uses the directional R term, and the exact square of U(E).
        value=output(Expr.root(a ? sum.add(square(V.mul(q(2)))) : sum));
        formula=a?"А.19 · √(U(E)² + (2V)²)":long?"А.17 · √(S + V²)":k==="M"?"А.16 · √(S + V²/10)":"А.15 · √(S + V²/5)";
        substitution="√("+sValue+" + "+n+"²"+(div===1?"":"/"+div)+(a?" + (2 × "+n+")²":"")+")";
      }
      const sources=[...new Set([b.method.document,...deps.flatMap(d=>parts.contributions[d].sources)])];
      return {status:"ESTIMATED",value,unit:"um",k:2,formula,substitution,components:deps,sources,precision:"RN64",method:formulaVersion};
    } catch {
      const issue={field:k,message:"Не удалось подтвердить точность U("+k+").",review:true};
      problems.push(issue); return missing([issue]);
    }
  }
  const results={} as Summary["metrics"];
  for (const k of metrics) results[k]=estimate(k);
  return {metrics:results,problems,complete:!v.stop && problems.length===0,
    external:v.external,contributions:parts?.contributions ?? {},...(sValue!==undefined?{S:sValue}:{}),
    correction:corrected(c,b,V,!long && !v.stop)};
}

// Inputs are copied before the first await. A late response is never a current result by itself.
export async function evaluateUncertainty(context: UContext,budget: Budget,profile: Profile):Promise<Evaluation> {
  assertContext(context,profile); assertBudget(budget,profile);
  const [c,b,p]=structuredClone([context,budget,profile] as const);
  const summary=calculate(c,b,p);
  const [contextDigest,budgetDigest]=await Promise.all([snapshotDigest(c),snapshotDigest(b)]);
  return freeze({...summary,schema:"vsz-uncertainty-result-1" as const,budget:b,context:c,profile:p,
    budgetRevision:b.budgetRevision,contextDigest,budgetDigest});
}
export function isCurrentUncertainty(result: Evaluation|null,c: UContext,b: Budget,p: Profile): result is Evaluation {
  try {
    return !!result && Object.isFrozen(result) && result.schema==="vsz-uncertainty-result-1" &&
      !Object.values(result.metrics).some(m=>m.status==="STALE") &&
      result.budgetRevision===b.budgetRevision && same(result.context,c) && same(c,b.context) &&
      same(result.profile,p) && same(result.budget,b);
  } catch {return false;}
}
export async function acceptUncertainty(result: Evaluation,live:()=>{context:UContext;budget:Budget;profile:Profile}) {
  const {context,budget,profile}=live();
  ensure(isCurrentUncertainty(result,context,budget,profile),"Результат устарел.");
  const fresh=await evaluateUncertainty(context,budget,profile);
  const now=live();
  ensure(same(fresh,result) && isCurrentUncertainty(fresh,now.context,now.budget,now.profile),"Конфликт версии при подтверждении.");
  return fresh;
}
