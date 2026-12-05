import { useLayoutEffect, useRef, useState } from "react";
import { LocalDialog } from "./LocalTrials";

export interface TrialName { title: string; notes: string }
type Metadata = { title?: string; notes?: string };

/** One modal for explicit saves and independent copies. Cancellation returns no metadata. */
export function useTrialNaming() {
  const pending = useRef<((name: TrialName | null) => void) | null>(null);
  const [initial, setInitial] = useState<Metadata | null>(null);
  function request(meta: Metadata): Promise<TrialName | null> {
    if (pending.current) return Promise.resolve(null);
    if (meta.title?.trim()) return Promise.resolve({ title: meta.title, notes: meta.notes ?? "" });
    return new Promise(resolve => {
      pending.current = resolve;
      setInitial(meta);
    });
  }
  function finish(value: TrialName | null) {
    const resolve = pending.current;
    pending.current = null;
    setInitial(null);
    resolve?.(value);
  }
  return { request, dialog: initial && <NameDialog initial={initial} finish={finish}/> };
}

function NameDialog({ initial, finish }: { initial: Metadata; finish(value: TrialName | null): void }) {
  const [title, setTitle] = useState(initial.title ?? "");
  const [notes, setNotes] = useState(initial.notes ?? "");
  const [invalid, setInvalid] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { field.current?.focus(); }, []);
  return <LocalDialog title="Сохранение испытания" onCancel={() => finish(null)}>
    <form className="trial-name-form" noValidate onSubmit={event => {
      event.preventDefault();
      if (!title.trim()) {
        setInvalid(true);
        field.current?.focus();
        return;
      }
      finish({ title: title.trim(), notes });
    }}>
      <label>Название испытания
        <input ref={field} required value={title} aria-invalid={invalid}
          aria-describedby={invalid ? "trial-title-error" : "trial-title-hint"}
          onChange={event => { setTitle(event.target.value); setInvalid(false); }}/>
      </label>
      {invalid ? <p id="trial-title-error" role="alert">Введите название испытания.</p> :
        <small id="trial-title-hint">Например, СФ676 — проверка оси X после обслуживания</small>}
      <label>Краткое описание <small>(необязательно)</small>
        <textarea rows={2} value={notes} onChange={event => setNotes(event.target.value)}/>
      </label>
      <div className="local-actions">
        <button type="button" onClick={() => finish(null)}>Отмена</button>
        <button type="submit" className="primary">Сохранить испытание</button>
      </div>
    </form>
  </LocalDialog>;
}
