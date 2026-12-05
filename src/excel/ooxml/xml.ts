import { SaxesParser, type SaxesTagNS } from "saxes";
import { fail, FileValidationError } from "../../storage/validation";
import { bound, limits } from "../schema";
import { requirePart } from "./zip";

export const X = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
export const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const PKG = "http://schemas.openxmlformats.org/package/2006/";
export const DRAW = "http://schemas.openxmlformats.org/drawingml/2006/";
export type Parts = Map<string, Uint8Array<ArrayBuffer>>;
export type Budget = { elements: number; cells: number };
export type Node = SaxesTagNS;
export const attribute = (n: Node, name: string) => n.attributes[name]?.value ?? "";
export const related = (n: Node, local: string) =>
  Object.values(n.attributes).find((a) => a.uri === R && a.local === local)?.value ?? "";
export const yes = (s: string) => s === "true" || s === "1";
export function integer(s: string, at: string) {
  requirePart(/^(0|[1-9]\d*)$/.test(s) && Number.isSafeInteger(Number(s)), at, "Требуется целочисленное значение.");
  return Number(s);
}

export function scan(
  parts: Parts,
  path: string,
  budget: Budget,
  events: {
    open?(n: Node, parent: string): void;
    close?(n: Node, text: string, parent: string): void;
  },
) {
  const bytes = parts.get(path);
  requirePart(bytes, path, "Обязательная часть отсутствует.");
  const stack: { local: string; text: string }[] = [];
  const parser = new SaxesParser({ xmlns: true });
  parser.on("doctype", () => fail(path, "DTD запрещён."));
  parser.on("processinginstruction", () => fail(path, "Инструкции обработки запрещены."));
  let attributes = 0;
  parser.on("opentagstart", () => {
    attributes = 0;
    bound(stack.length + 1, limits.depth, path);
  });
  parser.on("attribute", (attr) => {
    bound(++attributes, 96, path);
    bound(attr.value.length, limits.text, path);
  });
  parser.on("opentag", (n) => {
    bound(++budget.elements, limits.elements, path);
    events.open?.(n, stack.at(-1)?.local ?? "");
    stack.push({ local: n.local, text: "" });
  });
  function chars(value: string) {
    const frame = stack.at(-1);
    if (frame) {
      bound(frame.text.length + value.length, limits.text * 7, path);
      frame.text += value;
    }
  }
  parser.on("text", chars);
  parser.on("cdata", chars);
  parser.on("closetag", (n) => {
    const current = stack.pop()!;
    events.close?.(n, current.text, stack.at(-1)?.local ?? "");
  });
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for (let i = 0; i < bytes.length; i += 16384)
      parser.write(decoder.decode(bytes.subarray(i, i + 16384), { stream: true }));
    parser.write(decoder.decode()).close();
  } catch (error) {
    if (error instanceof FileValidationError) throw error;
    fail(path, "Некорректное содержимое XML.");
  }
}
export function decodeRun(text: string) {
  return text.replace(/_[xX]([0-9a-fA-F]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}
