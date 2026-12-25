import {it,expect} from "vitest";
import {readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {fixture} from "../measure/fixture";
import {writeRecovery,readRecovery} from "../../../../src/storage/exchange";
import { Opening } from "../../../../src/web/ux06/bridge/record";
import {newForm} from "../../../../src/web/ux03gData";
import {legacyView,passportGate} from "../../../../src/web/ux06/shell";
const dir=process.env.UX065_QA, input=process.env.UX06_INPUT;
it("revokes an opening after edit and cancellation, separates the name",()=>{
  const s=new Opening("legacy"),v=legacyView(newForm());
  const initial=s.state();
  s.drafts.rename("Имя");s.drafts.edit(v,"year","20хх");s.tick();
  expect(passportGate(v,s.drafts.fields).errors[0].target.fieldId).toBe("year");
  s.drafts.cancel("year");s.tick();expect(s.state()).not.toBe(initial);
  expect(v.title).not.toBe("Имя");s.close();expect(s.active).toBe(false);
});
if(dir && input) for(const mode of ["deviation","achieved"] as const) it("independent synthetic travel for browser exchange "+mode,async()=>{
  const ui=JSON.parse(readFileSync(join(input,"20_REFERENCES/04_EXAMPLE/UI_DATA.json"),"utf8"));
  const trial=await fixture(mode,ui.targets.map((row:{display:string})=>row.display));
  const bytes=await writeRecovery({trial,runs:[],reports:[]});
  expect((await readRecovery(bytes)).trial.inputs.positions).toHaveLength(11);
  writeFileSync(join(dir,mode+".json"),bytes);
  if (mode==="deviation") {
    const complete=structuredClone(trial);
    complete.conditions.fields.cycle="Стандартный цикл";
    const program=await writeRecovery({trial:complete,runs:[],reports:[]});
    expect((await readRecovery(program)).trial.conditions.fields.cycle).toBe("Стандартный цикл");
    writeFileSync(join(dir,"specified.json"),program);
  }
});
