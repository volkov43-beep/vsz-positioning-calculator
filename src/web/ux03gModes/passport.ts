import type { ModeSpec } from "../../core/ux03gModes/types";
import { passportKeys, type ModeTrial, type Passport } from "../../storage/modeTrial";
import type { FieldView, FormView, GroupId } from "../ux03gData/boundary";
import { dateStatus } from "../../reporting/readiness";
import { unitText } from "./ModePlanForm";

const labels: Record<keyof Passport, [GroupId,string]> = {
  title:["general","Наименование испытания"], date:["general","Дата испытания"],
  model:["general","Модель станка"], serial:["general","Заводской номер"],
  inventory:["general","Инвентарный номер"], controller:["general","Контролёр"],
  type:["general","Тип станка"], instrument:["instruments","Прибор, тип и номер"],
  line:["instruments","Линия измерения и ориентация"], setup:["instruments","Схема установки и компоненты"],
  corrections:["corrections","Коррекции и компенсации"], program:["regime","Программа испытания"],
  warmup:["regime","Прогрев"], environment:["environment","Температура и условия среды"], notes:["general","Примечания"],
};
export function makePassport() {
  return Object.fromEntries(passportKeys.map(k=>[k,""])) as Passport;
}
export const waiting = "Формат предварительного отчёта для этого профиля ещё не готов";
export function modeView(passport:Passport, spec:ModeSpec, trial:ModeTrial | null, current:boolean, label:string):FormView {
  const plan = trial?.plan;
  const missing: FormView["missing"][number][] = [];
  function required(k:keyof Passport) {
    return k==="title" || k==="date" || k==="model" || k==="serial" ? k : k==="inventory" ? "serial" : undefined;
  }
  const fields: FieldView[] = passportKeys.map(k=>{
    const [groupId,name] = labels[k];
    const raw = passport[k];
    const requiredGroup = required(k);
    if (requiredGroup && k!=="inventory" &&
      (k==="date" ? dateStatus(raw)!=="present" : k==="serial" ? !(raw.trim() || passport.inventory.trim()) : !raw.trim()))
      missing.push({group:requiredGroup,fieldId:k,message:"Проверьте поле «"+name+"»"});
    return {id:k,key:k,groupId,raw,label:name,requiredGroup,readOnly:!!trial,visible:true,
      kind:k==="date"?"date":["setup","notes","environment"].includes(k)?"long":"text",
      error:k==="date" && raw && dateStatus(raw)!=="present" ? "Проверьте дату" : undefined};
  });
  const unit = spec.kind.startsWith("rotary") ? "deg" : "mm";
  fields.push({id:"axis",key:"axis",label:"Ось и ход",groupId:"regime",visible:true,kind:"link",target:"T05",
    raw:spec.axisName+" · "+(spec.unlimited?"без ограничения":spec.fullTravel+" "+unitText[unit])});
  const reasons = plan ? [...plan.blockers,...plan.warnings] : ["Предложите и примите план на вкладке 5."];
  return {trialId:trial?.trialId ?? "new-mode",revision:String(trial?.recordRevision ?? 0),title:passport.title,
    axis:spec.axisName,training:false,entryMode:spec.entry,saveLabel:label,editionLabel:"Редакция "+spec.edition+" · демонстрационный профиль",
    fields,repeaters:[],missing,
    facts:[{id:"plan",label:"Принятие плана",tab:"T05",status:plan?"confirmed":"unknown"},
      ...(["environment","setup","warmup","corrections"] as const).map(k=>({id:k,label:labels[k][1],fieldId:k,
        tab:"T04" as const,status:"unknown" as const,note:passport[k]||"Нет записи"}))],
    statuses:{
      calculation:{label:current?"Актуальный результат":plan?.blockers.length?"Заблокировано":trial?.runs.length?"Требуется пересчёт":"Ожидает расчёта",reasons:[]},
      method:{label:plan?.blockers.length?"Метод вне профиля":reasons.length?"Не подтверждена":"Факты указаны для демонстрации",reasons},
      uncertainty:{label:"Не оценена",reasons:[]},
      document:{label:"Недоступен",reasons:[waiting]},
    }};
}
