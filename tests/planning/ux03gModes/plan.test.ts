import { describe, expect, it } from "vitest";
import type { Edition, ModeKind, ModeSpec } from "../../../src/core/ux03gModes/types";
import { defaults, preliminary, propose, verifyPlan } from "../../../src/planning/ux03gModes";
import { specimen } from "./specimen";

const kinds: ModeKind[] = ["linear-short","linear-long","linear-section","rotary-short","rotary-multi","rotary-section"];
const editions: Edition[] = ["2006","2016"];

describe.each(editions)("Паспорт и воспроизводимость %s", edition => {
  it.each(kinds)("%s", kind => {
    const s = specimen(kind, edition);
    const p = propose(s);
    expect(p.blockers).toEqual([]);
    expect(p.warnings).toEqual([]);
    expect(p.n).toBe(["linear-long", "rotary-multi"].includes(kind) ? 1 : 5);
    expect(p.positions.length).toBeGreaterThanOrEqual(preliminary(s).min);
    expect(p.profileId).toBe("vsz-" + edition + "-" + kind + "-v1");
    expect(new Set(p.positions.map(x=>x.positionId)).size).toBe(p.positions.length);
    verifyPlan(JSON.parse(JSON.stringify(p)));
    const draft = propose({...defaults(kind, edition), unwrapped:s.unwrapped});
    expect(draft.blockers).toEqual([]);
    expect(draft.warnings.length).toBeGreaterThan(0);
    expect(draft.positions).toEqual(p.positions);
    s.targets = p.positions.map(v => v.raw).join("\n");
    expect(propose(s).positions).toEqual(p.positions);
    expect(p.spec.targets).toBe("");
    p.positions[1].target = "777";
    expect(() => verifyPlan(p)).toThrow(/не соответствует/);
  });
});

const rotary = (kind: ModeKind, edition: Edition) => ({...defaults(kind, edition), unwrapped:true});
const fixed = {choice:"fixed" as const, constraint:"Ограничение по синтетической программе"};
function equalRange(s: ModeSpec, width:string) {
  return {...s,fullTravel:width,rangeStart:"0",rangeEnd:width};
}

