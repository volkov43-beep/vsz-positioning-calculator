import { useState } from "react";
import type { FactView, UiProps } from "../ux03gData/boundary";
import { Go, tabs } from "./shared";

const steps = [
  ["T04", "Для оформления отчёта", "Укажите станок и условия для оформления отчёта. Можно заполнить после расчёта."],
  ["T05", "Ось, цели по п. 5.2, план и шаблон Excel", "Задайте ось и цели по п. 5.2. Сохраните план и скачайте шаблон Excel."],
  ["T06", "Таблица или готовый XLSX", "Введите измерения в таблицу или загрузите заполненный файл XLSX."],
  ["T07", "Показатели, графики и отчёт", "Посмотрите показатели и графики. Перейдите к разбору и предварительному отчёту."],
] as const;

export function Introduction(ui: UiProps) {
  return <>
    <h1 className="g5-wide">Введение</h1>
    <p className="g5-lead g5-wide">Калькулятор помогает оценить точность и повторяемость позиционирования одной оси станка с ЧПУ.</p>
    <div className="g5-columns">
      <section className="g5-card">
        <h2>Порядок работы<span className="g5-wide"> с калькулятором</span></h2>
        <div className="g5-steps">{steps.map(([tab, brief, description]) =>
          <button key={tab} type="button" onClick={() => ui.onAction({ type: "go", tab })}>
            <span className="g5-num">{tab.slice(1)}</span>
            <span><strong>{tabs[tab]}</strong><span className="g5-note">
              <span className="g5-wide">{description}</span><span className="g5-mobile">{brief}</span>
            </span></span>
            <span className="g5-arrow" aria-hidden="true">→</span>
          </button>)}</div>
      </section>
      <section className="g5-card g5-start">
        <h2 className="g5-wide">Начало работы</h2>
        <Go ui={ui} to="T05" primary>Задать целевые позиции</Go>
        <Go ui={ui} to="T06">У меня есть измерения</Go>
        <button type="button" className="g5-link" onClick={() => ui.onAction({ type: "tool", name: "continue" })}>
          Продолжить работу
        </button>
        <h3>Учебный пример</h3>
        <p className="g5-note">Разберите ход расчёта отдельно от своих измерений.</p>
        <button type="button" className="g5-link" onClick={() => ui.onAction({ type: "tool", name: "example" })}>
          Открыть пример
        </button>
      </section>
    </div>
    <div className="g5-actions">
      <span>Справочные вкладки можно пропустить.</span>
      <Go ui={ui} to="T02" /><Go ui={ui} to="T03" />
    </div>
  </>;
}

const editions = ["ГОСТ 27843-2006", "ГОСТ ISO 230-2-2016"];
const topics = [
  ["Основа", "ISO 230-2:1997 с изменениями (предисловие).", "ISO 230-2:2014 (предисловие)."],
  ["Целевые позиции", "При свободном выборе меняйте смещения, чтобы интервалы различались (п. 5.2).",
    "Уточните границы смещения и учитывайте точки коррекции ЧПУ (п. 5.2)."],
  ["Цикл и подача", "Для стандартного цикла используйте рабочую скорость позиционирования (п. 5.1).",
    "Согласуйте подачу и выстой (разд. 7). Ступенчатый цикл описан отдельно в приложении B."],
  ["Неопределённость", "Проверьте требования к погрешности измерений (п. 8.3.2).",
    "Оценку неопределённости рассматривают для каждого параметра (п. 8.2.1, приложение A)."],
  ["Что записать", "Зафиксируйте условия, режим, прибор и результаты (разд. 8).",
    "Уточните также имя контролёра, смещения и сведения о температурной компенсации (п. 8.1)."],
];

