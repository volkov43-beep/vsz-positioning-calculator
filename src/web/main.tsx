import { useUncertainty, UHistory } from "./ux03gUncertainty/Integration";
import { expired, legacyBasis, replayOwner } from "../storage/uncertainty";
import { StrictMode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { CalculatorShell, Readiness, focusTarget } from "./ux03gUi";
import { applyFormCommand, applyReading, buildFormView, calculationBlock, canIssue, inputConflict,
  newForm, selectBasis, type FormCommand, type FormContext, type Outcome, type TabId, type UiAction } from "./ux03gData";
import { hasInvalidLabels } from "./ux03gData/schema";
import { Grid } from "./ux03gMeasurements/Grid";
import { Workbook } from "./ux03gMeasurements/Workbook";
import { planReady, projectionReady } from "./ux03gMeasurements/projection";
import { commitReadings } from "./ux03gData/commands";
import { protocolOf } from "./ux03gData/schema";
import { Basis, EditDialog, resolveEdit, type Gate } from "./Integration";
import { createRoot } from "react-dom/client";
import {
  calculateAxis,
  checkAxisInputs,
  isCurrentAxisResult,
  type AxisInputs,
  type AxisResult,
  type AxisRequest,
} from "../core/axis";
import type { Address, CoreIssue } from "../core/diagnostics";
import { prepareApply, type ActiveTrial, type Proposal } from "../planning";

import { PlanRecordInfo } from "./ReportMetadata";
import { acceptedFor, assessRecord, missingAtRun, newRecord, revise, updateRecord, type TrialRecord, type MetadataChange } from "./reportRecord";
import { PlanEdits } from "./ux03gPlan/edits";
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
import { PositionTables } from "./EngineeringTables";
import { ResultsPanel } from "./ux03gResults";
import "./report.css";
import { diagnosticAddress, diagnosticTarget, draft, editorPosition, sampleData, warning, type Success } from "./model";
import "./style.css";
import "./planner.css";

import { IndexedTrialRepository, type LocalTrial, type TrialListing } from "../storage/indexedDb";
import { captureTrial, restoreTrial } from "../storage/trial";
import { LocalSession, type LocalSources } from "./localSession";
import { LocalTrialList, SaveControls, LastTrial, LocalDialog, LeaveTrialDialog, type DeleteSelection } from "./LocalTrials";
import { countEntered } from "../storage/trial";
import { rememberInputTargets, rememberPlanTargets, rememberPositionIds } from "../storage/positionHistory";
import { TrialExchange, type FileOpening } from "./TrialExchange";
import { TrialHistory } from "./TrialHistory";
import { useTrialCatalogue, valueOf } from "./trialCatalogue";
import { useTrialNaming } from "./TrialNaming";
import { ReportView } from "./ReportView";
import "./corporate.css";
import "./trial-workflow.css";

import "./integration.css";
import { legacyUContext } from "../core/ux03gModes/legacy";
import { download as saveModeFile } from "./ux03gModes/ModeExcel";
import { ModeWorkspace } from "./ux03gModes/Workspace";

type Issue = ReturnType<CoreIssue["diagnostic"]>;
type Destination = { tab: TabId; focus?: string; report?: boolean };
type Tool = "files" | "storage" | "catalogue" | "history";

const unconfirmedResult = "Текущий расчёт не удалось подтвердить. Проверьте измерения и повторите расчёт.";
const snapshotFailure = "Не удалось связать исходные данные и результаты для отчёта.";

export function App() {
  const [extended,setExtended] = useState(false);
  const [initial] = useState(newForm);
  const destination = useRef<TabId>("T01");
  const [tab, setTab] = useState<TabId>("T01");
  const [report, setReport] = useState(false);
  const [tool, setTool] = useState<Tool | null>(null);
  const [focusId, setFocus] = useState<string>();
  const [back, setBack] = useState<Destination[]>([]);
  const [gate, setGate] = useState<Gate | null>(null);
  const issueSource = useRef("download");
  const [req, setReq] = useState(initial.request);
  const active = useRef(initial.request);
  const previewRef = useRef<ReportSnapshot | null>(null);
  const [preview, setPreview] = useState<ReportSnapshot | null>(null);
  const [record, setRecord] = useState(initial.record);
  const [showReportErrors, setShowReportErrors] = useState(false);
  const recordRef = useRef(initial.record);
  function storeRecord(next: TrialRecord) {
    recordRef.current = next;
    setRecord(next);
    previewRef.current = null;
    setPreview(null);
  }
  const [planning, setPlanning] = useState(initial.planning);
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
    if (current) {
      setCurrent(null); setStale(true); previewRef.current=null; setPreview(null);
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
      if (previous.basisRevision!==next.basisRevision) { setStale(!!current || stale); setCurrent(null); }
      storeRecord(next);
      changed();
      setProblem("");
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Не удалось изменить запись.");
    }
  }
  const usedIds = useRef(new Set(initial.request.inputs.positions.map(row => row.positionId)));
  const historicalIds = useRef(new Set<string>());
  const [selected, select] = useState("p01"),
    nextId = useRef(6);
  const [current, setCurrent] = useState<Success | null>(null);
  const [stale, setStale] = useState(false),
    [busy, setBusy] = useState(false);
  const [imported, setImported] = useState("");
  const [inputState, setInputState] = useState("Ожидает проверки"),
    [issue, setIssue] = useState<Issue | null>(null),
    [problem, setProblem] = useState("");
  const [mobile, setMobile] = useState(() => matchMedia("(max-width: 62em)").matches);
  const [confirm, setConfirm] = useState<{ positionId: string } | null>(null);
  const [opening, setOpening] = useState(0);
  const [confirmAgain, setConfirmAgain] = useState<DeleteSelection | null>(null);
  const [leave, setLeave] = useState<{ proceed: (choice: "clean" | "saved" | "discard") => void } | null>(null);
  const [edits, setEdits] = useState(() => new PlanEdits(initial.request.trialId));
  const editVersion = useSyncExternalStore(edits.subscribe, edits.version);
  const [refusedSwitch, setRefusedSwitch] = useState<{ owner:PlanEdits; version:number }>();
  const pendingEdit = edits.reason(req,planning);
  const switchWarning = refusedSwitch?.owner === edits && refusedSwitch.version === editVersion && pendingEdit
    ? "Испытание остаётся открытым. " + pendingEdit : "";
  const unavailable = useRef(false);
  useLayoutEffect(() => { unavailable.current = busy || !!gate || !!leave; }, [busy,gate,leave]);
  const [operationBusy, setOperationBusy] = useState(false);
  const actionLock = useRef(false);
  const [database] = useState(() => new IndexedTrialRepository({ onVersionChange: () =>
    setProblem("Версия локальной базы изменилась. Открытые правки остались в этой вкладке. Обновите список перед сохранением.") }));
  const [local] = useState(() => {
    const session = new LocalSession(database, () => previewRef.current);
    session.start(initial);
    return session;
  });
  const saved = useSyncExternalStore(local.subscribe, local.getSnapshot);
  const pendingHistory = saved.state === "conflict" || leave ? local.pendingHistory() : undefined;
  const catalogue = useTrialCatalogue(database, tab === "T01" || tool === "catalogue", saved.savedAt);
  function changed() {
    setImported("");
    local.changed({ request: active.current, record: recordRef.current, planning: planningRef.current });
  }
  const [positionBlock, setPositionBlock] = useState<PositionEditBlock | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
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
    if (!pendingEdit && !gate && !saved.dirty && saved.state !== "saving") return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [pendingEdit, gate, saved.dirty, saved.state]);
  function go(to: TabId, focus?: string, showingReport = false, trail: Destination[] = []) {
    destination.current = to;
    setTab(to);
    setReport(showingReport);
    setBack(trail);
    setFocus(focus);
    if (!focus) window.scrollTo(0, 0);
  }
  useEffect(() => {
    if (!focusId) return;
    const root = document.querySelector<HTMLElement>(".g5-panel");
    if (root && focusTarget(root, focusId)) setFocus(undefined);
  }, [focusId, preview, report, tab]);
  function install(r: AxisRequest) {
    active.current = r;
    setReq(r);
  }
  function unfinished() {
    return edits.reason(active.current,planningRef.current);
  }
  function stopSwitch() {
    const reason = unfinished();
    if (reason) setRefusedSwitch({ owner:edits, version:edits.version() });
    return !!reason;
  }
  function showTrial(sources: LocalSources, stored?: LocalTrial, file?: FileOpening) {
    if (stopSwitch()) return;
    setImported("");
    const request = sources.request;
    setRefusedSwitch(undefined);
    setEdits(new PlanEdits(request.trialId));
    install(request);
    storeRecord(sources.record);
    setShowReportErrors(false);
    installPlanning(sources.planning);
    setOpening(n => n + 1);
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
    setTool(null);
    setGate(null);
    issueSource.current = "download";
    go(payload || request.origin.kind === "synthetic" ? "T06" : "T04");
    // Earlier archives remain historical. Only a fully bound v2 current entry
    // can reopen, after another replay against this opening and its local version.
    const entry=payload?.uncertainty?.current;
    const run=payload?.runs.at(-1);
    if (entry && run && entry.context.runId===run.runId && payload) {
      const version=local.fileVersion;
      const live=()=>version===local.fileVersion && active.current===request && recordRef.current===sources.record &&
        planningRef.current===sources.planning && local.uncertainty?.current===entry;
      void replayOwner(payload.trial,run,live).then(data=>{
        if (!live()) return;
        install(data.request);
        setCurrent(data.current);
        previewRef.current=data.snapshot;
        setPreview(data.snapshot);
      }).catch(()=>{if (live()) setProblem("Не удалось подтвердить снимок. Проверьте историю и пересчитайте ось.");});
    }
  }
  function resetActive() {
    showTrial(newForm());
    go("T01");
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
    if (actionLock.current || stopSwitch()) return;
    const state = local.getSnapshot();
    if (state.dirty || state.state === "saving") setLeave({ proceed });
    else proceed("clean");
  }
  function start(synthetic: boolean) {
    beforeLeaving(() => {
      try {
        if (!synthetic) return showTrial(newForm());
        const request = draft(true);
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
  const naming = useTrialNaming();
  const awaitingPreview = useRef<{ record: TrialRecord; finish(value: boolean): void } | null>(null);
  // Naming invalidates only the report preview. Use the regular preview when it is ready.
  useEffect(() => {
    const pending = awaitingPreview.current;
    if (!pending) return;
    const ready = preview && preview.record.recordRevision === pending.record.recordRevision;
    if (!ready && !problem && current && record === pending.record && report) return;
    awaitingPreview.current = null;
    pending.finish(!!ready && record === pending.record && report);
  }, [preview, record, current, report, problem]);

  async function saveCurrent(withReport = report): Promise<boolean | null> {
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
    if (withReport && previewRef.current && !local.fix(previewRef.current)) {
      setProblem("Снимок не зафиксирован. Проверьте названия дополнительных полей и актуальность расчёта.");
      return false;
    }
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
      const version = local.fileVersion;
      await catalogue.remove(entry);
      if (version !== local.fileVersion) return;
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
      const version = local.fileVersion;
      await catalogue.clear(stamp);
      if (version !== local.fileVersion) return;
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
    const conflict = inputConflict(recordRef.current, prev.inputs, s.frame, inputs,
      acceptedPlan ? acceptedPlan.frame : axisChanged ? null : s.frame, historicalIds.current);
    if (conflict) {
      setProblem(conflict === "dwell" ? "Сначала исправьте исключение выдержки в сведениях для протокола."
        : "Измерения закреплены за осью, целью и системой координат. Для замены создайте другое испытание.");
      return false;
    }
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
    if (edits.firstPosition !== undefined) return "blocked";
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
    if (inputConflict(recordRef.current, base.inputs, s.frame, op.inputs, accepted.frame, historicalIds.current)) {
      setProblem("План затрагивает закреплённые измерения или исключения выдержки. Исходные данные сохранены.");
      return "protected";
    }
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
    if (edits.raw(positionId) !== undefined) return;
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
    const reason = calculationBlock(liveContext());
    if (reason && v.valid) { setProblem(reason); return; }
    setProblem("");
    setIssue(v.valid ? null : v.issue.diagnostic("check-" + req.inputRevision));
    setInputState(
      v.valid ? "Проверены" : v.issue.stage === "parse" ? "Ошибка ввода" : "Проверка остановлена",
    );
  }
  function acceptRun(result: AxisResult) {
    if (!local.completed(result)) {
      setProblem("Попытка не принята в историю. Проверьте названия дополнительных полей и повторите расчёт.");
      return false;
    }
    rememberInputTargets(historicalIds.current, result.inputSnapshot.positions);
    return true;
  }
  async function run() {
    if (!active.current || !recordRef.current) return;
    const blocked = unfinished();
    if (blocked) { go("T05"); return; }
    const reason = calculationBlock(liveContext());
    if (reason) { check(); setProblem(reason); return; }
    const submittedRecord = recordRef.current, submittedPlan = planningRef.current;
    const review = assessRecord(submittedRecord, active.current.inputs, submittedPlan);
    const submitted = { ...active.current, runId: crypto.randomUUID(), missingReportFields: missingAtRun(review, recordRef.current) };
    function stillCurrent() {
      if (active.current !== submitted) return false;
      if (submittedRecord === recordRef.current && submittedPlan === planningRef.current &&
          edits.version() === editVersion) return true;
      setProblem("Во время расчёта изменились сведения. Повторите расчёт текущей редакции.");
      return false;
    }
    install(submitted);
    previewRef.current = null;
    setPreview(null);
    setBusy(true);
    setIssue(null);
    setProblem("");
    setCurrent(null);
    try {
      if (submittedRecord.protocol?.entryMode === "achieved") {
        await captureTrial(submitted,submittedRecord,submittedPlan);
        if (!stillCurrent() || !projectionReady(submittedRecord,submitted.inputs,submittedPlan)) return;
      }
      const r = await calculateAxis(submitted);
      if (!stillCurrent()) return;
      if (r.state === "research-computed") {
        const fresh = await isCurrentAxisResult(r, submitted);
        if (!stillCurrent()) return;
        if (!fresh) {
          setStale(true);
          return;
        }
        if (!acceptRun(r)) return;
        setInputState("Проверены");
        setStale(false);
        setCurrent(r);
        if (destination.current === "T06") go("T07");
      } else {
        if (!acceptRun(r)) return;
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
    go("T04", field, false, [{ tab: "T07", focus: issueSource.current, report: true }]);
  }
  function focusInput(f: Address) {
    if (f.positionId) select(f.positionId);
    go("T06");
    requestAnimationFrame(() => {
      document.getElementById(diagnosticTarget(f))?.focus();
    });
  }
  const removeTarget = confirm && typeof confirm === "object" ? confirm.positionId : null;
  const removeInput = req?.inputs.positions.find(row => row.positionId === removeTarget);
  const assessment = assessRecord(record, req.inputs, planning);
  const viewingOutput = tab === "T07" || tab==="T04";
  // A pending plan or coordinate is not part of the immutable result.
  const snapshot = !pendingEdit && !stale && preview && current &&
    preview.record.trialId === req.trialId && preview.record.recordRevision === record.recordRevision &&
    preview.runKey.trialId === req.trialId && preview.runKey.inputRevision === req.inputRevision &&
    preview.runKey.runId === req.runId && preview.runKey.runId === current.key.runId &&
    preview.runKey.inputDigest === current.key.inputDigest ? preview : null;
  useEffect(() => {
    if (!viewingOutput || !current || snapshot || pendingEdit || stale) return;
    let cancelled = false;
    const live = () => !cancelled && active.current === req && recordRef.current === record &&
      planningRef.current === planning && edits.version() === editVersion;
    prepareReport(record, req, current, planningRef.current, live).then(next => {
      if (!live()) return;
      if (next) {
        previewRef.current = next;
        setPreview(next);
        setProblem(message => message === unconfirmedResult || message === snapshotFailure ? "" : message);
      } else setProblem(unconfirmedResult);
    }).catch(() => {
      if (live()) setProblem(snapshotFailure);
    });
    return () => { cancelled = true; };
  }, [viewingOutput, req, record, planning, current, snapshot, pendingEdit, stale, edits, editVersion]);

  function liveContext(): FormContext {
    return { request: active.current, record: recordRef.current, planning: planningRef.current,
      current, stale, snapshot: previewRef.current, save: local.getSnapshot() };
  }
  const context = { request: req, record, planning, current, stale, snapshot, save: saved };
  const form = buildFormView(pendingEdit ? { ...context, current: null, snapshot: null } : context);
  const fileVersion=local.fileVersion;
  const generation=local.storageGeneration;
  const ledger=local.uncertainty;
  const u=useUncertainty({
    tab,snapshot:extended?null:snapshot,ledger,version:saved.storageVersion,
    blocked:pendingEdit || (stale && !current ? "Измерения изменились. Пересчитайте ось на вкладке 6." : ""),
    hold:saved.state==="conflict" ? "В другой вкладке изменилась запись." :
      saved.state==="error" || saved.state==="unavailable" ? saved.error || "Сохранение не подтверждено." : "",
    busy:busy || operationBusy || saved.state==="saving",go,cycle:record.conditions.fields.cycle??"",
    save:()=>onAction({ type:"tool",name:"save" }),
    live:()=>active.current===req && recordRef.current===record && planningRef.current===planning &&
      edits.version()===editVersion && !unfinished() && previewRef.current===snapshot && !hasInvalidLabels(record) &&
      local.fileVersion===fileVersion && local.storageGeneration===generation &&
      local.getSnapshot().storageVersion===saved.storageVersion,
    async fence(live) {
      if (!saved.storageVersion) return;
      const slot=await database.fileSlot(req.trialId);
      if (!live() || !slot.ok || slot.value.generation!==generation || slot.value.head?.deleted ||
        slot.value.head?.storageVersion!==saved.storageVersion)
        throw Error("Изменилась сохранённая версия. Скачайте полную копию и откройте актуальное испытание.");
    },
    project:(proof,source,live)=>legacyBasis(context,proof,source,live),
    commit:next=>{if (!local.editU(ledger,next)) setProblem(expired);}
  });
  const shown={...form,statuses:{...form.statuses,uncertainty:{label:u.label,reasons:[]}}};
  const view = pendingEdit ? { ...form, statuses: { ...form.statuses,
    calculation: { label: "Завершите правку плана", reasons: [pendingEdit] } } } : shown;
  const stamp = { trialId: view.trialId, revision: view.revision };
  function dispatch(outcome: Outcome, command?: FormCommand) {
    if (outcome.state === "rejected") { setProblem(outcome.message); return; }
    if (outcome.state === "confirm" && outcome.reason === "remove" && command?.edit.type === "removeRow") {
      // ProtocolFields already asked for explicit confirmation for this filled row.
      dispatch(outcome.confirm(liveContext()));
      return;
    }
    setProblem("");
    if (outcome.state !== "applied") {
      const edit = command?.edit;
      const field = edit?.type === "edit"
        ? [...view.fields, ...view.repeaters.flatMap(t => t.rows.flatMap(r => r.fields))].find(f => f.id === edit.fieldId)
        : undefined;
      setGate({ outcome, command, field });
      return;
    }
    if (outcome.effect === "none") return;
    const { next } = outcome;
    if (next.planning !== planningRef.current) installPlanning(next.planning);
    storeRecord(next.record);
    if (outcome.effect==="correction" || outcome.effect==="conditions" ||
        next.request !== active.current || !projectionReady(next.record,next.request.inputs,next.planning)) {
      install(next.request);
      setStale(!!next.stale || !!current || busy);
      setCurrent(null);
      setIssue(null);
      setBusy(false);
      setInputState("Ожидает проверки");
    }
    changed();
  }
  function separate() {
    if (stopSwitch()) return;
    const original = active.current;
    void operate(async () => {
      // Unlike general navigation, changing a measured object never offers discard.
      const ok = await saveCurrent(false);
      if (!ok || local.getSnapshot().dirty || original !== active.current) return;
      showTrial(newForm());
    });
  }
  function onAction(action: UiAction) {
    if (action.type === "form") {
      dispatch(applyFormCommand(liveContext(), action.command), action.command);
      return;
    }
    if (actionLock.current) return;
    if (action.type === "return") {
      const dest = back.at(-1);
      if (dest) go(dest.tab, dest.focus, dest.report, back.slice(0, -1));
      return;
    }
    if (action.type === "go") {
      const source = (document.activeElement as HTMLElement | null)?.dataset.uxTarget;
      const linked = !!action.fieldId || source?.startsWith("fact:");
      go(action.tab, action.fieldId ?? (linked ? "ends" : undefined), false,
        linked ? [...back, { tab, focus: source ?? action.fieldId, report }] : []);
      return;
    }
    switch (action.name) {
      case "save": void operate(async () => { if (await saveCurrent() === false) setTool("storage"); }); break;
      case "new": start(false); break;
      case "example": start(true); break;
      case "history": setTool("history"); break;
      case "open": case "transfer": setTool("files"); break;
      case "trials": setTool("catalogue"); break;
      case "continue": {
        const last = catalogue.entries.find(e => !e.corrupted);
        if (saved.dirty || saved.savedAt || view.training) go("T06");
        else if (last) openSaved(last.trialId);
        else setTool("catalogue");
      }
    }
  }

  const last = catalogue.entries.find(e => !e.corrupted);
  const plan = acceptedFor(record, req.inputs, planning);
  const additional = assessment.missing.flatMap(item => {
    if (["operator", "title", "date", "model", "serial", "inventory", "notes"].includes(item.key)) return [];
    let target = item.key;
    if (item.key === "temperature-add") target = "add:temperatures";
    const point = record.conditions.temperatures.find(t => item.key.startsWith(t.id + "-"));
    if (point) target = "temperatures/" + point.id + "/" + item.key.slice(point.id.length + 1);
    return [{ ...item, target }];
  });
  const basis = <Basis context={context} stamp={stamp} choose={s => dispatch(selectBasis(liveContext(), s))}/>;
  const saveMeasurements = () => onAction({ type:"tool", name:"save" });
  const workbook = <Workbook key={tab+opening} context={context} local={local} db={database}
    exportOnly={tab==="T05"} save={saveMeasurements}
    edits={edits} pendingEdit={pendingEdit}
    blocked={() => unfinished() || (actionLock.current || unavailable.current ||
      active.current !== req || recordRef.current !== record || planningRef.current !== planning
      ? "Данные меняются. Дождитесь завершения операции и повторите сравнение." : "")}
    installed={(trial,stored)=>{
      const auto = local.getSnapshot().auto;
      showTrial(restoreTrial(trial),stored,stored ? undefined :
        { payload:{trial,runs:[],reports:[]}, generation:local.storageGeneration });
      if (stored && auto) local.setAuto(true);
      setStale(!!stored?.payload.runs.length);
      setImported(stored ? "saved" :
        "Открыта отдельная несохранённая копия. Сохраните её как новое испытание.");
    }}/>;
  const editor = <Editor
        key={opening}
        edits={edits}
        planOnly={tab === "T05"} lockedTargets={new Set(record.protocol?.coordinates.map(c => c.positionId))}
        goToPlan={() => go("T05", "propose")}
        planner={tab === "T05" && <div tabIndex={-1} data-ux-target="ends">
          <Planner edits={edits} reservedIds={usedIds.current} req={req} session={planning} change={changePlanForm} commit={commitPlan}/>
        </div>}
        observations={<Grid context={context} check={check} run={run} save={saveMeasurements} busy={busy}
          migrate={() => dispatch(commitReadings(liveContext(),protocolOf(record),req.inputs))}
          setValue={(i,direction,repeat,raw) => {
            const row=req.inputs.positions[i], entryMode=view.entryMode;
            const cell=row.observations[direction].find(o=>o.repeat===repeat);
            if (entryMode && cell) dispatch(applyReading(liveContext(),{ ...stamp, entryMode,
              positionId:row.positionId,targetMm:row.targetMm,direction,repeat,raw,
              sourceUnit:entryMode==="achieved"?"mm":cell.sourceUnit }));
          }}/>}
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
      />;
  const diagnostics = <section className="panel">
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
              {pendingEdit ? "Завершите правку плана" : busy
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
      </section>;
  const files = <button onClick={() => setTool("files")}>Excel, JSON и резервная копия</button>;
  const controls = <div className="actions">
    <button data-trial-action="" onClick={() => onAction({ type: "tool", name: "save" })}>Сохранить испытание</button>
    {files}
    <button onClick={() => setTool("history")}>История</button>
  </div>;
  const live = () => active.current === req && recordRef.current === record &&
    planningRef.current === planning && previewRef.current === snapshot && edits.version() === editVersion &&
    !unfinished() && !hasInvalidLabels(record);
  const results = <>
    <div className="section-title">
      <h1>{report ? "Расчётный отчёт" : "Оценка результатов"}</h1>
      {snapshot && <button className="primary" data-ux-target="report" onClick={() =>
        go("T07", report ? "report" : "download", !report)}>
        {report ? "К результатам" : "Перейти к отчёту"}
      </button>}
    </div>
    {controls}
    {pendingEdit ? <section className="panel">
      <h2>Проверка плана не завершена</h2>
      <button onClick={() => go("T05")}>К целевым позициям</button>
    </section> : !current ? <section className="panel">
      <h2>Нет актуального результата</h2>
      {record.protocol?.entryMode === "achieved" && !planReady(record, req.inputs, planning) ? <>
        <p>Проверьте и заново примите план на вкладке 5. Затем вернитесь к измерениям и пересчитайте результат.</p>
        <button onClick={() => go("T05")}>К целевым позициям</button>
      </> : <>
        <p>Откройте измерения и запустите расчёт текущей редакции.</p>
        <button onClick={() => go("T06")}>К измерениям</button>
      </>}
    </section> : report ? <>
      {record.protocol && <p className="panel">Демонстрационный PDF содержит основные сведения.
        Для сохранения дополнительных полей скачайте полную резервную копию испытания.</p>}
      {snapshot && <ReportView><ReportOutput key={snapshot.reportId} snapshot={snapshot}
        showErrors={showReportErrors} onIncomplete={source => {
          issueSource.current = source ?? "download";
          setShowReportErrors(true);
        }} edit={editReportField}
        fixed={saved.history.reports.some(r => r.reportId === snapshot.reportId)}
        onFix={snap => { local.fix(snap); }} onIssue={(snap, action) => { local.issued(snap, action); }}
        isLive={live} validate={issue => issue ? canIssue(context, live) : isCurrentAxisResult(snapshot.result, req)} /></ReportView>}
      <ReportReadiness record={record} edit={snapshot && !showReportErrors ? editReportField : undefined}/>
    </> : <>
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
          <button onClick={() => go("T06")}>Изменить измерения</button>
        )}
      </div>
      <ViewSettings record={record} change={(view, enabled) =>
        changeMetadata(record.trialId, { view, enabled })} />
      {snapshot && (
        <>
          <ResultsPanel snapshot={snapshot} selected={selected} select={select} uncertainty={u.label} />
          {u.output}
          <details className="panel">
            <summary>Все позиции и методика</summary>
            {snapshot.record.protocol?.entryMode === "achieved" && <p>
              В таблицах приведены отклонения после преобразования. Достигнутые координаты в мм
              доступны в разделе «Разбор расчёта» под заголовком «Исходная запись и дисперсия».
            </p>}
            <PositionTables snapshot={snapshot} />
            <Method snapshot={snapshot} />
            <button onClick={async () => {
              try {
                const data = await legacyUContext(context,live);
                if (live()) saveModeFile("UContext-PR-B.json",new TextEncoder().encode(JSON.stringify(data,null,2)),"application/json");
              } catch (error) {
                if (live()) setProblem(error instanceof Error ? error.message : "Снимок недоступен.");
              }
            }}>Скачать расчётный снимок</button>
          </details>
        </>
      )}
    </>}
    {current && !pendingEdit && !snapshot && !problem && <p role="status">Подготовка результатов…</p>}
    {!snapshot && !report && u.output}
    {report && local.uncertainty && <p>Предварительный PDF прежнего формата не содержит бюджет U. Для переноса всех сведений скачайте полную копию.</p>}
    <details className="panel"><summary>Готовность и ограничения</summary><Readiness view={view}/></details>
  </>;
  if (extended) return <ModeWorkspace back={() => {setExtended(false); go("T05");}}/>;
  const titles = { storage: "Сохранение и автосохранение", catalogue: "Мои испытания",
    files: "Файлы испытания", history: "История испытания" };
  return (
    <>
      <a className="skip" href="#main">К содержанию</a>
      <main id="main" className="integrated">
        <CalculatorShell key={opening} active={tab} view={view} focusId={focusId} onAction={onAction}
          attemptedTrialId={showReportErrors ? req.trialId : undefined} canReturn={!!back.length}
          supplement={tab === "T01" && last ? <LastTrial entry={last} busy={operationBusy}
            onOpen={() => openSaved(last.trialId)}/> : tab === "T04" ? <>{u.form}{additional.length > 0 &&
            <details className="g5-card g5-status">
              <summary>Что заполнить или уточнить дополнительно ({additional.length})</summary>
              <ul>{additional.map(item => <li key={item.key}><button className="g5-link" onClick={() => setFocus(item.target)}>
                {item.label} — {item.reason}
              </button></li>)}</ul>
            </details>}</> : null}
          extraTools={<button onClick={() => setTool("storage")}>{titles.storage}</button>}
          notice={<>
            <p className="demo-limit">{warning} <span className="revision">Редакция {req.inputRevision}</span></p>
            {switchWarning && !tool && <p role="alert" className="error">{switchWarning}</p>}
            {pendingEdit && !switchWarning && tab !== "T05" && tab !== "T06" && <p className="stale">{pendingEdit}</p>}
            {problem && <p role="alert" className="error">{problem}</p>}
            {saved.error && <p className="error" role="alert">{saved.error} <button onClick={() => setTool("storage")}>
              Проверить сохранение</button></p>}
            {stale && !current && <p className="stale" role="status">Данные изменены — требуется пересчёт</p>}
          </>}
          slots={{
            T05: <>
              <h1>Целевые позиции</h1>
              <div className="g9 g9-entry">
                <button data-mode="start" disabled={operationBusy || busy} onClick={() => {
                  if (stopSwitch() || actionLock.current) return;
                  setExtended(true);
                }}>Расширенные профили</button>
                <span>Редакции 2006 и 2016 · длинные и угловые оси. Откроется отдельное испытание.</span>
              </div>{basis}{controls}{workbook}
              <details className="panel"><summary>Основания принятого плана</summary>
                <PlanRecordInfo plan={plan} status={assessment.planStatus}/>
                {plan && String(planning.serial) !== plan.request.base.conditionsVersion &&
                  <p>Параметры менялись после принятия. В отчёт входит только принятая версия плана.</p>}
              </details>
              {editor}
              <div className="actions">
                <span tabIndex={-1} data-ux-target="approaches">По пять подходов в каждом направлении</span>
                <button className="primary" onClick={() => go("T06")}>К измерениям</button>
              </div>
            </>,
            T06: <>
              <h1>Измерения</h1>{basis}{controls}
              {imported && !saved.dirty && <p role="status">Измерения сохранены. Проверьте заполнение перед расчётом.</p>}
              {imported && !saved.storageVersion && saved.dirty && <p role="status">{imported}</p>}
              {workbook}
              {view.training && <details className="panel"><summary>Как проверить пример T06</summary>
                <p>Пять позиций и 50 синтетических измерений. Рассчитайте ось и измените в p03 пятый повтор ↑
                  с 20 на 0. Сравните B и B̄ после пересчёта.</p></details>}
              <button onClick={() => go("T05")}>К целевым позициям</button>
              {editor}
              {view.entryMode && diagnostics}
              {current && <button onClick={() => go("T07")}>К результатам</button>}
            </>,
            T07: results,
          }}/>
      </main>
      {tool && <LocalDialog key={tool} title={titles[tool]} onCancel={() => setTool(null)} busy={operationBusy}>
        <button onClick={() => setTool(null)} disabled={operationBusy}>Закрыть</button>
        {tool === "catalogue" && <LocalTrialList entries={catalogue.entries} stamp={catalogue.stamp} busy={operationBusy || catalogue.busy}
      error={catalogue.error} dirtyTrialId={saved.dirty ? req?.trialId ?? null : null}
      onNew={() => start(false)} onOpen={entry => openSaved(entry.trialId)}
      onCopy={entry => { void operate(async () => { await catalogue.copy(entry, naming.request); await catalogue.refresh(); }); }}
      onDelete={removeLocal} onClear={clearLocal} confirmAgain={confirmAgain} onConfirmAgainShown={() => setConfirmAgain(null)} onRefresh={() => { void catalogue.refresh(); }}/>}
        {tool === "history" && <>
          <p>История доступна для просмотра. Выдача отчёта возможна только для актуального расчёта.</p>
          <UHistory ledger={local.uncertainty}/>
          <TrialHistory runs={saved.history.runs} reports={saved.history.reports} runDates={saved.runDates}/>
        </>}
        {tool === "files" && <TrialExchange unfinished={unfinished} editVersion={edits.version} local={local} database={database} hasTrial={!!req} openingBlocked={operationBusy || !!leave}
      saveCurrent={() => saveCurrent(false)} install={file => showTrial(restoreTrial(file.payload.trial), file.confirmed, file)}/>}
        {tool === "storage" && <SaveControls state={saved.state} auto={saved.auto} savedAt={saved.savedAt} message={saved.error}
      onCatalogue={() => setTool("catalogue")} autoAvailable={!!record.reportMeta.title?.trim()}
      onSave={() => { void operate(async () => { await saveCurrent(); }); }} onAuto={enabled => { local.setAuto(enabled); }}
      pendingHistory={pendingHistory}
      enteredCount={saved.state === "conflict" ? countEntered(req.inputs) : undefined}
      hasHistory={saved.history.runs.length > 0 || !!pendingHistory?.runs}
      onLatest={() => openSaved(req.trialId)} onStay={() => {}}
      onFork={() => { void operate(async () => {
        if (stopSwitch()) return;
        const meta = recordRef.current?.reportMeta;
        if (!meta) return;
        const name = await naming.request(meta);
        if (!name || recordRef.current?.reportMeta !== meta) return;
        const copy = await local.fork(meta.title?.trim() ? undefined : name);
        if (copy) showTrial(restoreTrial(copy.payload.trial), copy);
      }); }}/>}
        {switchWarning && <p className="error" role="alert">{switchWarning}</p>}
        {problem && <p className="error" role="alert">{problem}</p>}
      </LocalDialog>}
      {gate && <EditDialog gate={gate} busy={operationBusy} error={switchWarning || problem || saved.error}
        cancel={() => setGate(null)} separate={separate}
        apply={raw => { setGate(null); dispatch(resolveEdit(gate, raw, liveContext())); }}/>}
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
