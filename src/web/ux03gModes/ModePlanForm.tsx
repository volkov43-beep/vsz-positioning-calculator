import { useState } from "react";
import type { Port } from "../ux06/measure/contract";
import { list } from "../../planning/ux03gModes/profile";
import { quantity } from "../../core/ux03gModes/decimal";
import type { Edition, ModeKind, ModePlan, ModeSpec, Unit } from "../../core/ux03gModes/types";
import { defaults, preliminary } from "../../planning/ux03gModes";

export const unitText: Record<Unit,string> = { mm: "мм", um: "мкм", deg: "°", arcsec: "″" };
export const kinds: Record<ModeKind,string> = {
  "linear-short":"Линейная · до 2 000 мм",
  "linear-long":"Линейная · свыше 2 000 мм",
  "linear-section":"Линейная · согласованный участок",
  "rotary-short":"Угловая · до 360°",
  "rotary-multi":"Угловая · свыше 360°",
  "rotary-section":"Угловая · участок 360°",
};
const editions = {"2006":"ГОСТ 27843-2006","2016":"ГОСТ ISO 230-2-2016"};
export const directionText = {both:"Оба направления",down:"Только ↓",up:"Только ↑"};
export const cycleText = {standard:"Стандартный",stepped:"Ступенчатый · приложение B, 2016",other:"Иной цикл"};
type Props = {
  port?:Port;
  spec: ModeSpec;
  change: (spec: ModeSpec) => void;
  review: () => void;
  draft: boolean;
};
export function ModePlanForm({port,spec:s, change, review, draft}:Props) {
  const angular = s.kind.startsWith("rotary");
  const target = angular ? "deg" : "mm";
  const [sortError,warn] = useState("");
  function sortTargets() {
    try {
      const rows=list(s.targets,"Цели").map(text=>({text,value:quantity(text.replace(/^\*/, "").trim(),target)}));
      rows.sort((a,b)=>a.value.cmp(b.value));
      change({...s,targets:rows.map(r=>r.text).join("\n")});
      warn("");
    } catch(e) { warn(e instanceof Error?e.message:"Проверьте формат целей."); }
  }
  const errorUnit = angular ? "arcsec" : "um";
  const u = unitText[target];
  const input = (key:keyof ModeSpec, label:string, type="text", hint?:string) =>
    <label>{label}<input data-field={key} type={type} maxLength={4096} value={String(s[key])}
      onChange={e => change({...s,[key]:type==="number" ? Number(e.target.value) : e.target.value})}/>
      {hint && <small>{hint}</small>}</label>;
  const area = (key:keyof ModeSpec,label:string,hint?:string) =>
    <label className="g9-span">{label}<textarea rows={3} data-field={key} value={String(s[key])}
      onChange={e => { if (key==="targets") warn(""); change({...s,[key]:e.target.value}); }}/>{hint && <small>{hint}</small>}</label>;
  const choose = (key:keyof ModeSpec,label:string,options:Record<string,string>) =>
    <label>{label}<select data-field={key} value={String(s[key])} onChange={e => {
      const v = e.target.value;
      if (key === "kind") {
        if (port && v===s.kind) return;
        if (!draft || window.confirm("Загрузить начальные параметры выбранного профиля? Текущая заготовка плана будет заменена.")) {
          warn("");
          change(defaults(v as ModeKind,s.edition));
        }
      } else if (key === "edition") {
        change({...s,edition:v as Edition});
      } else if (key === "entry") {
        change({...s,entry:v as ModeSpec["entry"],sourceUnit:v==="achieved" ? target : errorUnit});
      } else change({...s,[key]:v});
    }}>{Object.entries(options).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>;
  let suggestion;
  try {
    const {min,n,notes} = preliminary(s);
    suggestion = <>{n>0 && <strong>Ориентир · от {min} целей · {n}+{n}</strong>}{notes.map((v,i)=><small key={i}>{v}</small>)}</>;
  } catch (e) { suggestion = e instanceof Error ? e.message : "Проверьте параметры"; }
  return <>
    <section className="g9-card">
      <h2>Профиль испытания</h2>
      <p>Начальные значения приведены для примера. Укажите фактические данные. Каждый участок хранится отдельно.</p>
      <div className="g9-fields">
        {choose("kind","Профиль оси",kinds)}
        {choose("edition","Редакция",editions)}
        {input("axisName","Обозначение оси")}
        {choose("entry","Исходные данные",{deviation:"Отклонения",achieved:"Достигнутые координаты"})}
        {choose("sourceUnit","Единица ввода",s.entry === "achieved" ? {[target]:u} :
          {[errorUnit]:unitText[errorUnit],[target]:u})}
        {choose("purpose","Цель испытания",{research:"Исследование",acceptance:"Приёмочное",periodic:"Периодическое"})}
        {angular && s.kind !== "rotary-short" && <label className="g9-check">
          <input type="checkbox" checked={s.unlimited} data-field="unlimited" onChange={e =>
            change({...s,unlimited:e.target.checked,fullTravel:""})}/>Ход не ограничен</label>}
        {!s.unlimited && input("fullTravel","Полный ход оси, "+u)}
        {input("rangeStart","Начало испытания, "+u)}
        {input("rangeEnd","Конец испытания, "+u)}
        {input("travelSource","Источник сведений о ходе")}
        {input("frame","Система отсчёта")}
        {input("positive","Положительное направление и знак")}
        {angular && <label className="g9-span g9-check">
          <input type="checkbox" data-field="unwrapped" checked={s.unwrapped}
            onChange={e => change({...s,unwrapped:e.target.checked})}/>
          Ввожу развёрнутые углы с учётом оборота. После 359,999° ввожу 360,001°, если движение продолжается вперёд.
        </label>}
      </div>
      {angular && <p>Градусы можно вводить десятичной дробью или в виде −12° 30′ 15″. Знак относится ко всему углу.</p>}
      <div className="g9-hint">{suggestion}</div>
    </section>
    <details className="g9-card" open={!!s.targets}>
      <summary>Цели, сетка и смещения</summary>
      <div className="g9-fields">
        {input("count","Количество целей","number","0 — автоматический выбор, максимум 2 048")}
        {input("grid","Шаг исполнительной сетки, "+u)}
        {input("gridOrigin","Начало сетки, "+u)}
        {input("nominalStart","Начало разметки O, "+u,"text","Пусто — автоматически")}
        {input("pitch","Номинальный шаг p, "+u,"text","Пусто — автоматически")}
        {choose("choice","Выбор целей",{free:"Свободный",fixed:"Вынужденный"})}
        {s.choice==="fixed" && input("constraint","Основание ограничения")}
        {area("targets","Ручные цели, "+u,"По одной в строке или через точку с запятой. Оставьте пустым для генерации.")}
        {port && <div><button disabled={!s.targets.trim()} onClick={sortTargets}>По возрастанию</button>
          {sortError && <p role="alert">{sortError}</p>}</div>}
        {angular && choose("principal","Основные углы",{required:"Обязательны",possible:"По возможности",limited:"Ограничена достижимость"})}
        {angular && input("principalReason","Достижимость основных углов")}
        {s.kind==="linear-long" && area("segments","Внутренние границы сегментов, мм","По одной в строке. Если сегментов нет, укажите «нет». В ручном списке ставьте * перед дополнительной целью сегмента.")}
        {s.edition==="2016" && <>
          {choose("period","Период погрешности",{known:"Подтверждён",unknown:"Неизвестен · 30 % шага",unspecified:"Нужно уточнение"})}
          {(s.period==="known" || s.tau) && input("tau","Период τ, "+u)}
          {input("periodSource","Источник сведений о периоде")}
        </>}
      </div>
    </details>
    <details className="g9-card">
      <summary>Коррекция ЧПУ и границы реверса</summary>
      <div className="g9-fields">
        {choose("correction","Коррекция",{unknown:"Нет подтверждения",none:"Подтверждено отсутствие",table:"Таблица коррекции"})}
        {input("correctionSource","Источник и система координат")}
        {input("correctionVersion","Версия таблицы")}
        {(s.correction==="table" || s.correctionPoints) && area("correctionPoints","Точки коррекции, "+u,"Укажите в системе плана, по одной в строке.")}
        {input("reverseLow","Левый реверс, "+u)}
        {input("reverseHigh","Правый реверс, "+u)}
        {input("clearance","Требуемый запас, "+u)}
        {input("reachEvidence","Достижимость и рабочая подача")}
      </div>
    </details>
    <details className="g9-card">
      <summary>Цикл, подходы и согласование</summary>
      <div className="g9-fields">
        {choose("cycle","Цикл",cycleText)}
        {choose("directions","Последний подход",directionText)}
        {input("repeats","Подходов на направление","number","От 1 до 20 для хранения")}
        {choose("method","Метод",{sample:"Выборочный при n = 5",range:"По размаху · только архив"})}
        {area("sequence","Фактическая последовательность и время")}
        {area("conditions","Условия, настройки и программа")}
        {area("agreement","Основание согласования и охват границ")}
        {area("placement","Число и размещение дополнительных испытаний")}
        {area("remainder","Остаток и неохваченная часть хода")}
        {input("decisionBy","Кем согласовано")}
        {input("decisionDate","Дата решения","date")}
      </div>
    </details>
    {port && <p>После принятия плана паспорт и геометрия закрепляются. Для изменения создайте отдельное испытание.</p>}
    <div className="g9-actions"><button className={port && draft?"":"primary"} disabled={port?.busy} data-mode="review" onClick={review}>Предложить и проверить план</button></div>
  </>;
}
export function PlanSummary({port,plan,expanded=false}:{port?:Port;plan:ModePlan;expanded?:boolean}) {
  const u = unitText[plan.targetUnit], s = plan.spec;
  return <section className="g9-card">
    <h2>{s.axisName} · {plan.positions.length} целей · {directionText[s.directions]}</h2>
    <p>{editions[s.edition]} · {cycleText[s.cycle]} · подходов на направление {plan.n}</p>
    <p>Полный ход {s.unlimited ? "не ограничен" : plan.fullTravel+u}. Диапазон {plan.rangeStart}…{plan.rangeEnd}{u}.
      Цель в {u}, результат в {unitText[plan.deviationUnit]}.</p>
    {port && <><p>{kinds[s.kind]} · {s.frame} · плюс {s.positive} · {s.entry==="achieved"?"Координаты":"Отклонения"}, {unitText[s.sourceUnit]}.</p>
      <p>Источник хода — {s.travelSource||"не указан"}. Программа — {s.conditions||"не указана"}.</p></>}
    {plan.blockers.length>0 && <div className="g9-alert"><strong>Только хранение исходных данных</strong>
      {plan.blockers.map((x,i)=><p key={i}>{x}</p>)}</div>}
    {!!plan.warnings.length && <details><summary>Методика не подтверждена · замечаний {plan.warnings.length}</summary>
      <ul>{plan.warnings.map((x,i)=><li key={i}>{x}</li>)}</ul></details>}
    <details open={expanded}><summary>Координаты и проверка плана</summary>
      {plan.notes.map((v,i)=><p key={i}>{v}</p>)}
      <div className="g9-scroll" tabIndex={0}><table><thead><tr><th>№</th><th>Ввод, {u}</th><th>Команда, {u}</th>
        {plan.axisKind==="rotary" && <th>Оборот</th>}<th>Смещение, {u}</th><th>Код</th></tr></thead>
        <tbody>{plan.positions.map((p,i)=><tr key={p.positionId}><th>{i+1}</th><td>{p.raw}</td>
          <td data-target={p.positionId}>{p.target}</td>{plan.axisKind==="rotary" && <td>{p.turn}</td>}
          <td>{p.offset}</td><td>{p.positionId}</td></tr>)}</tbody>
      </table></div>
    </details>
  </section>;
}
