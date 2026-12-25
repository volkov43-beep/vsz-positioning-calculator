import { useState } from "react";
import { tabs } from "../../ux03gUi/shared";
import { go, send, target, type Profile, type TrialShellProps } from "./port";
import { Sketch, Icon } from "./Sketch";

const steps = [
  ["T05","Проверьте цели по п. 5.2, сохраните план и откройте бланк XLSX."],
  ["T06","Внесите отсчёты вручную или сравните заполненную книгу с планом."],
  ["T07","Проверьте показатели и графики, разберите формулы, оценку U и доступность отчёта."],
] as const;
export function Introduction({port,onAction,view}:TrialShellProps) {
  return <>
    <section className="s6-card s6-hero"><div>
      <h2>Подготовьте испытание</h2>
      <p>Выберите ось и задайте позиции. Для каждой оси используйте отдельный план.</p>
      <div className="s6-row">
        <button className="s6-btn primary" disabled={port.busy} onClick={() => onAction({type:"tool",name:"new"})}>Новое испытание</button>
        <button className="s6-btn" disabled={port.busy} onClick={() => onAction({type:"tool",name:"example"})}>Открыть пример</button>
      </div>
      <button className="s6-link" onClick={() => onAction({type:"tool",name:"trials"})}>У меня есть заполненный бланк</button>
    </div><Sketch/></section>
    {port.plan === "saved" && <section className="s6-card s6-between">
      <div><b>{port.label}</b><p>Ось {view.axis} · {view.editionLabel}. Сверьте план перед сравнением книги.</p></div>
      <button className="s6-btn" onClick={() => go(port,"T06")}>Продолжить измерения</button>
    </section>}
    <section className="s6-card">
      <div className="s6-between"><h2>Порядок работы</h2><button className="s6-link" onClick={() => go(port,"T02")}>Выбор редакции ГОСТ</button></div>
      <div className="s6-steps">{steps.map(([tab,detail]) => <button key={tab} onClick={() => go(port,tab)}>
        <span><b>{tab.slice(1)}</b><Icon tab={tab}/></span><strong>{tabs[tab]}</strong><p>{detail}</p>
      </button>)}</div>
      <div className="s6-between s6-note"><div><b>Для просмотра протокола</b>
        <p>В обычной записи сведения можно добавить позже. В расширенной заполните их до принятия плана.</p></div>
        <button className="s6-link" onClick={() => go(port,"T04")}>04 · Сведения для протокола</button></div>
    </section>
    <div className="s6-between"><p>Справочные разделы можно пропустить. Для переноса между браузерами сохраните полную копию.</p>
      <button className="s6-link" onClick={() => go(port,"T03")}>Проверить условия</button></div>
  </>;
}

