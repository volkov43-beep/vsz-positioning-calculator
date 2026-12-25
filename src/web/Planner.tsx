import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AxisRequest } from "../core/axis";
import { editCoordinate, exampleRows, maxPositions, propose, proposeRows, recommendCount, sourceRow, type PlanRow } from "../planning";
import { activeTrial, emptyPlanForm, passport, planRequest, protectionMessage, teachingAxisMismatch, teachingForm, type CommitPlan, type PlanForm, type PlanSession } from "./planModel";
import { addressLink, focusPlanField, MethodHelp, PlanSettings } from "./PlanSettings";
import { PlanPreview } from "./PlanPreview";
import { Accepted, Illustration, Targets } from "./ux03gPlan/Overview";
import { blankRow, countValue, manualRows, matchingPlan, orderByTarget, outdated, reopen, unsupported } from "./ux03gPlan/review";

import type { Port } from "./ux06/measure/contract";
import { Teaching } from "./ux06/measure/Teaching";
import { PlanEdits } from "./ux03gPlan/edits";

interface Props {
  port?: Port;
  edits?: PlanEdits;
  reservedIds?: ReadonlySet<string>;
  req: AxisRequest;
  session: PlanSession;
  change: (form: PlanForm) => PlanSession | null;
  commit: CommitPlan;
}
type Mode = "generate" | "manual" | "example" | "matrix" | "check" | "restore";

