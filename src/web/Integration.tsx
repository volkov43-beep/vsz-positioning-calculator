import { useState, useLayoutEffect, useRef } from "react";
import { LocalDialog } from "./LocalTrials";
import { applyFormCommand, protocolOf, type FieldView, type FormCommand, type FormContext,
  type Outcome, type Selection } from "./ux03gData";

export type Gate = {
  outcome: Extract<Outcome, { state: "confirm" | "new-trial" }>;
  command?: FormCommand;
  field?: FieldView;
};

// Rebuild the command with the complete text and its ORIGINAL stamp, then confirm
// only that exact proposal. A changed trial or revision will be refused by the model.
export function resolveEdit(gate: Gate, raw: string, live: FormContext): Outcome {
  const { command, outcome } = gate;
  if (outcome.state !== "confirm") return outcome;
  if (command?.edit.type !== "edit" || gate.field?.kind === "choice") return outcome.confirm(live);
  const reply = applyFormCommand(live, { ...command, edit: { ...command.edit, raw } });
  return reply.state === "confirm" && reply.reason === outcome.reason ? reply.confirm(live) : reply;
}

export function EditDialog({ gate, cancel, apply, separate, busy, error }: {
  gate: Gate; cancel(): void; apply(raw: string): void; separate(): void; busy: boolean; error: string;
}) {
  const { field, command, outcome } = gate;
  const [raw, setRaw] = useState(command?.edit.type === "edit" ? command.edit.raw : "");
  const buffer = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const input = buffer.current;
    if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }, []);
  const replace = outcome.state === "new-trial";
  return <LocalDialog title={replace ? "Требуется другое испытание" : "Подтверждение правки"}
    busy={busy} onCancel={cancel}>
    <p>{outcome.message}</p>
    {replace ? <p>Сначала сохраним текущую запись с измерениями и историей. Затем откроется пустое испытание.
      Сведения о новом объекте введите заново.</p> : field && <label>{field.label}
      {field.kind === "choice"
        ? <strong> · {field.options?.find(x => x.value === raw)?.label}</strong>
        : field.kind === "long"
          ? <textarea ref={el => { buffer.current = el; }} rows={4} value={raw} onChange={e => setRaw(e.target.value)} />
          : <input ref={el => { buffer.current = el; }} value={raw} onChange={e => setRaw(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) apply(raw); }} />}
    </label>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="local-actions">
      <button autoFocus={replace || !field || field.kind === "choice"} disabled={busy} onClick={cancel}>Отмена</button>
      <button className="primary" disabled={busy} onClick={() => replace ? separate() : apply(raw)}>
        {replace ? "Сохранить и начать новое" : "Подтвердить"}
      </button>
    </div>
  </LocalDialog>;
}

export function Basis({ context, stamp, choose }: {
  context: FormContext; stamp: Pick<FormCommand, "trialId" | "revision">; choose(s: Selection): void;
}) {
  const p = protocolOf(context.record);
  return <section className="panel">
    <div className="form-row">
      <label>Редакция для испытания
        <select value={p.edition ?? ""} onChange={e =>
          choose({ ...stamp, edition: e.target.value === "2006" ? "2006" : e.target.value === "2016" ? "2016" : null })}>
          <option value="">Выберите редакцию</option>
          <option value="2006">ГОСТ 27843-2006 · демо</option>
          <option value="2016">ГОСТ ISO 230-2-2016 · без расчёта</option>
        </select>
      </label>
      <label>Вид ввода
        <select value={p.entryMode ?? ""} onChange={e =>
          choose({ ...stamp, entryMode: e.target.value === "deviation" ? "deviation" : e.target.value === "achieved" ? "achieved" : null })}>
          <option value="">Выберите вид ввода</option>
          <option value="deviation">Отклонения</option>
          <option value="achieved">Достигнутые координаты, мм</option>
        </select>
      </label>
    </div>
    {p.edition !== "2006" && <p>Для расчёта доступен только демонстрационный профиль 2006.
      Выбор редакции 2016 сохраняется как сведение об испытании.</p>}
    {p.entryMode === "achieved" && <p>Координаты сохраняются в мм. Для расчёта нужен принятый план с системой координат и направлением оси.
      Для переноса используйте полную резервную копию.</p>}
  </section>;
}
