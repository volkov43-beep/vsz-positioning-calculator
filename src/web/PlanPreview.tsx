import { useMemo, useState } from "react";
import { type ActiveTrial, type PlanRow, type Proposal, maxPositions, previewChanges } from "../planning";
import { addressLink, focusPlanField } from "./PlanSettings";
import { protectionMessage, teachingAxisMismatch } from "./planModel";
import { describe, placement } from "./ux03gPlan/review";

export function PlanFindings({ plan, focus = focusPlanField }: { plan: Proposal; focus?: (id: string) => void }) {
  const ids = plan.positions.map(p => p.positionId);
  const issues = [...plan.findings, ...plan.rules.filter(r => r.state === "violated" && r.code !== "GRID")];
  if (!issues.length) return null;
  return <ul className="plan-issues" role="alert">{issues.map((f,i) => {
    const links = new Map(f.addresses.map(a => addressLink(a, ids)).filter(Boolean).map(([id,name]) => [id,name]));
    return <li key={i}>{describe(f.code,f.message)} {[...links].map(([id,name]) =>
      <button key={id} className="plan-link" onClick={() => focus(id)}>{name}</button>)}</li>;
  })}</ul>;
}

const pageSize = 24;
const kinds = { added:"Добавится", removed:"Удалится", moved:"Цель изменится", reformatted:"Изменится запись",
  reordered:"Изменится порядок", kept:"Сохранится", "frame-changed":"Смена системы отсчёта" };

