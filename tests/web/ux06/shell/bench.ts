// Isolated UX-06.2 test harness. Never import this module into the application.
import { snapshotDigest } from "../../../../src/core/snapshot";
import { propose } from "../../../../src/planning/ux03gModes";
import { acceptPlan, backupBytes, openBackup, type ModeTrial } from "../../../../src/storage/modeTrial";
import { listModes, loadMode, saveMode } from "../../../../src/storage/modeStore";
import { IndexedTrialRepository } from "../../../../src/storage/indexedDb";
import { prepareWrite, separateCopy } from "../../../../src/storage/repository";
import { readExchangeFile, writeRecovery, readRecovery } from "../../../../src/storage/exchange";
import type { StoredPayload } from "../../../../src/storage/file";
import { captureTrial, restoreTrial } from "../../../../src/storage/trial";
import { makePassport, modeView } from "../../../../src/web/ux03gModes/passport";
import { draft } from "../../../../src/web/model";
import { newRecord } from "../../../../src/web/reportRecord";
import { freshSession } from "../../../../src/web/planModel";
import { newForm, selectBasis, revision, type FormContext, type FormCommand, type UiAction } from "../../../../src/web/ux03gData";
import { PassportDrafts, livePassport, checkedEdit, displayName, labelIndex, planLabel, withRecordWrite, legacyView, moveExtra, passportGate, problemAt,
  target, type Branch, type Command, type Entry, type Issue, type LabelRow, type Port, type Profile, type Reply,
  type Target } from "../../../../src/web/ux06/shell";
import { specimen } from "../../../planning/ux03gModes/specimen";

