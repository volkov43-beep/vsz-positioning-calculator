// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useTrialNaming, type TrialName } from "../../src/web/TrialNaming";
import { LeaveTrialDialog, LocalTrialList, SaveControls, type LocalTrialListProps, type SaveControlsProps } from "../../src/web/LocalTrials";

let root: Root;
let host: HTMLElement;
const priorStamp = { generation: "generation", catalogueVersion: "first-version" };
const record = {
  trialId: "sample", storageVersion: "saved-1", title: "Синтетическая матрица", machine: "Учебный станок",
  axis: "X", measuredOn: "2026-12-02", savedAt: "2026-12-02T12:00:00Z", positionCount: 5, enteredCount: 7,
  runCount: 2, reportCount: 1, ready: false, synthetic: true,
};
const listProps: LocalTrialListProps = {
  entries: [record], stamp: priorStamp, busy: false, dirtyTrialId: record.trialId,
  onOpen: vi.fn(), onCopy: vi.fn(), onDelete: vi.fn(), onClear: vi.fn(), onNew: vi.fn(), onRefresh: vi.fn(),
};
const saveProps: SaveControlsProps = {
  state: "disabled", savedAt: null, auto: false, onSave: vi.fn(), onAuto: vi.fn(),
  onLatest: vi.fn(), onFork: vi.fn(), onStay: vi.fn(),
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom does not implement the modal stack. Limit this mock to the two methods the component calls.
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function() { this.open = true; };
    HTMLDialogElement.prototype.close = function() { this.open = false; };
  }
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
function click(text: string) {
  const button = [...host.querySelectorAll("button")].find(b => b.textContent === text);
  if (!button) throw Error("Кнопка не найдена: " + text);
  act(() => button.click());
}

it("explains first save, enables optional autosave after confirmation and distinguishes the prior save time from a failed write", () => {
  act(() => root.render(<SaveControls {...saveProps}/>));
  expect(host.querySelector("input")?.disabled).toBe(true);
  expect(host.querySelector(".local-first-save")?.textContent).toContain("Данные не отправляются на сервер");
  click("Сохранить испытание");
  expect(saveProps.onSave).toHaveBeenCalledOnce();
  act(() => root.render(<SaveControls {...saveProps} state="error" savedAt={record.savedAt} message="Недостаточно свободного места."/>));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Недостаточно");
  expect(host.querySelector(".local-save-status strong")?.textContent).toBe("Не удалось сохранить");
  expect(host.querySelector("time")?.dateTime).toBe(record.savedAt);
  click("Повторить сохранение");
  act(() => host.querySelector("input")!.click());
  expect(saveProps.onSave).toHaveBeenCalledTimes(2);
  expect(saveProps.onAuto).toHaveBeenCalledWith(true);
});

it("keeps the edited draft visible on conflict and lets the engineer return to the resolution choices", () => {
  act(() => root.render(<SaveControls {...saveProps} state="conflict" savedAt={record.savedAt}/>));
  click("Остаться с моими правками");
  expect(saveProps.onStay).toHaveBeenCalledOnce();
  expect(saveProps.onSave).not.toHaveBeenCalled();
  click("Разрешить конфликт");
  click("Создать копию моих правок");
  click("Открыть последнюю сохранённую версию");
  expect(saveProps.onFork).toHaveBeenCalledOnce();
  expect(saveProps.onLatest).toHaveBeenCalledOnce();
});

it("shows the confirmed list and deletes only the record version that the user reviewed", () => {
  act(() => root.render(<LocalTrialList {...listProps}/>));
  const article = host.querySelector("article")!;
  expect(article.getAttribute("aria-label")).toBe(record.title);
  for (const expected of ["7 из 50", "Синтетические данные", "Требуют проверки", record.machine]) {
    expect(article.textContent).toContain(expected);
  }
  click("Удалить");
  expect(listProps.onDelete).not.toHaveBeenCalled();
  expect(host.querySelector("dialog")?.textContent).toContain("В удаляемом испытании есть несохранённые правки");
  expect(host.querySelector("dialog")?.textContent).toContain("расчётов 2, отчётов 1");
  act(() => root.render(<LocalTrialList {...listProps} entries={[{ ...record, storageVersion: "saved-2" }]}/>));
  click("Удалить испытание");
  expect(listProps.onDelete).toHaveBeenCalledWith(record);
});

it("ties clear-all to the catalogue that was confirmed and supports cancelling without a write", () => {
  act(() => root.render(<LocalTrialList {...listProps}/>));
  click("Очистить локальное хранилище калькулятора");
  click("Отмена");
  expect(listProps.onClear).not.toHaveBeenCalled();
  click("Очистить локальное хранилище калькулятора");
  act(() => root.render(<LocalTrialList {...listProps} stamp={{ ...priorStamp, catalogueVersion: "new-version" }}/>));
  click("Очистить хранилище");
  expect(listProps.onClear).toHaveBeenCalledWith(priorStamp);
});

it("shows the failure in the navigation dialog and leaves discard as a distinct explicit choice", () => {
  const props = { busy: false, onSave: vi.fn(), onDiscard: vi.fn(), onStay: vi.fn() };
  act(() => root.render(<LeaveTrialDialog {...props} firstSave={false} error="Не удалось сохранить"/>));
  expect(host.querySelector("dialog")?.open).toBe(true);
  expect(host.querySelector("dialog [role=alert]")?.textContent).toContain("Не удалось сохранить");
  click("Остаться в испытании");
  expect(props.onStay).toHaveBeenCalledOnce();
  expect(props.onDiscard).not.toHaveBeenCalled();
  click("Сохранить и продолжить");
  expect(props.onSave).toHaveBeenCalledOnce();
});

it("displays model, both machine numbers, notes and a temporary label for an unnamed trial", () => {
  const old = { ...record, title: "  ", serial: "С-10", inventory: "И-20", notes: "После ремонта" };
  act(() => root.render(<LocalTrialList {...listProps} entries={[old]}/>));
  expect(host.querySelector("article h2")?.textContent).toBe("Испытание без названия");
  expect(host.querySelector("article time")?.getAttribute("datetime")).toBe(old.measuredOn);
  for (const text of [old.machine, old.serial, old.inventory, old.notes, "02.12.2026", "7 из 50"])
    expect(host.querySelector("article")?.textContent).toContain(text);
});

function NamingTest({ meta, done }: { meta: Partial<TrialName>; done(value: TrialName | null): void }) {
  const naming = useTrialNaming();
  return <><button onClick={() => { void naming.request(meta).then(done); }}>Начать сохранение</button>{naming.dialog}</>;
}

it.each(["", "   "])("requires a nonblank title before accepting a save, then allows cancellation (%j)", async title => {
  const done = vi.fn();
  act(() => root.render(<NamingTest meta={{ title, notes: "Старая заметка" }} done={done}/>));
  click("Начать сохранение");
  expect(host.querySelector("textarea")?.value).toBe("Старая заметка");
  click("Сохранить испытание");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Введите название");
  expect(done).not.toHaveBeenCalled();
  await act(async () => click("Отмена"));
  expect(done).toHaveBeenCalledExactlyOnceWith(null);
  expect(host.querySelector("dialog")).toBeNull();
});

it("uses the existing title and notes without a second prompt", async () => {
  const done = vi.fn(), meta = { title: "Проверка оси", notes: "После обслуживания" };
  act(() => root.render(<NamingTest meta={meta} done={done}/>));
  await act(async () => click("Начать сохранение"));
  expect(done).toHaveBeenCalledExactlyOnceWith(meta);
  expect(host.querySelector("dialog")).toBeNull();
});
