import { IndexedTrialRepository, type LocalReceipt, type LocalReply } from "../../../storage/indexedDb";
import type { ClearRequest, ClearReceipt, PreparedWrite, ReadCurrentReport } from "../../../storage/repository";
import { restoreTrial } from "../../../storage/trial";
import { belongsTo, labelIndex, planLabel, withRecordWrite } from "../shell/labels";
import type { Identity, LabelRow } from "../shell/labels";
import { PassportDrafts, legacyView, checkPassport } from "../shell/passport";
import type { Branch } from "../shell/port";

import { journal, matches, prove, type Proof } from "./recovery";
const pendingMessage="Данные сохранены, имя не подтверждено. Откройте «Мои испытания» и повторите только запись имени.";
const index = () => labelIndex("vsz-ux06-labels");
const readLabel = (id:Identity) => index().read(id);
const cleanup=(id:Identity)=>journal(id,null).catch(()=>undefined);
export async function catalogueName(id:Identity,fallback:string) {
  const row=await readLabel(id);
  if (belongsTo(id,row)) return row.label||fallback;
  const intent=await journal(id);
  return intent && matches(id,row,intent) || unbound(id,row) ? fallback+" · требуется проверка имени" : fallback;
}
function unbound(id:Identity,row:LabelRow|null) {
  return !!row?.label && row.version!==id.version && (row.generation==null || row.generation===id.generation);
}
// Under the trial lock. A new confirmed token always wins. A rename is
// proposed to the operator, never applied during recovery.
async function reconcile(id:Identity,writing=false) {
  const row=await readLabel(id);
  const intent=await journal(id);
  if (!intent) return {row};
  if (!matches(id,row,intent)) {
    if (intent.from.version!==id.version && !belongsTo(id,row) && intent.from.generation===id.generation)
      throw Error(changed);
    if (writing) await cleanup(id);
    return {row};
  }
  const verify=()=>prove(id,intent.proof);
  await verify();
  if (intent.rename!==null) return {row,pending:{id,expected:intent.token,label:intent.rename,verify},from:intent.from};
  const restored=await index().change(id,intent.token,row!.label,()=>true);
  await verify();
  await cleanup(id);
  return {row:restored};
}
type Visit = () => Promise<void>;
type Pending = { id:Identity; expected:string|null; label:string; verify:Visit };
const collision = "Имя изменено в другой вкладке.";
const changed = "Испытание изменилось. Сверьте запись и повторите действие.";
export class Opening {
  readonly key = crypto.randomUUID();
  readonly drafts = new PassportDrafts(this.key);
  readonly listeners = new Set<()=>void>();
  constructor(readonly branch:Branch) {}
  subscribe = (fn:()=>void) => { this.listeners.add(fn); return ()=>{this.listeners.delete(fn);}; };
  private counter = 0;
  state = () => this.counter;
  tick = () => { this.counter++; for (const fn of this.listeners) fn(); };
  active = true;
  close() { this.active=false; this.tick(); }
  observed:LabelRow|null = null;
  label = "";
  warning = "";
  retry?:Pending;
  get dirty() { return this.drafts.nameDraft!==null || !!this.retry || !!this.drafts.fields.length; }
  private seen(id:Identity,row:LabelRow|null) {
    this.observed=row;
    this.label=belongsTo(id,row) ? row.label??"" : "";
  }
  inheritRetry(previous:Opening,id:Identity) {
    const pending=previous.retry;
    if (!pending || pending.id.trialId!==id.trialId || pending.id.version!==id.version ||
        pending.id.generation!==id.generation || pending.id.branch!==id.branch) return;
    this.retry=pending;
    this.warning=previous.warning;
    this.drafts.rename(previous.drafts.nameDraft??pending.label);
  }
  async load(id:Identity) {
    const start=this.counter;
    try {
      const row=await readLabel(id);
      const result=belongsTo(id,row) || !(await journal(id)) ? {row} :
        await withRecordWrite(id,()=>reconcile(id));
      if (!this.active || start!==this.counter) return;
      this.seen(result.from??id,result.row);
      if (result.pending) {
        this.retry=result.pending;
        this.drafts.rename(result.pending.label);
        this.warning=pendingMessage;
      } else if (unbound(id,result.row)) {
        this.warning="Имя другой версии не перенесено. Проверьте запись и задайте имя вручную.";
      }
    } catch { this.warning="Имя не проверено. Возможен незавершённый перенос. Откройте запись повторно."; }
    if (this.active) this.tick();
  }
  // Inside withRecordWrite, after the storage fence and before changing data.
  async prepare(id:Identity, live:()=>boolean, proof?:()=>Promise<Proof>) {
    if (this.retry) throw Error("Сначала повторите запись имени или явно отмените правку.");
    const {row:latest,pending}=await reconcile(id,true);
    if (pending) throw Error(pendingMessage);
    const wanted=this.drafts.nameDraft;
    if (!live() || !this.active) throw Error(changed);
    let plan=planLabel(id.version?id:null,this.observed,latest,wanted);
    if (plan.kind==="conflict") {
      if (!window.confirm(collision+" Сейчас «"+(latest?.label??"без имени")+"». Заменить на «"+wanted+"»?"))
        throw Error(collision+" Ваш ввод оставлен для сверки.");
      plan=planLabel(id,latest,latest,wanted);
    }
    if (!live() || plan.kind==="conflict") throw Error(changed);
    // A recreated ID can have a tombstone from an earlier generation.
    // Compare its token without ever adopting its label.
    if (!id.version && plan.kind==="rename" && latest) plan={...plan,expected:latest.token};
    if (proof && plan.kind!=="none") {
      await journal(id,{from:id,proof:await proof(),token:plan.expected,rename:plan.kind==="rename"?plan.label:null});
      if (!live()) throw Error(changed);
    }
    return async (version:string,verify:Visit) => {
      const next={...id,version};
      await verify();
      if (plan.kind==="carry" && version===id.version || plan.kind==="none") {
        this.seen(next,latest);
        this.warning="";
      } else if (plan.kind==="rename" || plan.kind==="carry") {
        const op={id:next,verify,expected:plan.expected,label:plan.label};
        try { await this.bind(op); }
        catch {
          this.retry=op;
          if (this.drafts.nameDraft===null) this.drafts.rename(op.label);
          this.warning=pendingMessage;
        }
      }
    };
  }
  async discardPending() {
    const retry=this.retry;
    if (!retry) return;
    await withRecordWrite(retry.id,async()=>{
      const {id}=retry;
      await retry.verify();
      const row=await readLabel(id), intent=await journal(id);
      if (intent && matches(id,row,intent)) {
        await prove(id,intent.proof);
        if (belongsTo(intent.from,row) && row.label) {
          await this.bind({...retry,label:row.label,expected:row.token});
          return;
        }
        await journal(id,null);
      }
      this.seen(id,row);
    });
  }
  private async bind(op:Pending) {
    const label=op.label.trim();
    // A clear after a data commit still compares the old token. First carry
    // the confirmed name so that the index can enforce its tombstone guard.
    let token=op.expected;
    if (!label && token) {
      const old=await readLabel(op.id);
      if (old && old.token===token && old.version!==op.id.version) {
        const intent=await journal(op.id);
        if (!intent || !matches(op.id,old,intent) || !belongsTo(intent.from,old)) throw Error(changed);
        await prove(op.id,intent.proof);
        token=(await index().change(op.id,token,old.label,()=>this.active)).token;
      }
    }
    const row=await index().change(op.id,token,label||null,()=>this.active);
    await op.verify();
    await cleanup(op.id);
    this.seen(op.id,row);
    if (this.drafts.nameDraft===op.label) this.drafts.rename(null);
    this.retry=undefined;
    this.warning="";
  }
  async rename(id:Identity, verify:Visit) {
    const start=this.state();
    await withRecordWrite(id,async()=>{
      await verify();
      const live=()=>this.active && this.state()===start;
      if (this.retry) {
        const retry=this.retry;
        if (retry.id.version!==id.version || retry.id.trialId!==id.trialId ||
            retry.id.branch!==id.branch || retry.id.generation!==id.generation) throw Error(changed);
        const row=await readLabel(id);
        if (!live()) throw Error(changed);
        const label=this.drafts.nameDraft??retry.label;
        if ((row?.token??null)!==retry.expected && !window.confirm(collision+" Сейчас «"+(row?.label??"")+"». Подтвердите замену на «"+label+"».")) throw Error(collision);
        await this.bind({...retry,verify,expected:row?.token??null,label});
      } else {
        const finish=await this.prepare(id,live);
        await finish(id.version,verify);
      }
    });
    this.tick();
  }
}

