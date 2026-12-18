import { useMemo, useState } from "react";
import { propose, type Proposal } from "../../planning";
import { draft } from "../model";
import { activeTrial, freshSession, planRequest } from "../planModel";
import { placement } from "./review";

export function Targets({ plan, list = false }: { plan: Proposal; list?: boolean }) {
  const layout = useMemo(() => placement(plan), [plan]);
  if (!layout) return null;
  const { section } = plan.request;
  return <>
    <div className="g6-scale" aria-hidden="true">
      <div>{layout.points.map((p,i) => <i key={i} style={{ left: p.percent + "%" }}/>)}</div>
      <span>{section.startMm}</span><span>{section.endMm} мм</span>
    </div>
    {list && <details className="plan-fold">
      <summary>Все позиции ({plan.count}) · мм</summary>
      <ol className="g6-targets">{plan.positions.map((row,i) =>
        <li key={row.positionId}><span>{i+1}</span> <b>{row.executableMm ?? row.rawMm}</b></li>)}</ol>
    </details>}
  </>;
}

export function Accepted({ plan, current, edit }: { plan: Proposal; current: boolean; edit(): void }) {
  const first = plan.positions[0], last = plan.positions.at(-1)!;
  return <section className="g6-card g6-accepted">
    <div className="section-title"><h3 id="plan-accepted" tabIndex={-1}>
      {current ? "План принят" : "Ранее принятые цели"} · ось {plan.request.passport.name}</h3>
      <button className="plan-link" onClick={edit}>{current ? "Изменить план" : "Вернуться к принятому плану"}</button></div>
    {plan.request.ends.left.basis === "Учебный план" && <b>Учебный план · синтетические данные</b>}
    <dl className="g6-stats">
      <div><dt>Полный ход</dt><dd>{plan.request.passport.fullTravelMm} мм</dd></div>
      <div><dt>Первая цель</dt><dd>{first.executableMm ?? first.rawMm} мм</dd></div>
      <div><dt>Последняя цель</dt><dd>{last.executableMm ?? last.rawMm} мм</dd></div>
    </dl>
    <Targets plan={plan} list/>
    <p>{plan.count} поз. × 10 = {plan.count*10} наблюдений. {plan.request.grid
      ? "В матрице указаны координаты по сетке." : "Сетка станка не подтверждена."}</p>
    {current ? <p>Чтобы записать план на устройстве, выберите «Сохранить испытание» и проверьте статус «Сохранено». Затем нажмите «К измерениям».</p>
      : <p className="stale">Условия менялись после принятия. Проверьте и примените план повторно.</p>}
  </section>;
}

// Read-only example. Its synthetic axis never enters the active trial or the commit callback.
export function Illustration() {
  const [example, setExample] = useState<Proposal>();
  const [failed, setFailed] = useState(false);
  async function show() {
    try {
      const req = draft(false), session = freshSession();
      req.inputs.axis.fullTravelMm = "2000";
      const form = { ...session.form, source: "Учебные данные", confirmed: true, system: "Учебная X",
        positive: "Вправо", start: "10", end: "1990", left: "10", right: "1990",
        min: "0", max: "2000", gridOrigin: "0", gridStep: "0.01", choice: "free" as const };
      setExample(await propose(await planRequest(activeTrial(req, session), form)));
    } catch { setFailed(true); }
  }
  return <details className="plan-fold" onToggle={e => { if (e.currentTarget.open && !example) void show(); }}>
    <summary>Учебный пример для хода 2 000 мм</summary>
    <p>Только для просмотра. Синтетическая ось X, участок и цели от 10 до 1 990 мм. Шаг станка 0,01 мм.</p>
    {example && <><b>Минимум и автоподбор · {example.count} позиций</b><Targets plan={example} list/>
      <p>Можно выбрать 11 позиций для 110 наблюдений. Достаточность запаса и охват проверяет инженер.</p></>}
    {failed && <p role="alert">Пример не открылся. Проверьте доступность Web Crypto.</p>}
  </details>;
}
