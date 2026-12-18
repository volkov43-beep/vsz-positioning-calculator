import { Expr } from "../core/expression";
import { type Q } from "../core/rational";
import { decimal, output, q, square } from "./numeric";
import { text } from "./context";
import type { Budget, Correction, CorrectedRow, UContext } from "./types";

export function corrected(c: UContext,b: Budget,v: Q|undefined,short:boolean): Correction {
  if (!b.correction.requested) return {status:"OFF"};
  if (!short || !v || !b.environment.confirmed || b.environment.mode!=="series" ||
      !text(b.correction.basis) || (!c.series || c.series.length<5) || !c.metrics.R || !c.metrics.R_up || !c.metrics.R_down)
    return {status:"BLOCKED",reasons:["А.10 требует стандартного 5+5, исходных R, основания и полной независимой серии среды."]};
  const rows:CorrectedRow[]=[], reasons:string[]=[];
  const halfSquared=square(v.div(q(2)));
  let R=0,R_up=0,R_down=0;
  for (const {positionId, upSd, downSd, reversal} of c.series) {
    if (!upSd || !downSd || !reversal) {reasons.push(positionId+" · неполные s или Bᵢ."); continue;}
    const u=square(decimal(upSd)).sub(halfSquared),d=square(decimal(downSd)).sub(halfSquared);
    if (u.n<0n) reasons.push(positionId+" ↑ · s² − (V/2)² < 0");
    if (d.n<0n) reasons.push(positionId+" ↓ · s² − (V/2)² < 0");
    if (u.n<0n || d.n<0n) continue;
    try {
      const a=Expr.root(u),z=Expr.root(d);
      const rUp=output(a.scale(q(4))), rDown=output(z.scale(q(4)));
      const cross=output(a.add(z).scale(q(2)).add(new Expr(decimal(reversal).abs())));
      const both=Math.max(rUp,rDown,cross);
      rows.push({positionId,upSd,downSd,reversal,up:output(a),down:output(z),rUp,rDown,cross,both});
      R=Math.max(R,both); R_up=Math.max(R_up,rUp); R_down=Math.max(R_down,rDown);
    } catch { reasons.push(positionId+" · отказ по численной точности."); }
  }
  return reasons.length ? {status:"BLOCKED",reasons} : {status:"CORRECTED",rows,R_up,R_down,R};
}