const programs = {
  "linear-short":["Линейная · до 2 000 мм","Ориентир — пять целей на метр и не менее пяти всего. Для 2 000 мм минимум 10, учебный вариант с 11 целями даёт 110 отсчётов."],
  "linear-long":["Линейная · свыше 2 000 мм","Средний интервал 250 мм. Отдельно согласуйте рабочие участки и остаток длинного хода."],
  "linear-section":["Линейная · участок","Укажите полный ход и границы участка. Результат относится только к испытанному участку."],
  "rotary-short":["Угловая · до 360°","Ориентир до 90° включительно — 3 цели, до 180° — 5, до 360° — 8."],
  "rotary-multi":["Угловая · свыше 360°","Учтите остаток оборота и края. Свыше 1 800° согласуйте дополнительные диапазоны."],
  "rotary-section":["Угловая · участок 360°","Укажите номер оборота и границы. Ориентир для 360° — 8 целей."],
};
export const profileKinds = Object.keys(programs) as Profile["kind"][];
export function uRule(kind:Profile["kind"],edition:Profile["edition"]) {
  if (kind.startsWith("rotary")) return "Линейная U неприменима. Внешнее заключение рассматривают отдельно.";
  if (kind === "linear-short") return (edition === "2006" ? "Сначала согласуйте дополнительный метод 2016 года. " : "") +
    "При полном бюджете до 11 оценок из 12. Для B̄ формулы нет.";
  if (edition === "2006") return "Нужно решение метролога по основанию и методу.";
  return kind === "linear-section" ? "После подтверждения участка и метода до 11 оценок. Для B̄ формулы нет." :
    "Для B и трёх E. Свыше 4 000 мм нужно соглашение. Для M требуется решение по А.18, для B̄ нет формулы.";
}
export function Standards({port,view}:TrialShellProps) {
  const [kind,choose] = useState<Profile["kind"]>("linear-short");
  const [entry,setEntry] = useState<Profile["entry"]>(null);
  const one = kind === "linear-long" || kind === "rotary-multi";
  return <>
    <section className="s6-card">
      <div className="s6-between"><div><h2>Программа испытания</h2><p>Фильтр меняет только справку.</p></div>
        <label className="s6-field">Вид оси и диапазон<select value={kind} onChange={e => choose(e.target.value as Profile["kind"])}>
          {profileKinds.map(k => <option key={k} value={k}>{programs[k][0]}</option>)}</select></label>
      </div>
      <div className="s6-record"><b>{one ? "1+1 · 6 показателей" : "5+5 · 12 показателей"}</b>
        <p>{programs[kind][1]} {one ? "По одному подходу с каждой стороны. A, R и s недоступны." : "По пять подходов с каждой стороны."}</p>
      </div>
      <label className="s6-field">Ввод для нового плана<select value={entry ?? ""} onChange={e => setEntry((e.target.value || null) as Profile["entry"])}>
        <option value="">Выбрать в разделе 5</option><option value="deviation">Отклонения</option><option value="achieved">Достигнутые координаты</option></select></label>
    </section>
    <div className="s6-pair">{(["2006","2016"] as const).map(edition => {
      const old = edition === "2006";
      const normal = old && kind === "linear-short";
      const create = (branch:Profile["branch"]) => send(port,{type:"requestProfile",payload:{branch,kind,edition,entry}});
      return <section key={edition} className={"s6-card s6-compare"+(view.editionLabel.includes(edition) ? " selected" : "")}>
        <h2>{old ? "ГОСТ 27843-2006" : "ГОСТ ISO 230-2-2016"}</h2>
        <p>{old ? "ISO 230-2:1997 · MOD, модифицированный." : "ISO 230-2:2014 · IDT, идентичный."}</p>
        <h3>Расчёт оси</h3><p>{normal ? "Обычная или расширенная запись." : "Доступен в расширенной записи."}{" "}
          {kind==="rotary-multi" ? old ? "Интервал с учётом краёв до 45°." : "Не менее 8 целей на оборот." :
          old ? "Выбирайте разные смещения целей от сетки." : "Для приёмочных и периодических испытаний исключите совпадения с точками коррекции ЧПУ."}</p>
        <h3>Неопределённость U</h3><p>{uRule(kind,edition)}</p>
        <details><summary>Что доступно для двух видов ввода</summary>
          <p>{kind.startsWith("rotary") ? "Отклонения в угловых секундах, координаты в градусах." :
            "Отклонения в мкм или мм, координаты в мм."} Сверьте единицу и направление. Для координат требуется согласованный план.</p>
        </details>
        <div className="s6-row">{normal && <button className="s6-link" disabled={port.busy} onClick={() => create("legacy")}>Обычная запись</button>}
          <button className="s6-link" disabled={port.busy} onClick={() => create("mode")}>Расширенная запись · {edition}</button></div>
      </section>;
    })}</div>
    <section className="s6-card">
      <details><summary>Какие условия согласовать до измерений</summary>
        <p>Сверьте редакцию с программой и договором. Коды МКС 25.040 и 25.080.01 служат справкой. В § 7 проверьте охват испытания, установки, положения остальных осей и фактические условия.</p>
        <p>По п. 5.2 в редакции 2016 при свободном выборе смещение r после округления ограничено подтверждённым периодом τ. При неизвестном периоде предел равен ±30 % шага. Приложение C не вводит дополнительного правила. Например, если после округления цель и точка коррекции совпали, подтверждение методики для приёмочного или периодического испытания недоступно. При неполном перечне коррекций отсутствие совпадений не подтверждено.</p>
        <p>Отдельно согласуйте ступенчатый цикл (справочное приложение B, 2016) и его тепловое влияние. Особый цикл храните отдельно, стандартный расчёт для него исключён. Пропуски в 5+5 не создают программу 1+1.</p>
      </details>
      <details><summary>Что отражают в протоколе</summary>
        <p>Обе редакции рассматривают позиционирование одной оси. Приложение Б сопоставляет ГОСТ 2006 и ISO 1997. В п. 8.3.2 редакции 2006 дана ссылка на ГОСТ 8. В редакции 2016 п. 8.2.1 требует U по показателям. Справочное приложение А не утверждает процедуру 2006.</p>
        <p>Укажите прибор, условия, коррекции, отклонения от программы и результаты. Для 2016 проверьте сведения о контролёре, смещениях и компенсации. Форма и пределы исправлений требуют согласования. Автоматического заключения о соответствии нет.</p>
        <p>Для одной серии s описывает выборочный разброс, полоса ±2s показывает его границы около среднего. Для расширенной неопределённости U используют бюджет и коэффициент охвата k. A характеризует погрешность позиционирования. См. GUM и VIM в библиографии 2016.</p>
        <p>Разберите четыре вклада на своём участке — погрешность прибора, тепловое расширение станка, компенсацию прибора и влияние среды. При росте |ΔT| возрастает влияние неопределённости коэффициента α. Диапазон α берите из подтверждённого источника. Учебные профили не заменяют примеры приложения А.</p>
        <ol>
          <li>При малом перепаде температуры проверьте собственную погрешность прибора по свидетельству.</li>
          <li>Если станок теплее эталона, проверьте длину участка и границы α для материала станка.</li>
          <li>При включённой компенсации прибора выясните, какой датчик и алгоритм использовались. Избегайте двойного учёта.</li>
          <li>При изменении среды сопоставьте показания в начале и конце. Уточните необходимость данных о давлении и влажности.</li>
        </ol>
        <p>Профили 03, 06, 10 и 17 служат для проверки программы. Ни один из них не заполняет ваш бюджет.</p>
      </details>
    </section>
    <section className="s6-card s6-between"><span>{view.editionLabel}</span><button className="s6-btn primary" onClick={() => go(port,"T05")}>К целевым позициям</button></section>
  </>;
}

