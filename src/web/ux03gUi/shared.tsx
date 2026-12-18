import type { ReactNode } from "react";
import type { FormView, TabId, UiProps } from "../ux03gData/boundary";

export const tabs = {
  T01: "Введение", T02: "Сравнение ГОСТ", T03: "Условия испытаний",
  T04: "Сведения для протокола", T05: "Целевые позиции",
  T06: "Измерения", T07: "Оценка результатов",
} as const satisfies Record<TabId, string>;

// The owner supplies stable focus IDs for slot controls and return destinations.
// Do not interpolate external IDs into selectors, even when the target is a row.
export function focusTarget(root: HTMLElement, id: string) {
  const target = Array.from(root.querySelectorAll<HTMLElement>("[data-ux-target]"))
    .find(node => node.dataset.uxTarget === id && !node.matches(":disabled"));
  if (!target) return false;
  for (let parent = target.parentElement; parent && parent !== root; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
  }
  target.focus({ preventScroll: true });
  target.scrollIntoView?.({ block: "center", inline: "nearest" });
  return target.ownerDocument.activeElement === target;
}

export function Go({ ui, to, primary, children }: {
  ui: UiProps; to: TabId; primary?: boolean; children?: ReactNode;
}) {
  return <button type="button" className={primary ? "g5-primary" : undefined}
    onClick={() => ui.onAction({ type: "go", tab: to })}>
    {primary && <span aria-hidden="true">→ </span>}{children ?? tabs[to]}
  </button>;
}

const statusNames = {
  calculation: "Расчёт", method: "Применимость методики",
  uncertainty: "Неопределённость", document: "Документ",
};

export function Readiness({ view }: Pick<UiProps, "view">) {
  return <div className="g5-readiness">
    <h2>Состояние испытания</h2>
    <dl>{(Object.keys(statusNames) as (keyof FormView["statuses"])[]).map(key => {
      const status = view.statuses[key];
      return <div key={key}>
        <dt>{statusNames[key]}</dt><dd>{status.label}</dd>
        {status.reasons.map((reason, index) => <dd className="g5-note" key={index}>{reason}</dd>)}
      </div>;
    })}</dl>
  </div>;
}