describe.each(editions)("Границы и охват %s", edition => {
  const lin = defaults("linear-short",edition);
  const long = defaults("linear-long",edition);
  const turn = rotary("rotary-short",edition);
  const multi = rotary("rotary-multi",edition);
  it.each([["1",5],["1000",5],["1001",6],["1500",8],["1999.999",10],["2000",10]] as const)(
    "короткая линейная, ход %s мм — %i или более", (width, min) => {
      const a = equalRange(lin,width);
      expect(preliminary(a).min).toBe(min);
      expect(propose(a).positions.length).toBe(min);
      expect(() => propose({...a,count:min-1})).toThrow(/Недостаточно/);
      expect(propose({...a,count:min+1}).positions.length).toBe(min+1);
    });
  it("плотность короткой оси определяется полным ходом, участок проверяется отдельно", () => {
    const p = propose({...lin, fullTravel:"2000",rangeStart:"10",rangeEnd:"810"});
    expect(p.positions.length).toBe(10);
    expect(p.warnings.join()).toMatch(/ход не подтверждён/);
    expect(() => propose({...lin, fullTravel:"2000.001"})).toThrow(/2000/);
    expect(() => propose({...long, fullTravel:"2000",rangeEnd:"1990"})).toThrow(/2000/);
    expect(() => propose({...lin, fullTravel:""})).toThrow(/Полный ход/);
    expect(() => propose({...lin, fullTravel:"0"})).toThrow(/положительн/);
  });
  it.each(["2000.001","4000","4000.001","4001"])("длинная ось %s мм", width => {
    const s = equalRange(long,width);
    const p = propose(s);
    const x = p.positions.map(v=>Number(v.target));
    expect((x.at(-1)!-x[0])/(x.length-1)).toBe(250);
    expect(x[1]-x[0]).not.toBe(250);
    expect(p.n).toBe(1);
    expect(p.notes.some(v=>v.includes("свыше 4000 мм"))).toBe(edition==="2016" && Number(width)>4000);
    const section = {...defaults("linear-section",edition), fullTravel:width,rangeStart:"0",rangeEnd:"2000"};
    const part = propose(section);
    expect(part.n).toBe(5);
    expect(part.extent).toBe("agreed-section");
    expect(part.profileId).not.toBe(p.profileId);
    expect(part.warnings.join()).toMatch(/соглашение/);
    expect(() => propose({...section,rangeEnd:"2000.001"})).toThrow(/участок/);
  });
  it("реверсы на границе хода 4000 мм оставляют место для подхода", () => {
    const s = {...equalRange(long,"4000"), reverseLow:"0", reverseHigh:"4000",clearance:"15",agreement:"S-02",remainder:"По 125 с обеих сторон"};
    const p = propose(s);
    expect(p.positions).toHaveLength(16);
    expect(p.positions[0].target).toBe("125");
    expect(p.positions.at(-1)!.target).toBe("3875");
  });
  it("границы сегментов, дополнительный адрес, запрет непокрытого сегмента", () => {
    const s = {...long,segments:"10;35;1200"};
    const base = propose(long);
    expect(() => propose({...s,targets:base.positions.map(x=>x.target).join(";")})).toThrow(/Сегмент/);
    const p = propose(s);
    expect(p.positions.length).toBe(13);
    expect(p.notes.some(v=>v.includes("Охвачено сегментов") && v.includes("4"))).toBe(true);
    const rows = p.positions.map((x,i)=>(i<2 ? "*" : "") + x.target).join(";");
    expect(propose({...s,targets:rows}).positions.map(t=>t.target)).toEqual(p.positions.map(t=>t.target));
    expect(() => propose({...s,segments:"120;120;240"})).toThrow(/возрастающие/);
    expect(() => propose({...long, ...fixed, targets:base.positions.map((t,i)=>i===0?"51":t.target).join(";")})).toThrow(/250/);
  });
  it.each([["89.99",3],["90",3],["90.0001",5],["180",5],["180.0001",8],["360",8]] as const)(
    "угловой ход %s° — минимум %i", (width,min) => {
      const s = equalRange(turn,width);
      expect(preliminary(s).min).toBe(min);
      const p = propose(s);
      expect(p.positions.length).toBeGreaterThanOrEqual(min);
      expect(p.targetUnit).toBe("deg");
      expect(p.deviationUnit).toBe("arcsec");
      expect(p.n).toBe(5);
      if (edition==="2016") for (const x of [0,90,180,270]) if (x<=Number(width))
        expect(p.positions.map(v=>v.target)).toContain(String(x));
      expect(() => propose({...s,count:min-1})).toThrow(/Недостаточно/);
    });
  it("многооборотная граница, пять оборотов, остаток и неограниченный ход", () => {
    expect(() => propose(equalRange(turn,"360.0001"))).toThrow(/360/);
    expect(() => propose(equalRange(multi,"360"))).toThrow(/360/);
    expect(() => propose(equalRange(multi,"360.0001"))).toThrow(/неполного/);
    const partial = {...equalRange(multi,"360.0001"),...fixed,agreement:"Согласовано",remainder:"Последняя цель согласована отдельно",
      targets:"0;45;90;135;180;225;270;315;360;360.0001"};
    expect(propose(partial).warnings.join()).toMatch(/Неполный/);
    const full = propose(equalRange(multi,"1800"));
    expect(full.n).toBe(1);
    if (edition === "2016") expect(full.positions).toHaveLength(40);
    expect(() => propose(equalRange(multi,"1800.0001"))).toThrow(/1800/);
    for(const long of [{...multi,fullTravel:"1800.001"},{...multi,unlimited:true,fullTravel:""}]) {
      expect(() => propose(long)).toThrow(/соглашение/);
      const p = propose({...long,travelSource:"S",agreement:"Основание",remainder:"Остаток вне участка"});
      expect(p.extent).toBe("agreed-section");
      expect(p.fullTravel).toBe(long.fullTravel);
      expect(p.rangeEnd).toBe("720");
    }
    expect(() => propose({...rotary("rotary-section",edition), rangeEnd:"349.99"})).toThrow(/ровно 360/);
  });
  it("0° и 360° отдельны, знак DMS общий, развёртка и маркировка обязательны", () => {
    const s = {...equalRange(turn,"360"),...fixed,targets:"0;45;90;135;180;225;270;315;360"};
    const p = propose(s);
    expect(p.positions[0].positionId).not.toEqual(p.positions.at(-1)!.positionId);
    expect(p.positions[0].turn).toBe(0);
    expect(p.positions.at(-1)!.turn).toBe(1);
    expect(() => propose({...s,unwrapped:false})).toThrow(/развёрнутую/);
    expect(() => propose({...s,targets:s.targets+";0"})).toThrow(/возрастания/);
    const dms = {...turn,...fixed,grid:"0.001",targets:"−0° 30′ 0″;0;12° 15′ 12″;90;130"};
    const d = propose(dms);
    expect(d.positions[0]).toMatchObject({raw:"−0° 30′ 0″",target:"-0.5",turn:-1});
    expect(d.positions[2].target).toBe("12.253");
    expect(() => propose({...dms,targets:dms.targets.replace("15′","60′")})).toThrow(/Минуты/);
    expect(() => propose({...s,sourceUnit:"um"})).toThrow(/единицу/);
    expect(() => propose({...lin,sourceUnit:"deg"})).toThrow(/единицу/);
  });
  it("интервал 46° допустим по счёту 2016 и запрещён в 2006", () => {
    const points = Array.from({length:16},(_,i)=>22+i*45+(i===1 ? 1 : 0));
    const s = {...multi,...fixed,targets:points.join(";")};
    if (edition==="2006") expect(() => propose(s)).toThrow(/45°/);
    else expect(propose(s).positions).toHaveLength(16);
  });
  it("основные углы при заданной достижимости", () => {
    const s = {...turn,...fixed,targets:"-8;10;65;91;150"};
    if (edition === "2006") expect(propose(s).positions.length).toBe(5);
    else expect(() => propose(s)).toThrow(/основной угол/);
    expect(() => propose({...s,principal:"required"})).toThrow(/основной угол/);
    expect(() => propose({...s,principal:"limited"})).toThrow(/Обоснуйте/);
    expect(propose({...s,principal:"limited",principalReason:"Ограничение"}).warnings.join()).toMatch(/углов/);
  });
});

