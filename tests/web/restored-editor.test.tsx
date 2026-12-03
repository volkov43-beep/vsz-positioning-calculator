// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AxisInputs } from "../../src/core/axis";
import { Editor } from "../../src/web/Editor";
import { inspectInputs } from "../../src/web/inputValidation";
import { draft } from "../../src/web/model";

let root: Root, host: HTMLDivElement, latest: AxisInputs;
const change = vi.fn();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
function render(mobile: boolean) {
  const data = draft(true).inputs;
  const first = data.positions[0];
  first.targetMm = "40.0";
  first.observations.up = [...first.observations.up].reverse().map(o =>
    o.repeat === 1 ? { ...o, sourceUnit: "mm", raw: null } : o.repeat === 5 ? { ...o, raw: "0001,200" } : o
  );
  function Harness() {
    const [inputs, set] = useState(data);
    latest = inputs;
    return <>
      <div data-trial-action><button id="save">Сохранить испытание</button></div>
      <Editor inputs={inputs} selected={first.positionId} select={() => {}} mobile={mobile}
        change={v => { change(v); set(v); }} add={() => {}} remove={() => {}} focusInput={() => {}}
        blocked={() => {}} check={() => {}} run={() => {}} stale={false} busy={false} />
    </>;
  }
  act(() => root.render(<Harness />));
}
function write(input: HTMLInputElement, raw: string) {
  act(() => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, raw);
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
  });
}

it.each([false, true])("shows and edits repeat addresses in their source units, mobile=%s", mobile => {
  render(mobile);
  const values = [...host.querySelectorAll<HTMLInputElement>('input[id^="p01-raw-up-"]')];
  expect(values.map(x => x.id)).toEqual([1, 2, 3, 4, 5].map(n => "p01-raw-up-" + n));
  const first = values[0];
  expect(first.getAttribute("aria-label")).toContain("повтор 1, мм");
  expect(first.parentElement!.querySelector(".source-unit")!.textContent).toBe("мм");
  expect(values[4].getAttribute("aria-label")).toContain("повтор 5, мкм");
  expect(values[4].value).toBe("0001,200");
  act(() => { first.focus(); first.blur(); });
  expect(change).not.toHaveBeenCalled();
  write(first, "−0,00100");
  let source = latest.positions[0].observations.up;
  expect(source.map(o => o.repeat)).toEqual([5, 4, 3, 2, 1]);
  expect(source[4]).toEqual({repeat: 1, sourceUnit: "mm", raw: "−0,00100"});
  act(() => first.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true})));
  source = latest.positions[0].observations.up;
  expect(source[4].raw).toBeNull();
  expect(first.value).toBe("");
});

it("does not commit a measured coordinate buffer while focusing or clicking Save", () => {
  render(false);
  const target = host.querySelector<HTMLInputElement>("#p01-targetMm")!;
  const save = host.querySelector<HTMLButtonElement>("#save")!;
  for (const spelling of ["300", "40.000"]) {
    write(target, spelling);
    act(() => { save.focus(); save.click(); });
    expect(change).not.toHaveBeenCalled();
    expect(target.value).toBe("40.0");
  }
});

it("uses millimetre-to-micrometre conversion for readiness, independently of the coordinate cache", () => {
  const inputs = draft(true).inputs;
  const first = inputs.positions[0];
  first.targetMm = "1e306";
  first.observations.up = first.observations.up.map(o =>
    o.repeat === 1 ? { ...o, raw: "1e306", sourceUnit: "mm" } : o.repeat === 2 ? { ...o, raw: "1e306" } : o
  );
  const assessed = inspectInputs(inputs);
  expect(assessed.fields.get("p01-targetMm")?.state).toBe("valid-numeric");
  expect(assessed.fields.get("p01-raw-up-1")?.state).toBe("numeric-rejected");
  expect(assessed.fields.get("p01-raw-up-2")?.state).toBe("valid-numeric");
});
