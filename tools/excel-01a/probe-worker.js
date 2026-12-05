/* Isolated compatibility probe. Serve beside the pinned upstream browser distribution on localhost. */
self.onmessage = async () => {
  try {
    importScripts("./exceljs.min.js");
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Измерения");
    const archive = book.addWorksheet("_Архив", { state: "veryHidden" });
    const inputs = ["0", "-0", "−0,00100", "40.000", "0,00001", "1e-12", "abc", "1e-", " ", "", null,
      "0." + "0".repeat(4093) + "1", "=literal", "+literal", "-literal", "@literal", "000017"];
    inputs.forEach((raw, i) => {
      const cell = sheet.getCell(i + 1, 1);
      cell.numFmt = "@"; cell.value = raw;
    });
    archive.getCell("A1").value = "archive";
    sheet.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF0F8F3" } };
    const bytes = await book.xlsx.writeBuffer();
    const again = new ExcelJS.Workbook();
    await again.xlsx.load(bytes); // Only the known bytes generated directly above.
    const data = again.getWorksheet("Измерения");
    const exact = inputs.every((raw, i) => data.getCell(i + 1, 1).value === raw);
    const hidden = again.getWorksheet("_Архив").state === "veryHidden";
    const style = data.getCell("A1").fill.fgColor.argb === "FFF0F8F3" && data.getCell("A1").numFmt === "@";
    const scale = [];
    for (const positions of [8, 256, 2048]) {
      const start = performance.now(), sample = new ExcelJS.Workbook();
      const matrix = sample.addWorksheet("Измерения");
      for (let i = 0; i < positions; i++) {
        const values = Array.from({ length:10 }, (_, j) => String((i + j) % 97) + ".000");
        matrix.addRow([i + 1, String(i), ...values]);
        matrix.addRow([null, "Единица", ...Array(10).fill("мкм")]);
      }
      const output = await sample.xlsx.writeBuffer();
      scale.push({ positions, bytes: output.byteLength, ms: Math.round(performance.now() - start) });
    }
    self.postMessage({ exact, hidden, style, bytes: bytes.byteLength, scale, userAgent: navigator.userAgent });
  } catch (error) { self.postMessage({ error: String(error) }); }
};