it("2016 — сорок целей не заменяют восьми на втором обороте", () => {
  const points = Array.from({length:40},(_,i)=>i*45);
  points[8] = 340;
  const s = {...equalRange(rotary("rotary-multi","2016"),"1800"),...fixed,targets:points.join(";")};
  expect(() => propose(s)).toThrow(/Оборот №2 содержит 7/);
});

it("2006 — контроль края до первой и после последней цели", () => {
  const points = Array.from({length:16},(_,i)=>i*42);
  const s = {...rotary("rotary-multi","2006"),...fixed};
  expect(() => propose({...s,targets:points.join(";")})).toThrow(/45°/);
  expect(() => propose({...s,targets:points.map(t=>t+50).join(";")})).toThrow(/45°/);
});

describe("§5.2 и исполняемая сетка", () => {
  const initial = {...defaults("linear-short","2016"),rangeStart:"0",rangeEnd:"1000",
    grid:"0.01",nominalStart:"0",pitch:"100"};
  const five = {...initial,targets:"0;95;200;300;400"};
  const known = {...five,period:"known" as const,tau:"5",periodSource:"Паспорт учебного винта"};
  it("свободный выбор 2006 и смещение за пределами 30 % шага", () => {
    const s = {...initial,edition:"2006" as const,targets:"0;60;210;305;415"};
    expect(propose(s).positions[1].offset).toBe("-40");
    expect(() => propose({...s,targets:"0;60;210;310;415"})).toThrow(/различные смещения/);
    expect(() => propose({...s,targets:"0;101;202;303;404"})).toThrow(/неодинаковые интервалы/);
  });
  it("проверка W1 для p=220 и старого расположения не допускает простую смену редакции", () => {
    const legacy = {...equalRange(initial,"2000"),nominalStart:"10",pitch:"220",
      targets:"10;156,67;376,67;670;890;1110;1330;1550;1770;1990"};
    expect(() => propose(legacy)).toThrow(/№2.*-73\.33.*66/);
  });
  it("граница τ, пересчёт r после сетки в обоих направлениях", () => {
    expect(propose(known).positions[1].offset).toBe("-5");
    expect(propose({...known,targets:"0;105.004;200;300;400"}).positions[1].offset).toBe("5");
    expect(() => propose({...known,targets:"0;105.005;200;300;400"})).toThrow(/5.01/);
    expect(() => propose({...known,gridOrigin:"0.006",targets:"0;105;200;300;400"})).toThrow();
    expect(() => propose({...known,gridOrigin:"0.004",targets:"0;105;200;300;400"})).toThrow(/5.004/);
    expect(() => propose({...known,tau:"0"})).toThrow(/положительный/);
    expect(() => propose({...known,tau:"-5"})).toThrow(/положительный/);
    expect(() => propose({...known,periodSource:""})).toThrow(/источник/);
    expect(() => propose({...known,period:"unspecified"})).toThrow(/Уточните/);
    expect(() => propose({...known,period:"unknown"})).toThrow(/очистите/);
  });
  it("предел для неизвестного периода включителен", () => {
    expect(propose({...five,targets:"0;130;170;300;400"}).positions[1].offset).toBe("30");
    expect(() => propose({...five,targets:"0;69;200;300;400"})).toThrow(/-31/);
  });
  it.each(["acceptance","periodic"] as const)("коррекция ЧПУ по той же сетке, назначение %s", purpose => {
    const s = {...five, purpose,targets:"0;100.004;200;300;400"};
    expect(propose(s).warnings.join()).toMatch(/Совпадения не проверены/);
    expect(propose({...s,correction:"none"}).warnings.join()).toMatch(/Совпадения не проверены/);
    expect(propose({...s,correction:"none",correctionSource:"Подтверждение"}).warnings.join()).not.toMatch(/Совпадения/);
    const table = {...s,correction:"table" as const,correctionVersion:"7",correctionSource:"S-01, та же база",
      correctionPoints:"100,00"};
    expect(() => propose(table)).toThrow(/№2.*ЧПУ №1/);
    expect(() => propose({...table,correctionPoints:"100.003",...fixed})).toThrow(/ЧПУ/);
    expect(() => propose({...table,correctionVersion:""})).toThrow(/версия/);
    expect(() => propose({...table,correctionSource:""})).toThrow(/источник/);
    const plan = propose({...table,correctionPoints:"100.005"});
    expect(plan.spec.correctionVersion).toBe("7");
    expect(plan.positions[1].target).toBe("100");
    expect(plan.positions[1].raw).toBe("100.004");
    expect(propose({...table,edition:"2006",...fixed}).positions.length).toBe(5);
  });
  it("вынужденные позиции требуют обоснования и сохраняют проверку повторов", () => {
    expect(() => propose({...five,choice:"fixed"})).toThrow(/основание/);
    expect(() => propose({...initial,...fixed})).toThrow(/введите цели/);
    expect(() => propose({...five,...fixed,targets:"0;50;50.004;300;400"})).toThrow(/сетке/);
    expect(() => propose({...five,...fixed,targets:"0;50;50;300;400"})).toThrow(/Повтор/);
    expect(() => propose({...five,...fixed,targets:"0;50;49;300;400"})).toThrow(/возрастания/);
    expect(() => propose({...five,...fixed,targets:"0;50;;300;400"})).toThrow(/пустую/);
    expect(() => propose({...five,...fixed,targets:"0;50;60;300;1001"})).toThrow(/границы/);
  });
  it("левый и правый реверс и физический охват", () => {
    const s = {...five,targets:"10;95;200;300;400",clearance:"5"};
    expect(() => propose({...s,reverseLow:"7"})).toThrow(/Слева/);
    expect(() => propose({...s,reverseHigh:"404"})).toThrow(/Справа/);
    expect(() => propose({...s,reverseHigh:"1001"})).toThrow(/шире/);
    expect(() => propose({...s,clearance:"-1"})).toThrow(/неотрицательным/);
    expect(propose({...s,reverseLow:"5",reverseHigh:"405"}).warnings.join()).toMatch(/подтверждение достижимости/);
  });
  it("контроль совпавших представлений, потери до нуля и переполнения", () => {
    const s = {...five,...fixed,targets:"0;50;50.000000000000000001;300;400",grid:"1e-18"};
    expect(() => propose(s)).toThrow(/binary64/);
    expect(() => propose({...five,pitch:"1e309"})).toThrow(/binary64/);
    expect(() => propose({...five,pitch:"1e-325"})).toThrow(/binary64/);
    expect(() => propose({...five,grid:"0"})).toThrow(/Шаг сетки/);
    expect(() => propose({...five,rangeStart:"1000"})).toThrow(/Конец участка/);
  });
});

