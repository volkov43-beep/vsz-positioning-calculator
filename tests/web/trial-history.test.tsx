// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { calculateAxis } from "../../src/core/axis";
import { prepareReport } from "../../src/reporting/snapshot";
import { freezeReport } from "../../src/storage/reports";
import { captureRun } from "../../src/storage/runs";
import { draft } from "../../src/web/model";
import { freshSession } from "../../src/web/planModel";
import { newRecord } from "../../src/web/reportRecord";
import { ReportOutput } from "../../src/web/ReportOutput";
import { TrialHistory } from "../../src/web/TrialHistory";

vi.mock("../../src/reporting/pdf/render", () => ({
  pdfBlob: async () => new Blob(["test PDF"], { type: "application/pdf" }),
}));

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  // The jsdom window and Node structuredClone otherwise construct DTOs with different realms.
  vi.stubGlobal("structuredClone", (value: unknown) => JSON.parse(JSON.stringify(value)));
  document.body.innerHTML = '<div id="test-root"></div>';
  root = createRoot(document.getElementById("test-root")!);
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function source(title = "Контроль оси") {
  const request = draft(true);
  request.runId = crypto.randomUUID();
  request.inputs.positions[2].observations.up[4].raw = "0,0200";
  request.inputs.positions[2].observations.up[4].sourceUnit = "mm";
  const result = await calculateAxis(request);
  const record = newRecord(request.trialId);
  record.reportMeta = { number: "Архив-04", title, date: "2024-02-29" };
  record.machine = { model: "Учебная модель", serial: "00-А" };
  const snapshot = await prepareReport(record, request, result, freshSession(), () => true);
  if (!snapshot) throw new Error("Expected a current T06 report");
  return { request, result, snapshot };
}

function button(text: string) {
  const element = Array.from(document.querySelectorAll("button")).find(b => b.textContent === text);
  if (!element) throw new Error("Missing button " + text);
  return element;
}
async function expand(selector: string) {
  const details = document.querySelector<HTMLDetailsElement>(selector)!;
  await act(async () => {
    details.open = true;
    await new Promise(resolve => setTimeout(resolve, 5));
  });
}

