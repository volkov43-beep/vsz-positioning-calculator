// Run from the repository root with its existing npm ci. Vite resolves the same TS modules as the application.
import fs from "node:fs/promises";
import path from "node:path";
import { createServer } from "vite";

const [command, directory, readDirectory = directory] = process.argv.slice(2);
const server = await createServer({ configFile: false, logLevel: "error", appType: "custom",
  server: { middlewareMode: true, hmr: false, watch: null } });
try {
  const api = await server.ssrLoadModule("/src/excel/workbook.ts");
  const { unpackArchive } = await server.ssrLoadModule("/src/excel/archive.ts");
  const schema = await server.ssrLoadModule("/src/excel/schema.ts");
  const { readExchangeFile } = await server.ssrLoadModule("/src/storage/exchange.ts");
  const source = async name => (await readExchangeFile(new Uint8Array(
    await fs.readFile("docs/meeting-04/acceptance-examples/" + name + ".vsz-trial.json")))).payload;
  if (command === "generate") {
    const books = [
      ["VSZ_Шаблон_испытания", api.emptyTemplate()],
      ["VSZ_Шаблон_X_1500", await api.acceptedPlanTemplate((await source("04-planned")).trial)],
      ["VSZ_T06", await api.exportWorkbook(await source("02-t06"), "sources")],
      ["VSZ_T06_с_историей", await api.exportWorkbook(await source("03-t06-history"), "history")],
      ["VSZ_Незавершённый_черновик", await api.exportWorkbook(await source("01-draft"), "sources")],
    ];
    await fs.mkdir(directory, { recursive: true });
    for (const [name, book] of books)
      await fs.writeFile(path.join(directory, name + ".json"), JSON.stringify(book));
    await fs.writeFile(path.join(directory, "schema.json"), JSON.stringify({
      fields: schema.fieldsV1, sections: schema.conditionSections, header: schema.matrixHeader, limits: schema.limits,
      matrixStart: schema.matrixStart, temperatureStart: schema.temperatureStart, books: books.map(([name]) => name),
    }));
    // A disposable control with two existing temperature rows for the edit protocol.
    const thermal = await source("03-t06-history");
    const { updateRecord } = await server.ssrLoadModule("/src/web/reportRecord.ts");
    thermal.trial = updateRecord(thermal.trial, thermal.trial.inputs, { temperatures: [
      { id: "point-1", location: "Стол", start: "20.01", end: "20.02" },
      { id: "point-2", location: "Опора", start: "21.01", end: "21.02" },
    ] });
    await fs.writeFile(path.join(directory, "temperature-control.json"), JSON.stringify(await api.exportWorkbook(thermal, "history")));
  } else if (command === "check") {
    const { isDeepStrictEqual } = await import("node:util");
    const { books } = JSON.parse(await fs.readFile(path.join(directory, "schema.json"), "utf8"));
    for (const name of books) {
      const expected = JSON.parse(await fs.readFile(path.join(directory, name + ".json"), "utf8"));
      const actual = JSON.parse(await fs.readFile(path.join(readDirectory, name + ".read.json"), "utf8"));
      if (!isDeepStrictEqual(expected, actual)) throw Error("Разошлась проекция/архив " + name);
      const preview = await api.previewWorkbook(actual);
      const template = actual.kind === "template";
      if (preview.state !== (template ? "template" : "unchanged")) throw Error(JSON.stringify(preview));
      const result = await api.prepareCandidate(actual, { action: template ? "new-draft" : "restore", token: preview.token });
      if (!template) {
        const fixture = { "VSZ_T06": "02-t06", "VSZ_T06_с_историей": "03-t06-history", "VSZ_Незавершённый_черновик": "01-draft" }[name];
        if (!isDeepStrictEqual(result, await source(fixture))) throw Error("Разошёлся полный агрегат " + name);
        if (fixture === "03-t06-history") {
          const bytes = Buffer.from(await unpackArchive(actual.archive));
          const original = await fs.readFile("docs/meeting-04/acceptance-examples/03-t06-history.vsz-trial.json");
          const counts = [result.runs.length, result.reports.length, result.reports.flatMap(r => r.issuances).length];
          if (!bytes.equals(original) || !isDeepStrictEqual(counts, [2, 3, 3])) throw Error("Расхождение истории T06");
          console.log("T06 — побайтовое совпадение", bytes.length, "байт,", actual.archive.digest, "история", counts.join("/"));
        }
      }
      console.log(name, preview.state, result.trial.inputs.positions.length, result.runs.length, result.reports.length);
    }
  } else if (command === "check-edits") {
    const { strict: assert } = await import("node:assert");
    const editDir = path.join(readDirectory, "edits");
    for (const c of JSON.parse(await fs.readFile(path.join(editDir, "cases.json"), "utf8"))) {
      if (c.readerRefusal) { console.log(c.name, "rejected", c.readerRefusal); continue; }
      const book = JSON.parse(await fs.readFile(path.join(editDir, c.name + ".json"), "utf8"));
      const p = await api.previewWorkbook(book);
      assert.equal(p.state, c.state, c.name + " " + JSON.stringify(p));
      if (c.state === "rejected") {
        await assert.rejects(api.prepareCandidate(book, { action:"new-draft", token:"", observationsBelongHere:true }));
      } else {
        if (c.group) assert.ok(p.groups.includes(c.group), c.name);
        if (c.addresses) {
          assert.deepEqual(p.addresses, c.addresses, c.name);
          assert.deepEqual(p.groups, [c.group], c.name);
          await assert.rejects(api.prepareCandidate(book, { action: "restore", token: p.token }));
          console.log(c.name, "addresses", JSON.stringify(p.addresses));
        }
        assert.equal(p.physicalReview, c.physical);
        if (c.physical) await assert.rejects(api.prepareCandidate(book, { action:"new-draft", token:p.token }));
        const result = await api.prepareCandidate(book, { action:"new-draft", token:p.token, observationsBelongHere:true });
        assert.equal(result.runs.length + result.reports.length, 0);
        if (book.archive) {
          const archived = await readExchangeFile(await unpackArchive(book.archive));
          assert.notEqual(result.trial.trialId, archived.payload.trial.trialId);
          if (c.addresses) {
            assert.equal(archived.payload.runs.length, 2);
            assert.equal(archived.payload.reports.length, 3);
            assert.equal(archived.payload.reports.flatMap(r => r.issuances).length, 3);
          }
        }
        if (c.expectedRows) {
          const positions = result.trial.inputs.positions;
          assert.equal(positions.length, c.expectedRows.length);
          for (const [i, row] of c.expectedRows.entries()) {
            const { up, down } = positions[i].observations;
            const observations = [...up, ...down];
            assert.deepEqual(observations.map(o => o.raw), row.values, c.name);
            assert.deepEqual(observations.map(o => o.sourceUnit), row.units.map(u => u === "мм" ? "mm" : "um"), c.name);
          }
          if (c.name.startsWith("literal-"))
            console.log(c.name, "prepareCandidate D8:F8", JSON.stringify(positions[0].observations.up.slice(0, 3)));
        }
      }
      console.log(c.name, p.state, p.message ?? p.groups.join(", "));
    }
  } else throw Error("generate|check|check-edits <временный каталог>");
} finally { await server.close(); }
