import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup as render } from "react-dom/server";
import { expect, it } from "vitest";
import { snapshotDigest } from "../../../../src/core/snapshot";
import { calculateMode } from "../../../../src/core/ux03gModes/run";
import { decimal,quantity } from "../../../../src/core/ux03gModes/decimal";
import { propose } from "../../../../src/planning/ux03gModes";
import { acceptPlan,backupBytes,replaceRows } from "../../../../src/storage/modeTrial";
import { makePassport } from "../../../../src/web/ux03gModes/passport";
import { specimen } from "../../../planning/ux03gModes/specimen";
import { applyFormCommand,applyReading } from "../../../../src/web/ux03gData/commands";
import { revision } from "../../../../src/web/ux03gData/view";
import { metrics, operands } from "../../../../src/web/ux03gResults/data";
import { editBudget, isCurrentUncertainty } from "../../../../src/uncertainty";
import { checkedResult,profileFor } from "../../../../src/storage/uncertainty";
import { UncertaintyPanel } from "../../../../src/web/ux03gUncertainty/UncertaintyPanel";
import { ResultsPane, describeContents, projectResults, type Source } from "../../../../src/web/ux06/results";
import { locate,address } from "../../../../src/web/ux06/results/source";
import { examplePort, linear, approved, restored, type Control } from "./fixtures";

type Snap = Awaited<ReturnType<typeof linear>>["snapshot"];
const basic = (snapshot:Snap):Source => ({kind:"legacy",snapshot,selected:snapshot.rows[0].stats.positionId,select:()=>{}});
const display = (source:Source|null,assessment=null as React.ReactNode) =>
  render(<ResultsPane source={source} selection={null} assessment={assessment} legacyReport={null}
    history={<p>Архив запусков</p>} port={{...examplePort,branch:source?.kind??"legacy"}}/>);

it("null source protects all numbers and leaves the history route",()=>{
  const html=display(null,<p>STALE</p>);
  expect(html).toContain("Архив запусков");
  expect(html).not.toMatch(/STALE|data-total|data-line|data-preview/);
});
it("rejects mismatched trial, input, run and expired selection",async()=>{
  const {snapshot:s}=await linear();
  for(const key of ["trialId","inputRevision","runId","inputDigest"])
    expect(projectResults(basic({...s,runKey:{...s.runKey,[key]:"other"}}))).toBeNull();
  const m=projectResults(basic(s))!;
  const p={runId:m.runId,metric:"raw",series:"rawDown",positionId:"sample-04",direction:"down",repeat:3} as const;
  expect(locate(m,p)).toEqual({i:3,v:0});
  for(const change of [{runId:"old"},{positionId:"missing"},{repeat:0},{repeat:6},{repeat:null},{direction:"up" as const}])
    expect(locate(m,{...p,...change})).toBeNull();
});
it.each([0,3,4])("keeps numbers independently of %i/4 groups",async n=>{
  const {snapshot}=await linear(undefined,n);
  const source=basic(snapshot), m=projectResults(source)!;
  expect(describeContents(m,examplePort).missing).toHaveLength(4-n);
  expect(display(source).match(/data-field-key=/g)).toHaveLength(12);
});
it("keeps ties, all candidates and coincident markers",async()=>{
  const {snapshot:s}=await linear(undefined,0,true);
  expect(operands(s,"A").map(x=>x.addresses.length)).toEqual([22,22]);
  expect(operands(s,"R")[0].addresses).toHaveLength(11);
  for(const row of s.rows) expect(row.stats.activeCandidates).toEqual(["cross","up","down"]);
  expect(display(basic(s))).toContain("Точки рядом или совпадают");
});
it.each(["year","speed"])("PR-C invalidation on %s",async fieldId=>{
  const c=await approved();
  let result=applyFormCommand(c,{trialId:c.record.trialId,revision:revision(c),
    edit:{type:"edit",fieldId,raw:fieldId==="year"?"2020":"200"}});
  if(result.state==="confirm") result=result.confirm(c);
  if(result.state!=="applied")throw Error(JSON.stringify(result));
  expect(result.next.snapshot).toBeNull();
  expect(result.next.current).toBe(c.current);
  expect(result.next.record.recordRevision).not.toBe(c.record.recordRevision);
  expect(result.next.record.basisRevision===c.record.basisRevision).toBe(fieldId==="year");
  expect(!!result.next.planning.receipt).toBe(fieldId==="year");
});
it("achieved coordinate: source unit and revocation even after restoring raw",async()=>{
  const c=await approved(), m=projectResults(basic(c.snapshot))!;
  expect(m.reading(0,"up",1)).toEqual({raw:"9.995",unit:"мм"});
  const row=c.snapshot.rows[0];
  let live:Parameters<typeof applyReading>[0]=c;
  for(const raw of ["9.996","9.995"]) {
    const step=applyReading(live,{trialId:c.request.trialId,positionId:row.stats.positionId,
      targetMm:row.targetRaw,direction:"up",repeat:1,raw,revision:revision(live),entryMode:"achieved",sourceUnit:"mm"});
    if(step.state!=="applied")throw Error(step.message);
    live=step.next;expect(live.snapshot).toBeNull();expect(live.current).toBeNull();
  }
  expect(live.request.inputRevision).toBeGreaterThan(c.request.inputRevision);
});

