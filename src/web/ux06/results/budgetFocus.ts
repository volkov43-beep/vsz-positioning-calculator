import { inputs, type Budget, type Field } from "../../../uncertainty";
import { text, validDate } from "../../../uncertainty/context";
import { series } from "../../../uncertainty/numeric";

// Problem.field is a stable PR-C address, sometimes shared by several editors.
// Pick one actionable gap in the current form. Never evaluate U or change a value.
export function budgetFocus(b:Budget, key:string, section:boolean):string|null {
  const {calibration:d, thermal:t, environment:e, setup, method:m}=b;
  if (key==="external") return "external";
  if (b.context.axisKind!=="linear") return null;

  if (Object.hasOwn(inputs,key)) {
    const f=key as Field, r=b.readings[f];
    if (r.state!=="excluded") {
      if (r.state==="unknown" || !text(r.raw) || r.normalized===null) return f+".raw";
      const range=f.startsWith("r") || f==="cal" && d.branch==="manufacturer";
      if (range && r.kind!=="half" && r.kind!=="full") return f+".kind";
    }
    if (!text(r.sourceId)) return f+".source";
    if (!text(r.basis)) return f+".basis";
    if (r.state==="excluded") return null;
    // Sign and zero are input constraints. Never treat a valid value as a
    // substitute target for a failed exclusion or a missing calibration.
    if ((f==="L" && r.normalized==="0") ||
        (!f.startsWith("temp") && !f.startsWith("alpha") && r.normalized?.startsWith("-")))
      return f+".raw";
    if ((f==="tempM" || f==="tempP") && t.mode==="none" && r.normalized!=="20") return "mode";
    return null;
  }

  switch (key) {
    case "method":
      if (m.choice!==(b.context.edition==="2006"?"supplement":"annex")) return "method";
      if (!text(m.document)) return "method.document";
      if (!validDate(m.date)) return "method.date";
      if (!text(m.scope)) return "method.scope";
      if (!text(m.engineer)) return "method.engineer";
      if (section && !text(m.sectionBasis)) return "method.sectionBasis";
      if (section && !m.sectionConfirmed) return "method.sectionConfirmed";
      return m.confirmed ? "method" : "method.confirmed";
    case "calibration":
      if (!validDate(d.date)) return "calibration";
      return text(d.scope)?null:"calibration.scope";
    case "k":
      if (d.branch!=="absolute" && d.branch!=="specific") return null;
      return d.certificate!=="yes" ? "certificate" : "k";
    case "setup":
      if (!text(setup.basis)) return "setup";
      return setup.within10 ? null : "setup.within10";
    case "trace":
      if (t.mode==="unknown") return "mode";
      if (!text(t.trace)) return "trace";
      return text(t.correction)?null:"thermal.correction";
    case "Tp":
    case "Kp": {
      if (t[key]==="unknown") return key;
      const basis=key==="Tp"?"tpBasis":"kpBasis";
      return text(t[basis])?null:basis;
    }
    case "tpBasis":
      return t.Tp==="matched" && t.mode!=="automatic" ? "mode" : "tpBasis";
    case "layout":
      if (!text(e.layout)) return "layout";
      return e.confirmed ? null : "environment.confirmed";
    case "V":
      if (e.mode!=="series") return null;
      try { series(e.samples); } catch { return "samples"; }
      // Two populated sources can disagree. The user must compare them.
      return null;
    case "branch": case "certificate": case "resolution": case "mode":
    case "machineSeries": case "deviceSeries": case "kpBasis":
    case "environment": case "minutes": case "samples":
      return key;
    default: return null;
  }
}
