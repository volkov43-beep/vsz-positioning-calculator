// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ModeResults } from "../../../src/web/ux03gModes/ModeResults";
import { evaluateMode } from "../../../src/core/ux03gModes/math";
import { decimal, quantity } from "../../../src/core/ux03gModes/decimal";
import type { ModeKind, Edition } from "../../../src/core/ux03gModes/types";
import { propose } from "../../../src/planning/ux03gModes";
import { specimen } from "../../planning/ux03gModes/specimen";

let root: Root, host: HTMLDivElement;
const get = (selector: string) => host.querySelector<HTMLElement>(selector)!;
const all = (selector: string) => Array.from(host.querySelectorAll<HTMLElement>(selector));
const click = (e: HTMLElement) => act(() => e.click());
const set = (selector: string, value: string) => act(() => {
  const select = get(selector) as HTMLSelectElement;
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
});
const issue = (key: string) => act(() => {
  get('[role="slider"]').dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
});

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
});

// Exact signed reversals at every position, with all positions tied for B.
function fixture(kind: ModeKind, edition: Edition, coordinates = false) {
  const spec = specimen(kind, edition);
  const rotary = kind.startsWith("rotary");
  if (coordinates) {
    spec.entry = "achieved";
    spec.sourceUnit = rotary ? "deg" : "mm";
  }
  const plan = propose(spec);
  const rows = plan.positions.map(({ positionId, target }) => {
    const value = quantity(target, plan.targetUnit);
    const x = quantity("0.001", plan.targetUnit);
    const down = coordinates ? decimal(value.add(x)) : "1";
    const up = coordinates ? decimal(value.sub(x)) : "-1";
    return { positionId, down: Array<string>(plan.n).fill(down), up: Array<string>(plan.n).fill(up) };
  });
  const math = evaluateMode(plan, rows);
  const data = { plan, math, rows };
  act(() => root.render(<ModeResults {...data} />));
  return data;
}

const kinds: ModeKind[] = ["linear-short", "linear-long", "linear-section", "rotary-short", "rotary-multi", "rotary-section"];
for (const edition of ["2006", "2016"] as const) {
  it.each(kinds)("T07 " + edition + " %s renders actual metrics, units, formulas and every tied source", kind => {
    const { math, plan } = fixture(kind, edition);
    const single = plan.n === 1;
    const values = all("[data-metric]");
    expect(values).toHaveLength(single ? 6 : 12);
    expect(Object.fromEntries(values.map(v => [v.dataset.metric, Number(v.dataset.value)]))).toEqual(math.metrics);
    expect(all(".g9r-reading")).toHaveLength(2 * plan.n);
    expect(all(".g9r-grid option")).toHaveLength(single ? 4 : 6);
    expect(host.textContent).not.toMatch(plan.axisKind === "rotary" ? /мкм|мм/ : /°|″/);
    expect(host.textContent!.includes("Недоступно для 1+1")).toBe(single);
    expect(host.textContent!.includes("Только согласованный участок")).toBe(kind.endsWith("-section"));
    expect(host.textContent).toContain("Стандартный цикл");
    expect(host.textContent!.includes("s² =")).toBe(!single);
    for (const button of values) {
      click(button);
      const f = get("[data-formula]");
      expect(f.dataset.formula).toBe(button.dataset.metric);
      expect(f.textContent).toContain(edition === "2016" ? "ГОСТ ISO 230-2-2016" : "ГОСТ 27843-2006");
      expect(f.textContent).not.toMatch(/undefined|NaN|Infinity/);
    }
    click(get('[data-metric="Bbar"]'));
    expect(get("[data-formula]").textContent).toContain("≈ −2 ");
    click(get('[data-metric="B"]'));
    const addresses = all('[data-source="B_abs_max"] button');
    expect(addresses).toHaveLength(plan.positions.length);
    click(addresses.at(-1)!);
    expect(get('[role="slider"]').getAttribute("aria-valuenow")).toBe(String(plan.positions.length));
    expect(get(".g9r-pick option:checked").textContent).toContain(plan.positions.at(-1)!.target);
  });
}