const topics = [
  ["Среда","Проверьте климат за 12 часов и во время работ.",
    "Сверьте с пределами изготовителя температуру, градиент и изменение за час. Дайте прибору и станку стабилизироваться, исключите сквозняк и нагрев. Согласуйте последствия отклонений. При отличии от 20 °C проверьте основания тепловой коррекции НДР. Для 2016 уточните влияние среды.",
    ["history","stability","temperatures","limits","ndr","ndrReason","pressure","humidity","environment","eve"]],
  ["Станок и оснастка","Проверьте сборку, установку и работу без детали.",
    "Сверьте работоспособность и геометрию станка. Запишите схему установки, линию измерения и причины отклонений от работы без нагрузки.",
    ["ready","geometry","setup","line","unloaded","unloadedNote","instrument"]],
  ["Прогрев","Сверьте указания изготовителя и фактический режим.",
    "Если указаний нет, сверьте п. 4.3. Для 2006 уточните предварительный холостой ход, для 2016 — согласованную программу прогрева. Запишите циклы или время и скорость. Проверьте дрейф между подходами.",
    ["warmup","warmupDuration","durationUnit","warmupSpeed","warmupUnit"]],
  ["Подача и выдержка","Дождитесь остановки и устойчивого отсчёта.",
    "Для стандартного цикла 2006 проверьте рабочую скорость позиционирования. По программе 2016 согласуйте подачу и выстой. Отдельно укажите достаточность выдержки и исключения по целям.",
    ["speed","speedUnit","dwell","sufficient","exceptions","program","cycle"]],
  ["Положение остальных осей","Запишите положения неподвижных узлов с единицами.",
    "Уточните положения остальных осей, смещения инструмента и детали. Зафиксируйте коррекции и версию таблицы.",
    ["otherAxes","toolX","partX","placement","corrections","correctionTable","notes"]],
] as const;
const factLabels = {confirmed:"подтверждено",unknown:"неизвестно",deviation:"есть отклонение",na:"неприменимо"};
export function Conditions({port,view}:TrialShellProps) {
  return <>
    <section className="s6-card"><h2>Перед измерениями</h2>
      <p>Сверьте программу, позиции и запас хода для реверса. Раскройте пункт, чтобы перейти к сведениям.</p>
      <div className="s6-row">{view.facts.filter(f => f.tab === "T05").map(f =>
        <button key={f.id} className="s6-link" data-ux-target={f.id} onClick={() => go(port,"T05",f.fieldId,target("T03",f.id))}>
          {f.label} · {factLabels[f.status]}</button>)}</div>
      {topics.map(([title,hint,detail,keys],i) => {
        const id = "topic-"+i;
        const refs = keys.flatMap(k => {
          const f = view.fields.find(f => f.visible && f.id === k);
          const t = view.repeaters.find(t => t.id === k);
          const fact = view.facts.find(f => f.id === k);
          if (!f && !t) return [];
          const value = f?.options?.find(o => o.value === f.raw)?.label ?? f?.raw;
          return [{k,label:f?.label ?? t!.label,status:fact && factLabels[fact.status],note:fact?.note || value || (t ? "Строк — "+t.rows.length : "Нет записи"),fixed:f?.readOnly}];
        });
        return <details key={id} className="s6-topic">
          <summary><span className="s6-badge">{i+1}</span><span><b>{title}</b><small>{hint}</small></span></summary>
          <p>{detail}</p>
          {refs.map(r => <div key={r.k}><button className="s6-link" data-ux-target={id+"-"+r.k}
            onClick={() => go(port,"T04",r.k,target("T03",id+"-"+r.k))}>{r.label}{r.fixed && " · просмотр"} →</button> {r.status && r.status+" · "}{r.note}</div>)}
          {port.branch === "mode" && <p>В расширенном паспорте для части условий предусмотрено общее описание.</p>}
        </details>;
      })}
      <p>Просмотр справки и ввод текста сами по себе не подтверждают соблюдение методики.</p>
    </section>
    <section className="s6-card s6-pair"><div><h2>Во время измерений</h2><p>Проверяйте температуру, дрейф, порядок подходов и выдержку. Сохраняйте знак каждого отсчёта.</p></div>
      <div><h2>После измерений</h2><p>Запишите конечные показания датчиков. Проверьте заполнение матрицы и отметьте отклонения от программы.</p></div></section>
    <section className="s6-card s6-between"><b>Ось {view.axis || "—"} · {view.editionLabel}</b><div className="s6-row">
      <button className="s6-btn primary" onClick={() => go(port,"T04",null,target("T03"))}>К сведениям</button>
      <button className="s6-btn" onClick={() => go(port,"T05")}>К целевым позициям</button></div></section>
  </>;
}