export function Planner({ port, req, session, change, commit, edits: owner, reservedIds = new Set<string>() }: Props) {
  const [standalone] = useState(() => new PlanEdits(req.trialId));
  const edits = owner ?? standalone;
  useSyncExternalStore(edits.subscribe, edits.version, edits.version);
  const preview = edits.proposal?.preview;
  const focusAfterRender = useRef("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [replacement, setReplacement] = useState<Mode>();
  const ticket = useRef(0);
  const { form, receipt } = session;
  const active = activeTrial(req, session, reservedIds);
  const pass = passport(req.inputs.axis, form);
  const restriction = unsupported(req.inputs);
  const rec = recommendCount({ ...pass, kind: req.inputs.axis.kind });
  const minimum = restriction ? null : rec.minimum;
  const requested = countValue(form.count, minimum);
  const plan = preview?.plan;
  const stale = !!preview && outdated(active, preview.plan, preview.inputs);
  const dirty = !!preview && (preview.dirty || preview.plan.request.base.conditionsVersion !== active.conditionsVersion);
  const checked = !!plan && !dirty && !stale;
  const accepted = matchingPlan(req,session);
  const current = !!accepted && receipt?.trialId === req.trialId && receipt.proposalVersion === accepted.version
    && receipt.conditionsVersion === accepted.request.base.conditionsVersion && receipt.conditionsVersion === active.conditionsVersion;
  const selected = preview?.rows.length || (!preview && current ? accepted.count : requested);
  const errors = new Set<string>();
  if (checked) for (const f of plan.findings) for (const a of f.addresses) {
    const link = addressLink(a, []);
    if (link) errors.add(link[0]);
  }
  const state = stale ? "Предложение устарело" : dirty ? "Есть правки" : restriction || plan && plan.state !== "draft"
    ? "Нужна проверка" : plan ? "Предпросмотр" : accepted ? current ? "Принят" : "Условия изменены" : "План не принят";

  useLayoutEffect(() => () => { ticket.current++; edits.interrupt(); }, [edits]);
  useLayoutEffect(() => {
    if (preview && focusAfterRender.current) {
      focusPlanField(focusAfterRender.current);
      focusAfterRender.current = "";
    }
  }, [preview]);
  function invalidate() { ticket.current++; setPending(false); setMessage(""); setReplacement(undefined); }
  function settings(next: PlanForm) {
    if (!change(next)) return false;
    edits.interrupt();
    invalidate();
    return true;
  }
  function dismiss(text: string) {
    invalidate(); edits.dismiss(); setMessage(text);
  }
  function cancel() {
    if (form.example && edits.priorExample && !change(edits.priorExample)) return;
    dismiss("Предложение отменено. Матрица измерений сохранена.");
    focusPlanField("plan-propose");
  }

  async function inspect(mode: Mode, confirmed = false) {
    if (pending || restriction || (mode === "check" && (!preview || stale))) return;
    if (!confirmed && mode !== "check" && preview?.changed) {
      setReplacement(mode);
      requestAnimationFrame(() => focusPlanField("plan-keep"));
      return;
    }
    setReplacement(undefined);
    const count = countValue(form.count, minimum ?? 5);
    if (mode === "manual" && !count) {
      setMessage("Для ручного ввода укажите от 2 до 2048 строк или очистите количество.");
      focusPlanField("plan-count"); return;
    }
    let source = session;
    if (mode === "example" || mode === "restore" && accepted && !current) {
      const next = change(mode === "example" ? teachingForm() : reopen(accepted!));
      if (!next) return;
      if (mode === "example" && !form.example) edits.priorExample = form;
      source = next;
    }
    const id = ++ticket.current;
    edits.mark("checking",req,source,preview);
    setMessage(""); setPending(true);
    try {
      const request = await planRequest(activeTrial(req, source, reservedIds), source.form);
      const rows = mode === "check" ? preview!.rows : mode === "manual" ? manualRows(count!, form)
        : mode === "example" ? exampleRows : mode === "restore" ? accepted!.positions.map(sourceRow)
        : req.inputs.positions.map(p => ({ positionId: p.positionId, rawMm: p.targetMm, origin: "manual" as const }));
      const result = mode === "generate" ? await propose(request, reservedIds) : await proposeRows(request, rows, reservedIds);
      if (id !== ticket.current) return;
      const nextRows = result.positions.map(sourceRow);
      focusAfterRender.current = nextRows.length && mode !== "check" ? "plan-row-0" : "plan-preview-title";
      edits.mark(mode === "manual" ? "editing" : "reviewed",req,source,{
        series: mode === "check" ? preview!.series : edits.version(),
        plan: result, inputs: req.inputs, rows: nextRows, dirty: mode === "manual",
        initial: mode === "check" ? preview!.initial : nextRows, changed: mode === "check" && preview!.changed });
    } catch {
      if (id === ticket.current) setMessage("Проверка плана прервана. Проверьте доступность Web Crypto и повторите попытку.");
    } finally { if (id === ticket.current) { edits.interrupt(); setPending(false); } }
  }

  function revise(rows: PlanRow[], initial = preview!.initial) {
    invalidate();
    edits.mark("editing",req,session,{ ...preview!, rows, initial, dirty: true, changed: true });
  }
  function edit(i: number, raw?: string) {
    if (!preview) return;
    revise(preview.rows.map((r,j) => j !== i ? r : raw === undefined ? preview.initial[i] : editCoordinate(r,raw)));
  }
  function resize(remove?: number) {
    if (!preview) return;
    const update = (rows: PlanRow[]) => remove === undefined ? [...rows, blankRow()] : rows.filter((_,i) => i !== remove);
    const rows = update(preview.rows);
    if (rows.length < 2 || rows.length > maxPositions || !settings({ ...form, count: String(rows.length) })) return;
    revise(rows, update(preview.initial));
  }
  function sort() {
    if (!preview) return;
    const order = orderByTarget(preview.rows);
    if (!order) { void inspect("check"); return; }
    revise(order.map(i => preview.rows[i]), order.map(i => preview.initial[i]));
  }
  async function apply() {
    if (!checked || pending || restriction || plan.state !== "draft" || teachingAxisMismatch(req.inputs.axis, plan, form.example)) return;
    const id = ++ticket.current;
    const wanted = () => id === ticket.current;
    edits.mark("applying",req,session,preview);
    setPending(true);
    try {
      const result = await commit(active,plan,wanted);
      if (!wanted()) return;
      if (result === "applied" || result === "conditions" || result === "already") {
        dismiss(result === "applied" ? "План применён. Цели переданы в матрицу." : result === "conditions" ?
          "Условия плана обновлены. Числовые входы сохранены." : "Этот план уже применён.");
        requestAnimationFrame(() => focusPlanField("plan-accepted"));
      } else {
        setMessage(result === "protected" ? protectionMessage : "Применение остановлено. Проверьте актуальные данные и предложение.");
        requestAnimationFrame(() => focusPlanField("plan-message"));
      }
    } catch { if (wanted()) setMessage("Применение прервано. Действующие измерения сохранены."); }
    finally { if (wanted()) { edits.interrupt(); setPending(false); } }
  }

  const planActions = <div className="actions plan-actions">
          <button id="plan-propose" data-ux-target="propose" className={port && (preview || current) ? "" : "primary"} disabled={pending || !!restriction} onClick={() => inspect("generate")}>Предложить координаты</button>
          <button disabled={pending || !!restriction} onClick={() => inspect("manual")}>Ввести вручную</button>
          <button disabled={pending || !!restriction} onClick={() => inspect("matrix")}>Проверить план из матрицы</button>
        </div>;
  const settingsBlock = <>
    <div className="g6-layout">
      <div className="g6-card"><PlanSettings form={form} change={settings} minimum={minimum} invalid={errors}/></div>
      <div className="g6-card plan-recommend">
        <h3>Подбор для оси {pass.name || "—"}</h3>
        <p>Полный ход · <b>{pass.fullTravelMm?.trim() ? pass.fullTravelMm + " мм" : "не указан"}</b></p>
        <dl className="g6-stats" aria-live="polite">
          <div><dt>Минимум</dt><dd>{minimum ?? "—"}</dd></div>
          <div><dt>Рекомендуем</dt><dd>{minimum ?? "—"}</dd></div>
          <div><dt>{preview?.rows.length ? "В таблице" : "Выбрано"}</dt><dd>{selected ?? "—"}</dd></div>
        </dl>
        <p>По 5 подходов в каждом направлении{selected ? " · " + selected + " × 10 = " + selected*10 + " наблюдений" : ""}.</p>
        {minimum ? <p>Для полного хода нужно не менее {minimum} позиций. Подбор предлагает этот минимум. Для более подробной проверки укажите больше.</p> : <p className="g6-note">{restriction || (rec.profile.state === "outside"
            ? rec.profile.message + " Нужна другая методика." : !pass.fullTravelMm?.trim()
              ? "Введите полный ход в поле над планировщиком. Размах целей его не заменяет."
              : rec.findings[0]?.message)}</p>}
        {requested && minimum && requested < minimum && <p className="stale">Добавьте ещё {minimum-requested} поз. до минимума.</p>}
        {form.count && !requested && <p role="alert">Количество должно быть целым числом от 2 до 2048.</p>}
        {checked && <Targets plan={plan}/>}
        {checked && plan.state === "draft" && <button className="plan-link" onClick={() => focusPlanField("plan-preview-title")}>
          Просмотреть и изменить координаты</button>}
        <details className="plan-fold"><summary>Как выбрано количество</summary>
          <p>На каждый метр полного хода L нужно 5 целей, всего не менее 5. Для L в мм берём большее из 5 и 5 × L / 1000 с округлением вверх.</p>
          <p>При 2 000 мм минимум равен 10. Вариант с 11 позициями даёт 110 наблюдений. Проверяйте также охват участка и подход к краям.</p>
        </details>
        {!port && planActions}
        <p className="hint">Предложение остаётся в памяти при переходе между разделами. До смены испытания примените или отмените его. Закрытие окна удалит неприменённые правки.</p>
        <button className="plan-link" disabled={pending || !!restriction} onClick={() => inspect("example")}>Учебный план 40–960 мм</button>
        {port ? <Teaching/> : <Illustration/>}
      </div>
    </div>
    <p className="g6-note">Подбор геометрии · демо 2006, линейная ось до 2 000 мм включительно. Редакция 2016 только для справки.
      Для угловых осей и другого цикла нужна отдельная методика. Сохранение геометрии не подтверждает применимость методики.</p>
  </>;
  return <section className="panel planner" aria-labelledby="planner-title">
    <div className="section-title"><h2 id="planner-title">План целевых позиций</h2>
      <span className="g6-status" role="status">{state}</span></div>
    {message && <p id="plan-message" className="plan-message" tabIndex={-1} role="status">{message}</p>}
    {accepted && !preview && (port && current ? <div className="m-overview">
      <div className="section-title">
        <h3 id="plan-accepted" tabIndex={-1}>Ось {pass.name} · {accepted.count} поз. × 5 подходов × 2 направления</h3>
        <button className="m-link" onClick={()=>inspect("restore")}>Изменить план</button>
      </div>
      <p>{pass.frame?.system || "Система не указана"} · плюс {pass.frame?.positiveDirection || "не указан"} · участок {form.start}…{form.end} мм ·
        {" "}{accepted.count*10} отсчётов</p>
      <Targets plan={accepted}/>
      <p className="hint">{accepted.request.grid?"Показаны цели по сетке станка.":"Сетка станка не подтверждена."}
        {" "}Принятие плана не подтверждает применимость методики.</p>
    </div> : <Accepted plan={accepted} current={current} edit={() => inspect("restore")}/>)}
    {form.example && <p className="stale">Учебный план для оси X с ходом 1 000 мм. Достижимость на станке не подтверждена.
      <button className="plan-link" onClick={() => {
        if (!settings(session.manualForm ?? emptyPlanForm())) return;
        dismiss("Открыты параметры текущего испытания.");
      }}>К параметрам испытания</button></p>}
    {port && current && !preview && <div className="m-targets" tabIndex={0} role="region" aria-label="Принятые позиции в миллиметрах">
      {accepted?.positions.map((r,i)=><span key={r.positionId}><small>№ {i+1}</small>{r.executableMm??r.rawMm}</span>)}
    </div>}
    {port ? <>
      {planActions}
      <details className="m-fold m-engineering" open={!current || !!errors.size || !!restriction}>
        <summary>Настройки плана, сетка и реверс</summary>
        {settingsBlock}
      </details>
    </> : settingsBlock}
    {replacement && <div className="stale" role="alert">Заменить отредактированное предложение? Действующая матрица останется прежней.
      <div className="actions"><button id="plan-keep" onClick={() => setReplacement(undefined)}>Оставить правки</button>
        <button onClick={() => inspect(replacement,true)}>Заменить предложение</button></div></div>}
    {!preview && edits.proposal && !pending && <p className="stale" role="alert">
      Проверка прервана. Повторите подбор или отмените предложение. <button onClick={cancel}>Отмена</button>
    </p>}
    {preview && <PlanPreview key={preview.series} plan={preview.plan} teaching={form.example} active={active} rows={preview.rows} initial={preview.initial}
      edits={dirty} stale={stale} pending={pending || !!restriction || !!replacement} edit={edit} resize={resize} sort={sort}
      check={() => inspect("check")} apply={apply} cancel={cancel}/>}
    <MethodHelp/>
  </section>;
}
