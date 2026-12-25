import { createContext } from "react";
import type { UContext } from "../../../uncertainty";
import type { Model } from "./source";

type Projection = { requested?: string; edit?: (field: string) => void; model?: Model; status?: string };
// Only the UX-06 slots opt in. The PR-C hook still owns budget freshness and the ledger.
export const AssessmentView = createContext<Projection | null>(null);
export function aligned(m:Model,c:UContext) {
  const s=m.source, t=s.kind==="mode"?s.trial:null;
  const snap=s.kind==="legacy"?s.snapshot:null;
  const run=snap?.runKey ?? t!.runs.find(x=>x.runId===m.runId)!;
  const info=snap?.record ?? t!;
  return c.trialId===run.trialId && c.runId===m.runId &&
    c.inputRevision===run.inputRevision && c.inputDigest===run.inputDigest &&
    c.recordRevision===String(info.recordRevision) && c.basisRevision===String(info.basisRevision) &&
    c.profileId===(snap?.runKey.profileId ?? t!.plan.profileId) &&
    c.profileVersion===(snap?.runKey.profileVersion ?? t!.plan.profileVersion) &&
    c.deviationUnit===(t?.plan.deviationUnit ?? "um") && c.targetUnit===(t?.plan.targetUnit ?? "mm") &&
    c.edition===m.edition && c.repeats.down===m.n && c.repeats.up===m.n &&
    Object.keys(c.metrics).length===m.fields.length && m.fields.every(k=>c.metrics[k]===String(m.values[k]));
}