const modes=["linear-short","linear-long","linear-section","rotary-short","rotary-multi","rotary-section"] as const;
for(const kind of modes) for(const edition of ["2006","2016"] as const) for(const entry of ["achieved","deviation"] as const) {
  it("calculation and presentation · "+kind+" "+edition+" "+entry,async()=>{
    const spec=specimen(kind,edition), angular=kind.startsWith("rotary");
    const passport=makePassport();
    spec.passportDigest=await snapshotDigest(passport);
    spec.entry=entry;
    if(entry==="achieved")spec.sourceUnit=angular?"deg":"mm";
    const plan=propose(spec);
    const t=await acceptPlan(plan,passport);
    const trial=replaceRows(t,plan.positions.map(p=>{
      const a=quantity(p.target,plan.targetUnit),d=quantity("0.001",plan.targetUnit);
      return {positionId:p.positionId,down:Array<string>(plan.n).fill(entry==="achieved"?decimal(a.add(d)):"1"),
        up:Array<string>(plan.n).fill(entry==="achieved"?decimal(a.sub(d)):"-1")};
    }));
    const {math,run}=await calculateMode(trial);
    trial.runs.push(run);trial.activeRunId=run.runId;
    const source={kind:"mode" as const,trial,math,runId:run.runId}, m=projectResults(source)!;
    const single=kind==="rotary-multi" || kind==="linear-long";
    expect(m.views.length).toBe(single?4:6);
    expect(m.fields.length).toBe(single?6:12);
    expect(m.unit).toBe(angular?"″":"мкм");
    expect(m.xUnit).toBe(angular?"°":"мм");
    expect(m.lines(0,1).find(s=>s.direction==="down")!.points[0].y).toBe(angular && entry==="achieved"?3.6:1);
    expect(m.lines(1,1).find(s=>s.direction==="up")!.points[0].y).toBe(angular && entry==="achieved"?-3.6:-1);
    expect(display(source).match(/data-field-key=/g)).toHaveLength(m.fields.length);
    for(const view of m.views)for(const line of m.lines(view,1))
      expect(line.points.map(x=>x.x)).toEqual(plan.positions.map(x=>Number(x.target)));
    expect(projectResults({...source,trial:{...trial,activeRunId:null}})).toBeNull();
    expect(projectResults({...source,trial:{...trial,plan:{...plan,spec:{...spec,cycle:"stepped"}}}})).toBeNull();
    expect(projectResults({...source,trial:{...trial,inputRevision:trial.inputRevision+1}})).toBeNull();
  });
}

