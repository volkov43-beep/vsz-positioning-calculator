import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { TrialListing } from "../storage/indexedDb";
import type { CatalogueStamp, SaveState } from "../storage/repository";
import type { HistoryCounts } from "./localSession";
import "./storage.css";

const localNotice = "Испытание сохраняется локально в этом браузере. Данные не отправляются на сервер. Очистка данных сайта, смена браузера или потеря устройства могут привести к утрате локальной копии.";
export const stateLabel: Record<SaveState, string> = {
  disabled: "Не сохранено",
  dirty: "Есть несохранённые изменения",
  saving: "Сохранение…",
  saved: "Сохранено в этом браузере",
  conflict: "Конфликт редакций",
  error: "Не удалось сохранить",
  unavailable: "Локальное хранилище недоступно",
};

const clock = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "medium" });
function savedTime(iso: string) {
  const time = new Date(iso);
  return Number.isFinite(time.getTime()) ? clock.format(time) : "неизвестно";
}

function trialDate(iso: string) {
  return <time dateTime={iso}>{iso.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3.$2.$1")}</time>;
}

function PrivacyDetails() {
  return <details className="local-privacy">
    <summary>Где хранятся данные</summary>
    <p>{localNotice}</p>
    <p>Доступ к записям зависит от доступа к профилю браузера. На общем компьютере используйте личный профиль. Шифрование записи не гарантируется. Разные адреса сайта и профили браузера хранят испытания отдельно.</p>
  </details>;
}

function historySummary(counts: HistoryCounts) {
  return "расчётов: " + counts.runs + ", отчётных снимков: " + counts.reports + ", событий выдачи: " + counts.issuances;
}

export interface SaveControlsProps {
  pendingHistory?: HistoryCounts;
  enteredCount?: number;
  hasHistory?: boolean;
  state: SaveState;
  savedAt: string | null;
  auto: boolean;
  message?: string;
  onCatalogue?(): void;
  autoAvailable?: boolean;
  onSave(): void;
  onAuto(enabled: boolean): void;
  onLatest(): void;
  onFork(): void;
  onStay(): void;
}

export function SaveControls({ state, savedAt, auto, message, enteredCount = 0, pendingHistory, hasHistory, onCatalogue, autoAvailable = true, onSave, onAuto, onLatest, onFork, onStay }: SaveControlsProps) {
  const noticeId = useId();
  const [showChoices, setShowChoices] = useState(true);
  const firstChoice = useRef<HTMLButtonElement>(null);
  const needFocus = useRef(false);
  useLayoutEffect(() => {
    if (needFocus.current) firstChoice.current?.focus();
    needFocus.current = false;
  }, [showChoices]);
  useEffect(() => { if (state !== "conflict") setShowChoices(true); }, [state]);
  const failed = state === "error" || state === "unavailable";
  return <section data-trial-action="" className="local-save panel" aria-label="Локальное сохранение">
    <h2>Испытание</h2>
    <div className="local-save-status" role="status" aria-atomic="true" data-state={state}>
      <strong>{stateLabel[state]}</strong>
      {savedAt && <span>Последнее сохранение <time dateTime={savedAt}>{savedTime(savedAt)}</time></span>}
    </div>
    {!savedAt && <p id={noticeId} className="local-first-save">{localNotice}</p>}
    {message && <p role={failed || state === "conflict" ? "alert" : "status"} className={failed || state === "conflict" ? "local-problem" : undefined}>{message}</p>}
    <div className="local-save-actions">
      {state !== "conflict" && <button type="button" onClick={onSave} disabled={state === "saving"}
        aria-describedby={!savedAt ? noticeId : undefined}>{failed ? "Повторить сохранение" : "Сохранить испытание"}</button>}
      {onCatalogue && <button type="button" onClick={onCatalogue}>Мои испытания</button>}
      <label className="local-toggle">
        <input type="checkbox" checked={auto} onChange={e => onAuto(e.target.checked)} disabled={!savedAt || !autoAvailable}/>
        Автоматически сохранять изменения
      </label>
    </div>
    {!savedAt && <small>Автосохранение можно включить после первого сохранения.</small>}
    {state === "conflict" && (showChoices
      ? <div className="local-conflict">
          <p>Сохранённая версия изменилась или была удалена. Ваши правки остаются в этой вкладке.</p>
          <p>Наблюдений в копии: {enteredCount}. В отдельное испытание войдут исходные строки, условия и реквизиты. История новой копии начнётся с первого расчёта.</p>
          {pendingHistory && <p>В исходной вкладке осталось сохранить {historySummary(pendingHistory)}.</p>}
          <p>{hasHistory ? "После создания копии исходная история останется открытой здесь. Несохранённая история доступна до закрытия этой вкладки или вашего отказа от неё." : "После сохранения откроется самостоятельная копия исходников."}</p>
          <div className="local-actions">
            <button type="button" ref={firstChoice} onClick={onLatest}>Открыть последнюю сохранённую версию</button>
            <button type="button" onClick={onFork}>Создать копию моих правок</button>
            <button type="button" onClick={() => { needFocus.current = true; setShowChoices(false); onStay(); }}>Остаться с моими правками</button>
          </div>
        </div>
      : <button type="button" ref={firstChoice} onClick={() => { needFocus.current = true; setShowChoices(true); }}>Разрешить конфликт</button>)}
    <PrivacyDetails/>
  </section>;
}

export function LocalDialog({ title, children, onCancel, busy = false }: {
  title: string; children: ReactNode; onCancel(): void; busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement;
    if (!dialog.open) dialog.showModal();
    if (dialog.scrollHeight > dialog.clientHeight) {
      titleRef.current?.focus({ preventScroll: true });
      dialog.scrollTop = 0;
    }
    return () => {
      if (dialog.open) dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected && !dialog.contains(opener)) opener.focus();
    };
  }, []);
  return <dialog data-trial-action="" className="local-dialog" ref={ref} aria-labelledby={id}
    aria-busy={busy} onCancel={e => { e.preventDefault(); if (!busy) onCancel(); }}>
    <h2 ref={titleRef} tabIndex={-1} id={id}>{title}</h2>
    {children}
  </dialog>;
}

