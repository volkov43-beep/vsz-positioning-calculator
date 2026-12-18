import { useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import type { TabId, UiAction } from "../ux03gData/boundary";
import logo from "../assets/vsz-round.webp?inline";
import { Conditions, Introduction, Standards } from "./Guide";
import { ProtocolFields, type ProtocolProps } from "./ProtocolFields";
import { focusTarget, tabs } from "./shared";

export type ShellProps = ProtocolProps & {
  slots: Readonly<Record<"T05" | "T06" | "T07", ReactNode>>;
  extraTools?: ReactNode;
  notice?: ReactNode;
  supplement?: ReactNode;
};
type Tool = Extract<UiAction, { type: "tool" }>["name"];
const ids = Object.keys(tabs) as TabId[];
const tools = { save: "Сохранить испытание", history: "История", open: "Открыть файл",
  transfer: "Передать испытание", new: "Новое испытание", example: "Учебный пример" } as const;

function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const items = Array.from(event.currentTarget.querySelectorAll("button[data-tab]"));
  const index = items.indexOf(event.target as HTMLElement);
  if (index === -1) return;
  const targets: Record<string, number> = {
    ArrowLeft: index - 1, ArrowUp: index - 1, ArrowRight: index + 1, ArrowDown: index + 1,
    Home: 0, End: items.length - 1,
  };
  if (Object.hasOwn(targets, event.key)) {
    event.preventDefault();
    (items[(targets[event.key] + items.length) % items.length] as HTMLElement).focus();
  }
}

function Panel({ slots, extraTools: _, ...ui }: ShellProps) {
  switch (ui.active) {
    case "T01": return <Introduction {...ui} />;
    case "T02": return <Standards {...ui} />;
    case "T03": return <Conditions {...ui} />;
    case "T04": return <ProtocolFields {...ui} />;
    default: return <div className="g5-slot">{slots[ui.active]}</div>;
  }
}

export function CalculatorShell(props: ShellProps) {
  // A new trial must not inherit disclosure state or uncontrolled slot content.
  return <Workspace key={props.view.trialId} {...props} />;
}

function Workspace(props: ShellProps) {
  const { active, view, onAction, canReturn, focusId } = props;
  const [menu, setMenu] = useState<"tabs" | "tools" | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const menuId = useId();
  const number = ids.indexOf(active) + 1;
  const previous = useRef<TabId>(active);
  const lastFocus = useRef<string | undefined>(undefined);

  useLayoutEffect(() => {
    const root = panel.current!;
    if (menu) {
      const buttons = popup.current!;
      (buttons.querySelector<HTMLElement>('[aria-current="page"]') ?? buttons.querySelector("button"))?.focus();
    } else if (focusId && (previous.current !== active || lastFocus.current !== focusId) && focusTarget(root, focusId)) {
      lastFocus.current = focusId;
    } else if (previous.current !== active) {
      root.focus({ preventScroll: true });
      if (root.getBoundingClientRect().top < 0) root.scrollIntoView?.({ block: "start" });
    }
    if (!focusId) lastFocus.current = undefined;
    previous.current = active;
  }, [active, focusId, menu]);

  function close() {
    setMenu(null);
    opener.current?.focus();
  }
  function toggle(next: NonNullable<typeof menu>, button: HTMLButtonElement) {
    if (menu === next) return close();
    opener.current = button;
    setMenu(next);
  }
  function tool(name: Tool) {
    if (menu) close();
    onAction({ type: "tool", name });
  }
  const links = ids.map((tab, index) => <button type="button" key={tab} data-tab={tab}
    aria-current={tab === active ? "page" : undefined} onClick={() => {
      if (menu) close();
      if (tab !== active) onAction({ type: "go", tab });
    }}>
    <span>{index + 1}</span> {tabs[tab]}
    <span className="g5-mobile" aria-hidden="true">{tab === active ? "✓" : "→"}</span>
  </button>);
  const trials = <button type="button" onClick={() => tool("trials")}>Мои испытания</button>;
  return <div className="g5" onKeyDown={event => {
    if (menu && event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      close();
    }
  }}>
    <div className="g5-top">
      <div className="g5-head">
        <div className="g5-brand"><img src={logo} width="36" height="36" alt="" />
          <strong>ВСЗ</strong><b>Калькулятор<span className="g5-wide"> точности позиционирования</span></b>
        </div>
        <div className="g5-context">
          <strong>{view.title.trim() ? view.title : "Новое испытание"}</strong>
          <span>{view.axis ? "Ось " + view.axis : "Ось не задана"}</span>
          {view.training && <b className="g5-badge">Учебный пример</b>}
          <span role="status">{view.saveLabel}</span>
        </div>
        <div className="g5-tools">
          <div className="g5-wide">{trials}</div>
          <button type="button" aria-label="Действия с испытанием" aria-expanded={menu === "tools"}
            aria-controls={menuId} onClick={e => toggle("tools", e.currentTarget)}>
            <span className="g5-wide">Действия </span><span aria-hidden="true">☰</span>
          </button>
        </div>
      </div>
      <button type="button" className="g5-mobile g5-current" aria-expanded={menu === "tabs"}
        aria-controls={menuId} onClick={e => toggle("tabs", e.currentTarget)}>
        <b>{number} / 7</b> {tabs[active]} <span aria-hidden="true">{menu === "tabs" ? "⌃" : "⌄"}</span>
      </button>
      <div className="g5-wide g5-tabs" role="navigation" aria-label="Вкладки" onKeyDown={moveFocus}>{links}</div>
    </div>
    <div ref={popup} id={menuId} hidden={!menu} className="g5-menu">
      {menu && <>
        <h2>{menu === "tabs" ? "Все вкладки" : "Действия с испытанием"}</h2>
        <div className="g5-card" onKeyDown={moveFocus}>
          {menu === "tabs" ? links : <>
            {(Object.keys(tools) as (keyof typeof tools)[]).map(name =>
              <button type="button" key={name} onClick={() => tool(name)}>{tools[name]}</button>)}
            {props.extraTools && <div className="g5-extra-tools" onClick={close}>{props.extraTools}</div>}
          </>}
        </div>
        {trials}
        <button type="button" className="g5-close" onClick={close}>Закрыть меню</button>
      </>}
    </div>
    <div role="region" aria-label={tabs[active]} hidden={!!menu} tabIndex={-1} ref={panel} className="g5-panel">
      {props.notice}
      {canReturn && <button type="button" className="g5-back" onClick={() => onAction({ type: "return" })}>
        ← Вернуться к предыдущему действию
      </button>}
      <Panel {...props} />
      {props.supplement}
    </div>
  </div>;
}
