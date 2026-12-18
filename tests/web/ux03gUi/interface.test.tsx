// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FormView, UiAction } from "../../../src/web/ux03gData/boundary";
import { CalculatorShell, tabs } from "../../../src/web/ux03gUi";
import { Harness } from "./Harness";
import { respond, sample } from "./fixture";

let root: Root;
let events: UiAction[];
const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const field = (id: string) => find('[data-ux-target="' + id + '"]') as HTMLInputElement;
const click = (el: HTMLElement) => act(() => { el.focus(); el.click(); });
const byText = (text: string) => all("button").find(b => b.textContent.trim() === text)!;
const go = (n: number) => click(find('.g5-tabs [data-tab="T0' + n + '"]'));
const key = (node: Element, value: string) => act(() => {
  node.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }));
});
function write(id: string, value: string) {
  const el = field(id);
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
}
function mount(initial = sample()) {
  act(() => root.render(<Harness initial={initial} observe={a => events.push(a)} />));
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(find("#root"));
  events = [];
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

describe("shell with a simulated draft owner", () => {
  it.each(["desktop", "compact"])("visits all tabs in both directions · %s", layout => {
    mount();
    for (const n of [2,3,4,5,6,7,6,5,4,3,2,1]) {
      if (layout === "compact") {
        click(find(".g5-current"));
        expect(all(".g5-menu [data-tab]")).toHaveLength(7);
        click(find('.g5-menu [data-tab="T0' + n + '"]'));
        expect(find(".g5-menu").hidden).toBe(true);
      } else go(n);
      expect(find(".g5-panel").getAttribute("aria-label")).toBe(Object.values(tabs)[n - 1]);
      expect(find(".g5-tabs [aria-current]").dataset.tab).toBe("T0" + n);
      if (n >= 5) expect(find(".g5-slot").textContent).toContain(["планировщика", "таблицы", "Файлы и печать"][n - 5]);
    }
    expect(events.map(e => e.type)).toEqual(Array(12).fill("go"));
  });

  it("wraps arrows, handles Home/End and closes each menu with Escape", () => {
    mount();
    const buttons = all(".g5-tabs button");
    buttons[0].focus();
    for (const [k, i] of [["ArrowLeft", 6], ["ArrowRight", 0], ["End", 6], ["Home", 0]] as const) {
      key(document.activeElement!, k);
      expect(document.activeElement).toBe(buttons[i]);
    }
    for (const selector of [".g5-current", ".g5-tools > button"]) {
      const opener = find(selector);
      click(opener);
      key(document.activeElement!, "Escape");
      expect(document.activeElement).toBe(opener);
      expect(opener.getAttribute("aria-expanded")).toBe("false");
    }
    expect(events).toEqual([]);
  });

  it("routes tools without mutating a trial inside the shell", () => {
    mount();
    click(byText("Мои испытания"));
    for (const label of ["Сохранить испытание", "История", "Открыть файл", "Передать испытание", "Учебный пример", "Новое испытание"]) {
      click(find(".g5-tools > button"));
      click(byText(label));
    }
    click(byText("Продолжить работу"));
    expect(events).toEqual(["trials","save","history","open","transfer","example","new","continue"]
      .map(name => ({ type: "tool", name })));
  });

  it("keeps the topic and conditions read-only and shows the owner's edition", () => {
    mount({ ...sample(), editionLabel: "Согласована учебная редакция" });
    go(2);
    expect(find(".g5-edition").textContent).toContain("учебная");
    const select = find(".g5-topics select") as HTMLSelectElement;
    for (const i of [0,2,3,4,1]) {
      act(() => { select.selectedIndex = i; select.dispatchEvent(new Event("change", { bubbles: true })); });
      const cells = all(".g5-table tbody tr")[i].querySelectorAll("td");
      expect(all(".g5-topics p").map(p => p.textContent)).toEqual([...cells].map(td => td.textContent));
    }
    go(3);
    expect(all(".g5-facts .g5-badge").map(e => e.textContent))
      .toEqual(["Не указано", "Есть отклонение", "Подтверждено", "Неприменимо"]);
    expect(all(".g5-panel input")).toHaveLength(0);
    expect(events).toEqual([{ type: "go", tab: "T02" }, { type: "go", tab: "T03" }]);
  });

  it.each([["climate", "temperature"], ["device", "first.cert"], ["travel", "axis"]])(
    "opens the source of %s and restores the return target", (fact, target) => {
      mount();
      go(3);
      click(field("fact:" + fact));
      expect(document.activeElement).toBe(field(target));
      expect(all("details:not([open])").some(el => el.contains(field(target)))).toBe(false);
      if (target !== "axis") {
        write(target, "00,");
        expect(document.activeElement).toBe(field(target));
        expect(field(target).value).toBe("00,");
      }
      click(find(".g5-back"));
      expect(document.activeElement).toBe(field("fact:" + fact));
    },
  );

  it("keeps raw tokens and dispatches the current revision only", () => {
    mount(); go(4);
    const typed = ["  Серия X  ", "2026-0", "−", "00,", "00:0", "Строка 1\nСтрока 2"];
    const ids = ["title", "date", "serial", "speed", "startTime", "notes"];
    ids.forEach((id, i) => write(id, typed[i]));
    expect(events.slice(1)).toEqual(ids.map((fieldId, i) => ({
      type: "form", command: { trialId: "blank", revision: String(i), edit: { type: "edit", fieldId, raw: typed[i] } },
    })));
    go(1); go(4);
    expect(ids.map(id => field(id).value)).toEqual(typed);
    expect(field("place").readOnly).toBe(true);
    expect(field("controller").labels?.[0].textContent).toBe("ФИО контролёра");
  });

  it("uses only visible fields, reveals a model error, and follows a link to the plan", () => {
    mount(); go(4);
    expect(field("correctionDetail")).toBeNull();
    write("corrections", "yes"); write("correctionDetail", "Коррекция шага");
    write("corrections", "no"); expect(field("correctionDetail")).toBeNull();
    write("corrections", "yes"); expect(field("correctionDetail").value).toBe("Коррекция шага");
    write("speed", "-");
    click(find(".g5-alert button"));
    expect(document.activeElement).toBe(field("speed"));
    expect(field("speed").getAttribute("aria-invalid")).toBe("true");
    write("speed", "0,"); expect(find(".g5-alert")).toBeNull();
    click(field("axis"));
    expect(events.at(-1)).toEqual({ type: "go", tab: "T05", fieldId: "axis" });
    expect(document.activeElement).toBe(field("axis"));
    click(find(".g5-back"));
    expect(document.activeElement).toBe(field("axis"));
  });

  it("adds and removes by row ID, cancellation preserves text and adjacent rows", () => {
    mount(); go(4);
    click(byText("+ Добавить прибор"));
    expect(document.activeElement).toBe(field("row-1.model"));
    write("row-1.model", "Второй");
    write("first.model", "Первый");
    click(all(".g5-row .g5-link")[0]);
    click(byText("Отмена"));
    expect(field("first.model").value).toBe("Первый");
    click(all(".g5-row .g5-link")[0]); click(byText("Подтвердить удаление"));
    expect(field("first.model")).toBeNull();
    expect(field("row-1.model").value).toBe("Второй");
    expect(events.at(-1)).toMatchObject({ command: { edit: { type: "removeRow", repeaterId: "meters", rowId: "first" } } });
    click(byText("+ Добавить поле")); write("row-5.value", "0");
    go(2); go(4); expect(field("row-5.value").value).toBe("0");
  });
});

describe("document attempt and independent statuses", () => {
  it.each(["Скачать отчёт PDF", "Предпросмотр PDF", "Распечатать отчёт"])("marks 0/4 only after %s", label => {
    mount(); go(4);
    expect(find(".g5-heading").textContent).toContain("0/4");
    expect(find('[aria-invalid="true"]')).toBeNull();
    expect(find('[role="alert"]')).toBeNull();
    go(7); click(byText(label));
    expect(find('[role="alert"]').textContent).toContain("Заполните обязательные поля");
    expect(all(".g5-alert li")).toHaveLength(4);
    click(find(".g5-alert button"));
    expect(document.activeElement).toBe(field("title"));
    expect(all('[aria-invalid="true"]')).toHaveLength(5);
    click(find(".g5-back"));
    expect(document.activeElement).toBe(byText(label));
  });

  it.each([["001", ""], ["", "00Б"], ["001", "00Б"]])("shares a single error for both identifiers · %s/%s", (a,b) => {
    mount(sample(true)); go(7);
    click(byText("Распечатать отчёт")); click(find(".g5-alert button"));
    expect(find(".g5-heading").textContent).toContain("3/4");
    const hint = field("serial").getAttribute("aria-describedby")!;
    expect(field("inventory").getAttribute("aria-describedby")).toBe(hint);
    expect(document.getElementById(hint)?.textContent).toContain("или инвентарный");
    expect(document.activeElement).toBe(field("serial"));
    if (a) write("serial", a);
    if (b) write("inventory", b);
    expect(find(".g5-heading").textContent).toContain("4/4");
    expect(find('[aria-invalid="true"]')).toBeNull();
    expect(all(".g5-readiness dd:not(.g5-note)").map(node => node.textContent))
      .toEqual(["Расчёт доступен", "Нужна сверка", "Не оценена", "Черновик"]);
    click(find(".g5-actions .g5-primary"));
    expect(document.activeElement).toBe(byText("Распечатать отчёт"));
    expect(find(".g5-alert")).toBeNull();
  });

  it("honours missing even if stored text is nonempty, clears errors and row state on replacement", () => {
    const a = sample(true), b = sample();
    const render = (view: FormView) => act(() => root.render(<CalculatorShell active="T04" view={view}
      attemptedTrialId={a.trialId} canReturn={false} onAction={vi.fn()} slots={{T05:null,T06:null,T07:null}} />));
    render({ ...a, missing: [{ group: "date", fieldId: "date", message: "Дата не подтверждена" }] });
    expect(field("date").getAttribute("aria-invalid")).toBe("true");
    const extra = find(".g5-extra") as HTMLDetailsElement;
    extra.open = true;
    render(b);
    expect(field("title").value).toBe("");
    expect(find(".g5-alert")).toBeNull();
    expect((find(".g5-extra") as HTMLDetailsElement).open).toBe(false);
    expect(respond(b, { trialId: a.trialId, revision: a.revision, edit: { type: "edit", fieldId: "model", raw: "X" } })).toBe(b);
  });
});

describe("model variants", () => {
  it("honours ordering, conditional visibility and read-only choice labels", () => {
    const view = sample();
    const fields = [...view.fields];
    const [controller] = fields.splice(3, 1);
    fields.splice(4, 0, controller);
    mount({ ...view, fields: fields.map(f => f.key === "corrections" ? { ...f, raw: "no", readOnly: true } : f) });
    go(4);
    expect(all(".g5-form section input").slice(3,6).map(e => e.dataset.uxTarget))
      .toEqual(["serial", "controller", "inventory"]);
    expect(field("corrections").value).toBe("Нет");
    expect(field("corrections").readOnly).toBe(true);
    go(7); click(byText("Скачать отчёт PDF")); click(all(".g5-alert button")[3]);
    expect(document.activeElement).toBe(field("serial"));
    expect(field("serial").getAttribute("aria-describedby")).toBe(field("inventory").getAttribute("aria-describedby"));
  });

  it("does not send commands for an empty facts list or introduce fake confirmations", () => {
    mount({ ...sample(), facts: [] }); go(3);
    expect(find(".g5-facts").textContent).toContain("Пока нет");
    expect(all(".g5-facts button")).toHaveLength(0);
    expect(events).toHaveLength(1);
  });

  it("offers four direct routes, retaining the working draft and selected input mode", () => {
    mount({ ...sample(), entryMode: "achieved" });
    for (const n of [4,5,6,7]) {
      click(all(".g5-steps button")[n - 4]);
      expect(find(".g5-panel").getAttribute("aria-label")).toBe(Object.values(tabs)[n - 1]);
      if (n === 4) write("title", "Рабочая запись");
      if (n === 6) expect(find(".g5-slot").textContent).toContain("Достигнутые координаты");
      go(1);
    }
    expect(find(".g5-context").textContent).toContain("Рабочая запись");
  });
});
