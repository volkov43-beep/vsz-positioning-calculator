// Run from the repository root with its existing npm ci. Vite resolves the same TS modules as the application.
import fs from "node:fs/promises";
import path from "node:path";
import { createServer } from "vite";

const [command, directory] = process.argv.slice(2);
const server = await createServer({ configFile: false, logLevel: "error", appType: "custom",
  server: { middlewareMode: true, hmr: false, watch: null } });
try {
  const api = await server.ssrLoadModule("/src/excel/workbook.ts");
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
  } else if (command === "check") {
    const { isDeepStrictEqual } = await import("node:util");
    const { books } = JSON.parse(await fs.readFile(path.join(directory, "schema.json"), "utf8"));
    for (const name of books) {
      const expected = JSON.parse(await fs.readFile(path.join(directory, name + ".json"), "utf8"));
      const actual = JSON.parse(await fs.readFile(path.join(directory, name + ".read.json"), "utf8"));
      if (!isDeepStrictEqual(expected, actual)) throw Error("Разошлась проекция/архив " + name);
      const preview = await api.previewWorkbook(actual);
      const template = actual.kind === "template";
      if (preview.state !== (template ? "template" : "unchanged")) throw Error(JSON.stringify(preview));
      const result = await api.prepareCandidate(actual, { action: template ? "new-draft" : "restore", token: preview.token });
      if (!template) {
        const fixture = { "VSZ_T06": "02-t06", "VSZ_T06_с_историей": "03-t06-history", "VSZ_Незавершённый_черновик": "01-draft" }[name];
        if (!isDeepStrictEqual(result, await source(fixture))) throw Error("Разошёлся полный агрегат " + name);
      }
      console.log(name, preview.state, result.trial.inputs.positions.length, result.runs.length, result.reports.length);
    }
  } else if (command === "check-edits") {
    const { strict: assert } = await import("node:assert");
    const editDir = path.join(directory, "edits");
    for (const c of JSON.parse(await fs.readFile(path.join(editDir, "cases.json"), "utf8"))) {
      if (c.readerRefusal) { console.log(c.name, "rejected", c.readerRefusal); continue; }
      const book = JSON.parse(await fs.readFile(path.join(editDir, c.name + ".json"), "utf8"));
      const p = await api.previewWorkbook(book);
      assert.equal(p.state, c.state, c.name + " " + JSON.stringify(p));
      if (c.state === "rejected") {
        await assert.rejects(api.prepareCandidate(book, { action:"new-draft", token:"", observationsBelongHere:true }));
      } else {
        if (c.group) assert.ok(p.groups.includes(c.group), c.name);
        assert.equal(p.physicalReview, c.physical);
        if (c.physical) await assert.rejects(api.prepareCandidate(book, { action:"new-draft", token:p.token }));
        const result = await api.prepareCandidate(book, { action:"new-draft", token:p.token, observationsBelongHere:true });
        assert.equal(result.runs.length + result.reports.length, 0);
        if (book.archive) assert.notEqual(result.trial.trialId, (await source("03-t06-history")).trial.trialId);
      }
      console.log(c.name, p.state, p.message ?? p.groups.join(", "));
    }
  } else throw Error("generate|check|check-edits <временный каталог>");
} finally { await server.close(); }
