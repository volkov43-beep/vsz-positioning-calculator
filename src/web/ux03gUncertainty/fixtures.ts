import { blankBudget,editBudget,inputs,reading,type Budget,type Field,type Profile,type UContext } from "../../uncertainty";
import { freeze } from "../../uncertainty/context";
import { snapshotDigest } from "../../core/snapshot";
import { decimal, output, q } from "../../uncertainty/numeric";

export const names={
  deviation:"PR-B · отклонения",achieved:"PR-B · координаты",
  short:"2016 · 5+5",long:"2016 · 1+1",section:"2016 · участок",
  rotary:"Угловая · 90°",multi:"Угловая · 1080°",stepped:"Ступенчатый цикл",other:"Иной цикл",
  unknown:"Без подтверждения",stale:"Изменённый снимок",
};
export type Scenario=keyof typeof names;
export function angularDeviation(actual:string,target:string) {
  return output(decimal(actual).sub(decimal(target)).mul(q(3600)));
}
export async function fixture(key:Exclude<Scenario,"achieved"|"deviation">) {
  const rotary=key==="rotary" || key==="multi", long=key==="long", section=key==="section";
  const axisKind=rotary?"rotary":"linear";
  const cycle=key==="stepped"?"stepped":key==="other"?"other":"standard";
  const profile:Profile={profileId:"fixture-2016-"+key,profileVersion:"1",numericalPolicyVersion:"fixture-rn64-1",
    axisKind,edition:"2016",cycle,procedure:rotary || cycle!=="standard"?"unsupported":long?"long":section?"section":"short"};
  const single=long||key==="multi";
  const reversal=rotary?String(angularDeviation("0.9995","1")):"-2";
  const count=key==="multi"?25:single?17:5;
  const m={E:rotary?"5.8":"6",E_up:"4",E_down:"4",M:"4",B:rotary?"1.8":"2",Bbar:reversal};
  const context:UContext={schema:"vsz-uncertainty-context-1",trialId:"trial-"+key,runId:"run-"+key,
    recordRevision:"r1",basisRevision:"b1",inputRevision:1,inputDigest:await snapshotDigest({key,m,count}),
    profileId:profile.profileId,profileVersion:profile.profileVersion,numericalPolicyVersion:profile.numericalPolicyVersion,
    axisKind,axisName:rotary?"C":"Z",edition:"2016",cycle,targetUnit:rotary?"deg":"mm",deviationUnit:rotary?"arcsec":"um",
    fullTravel:rotary?(single?"1080":"90"):long||section?"4000":"1000",
    extent:section?"agreed-section":"full",rangeStart:section?"1100":rotary?"0":"10",
    rangeEnd:section?"2040":long?"3990":rotary?(single?"1080":"90"):"990",
    applicability:key==="unknown"?"unconfirmed":"confirmed",repeats:single?{up:1,down:1}:{up:5,down:5},
    metrics:single?m:{...m,A:rotary?"9.8":"10",A_up:"8",A_down:"8",R:rotary?"5.8":"6",R_up:"4",R_down:"4"},
    series:Array.from({length:count},(_,i)=>({positionId:"p"+(i+1),reversal,...(single?{}:{upSd:"1",downSd:"1"})}))};
  return freeze({context,profile});
}
export type Sample="complete"|"environment"|"table"|"negative";
export function sample(c: UContext,which: Sample,old=blankBudget(c,"SYN-"+which)):Budget {
  const table=which==="table",long=c.repeats.up===1;
  return editBudget(old,old.budgetRevision,b=>{
    const clean=blankBudget(c,b.sourceId);
    Object.assign(b,clean,{history:b.history});
    b.method={choice:c.edition==="2006"?"supplement":"annex",document:"Учебная карта У-10 · "+({complete:"полный бюджет",environment:"среда",negative:"проверка А.10",table:"пример А.5"})[which],
      date:"2026-12-18",scope:"Линейная ось "+c.axisName+" · "+(table?"изолированная сверка А.5":"синтетический контроль"),
      engineer:"Учебная роль",confirmed:true,sectionConfirmed:false,sectionBasis:""};
    const put=(k:Field,raw:string,basis:string,range=false)=>{
      b.readings[k]=reading(raw,inputs[k][1],range?"full":"value","СИН-"+k,basis);
    };
    const value=which==="negative"?"7":"1.7";
    put("eve",value,table?"Учебный разбор таблицы А.5":"Разность крайних отсчётов независимой серии");
    b.environment={mode:table?"document":"series",samples:table?"":"0; 0,2; "+value,layout:table?
      "Контрольный пример А.5. Подтверждение только внутри учебного расчёта.":"Перед испытанием, неподвижная база на наибольшем ходе, всё время опыта",
      minutes:"25",confirmed:true};
    if (which==="environment") return;
    put("L",table?"1.751":long?"3.99":"0.99","По отдельной карте измерительной длины");
    put("q","1","Смещение луча за L");
    put("cal","1","Удельная расширенная неопределённость");
    b.calibration={branch:"specific",certificate:"yes",k:"2",date:"2026-12-18",scope:"Синтетическая калибровка на L"};
    b.setup={within10:true,basis:"Учебная схема У-1, смещение установки 3 мм",resolutionChecked:true};
    b.thermal={mode:"automatic",trace:"Учебный журнал НДР, замер и компенсация раз в секунду до 20 °C",
      correction:"Приведение выполнено один раз, исходный и исправленный ряд в журнале",
      machineSeries:table?"21; 21":"18.9; 19", deviceSeries:table?"":"21; 21.1",
      Tp:table?"inD":"separate",Kp:table?"inD":"separate",
      tpBasis:table?"Температура прибора учтена в D, таблица А.5":"Температура прибора вне калибровки",
      kpBasis:table?"Коэффициент прибора учтён в D, таблица А.5":"Коэффициент прибора вне калибровки"};
    put("tempM",table?"21":"19",table?"Учебный вариант ΔT = +1 °C":"Датчик станины, в конце");
    put("alphaM","12","Учебный паспорт материала");
    put("rtM","0.2","Полный диапазон датчика",true); put("raM","2","Полный диапазон коэффициента",true);
    if (table) for (const k of ["tempP","alphaP","rtP","raP"] as const)
      Object.assign(b.readings[k],{state:"excluded",sourceId:"А.5",basis:k==="alphaP"||k==="rtP"?b.thermal.tpBasis:b.thermal.kpBasis});
    else {
      put("tempP","21","Датчик шкалы, в начале"); put("alphaP","7","Учебный паспорт шкалы");
      put("rtP","0.1","Интервал датчика",true); put("raP","0.4","Интервал шкалы",true);
    }
    if (which==="negative") b.correction={requested:true,basis:"Синтетический контроль отказа по А.10"};
  });
}
