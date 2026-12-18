import { useState } from "react";
import type { FormView, TabId, UiAction, UiProps } from "../../../src/web/ux03gData/boundary";
import { CalculatorShell, MissingFields, Readiness, type ProtocolProps } from "../../../src/web/ux03gUi";
import { respond, sample } from "./fixture";

function Plan({ view }: UiProps) {
  return <div className="g5-card"><h1>Целевые позиции</h1>
    <p>Стенд · место подключения планировщика</p>
    <label>Ось плана <input data-ux-target="axis" readOnly value={view.axis} /></label>
  </div>;
}
function Measurements({ view }: UiProps) {
  return <div className="g5-card"><h1>Измерения</h1>
    <p>Стенд · место подключения таблицы</p>
    <p>{view.entryMode === "deviation" ? "Отклонения" : view.entryMode === "achieved" ? "Достигнутые координаты" : "Вид ввода не выбран"}</p>
  </div>;
}
const outputs = ["Скачать отчёт PDF", "Предпросмотр PDF", "Распечатать отчёт"];
function Results({ attempt, ...ui }: ProtocolProps & { attempt: (label: string) => void }) {
  return <>
    <h1>Оценка результатов</h1>
    <p className="g5-lead">Стенд проверки реквизитов. Файлы и печать не формируются.</p>
    <div className="g5-columns">
      <section className="g5-card"><Readiness view={ui.view} /></section>
      <section className="g5-card">
        <h2>Предварительный отчёт</h2>
        <div style={{ display: "grid", gap: ".5rem", marginTop: "1rem" }}>
          {outputs.map(label => <button type="button" key={label} data-ux-target={label} onClick={() => attempt(label)}>{label}</button>)}
        </div>
        <MissingFields {...ui} />
        {ui.attemptedTrialId && !ui.view.missing.length && <p>Реквизиты заполнены. Для выдачи нужен актуальный снимок.</p>}
      </section>
    </div>
  </>;
}

type Route = { tab: TabId; target?: string };
export function Harness({ initial = sample(), observe }: { initial?: FormView; observe?: (a: UiAction) => void }) {
  const [view, setView] = useState(initial);
  const [route, setRoute] = useState<Route>({ tab: "T01" });
  const [back, setBack] = useState<Route[]>([]);
  const [output, setOutput] = useState<string>();
  const [tool, setTool] = useState<string>();
  function onAction(a: UiAction) {
    observe?.(a);
    if (a.type === "form") setView(old => respond(old, a.command));
    if (a.type === "go") {
      const target = route.tab === "T07" ? output
        : (document.activeElement as HTMLElement | null)?.dataset.uxTarget;
      setBack(a.fieldId || target?.startsWith("fact:") ? [...back, { tab: route.tab, target }] : []);
      setRoute({ tab: a.tab, target: a.fieldId });
    }
    if (a.type === "return" && back.length) {
      setRoute(back[back.length - 1]);
      setBack(back.slice(0, -1));
    }
    if (a.type !== "tool") return;
    if (a.name === "new" || a.name === "example") {
      setView(sample(a.name === "example"));
      setRoute({ tab: "T01" });
      setBack([]);
      setOutput(undefined);
      setTool(undefined);
    } else if (a.name === "continue") {
      setRoute({ tab: "T06" });
    } else if (a.name === "save") {
      setView(v => ({ ...v, saveLabel: "Сохранено на стенде" }));
    } else {
      const names = { trials: "Мои испытания", open: "Открыть файл", history: "История", transfer: "Передать испытание" };
      setTool(names[a.name]);
    }
  }
  const ui: ProtocolProps = {
    active: route.tab, view, onAction, canReturn: !!back.length, focusId: route.target,
    attemptedTrialId: output ? view.trialId : undefined,
  };
  return <>
    {tool && <div role="status">Стенд · вызвано действие «{tool}» <button type="button" onClick={() => setTool(undefined)}>Закрыть</button></div>}
    <CalculatorShell {...ui} slots={{
      T05: <Plan {...ui} />, T06: <Measurements {...ui} />,
      T07: <Results {...ui} attempt={setOutput} />,
    }} />
  </>;
}