export function LeaveTrialDialog({ busy, onSave, onDiscard, onStay, firstSave = true, error, pendingHistory }: {
  busy: boolean; onSave(): void; onDiscard(): void; onStay(): void; firstSave?: boolean; error?: string; pendingHistory?: HistoryCounts;
}) {
  return <LocalDialog title="Сохранить изменения перед переходом?" onCancel={onStay} busy={busy}>
    <p>В текущем испытании есть несохранённые правки. При отказе вы потеряете их в этой вкладке. Ранее записанные правки останутся в тех испытаниях, которые сохранены в каталоге.</p>
    {pendingHistory && <p>При переходе будут потеряны несохранённые объекты истории — {historySummary(pendingHistory)}. Эта история принадлежит исходному испытанию. Копия исходников её не содержит.</p>}
    {firstSave && <p>{localNotice}</p>}
    {error && <p role="alert" className="local-problem">{error}</p>}
    <div className="local-actions">
      <button type="button" autoFocus onClick={onStay} disabled={busy}>Остаться в испытании</button>
      <button type="button" className="primary" onClick={onSave} disabled={busy}>Сохранить и продолжить</button>
      <button type="button" className="local-destructive" onClick={onDiscard} disabled={busy}>{pendingHistory ? "Отказаться от правок и указанной истории" : "Отказаться от несохранённых правок"}</button>
    </div>
  </LocalDialog>;
}

export interface LocalTrialListProps {
  entries: readonly TrialListing[];
  stamp: CatalogueStamp | null;
  busy: boolean;
  error?: string;
  dirtyTrialId: string | null;
  onOpen(entry: TrialListing): void;
  onCopy(entry: TrialListing): void;
  onDelete(entry: TrialListing): void;
  onClear(stamp: CatalogueStamp): void;
  onNew(): void;
  onRefresh(): void;
  confirmAgain?: DeleteSelection | null;
  onConfirmAgainShown?(): void;
}

export type DeleteSelection = { scope: "one"; entry: TrialListing } |
  { scope: "all"; entries: readonly TrialListing[]; stamp: CatalogueStamp };

function trialTitle(entry: TrialListing) {
  return entry.title.trim() || "Испытание без названия";
}

export function LastTrial({ entry, busy, onOpen }: { entry: TrialListing; busy: boolean; onOpen(): void }) {
  return <section className="panel last-trial" data-trial-action="">
    <p className="eyebrow">Последнее сохранённое испытание</p>
    <h2>{trialTitle(entry)}</h2>
    <div className="last-trial-facts">
      {entry.machine && <span>{entry.machine}</span>}
      {entry.axis && <span>Ось {entry.axis}</span>}
      {entry.measuredOn && <span>Дата испытания {trialDate(entry.measuredOn)}</span>}
    </div>
    <p>Последнее сохранение <time dateTime={entry.savedAt}>{savedTime(entry.savedAt)}</time></p>
    <button disabled={busy} onClick={onOpen}>Продолжить испытание</button>
  </section>;
}

