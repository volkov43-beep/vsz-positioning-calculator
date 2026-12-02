import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  calculateAxis,
  checkAxisInputs,
  isCurrentAxisResult,
  type AxisInputs,
  type AxisRequest,
} from "../core/axis";
import type { Address, CoreIssue, Direction } from "../core/diagnostics";
import { prepareApply, type ActiveTrial, type Proposal } from "../planning";
import { ReportMetadata } from "./ReportMetadata";
import { assessRecord, missingAtRun, newRecord, revise, updateRecord, type TrialRecord, type MetadataChange } from "./reportRecord";
import { Planner } from "./Planner";
import { hasEnteredObservations } from "../planning/changes";
import { blockedPositionEdit, type PositionEditBlock, freshSession, guardCurrent, teachingAxisMismatch, type CommitPlan, type PlanForm, type PlanSession } from "./planModel";
import { Editor } from "./Editor";
import { prepareReport, type ReportSnapshot } from "../reporting/snapshot";
import { ReportOutput } from "./ReportOutput";
import { Method, ViewSettings } from "./Results";
import { Totals, PositionTables } from "./EngineeringTables";
import { Plot, SingleDirection } from "./ReportPlot";
import "./report.css";
import { diagnosticAddress, diagnosticTarget, draft, editorPosition, sampleData, warning, type Success } from "./model";
import "./style.css";
import "./planner.css";

type Page = "Начало" | "Испытание" | "Результаты" | "Отчёт";
type Issue = ReturnType<CoreIssue["diagnostic"]>;
const pages: Page[] = ["Начало", "Испытание", "Результаты", "Отчёт"];

