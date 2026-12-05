import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { writeWorkbook } from "../../src/excel/ooxml/write";
import { readWorkbook } from "../../src/excel/ooxml/read";
import { openPackage } from "../../src/excel/ooxml/zip";
import { prepareCandidate, previewWorkbook } from "../../src/excel/workbook";
import { decodeRun } from "../../src/excel/ooxml/xml";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

const fixture = (name: string) => new Uint8Array(readFileSync("docs/excel-01a/templates/VSZ_" + name + ".xlsx"));
function edit(part: string, from: string, to: string) {
  const archive = unzipSync(fixture("Шаблон_испытания"));
  const text = strFromU8(archive[part]);
  expect(text).toContain(from);
  archive[part] = strToU8(text.replace(from, to));
  return Uint8Array.from(zipSync(archive));
}

describe("physical XLSX adapter", () => {
  it.each(["Шаблон_испытания", "Шаблон_X_1500", "T06", "T06_с_историей", "Незавершённый_черновик"])(
    "reads and writes the accepted layout %s",
    async (name) => {
      const original = await readWorkbook(fixture(name));
      const exported = await writeWorkbook(original);
      expect(await readWorkbook(new Uint8Array(await exported.arrayBuffer()))).toEqual(original);
    },
  );
  it("decodes each string fragment once, preserving the boundary", () => {
    expect(["_", "x0020_", "_x005F_x0031_", "A_x000D_B"].map(decodeRun).join("")).toBe("_x0020__x0031_A\rB");
  });
  it("reports a numeric observation at its actual address", async () => {
    const bytes = edit("xl/worksheets/sheet3.xml", '<x:c r="D8" s="29"/>', '<x:c r="D8" s="29"><x:v>2</x:v></x:c>');
    await expect(readWorkbook(bytes)).rejects.toThrow(/Измерения!D8.*текст/);
  });
  it("rejects an invisible measurements row", async () => {
    const bytes = edit("xl/worksheets/sheet3.xml", '<x:row r="8"', '<x:row r="8" hidden="1"');
    await expect(readWorkbook(bytes)).rejects.toThrow(/Скрытые строки/);
  });
  it("requires the physical row and cell addresses to agree", async () => {
    const bytes = edit("xl/worksheets/sheet3.xml", 'r="D8"', 'r="D18"');
    await expect(readWorkbook(bytes)).rejects.toThrow(/Измерения!D18/);
  });
  it("refuses a damaged local ZIP header and an incomplete central directory", async () => {
    const bytes = fixture("Шаблон_испытания");
    const damaged = bytes.slice();
    damaged[14] ^= 1;
    await expect(openPackage(damaged)).rejects.toThrow(/CRC/);
    await expect(openPackage(bytes.slice(0, -13))).rejects.toThrow(/каталог/);
  });
  it("checks actual inflate output even when both length headers agree", async () => {
    const bytes = fixture("Шаблон_испытания");
    const view = new DataView(bytes.buffer);
    const central = view.getUint32(bytes.length - 6, true);
    const local = view.getUint32(central + 42, true);
    const claimed = view.getUint32(central + 24, true) - 1;
    view.setUint32(local + 22, claimed, true);
    view.setUint32(central + 24, claimed, true);
    await expect(openPackage(bytes)).rejects.toThrow(/поток распаковки/);
  });
  it("refuses a format that hides the value and an unrecognised package part", async () => {
    const hidden = edit("xl/styles.xml", 'formatCode="@"', 'formatCode=";;;"');
    await expect(readWorkbook(hidden)).rejects.toThrow(/Оформление/);
    const parts = unzipSync(fixture("Шаблон_испытания"));
    parts["extra.txt"] = strToU8("unexpected part");
    await expect(openPackage(Uint8Array.from(zipSync(parts)))).rejects.toThrow(/Посторонняя/);
  });
  it("binds the decision and both values to the same reviewed projection", async () => {
    const model = await readWorkbook(fixture("T06_с_историей"));
    model.visible.rows[0].units[0] = "мм";
    const preview = await previewWorkbook(model);
    if (preview.state !== "changed") throw Error("expected a changed workbook");
    expect(preview.changes).toEqual([{ group: "Единицы наблюдений", address: "Измерения!D9", before: "мкм", after: "мм" }]);
    model.visible.fields.title = "Другая редакция";
    await expect(
      prepareCandidate(model, { action: "new-draft", token: preview.token, observationsBelongHere: true }),
    ).rejects.toThrow(/после просмотра/);
  });
});