const db = new IndexedTrialRepository({name:"ux062-stand-only"});
const labels = () => labelIndex("ux062-test-labels");
const uuid = () => crypto.randomUUID();
const errorText = (e:unknown) => e instanceof Error ? e.message : "Проверьте доступ к хранилищу.";
const ask = (message:string) => window.confirm(message);
export function sample(): FormContext {
  const request = draft(true);
  const record = newRecord(request.trialId);
  record.machine = {model:"Стенд X",serial:"S-01",year:"2020"};
  record.reportMeta = {title:"Проба X",date:"2026-12-18"};
  record.conditions.fields = {speed:"12",speedUnit:"мм/мин"};
  return {request,record,planning:freshSession()};
}
class Opening {
  key = uuid();
  buffer = new PassportDrafts(this.key);
  c = newForm();
  profile: Profile = {branch:"legacy",kind:"linear-short",edition:"2006",entry:null};
  passport = makePassport();
  mode:ModeTrial | null = null;
  history:Omit<StoredPayload,"trial"> = {runs:[],reports:[]};
  version: string | null = null;
  generation: string | null = null;
  index: LabelRow | null = null;
  label = "";
  dirty = false;
  retry = false;
  auto = false;
  get branch() { return this.profile.branch; }
  get spec() {
    const {kind,edition,entry} = this.profile;
    const base = specimen(kind,edition);
    return entry === "achieved" ? {...base,entry,sourceUnit:kind.startsWith("rotary") ? "deg" as const : "mm" as const} : base;
  }
  get view() {
    const saveLabel = this.dirty ? "Есть изменения" : this.version ? "Сохранено" : "Черновик";
    return this.branch === "legacy" ? {...legacyView(this.c),saveLabel} :
      {...modeView(this.passport,this.spec,this.mode,false,saveLabel),entryMode:this.profile.entry};
  }
  get id() { return this.mode?.trialId ?? this.c.record.trialId; }
  get unsaved() { return this.dirty || this.buffer.fields.length>0 || this.buffer.nameDraft!==null || this.retry; }
  get fallback() { return this.view.title.trim() || "Ось "+this.view.axis+" · "+(this.version?.slice(0,8) ?? "черновик"); }
  async payload():Promise<StoredPayload> {
    const {record,request,planning,entryStatus} = this.c;
    return {...this.history,trial:await captureTrial(request,record,planning,entryStatus)};
  }
  restore(payload:StoredPayload) {
    const {trial,...history} = payload;
    this.c = restoreTrial(trial);
    this.history = history;
  }
  install(mode:ModeTrial) {
    this.mode = mode;
    this.passport = mode.passport;
    const {kind,edition,entry} = mode.plan.spec;
    this.profile = {branch:"mode",kind,edition,entry};
  }
}
export class Bench {
  o = new Opening();
  parked:Opening[] = [];
  page = target("T01");
  focusAttempt = 0;
  back:Target[] = [];
  screen:"catalogue"|"history"|null = null;
  entries:Entry[] = [];
  unavailable = "";
  message = "";
  busy = false;
  lastAuto = "";
  faults = {label:false,write:false,delay:0};
  private n = 0;
  private clock = 0;
  private listeners = new Set<()=>void>();
  private timer?:number;
  subscribe = (fn:()=>void) => { this.listeners.add(fn); return () => {this.listeners.delete(fn);}; };
  snapshot = () => this.n;
  get stamp() { return "s"+this.clock; }
  refresh = (touch=false) => {
    if (touch) { this.clock++; clearTimeout(this.timer); }
    this.n++;
    for (const notify of this.listeners) notify();
  };
  get gate() { return passportGate(this.o.view,this.o.buffer.fields).errors; }
  get port():Port {
    const o = this.o, view = o.view, errors = this.gate;
    return {branch:o.branch,key:o.key,stamp:this.stamp,label:o.label || (o.version ? o.fallback : ""),
      busy:this.busy,plan:o.mode || o.c.planning.accepted ? (o.version && !o.dirty ? "saved":"accepted") : "empty",
      pendingCount:o.buffer.nameDraft !== null ? 1 : 0,drafts:o.buffer.fields,
      statuses:{...view.statuses,conformity:{label:"Не установлено",reasons:[]}},
      blocks:{save:errors,preview:errors,issue:errors,applyImport:errors,
        budget:[{code:"stand",reason:"На стенде нет действующего расчёта.",fix:"Для работы с бюджетом нужен расчёт и поддерживаемый метод.",target:target("T07")}]},send:this.send};
  }
  reply(status:Reply["status"],issues:readonly Issue[]=[]):Reply {
    return {status,issues,stamp:this.stamp};
  }
  guard() {
    const key = this.o.key, stamp = this.stamp;
    return () => key===this.o.key && stamp===this.stamp;
  }
  private schedule() {
    clearTimeout(this.timer);
    const live = this.guard(), o = this.o;
    if (o.branch!=="legacy" || !o.auto || !o.view.title.trim() || !o.version) return;
    this.timer = window.setTimeout(async () => {
      if (!live()) return;
      const result = this.gate.length ? this.reply("blocked",this.gate) :
        o.dirty && !o.retry ? await this.save(false) : this.reply("cancelled");
      if (this.o===o) { this.lastAuto=result.status; this.refresh(); }
    },350);
  }
  setAuto(value:boolean) {
    this.o.auto=value && !!this.o.view.title.trim() && !!this.o.version && this.o.branch==="legacy";
    this.refresh(true); this.schedule();
  }
  private change() {
    if (!this.o.view.title.trim()) this.o.auto=false;
    this.message = ""; this.lastAuto = ""; this.refresh(true); this.schedule();
  }
  private activate(next:Opening, page:Target, park=true) {
    if (park && this.o.unsaved && this.o!==next) this.parked.push(this.o);
    this.parked = this.parked.filter(item => item!==next);
    this.o = next; this.page = page; this.back = []; this.screen = null; this.message = ""; this.lastAuto = "";
    this.refresh(true);
  }
  resume(o:Opening) {
    if (this.busy || !this.parked.includes(o) || !this.leave()) return;
    this.activate(o,target("T04"));
  }
  private leave() { return !this.o.unsaved || ask("Оставить черновик в памяти вкладки и перейти? После перезагрузки останутся только сохранённые данные."); }
  private fail(text:string,code="error",status:Reply["status"]="failed") {
    this.message = text; this.refresh();
    return this.reply(status,[{code,reason:text,fix:"Проверьте запись и повторите",target:target("T01","trials")}]);
  }
  private reject(i:Issue) {
    this.o.buffer.reject(i.target.fieldId!,i);
    this.change();
    return this.reply("blocked",[i]);
  }
  private apply(command:FormCommand) {
    const o = this.o;
    if (o.branch!=="legacy") return this.reply("blocked");
    const live = this.guard();
    const result = checkedEdit(o.c,command,ask,() => live() ? o.c : null);
    if (result.state==="blocked") return this.reject(result.issue);
    if (result.state==="cancelled") {
      if (command.edit.type==="edit") {
        const id=command.edit.fieldId;
        o.buffer.reject(id,problemAt(id,"Дополнение не подтверждено","Проверьте значение или отмените правку"));
        this.change();
      }
      return this.reply("cancelled");
    }
    if (result.state!=="applied") return command.edit.type==="edit" ?
      this.reject(problemAt(command.edit.fieldId,"Ошибка ввода",result.message)) : this.fail(result.message);
    const previous = o.view;
    o.c=result.next;
    if (command.edit.type==="edit") o.buffer.cancel(command.edit.fieldId);
    o.buffer.advance(previous,o.view);
    o.dirty ||= result.effect!=="none";
    this.change(); return this.reply("applied");
  }
  private commit(fieldId:string,raw:string) {
    const o=this.o;
    if (!o.buffer.matches(o.view,fieldId,raw)) return this.reply("stale");
    if (o.branch==="legacy") return this.apply({trialId:o.id,revision:revision(o.c),edit:{type:"edit",fieldId,raw}});
    if (o.mode || !Object.hasOwn(o.passport,fieldId)) return this.reply("blocked");
    const next = {...o.passport,[fieldId]:raw};
    const issue=passportGate(modeView(next,o.spec,null,false,""),[]).errors.find(i => i.target.fieldId===fieldId);
    if (issue) return this.reject(issue);
    o.passport=next; o.dirty=true; o.buffer.cancel(fieldId); this.change();
    return this.reply("applied");
  }
  private async profile(profile:Profile) {
    if (profile.branch==="legacy" && (profile.kind!=="linear-short" || profile.edition!=="2006")) return this.reply("blocked");
    if (!ask("Открыть отдельное испытание "+profile.edition+"? Текущий план не изменится. Несохранённые правки останутся в памяти вкладки.")) return this.reply("cancelled");
    const next=new Opening();
    next.profile=profile;
    if (profile.branch==="legacy") {
      for (const value of [{edition:profile.edition},{entryMode:profile.entry}]) {
        const result = selectBasis(next.c,{...value,trialId:next.id,revision:revision(next.c)});
        if (result.state!=="applied") return this.fail(result.message);
        next.c=result.next;
      }
    }
    this.activate(next,target("T05"));
    return this.reply("applied");
  }
  send = async (command:Command):Promise<Reply> => {
    const o=this.o;
    if (command.key!==o.key || command.stamp!==this.stamp) return this.reply("stale",[{
      code:"revision",reason:"Данные изменились",fix:"Сверьте текущую версию",target:target("T05")}]);
    if (this.busy) return this.reply("blocked");
    switch(command.type) {
      case "draftField":
        if (!o.buffer.edit(o.view,command.payload.fieldId,command.payload.raw)) return this.reply("blocked");
        this.change(); break;
      case "commitField": return this.commit(command.payload.fieldId,command.payload.raw);
      case "cancelField": o.buffer.cancel(command.payload.fieldId); this.change(); break;
      case "moveRow": {
        if (o.branch!=="legacy") return this.reply("blocked");
        const {repeaterId,rowId,beforeId}=command.payload;
        const prev=o.view;
        const result=moveExtra(o.c,prev,repeaterId,rowId,beforeId);
        if (result.state!=="applied") return this.fail(result.message);
        o.c=result.next; o.buffer.advance(prev,o.view); o.dirty=true; this.change(); break;
      }
      case "name": o.buffer.rename(command.payload.raw); this.change(); break;
      case "save": return this.save(true);
      case "open": return this.open(command.payload);
      case "requestProfile": return this.profile(command.payload);
      case "go":
        if (command.payload.back) this.back.push(command.payload.back);
        this.page=command.payload.target; this.screen=null; this.refresh(); break;
      case "return":
        if (!this.back.length) return this.reply("cancelled");
        this.page=this.back.pop()!; this.refresh(); break;
      case "discard":
        if (!ask("Отменить все правки только открытого испытания?")) return this.reply("cancelled");
        if (o.version) return this.open({branch:o.branch,trialId:o.id,version:o.version},true);
        this.activate(new Opening(),target("T01"),false); break;
      case "preview": case "legacyReport":
        return this.gate.length ? this.reply("blocked",this.gate) : this.reply("blocked",[problemAt("title","Стенд","Выдача не подключена")]);
      case "run": return this.reply("blocked");
    }
    return this.reply("applied");
  };
  action = (a:UiAction) => {
    if (this.busy) return;
    if (a.type==="form") {this.apply(a.command); return;}
    if (a.type==="return") {void this.send({...a,key:this.o.key,stamp:this.stamp,payload:null});return;}
    if (a.type==="go") {this.back=[];this.page=target(a.tab,a.fieldId);this.refresh();return;}
    switch(a.name) {
      case "new": if (this.leave()) this.activate(new Opening(),target("T05")); return;
      case "example": if (this.leave()) { const n=new Opening(); n.c=sample(); this.activate(n,target("T04")); } return;
      case "save": void this.save(true); return;
      case "history": this.screen="history"; this.refresh(); return;
      case "transfer": void this.download(); return;
      default: void this.catalogue();
    }
  };
  async accept() {
    const o=this.o,live=this.guard();
    if (o.branch!=="mode" || o.mode || this.busy || this.gate.length || !o.profile.entry ||
      !ask("Закрепить все 15 полей паспорта за учебным планом?")) return;
    try {
      const proposal=propose({...o.spec,passportDigest:await snapshotDigest(o.passport)});
      const trial=await acceptPlan(proposal,o.passport);
      if (live() && !this.gate.length) {o.install(trial);o.dirty=true;this.change();}
    } catch (e) {if(live()) this.fail(errorText(e));}
  }
  async catalogue() {
    const live=this.guard();
    const entries:Entry[]=[];
    this.unavailable="";
    const push = async (entry:Entry,generation:string|null=null) => {
      const id={...entry,generation};
      const row=await labels().read(id).catch(()=>null);
      entries.push({...entry,label:displayName(id,row,entry.label)});
    };
    try {
      const list=await db.list();
      if (!list.ok) throw Error(list.message);
      for (const t of list.value.entries) {
        const check=await db.read(t.trialId);
        await push({branch:"legacy",trialId:t.trialId,version:t.storageVersion,label:t.title || "Ось "+t.axis,
          summary:(t.synthetic?"Учебное · ":"")+"Ось "+t.axis+" · "+t.enteredCount+"/"+(t.positionCount*10)+" · "+t.savedAt,
          unavailableReason:t.corrupted || !check.ok ? "Запись повреждена." : null},list.value.stamp.generation);
      }
      if (this.modeStore) for (const t of await listModes()) {
        try {
          const {trial,version}=await loadMode(t.id);
          const v=trial.rows.flatMap(r=>[...r.up,...r.down]);
          await push({branch:"mode",trialId:t.id,version,label:t.title,summary:"Ось "+trial.plan.spec.axisName+" · "+v.filter(x=>x!=="").length+"/"+v.length+" · "+t.savedAt,unavailableReason:null});
        } catch { entries.push({branch:"mode",trialId:t.id,version:"",label:t.title,summary:t.savedAt,unavailableReason:"Запись повреждена."}); }
      }
    } catch(e) {if(live()) this.unavailable=errorText(e);}
    if (live()) {this.entries=entries;this.screen="catalogue";this.refresh();}
  }
  // Use the unmodified modeStore only in an explicitly isolated test origin.
  modeStore = false;
  async open(e:Pick<Entry,"branch"|"trialId"|"version">,discard=false) {
    if (!discard && !this.leave()) return this.reply("cancelled");
    const next=new Opening(),live=this.guard();
    try {
      if (e.branch==="legacy") {
        const result=await db.read(e.trialId);
        if (!result.ok) throw Error(result.message);
        const item=result.value;
        if (!item) throw Error("Нет записи.");
        if (item.storageVersion!==e.version) throw Error("Другая вкладка обновила запись. Откройте каталог снова.");
        next.generation=item.generation;
        next.restore(item.payload);
      } else {
        if (!this.modeStore) throw Error("Для modeStore нужен отдельный профиль.");
        const result=await loadMode(e.trialId);
        if (result.version!==e.version) throw Error("Версия изменилась.");
        next.install(result.trial);
      }
      next.version=e.version;
      const id={...e,generation:next.generation};
      next.index=await labels().read(id).catch(()=>null);
      next.label=displayName(id,next.index,next.fallback);
      if (!live()) return this.reply("stale");
      this.activate(next,target(passportGate(next.view,[]).errors.length ? "T04":"T06"),!discard);
      if (this.gate.length) this.fail("В сохранённой версии есть ошибка. Исправьте её перед записью.");
      return this.reply("applied");
    } catch (err) {return live() ? this.fail(errorText(err),"head","conflict") : this.reply("stale");}
  }
  async readBack(o=this.o) {
    if (o.branch==="mode") {
      const r=await loadMode(o.id);
      return {version:r.version,trial:r.trial};
    }
    const r=await db.read(o.id);
    if (!r.ok) throw Error(r.message);
    if (!r.value) throw Error("Нет записи.");
    if (o.generation!==null && o.generation!==r.value.generation) throw Error("Поколение хранилища изменилось.");
    return {version:r.value.storageVersion,trial:r.value.payload.trial};
  }
  async retryName() {
    const o=this.o,live=this.guard(),alias=o.buffer.nameDraft,version=o.version;
    if (!o.retry || alias===null || !version || this.busy) return this.reply("blocked");
    this.busy=true;
    this.refresh();
    const id={branch:o.branch,trialId:o.id,version,generation:o.generation};
    try {
      return await withRecordWrite(id,async()=>{
        if (!live() || (await this.readBack(o)).version!==version) throw Error();
        const latest=await labels().read(id);
        if (!live()) return this.reply("stale");
        if ((latest?.token ?? null)!==(o.index?.token ?? null)) {
          const text=displayName(id,latest,o.fallback);
          if (!ask("В каталоге сейчас «"+text+"». Заменить на «"+alias+"»? Данные испытания останутся без изменений."))
            return this.reply("cancelled");
        }
        if (this.faults.label) throw Error();
        const row=await labels().change(id,latest?.token ?? null,alias,live);
        if ((await this.readBack(o)).version!==version || !live()) throw Error();
        o.index=row; o.label=displayName(id,row,o.fallback);
        o.buffer.rename(null);o.retry=false;
        this.message=o.dirty ? "Имя сохранено. Изменения данных ещё не сохранены." :
          "Имя сохранено. Данные испытания не изменялись.";
        this.refresh(true);
        return this.reply("applied");
      });
    } catch {
      return live() ? this.fail("Имя не сохранено. Сверьте версию и имя в каталоге.","F02") : this.reply("stale");
    } finally { this.busy=false;this.refresh(); }
  }
  async save(manual=true) {
    if (this.busy) return this.reply("blocked");
    const o=this.o, live=this.guard();
    const errors=this.gate;
    if (errors.length) {
      if (manual) {
        this.screen=null;
        this.page=errors[0].target;
        this.focusAttempt++;
        this.message="Не сохранено. "+errors[0].reason+". "+errors[0].fix+
          (o.version ? ". Последняя подтверждённая версия — "+o.version.slice(0,8)+"." : "");
        this.refresh();
      }
      return this.reply("blocked",errors);
    }
    if (!manual && (!o.version || !o.view.title.trim() || !o.auto || o.retry)) return this.reply("blocked");
    if (o.branch==="mode" && !o.mode) return this.fail("Сначала примите учебный план с паспортом в разделе 5.");
    if (manual && !o.version && !this.screen && o.buffer.nameDraft===null) {await this.catalogue();return this.reply("cancelled");}
    if (o.retry) return this.fail("Сначала сверьте и повторите запись имени в «Моих испытаниях».","F02");
    const allowed=livePassport(() => ({port:this.port,view:this.o.view}));
    clearTimeout(this.timer);
    if (manual) {this.busy=true;this.refresh();}
    const conflict=()=>this.fail("Другая вкладка сохранила запись. Скачайте резерв и сверьте версии.","head","conflict");
    const identity={branch:o.branch,trialId:o.id};
    const previous=o.version;
    const saveLocked=async():Promise<Reply>=>{
      if (!allowed() || o.version!==previous) return this.reply("stale");
      const prior=previous ? {...identity,version:previous,generation:o.generation} : null;
      if (prior && (await this.readBack(o)).version!==previous)
        return live() ? conflict() : this.reply("stale");
      // Lookup even if this opening initially had NO name. A failed read is not an empty index.
      const latest=prior ? await labels().read(prior) : null;
      if (!allowed()) return this.reply("stale");
      const plan=planLabel(prior,o.index,latest,o.buffer.nameDraft);
      if (plan.kind==="conflict") {
        o.retry=true;
        o.label=displayName(prior!,latest,o.fallback);
        this.refresh(true);
        return this.fail("Имя изменено в другой вкладке. В каталоге «"+o.label+"». Правки оставлены в памяти. Сверьте имя перед повтором.","F02");
      }
      let confirmed=previous;
      if (!confirmed || o.dirty) {
        if (this.faults.write) throw Error("Отказ хранилища стенда. Правки остались в памяти.");
        if (o.mode) {
          if (!this.modeStore) throw Error("Для записи расширенного плана запустите стенд в отдельном профиле на localhost.");
          confirmed=await saveMode(o.mode,previous,allowed);
        } else {
          const slot=await db.fileSlot(o.id);
          if (!slot.ok) throw Error(slot.message);
          const generation=o.generation ?? slot.value.generation;
          const base={trialId:o.id,generation,operationId:uuid(),candidate:await o.payload()};
          const op=await prepareWrite(previous ? {...base,kind:"save",expectedStorageVersion:previous} :
            {...base,kind:"create",expectedStorageVersion:null});
          if (this.faults.delay) await new Promise(r=>setTimeout(r,this.faults.delay));
          if (!allowed()) return this.reply("stale");
          const result=await db.commit(op,undefined,undefined,allowed);
          if (!result.ok) {
            if (!live()) return this.reply("stale");
            if (result.code==="SAVE_CONFLICT") return conflict();
            throw Error(result.message);
          }
          confirmed=result.value.storageVersion;
          o.generation=generation;
        }
      }
      const check=await this.readBack(o);
      if (check.version!==confirmed) return live() ? conflict() : this.reply("stale");
      const current={...identity,version:confirmed,generation:o.generation};
      o.version=confirmed;
      o.index=latest;
      o.label=displayName(current,latest,o.fallback);
      // A completed data transaction owns its existing label even if the user
      // has started another edit. Never acknowledge that edit as saved.
      if (plan.kind==="rename" || (plan.kind==="carry" && previous!==confirmed)) {
        const carry=plan.kind==="carry";
        const stillBound=()=>o.id===identity.trialId && o.branch===identity.branch &&
          o.generation===current.generation && o.version===confirmed;
        try {
          if (this.faults.label) throw Error("Отказ индекса");
          const row=await labels().change(current,plan.expected,plan.label,carry ? stillBound : allowed);
          if (!stillBound() || (await this.readBack(o)).version!==confirmed) throw Error("Конфликт");
          o.index=row;
          o.label=displayName(current,row,o.fallback);
          if (live()) {o.buffer.rename(null);o.retry=false;}
        } catch {
          if (o.buffer.nameDraft===null) o.buffer.rename(plan.label);
          o.retry=true;
          if (!live()) {this.refresh();return this.reply("stale");}
          o.dirty=false;
          this.refresh(true);
          return this.fail("Испытание сохранено. Имя не сохранено. Повторите запись имени или сверьте каталог.","F02");
        }
      }
      if (!allowed()) {o.dirty=true;this.refresh();return this.reply("stale");}
      o.dirty=false;
      this.message="Сохранено · версия "+confirmed.slice(0,8)+(o.buffer.fields.length ? ". В памяти есть скрытые правки." : "");
      if (manual) this.screen=null;
      this.refresh(true);return this.reply("applied");
    };
    try { return await withRecordWrite(identity,saveLocked); }
    catch(e) {return live() ? this.fail(errorText(e)) : this.reply("stale");}
    finally {if (manual) {this.busy=false;this.refresh();}}
  }
  // Synthetic boundary for UX-06.5 sinks. These probes never create an actual report or file import.
  async probe(path:"saveAndLeave"|"applyImport"|"history"|"issue", candidate:FormContext) {
    const allowed=livePassport(() => ({port:this.port,view:this.o.view}));
    const gate=()=>[...this.gate,...passportGate(legacyView(candidate),[]).errors];
    if (this.o.branch!=="legacy" || this.busy || gate().length) return this.reply("blocked",gate());
    if (path==="saveAndLeave") {
      const response=await this.save();
      if (response.status==="applied") this.activate(new Opening(),target("T01"));
      return response;
    }
    await Promise.resolve();
    if (!allowed() || gate().length) return this.reply("blocked",gate());
    return this.reply("cancelled"); // no destination installed
  }
  async copy() {
    if (this.o.branch!=="legacy" || this.gate.length || !this.leave()) return;
    const live=this.guard(),n=new Opening();
    try {
      n.restore(separateCopy(await this.o.payload(),{trialId:uuid(),recordRevision:uuid(),createdAt:new Date().toISOString()}));
      if (live()) {n.dirty=true;this.activate(n,target("T04"));}
    } catch(e) {if(live()) this.fail(errorText(e));}
  }
  async download() {
    const live=this.guard(),o=this.o;
    try {
      if (o.branch==="mode" && !o.mode) throw Error("Для полной копии нужен принятый план.");
      const bytes=o.mode ? await backupBytes(o.mode) : await writeRecovery(await o.payload());
      if (!live()) return;
      const anchor=document.createElement("a");
      anchor.download="UX062-reserve.json";anchor.href=URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
      anchor.click();setTimeout(()=>URL.revokeObjectURL(anchor.href),1000);
      this.message="Резерв содержит рабочую модель без подписи и незавершённых строк. Сохраните их отдельно.";this.refresh();
    } catch(e) {if(live()) this.fail(errorText(e));}
  }
  async restore(file:File) {
    const live=this.guard(),n=new Opening();
    try {
      const bytes=new Uint8Array(await file.arrayBuffer());
      try {n.restore(await readRecovery(bytes));}
      catch {try {n.restore((await readExchangeFile(bytes)).payload);} catch {n.install((await openBackup(bytes)).trial);}}
      if (!live() || !this.leave()) return;
      n.dirty=true;
      this.activate(n,target("T04"));
      this.message=this.gate.length ? "Старая ошибка. Открыто для исправления." : "Копия открыта без перезаписи исходника.";
      this.refresh();
    } catch {if(live()) this.fail("Не удалось проверить файл. Открытая запись сохранена в памяти.");}
  }
}