describe("Заблокированные процедуры и отказ при искажениях", () => {
  const s = specimen("linear-short","2006");
  it.each([1,2,3,4,6,10,20])("сохранить произвольное n=%i, исключить расчёт", repeats => {
    const p = propose({...s,repeats});
    expect(p.n).toBe(repeats);
    expect(p.blockers.join()).toMatch(/требуется 5/);
    verifyPlan(p);
  });
  it.each(editions)("цикл, метод и отсутствие направления %s", edition => {
    const r = specimen("rotary-short",edition);
    const p = propose({...r,cycle:"stepped", sequence:"S-01, фактическая последовательность",conditions:"S-02",
      directions:"up", method:"range",repeats:6});
    expect(p.blockers).toHaveLength(4);
    expect(p.spec.sequence).toMatch(/S-01/);
    expect(p.spec.conditions).toMatch(/S-02/);
    expect(p.blockers[1]).toMatch(edition === "2016" ? /не предусмотрен/ : /a₁₀/);
    expect(propose({...r,cycle:"other"}).blockers).toHaveLength(1);
    expect(propose({...r,directions:"down"}).blockers).toHaveLength(1);
  });
  it("лимит числа целей учитывает дополнительные цели и не срезает избыточные строки", () => {
    const p = propose({...defaults("linear-short","2016"),count:2048});
    expect(p.positions).toHaveLength(2048);
    expect(() => propose({...s,count:2049})).toThrow(/2048/);
    expect(() => propose({...s,targets:Array(2049).fill("1").join(";")})).toThrow(/2048/);
    expect(() => propose({...defaults("linear-long","2016"),rangeEnd:"512000",fullTravel:"512000"})).toThrow(/2048/);
  });
  it("проверка паспорта при повторном чтении", () => {
    const p = propose({...s,passportDigest:"a".repeat(64)});
    for (const delta of [{edition:"unknown"},{extra:"ignored"},{cycle:false},{method:"sample2"},
      {repeats:21},{repeats:0},{repeats:2.5},{repeats:NaN},{count:Infinity},
      {conditions:42},{agreement:null},{period:""},{positive:" "},{axisName:" "},{frame:" "},
      {passportDigest:"invalid"},{decisionDate:"2027-02-29"},{decisionBy:"A".repeat(4097)}]) {
      expect(() => verifyPlan({...p,spec:{...p.spec,...delta} as ModeSpec})).toThrow();
    }
    for (const delta of [{targetUnit:"deg" as const},{profileId:"old"},{profileVersion:"2"},
      {warnings:["X"]},{n:1},{fullTravel:"999"},{blockers:["Y"]}]) {
      expect(() => verifyPlan({...p,...delta})).toThrow();
    }
  });
});

it("дополнительные цели не подменяют основные и отражены в полном размахе", () => {
  const s = {...defaults("linear-long","2016"),segments:"10;35;1200"};
  const plan = propose(s);
  expect(plan.notes.join()).toMatch(/размах целей 2545/);
  expect(plan.notes.join()).toMatch(/Размах основных целей 2500/);
  const rows = plan.positions.map((x,i)=>(i<2 ? "*" : "") + x.target);
  rows.splice(1,0,"*8");
  expect(() => propose({...s,targets:rows.join(";")})).toThrow(/уже охвачен/);
});

it("развёрнутая 360° не заменяет требуемую цель 0°", () => {
  const s = {...equalRange(rotary("rotary-short","2016"),"360"),...fixed,
    targets:"5;45;90;135;180;225;270;315;360"};
  expect(() => propose(s)).toThrow(/основной угол 0°/);
});