function DeleteDialog({ selection, dirtyTrialId, onCancel, onConfirm }: {
  selection: DeleteSelection; dirtyTrialId: string | null; onCancel(): void; onConfirm(): void;
}) {
  const rows = selection.scope === "one" ? [selection.entry] : selection.entries;
  return <LocalDialog title={selection.scope === "one" ? "Удалить испытание?" : "Очистить локальное хранилище калькулятора?"} onCancel={onCancel}>
    <p>Из этого профиля браузера будут удалены записи и связанные с ними расчёты и отчёты.</p>
    <ul className="local-delete-list">{rows.map(e => <li key={e.trialId}>
      <strong>{trialTitle(e)}</strong>{e.corrupted ? " · повреждена, состав истории неизвестен" : " · расчётов " + e.runCount + ", отчётов " + e.reportCount}
    </li>)}</ul>
    <p>{dirtyTrialId ? (rows.some(row => row.trialId === dirtyTrialId)
      ? "В удаляемом испытании есть несохранённые правки." : "В открытом испытании есть несохранённые правки.")
      : "В этой вкладке нет несохранённых правок."}</p>
    <p>Без отдельной копии восстановить удалённые испытания невозможно.</p>
    <div className="local-actions">
      <button type="button" autoFocus onClick={onCancel}>Отмена</button>
      <button type="button" className="local-destructive" onClick={onConfirm}>
        {selection.scope === "one" ? "Удалить испытание" : "Очистить хранилище"}
      </button>
    </div>
  </LocalDialog>;
}

export function LocalTrialList({ entries, stamp, busy, error, dirtyTrialId, onOpen, onCopy, onDelete, onClear, onNew, onRefresh, confirmAgain, onConfirmAgainShown }: LocalTrialListProps) {
  const [selected, setSelected] = useState<DeleteSelection | null>(null);
  useEffect(() => {
    if (confirmAgain) {
      setSelected(confirmAgain);
      onConfirmAgainShown?.();
    }
  }, [confirmAgain, onConfirmAgainShown]);
  function confirmDelete() {
    if (!selected) return;
    setSelected(null);
    if (selected.scope === "one") onDelete(selected.entry);
    else onClear(selected.stamp);
  }
  return <section data-trial-action="" className="local-catalogue" aria-label="Локальные записи">
    <div className="local-actions">
      <button type="button" className="primary" onClick={onNew}>Новое испытание</button>
      <button type="button" onClick={onRefresh} disabled={busy}>Обновить список</button>
    </div>
    {busy && <p role="status">Загрузка локальных записей…</p>}
    {error && <p className="local-problem" role="alert">{error}</p>}
    {!busy && !error && entries.length === 0 && <p>В этом браузере пока нет сохранённых испытаний.</p>}
    <div className="local-trials">{entries.map(entry => <article className="local-trial panel" key={entry.trialId} aria-label={trialTitle(entry)}>
      <div className="local-title">
        <h2>{trialTitle(entry)}</h2>
        {entry.synthetic && <span className="local-synthetic">Синтетические данные</span>}
      </div>
      <dl className="local-facts">
        <div><dt>Модель станка</dt><dd>{entry.machine || "Не указан"}</dd></div>
        {entry.serial && <div><dt>Заводской номер</dt><dd>{entry.serial}</dd></div>}
        {entry.inventory && <div><dt>Инвентарный номер</dt><dd>{entry.inventory}</dd></div>}
        <div><dt>Ось</dt><dd>{entry.axis || "Не указана"}</dd></div>
        <div><dt>Дата испытания</dt><dd>{entry.measuredOn ? trialDate(entry.measuredOn) : "Не указана"}</dd></div>
        <div><dt>Сохранено</dt><dd>{entry.savedAt ? <time dateTime={entry.savedAt}>{savedTime(entry.savedAt)}</time> : "Неизвестно"}</dd></div>
        {!entry.corrupted && <>
          <div><dt>Позиции</dt><dd>{entry.positionCount}</dd></div>
          <div><dt>Введено наблюдений</dt><dd>{entry.enteredCount} из {10 * entry.positionCount}</dd></div>
          <div><dt>Числовые входы</dt><dd>{entry.ready ? "Готовы к расчёту" : "Требуют проверки"}</dd></div>
          <div><dt>История</dt><dd>Расчётов {entry.runCount}, отчётов {entry.reportCount}</dd></div>
        </>}
      </dl>
      {entry.notes?.trim() && <p className="trial-notes">{entry.notes}</p>}
      {entry.corrupted && <p className="local-problem">Запись повреждена. Остальные испытания доступны отдельно.</p>}
      <div className="local-actions">
        <button type="button" onClick={() => onOpen(entry)} disabled={busy || entry.corrupted}>Открыть</button>
        <button type="button" onClick={() => onCopy(entry)} disabled={busy || entry.corrupted}>Создать копию</button>
        <button type="button" className="local-destructive" onClick={() => setSelected({ scope: "one", entry })} disabled={busy}>Удалить</button>
      </div>
    </article>)}</div>
    <div className="local-catalogue-foot">
      <PrivacyDetails/>
      {entries.length > 0 && stamp && <button type="button" disabled={busy} onClick={() => setSelected({
        scope: "all", entries: entries.slice(), stamp,
      })}>Очистить локальное хранилище калькулятора</button>}
    </div>
    {selected && <DeleteDialog selection={selected} dirtyTrialId={dirtyTrialId} onCancel={() => setSelected(null)} onConfirm={confirmDelete}/>}
  </section>;
}
