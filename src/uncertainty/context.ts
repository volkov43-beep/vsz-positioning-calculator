import { canonicalSnapshot } from "../core/snapshot";
import { decimal, q } from "./numeric";
import { metrics, type Profile, type UContext } from "./types";

export function same(a: unknown,b: unknown) { return canonicalSnapshot(a) === canonicalSnapshot(b); }
export const text = (x: unknown): x is string => typeof x === "string" && !!x.trim();
export const validDate = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
export function ensure(ok: unknown,message: string): asserts ok { if (!ok) throw Error(message); }
export function freeze<T>(x: T): T {
  if (x && typeof x === "object") {
    for (const v of Object.values(x)) freeze(v);
    Object.freeze(x);
  }
  return x;
}

// A trusted profile descriptor comes from the host catalog, never from imported JSON.
export function assertContext(c: UContext, p: Profile) {
  canonicalSnapshot(c);
  ensure(c?.schema === "vsz-uncertainty-context-1","Версия контекста не поддерживается.");
  ensure([c.trialId,c.runId,c.inputDigest,c.recordRevision,c.basisRevision,c.profileId,
    c.profileVersion,c.numericalPolicyVersion,c.axisName].every(text) &&
    Number.isSafeInteger(c.inputRevision) && c.inputRevision>=0, "Неполный ключ испытания.");
  ensure(["2006","2016"].includes(c.edition) && ["linear","rotary"].includes(c.axisKind) &&
    ["standard","stepped","other"].includes(c.cycle) && ["full","agreed-section","unknown"].includes(c.extent) &&
    ["confirmed","unconfirmed","outOfScope"].includes(c.applicability),"Неизвестная процедура.");
  ensure(p && ["short","long","section","unsupported"].includes(p.procedure) &&
    (["profileId","profileVersion","numericalPolicyVersion","edition","axisKind","cycle"] as const)
      .every(key => c[key] === p[key]),"Не совпадает профиль или версия методики.");
  ensure(c.axisKind === "linear" ? c.targetUnit === "mm" && c.deviationUnit === "um"
    : c.targetUnit === "deg" && c.deviationUnit === "arcsec","Единицы не соответствуют оси.");
  const travel = decimal(c.fullTravel);
  const range = decimal(c.rangeEnd).sub(decimal(c.rangeStart));
  ensure(travel.n>0n && range.n>0n && range.cmp(travel)<=0,"Проверьте ход и крайние команды.");
  const { up,down } = c.repeats;
  ensure([up,down].every(n=>Number.isSafeInteger(n) && n>=0) && up+down>0,"Неверное число подходов.");
  const single = up===1 && down===1;
  ensure(c.metrics && Object.keys(c.metrics).length,"Нет результатов измерения.");
  for (const [k,v] of Object.entries(c.metrics)) {
    ensure(metrics.some(key=>key===k) && !(single && /^[RA]/.test(k)), "Недопустимый показатель "+k);
    ensure(decimal(v).n>=0n || k==="Bbar","Отрицательное значение "+k);
  }
  const ids = new Set<string>();
  if (c.series !== undefined) ensure(Array.isArray(c.series),"Неверный состав серий.");
  for (const row of c.series ?? []) {
    ensure(text(row.positionId) && !ids.has(row.positionId),"Проверьте идентификаторы серий.");
    ids.add(row.positionId);
    for (const sd of [row.upSd,row.downSd])
      if (sd!==undefined) ensure(!single && decimal(sd).n>=0n,"Недоступное или отрицательное s.");
    if (row.reversal!==undefined) decimal(row.reversal);
  }
  return { short: travel.cmp(q(2000))<=0, shortRange: range.cmp(q(2000))<=0, overFour:travel.cmp(q(4000))>0 };
}
