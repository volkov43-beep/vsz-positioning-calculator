import { useUncertainty, UHistory } from "./ux03gUncertainty/Integration";
import { expired, legacyBasis, replayOwner } from "../storage/uncertainty";
import { StrictMode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Readiness, focusTarget } from "./ux03gUi";
import { activeFields, PassportFocusAttempt, TrialShell, checkedEdit, legacyView, moveExtra, passportGate, problemAt, target, type Profile } from "./ux06/shell";
import { PlanPane, MeasurementPane } from "./ux06/measure";
import { BudgetPane, ResultsPane } from "./ux06/results";
import { Opening, TrialStore } from "./ux06/bridge/record";
import { useBridge } from "./ux06/bridge/useBridge";
import { Records } from "./ux06/bridge/Records";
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
import { ViewSettings } from "./Results";


import "./report.css";
import { diagnosticAddress, diagnosticTarget, draft, editorPosition, sampleData, warning, type Success } from "./model";
import "./style.css";
import "./planner.css";

import { type LocalTrial, type TrialListing } from "../storage/indexedDb";
import { captureTrial, restoreTrial } from "../storage/trial";
import { LocalSession, type LocalSources } from "./localSession";
import { LocalTrialList, SaveControls, LastTrial, LocalDialog, LeaveTrialDialog, type DeleteSelection } from "./LocalTrials";
import { countEntered } from "../storage/trial";
import { rememberInputTargets, rememberPlanTargets, rememberPositionIds } from "../storage/positionHistory";
import { TrialExchange, type FileOpening } from "./TrialExchange";
import { TrialHistory } from "./TrialHistory";
import { useTrialCatalogue, valueOf } from "./trialCatalogue";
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
  const [profile,setProfile]=useState<Profile>();
  const [session,setSession]=useState(()=>new Opening("legacy"));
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
  const [database] = useState(() => new TrialStore({ onVersionChange: () =>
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
    if (!session.dirty && !pendingEdit && !gate && !saved.dirty && saved.state !== "saving") return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [pendingEdit, gate, saved.dirty, saved.state, session.dirty]);
  function go(to: TabId, focus?: string, showingReport = false, trail: Destination[] = []) {
    destination.current = to;
    setTab(to);
    setReport(showingReport);
    setBack(trail);
    setFocus(focus);
    if (!focus) window.scrollTo(0, 0);
  }
  useEffect(() => {
    if (!focusId || tab==="T04") return;
    const root = document.querySelector<HTMLElement>(".g5-panel");
    if (root) focusTarget(root, focusId);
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
  function showTrial(sources: LocalSources, stored?: LocalTrial, file?: FileOpening, fromWorkbook=false) {
    if (stopSwitch()) return;
    setImported("");
    const request = sources.request;
    session.close();
    const nextOpening=new Opening("legacy");
    if (fromWorkbook && stored) nextOpening.inheritRetry(session,{branch:"legacy",trialId:stored.trialId,
      version:stored.storageVersion,generation:stored.generation});
    setSession(nextOpening);
    if (stored) void nextOpening.load({branch:"legacy",trialId:stored.trialId,version:stored.storageVersion,generation:stored.generation});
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
    if (session.dirty || state.dirty || state.state === "saving") setLeave({ proceed });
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
  function openSaved(trialId: string, expected?:string) {
    beforeLeaving(() => { void operate(async () => {
      const request = active.current, record = recordRef.current, plan = planningRef.current;
      const ticket=session.state();
      const oldHistory = local.getSnapshot().history;
      const stored = valueOf(await database.read(trialId));
      if (request !== active.current || record !== recordRef.current || plan !== planningRef.current ||
          oldHistory !== local.getSnapshot().history)
        throw new Error("Во время открытия появились новые данные. Текущее испытание сохранено в этой вкладке. Повторите выбор записи.");
      if (!stored || ticket!==session.state() || expected && stored.storageVersion!==expected) throw new Error("Подтверждённая запись недоступна. Обновите список испытаний.");
      showTrial(restoreTrial(stored.payload.trial), stored);
    }); });
  }
  function currentIdentity() {
    return {branch:"legacy" as const,trialId:active.current.trialId,version:local.getSnapshot().storageVersion??"",generation:local.storageGeneration};
  }
  async function verifyHead() {
    const id=currentIdentity();
    if (id.version) await database.verify(id);
    if (!session.active || id.version!==(local.getSnapshot().storageVersion??"")) throw Error("Версия записи изменилась.");
  }
  function passportErrors() { return passportGate(legacyView(liveContext()),session.drafts.fields).errors; }
  function allowed() { return session.active && !extended && !unfinished() && !passportErrors().length; }
  const token=()=>JSON.stringify([session.state(),edits.version(),local.fileVersion]);
  database.owner={opening:session,trialId:req.trialId,valid:allowed,stamp:token};
  local.guard={allowed:()=>allowed() && !session.retry,token};

  async function saveCurrent(withReport = report): Promise<boolean | null> {
    if (bridge.refuse() || !allowed()) return false;
    if (session.retry || (!local.getSnapshot().dirty && local.getSnapshot().storageVersion)) {
      if (session.retry || session.drafts.nameDraft!==null) {
        await session.rename(currentIdentity(),verifyHead);
        await catalogue.refresh();
      } else await verifyHead();
      if (local.getSnapshot().dirty && !session.retry) {
        setProblem("Имя подтверждено. Отдельно сохраните новые правки данных."); return false;
      }
      return !session.retry;
    }
    if (withReport && previewRef.current && !local.fix(previewRef.current)) {
      setProblem("Снимок не зафиксирован. Проверьте сведения и актуальность расчёта.");
      return false;
    }
    const ok=await local.save();
    if (session.retry) { setTool("catalogue"); return false; }
    return ok && allowed() && !session.dirty && !local.getSnapshot().dirty;
  }
  async function saveAndLeave() {
    const transition = leave;
    if (!transition || actionLock.current || bridge.refuse()) return;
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
  function check(message?:string) {
    if (message) {setIssue(null); setProblem(message); setInputState("Ошибка ввода"); return;}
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
    if (bridge.refuse()) return;
    const start=session.state();
    const blocked = unfinished();
    if (blocked) { go("T05"); return; }
    const reason = calculationBlock(liveContext());
    if (reason) { check(); setProblem(reason); return; }
    const submittedRecord = recordRef.current, submittedPlan = planningRef.current;
    const review = assessRecord(submittedRecord, active.current.inputs, submittedPlan);
    const submitted = { ...active.current, runId: crypto.randomUUID(), missingReportFields: missingAtRun(review, recordRef.current) };
    function stillCurrent() {
      if (active.current !== submitted || session.state()!==start || !allowed()) return false;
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
      await verifyHead();
      if (!stillCurrent()) return;
      const r = await calculateAxis(submitted);
      await verifyHead();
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
    bridge.visit(target("T04",field),[target("T07","document")]);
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
  const form = legacyView(pendingEdit ? { ...context, current: null, snapshot: null } : context);
  const fileVersion=local.fileVersion;
  const generation=local.storageGeneration;
  const ledger=local.uncertainty;
  const u=useUncertainty({
    tab,snapshot:extended?null:snapshot,ledger,version:saved.storageVersion,
    blocked:pendingEdit || (stale && !current ? "Измерения изменились. Пересчитайте ось на вкладке 6." : ""),
    hold:saved.state==="conflict" ? "В другой вкладке изменилась запись." :
      saved.state==="error" || saved.state==="unavailable" ? saved.error || "Сохранение не подтверждено." : "",
    busy:busy || operationBusy || saved.state==="saving",go:(to,id)=>bridge.visit(target(to,id??null),to==="T04"?[target("T07","uncertainty")]:[]),cycle:record.conditions.fields.cycle??"",
    save:()=>onAction({ type:"tool",name:"save" }),
    live:()=>allowed() && active.current===req && recordRef.current===record && planningRef.current===planning &&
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
  const view = pendingEdit ? { ...shown, statuses: { ...shown.statuses,
    calculation: { label: "Завершите правку плана", reasons: [pendingEdit] } } } : shown;
  const stamp = { trialId: view.trialId, revision: view.revision };
  function dispatch(outcome: Outcome, command?: FormCommand) {
    if (outcome.state === "rejected") { setProblem(outcome.message); return; }
    // TrialShell delegates confirmation of a populated row to EditDialog.
    // resolveEdit rechecks the live trial and revision before applying it.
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
    session.drafts.advance(view,legacyView(next));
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
      bridge.clear();
      go(action.tab, action.fieldId ?? (linked ? "ends" : undefined), false,
        linked ? [...back, { tab, focus: source ?? action.fieldId, report }] : []);
      return;
    }
    switch (action.name) {
      case "save": void saveFromShell(); break;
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

  async function saveFromShell() {
    if (actionLock.current || bridge.refuse()) return false;
    let ok=false;
    await operate(async()=>{ok=!!await saveCurrent();});
    if (!ok && !session.retry && !passportErrors().length && local.getSnapshot().error) setTool("storage");
    return ok;
  }
  function startProfile(p:Profile) {
    if (stopSwitch() || actionLock.current || bridge.refuse()) return;
    if (saved.state==="saving") {setProblem("Дождитесь завершения записи.");return;}
    if (p.branch==="mode") {setProfile(p);setExtended(true);return;}
    beforeLeaving(()=>{
      const next=newForm();
      next.record.protocol={...protocolOf(next.record),edition:p.edition,entryMode:p.entry};
      showTrial(next);
      go("T05");
    });
  }
  const readyPlan=planReady(record,req.inputs,planning) && !!view.entryMode && protocolOf(record).edition==="2006";
  const bridge=useBridge({session,view,tab,busy:busy||operationBusy,token:JSON.stringify([fileVersion,saved.storageVersion,generation,editVersion]),
    plan:edits.proposal?"proposed":pendingEdit?"stale":readyPlan?(saved.state==="saved" && !saved.dirty?"saved":"accepted"):planning.accepted?"stale":"empty",
    pending:req.inputs.positions.filter(p=>edits.raw(p.positionId)!==undefined).length+Number(!!edits.proposal),
    planReason:pendingEdit,planField:edits.firstPosition?"target/"+edits.firstPosition:"propose",
    run:current?.key.runId,issue:documentReadiness(record).ready?undefined:"Для выдачи нужны четыре группы реквизитов.",
    go:(to,id)=>{if (to==="T05" && id?.startsWith("target/")) select(id.slice(7)); go(to,id);},
    save:saveFromShell,verify:verifyHead,calculate:run,profile:startProfile,notify:setProblem,
    open:entry=>{if(entry.branch==="legacy") openSaved(entry.trialId,entry.version);},
    dismiss:()=>{setTool(null);setLeave(null);},
    change:()=>{setProblem(""); local.recheck();},
    field:(fieldId,raw)=>{
      const cmd:FormCommand={...stamp,edit:{type:"edit",fieldId,raw}};
      const result=checkedEdit(liveContext(),cmd,msg=>window.confirm(msg),liveContext);
      if(result.state==="blocked") return result.issue;
      if(result.state!=="applied") return problemAt(fieldId,result.state==="rejected"?result.message:"Изменение не подтверждено","Проверьте ввод или нажмите Escape");
      dispatch(result);return null;
    },
    move:(id,row,before)=>dispatch(moveExtra(liveContext(),stamp,id,row,before))
  });
  const {port}=bridge;
  const last = catalogue.entries.find(e => !e.corrupted);
  const plan = acceptedFor(record, req.inputs, planning);
  const basis = <Basis context={context} stamp={stamp} choose={s => dispatch(selectBasis(liveContext(), s))}/>;
  const saveMeasurements = () => onAction({ type:"tool", name:"save" });
  const workbook = <Workbook port={port} key={tab+opening} context={context} local={local} db={database}
    exportOnly={tab==="T05"} save={saveMeasurements}
    edits={edits} pendingEdit={pendingEdit}
    blocked={() => passportErrors()[0]?.fix || unfinished() || (actionLock.current || unavailable.current ||
      active.current !== req || recordRef.current !== record || planningRef.current !== planning
      ? "Данные меняются. Дождитесь завершения операции и повторите сравнение." : "")}
    installed={(trial,stored)=>{
      const auto = local.getSnapshot().auto;
      showTrial(restoreTrial(trial),stored,stored ? undefined :
        { payload:{trial,runs:[],reports:[]}, generation:local.storageGeneration },true);
      if (stored && auto) local.setAuto(true);
      setStale(!!stored?.payload.runs.length);
      setImported(stored ? "saved" :
        "Открыта отдельная несохранённая копия. Сохраните её как новое испытание.");
    }}/>;
  const editor = <Editor port={port}
        key={opening}
        edits={edits}
        planOnly={tab === "T05"} lockedTargets={new Set(record.protocol?.coordinates.map(c => c.positionId))}
        goToPlan={() => go("T05", "propose")}
        planner={tab === "T05" && <div tabIndex={-1} data-ux-target="ends">
          <Planner port={port} edits={edits} reservedIds={usedIds.current} req={req} session={planning} change={changePlanForm} commit={commitPlan}/>
        </div>}
        observations={<Grid port={port} selection={bridge.cell} context={context} check={check} run={run} save={saveMeasurements} busy={busy}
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
  const live = () => active.current === req && recordRef.current === record &&
    planningRef.current === planning && previewRef.current === snapshot && edits.version() === editVersion &&
    allowed() && !hasInvalidLabels(record) && bridge.live();
  const previousReport = <>
      {record.protocol && <p className="panel">Демонстрационный PDF содержит основные сведения.
        Для сохранения дополнительных полей скачайте полную резервную копию испытания.</p>}
      {snapshot && <ReportView><ReportOutput key={snapshot.reportId} snapshot={snapshot}
        showErrors={showReportErrors} onIncomplete={source => {
          issueSource.current = source ?? "download";
          setShowReportErrors(true);
        }} edit={editReportField}
        fixed={saved.history.reports.some(r => r.reportId === snapshot.reportId)}
        onFix={snap => { local.fix(snap); }} onIssue={(snap, action) => { local.issued(snap, action); }}
        isLive={live} validate={async issue => {
          try {
            await verifyHead();
            const valid=issue ? await canIssue(context,live) : await isCurrentAxisResult(snapshot.result,req);
            await verifyHead(); return valid && live();
          } catch {return false;}
        }} /></ReportView>}
      <ReportReadiness record={record} edit={snapshot && !showReportErrors ? editReportField : undefined}/>
      {ledger && <p>Бюджет U не входит в прежний PDF. Скачайте полную копию.</p>}
    </>;
  const history=<><UHistory ledger={ledger}/><TrialHistory runs={saved.history.runs} reports={saved.history.reports} runDates={saved.runDates}/></>;
  // A hidden draft remains in the shell for reactivation. It cannot become
  // a document input or an error in the current condition.
  const applicable=new Set(activeFields(view).map(f=>f.id));
  const resultPort={...port,drafts:port.drafts.filter(d=>applicable.has(d.fieldId))};
  const results=<><ResultsPane port={resultPort} selection={bridge.point} assessment={u.output}
      history={history} legacyReport={previousReport}
      source={snapshot?{kind:"legacy",snapshot,selected,select}:null}/>
    {current && !pendingEdit && !snapshot && !problem && <p role="status">Подготовка результатов…</p>}
    {snapshot && <details className="panel"><summary>Настройки и расчётный снимок</summary>
      <ViewSettings record={record} change={(view,enabled)=>changeMetadata(record.trialId,{view,enabled})}/>
      <button onClick={async()=>{
        try {
          await verifyHead();
          const data=await legacyUContext(context,live);
          await verifyHead();
          if (live()) saveModeFile("UContext-PR-B.json",new TextEncoder().encode(JSON.stringify(data,null,2)),"application/json");
        } catch(e) {setProblem(e instanceof Error?e.message:"Снимок недоступен.");}
      }}>Скачать расчётный снимок</button></details>}
  </>;
  if (extended) return <ModeWorkspace profile={profile} back={p=>{setExtended(false);setProfile(undefined); go("T05"); if(p) startProfile(p);}}/>;
  const titles = { storage: "Сохранение и автосохранение", catalogue: "Мои испытания",
    files: "Файлы испытания", history: "История испытания" };
  return (
    <>
      <a className="skip" href="#main">К содержанию</a>
      <main id="main" className="integrated">
        <PassportFocusAttempt.Provider value={bridge.focusAttempt}><TrialShell port={port} key={opening} active={tab} view={view} focusId={focusId} onAction={onAction}
          attemptedTrialId={showReportErrors ? req.trialId : undefined} canReturn={bridge.back}
          supplement={<BudgetPane port={port} form={u.form} field={bridge.budget}/>}
          extraTools={<button onClick={() => setTool("storage")}>{titles.storage}</button>}
          notice={<>
            <p className="demo-limit">{warning} <span className="revision">Редакция {req.inputRevision}</span></p>
            {session.warning && <p role="alert" className="error">{session.warning}</p>}
            {switchWarning && !tool && <p role="alert" className="error">{switchWarning}</p>}
            {pendingEdit && !switchWarning && tab !== "T05" && tab !== "T06" && <p className="stale">{pendingEdit}</p>}
            {problem && <p role="alert" className="error">{problem}</p>}
            {saved.error && <p className="error" role="alert">{saved.error} <button onClick={() => setTool("storage")}>
              Проверить сохранение</button></p>}
            {stale && !current && <p className="stale" role="status">Данные изменены — требуется пересчёт</p>}
          </>}
          slots={{
            T05:<PlanPane port={port} basis={basis} planner={null} exchange={workbook}
              controls={<button onClick={saveMeasurements} disabled={port.busy}>Сохранить испытание</button>}
              editor={<>
                <div className="g9 g9-entry"><button data-mode="start" disabled={port.busy} onClick={()=>{
                  if (stopSwitch() || bridge.refuse() || saved.state==="saving") return;
                  setExtended(true);
                }}>Расширенные профили</button><span>Длинные и угловые оси · 2006 и 2016 · отдельная запись</span></div>
                {editor}
                <details className="panel"><summary>Основания принятого плана</summary>
                  <PlanRecordInfo plan={plan} status={assessment.planStatus}/>
                  <span tabIndex={-1} data-ux-target="approaches">По пять подходов в каждом направлении</span>
                </details></>}/>,
            T06:<MeasurementPane port={port} selection={bridge.cell} controls={basis} exchange={workbook}
              grid={<>{imported && !saved.dirty && <p role="status">Измерения сохранены. Проверьте заполнение.</p>}
                {imported && !saved.storageVersion && saved.dirty && <p role="status">{imported}</p>}
                {editor}{view.entryMode && diagnostics}
                {current && <button onClick={()=>go("T07")}>К результатам</button>}</>}/>,
            T07:results
          }}/></PassportFocusAttempt.Provider>
      </main>
      {tool && <LocalDialog key={tool} title={titles[tool]} onCancel={() => setTool(null)} busy={operationBusy}>
        <button onClick={() => setTool(null)} disabled={operationBusy}>Закрыть</button>
        {tool === "catalogue" && <>
          <Records session={session} port={port} entries={catalogue.entries} generation={catalogue.stamp?.generation}
            restore={()=>setTool("files")} refresh={()=>void catalogue.refresh()}/>
          {session.warning && <p role="alert">{session.warning}</p>}
          <details><summary>Управление копиями и удалением</summary><LocalTrialList entries={catalogue.entries} stamp={catalogue.stamp} busy={operationBusy || catalogue.busy}
      error={catalogue.error} dirtyTrialId={saved.dirty ? req?.trialId ?? null : null}
      onNew={() => start(false)} onOpen={entry => openSaved(entry.trialId,entry.storageVersion)}
      onCopy={entry => { if (bridge.refuse()) return; void operate(async () => { await catalogue.copy(entry, async meta=>meta); await catalogue.refresh(); }); }}
      onDelete={removeLocal} onClear={clearLocal} confirmAgain={confirmAgain} onConfirmAgainShown={() => setConfirmAgain(null)} onRefresh={() => { void catalogue.refresh(); }}/></details></>}
        {tool === "history" && <>
          <p>История доступна для просмотра. Выдача отчёта возможна только для актуального расчёта.</p>
          <UHistory ledger={local.uncertainty}/>
          <TrialHistory runs={saved.history.runs} reports={saved.history.reports} runDates={saved.runDates}/>
        </>}
        {tool === "files" && <TrialExchange unfinished={()=>unfinished() || passportErrors()[0]?.fix || (session.dirty?"Завершите правку имени или паспорта.":"")} editVersion={edits.version} local={local} database={database} hasTrial={!!req} openingBlocked={operationBusy || !!leave}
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
        if (bridge.refuse()) return;
        const copy = await local.fork();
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