export function Standards(ui: UiProps) {
  const [topic, setTopic] = useState(1);
  return <>
    <h1>Сравнение ГОСТ</h1>
    <p className="g5-lead">Обе редакции описывают испытание одной оси. Сверьте выбор с программой испытаний.</p>
    <p className="g5-edition">{ui.view.editionLabel || "Редакция для испытания не подтверждена"}</p>
    <div className="g5-wide">
      <table className="g5-table" aria-label="Сравнение редакций ГОСТ">
        <thead><tr><th scope="col">Что сравниваем</th>{editions.map(e => <th key={e} scope="col">{e}</th>)}</tr></thead>
        <tbody>{topics.map(([name, a, b]) =>
          <tr key={name}><th scope="row">{name}</th><td>{a}</td><td>{b}</td></tr>)}</tbody>
      </table>
    </div>
    <div className="g5-mobile g5-topics">
      <label>Сравнение по теме
        <select value={topic} onChange={e => setTopic(Number(e.target.value))}>
          {topics.map(([name], i) => <option value={i} key={name}>{name}</option>)}
        </select>
        <span className="g5-tiny" aria-hidden="true">{topics[topic][0]}</span>
      </label>
      <div aria-live="polite">{editions.map((edition, i) => <section key={edition} className="g5-card">
        <h2>{edition}</h2><p>{topics[topic][i + 1]}</p>
      </section>)}</div>
    </div>
    <div className="g5-actions">
      <span>Просмотр не меняет редакцию испытания.</span>
      <Go ui={ui} to="T05">К плану оси</Go>
      <Go ui={ui} to="T03" primary>Проверить условия</Go>
    </div>
  </>;
}

const stages = [
  ["До измерений", [
    "Сверьте программу, позиции и запас хода для реверса. Проверьте геометрию, выверку приборов и работу без нагрузки.",
    "Проверьте климат за 12 часов до начала. Дайте станку и приборам стабилизироваться. Исключите сквозняки и прямой нагрев.",
    "Выполните согласованный прогрев. Запишите положения других осей и включённые коррекции.",
  ]],
  ["Во время измерений", [
    "Следите за температурой и дрейфом. Зафиксируйте подачу и выстой. Дождитесь остановки перед отсчётом.",
    "Соблюдайте порядок подходов в обоих направлениях. Направление движения не определяет знак отклонения.",
  ]],
  ["После измерений", [
    "Запишите конечные показания и проверьте полноту серии. Для редакции 2016 проверьте приведение к 20 °C. Влияние среды исследуют отдельно.",
  ]],
] as const;
const labels: Record<FactView["status"], string> = {
  confirmed: "Подтверждено", unknown: "Не указано", deviation: "Есть отклонение", na: "Неприменимо",
};

export function Conditions(ui: UiProps) {
  const { facts } = ui.view;
  return <>
    <h1>Условия испытаний</h1>
    <p className="g5-lead">Проверьте подготовку станка. Фактические условия указывают в сведениях для протокола и в плане оси.</p>
    <div className="g5-columns">
      <div className="g5-card">
        {stages.map(([name, lines], i) => <section key={name} className="g5-stage">
          <span className="g5-num">{i + 1}</span>
          <div><h2>{name}</h2>{lines.map(line => <p key={line}>{line}</p>)}</div>
        </section>)}
      </div>
      <section className="g5-card g5-facts">
        <h2>Данные испытания</h2>
        {!facts.length && <p>Пока нет сведений об условиях.</p>}
        {facts.map(f => <button type="button" key={f.id} data-ux-target={"fact:" + f.id}
          onClick={() => ui.onAction({ type: "go", tab: f.tab, fieldId: f.fieldId })}>
          <strong>{f.label}</strong>
          <span className="g5-badge" data-status={f.status}>{labels[f.status]}</span>
          {f.note && <span className="g5-note">{f.note}</span>}
          <span className="g5-source">{tabs[f.tab]} →</span>
        </button>)}
      </section>
    </div>
    <div className="g5-actions">
      <span>Применимость методики проверяют отдельно.</span>
      <Go ui={ui} to="T05">К целевым позициям</Go>
      <Go ui={ui} to="T04" primary>Внести условия</Go>
    </div>
  </>;
}