const input=process.env.UX064_INPUT;
if(input) {
  const refs=join(input,"20_REFERENCES");
  it("EX-DIR 12 + 110 + 121 · absolute error <= 1e-12 for fixed comparison only",async()=>{
    const ui:Control=JSON.parse(readFileSync(join(refs,"04_EXAMPLE/UI_DATA.json"),"utf8"));
    const {snapshot:s}=await linear(ui), m=projectResults(basic(s))!;
    let maxError=0,count=0,points=0;
    function check(a:number,b:number) {
      const delta=Math.abs(a-b);maxError=Math.max(maxError,delta);
      expect(delta).toBeLessThanOrEqual(1e-12);
    }
    expect(m.fields).toHaveLength(12);
    for(const k of m.fields)check(m.values[k]!,ui.axis.find(v=>v.symbol===metrics[k][0])!.value);
    const lines=m.views.flatMap(v=>m.lines(v,1));
    for(const line of ui.series)for(const [i,p] of line.points.entries()){
      const item=lines.find(x=>x.id===line.id)!.points[i];
      check(item.x,p.x);check(item.y!,p.y);points++;
    }
    for(const [i,row] of ui.observations.entries())for(const d of ["down","up"] as const)
      for(const [j,v] of row[d].entries()){
        const r=m.lines(0,j+1).find(x=>x.direction===d)!.points[i];
        expect(r.id).toBe(m.stats[i].positionId);check(r.y!,v);check(Number(m.reading(i,d,j+1).raw),v);count++;
      }
    expect([count,points]).toEqual([110,121]);
    expect(m.values.Bbar!).toBeLessThan(0);
    // The spreadsheet ties at 3.42. Protected expressions over binary64 inputs differ.
    const max=operands(s,"E_down")[0];
    expect(max.addresses.map(x=>x.row.order)).toEqual([2]);
    expect(max.matches.map(x=>x.row.order)).toEqual([3]);
    expect([s.rows[1].stats.down.mean,s.rows[2].stats.down.mean]).toEqual([3.42,3.42]);
    expect([...max.addresses,...max.matches].map(x=>x.row.order)).toEqual([2,3]);
    expect(s.rows[0].stats.reversal).toBeCloseTo(-3.86,12);
    expect(s.rows[4].stats.down.mean).toBeCloseTo(1.44,12);
    expect(address(3,"down",3)).toBe("I6");
    console.log(JSON.stringify({case:"EX-DIR",maxError,count,points,values:m.values}));
  });
  it.each([[3,11],[6,4],[10,11],[17,0]])("reopen %i · current U count %i",async(no,count)=>{
    const {trial:t,result}=await restored(readFileSync(join(refs,"05_PRC/qa-modes/final/example-"+no+".json")));
    const cur=t.uncertainty!.current!,{budget,context}=cur, profile=profileFor(context);
    const source:Source={kind:"mode",trial:t,math:result.math,runId:result.run.runId};
    const m=projectResults(source)!;
    const html=display(source,<UncertaintyPanel context={context} profile={profile} budget={budget} result={cur.result}/>);
    const other=display(basic((await linear()).snapshot),<UncertaintyPanel context={context} profile={profile} budget={budget} result={cur.result}/>);
    expect(other).toContain("Оценка относится к другой версии");
    expect(other).not.toContain("data-count=");
    expect(html).toContain('data-count="'+count+'">'+count+" из "+m.fields.length);
    expect(html.match(/data-metric=/g)).toHaveLength(m.fields.length);
    if(m.n===1){
      expect(html).not.toMatch(/data-(field-key|metric|total)="[AR]|±2s|Rᵢ/);
      expect(m.lines(2,1)).toEqual([]);
    }
    if(no===6){
      expect(address(16,"up",1)).toBe("AJ4");
      expect(html).toContain("А.18");
      expect(cur.result!.metrics.M.status).toBe("NEEDS_METROLOGIST");
    }
    if(no===17)expect(html).toContain('data-external="valid"');
    expect(cur.result!.metrics.Bbar.status).toBe("NO_METHOD");
    let live=true;
    const late=checkedResult(budget,context,()=>live);
    live=false;
    await expect(late).rejects.toThrow();
    const changed=editBudget(budget,budget.budgetRevision,d=>{d.method.document+="*";});
    expect(isCurrentUncertainty(cur.result,context,changed,profile)).toBe(false);
    expect(isCurrentUncertainty(cur.result,{...context,runId:"other"},budget,profile)).toBe(false);
    const next=structuredClone(t.rows);next[0].up[0]="0";
    const dirty=replaceRows(t,next),reset=replaceRows(dirty,t.rows);
    expect(reset.activeRunId).toBeNull();expect(reset.uncertainty!.current).toBeNull();
    expect(projectResults({...source,trial:reset})).toBeNull();
    const reread=await restored(await backupBytes(t));
    expect([reread.trial.runs.length,reread.trial.imports.length,reread.trial.uncertainty!.history.length]).toEqual([2,1,1]);
    expect(reread.result.run).toEqual(result.run);
    console.log(JSON.stringify({no,profile:context.profileId,n:m.n,keys:m.fields,count,unit:m.unit,
      external:cur.result!.external.filter(x=>x.valid).length}));
  },30000);
}