export function validCandidate(op:PreparedWrite) {
  if (!op.payloadJson) return true;
  const sources=restoreTrial(JSON.parse(op.payloadJson).trial);
  return !checkPassport({view:legacyView({...sources,current:null,stale:false,snapshot:null}),pending:[]}).errors.length;
}

// Cover the queue, fork, catalogue and direct Workbook writes with the same CAS and label lock.
export class TrialStore extends IndexedTrialRepository {
  owner?: {opening:Opening; trialId:string; valid:()=>boolean; stamp:()=>string};
  async verify(id:Identity,deleted=false) {
    const slot=await this.fileSlot(id.trialId);
    if (!slot.ok || slot.value.generation!==id.generation ||
      (slot.value.head?.storageVersion??"")!==id.version || !!slot.value.head?.deleted!==deleted)
      throw Error(changed);
  }
  override async clearAll(op:ClearRequest):Promise<LocalReply<ClearReceipt>> {
    // A stable order avoids lock inversion. The repository checks the catalogue
    // stamp in the clearing transaction, including any concurrent additions.
    const listed=await this.list(true);
    if (!listed.ok) return listed;
    const {generation,catalogueVersion}=listed.value.stamp;
    if (generation!==op.expected.generation || catalogueVersion!==op.expected.catalogueVersion)
      return {ok:false,code:"SAVE_CONFLICT",message:changed};
    const ids=listed.value.entries.map(e=>e.trialId).sort();
    const lock=(i:number):Promise<LocalReply<ClearReceipt>>=> i===ids.length
      ? super.clearAll(op)
      : withRecordWrite({branch:"legacy",trialId:ids[i]},()=>lock(i+1));
    // Clearing creates a new generation. Old index rows cannot match new heads.
    try {return await lock(0);}
    catch {return {ok:false,code:"SAVE_FAILED",message:"Не удалось заблокировать каталог. Проверьте список."};}
  }
  override async commit(op:PreparedWrite, read?:ReadCurrentReport, dates?:Readonly<Record<string,string>>,
      stillLive=()=>true):Promise<LocalReply<LocalReceipt>> {
    const intent=op.intent;
    const id:Identity={branch:"legacy",trialId:intent.trialId,generation:intent.generation,version:intent.expectedStorageVersion??""};
    const owner=this.owner;
    const stamp=owner?.stamp();
    const live=()=>stillLive() && (!owner || (owner.opening.active && owner.valid() && stamp===owner.stamp()));
    const fail=(message:string,conflict=false):LocalReply<LocalReceipt>=>({ok:false,code:conflict?"SAVE_CONFLICT":"SAVE_FAILED",message});
    try {
      return await withRecordWrite(id,async()=>{
        if (!live() || !validCandidate(op)) return fail("Завершите ввод и повторите сохранение.");
        const slot=await this.fileSlot(id.trialId);
        if (!slot.ok) return slot;
        const previous=slot.value.head;
        if (slot.value.generation!==id.generation || (previous?.storageVersion??"")!==id.version || previous?.deleted)
          return fail("Запись изменена или удалена в другой вкладке. Ваши правки остались здесь.",true);
        const target=owner?.trialId===id.trialId ? owner.opening : new Opening("legacy");
        const removing=intent.kind==="delete";
        const row=removing ? await readLabel(id) : null;
        const finish=removing ? null : await target.prepare(id,live,async()=>({operation:intent.operationId,digest:op.fingerprint}));
        if (!live()) return fail(changed);
        const reply=await super.commit(op,read,dates,live);
        if (!reply.ok) return reply;
        const version=reply.value.storageVersion;
        const verify=()=>this.verify({...id,version},removing);
        if (finish) await finish(version,verify);
        else {
          await verify();
          // A deleted version is already ineligible for display, even if
          // the secondary index is unavailable during tombstone cleanup.
          await cleanup(id);
          if (belongsTo(id,row)) await index().change(id,row.token,null,()=>true).catch(()=>undefined);
        }
        return reply;
      });
    } catch(e) { return fail(e instanceof Error ? e.message : "Ошибка записи. Проверьте доступ к хранилищу."); }
  }
}
