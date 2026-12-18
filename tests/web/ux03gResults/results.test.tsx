import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { calculateAxis } from "../../../src/core/axis";
import { axisFields } from "../../../src/core/aggregate";
import { prepareReport, type ReportSnapshot } from "../../../src/reporting/snapshot";
import { draft, editorPosition } from "../../../src/web/model";
import { newRecord } from "../../../src/web/reportRecord";
import { freshSession } from "../../../src/web/planModel";
import { ResultsPanel } from "../../../src/web/ux03gResults";
import { Explain } from "../../../src/web/ux03gResults/Explain";
import { fmt, metrics, operands, signedTotal } from "../../../src/web/ux03gResults/data";
import { extent, fraction, line, series } from "../../../src/web/ux03gResults/series";

const five = (n: number) => Array<string>(5).fill(String(n));
const pair = (x: number, down: number, up: number) => editorPosition("id" + x, String(x), five(up), five(down));
async function snapshot(rows = draft(true).inputs.positions, settings = {}) {
  const req = draft(true);
  req.inputs.positions = rows;
  const record = newRecord(req.trialId);
  Object.assign(record.presentation, settings);
  const s = await prepareReport(record, req, await calculateAxis(req), freshSession(), () => true);
  if (!s) throw Error("Expected a valid snapshot");
  return s;
}
const props = (s: ReportSnapshot) => ({ snapshot: s, selected: s.rows[0].stats.positionId,
  row: s.rows[0], select: () => {} });

describe("Presentation of real snapshots", () => {
  it("renders all fields in µm independently of document readiness", async () => {
    const s = await snapshot();
    const before = JSON.stringify(s);
    const html = renderToStaticMarkup(<ResultsPanel {...props(s)} />);
    for (const k of axisFields) {
      expect(html).toContain('data-metric="' + k + '"');
      expect(html).toContain(fmt(s.result.axis[k], 2) + " мкм");
    }
    expect(html).toContain("0/4");
    expect(html).toContain("Не оценена");
    expect(html).not.toMatch(/скачать|напечатать|\bNaN\b|Infinity/i);
    expect(JSON.stringify(s)).toBe(before);
  });
  it.each(axisFields)("links %s to the core value, definition, substitution and source", async field => {
    const s = await snapshot();
    const html = renderToStaticMarkup(<Explain {...props(s)} field={field} exact change={() => {}} />);
    const [, title, text, formula, clause] = metrics[field];
    for (const value of [title, text, formula, clause, fmt(s.result.axis[field], "full"),
      "n − 1", "мкм²", "Rᵢ", "μ↑ − μ↓", "ГОСТ 27843-2006"]) expect(html).toContain(value);
    for (const o of operands(s,field)) {
      expect(o.addresses.map(a => a.row.stats.positionId)).toEqual(s.result.extrema[o.kind].map(w => w.positionId));
      expect(html).toContain(fmt(o.value, "full"));
    }
  });
  it("preserves all ties and all active candidates", async () => {
    const s = await snapshot([pair(0,0,0),pair(1,0,0),pair(2,0,0)]);
    expect(Object.values(s.result.axis).every(x => x === 0)).toBe(true);
    expect(operands(s,"A").map(a => a.addresses.length)).toEqual([6,6]);
    expect(operands(s,"R")[0].addresses).toHaveLength(3);
    expect(s.rows[0].stats.activeCandidates).toEqual(["cross","up","down"]);
  });
  it("distinguishes matching represented statistics from protected winners", async () => {
    const s = await snapshot([pair(0,1,0),editorPosition("q","2",five(0),["1","1","1","1","1.0000000000000002"])]);
    const max = operands(s,"E_down")[0];
    expect(max.addresses.map(a => a.row.order)).toEqual([2]);
    expect(max.matches.map(a => a.row.order)).toEqual([1]);
  });
  it("keeps the signed numerator across cancellation", async () => {
    const s = await snapshot([pair(0,4,0),pair(1,0,4)]);
    expect(s.result.axis).toMatchObject({B:4, Bbar:0});
    expect(signedTotal(s.rows)).toBe(0);
  });
  it("separates E, M and B in asymmetric constant series", async () => {
    const s = await snapshot([pair(0,0,4), pair(1,5,3)]);
    expect(s.result.axis).toMatchObject({B:4,Bbar:1,M:2,E_down:5,E_up:1,E:5,A:5,R:4});
    expect(signedTotal(s.rows)).toBe(2);
  });
  it("uses the winning directional candidate including n−1", async () => {
    const s = await snapshot([editorPosition("x","0",five(2),["0","1","2","3","4"])]);
    expect(s.rows[0].stats.activeCandidates).toEqual(["down"]);
    expect(s.result.axis.R).toBeCloseTo(4 * Math.sqrt(2.5), 13);
    expect(s.rows[0].stats.down.variance).toBe(2.5);
  });
  it("shows both endpoints of A with their actual directions", async () => {
    const s = await snapshot([pair(8,4,3),pair(7,0,-1.8)]);
    expect(operands(s,"A").map(a => [a.addresses[0].d,a.addresses[0].row.order])).toEqual([["down",1],["up",2]]);
    expect(s.result.axis.A).toBe(5.8);
  });
  it.each([[1.005,"1,01"],[-1.005,"−1,01"],[-0,"0,00"],[0.00001,"0,000010"],[-1e-12,"−1,00e-12"]] as const)("formats %s at display only", (n, label) => expect(fmt(n,2)).toBe(label));
  it("never merges nearby means just because they format the same", async () => {
    const s = await snapshot([pair(0,1,1),pair(1,1.00001,1)]);
    const o = operands(s,"E_down")[0];
    expect(o.addresses.map(a => a.row.order)).toEqual([2]);
    expect(o.matches).toHaveLength(0);
  });
});