function Mark() {
  return (
    <svg className="mark" viewBox="0 0 52 40" aria-hidden="true">
      <path d="M2 32 14 8h8L10 32zm14 0L28 8h8L24 32zm14 0L42 8h8L38 32z" fill="currentColor" />
    </svg>
  );
}
function Home({ start }: { start: (synthetic: boolean) => void }) {
  return (
    <>
      <section className="hero">
        <div>
          <p className="eyebrow">ГОСТ 27843–2006</p>
          <h1>Калькулятор точности позиционирования</h1>
          <p className="lead">
            Расчёт точности и повторяемости позиционирования одной линейной оси станка с ЧПУ.
          </p>
          <div className="actions">
            <button className="primary" onClick={() => start(true)}>
              Загрузить пример T06
            </button>
            <button onClick={() => start(false)}>Новый расчёт</button>
          </div>
        </div>
        <div className="plan-graphic">
          <div className="diagram-title">
            <b>План позиций</b>
            <span>T06 / ось X</span>
          </div>
          <svg
            viewBox="0 0 440 175"
            role="img"
            aria-label="Пять заданных позиций от 0 до 1000 мм. По пять подходов в двух направлениях."
          >
            <defs>
              <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
                <path d="M20 0H0V20" fill="none" stroke="#38515c" strokeWidth=".7" />
              </pattern>
            </defs>
            <rect width="440" height="175" fill="url(#grid)" />
            <g fill="none" stroke="#8ad2d0" strokeWidth="2">
              <path d="M36 52H305m-8-5 8 5-8 5" />
            </g>
            <text x="320" y="56" fill="#a6e1e0">
              ↑ up
            </text>
            <path d="M36 88H404" stroke="#fff" />
            {sampleData.positions.map((p, i) => (
              <g key={p.id}>
                <path d={`M${36 + 92 * i} 78v20`} stroke="white" />
                <circle cx={36 + 92 * i} cy="88" r="4" fill="#fcc080" />
                <text x={36 + 92 * i} y="115" fill="#fff" textAnchor="middle">
                  {p.targetMm}
                </text>
              </g>
            ))}
            <g fill="none" stroke="#ffc080" strokeWidth="2">
              <path d="M404 143H137m8-5-8 5 8 5" />
            </g>
            <text x="50" y="148" fill="#ffc080">
              ↓ down
            </text>
          </svg>
          <div className="diagram-footer">
            <span>Заданная координата</span>
            <b>мм</b>
          </div>
        </div>
      </section>
      <section className="profile-strip" aria-label="Границы расчёта">
        {[
          ["Объект", "1 линейная ось"],
          ["Полный ход", "до 2 000 мм"],
          ["Измерения", "5 повторов × 2"],
          ["Результат", "12 характеристик"],
        ].map(([term, value]) => (
          <div key={term}>
            <span>{term}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </section>
      <section className="home-note">
        <h2>Синтетический пример T06</h2>
        <p>
          В примере пять позиций и 50 измерений. Рассчитайте ось, затем измените в p03 пятый повтор ↑ с 20 на 0 и
          сравните B и B̄ после пересчёта. T06 демонстрирует арифметику. Учебный план в разделе «Испытание» демонстрирует выбор координат.
        </p>
      </section>
    </>
  );
}
function App() {
  const [page, setPage] = useState<Page>("Начало");
  const [req, setReq] = useState<AxisRequest | null>(null),
    active = useRef<AxisRequest | null>(null);
  const [preview, setPreview] = useState<ReportSnapshot | null>(null);
  const [record, setRecord] = useState<TrialRecord | null>(null);
  const recordRef = useRef<TrialRecord | null>(null);
  function storeRecord(next: TrialRecord) {
    recordRef.current = next;
    setRecord(next);
    setPreview(null);
  }
  const [planning, setPlanning] = useState<PlanSession>(freshSession);
  const planningRef = useRef(planning);
  function installPlanning(next: PlanSession) {
    planningRef.current = next;
    setPlanning(next);
    return next;
  }
  function changePlanForm(form: PlanForm) {
    const s = planningRef.current;
    return installPlanning({ ...s, form, serial: s.serial + 1,
      manualForm: form.example ? (s.form.example ? s.manualForm : s.form) : undefined });
  }
  function changeMetadata(trialId: string, change: MetadataChange) {
    const previous = recordRef.current, live = active.current;
    if (!previous || !live || previous.trialId !== live.trialId || live.trialId !== trialId) return;
    try {
      const next = updateRecord(previous, live.inputs, change);
      if (previous === next) return;
      storeRecord(next);
      if (previous.basisRevision !== next.basisRevision) {
        const session = planningRef.current;
        installPlanning({ ...session, serial: session.serial + 1, receipt: undefined });
      }
      setDirty(true);
      setProblem("");
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Не удалось изменить запись.");
    }
  }
  const [selected, select] = useState("p01"),
    nextId = useRef(6);
  const [chartDirection, setChartDirection] = useState<Direction>("up");
  const [current, setCurrent] = useState<Success | null>(null);
  const [stale, setStale] = useState(false),
    [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false);
  const [inputState, setInputState] = useState("Ожидает проверки"),
    [issue, setIssue] = useState<Issue | null>(null),
    [problem, setProblem] = useState("");
  const [mobile, setMobile] = useState(() => matchMedia("(max-width: 62em)").matches);
  const [confirm, setConfirm] = useState<"sample" | "new" | { positionId: string } | null>(null);
  const [positionBlock, setPositionBlock] = useState<PositionEditBlock | null>(null);
  const dialog = useRef<HTMLDialogElement>(null),
    heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const mq = matchMedia("(max-width: 62em)");
    const handler = () => setMobile(mq.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);
  useEffect(() => {
    if (confirm) dialog.current?.showModal();
    else if (dialog.current?.open) dialog.current.close();
  }, [confirm]);
  useEffect(() => {
    if (!dirty) return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);
  function go(to: Page) {
    setPage(to);
    window.scrollTo(0, 0);
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  }
  function install(r: AxisRequest) {
    active.current = r;
    setReq(r);
  }
  function load(synthetic: boolean) {
    try {
      const r = draft(synthetic);
      install(r);
      storeRecord(newRecord(r.trialId));
      setChartDirection("up");
      installPlanning(freshSession());
      setPositionBlock(null);
      select(r.inputs.positions[0].positionId);
      nextId.current = 6;
      setDirty(false);
      setStale(false);
      setCurrent(null);
      setIssue(null);
      setBusy(false);
      setProblem("");
      setInputState("Ожидает проверки");
      go("Испытание");
    } catch {
      setProblem("Не удалось открыть испытание. Проверьте доступность Web Crypto в этом браузере.");
    }
  }
  function start(synthetic: boolean) {
    if (dirty) setConfirm(synthetic ? "sample" : "new");
    else load(synthetic);
  }
  function edit(inputs: AxisInputs, expected: AxisInputs, acceptedPlan?: PlanSession, bindMissingAxis = false) {
    const prev = active.current;
    if (!prev || prev.inputs !== expected) return false;
    const denied = blockedPositionEdit(prev.inputs, inputs);
    if (denied) {
      setPositionBlock(denied);
      return false;
    }
    if (inputs.axis.name !== prev.inputs.axis.name && prev.inputs.positions.some(hasEnteredObservations) &&
        !(bindMissingAxis && !prev.inputs.axis.name.trim() && inputs.axis.name.trim())) {
      setProblem("Измерения закреплены за текущей осью. Для другой оси начните новое испытание.");
      return false;
    }
    setPositionBlock(null);
    const s = planningRef.current;
    const axisChanged = prev.inputs.axis.name !== inputs.axis.name;
    const travelChanged = prev.inputs.axis.fullTravelMm !== inputs.axis.fullTravelMm;
    const geometryChanged = prev.inputs.positions.length !== inputs.positions.length || inputs.positions.some((p, i) =>
      p.positionId !== prev.inputs.positions[i].positionId || p.targetMm !== prev.inputs.positions[i].targetMm);
    if (acceptedPlan) installPlanning(acceptedPlan);
    else if (axisChanged || travelChanged || geometryChanged) installPlanning({
      ...s, accepted: undefined, receipt: undefined, frame: axisChanged ? null : s.frame,
      serial: s.serial + 1, form: axisChanged || travelChanged ? { ...(s.form.example ? s.manualForm ?? freshSession().form : s.form), example: false, confirmed: false } : s.form,
    });
    if (recordRef.current) storeRecord(revise(recordRef.current, acceptedPlan ? "plan" :
      axisChanged || travelChanged || geometryChanged ? "engineering" : "description"));
    install({ ...prev, inputs, inputRevision: prev.inputRevision + 1, runId: "draft" });
    setDirty(true);
    setBusy(false);
    setStale(stale || !!current || busy);
    setCurrent(null);
    setIssue(null);
    setProblem("");
    setInputState("Ожидает проверки");
    return true;
  }
  const commitPlan: CommitPlan = async (base: ActiveTrial, plan: Proposal, wanted) => {
    const op = await prepareApply(base, plan, plan.version);
    const live = active.current, s = planningRef.current;
    // prepareApply hashed base.inputs. Every editor write replaces this immutable object.
    // No await between this identity/version check and committing the entire candidate.
    if (!wanted() || !guardCurrent(live, s, base, op.guard)) return "conflict";
    if (teachingAxisMismatch(base.inputs.axis, plan, s.form.example)) return "blocked";
    if (op.state === "requires-preservation") return "protected";
    if (op.state === "already-applied") return "already";
    if (op.state !== "ready" && op.state !== "unchanged-inputs") return op.state === "conflict" ? "conflict" : "blocked";
    const accepted = { ...s, accepted: plan, receipt: op.receipt, frame: plan.request.passport.frame };
    if (op.invalidateArithmetic) {
      if (!edit(op.inputs, base.inputs, accepted)) return "protected";
      select(op.inputs.positions.some(p => p.positionId === selected) ? selected : op.inputs.positions[0]?.positionId ?? "");
    } else {
      installPlanning(accepted);
      if (recordRef.current) storeRecord(revise(recordRef.current, "plan"));
      setDirty(true);
    }
    return op.invalidateArithmetic ? "applied" : "conditions";
  };
  function add() {
    if (!req) return;
    let id: string;
    do { id = "p" + String(nextId.current++).padStart(2, "0"); }
    while (req.inputs.positions.some(row => row.positionId === id));
    if (edit({ ...req.inputs, positions: [...req.inputs.positions, editorPosition(id)] }, req.inputs)) select(id);
  }
  function requestRemoval(positionId: string) {
    const row = active.current?.inputs.positions.find(p => p.positionId === positionId);
    if (!row) return;
    if (hasEnteredObservations(row)) setPositionBlock({ positionId, reason: "remove" });
    else setConfirm({ positionId });
  }
  function remove(positionId: string) {
    const inputs = active.current?.inputs;
    if (!inputs) return;
    const rows = inputs.positions.filter(p => p.positionId !== positionId);
    if (rows.length !== inputs.positions.length && edit({ ...inputs, positions: rows }, inputs))
      select(rows[0]?.positionId ?? "");
  }
  function check() {
    if (!req) return;
    const v = checkAxisInputs(req.inputs);
    setProblem("");
    setIssue(v.valid ? null : v.issue.diagnostic("check-" + req.inputRevision));
    setInputState(
      v.valid ? "Проверены" : v.issue.stage === "parse" ? "Ошибка ввода" : "Проверка остановлена",
    );
  }
  async function run() {
    if (!active.current || !recordRef.current) return;
    const review = assessRecord(recordRef.current, active.current.inputs, planningRef.current);
    const submitted = { ...active.current, runId: crypto.randomUUID(), missingReportFields: missingAtRun(review, recordRef.current) };
    install(submitted);
    setPreview(null);
    setBusy(true);
    setIssue(null);
    setProblem("");
    setCurrent(null);
    try {
      const r = await calculateAxis(submitted);
      if (active.current !== submitted) return;
      if (r.state === "research-computed") {
        const fresh = await isCurrentAxisResult(r, submitted);
        if (active.current !== submitted) return;
        if (!fresh) {
          setStale(true);
          return;
        }
        setInputState("Проверены");
        setStale(false);
        setCurrent(r);
        go("Результаты");
      } else {
        setIssue(r.errors[0]);
        setInputState(
          r.inputStatus === "valid"
            ? "Проверены"
            : r.state === "notStarted"
              ? "Ошибка ввода"
              : "Проверка остановлена",
        );
      }
    } catch {
      if (active.current === submitted)
        setProblem(
          "Расчёт прерван. Ввод сохранён в открытой вкладке. Повторите попытку в защищённом контексте браузера.",
        );
    } finally {
      if (active.current === submitted) setBusy(false);
    }
  }
  function focusInput(f: Address) {
    if (f.positionId) select(f.positionId);
    setPage("Испытание");
    requestAnimationFrame(() => {
      document.getElementById(diagnosticTarget(f))?.focus();
    });
  }
  const removeTarget = confirm && typeof confirm === "object" ? confirm.positionId : null;
  const removeInput = req?.inputs.positions.find(row => row.positionId === removeTarget);
  const assessment = req && record ? assessRecord(record, req.inputs, planning) : null;
  const viewingOutput = page === "Результаты" || page === "Отчёт";
  const snapshot = preview && preview.record.recordRevision === record?.recordRevision &&
    preview.runKey.runId === current?.key.runId && preview.runKey.inputDigest === current?.key.inputDigest ? preview : null;
  useEffect(() => {
    if (!viewingOutput || !req || !record || !current || snapshot) return;
    let cancelled = false;
    const live = () => !cancelled && active.current === req && recordRef.current === record;
    prepareReport(record, req, current, planningRef.current, live).then(next => {
      if (!live()) return;
      if (next) setPreview(next);
      else setProblem("Текущий расчёт не удалось подтвердить. Проверьте измерения и повторите расчёт.");
    }).catch(() => {
      if (live()) setProblem("Не удалось связать исходные данные и результаты для отчёта.");
    });
    return () => { cancelled = true; };
  }, [viewingOutput, req, record, current, snapshot]);
  return (
    <>
      <a className="skip" href="#main">
        К содержанию
      </a>
      <header>
        <div className="bar">
          <div className="brand">
            <Mark />
            <b>ВСЗ</b>
            <span>Вятский станкостроительный завод</span>
          </div>
          <span className="mode">Демонстрационный режим</span>
        </div>
      </header>
      <nav aria-label="Разделы калькулятора">
        <div>
          {pages.map((p) => (
            <button
              key={p}
              aria-current={page === p ? "page" : undefined}
              disabled={p !== "Начало" && !req}
              onClick={() => go(p)}
            >
              {p}
            </button>
          ))}
        </div>
      </nav>
      <main id="main">
        <div className="notice">
          <strong aria-hidden="true">i</strong>
          <span>{warning}</span>
        </div>
        {page === "Начало" ? (
          <Home start={start} />
        ) : (
          req && record && assessment && (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">
                    {req.origin.kind === "synthetic" ? "T06 · Синтетические данные" : "Ручной ввод"}
                  </p>
                  <h1 ref={heading} tabIndex={-1}>
                    {page === "Испытание"
                      ? "Испытание оси"
                      : page === "Результаты"
                        ? "Результаты расчёта"
                        : "Расчётный отчёт"}
                  </h1>
                </div>
                <span className="revision">Редакция {req.inputRevision}</span>
              </div>
              {stale && !current && (
                <p className="stale" role="status">
                  Данные изменены — требуется пересчёт
                </p>
              )}
              {page === "Испытание" && (
                <>
                  <Editor
                    key={req.trialId}
                    planner={<><ReportMetadata inputs={req.inputs} record={record} planning={planning} assessment={assessment} save={change => changeMetadata(req.trialId, change)}/>
                      <Planner req={req} session={planning} change={changePlanForm} commit={commitPlan}/></>}
                    inputs={req.inputs}
                    mobile={mobile}
                    selected={selected}
                    select={select}
                    change={inputs => edit(inputs, req.inputs)}
                    bindMissingAxis={name => edit({ ...req.inputs, axis: { ...req.inputs.axis, name } }, req.inputs, undefined, true)}
                    positionBlock={positionBlock}
                    add={add}
                    remove={requestRemoval}
                    issue={issue}
                    focusInput={focusInput}
                    blocked={() => {
                      setInputState("Требуются исправления");
                      setProblem("");
                    }}
                    check={check}
                    run={run}
                    stale={stale}
                    busy={busy}
                  />
                  <section className="panel">
                    <h2>Проверка испытания</h2>
                    {issue && (
                      <div className="error" id="issue">
                        <strong id="issue-message" role="alert"><span aria-hidden="true">⚠ </span>{issue.message}</strong>
                        <p className="issue-address">{diagnosticAddress(issue.field)}</p>
                        <button onClick={() => focusInput(issue.field)}>
                          {issue.field.direction && !issue.field.repeat ? "К серии измерений" : "К полю ввода"}
                        </button>
                        <p>{issue.action}</p>
                        <details>
                          <summary>Технические сведения</summary>
                          <code>{issue.code}{issue.reason === issue.code ? "" : " · " + issue.reason}</code>
                          <p>{issue.field.field}</p>
                        </details>
                      </div>
                    )}
                    <dl className="facts" aria-live={issue ? "off" : "polite"}>
                      <div>
                        <dt>Исходные числа</dt>
                        <dd>{inputState}</dd>
                      </div>
                      <div>
                        <dt>Вычисление</dt>
                        <dd>
                          {busy
                            ? "Выполняется"
                            : current
                              ? "Выполнено"
                              : issue?.runId.startsWith("check-")
                                ? "Ожидает запуска"
                                : issue && issue.category === "arithmetic"
                                  ? "Отказ"
                                  : issue || inputState === "Требуются исправления"
                                    ? "Заблокировано"
                                    : "Ожидает запуска"}
                        </dd>
                      </div>
                      <div>
                        <dt>Применимость процедуры</dt>
                        <dd>
                          {assessment.applicability}
                        </dd>
                      </div>
                      <div>
                        <dt>Оформление отчёта</dt>
                        <dd>{assessment.completeness} · {assessment.filled} из {assessment.total}</dd>
                      </div>
                      <div>
                        <dt>Численная политика</dt>
                        <dd>vsz-num-0.2 · бюджет преобразования входов не утверждён</dd>
                      </div>
                    </dl>
                    {assessment.reasons.length > 0 && <details>
                      <summary>Основания оценки применимости</summary>
                      <ul>{assessment.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
                    </details>}
                  </section>
                </>
              )}
              {page !== "Испытание" && !current && (
                <section className="panel">
                  <h2>Нет актуального результата</h2>
                  <p>Откройте измерения и запустите расчёт текущей редакции.</p>
                  <button onClick={() => go("Испытание")}>К измерениям</button>
                </section>
              )}
              {page === "Результаты" && current && (
                <>
                  <div className="actions result-actions">
                    <span>
                      Ось {req.inputs.axis.name} · {current.positionCount} позиций ·{" "}
                      {current.observationCount} наблюдений
                    </span>
                    {req.origin.kind === "synthetic" && req.inputs.positions.some((p) => p.positionId === "p03") ? (
                      <button onClick={() => focusInput({ positionId: "p03", direction: "up", repeat: 5, field: "raw" })}>
                        Изменить p03 ↑ №5
                      </button>
                    ) : (
                      <button onClick={() => go("Испытание")}>Изменить измерения</button>
                    )}
                  </div>
                  <ViewSettings record={record} change={(view, enabled) =>
                    changeMetadata(record.trialId, { view, enabled })} />
                  {snapshot && (
                    <>
                      <Totals snapshot={snapshot} />
                      <Plot snapshot={snapshot} mode="both" selected={selected} select={select} />
                      <SingleDirection snapshot={snapshot} mode={chartDirection} setMode={setChartDirection} />
                      <PositionTables snapshot={snapshot} />
                      <Method snapshot={snapshot} />
                      <button onClick={() => go("Отчёт")}>Открыть предварительный отчёт</button>
                    </>
                  )}
                </>
              )}
              {page === "Отчёт" && current && snapshot && <ReportOutput key={snapshot.reportId} snapshot={snapshot}
                isLive={() => active.current === req && recordRef.current === record}
                validate={() => isCurrentAxisResult(snapshot.result, req)} />}
              {viewingOutput && current && !snapshot && !problem && <p role="status">Подготовка результатов…</p>}
            </>
          )
        )}
        {problem && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
      </main>
      <footer>
        <b>ВСЗ</b>
        <span>Измерения обрабатываются в этой вкладке</span>
      </footer>
      <dialog ref={dialog} aria-labelledby="dialog-title" aria-describedby="dialog-message" onCancel={() => setConfirm(null)}>
        <h2 id="dialog-title">{removeTarget ? "Удалить позицию " + removeTarget + "?" : "Заменить текущее испытание?"}</h2>
        <p id="dialog-message">
          {removeTarget
            ? (removeInput?.targetMm.trim() ? "Координата " + removeInput.targetMm + " мм. " : "Координата не указана. ") +
              "Все десять полей измерений этой позиции будут удалены из рабочей копии."
            : "Введённые изменения будут потеряны."}
        </p>
        <div className="actions">
          <button autoFocus onClick={() => setConfirm(null)}>
            Отмена
          </button>
          <button
            className="primary"
            onClick={() => {
              const action = confirm;
              setConfirm(null);
              if (!action) return;
              if (typeof action === "object") remove(action.positionId);
              else load(action === "sample");
            }}
          >
            Подтвердить
          </button>
        </div>
      </dialog>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