it("plots all six views, keeping coincident values addressable by series, keyboard or table", () => {
  const { plan } = fixture("rotary-section", "2016");
  const count = plan.positions.length;
  for (const [i, n] of [2, 2, 6, 1, 1, 3].entries()) {
    set(".g9r-grid select", String(i));
    const lines = all("[data-line]");
    expect(lines).toHaveLength(n);
    expect(new Set(lines.map(v => v.getAttribute("stroke"))).size).toBe(n);
    expect(lines.every(v => v.getAttribute("stroke-width") === "1.6" && !v.hasAttribute("stroke-dasharray"))).toBe(true);
    expect(all("[data-markers] use")).toHaveLength(count * n);
    expect(all("[data-point]")).toHaveLength(n);
    expect(get(".g9r-plot").innerHTML).not.toMatch(/NaN|Infinity/);
  }
  set(".g9r-grid select", "2");
  expect(get(".g9r-cursor").textContent).toContain("совпадают");
  issue("End");
  expect(get(".g9r-pick option:checked").textContent).toContain("№ " + count);
  issue("ArrowLeft");
  expect(get(".g9r-pick option:checked").textContent).toContain("№ " + (count - 1));
  click(get(".g9r-key"));
  expect(all("[data-line]")).toHaveLength(5);
  click(get(".g9r-grid button[aria-expanded]"));
  expect(all("tbody tr")).toHaveLength(count);
  expect(all("tbody td")).toHaveLength(count * 6);
  click(get("tbody button"));
  expect(get('[role="slider"]').getAttribute("aria-valuenow")).toBe("1");
  for (const key of all('.g9r-key[aria-pressed="true"]')) click(key);
  expect(all("[data-line]")).toHaveLength(0);
  expect(host.textContent).toContain("Все ряды скрыты");
});

it.each(["rotary-multi", "linear-short"] as const)("shows original achieved coordinates, %s, and a single conversion", kind => {
  const { plan, rows } = fixture(kind, "2016", true);
  const angular = plan.axisKind === "rotary";
  set(".g9r-grid select", "0");
  expect(get('[data-point="raw-down"]').textContent).toBe(angular ? "3,6 ″" : "1 мкм");
  expect(get('[data-point="raw-up"]').textContent).toBe(angular ? "−3,6 ″" : "−1 мкм");
  const first = get(".g9r-reading").textContent!;
  expect(first).toContain(rows[0].down[0]);
  expect(first).toContain(plan.positions[0].target);
  expect(first).toContain(angular ? "× 3 600" : "× 1 000");
  expect(get('[data-metric="Bbar"]').dataset.value).toBe(angular ? "-7.2" : "-2");
});

it("withholds all numeric outputs when the selected positions change or forbidden fields appear", () => {
  const { plan, rows, math } = fixture("linear-long", "2016");
  act(() => root.render(<ModeResults plan={plan} rows={rows.slice(1)} math={math} />));
  expect(all("[data-metric]")).toHaveLength(0);
  act(() => root.render(<ModeResults plan={plan} rows={rows} math={{ ...math, metrics: { ...math.metrics, R: 0 } }} />));
  expect(all("[data-metric]")).toHaveLength(0);
  expect(get('[role="alert"]').textContent).toContain("Проверьте план");
});

it("keeps the DMS lexeme, sign and repeat index on the graph and in the primary table", () => {
  const { plan, rows } = fixture("rotary-short", "2016");
  rows[0].up[4] = "−0° 0′ 3,6″";
  const math = evaluateMode(plan, rows);
  act(() => root.render(<ModeResults plan={plan} rows={rows} math={math} />));
  set(".g9r-grid select", "0");
  set(".g9r-grid label:nth-child(2) select", "5");
  expect(get('[data-point="raw-up"]').textContent).toBe("−3,6 ″");
  expect(get('[data-direction="up"][data-repeat="5"]').textContent).toContain("−0° 0′ 3,6″");
  expect(get('[data-direction="up"][data-repeat="5"] b').textContent).toBe("-3.6 ″");
  expect(get('[data-direction="down"][data-repeat="5"] b').textContent).toBe("1 ″");
});

it("shows tiny signed results without rounding to a false zero and expands the exact value", () => {
  const { plan, rows } = fixture("linear-long", "2006");
  for (const row of rows) {
    row.up[0] = "−0.0000000123456789";
    row.down[0] = "0";
  }
  const math = evaluateMode(plan, rows);
  act(() => root.render(<ModeResults plan={plan} rows={rows} math={math} />));
  const b = get('[data-metric="Bbar"]');
  expect(b.textContent).toContain("−1,23e-8");
  click(get(".g9r-head button"));
  expect(b.textContent).toContain("−1,23456789e-8");
  expect(get('[data-metric="M"]').textContent).not.toContain("−0");
});
