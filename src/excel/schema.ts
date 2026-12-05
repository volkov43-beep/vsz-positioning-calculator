import { maxPositions } from "../planning/types";
import { fields, groups, type Area, type Group } from "../web/reportFields";
import { fail } from "../storage/validation";

export const format = "vsz-workbook";
export const version = "1.0";
export const kinds = { template: "Шаблон испытания", sources: "Исходные данные", history: "Испытание с историей" } as const;
export type Kind = keyof typeof kinds;
export const workingSheets = ["Инструкция", "Испытание", "Измерения", "Условия"] as const;
export const metaSheet = "_ВСЗ";
export const archiveSheet = "_Архив";
export const matrixHeader = ["Позиция", "Координата, мм", "↑ №1", "↑ №2", "↑ №3", "↑ №4", "↑ №5", "↓ №1", "↓ №2", "↓ №3", "↓ №4", "↓ №5"];
export const matrixStart = 8, temperatureStart = 72;
export const slots = (["up", "down"] as const).flatMap((direction, d) =>
  Array.from({ length: 5 }, (_, i) => ({ direction, repeat: i + 1, column: String.fromCharCode(68 + d * 5 + i) })));

const MiB = 1024 * 1024;
export const limits = Object.freeze({
  fileBytes: 24 * MiB, inflatedBytes: 64 * MiB, partBytes: 32 * MiB, archiveBytes: 16 * MiB, visibleBytes: 16 * MiB,
  entries: 96, sheets: 6, depth: 32, elements: 600_000, cells: 80_000, positions: maxPositions,
  runs: 256, reports: 256, issuances: 2048, historicalPositions: 32_768,
  temperatures: 512, raw: 4096, text: 32_767, chunkBytes: 12_288,
});
export type PackageUsage = Record<"fileBytes" | "inflatedBytes" | "partBytes" | "entries" | "sheets" | "depth" | "elements" | "cells", number>;

export function bound(value: number, maximum: number, address: string) {
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum)
    fail(address, "Превышен допустимый ресурс (" + maximum + "). Книга целиком отклонена.", "FILE_RESOURCE_LIMIT");
}
export function checkPackageUsage(usage: PackageUsage) {
  for (const key of ["fileBytes", "inflatedBytes", "partBytes", "entries", "sheets", "depth", "elements", "cells"] as const)
    bound(usage[key], limits[key], key);
}

export interface Field {
  sheet: "Испытание" | "Условия"; row: number; key: string; label: string;
  area: Area | "axis" | "planning"; group: string; physical: boolean; fact?: boolean;
}
const primary: Field[] = [];
function field(row: number, key: string, label: string, area: Field["area"], group: string, physical = false) {
  primary.push({ sheet: "Испытание", row, key, label, area, group, physical });
}
field(6, "title", "Название испытания", "reportMeta", "Название");
field(7, "date", "Дата испытания", "reportMeta", "Дата");
field(8, "model", "Модель станка", "machine", "Модель станка", true);
field(9, "serial", "Заводской номер", "machine", "Номера оборудования", true);
field(10, "inventory", "Инвентарный номер", "machine", "Номера оборудования", true);
field(11, "notes", "Краткое описание", "reportMeta", "Описание");
field(14, "axisName", "Обозначение оси", "axis", "Ось", true);
field(15, "fullTravelMm", "Полный ход, мм", "axis", "Ось", true);
field(16, "start", "Начало участка, мм", "planning", "Измерительный участок", true);
field(17, "end", "Конец участка, мм", "planning", "Измерительный участок", true);
field(18, "left", "Первая цель плана, мм", "planning", "Цели плана", true);
field(19, "right", "Последняя цель плана, мм", "planning", "Цели плана", true);
field(20, "system", "Система координат", "planning", "Система отсчёта", true);
field(21, "positive", "Положительное направление", "planning", "Направление и знак", true);

// Fixed rows are part of v1. Changes to the web form must not shift existing workbooks.
const sections: [Group, number, string][] = [
  ["trial", 5, "number startTime endTime timeZone organization basis"],
  ["machine", 13, "name type manufacturer year spindle travels positioner scale machineNote"],
  ["instrument", 24, "maker instrument instrumentId components placement line setup accuracy calibration certificate source sign"],
  ["preparation", 38, "ready unloaded unloadedNote geometry warmup warmupDuration otherAxes"],
  ["motion", 47, "speed speedUnit dwell cycle corrections correctionDetail motionNote"],
  ["environment", 56, "history pressure pressureStart pressureEnd pressureNote humidity humidityStart humidityEnd humidityNote air airDetail environmentNote"],
];
export const conditionSections = sections.map(([group, row]) => ({ title: groups[group], row }));
export const fieldsV1: readonly Field[] = [...primary, ...sections.flatMap(([group, start, keys]) =>
  keys.split(" ").map((key, i): Field => {
    const definition = fields.find(f => f.key === key);
    if (!definition) throw Error("Нет поля модели для книги ВСЗ: " + key);
    return { sheet: "Условия", row: start + 1 + i, key, label: definition.label, area: definition.area,
      group: groups[group], physical: definition.identity === true || ["line", "placement", "setup"].includes(key),
      fact: definition.kind === "fact" };
  }))];
export function sheetList(kind: Kind) {
  return [...workingSheets, metaSheet, ...(kind === "template" ? [] : [archiveSheet])];
}
export function measurementAddress(index: number, slot: number, unit = false) {
  return "Измерения!" + slots[slot].column + (matrixStart + index * 2 + Number(unit));
}
