import type { AxisRequest } from "../../core/axis";
import type { PlanRow, Proposal } from "../../planning";
import type { PlanForm, PlanSession } from "../planModel";

export type Preview = {
  plan: Proposal;
  inputs: AxisRequest["inputs"];
  rows: PlanRow[];
  initial: PlanRow[];
  dirty: boolean;
  changed: boolean;
  series: number;
};
type Phase = "checking" | "applying" | "editing" | "reviewed" | "interrupted";
type Draft = {
  phase: Phase;
  trialId: string;
  inputRevision: AxisRequest["inputRevision"];
  conditions: number;
  preview?: Preview;
};

// App creates one instance per opening, even when reopening the same trial.
// Both tabs address the same targetMm field. Unmounting a row is not an edit.
export class PlanEdits {
  constructor(readonly trialId: string) {}
  private coordinates = new Map<string, string>();
  private revision = 0;
  private listeners = new Set<() => void>();
  private draft?: Draft;
  priorExample: PlanForm | null = null;

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };
  version = () => this.revision;
  private changed() {
    // A change followed by Escape must still invalidate operations already in flight.
    this.revision++;
    for (const notify of this.listeners) notify();
  }
  get proposal() { return this.draft; }
  get firstPosition() { return this.coordinates.keys().next().value; }
  raw(positionId: string) { return this.coordinates.get(positionId); }
  coordinate(positionId: string, raw: string | null) {
    if (raw === null) this.coordinates.delete(positionId);
    else this.coordinates.set(positionId,raw);
    this.changed();
  }
  mark(phase: Phase, request: AxisRequest, session: PlanSession, preview?: Preview) {
    this.draft = { phase, trialId:request.trialId, inputRevision:request.inputRevision,
      conditions:session.serial, preview };
    this.changed();
  }
  interrupt() {
    if (this.draft?.phase === "checking" || this.draft?.phase === "applying") {
      this.draft = { ...this.draft, phase:"interrupted" };
      this.changed();
    }
  }
  dismiss() {
    this.draft = undefined;
    this.priorExample = null;
    this.changed();
  }
  reason(req: AxisRequest, session: PlanSession): string {
    if (this.trialId !== req.trialId) return "Испытание изменилось. Откройте сохранённую запись заново.";
    if (this.firstPosition !== undefined)
      return "Завершите правку координаты " + this.firstPosition +
        " в разделе «Цели вручную, мм» или отмените её клавишей Escape. Осталось полей " + this.coordinates.size + ".";
    const d = this.draft;
    if (!d) return "";
    const base = d.preview?.plan.request.base;
    if (d.trialId !== req.trialId || d.inputRevision !== req.inputRevision || d.conditions !== session.serial ||
        base && (base.trialId !== req.trialId || base.inputRevision !== req.inputRevision ||
          base.conditionsVersion !== String(session.serial) || d.preview?.inputs !== req.inputs))
      return "Предложение устарело. На вкладке 5 повторите проверку или отмените предложение.";
    if (d.phase === "checking" || d.phase === "applying") return "Дождитесь завершения проверки или применения плана на вкладке 5.";
    if (d.phase === "interrupted" || !d.preview) return "Проверка прервана. Повторите её на вкладке 5 или отмените предложение.";
    return "Завершите правку плана на вкладке 5. " +
      (d.phase === "reviewed" ? "Предложение ещё не применено. " : "Есть непроверенные координаты. ") +
      "Проверьте, примените и сохраните план или отмените предложение.";
  }
}
