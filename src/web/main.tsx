import { StrictMode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import logo from "./assets/vsz-round.webp?inline";
import { createRoot } from "react-dom/client";
import {
  calculateAxis,
  checkAxisInputs,
  isCurrentAxisResult,
  type AxisInputs,
  type AxisResult,
  type AxisRequest,
} from "../core/axis";
import type { Address, CoreIssue, Direction } from "../core/diagnostics";
import { prepareApply, type ActiveTrial, type Proposal } from "../planning";
import { ReportMetadata } from "./ReportMetadata";
import { assessRecord, missingAtRun, newRecord, revise, updateRecord, type TrialRecord, type MetadataChange } from "./reportRecord";
import { Planner } from "./Planner";
import { nextRevision, revisionLimitMessage } from "../planning/revision";
import { hasEnteredObservations } from "../planning/changes";
import { blockedPositionEdit, type PositionEditBlock, freshSession, guardCurrent, teachingAxisMismatch, type CommitPlan, type PlanForm, type PlanSession } from "./planModel";
import { Editor } from "./Editor";
import { prepareReport, type ReportSnapshot } from "../reporting/snapshot";
import { documentReadiness, type RequiredField } from "../reporting/readiness";
import { ReportReadiness } from "./ReportReadiness";
import { ReportOutput } from "./ReportOutput";
import { Method, ViewSettings } from "./Results";
import { Totals, PositionTables } from "./EngineeringTables";
import { Plot, SingleDirection } from "./ReportPlot";
import "./report.css";
import { diagnosticAddress, diagnosticTarget, draft, editorPosition, sampleData, warning, type Success } from "./model";
import "./style.css";
import "./planner.css";

import { IndexedTrialRepository, type LocalTrial, type TrialListing } from "../storage/indexedDb";
import { restoreTrial } from "../storage/trial";
import { LocalSession, type LocalSources } from "./localSession";
import { LocalTrialList, SaveControls, LastTrial, LeaveTrialDialog, type DeleteSelection } from "./LocalTrials";
import { countEntered } from "../storage/trial";
import { rememberInputTargets, rememberPlanTargets, rememberPositionIds } from "../storage/positionHistory";
import { TrialExchange, type FileOpening } from "./TrialExchange";
import { TrialHistory } from "./TrialHistory";
import { useTrialCatalogue, valueOf } from "./trialCatalogue";
import { useTrialNaming } from "./TrialNaming";
import { ReportView } from "./ReportView";
import "./corporate.css";
import "./trial-workflow.css";

type Page = "Мои испытания" | "Начало" | "Испытание" | "Результаты" | "Отчёт";
type Issue = ReturnType<CoreIssue["diagnostic"]>;
const pages: Page[] = ["Начало", "Испытание", "Результаты", "Отчёт", "Мои испытания"];

function Home({ start }: { start: (synthetic: boolean) => void }) {
  return (
    <section className="home-card" aria-labelledby="home-title">
      <div className="hero">
        <div className="hero-copy">
          <p className="eyebrow">ГОСТ 27843–2006</p>
          <h1 id="home-title">Калькулятор точности позиционирования</h1>
          <p className="lead">Расчёт точности и повторяемости позиционирования одной линейной оси станка с ЧПУ.</p>
          <div className="actions">
            <button className="primary" onClick={() => start(false)}>Новый расчёт</button>
            <button onClick={() => start(true)}>Загрузить пример T06</button>
          </div>
        </div>
        <figure className="plan-graphic">
          <figcaption className="diagram-title"><b>План позиций</b><span>T06 / ось X</span></figcaption>
          <svg viewBox="0 0 440 188" role="img" aria-label="Пять заданных позиций от 0 до 1000 мм. По пять подходов в двух направлениях.">
            <defs>
              <pattern id="grid" width="23" height="23" patternUnits="userSpaceOnUse">
                <path d="M23 0H0V23" fill="none" stroke="#3D5A85" strokeWidth=".6" />
              </pattern>
            </defs>
            <rect width="440" height="188" fill="url(#grid)" />
            <g stroke="#91BCD9" fill="none" strokeWidth="2"><path d="M36 45H311m-8-5 8 5-8 5" /></g>
            <text x="325" y="49" fill="#D8E8F7">↑ up</text>
            <path d="M36 95H404" stroke="white" />
            {sampleData.positions.map((p, i) => (
              <g key={p.id} transform={`translate(${36 + 92 * i},0)`}>
                <path d="M0 55V81m0 28v14" stroke="#798DA8" strokeDasharray="3 3" />
                <circle cy="95" r="7" fill="#0F2440" stroke="white" strokeWidth="2" />
                <circle cy="95" r="2" fill="white" />
                <text y="140" fill="white" textAnchor="middle">{p.targetMm}</text>
              </g>
            ))}
            <path d="M404 169H127m8-5-8 5 8 5" fill="none" stroke="#FFBEAE" strokeDasharray="6 3" strokeWidth="2" />
            <text x="38" y="174" fill="#FFCEBF">↓ down</text>
          </svg>
          <div className="diagram-footer"><span>Заданная координата</span><b>мм</b></div>
        </figure>
      </div>
      <dl className="profile-strip" aria-label="Границы расчёта">
        {[["Объект", "1 линейная ось"], ["Полный ход", "до 2 000 мм"], ["Измерения", "5 повторов × 2"], ["Результат", "12 характеристик"]].map(([term, value]) => (
          <div key={term}><dt>{term}</dt><dd>{value}</dd></div>
        ))}
      </dl>
    </section>
  );
}
function App() {
  const [page, setPage] = useState<Page>("Начало");
  const [req, setReq] = useState<AxisRequest | null>(null),
    active = useRef<AxisRequest | null>(null);
  const previewRef = useRef<ReportSnapshot | null>(null);
  const [preview, setPreview] = useState<ReportSnapshot | null>(null);
  const [record, setRecord] = useState<TrialRecord | null>(null);
  const [showReportErrors, setShowReportErrors] = useState(false);
  const recordRef = useRef<TrialRecord | null>(null);
  function storeRecord(next: TrialRecord) {
    recordRef.current = next;
    setRecord(next);
    previewRef.current = null;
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
    const serial = nextRevision(s.serial);
    if (serial === null) {
      setProblem(revisionLimitMessage);
      return null;
    }
    const next = installPlanning({ ...s, form, serial,
      manualForm: form.example ? (s.form.example ? s.manualForm : s.form) : undefined });
    changed();
    setProblem("");
    return next;
  }
  function changeMetadata(trialId: string, change: MetadataChange) {
    const previous = recordRef.current, live = active.current;
    if (!previous || !live || previous.trialId !== live.trialId || live.trialId !== trialId) return;
    try {
      const next = updateRecord(previous, live.inputs, change);
      if (previous === next) return;
      if (previous.basisRevision !== next.basisRevision) {
        const session = planningRef.current;
        const serial = nextRevision(session.serial);
        if (serial === null) {
          setProblem(revisionLimitMessage);
          return;
        }
        installPlanning({ ...session, serial, receipt: undefined });
      }
      storeRecord(next);
      changed();
      setProblem("");
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Не удалось изменить запись.");
    }
  }
  const usedIds = useRef(new Set<string>());
  const historicalIds = useRef(new Set<string>());
  const [selected, select] = useState("p01"),
    nextId = useRef(6);
  const [chartDirection, setChartDirection] = useState<Direction>("up");
  const [current, setCurrent] = useState<Success | null>(null);
  const [stale, setStale] = useState(false),
    [busy, setBusy] = useState(false);
  const [inputState, setInputState] = useState("Ожидает проверки"),
    [issue, setIssue] = useState<Issue | null>(null),
    [problem, setProblem] = useState("");
  const [mobile, setMobile] = useState(() => matchMedia("(max-width: 62em)").matches);
  const [confirm, setConfirm] = useState<{ positionId: string } | null>(null);
  const [opening, setOpening] = useState(0);
  const [confirmAgain, setConfirmAgain] = useState<DeleteSelection | null>(null);
  const [leave, setLeave] = useState<{ proceed: (choice: "clean" | "saved" | "discard") => void } | null>(null);
  const coordinateBuffer = useRef<string | null>(null);
  const [operationBusy, setOperationBusy] = useState(false);
  const actionLock = useRef(false);
  const [database] = useState(() => new IndexedTrialRepository({ onVersionChange: () =>
    setProblem("Версия локальной базы изменилась. Открытые правки остались в этой вкладке. Обновите список перед сохранением.") }));
  const [local] = useState(() => new LocalSession(database, () => previewRef.current));
  const saved = useSyncExternalStore(local.subscribe, local.getSnapshot);
  const pendingHistory = saved.state === "conflict" || leave ? local.pendingHistory() : undefined;
  const catalogue = useTrialCatalogue(database, page === "Начало" || page === "Мои испытания", saved.savedAt);
  function changed() {
    if (active.current && recordRef.current)
      local.changed({ request: active.current, record: recordRef.current, planning: planningRef.current });
  }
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
    if (!saved.dirty && saved.state !== "saving") return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [saved.dirty, saved.state]);
  function go(to: Page) {
    coordinateBuffer.current = null;
    setPage(to);
    window.scrollTo(0, 0);
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  }
  function install(r: AxisRequest) {
    active.current = r;
    setReq(r);
  }
  function showTrial(sources: LocalSources, stored?: LocalTrial, file?: FileOpening) {
    const request = sources.request;
    install(request);
    storeRecord(sources.record);
    setShowReportErrors(false);
    installPlanning(sources.planning);
    setOpening(n => n + 1);
    setChartDirection("up");
    setPositionBlock(null);
    setConfirm(null);
    select(request.inputs.positions[0]?.positionId ?? "");
    nextId.current = 6;
    usedIds.current = new Set(request.inputs.positions.map(p => p.positionId));
    const payload = stored?.payload ?? file?.payload;
    historicalIds.current = new Set(stored?.checkpointTargetIds);
    if (payload) {
      rememberPositionIds(usedIds.current, payload);
      rememberPositionIds(historicalIds.current, payload, "history");
    }
    for (const id of stored?.checkpointPositionIds ?? []) usedIds.current.add(id);
    if (stored) local.open(stored);
    else if (file) local.openFile(sources, file.payload, file.generation);
    else local.start(sources);
    setStale(false);
    setCurrent(null);
    setIssue(null);
    setBusy(false);
    setProblem("");
    setInputState(payload
      ? (checkAxisInputs(request.inputs).valid ? "Восстановлены и проверены" : "Восстановлены · требуется проверка ввода")
      : "Ожидает проверки");
    go("Испытание");
  }
  function resetActive() {
    local.clear();
    active.current = null;
    recordRef.current = null;
    previewRef.current = null;
    setReq(null);
    setRecord(null);
    setPreview(null);
    setCurrent(null);
    setBusy(false);
    setIssue(null);
    setProblem("");
    setPositionBlock(null);
    setConfirm(null);
    installPlanning(freshSession());
  }
  async function operate(action: () => Promise<void>) {
    if (actionLock.current) return;
    actionLock.current = true;
    setOperationBusy(true);
    setProblem("");
    try { await action(); }
    catch (error) { setProblem(error instanceof Error ? error.message : "Действие с локальной записью не завершилось."); }
    finally { actionLock.current = false; setOperationBusy(false); }
  }
  function beforeLeaving(proceed: (choice: "clean" | "saved" | "discard") => void) {
    if (actionLock.current) return;
    const state = local.getSnapshot();
    if (state.dirty || state.state === "saving") setLeave({ proceed });
    else proceed("clean");
  }
  function start(synthetic: boolean) {
    beforeLeaving(() => {
      try {
        const request = draft(synthetic);
        showTrial({ request, record: newRecord(request.trialId), planning: freshSession() });
      } catch {
        setProblem("Не удалось открыть испытание. Проверьте доступность Web Crypto в этом браузере.");
      }
    });
  }
  function openSaved(trialId: string) {
    beforeLeaving(() => { void operate(async () => {
      const request = active.current, record = recordRef.current, plan = planningRef.current;
      const oldHistory = local.getSnapshot().history;
      const stored = valueOf(await database.read(trialId));
      if (request !== active.current || record !== recordRef.current || plan !== planningRef.current ||
          oldHistory !== local.getSnapshot().history)
        throw new Error("Во время открытия появились новые данные. Текущее испытание сохранено в этой вкладке. Повторите выбор записи.");
      if (!stored) throw new Error("Подтверждённая запись недоступна. Обновите список испытаний.");
      showTrial(restoreTrial(stored.payload.trial), stored);
    }); });
  }
  function navigate(to: Page) {
    if (actionLock.current || to === page) return;
    if (to === "Начало") {
      beforeLeaving(choice => {
        if (choice === "discard") resetActive();
        go("Начало");
      });
    } else go(to);
  }
  const naming = useTrialNaming();
  const awaitingPreview = useRef<{ record: TrialRecord; finish(value: boolean): void } | null>(null);
  // Naming invalidates only the report preview. Use the regular preview when it is ready.
  useEffect(() => {
    const pending = awaitingPreview.current;
    if (!pending) return;
    const ready = preview && preview.record.recordRevision === pending.record.recordRevision;
    if (!ready && !problem && current && record === pending.record && page === "Отчёт") return;
    awaitingPreview.current = null;
    pending.finish(record === pending.record && page === "Отчёт");
  }, [preview, record, current, page, problem]);

  async function saveCurrent(withReport = page === "Отчёт"): Promise<boolean | null> {
    const original = recordRef.current;
    if (!original) return false;
    const name = await naming.request(original.reportMeta);
    if (!name) return null;
    if (recordRef.current !== original) return false;
    if (!original.reportMeta.title?.trim()) {
      const next = revise({ ...original, reportMeta: { ...original.reportMeta, ...name } }, "description");
      storeRecord(next);
      setProblem("");
      changed();
      if (withReport && current) {
        const ready = await new Promise<boolean>(finish => { awaitingPreview.current = { record: next, finish }; });
        if (!ready) return false;
      }
    }
    if (withReport && previewRef.current) local.fix(previewRef.current);
    return local.save();
  }
  async function saveAndLeave() {
    const transition = leave;
    if (!transition || actionLock.current) return;
    let success = false;
    await operate(async () => {
      const result = await saveCurrent();
      if (result === null) setLeave(null);
      success = result === true;
    });
    if (!success || local.getSnapshot().dirty) return;
    setLeave(null);
    transition.proceed("saved");
  }
  function removeLocal(entry: TrialListing) {
    const remove = () => { void operate(async () => {
      await catalogue.remove(entry);
      if (active.current?.trialId === entry.trialId) resetActive();
      await catalogue.refresh();
    }); };
    if (active.current?.trialId === entry.trialId) beforeLeaving(choice => {
      if (choice !== "saved") return remove();
      void operate(async () => {
        const latest = await catalogue.refresh();
        const row = latest?.entries.find(e => e.trialId === entry.trialId);
        if (row) setConfirmAgain({ scope: "one", entry: row });
      });
    });
    else remove();
  }
  function clearLocal(stamp: NonNullable<typeof catalogue.stamp>) {
    const affectsActive = !!active.current && catalogue.entries.some(e => e.trialId === active.current?.trialId);
    const clear = () => { void operate(async () => {
      await catalogue.clear(stamp);
      if (affectsActive) resetActive();
      await catalogue.refresh();
    }); };
    if (affectsActive) beforeLeaving(choice => {
      if (choice !== "saved") return clear();
      void operate(async () => {
        const latest = await catalogue.refresh();
        if (latest) setConfirmAgain({ scope: "all", ...latest });
      });
    });
    else clear();
  }
  function edit(inputs: AxisInputs, expected: AxisInputs, acceptedPlan?: PlanSession, bindMissingAxis = false) {
    const prev = active.current;
    if (!prev || prev.inputs !== expected) return false;
    const denied = blockedPositionEdit(prev.inputs, inputs, historicalIds.current);
    if (denied) {
      setPositionBlock(denied);
      return false;
    }
    if (inputs.axis.name !== prev.inputs.axis.name && prev.inputs.positions.some(hasEnteredObservations) &&
        !(bindMissingAxis && !prev.inputs.axis.name.trim() && inputs.axis.name.trim())) {
      setProblem("Измерения закреплены за текущей осью. Для другой оси начните новое испытание.");
      return false;
    }
    const s = planningRef.current;
    const axisChanged = prev.inputs.axis.name !== inputs.axis.name;
    const travelChanged = prev.inputs.axis.fullTravelMm !== inputs.axis.fullTravelMm;
    const geometryChanged = prev.inputs.positions.length !== inputs.positions.length || inputs.positions.some((p, i) =>
      p.positionId !== prev.inputs.positions[i].positionId || p.targetMm !== prev.inputs.positions[i].targetMm);
    const conditionsChanged = !acceptedPlan && (axisChanged || travelChanged || geometryChanged);
    const inputRevision = nextRevision(prev.inputRevision);
    const serial = conditionsChanged ? nextRevision(s.serial) : s.serial;
    if (inputRevision === null || serial === null) {
      setProblem(revisionLimitMessage);
      return false;
    }
    setPositionBlock(null);
    if (geometryChanged) for (const row of inputs.positions) usedIds.current.add(row.positionId);
    if (acceptedPlan) installPlanning(acceptedPlan);
    else if (conditionsChanged) installPlanning({
      ...s, accepted: undefined, receipt: undefined, frame: axisChanged ? null : s.frame,
      serial, form: axisChanged || travelChanged ? { ...(s.form.example ? s.manualForm ?? freshSession().form : s.form), example: false, confirmed: false } : s.form,
    });
    if (recordRef.current) storeRecord(revise(recordRef.current, acceptedPlan ? "plan" :
      axisChanged || travelChanged || geometryChanged ? "engineering" : "description"));
    install({ ...prev, inputs, inputRevision, runId: "draft" });
    changed();
    setBusy(false);
    setStale(stale || !!current || busy);
    setCurrent(null);
    setIssue(null);
    setProblem("");
    setInputState("Ожидает проверки");
    return true;
  }
  const commitPlan: CommitPlan = async (base: ActiveTrial, plan: Proposal, wanted) => {
    const op = await prepareApply({ ...base, reservedPositionIds: usedIds.current }, plan, plan.version);
    const live = active.current, s = planningRef.current;
    // prepareApply hashed base.inputs. Every editor write replaces this immutable object.
    // No await between this identity/version check and committing the entire candidate.
    if (!wanted() || !guardCurrent(live, s, base, op.guard)) return "conflict";
    if (teachingAxisMismatch(base.inputs.axis, plan, s.form.example)) return "blocked";
    if (op.state === "revision-limit") {
      setProblem(revisionLimitMessage);
      return "blocked";
    }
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
      changed();
    }
    rememberPlanTargets(historicalIds.current, base.trialId, plan);
    return op.invalidateArithmetic ? "applied" : "conditions";
  };
  function add() {
    if (!req) return;
    let id: string, available = nextId.current;
    do { id = "p" + String(available++).padStart(2, "0"); }
    while (usedIds.current.has(id) || req.inputs.positions.some(row => row.positionId === id));
    if (edit({ ...req.inputs, positions: [...req.inputs.positions, editorPosition(id)] }, req.inputs)) {
      nextId.current = available;
      select(id);
    }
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
  function acceptRun(result: AxisResult) {
    if (local.completed(result)) rememberInputTargets(historicalIds.current, result.inputSnapshot.positions);
  }
  async function run() {
    if (!active.current || !recordRef.current) return;
    const review = assessRecord(recordRef.current, active.current.inputs, planningRef.current);
    const submitted = { ...active.current, runId: crypto.randomUUID(), missingReportFields: missingAtRun(review, recordRef.current) };
    install(submitted);
    previewRef.current = null;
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
        acceptRun(r);
        setInputState("Проверены");
        setStale(false);
        setCurrent(r);
        go("Результаты");
      } else {
        acceptRun(r);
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
  function editReportField(field: RequiredField) {
    setPage("Испытание");
    requestAnimationFrame(() => {
      const input = document.getElementById("meta-" + field);
      input?.focus({ preventScroll: true });
      input?.closest(".meta-field")?.scrollIntoView({ block: "center" });
    });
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
  const latest = catalogue.entries.find(entry => !entry.corrupted);
  const inWorkspace = page !== "Начало" && page !== "Мои испытания";
  const viewingOutput = page === "Результаты" || page === "Отчёт";
  const snapshot = preview && preview.record.recordRevision === record?.recordRevision &&
    preview.runKey.runId === current?.key.runId && preview.runKey.inputDigest === current?.key.inputDigest ? preview : null;
  useEffect(() => {
    if (!viewingOutput || !req || !record || !current || snapshot) return;
    let cancelled = false;
    const live = () => !cancelled && active.current === req && recordRef.current === record;
    prepareReport(record, req, current, planningRef.current, live).then(next => {
      if (!live()) return;
      if (next) { previewRef.current = next; setPreview(next); }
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
            <img src={logo} width="48" height="48" alt="ВСЗ" />
            <span>Вятский станкостроительный завод</span>
          </div>
          <span className="mode">Демонстрационный режим</span>
        </div>
      </header>
      <nav data-trial-action="" aria-label="Разделы калькулятора">
        <div>
          {pages.map((p) => (
            <button
              key={p}
              aria-current={page === p ? "page" : undefined}
              disabled={operationBusy || (p !== "Начало" && p !== "Мои испытания" && !req)}
              onClick={() => navigate(p)}
            >
              {p}
            </button>
          ))}
        </div>
      </nav>
      <main id="main" className={page === "Начало" ? "home-workspace" : undefined}>
        <div className="notice">
          <strong aria-hidden="true">i</strong>
          <span>{warning}</span>
        </div>
        {page === "Начало" && <Home start={start} />}
        {page === "Начало" && latest && <LastTrial entry={latest} busy={operationBusy} onOpen={() => openSaved(latest.trialId)}/>}
        {inWorkspace && req && record && (
          <div className="page-heading">
            <div>
              <p className="eyebrow">
                {req.origin.kind === "synthetic" ? "Синтетические данные · " + req.origin.sourceId : "Ручной ввод"}
              </p>
              <h1 ref={heading} tabIndex={-1}>
                {page === "Испытание"
                  ? record.reportMeta.title?.trim() || "Испытание оси"
                  : page === "Результаты"
                    ? (record.reportMeta.title?.trim() ? "Результаты расчёта · " + record.reportMeta.title : "Результаты расчёта")
                    : "Расчётный отчёт"}
              </h1>
            </div>
            <div className="revision-group">
              {viewingOutput && current && snapshot && <span className="output-current">Актуальный расчёт</span>}
              <span className="revision">Редакция {req.inputRevision}</span>
            </div>
          </div>
        )}
        <div className={inWorkspace ? "trial-workflow" + (page === "Отчёт" ? " trial-workflow-report" : "") : "trial-file-only"}>
          {inWorkspace && req && record && (
            <SaveControls state={saved.state} auto={saved.auto} savedAt={saved.savedAt} message={saved.error}
              onCatalogue={() => navigate("Мои испытания")} autoAvailable={!!record.reportMeta.title?.trim()}
              onSave={() => { void saveCurrent(); }} onAuto={enabled => { local.setAuto(enabled); }}
              pendingHistory={pendingHistory}
              enteredCount={saved.state === "conflict" ? countEntered(req.inputs) : undefined}
              hasHistory={saved.history.runs.length > 0 || !!pendingHistory?.runs}
              onLatest={() => openSaved(req.trialId)} onStay={() => {}}
              onFork={() => { void operate(async () => {
                const meta = recordRef.current?.reportMeta;
                if (!meta) return;
                const name = await naming.request(meta);
                if (!name || recordRef.current?.reportMeta !== meta) return;
                const copy = await local.fork(meta.title?.trim() ? undefined : name);
                if (copy) showTrial(restoreTrial(copy.payload.trial), copy);
              }); }}/>
          )}
          <TrialExchange coordinateBuffer={() => coordinateBuffer.current} local={local} database={database} hasTrial={!!req} openingBlocked={operationBusy || !!leave}
            saveCurrent={() => saveCurrent(false)} install={file => showTrial(restoreTrial(file.payload.trial), file.confirmed, file)}/>
          {inWorkspace && req && record && <section className="trial-report-group" aria-label="Расчётный отчёт">
            <h2 data-trial-action="">Расчётный отчёт</h2>
            {page === "Отчёт" ? current && snapshot ? (
              <ReportView><ReportOutput key={snapshot.reportId} snapshot={snapshot}
                showErrors={showReportErrors} onIncomplete={() => setShowReportErrors(true)} edit={editReportField}
                fixed={saved.history.reports.some(r => r.reportId === snapshot.reportId)}
                onFix={snap => { local.fix(snap); }} onIssue={(snap, action) => { local.issued(snap, action); }}
                isLive={() => active.current === req && recordRef.current === record && previewRef.current === snapshot}
                validate={() => isCurrentAxisResult(snapshot.result, req)} /></ReportView>
            ) : <p data-trial-action="">Скачивание PDF и печать доступны после подготовки отчёта.</p> : <>
              <p>Просмотрите результаты, скачайте отчёт PDF или распечатайте его.</p>
              <button data-trial-action="" className={page === "Результаты" ? "primary" : undefined}
                onClick={() => navigate("Отчёт")}>Перейти к отчёту</button>
            </>}
          </section>}
        </div>
        {page === "Начало" ? (
            <section className="home-note">
              <h2>Синтетический пример T06</h2>
              <p>В примере пять позиций и 50 измерений. Рассчитайте ось, затем измените в p03 пятый повтор ↑ с 20 на 0 и сравните B и B̄ после пересчёта. T06 демонстрирует арифметику. Учебный план в разделе «Испытание» демонстрирует выбор координат.</p>
            </section>
        ) : page === "Мои испытания" ? (
          <>
            <h1 ref={heading} tabIndex={-1}>Мои испытания</h1>
            <LocalTrialList entries={catalogue.entries} stamp={catalogue.stamp} busy={operationBusy || catalogue.busy}
              error={catalogue.error} dirtyTrialId={saved.dirty ? req?.trialId ?? null : null}
              onNew={() => start(false)} onOpen={entry => openSaved(entry.trialId)}
              onCopy={entry => { void operate(async () => { await catalogue.copy(entry, naming.request); await catalogue.refresh(); }); }}
              onDelete={removeLocal} onClear={clearLocal} confirmAgain={confirmAgain} onConfirmAgainShown={() => setConfirmAgain(null)} onRefresh={() => { void catalogue.refresh(); }}/>
          </>
        ) : (
          req && record && assessment && (
            <>
              {stale && !current && (
                <p className="stale" role="status">
                  Данные изменены — требуется пересчёт
                </p>
              )}
              {page === "Испытание" && (
                <>
                  <Editor
                    key={opening}
                    onCoordinateBuffer={id => { coordinateBuffer.current = id; }}
                    planner={<><ReportMetadata showErrors={showReportErrors} inputs={req.inputs} record={record} planning={planning} assessment={assessment} save={change => changeMetadata(req.trialId, change)}/>
                      <Planner reservedIds={usedIds.current} req={req} session={planning} change={changePlanForm} commit={commitPlan}/></>}
                    inputs={req.inputs}
                    mobile={mobile}
                    selected={selected}
                    select={select}
                    change={inputs => edit(inputs, req.inputs)}
                    bindMissingAxis={name => edit({ ...req.inputs, axis: { ...req.inputs.axis, name } }, req.inputs, undefined, true)}
                    positionBlock={positionBlock}
                    historicalIds={historicalIds.current}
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
                  <TrialHistory key={"history-" + opening} runs={saved.history.runs} reports={saved.history.reports} runDates={saved.runDates}/>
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
                        <dd>{documentReadiness(record).summary}</dd>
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
              {page === "Отчёт" && <ReportReadiness record={record} edit={snapshot && showReportErrors ? undefined : editReportField}/>}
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
                    {req.origin.kind === "synthetic" && req.origin.sourceId === sampleData.sourceId && req.inputs.positions.some((p) => p.positionId === "p03") ? (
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
                    </>
                  )}
                </>
              )}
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
      {leave && <LeaveTrialDialog busy={operationBusy || saved.state === "saving"} error={saved.error}
        pendingHistory={pendingHistory && Object.values(pendingHistory).some(Boolean) ? pendingHistory : undefined}
        firstSave={!saved.savedAt} onSave={() => { void saveAndLeave(); }} onStay={() => setLeave(null)}
        onDiscard={() => { setLeave(null); leave.proceed("discard"); }}/>}
      {naming.dialog}
      <dialog ref={dialog} aria-labelledby="dialog-title" aria-describedby="dialog-message" onCancel={() => setConfirm(null)}>
        <h2 id="dialog-title">Удалить позицию {removeTarget}?</h2>
        <p id="dialog-message">
          {removeInput?.targetMm.trim() ? "Координата " + removeInput.targetMm + " мм. " : "Координата не указана. "}
          Все десять полей измерений этой позиции будут удалены из рабочей копии.
        </p>
        <div className="actions">
          <button autoFocus onClick={() => setConfirm(null)}>
            Отмена
          </button>
          <button
            className="local-destructive"
            onClick={() => {
              const action = confirm;
              setConfirm(null);
              if (!action) return;
              remove(action.positionId);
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
