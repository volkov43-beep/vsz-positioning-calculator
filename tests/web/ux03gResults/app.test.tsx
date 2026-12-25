// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as snapshots from "../../../src/reporting/snapshot";
import { App } from "../../../src/web/main";

// Only suppress the automatic bootstrap on the absent index.html host.
vi.mock("react-dom/client", async original => {
  const dom = await original<typeof import("react-dom/client")>();
  return { ...dom, createRoot: (host: HTMLElement | null) =>
    host ? dom.createRoot(host) : { render: () => {} } };
});
let root: Root, host: HTMLDivElement;
const buttons = () => Array.from(host.querySelectorAll("button"));
const button = (name: string) => buttons().find(b => b.textContent === name)!;
const find = (selector: string) => host.querySelector<HTMLElement>(selector)!;
const click = (el: HTMLElement) => act(() => el.click());
const tab = (id: string) => click(find('[data-tab="' + id + '"]'));
const metrics = () => Array.from(host.querySelectorAll("[data-field-key]"), el => el.textContent!.split(" ").at(-2));
async function until(ready: () => boolean) {
  for (let i = 0; !ready() && i < 100; i++)
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(ready(), host.textContent?.slice(0, 450)).toBe(true);
}
function write(selector: string, value: string) {
  const el = find(selector);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new InputEvent("input", { bubbles: true }));
  });
}
beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("scrollTo", () => {});
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<App />));
  click(button("Открыть пример"));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function calculate() {
  click(button("Рассчитать и перейти к результатам"));
  await until(() => metrics().length === 12);
}

it("connects the actual run to a single panel and keeps selection when the view changes", async () => {
  await calculate();
  expect(host.querySelectorAll(".v6-summary")).toHaveLength(1);
  const values = metrics();
  expect(find(".vsz06-results svg")).toBeTruthy();
  click(button("Все показатели · 12"));
  click(find('[aria-label="Следующая позиция"]'));
  expect(find(".v6-read h3").textContent).toBe("Позиция 02");
  expect(Array.from(host.querySelectorAll(".g8 h3"),h=>h.textContent).join(" ")).toContain("p02");
  expect(find(".v6-side.down button").getAttribute("aria-label")).toContain("E4");
  click(find(".eng-settings input"));
  await until(() => metrics().length === 12);
  expect(metrics()).toEqual(values);
  click(button("Все показатели · 12"));
  expect(find(".v6-read h3").textContent).toBe("Позиция 02");
  expect(Array.from(host.querySelectorAll(".g8 h3"),h=>h.textContent).join(" ")).toContain("p02");
  expect(find(".v6-side.down button").getAttribute("aria-label")).toContain("E4");
  expect(host.textContent).toContain("Формулы и промежуточные вычисления");
  expect(host.textContent).toContain("Позиции, методика и ограничения");
  expect(host.querySelectorAll(".vsz06-results table tbody tr").length).toBeGreaterThanOrEqual(5);
  click(button("Открыть отчёт PR-C"));
  await until(() => !!find(".trial-report-view"));
  expect(host.querySelectorAll(".trial-report-view")).toHaveLength(1);
  expect(host.querySelectorAll(".v6-summary")).toHaveLength(1);
  expect(button("К результатам")).toBeTruthy();
  click(button("К результатам"));
  expect(find(".trial-report-view")).toBeNull();
  expect(metrics()).toEqual(values);
});

it("hides the previous snapshot on incomplete input, then recalculates from the edited series", async () => {
  await calculate();
  const before = metrics();
  tab("T06");
  write("#p03-raw-up-5", "");
  tab("T07");
  expect(find(".v6-summary")).toBeNull();
  expect(button("Открыть отчёт PR-C")).toBeUndefined();
  tab("T06");
  write("#p03-raw-up-5", "0");
  click(button("Рассчитать и перейти к результатам"));
  await until(() => metrics().length === 12);
  expect(metrics()).not.toEqual(before);
  expect(metrics().every(v => /^0,0{6}$/.test(v!))).toBe(true);
});

it("withholds results and output while a coordinate is unfinished, restores them on Escape", async () => {
  await calculate();
  const before = metrics();
  tab("T05");
  write("#p01-targetMm", "11,");
  tab("T07");
  expect(host.textContent).not.toContain("Актуальный результат");
  expect(host.textContent).toContain("Завершите правку координаты p01");
  expect(find(".v6-summary")).toBeNull();
  expect(button("Открыть отчёт PR-C")).toBeUndefined();
  tab("T05");
  act(() => { find("#p01-targetMm").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  tab("T07");
  expect(metrics()).toEqual(before);
});

it("does not publish a late snapshot when the inputs have changed", async () => {
  const real = snapshots.prepareReport;
  let publish: (() => void) | undefined;
  vi.spyOn(snapshots, "prepareReport").mockImplementationOnce(async (...args) => {
    const value = await real(...args);
    await new Promise<void>(resolve => { publish = resolve; });
    return value;
  });
  click(button("Рассчитать и перейти к результатам"));
  await until(() => !!publish);
  expect(find(".v6-summary")).toBeNull();
  tab("T06");
  write("#p03-raw-up-5", "2");
  tab("T07");
  await act(async () => publish!());
  expect(find(".v6-summary")).toBeNull();
  expect(host.textContent).toContain("Нет актуального результата");
});

it("does not display a previous run after a failed refresh of presentation settings", async () => {
  await calculate();
  vi.spyOn(snapshots, "prepareReport").mockRejectedValueOnce(new Error("synthetic failure"));
  click(find(".eng-settings input"));
  await until(() => !!host.textContent?.includes("Не удалось связать"));
  expect(find(".v6-summary")).toBeNull();
  expect(metrics()).toEqual([]);
  expect(button("Открыть отчёт PR-C")).toBeUndefined();
  tab("T06");
  tab("T07");
  await until(() => metrics().length === 12);
  expect(host.textContent).not.toContain("Не удалось связать");
});