export function PlanPreview({ plan, rows, initial, active, teaching, edits, stale, pending, edit, resize, sort, check, apply, cancel }: {
  plan: Proposal; teaching: boolean; rows: PlanRow[]; initial: PlanRow[]; active: ActiveTrial; edits: boolean; stale: boolean; pending: boolean;
  edit: (i: number, raw?: string) => void; resize(i?: number): void; sort(): void; check(): void; apply(): void; cancel(): void;
}) {
  const [page,setPage] = useState(0);
  const start = Math.min(page, Math.max(0,Math.ceil(rows.length / pageSize)-1)) * pageSize;
  const stop = Math.min(rows.length, start + pageSize);
  function focus(id: string) {
    const row = /^plan-row-(\d+)$/.exec(id);
    if (!row) return focusPlanField(id);
    setPage(Math.floor(Number(row[1])/pageSize));
    requestAnimationFrame(() => focusPlanField(id));
  }
  const differences = useMemo(() => previewChanges(active,plan), [active.inputs,active.frame,plan]);
  const layout = useMemo(() => placement(plan), [plan]);
  const endangered = differences.positions.filter(d => d.requiresPreservation);
  const hasRows = rows.length > 0;
  const checked = !edits && !stale;
  const spacing = plan.rules.find(rule => rule.code === "SPACING");
  const incompatibleAxis = teachingAxisMismatch(active.inputs.axis, plan, teaching);
  const remarks = new Map<number,string[]>();
  if (checked) for (const finding of plan.findings) for (const address of finding.addresses) {
    const m = /^positions\[(\d+)\]/.exec(address);
    if (m) {
      const i = Number(m[1]);
      if (!remarks.has(i)) remarks.set(i,[]);
      remarks.get(i)!.push(describe(finding.code,finding.message));
    }
  }
  return <section className="plan-preview" aria-labelledby="plan-preview-title">
    <h3 id="plan-preview-title" tabIndex={-1}>{hasRows ? "Предпросмотр координат" : "Проверка параметров"}</h3>
    {stale ? <p className="stale" role="status">Предпросмотр устарел. Изменились входные данные. Составьте план заново.</p>
      : edits ? <p className="stale" role="status">Есть непроверенные правки. {hasRows ? "Проверьте координаты и интервалы перед применением." : "Повторите подбор после изменения параметров."}</p>
      : <>{plan.state === "needs-input" && <p>Для подготовки плана нужны дополнительные сведения.</p>}
        {plan.state === "refused" && <p className="stale">Применение заблокировано. Исправьте замечания ниже.</p>}
        {plan.profile.state === "outside" && <p>Поддерживается линейная ось с ходом до 2 000 мм включительно.</p>}
        <PlanFindings plan={plan} focus={focus}/></>}
    {hasRows && <>
      {checked && plan.state === "draft" && <p className="g6-verdict" role="status" data-blocked={!!endangered.length || incompatibleAxis}>
        {endangered.length || incompatibleAxis ? "Применение заблокировано" : "Координаты проверены"} · {rows.length} поз. × 10 = {rows.length*10} наблюдений
      </p>}
      {checked && <><p className="plan-structure" data-structure={plan.structure.state}>{plan.structure.message}</p>
        <p className="plan-summary">Полный ход {plan.recommendation.fullTravelMm || "—"} мм · Участок {plan.sectionLengthMm ?? "—"} мм · Размах целей {plan.targetSpanMm ?? "—"} мм</p></>}
      <div className="actions g6-edit">
        <b>{rows.length} поз. · мм</b>
        <button disabled={pending || stale || rows.length >= maxPositions} onClick={() => { resize(); focus("plan-row-" + rows.length); }}>Добавить строку</button>
        <button disabled={pending || stale} onClick={sort}>По возрастанию</button>
        {rows.length > pageSize && <>
          <button disabled={!start} onClick={() => focus("plan-row-" + (start-pageSize))}>Назад по плану</button>
          <span role="status">{start+1}–{stop} из {rows.length}</span>
          <button disabled={stop === rows.length} onClick={() => focus("plan-row-" + stop)}>Далее по плану</button>
          <button disabled={stop === rows.length} onClick={() => focus("plan-row-" + (rows.length-1))}>К последней</button>
        </>}
      </div>
      <div className="plan-table-wrap" role="region" aria-label="Предложенные координаты" tabIndex={0}>
        <table className="plan-table"><thead><tr><th>№ / ID</th><th>Координата, мм</th>{plan.request.grid && <th>По сетке, мм</th>}
          <th>Интервал, мм</th><th>Источник и замечания</th><th>Действие</th></tr></thead>
        <tbody>{rows.slice(start,stop).map((row,j) => {
          const i = start+j, changed = row.rawMm !== initial[i].rawMm;
          return <tr key={i}>
            <th scope="row">{i+1} · {row.positionId || "новая"}</th>
            <td data-label="Координата, мм"><input id={"plan-row-" + i}
              aria-label={"Предложение " + (row.positionId || "№ " + (i+1)) + ", мм"} value={row.rawMm} inputMode="decimal" title={row.rawMm}
              aria-invalid={remarks.has(i)} aria-describedby={remarks.has(i) ? "plan-error-" + i : undefined}
              readOnly={stale} onKeyDown={e => {
                if (e.nativeEvent.isComposing || stale) return;
                if (e.key === "Escape" && changed) { e.preventDefault(); edit(i); }
                if (e.key === "Enter") {
                  e.preventDefault();
                  const to = i + (e.shiftKey ? -1 : 1);
                  if (to >= 0 && to < rows.length) focus("plan-row-" + to);
                  else if (to === rows.length) focus("plan-check");
                }
              }} onChange={e => edit(i,e.target.value)} />
              {row.rawMm.length > 18 && <small className="g6-exact">{row.rawMm}</small>}</td>
            {plan.request.grid && <td data-label="По сетке, мм">{checked ? plan.positions[i].executableMm ?? "—" : "—"}</td>}
            <td data-label="Интервал, мм">{checked && i ? plan.intervalsMm[i-1] ?? "—" : "—"}</td>
            <td data-label="Источник">{row.origin === "edited-proposal" ? "Правка инженера" : row.origin === "manual" ? "Ручной ввод" : "Предложена"}
              {changed && <button className="plan-link" disabled={stale} onClick={() => { edit(i); focus("plan-row-" + i); }}>Отменить правку</button>}
              {remarks.has(i) && <small id={"plan-error-" + i} className="plan-warning">{remarks.get(i)!.join(" ")}</small>}</td>
            <td><button className="plan-link" aria-label={"Удалить строку " + (i+1)} disabled={stale || pending || rows.length <= 2}
              onClick={() => { resize(i); focus("plan-row-" + Math.min(i,rows.length-2)); }}>Удалить</button></td>
          </tr>;
        })}</tbody></table>
      </div>
      <p className="hint">Enter переводит к следующей цели, Shift + Enter возвращает назад, Esc отменяет правку строки. При изменении края сверьте цель в параметрах.</p>
      {checked && <>
        <details className="plan-fold"><summary>Координаты и неодинаковые интервалы</summary>
          <p>Алгоритм {plan.request.algorithmVersion} распределяет интервалы с весами 2, 3, 4 по кругу. При свободном выборе разный шаг помогает учитывать периодические ошибки. Эффект оценивает инженер.</p>
          <p>{plan.request.grid ? "В матрицу попадут числа из колонки «По сетке». Интервалы вычислены по ним." : "Сетка станка неизвестна. В матрицу попадут введённые строки."}</p>
          {layout && <><p>Справочная равномерная сетка по участку. Начало O = {plan.request.section.startMm} мм, шаг p = {layout.pitch} мм.
            Смещение rᵢ = цель − O − (i − 1) × p, мм. Дроби приведены точно.</p>
            <ol className="g6-targets">{layout.points.slice(start,stop).map((p,j) =>
              <li key={j}><span>{start+j+1}</span><b>{p.offset}</b></li>)}</ol></>}
        </details>
        <p className="plan-spacing"><b>Интервалы.</b> {spacing?.message}</p>
        <div className="plan-reversal"><b>Проверка реверса</b>
          {(["left","right"] as const).map(s => {
            const side = plan.reversal[s];
            return <span key={s} data-reversal={side.state}>{s === "left" ? "Слева" : "Справа"} · доступно {side.availableMm ?? "—"} мм,
              нужно {side.requiredMm ?? "—"} мм. {side.message} {side.basis && <>Основание — {side.basis}.</>}</span>;
          })}</div>
        <p className="hint">Совпадения с точками коррекции ЧПУ не проверены. Согласуйте крайние цели, охват участка и выход на рабочую скорость.</p>
        <details className="plan-fold" open={endangered.length > 0 || undefined}><summary>Изменения в матрице · {differences.positions.filter(d => d.kind !== "kept").length} строк</summary>
          {differences.fullTravel && <p>Полный ход {differences.fullTravel.oldMm || "не указан"} → {differences.fullTravel.newMm} мм.</p>}
          <ul className="plan-diff">{differences.positions.map(d => <li key={d.positionId}><b>{d.positionId}</b> · {kinds[d.kind]} · {d.oldMm || "—"} → {d.newMm || "—"} мм · отклонений {d.observations.length}/10</li>)}</ul>
          <p className="hint">Редакция входов {plan.request.base.inputRevision} · SHA-256 <code>{plan.request.base.inputDigest}</code></p>
        </details>
        {endangered.length > 0 && <p className="error" role="alert">{protectionMessage} Затронуто наблюдений: {endangered.reduce((n,c) => n+c.observations.length,0)}.</p>}
        {incompatibleAxis && <p className="stale">Учебный план предназначен для оси X с ходом 1000 мм. Для этой записи используйте собственные параметры.</p>}
      </>}
    </>}
    {hasRows && checked && plan.state === "draft" && !incompatibleAxis && !endangered.length &&
      <p className="hint">«Применить план» перенесёт цели в испытание. Для записи на устройстве выберите «Сохранить испытание».</p>}
    <div className="actions">
      {hasRows && <button id="plan-check" onClick={check} disabled={pending || stale}>Проверить правки</button>}
      {hasRows && <button className="primary" disabled={pending || !checked || plan.state !== "draft" || !!endangered.length || incompatibleAxis} onClick={apply}>Применить план</button>}
      <button onClick={cancel}>Отмена</button>
    </div>
  </section>;
}