it("opens a run, original observations and old report without publishing current-result actions", async () => {
  const { result, snapshot } = await source();
  const run = await captureRun(result);
  const report = freezeReport(snapshot);
  await act(async () => root.render(<TrialHistory runs={[run]} reports={[report]} runDates={{ [run.runId]: snapshot.generatedAt }}/>));
  await expand(".trial-history");
  await expand(".history-run");
  expect(document.querySelectorAll("[data-history-metric]")).toHaveLength(12);
  expect(document.querySelector('[data-history-metric="B"]')?.getAttribute("value")).toBe("4");
  expect(document.querySelector("time")?.dateTime).toBe(snapshot.generatedAt);
  const select = document.querySelector<HTMLSelectElement>(".history-inputs select")!;
  act(() => {
    select.value = "p03";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(document.querySelector(".history-inputs")?.textContent).toContain("0,0200 мм");
  await act(async () => button("Открыть исторический отчёт").click());
  expect(document.querySelector(".historical-report article")?.getAttribute("data-report-id")).toBe(snapshot.reportId);
  expect(document.querySelector(".historical-report article")?.textContent).toContain("Архив-04");
  expect(document.querySelector(".historical-report article")?.textContent).toContain("0,0200 мм");
  expect(document.body.textContent).not.toContain("Скачать отчёт PDF");
  await act(async () => button("Закрыть исторический отчёт").click());
  expect(document.querySelector(".historical-report")).toBeNull();
});

it("shows the diagnostic snapshot for a failed attempt and hides another trial's data after switching", async () => {
  const { request, result } = await source();
  request.runId = crypto.randomUUID();
  request.inputRevision++;
  request.inputs.positions[2].observations.up[4].raw = "abc";
  const failed = await captureRun(await calculateAxis(request));
  const original = await captureRun(result);
  await act(async () => root.render(<TrialHistory key="first" runs={[original]} reports={[]}/>));
  await expand(".trial-history");
  await expand(".history-run");
  expect(document.querySelector('[data-history-metric="M"]')).toBeTruthy();
  await act(async () => root.render(<TrialHistory key="second" runs={[failed]} reports={[]}/>));
  await expand(".trial-history");
  await expand(".history-run");
  expect(document.querySelector(".history-run")?.textContent).toContain("Входные данные отклонены");
  expect(document.querySelector(".history-run")?.textContent).toContain("OBS_TEXT");
  expect(document.querySelectorAll("[data-history-metric]")).toHaveLength(0);
  expect(document.body.textContent).not.toContain(original.runId);
});

it("records only explicit fixation and completed handoffs, and refuses stale actions", async () => {
  const { snapshot } = await source();
  const fix = vi.fn(), issue = vi.fn();
  let live = true;
  const print = vi.spyOn(window, "print").mockImplementation(() => {});
  const send = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  // Use a controlled browser URL for the local PDF stub.
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() { return "blob:local-report"; }
    static revokeObjectURL() {}
  });
  await act(async () => root.render(<ReportOutput snapshot={snapshot} validate={async () => live} isLive={() => live}
    showErrors={false} onIncomplete={vi.fn()} edit={vi.fn()} onFix={fix} onIssue={issue}/>));
  expect(fix).not.toHaveBeenCalled();
  await act(async () => button("Предпросмотр PDF").click());
  expect(issue).not.toHaveBeenCalled();
  expect(fix).not.toHaveBeenCalled();
  await act(async () => button("Зафиксировать снимок отчёта").click());
  expect(fix).toHaveBeenCalledExactlyOnceWith(snapshot);
  await act(async () => button("Скачать отчёт PDF").click());
  expect(send).toHaveBeenCalledOnce();
  expect(issue).toHaveBeenNthCalledWith(1, snapshot, "pdf-handed-to-browser");
  await act(async () => button("Распечатать отчёт").click());
  expect(print).toHaveBeenCalledOnce();
  expect(issue).toHaveBeenNthCalledWith(2, snapshot, "print-requested");
  live = false;
  await act(async () => button("Скачать отчёт PDF").click());
  await act(async () => button("Зафиксировать снимок отчёта").click());
  expect(send).toHaveBeenCalledOnce();
  expect(fix).toHaveBeenCalledOnce();
  expect(issue).toHaveBeenCalledTimes(2);
  expect(document.body.textContent).toContain("Запись изменилась");
});

it("offers the missing field for each incomplete issue action and still allows fixation", async () => {
  const { snapshot } = await source(" ");
  const edit = vi.fn(), onIncomplete = vi.fn(), onFix = vi.fn(), validate = vi.fn(async () => true);
  vi.stubGlobal("requestAnimationFrame", vi.fn());
  const render = (showErrors: boolean) => act(async () => root.render(
    <ReportOutput snapshot={snapshot} isLive={() => true} validate={validate}
      showErrors={showErrors} onIncomplete={onIncomplete} edit={edit} onFix={onFix}/>
  ));
  await render(false);
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("");
  for (const label of ["Скачать отчёт PDF", "Предпросмотр PDF", "Распечатать отчёт"]) {
    expect(button(label).disabled).toBe(false);
    await act(async () => button(label).click());
  }
  expect(onIncomplete).toHaveBeenCalledTimes(3);
  expect(validate).not.toHaveBeenCalled();
  expect(onFix).not.toHaveBeenCalled();
  await render(true);
  const alert = document.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain("Заполните обязательные поля");
  expect(Array.from(alert.querySelectorAll("li"), li => li.textContent)).toEqual(["Название испытания"]);
  await act(async () => button("Заполнить недостающие сведения").click());
  expect(edit).toHaveBeenCalledExactlyOnceWith("title");
  await act(async () => button("Зафиксировать снимок отчёта").click());
  expect(onFix).toHaveBeenCalledExactlyOnceWith(snapshot);
});
