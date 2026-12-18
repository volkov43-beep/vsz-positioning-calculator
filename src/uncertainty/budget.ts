import { canonicalSnapshot, snapshotDigest } from "../core/snapshot";
import { assertContext, ensure, freeze, same, text, validDate } from "./context";
import { decimal, normalized } from "./numeric";
import { formulaVersion, inputs, metrics, type Budget, type External, type Field, type Method,
  type Profile, type Reading, type UContext } from "./types";

export function blankBudget(context: UContext, sourceId: string): Budget {
  ensure(text(sourceId),"Требуется идентификатор источника бюджета.");
  const readings = {} as Budget["readings"];
  for (const key of Object.keys(inputs) as Field[]) readings[key] = {
    state:"unknown", raw:"", normalized:null, unit: key==="cal" ? "" : inputs[key][1],
    kind:"unspecified", sourceId:"", basis:"",
  };
  return {
    schema:"vsz-uncertainty-budget-1", sourceId, budgetRevision:0, methodVersion:formulaVersion,
    context:structuredClone(context), readings,
    method:{choice:"none", document:"", date:"", scope:"", engineer:"", confirmed:false, sectionBasis:"", sectionConfirmed:false},
    history:[], calibration:{branch:"unknown", k:"", certificate:"unknown", date:"", scope:""},
    setup:{within10:false, basis:"", resolutionChecked:false},
    thermal:{mode:"unknown", correction:"", trace:"", machineSeries:"", deviceSeries:"",
      Tp:"unknown", Kp:"unknown", tpBasis:"", kpBasis:""},
    environment:{mode:"unknown", samples:"", layout:"", minutes:"", confirmed:false},
    correction:{requested:false,basis:""}, external:[],
  };
}
export function reading(raw: string,unit: string,kind: Reading["kind"],sourceId: string,basis: string): Reading {
  return {raw, normalized:normalized(raw), unit, kind, sourceId, basis, state:"known"};
}
export function editBudget(old: Budget, expectedRevision: number, change: (draft: Budget)=>void): Budget {
  ensure(expectedRevision===old.budgetRevision && Number.isSafeInteger(expectedRevision+1),"Конфликт версии бюджета.");
  const draft=structuredClone(old);
  change(draft);
  ensure(same(draft.context,old.context) && draft.sourceId===old.sourceId && same(draft.history,old.history)
    && draft.methodVersion===old.methodVersion && draft.schema===old.schema,"Смена привязки или истории запрещена.");
  draft.budgetRevision=expectedRevision+1;
  if (!same(old.method,draft.method)) draft.history.push({
    revision:draft.budgetRevision, version:formulaVersion, method:structuredClone(draft.method),
  });
  return draft;
}
export function externalBlank(c: UContext, metric: External["metric"]): External {
  return {context:structuredClone(c),metric,method:"",document:"",author:"",scope:"",date:"",raw:"",unit:c.deviationUnit,k:""};
}
export function checkExternal(c: UContext, e: External) {
  const reasons:string[]=[];
  if (!same(c,e.context)) reasons.push("Внешняя оценка относится к другому снимку.");
  if (!metrics.includes(e.metric) || c.metrics[e.metric]===undefined) reasons.push("Показатель недоступен.");
  if (c.deviationUnit!==e.unit) reasons.push("Неверная единица внешней оценки.");
  if (![e.method,e.document,e.author,e.scope].every(text) || !validDate(e.date)) reasons.push("Укажите метод, документ, дату, область и исполнителя.");
  try { if (decimal(e.raw).n<0n || decimal(e.k).n<=0n) throw Error(); }
  catch { reasons.push("Требуются U ≥ 0 и k > 0."); }
  return {record:e,valid:!reasons.length,reasons};
}

// Drafts may be incomplete. Corrupt versions, missing keys and extra calibration branches are never drafts.
function shape(v: unknown, template: unknown, path: string) {
  const error="Неверная структура "+path;
  if (Array.isArray(template)) ensure(Array.isArray(v),error);
  else if (template && typeof template==="object") {
    ensure(v && typeof v==="object" && same(Object.keys(v).sort(),Object.keys(template).sort()),error);
    for (const [k,t] of Object.entries(template)) {
      if (k==="context" || k==="normalized") continue;
      shape((v as Record<string,unknown>)[k],t,path+"."+k);
    }
  } else ensure(typeof v===typeof template,error);
}
function enumValue(v: string, options: string) {
  ensure(options.split(" ").includes(v),"Неизвестное состояние или метод.");
}
export function assertBudget(b: Budget,p: Profile) {
  canonicalSnapshot(b);
  ensure(b?.schema==="vsz-uncertainty-budget-1" && b.methodVersion===formulaVersion &&
    Number.isSafeInteger(b.budgetRevision) && b.budgetRevision>=0,"Неподдерживаемая версия бюджета.");
  assertContext(b.context,p);
  const base=blankBudget(b.context,b.sourceId);
  shape(b,base,"budget");
  enumValue(b.calibration.branch,"unknown absolute specific manufacturer ambiguous");
  enumValue(b.calibration.certificate,"unknown yes no");
  enumValue(b.thermal.mode,"unknown automatic mathematical none duplicate");
  enumValue(b.thermal.Tp,"unknown separate inD matched");
  enumValue(b.thermal.Kp,"unknown separate inD");
  enumValue(b.environment.mode,"unknown series document working temperature");
  for (const [k,r] of Object.entries(b.readings)) {
    enumValue(r.state,"known unknown excluded");
    enumValue(r.kind,"value half full unspecified");
    ensure(r.normalized===normalized(r.raw),"Повреждено нормализованное значение "+k);
    if (r.state!=="known") ensure(!r.raw && r.normalized===null,"Лишнее значение "+k);
  }
  let previous=0, last:Method=base.method;
  for (const item of b.history) {
    shape(item,{version:formulaVersion,revision:0,method:base.method},"history");
    ensure(item.version===formulaVersion && Number.isSafeInteger(item.revision) && item.revision>previous &&
      item.revision<=b.budgetRevision,"Нарушен порядок истории.");
    enumValue(item.method.choice,"none annex supplement");
    previous=item.revision; last=item.method;
  }
  ensure(same(last,b.method),"Отсутствует запись выбора метода.");
  for (const e of b.external) {
    shape(e,externalBlank(b.context,"A"),"external");
    ensure(metrics.includes(e.metric) && ["um","arcsec"].includes(e.unit),"Неизвестная внешняя оценка.");
  }
}
export async function serializeBudget(b: Budget,p: Profile) {
  assertBudget(b,p);
  const budget=structuredClone(b);
  return canonicalSnapshot({schema:"vsz-uncertainty-backup-1",budget,digest:await snapshotDigest(budget)});
}
export async function restoreBudget(json: string, c: UContext,p: Profile) {
  const data=JSON.parse(json);
  ensure(data?.schema==="vsz-uncertainty-backup-1","Версия резервной копии не поддерживается.");
  assertContext(c,p);
  const b:Budget=data.budget;
  assertBudget(b,p);
  ensure(same(c,b.context) && data.digest===await snapshotDigest(b),"Другая версия испытания или повреждённая копия.");
  return freeze(b);
}
