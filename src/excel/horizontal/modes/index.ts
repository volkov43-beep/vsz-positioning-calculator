import { fromBits, rationalBits } from "../../../core/binary64";
import { canonicalSnapshot } from "../../../core/snapshot";
import { quantity } from "../../../core/ux03gModes/decimal";
import { validateCell, validateRowsForExchange } from "../../../core/ux03gModes/math";
import type { ModeBinding, ModeRow } from "../../../core/ux03gModes/types";
import { bound, limits } from "../../schema";
import { readCells, type Cell, type Grid } from "../cells";
import { column } from "../plan";
import { layout, slots, textForBook, units, type Layout, type Side } from "./layout";
import { render } from "./write";

export type ModeBookSource = {
  sha256: string;
  templateId: string;
  readings: {
    address: string;
    positionId: string;
    direction: Side;
    repeat: number;
    type: string;
    lexeme: string;
    raw: string;
  }[];
};

// A live trial may also carry many old runs. Clone the binding alone before any await.
function copyBinding({ trialId, inputRevision, recordRevision, basisRevision, planDigest, plan }: ModeBinding) {
  return structuredClone({ trialId, inputRevision, recordRevision, basisRevision, planDigest, plan });
}

function reject(grid: Grid, address: string, message: string): never {
  throw Error(grid.name + "!" + address + " — " + message);
}

function fixedCell(grid: Grid, address: string, value: string | number, key?: string) {
  const actual = grid.cells.get(address);
  if (!actual || actual.kind !== (typeof value === "number" ? "number" : "text") ||
      actual.raw !== String(value))
    reject(grid, address, (key ? "Поле «" + key + "» не соответствует сохранённому плану." :
      "Нарушена структура. Ожидается «" + value + "».") + " Получите свежую книгу этой редакции.");
  grid.cells.delete(address);
}

function exactSet(grid: Grid) {
  for (const address of grid.cells.keys()) reject(grid, address, "Лишнее значение или формула. Проверьте число строк и пар.");
  for (const span of grid.merges) reject(grid, span, "Лишнее объединение. Восстановите исходную разметку.");
}

function parseCell(cell: Cell, view: Layout, i: number) {
  const { plan } = view;
  let raw = cell.raw;
  if (cell.kind === "number") {
    // Preserve the XML lexeme separately; Excel number cells denote binary64.
    const d = quantity(raw, plan.spec.sourceUnit);
    const value = fromBits(rationalBits(d));
    if (!Number.isFinite(value) || d.n !== 0n && value === 0) throw Error("Число вне диапазона представления.");
    raw = String(value);
  } else if (cell.kind !== "text") {
    throw Error(cell.kind === "formula" ? "Формула и её кэш недопустимы." : "Недопустимый тип или формат.");
  }
  bound(raw.length, 256, "Ввод");
  textForBook(raw, "Ввод");
  validateCell(plan, plan.positions[i], raw);
  return raw;
}

/** Destructive only to the two fresh, isolated XML grids. No change to a trial. */
async function decode(view: Layout, data: Uint8Array<ArrayBuffer>) {
  const [grid, meta] = await readCells(data, false);
  view.passport.forEach((fields, row) =>
    fields.forEach((value, c) => fixedCell(meta, column(c + 1) + (row + 1), value, fields[0])));
  exactSet(meta);
  for (const span of view.merges)
    if (!grid.merges.delete(span)) reject(grid, span, "Отсутствует обязательное объединение.");
  for (const [address, value] of view.fixed) fixedCell(grid, address, value);

  const rows: ModeRow[] = view.plan.positions.map(({ positionId }) => ({ positionId, up: [], down: [] }));
  const readings: ModeBookSource["readings"] = [];
  slots(view.plan, (i, direction, j, address) => {
    const cell = grid.cells.get(address);
    grid.cells.delete(address);
    if (!cell || cell.kind === "text" && cell.raw === "") {
      rows[i][direction][j] = "";
      return;
    }
    try {
      const raw = parseCell(cell, view, i);
      rows[i][direction][j] = raw;
      readings.push({ address, positionId: rows[i].positionId, direction, repeat: j + 1,
        type: cell.type, lexeme: cell.raw, raw });
    } catch (e) {
      reject(grid, address, (e instanceof Error ? e.message : "Ошибка значения.") +
        " Тип " + cell.type + ". Введите число в " + units[view.plan.spec.sourceUnit] + " или очистите поле.");
    }
  });
  exactSet(grid);
  validateRowsForExchange(view.plan, rows);
  return { rows, readings };
}

export async function writeModeBook(binding: ModeBinding, rows: ModeRow[]) {
  const snapshot = structuredClone(rows);
  const view = await layout(copyBinding(binding));
  const data = await render(view, snapshot);
  // No export if the same reader cannot preserve every original text value.
  if (canonicalSnapshot((await decode(view, data)).rows) !== canonicalSnapshot(snapshot))
    throw Error("Бланк не прошёл обратную сверку. Проверьте исходные строки и план.");
  return data;
}

export async function inspectModeBook(binding: ModeBinding, data: Uint8Array) {
  bound(data.byteLength, limits.fileBytes, "ZIP");
  const copy = new Uint8Array(data);
  const view = await layout(copyBinding(binding));
  const { rows, readings } = await decode(view, copy);
  const hash = await crypto.subtle.digest("SHA-256", copy);
  const sha256 = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
  const source: ModeBookSource = { sha256, templateId: view.templateId, readings };
  return { rows, source };
}

export async function readModeBook(binding: ModeBinding, data: Uint8Array): Promise<ModeRow[]> {
  return (await inspectModeBook(binding, data)).rows;
}

/** Check the retained origin against the edition immediately before import.
 * Recomputing the file hash itself still requires the original XLSX bytes. */
export async function verifyModeSource(binding: ModeBinding, source: ModeBookSource): Promise<void> {
  const { sha256, templateId, readings } = structuredClone(source);
  const view = await layout(copyBinding(binding));
  if (!/^[a-f0-9]{64}$/.test(sha256) || templateId !== view.templateId || !Array.isArray(readings))
    throw Error("Не подтверждены паспорт или контрольная сумма источника XLSX.");
  const rows: ModeRow[] = view.plan.positions.map(({ positionId }) => ({
    positionId, down:Array<string>(view.plan.n).fill(""), up:Array<string>(view.plan.n).fill(""),
  }));
  const seen = new Map(readings.map(r => [r.address, r]));
  if (seen.size !== readings.length) throw Error("Повторный адрес в источнике XLSX.");
  slots(view.plan, (i, direction, j, address) => {
    const r = seen.get(address);
    if (!r) return;
    if (r.direction !== direction || r.repeat !== j + 1 || r.positionId !== view.plan.positions[i].positionId ||
        typeof r.lexeme !== "string" || !["n", "s", "inlineStr"].includes(r.type) ||
        r.type === "n" && !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/.test(r.lexeme))
      throw Error(address + " — нарушены адрес или тип исходного значения XLSX.");
    const kind = r.type === "n" ? "number" : "text";
    if (parseCell({ kind, type:r.type, raw:r.lexeme }, view, i) !== r.raw)
      throw Error(address + " — исходное значение XLSX не воспроизводится.");
    rows[i][direction][j] = r.raw;
    seen.delete(address);
  });
  if (seen.size) throw Error("Неизвестный адрес в источнике XLSX.");
  validateRowsForExchange(view.plan, rows);
}
