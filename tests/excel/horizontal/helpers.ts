import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expect } from "vitest";
import { preview, template, type Mode, type Selection, type Context } from "../../../src/excel/horizontal";
import { saved } from "./fixture";

export const first = "xl/worksheets/sheet1.xml", second = "xl/worksheets/sheet2.xml";
export const direct = { format: "horizontal", mode: "deviation", unit: "um" } as const;
export const achieved = { format: "horizontal", mode: "achieved", unit: "mm" } as const;
export const legacy = { ...direct, format: "legacy", confirmTypeAndUnit: true, origin: "example",
  axis: "X", order: "↓ ↑" } as const;
export function patch(bytes: Uint8Array, edit: (xml: string) => string, path = first) {
  const parts = unzipSync(bytes);
  const xml = strFromU8(parts[path]);
  const next = edit(xml);
  expect(next).not.toBe(xml);
  parts[path] = strToU8(next);
  return zipSync(parts);
}
export function replace(xml: string, address: string, body: string, type = "n") {
  const cell = new RegExp('<c r="' + address + '"[^>]*?(?:/>|>[\\s\\S]*?</c>)');
  return xml.replace(cell, '<c r="' + address + '" t="' + type + '">' + body + '</c>');
}
export const number = (s: string, at: string, value: string) => replace(s, at, "<v>" + value + "</v>");
export const text = (s: string, at: string, value: string) =>
  replace(s, at, '<is><t xml:space="preserve">' + value + '</t></is>', "inlineStr");
export async function setup(mode: Mode = "achieved", targets?: string[]) {
  const trial = await saved(mode, targets);
  const context = { trial, storageVersion: "1", draftRevision: "1" };
  const bytes = await template(trial, mode);
  return { bytes, context };
}
export async function review(bytes: Uint8Array, context: Context, choice: Selection = achieved) {
  const p = await preview(bytes, context, choice);
  if (p.state !== "preview") throw Error(JSON.stringify(p.errors.slice(0, 3)));
  return p;
}
