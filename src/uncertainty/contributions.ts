import { type Q, zero } from "../core/rational";
import { text, validDate } from "./context";
import { decimal, output, q, series, span, square } from "./numeric";
import { components, inputs, type Budget, type Component, type Contribution, type Field, type Problem } from "./types";

const factor=q(3,5);
class Missing extends Error {}
export function computeParts(b: Budget) {
  const {calibration:d,environment:e,thermal:t,setup} = b;
  const problems: Problem[]=[];
  const contributions={} as Record<Component,Contribution>;
  const exact: Partial<Record<Component,Q>>={};
  const problem=(field:string,message:string,review=false)=>{ problems.push({field,message,review}); };
  function part(key:Component, formula:string, fields:Field[], calculate:(...values:Q[])=>[Q,string],
    check:()=>void=()=>{}, exclusion?:string) {
    const start=problems.length;
    const sources=fields.map(f=>b.readings[f].sourceId).filter(text);
    if (exclusion!==undefined) {
      for (const f of (key==="Tp"?["alphaP","rtP"]:["tempP","raP"]) as Field[]) sources.push(b.readings[f].sourceId);
    }
    const head={formula,sources:[...new Set([b.sourceId,...sources.filter(text)])]};
    const values:Q[]=[];
    check();
    for (const f of fields) {
      const r=b.readings[f], label=inputs[f][0];
      const unit=f==="cal" ? (d.branch==="absolute" ? "мкм":"мкм/м") : inputs[f][1];
      if (r.state==="unknown") { problem(f,label+" — нет данных."); continue; }
      if (r.unit!==unit) problem(f,label+" — ожидается "+unit+".",true);
      if (!text(r.sourceId) || !text(r.basis)) problem(f,label+" — укажите источник и основание, в том числе для нуля.");
      if (r.state==="excluded") { problem(f,label+" — исключение не подтверждено.",true); continue; }
      if (r.normalized===null) { problem(f,label+" — требуется конечное десятичное значение."); continue; }
      const range=f.startsWith("r") || (f==="cal" && d.branch==="manufacturer");
      if (range ? !["half","full"].includes(r.kind) : r.kind!=="value")
        problem(f,label+(range ? " — уточните полный диапазон или ±a." : " — требуется величина, без ±."),true);
      const x=decimal(r.raw);
      if ((f==="L" && x.n<=0n) || (!f.startsWith("temp") && !f.startsWith("alpha") && x.n<0n))
        problem(f,label+(f==="L"?" должна быть больше нуля.":" не может быть отрицательным."));
      values.push(r.kind==="half" ? x.mul(q(2)) : x);
    }
    if (problems.length===start && exclusion!==undefined) {
      contributions[key]={...head,status:"excluded",basis:exclusion};
      // An omitted term has no displayed measurement. Its additive identity is internal only.
      exact[key]=zero; return;
    }
    if (problems.length===start) {
      try {
        const [value,substitution]=calculate(...values);
        const signed=output(value);
        contributions[key]={...head,status:"known",unit:"um",k:2,signed,magnitude:Math.abs(signed),substitution};
        exact[key]=value; return;
      } catch (error) {
        problem(key,error instanceof Missing ? error.message : "Отказ по точности или диапазону "+key+".",true);
      }
    }
    contributions[key]={...head,status:"missing",problems:problems.slice(start)};
  }
  const mfr=d.branch==="manufacturer", abs=d.branch==="absolute";
  part("D",abs?"А.1 · Ucal":mfr?"А.3 · 0,6 Rdev L":d.branch==="specific"?"А.2 · Ucal L":"А.1–А.3",
    abs?["cal"]:["cal","L"],(u,l)=>abs ? [u,String(output(u))] : [
      (mfr ? factor.mul(u) : u).mul(l),(mfr?"0,6 × ":"")+output(u)+" × "+output(l)],
    ()=>{
      if (d.branch==="unknown" || d.branch==="ambiguous") problem("branch","Выберите одну подтверждённую ветвь D.",d.branch==="ambiguous");
      if (!validDate(d.date) || !text(d.scope)) problem("calibration","Укажите дату и область документа прибора.");
      if (mfr) {
        if (d.certificate!=="no" || d.k!=="") problem("certificate","Для Rdev подтвердите отсутствие сертификата. k здесь неприменим.",true);
      } else if (abs || d.branch==="specific") {
        if (d.certificate!=="yes" || normalizedK(d.k)!==2) problem("k","Требуются сертификат и расширенная Ucal при k = 2.",true);
      }
      if (!setup.resolutionChecked) problem("resolution","Подтвердите учёт или незначимость разрешения прибора.",text(setup.basis));
    });
  part("Q","А.4 · 0,3 q²/L",["q","L"],(a,l)=>[q(3,10).mul(square(a)).div(l),"0,3 × "+output(a)+"² / "+output(l)],
    ()=>{ if (!setup.within10 || !text(setup.basis)) problem("setup","Подтвердите установку в пределах 10 мм и схему выверки.",text(setup.basis)); });

  function thermal() {
    if (t.mode==="duplicate") problem("mode","Двойной учёт компенсации. Сверьте исходные и исправленные значения.",true);
    if (t.mode==="unknown" || !text(t.trace) || !text(t.correction))
      problem("trace","Нужны способ НДР, основание коррекции и первичные записи.");
    if (t.mode==="none") for (const f of ["tempM","tempP"] as const) {
      const r=b.readings[f];
      if (r.state==="known" && r.normalized!=="20") problem(f,"Вне 20 °C подтвердите приведение к 20 °C.",true);
    }
  }
  function temperatures(machine:boolean) {
    const name=machine?"machineSeries":"deviceSeries";
    try { series(t[name]); } catch { problem(name,"Нужны начальное и конечное показания "+(machine?"станка.":"прибора.")); }
  }
  function probe(key:"Tp"|"Kp",omit:boolean) {
    const disposition=t[key], note=key==="Tp"?t.tpBasis:t.kpBasis;
    if (disposition==="unknown" || !text(note)) problem(key,"Укажите судьбу и отдельное основание для "+key+".");
    if (omit) {
      const fields:Field[]=key==="Tp"?["rtP","alphaP"]:["raP","tempP"];
      for (const f of fields) {
        const r=b.readings[f];
        if (r.state!=="excluded" || !text(r.basis) || !text(r.sourceId) || r.unit!==inputs[f][1])
          problem(f,"Исключение "+key+" требует отдельной записи без двойного учёта.",true);
      }
      if (disposition==="inD" && contributions.D.status!=="known")
        problem("cal","Включение "+key+" требует подтверждённого D.");
      if (disposition==="matched") {
        temperatures(true); temperatures(false);
        if (t.mode!=="automatic") problem("tpBasis","Подтвердите одинаковые α и автоматическую компенсацию шкалы.",true);
      }
    }
  }
  for (const side of ["M","P"] as const) {
    const machine=side==="M";
    const T=machine?"Tm":"Tp", K=machine?"Km":"Kp";
    const omitT=!machine && (t.Tp==="inD" || t.Tp==="matched");
    const omitK=!machine && t.Kp==="inD";
    part(T,(machine?"А.5":"А.6")+" · 0,6 α L Rθ",omitT?[]:[machine?"alphaM":"alphaP","L",machine?"rtM":"rtP"],
      (a,l,r)=>[factor.mul(a).mul(l).mul(r),"0,6 × "+output(a)+" × "+output(l)+" × "+output(r)],
      ()=>{thermal(); if (!machine) probe("Tp",omitT); if (!omitT) temperatures(machine);},
      omitT?t.tpBasis:undefined);
    part(K,(machine?"А.7":"А.8")+" · 0,6 (T − 20) L Rα",omitK?[]:[machine?"tempM":"tempP","L",machine?"raM":"raP"],
      (temp,l,r)=>[factor.mul(temp.sub(q(20))).mul(l).mul(r),"0,6 × ("+output(temp)+" − 20) × "+output(l)+" × "+output(r)],
      ()=>{thermal(); if (!machine) probe("Kp",omitK); if (!omitK) temperatures(machine);},
      omitK?t.kpBasis:undefined);
  }
  part("V","А.9 · 0,6 E_VE",["eve"],v=>{
    if (e.mode==="series") {
      let xs:Q[];
      try {xs=series(e.samples);} catch {throw new Missing("Проверьте контрольную серию среды.");}
      if (span(xs).cmp(v)!==0) throw new Missing("E_VE не совпадает с max − min контрольной серии.");
    }
    return [factor.mul(v),"0,6 × "+output(v)];
  },()=>{
    if (!["series","document"].includes(e.mode)) problem("environment","Требуется отдельное испытание среды по А.2.5.",e.mode!=="unknown");
    if (e.mode==="document" && text(e.samples)) problem("samples","Выберите серию для проверки введённых отсчётов.",true);
    if (!e.confirmed || !text(e.layout)) problem("layout","Подтвердите схему, наибольший ход, время и независимость от станка.");
    try { if (decimal(e.minutes).n<=0n) throw Error(); } catch {problem("minutes","Укажите положительную длительность в минутах.");}
  });
  const other=components.filter(k=>k!=="V");
  const S=other.every(k=>exact[k]!==undefined) ? other.reduce((s,k)=>s.add(square(exact[k]!)),zero) : undefined;
  return { contributions, problems, S, V:exact.V };
}
function normalizedK(k:string) {
  try {return decimal(k).cmp(q(2))===0?2:null;} catch {return null;}
}