describe("Chart coordinates", () => {
  it.each([[0,2],[1,2],[2,6],[3,1],[4,1],[5,3]])("view %i has %i marked series", async (v,n) => {
    const s = await snapshot([pair(101,-1,-3),pair(-10,3,2),pair(24,5,-1)]);
    const items = series(s,v,4);
    expect(items).toHaveLength(n);
    expect(new Set(items.map(i => i.mark)).size).toBe(n);
    expect(new Set(items.map(i => i.color)).size).toBe(n);
    for (const item of items) {
      expect(item.points.map(p => [p.id,p.x])).toEqual([["id101",101],["id-10",-10],["id24",24]]);
      expect(item.points.every(p => Number.isFinite(p.y))).toBe(true);
    }
  });
  it("does not change unit twice or rely on repeat array order", async () => {
    const row = pair(3,1,1);
    row.observations.up = [5,2,3,4,1].map(repeat => ({ repeat, raw:"0.00"+repeat, sourceUnit:"mm" }));
    const s = await snapshot([row]);
    expect([1,2,3,4,5].map(j => series(s,0,j)[1].points[0].y)).toEqual([1,2,3,4,5]);
    expect(s.rows[0].up[4].raw).toBe("0.005");
  });
  it("respects presentation preferences and keeps paired sign", async () => {
    const s = await snapshot([pair(0,5,1)], { downFirst:false,showObservations:true,showMeanBoth:true });
    const items = series(s,2,1);
    expect(items).toHaveLength(9);
    expect(items[0].id).toBe("rawUp");
    expect(new Set(items.map(i => i.mark)).size).toBe(9);
    expect(series(s,4,3)[0].points[0].y).toBe(-4);
  });
  it("preserves physical spacing and symmetric huge domains", () => {
    expect(fraction(17,extent([7,17,107]))).toBe(.1);
    expect(fraction(0,extent([-1e308,1e308]))).toBe(.5);
    expect(fraction(-5,extent([-5,-5]))).toBe(.5);
  });
  it("breaks the polyline on gaps and non-finite inputs", () => {
    const points = [1,2,null,1,Infinity,3,NaN].map((y,x) => ({id:String(x),x,y}));
    expect(line(points,n => n,n => n)).toBe("M0 1L1 2M3 1M5 3");
  });
  it("retains all 2048 addresses and a single interior peak", async () => {
    const s = await snapshot(Array.from({length:2048},(_,i) => pair(i/2,i === 1307 ? -7 : 0,0)));
    const points = series(s,4,1)[0].points;
    expect(points).toHaveLength(2048);
    expect(points[1307]).toEqual({id:"id653.5",x:653.5,y:7});
    expect(operands(s,"B")[0].addresses[0].row.order).toBe(1308);
  },30000);
});

describe("Host snapshot gate", () => {
  it.each(["missing","stale","revision","cancelled"])("does not render %s", async mode => {
    const req = draft(true);
    if (mode === "missing") req.inputs.positions[0].observations.up[0].raw = "";
    const result = await calculateAxis(req);
    if (mode === "stale") req.inputs.positions[1].observations.down[0].raw = "1";
    if (mode === "revision") req.inputRevision++;
    const s = await prepareReport(newRecord(req.trialId),req,result,freshSession(),()=> mode !== "cancelled");
    expect(s).toBeNull();
    expect(renderToStaticMarkup(<>{s && <ResultsPanel {...props(s)} />}</>)).toBe("");
  });
});
