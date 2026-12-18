// Use only the read-only rational and certified rounding primitives of PR-B.
// No unit conversion is delegated to the positioning input parser.
import { Q, zero } from "../core/rational";
import { Expr, rounded } from "../core/expression";

export const q = (n: number, d = 1) => new Q(BigInt(n),BigInt(d));
export const square = (x: Q) => x.mul(x);
export const output = (x: Q | Expr) => rounded(x instanceof Q ? new Expr(x) : x, {field:"uncertainty"});
export function decimal(raw: string): Q {
  if (typeof raw !== "string" || raw.length > 4096) throw Error("Нужна десятичная строка до 4096 знаков.");
  const m = /^([+-]?)(\d+\.?\d*|\.\d+)(?:e([+-]?\d+))?$/i.exec(raw.trim().replace("−","-").replace(",","."));
  if (!m || Math.abs(Number(m[3] ?? 0)) > 4096) throw Error("Проверьте десятичную запись и порядок.");
  const power = Number(m[3] ?? 0) - (m[2].split(".")[1]?.length ?? 0);
  const n = BigInt(m[1] + m[2].replace(".",""));
  const d = power >= 0 ? new Q(n * 10n**BigInt(power)) : new Q(n,10n**BigInt(-power));
  output(d);
  return d;
}
export function normalized(raw: string): string | null {
  try {
    const d = decimal(raw);
    if (!d.n) return "0";
    let v = d.abs().n, denominator = d.d, places = 0;
    while (denominator > 1n) {
      if (denominator % 10n === 0n) denominator /= 10n;
      else if (denominator % 2n === 0n) { denominator /= 2n; v *= 5n; }
      else { denominator /= 5n; v *= 2n; }
      places++;
    }
    const s = v.toString().padStart(places + 1,"0");
    return (d.cmp(zero)<0 ? "-" : "") + (places ? s.slice(0,-places) + "." + s.slice(-places) : s);
  } catch { return null; }
}
export function series(raw: string): Q[] {
  const parts = raw.trim().split(/[;\n]/);
  if (parts.length < 2 || parts.length > 10000) throw Error("Нужны от 2 до 10 000 отсчётов через точку с запятой.");
  return parts.map(decimal);
}
export function span(xs: Q[]) {
  const hi = xs.reduce((a,b)=>a.cmp(b)>0?a:b);
  const lo = xs.reduce((a,b)=>a.cmp(b)<0?a:b);
  return hi.sub(lo);
}
