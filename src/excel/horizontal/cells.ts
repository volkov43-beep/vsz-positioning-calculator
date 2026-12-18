import { bound, limits } from "../schema";
import { sharedStrings } from "../ooxml/sheets";
import { attribute as a, decodeRun, integer, scan, X, yes } from "../ooxml/xml";
import { requirePart } from "../ooxml/zip";
import { sheets } from "./package";

export type Cell = {
  kind: "number" | "text" | "formula" | "invalid";
  type: string;
  raw: string;
};
export interface Grid {
  name: string;
  cells: Map<string, Cell>;
  merges: Set<string>;
}
const sheetTags = new Set((
  "worksheet sheetPr outlinePr pageSetUpPr tabColor dimension sheetViews sheetView pane selection sheetFormatPr " +
  "cols col sheetData row c v is t f mergeCells mergeCell printOptions pageMargins pageSetup headerFooter oddFooter oddHeader " +
  "evenFooter evenHeader firstFooter firstHeader drawing sheetProtection sheetCalcPr rowBreaks colBreaks brk " +
  "dataValidations dataValidation formula1 formula2"
).split(" "));

export async function readCells(bytes: Uint8Array<ArrayBuffer>, legacy: boolean): Promise<Grid[]> {
  const { parts, budget, names, paths } = await sheets(bytes, legacy);
  const table = sharedStrings(parts, budget);
  const formats = new Map([["0", "General"], ["1", "0"], ["2", "0.00"], ["49", "@"]]);
  const styles: string[] = [];
  scan(parts, "xl/styles.xml", budget, { open(n, parent) {
    if (n.local === "numFmt" && parent === "numFmts") formats.set(a(n, "numFmtId"), a(n, "formatCode"));
    if (n.local === "xf" && parent === "cellXfs") styles.push(a(n, "numFmtId") || "0");
  } });
  return paths.map((path, i) => {
    const name = names[i], cells = new Map<string, Cell>(), merges = new Set<string>(), seen = new Set<string>();
    let row = 0, addr = "", type = "", style = "", raw: string | null = null, f: string | null = null;
    let inline = false, text = false, sections = 0;
    const location = () => name + (addr ? "!" + addr : "");
    scan(parts, path, budget, {
      open(n, parent) {
        requirePart(n.uri === X && sheetTags.has(n.local), location(), "Неподдерживаемая структура листа.");
        if (!parent) requirePart(n.local === "worksheet", name, "Нет рабочего листа.");
        switch (n.local) {
          case "sheetData":
            requirePart(parent === "worksheet" && ++sections === 1, name, "Неоднозначная таблица.");
            break;
          case "sheetFormatPr":
            requirePart(!yes(a(n, "zeroHeight")), name, "Скрытые строки.");
            break;
          case "sheetView":
            requirePart(!yes(a(n, "rightToLeft")) && !yes(a(n, "showFormulas")), name, "Неверный вид листа.");
            break;
          case "row":
          case "col": {
            requirePart(!yes(a(n, "hidden")) && !yes(a(n, "collapsed")) &&
              Number(a(n, "ht") || 1) > 0 && Number(a(n, "width") || 1) > 0, name, "Скрытая строка или колонка.");
            if (n.local === "row") {
              const next = integer(a(n, "r"), name);
              requirePart(parent === "sheetData" && next > row, name, "Нарушен порядок строк.");
              row = next;
            }
            break;
          }
          case "mergeCell": {
            const span = a(n, "ref");
            requirePart(parent === "mergeCells" && span && !merges.has(span), name + "!" + span, "Повтор объединения.");
            merges.add(span);
            break;
          }
          case "c":
            addr = a(n, "r");
            requirePart(parent === "row" && /^[A-Z]{1,3}[1-9]\d*$/.test(addr) &&
              Number(addr.replace(/^\D+/, "")) === row && !seen.has(addr), location(), "Неверный или повторный адрес.");
            seen.add(addr);
            bound(++budget.cells, limits.cells, location());
            type = a(n, "t") || "n";
            style = formats.get(styles[integer(a(n, "s") || "0", location())]) ?? "";
            f = raw = null;
            inline = text = false;
            break;
          case "v":
            requirePart(parent === "c" && raw === null && type !== "inlineStr", location(), "Повтор значения.");
            break;
          case "is":
            requirePart(parent === "c" && !inline && type === "inlineStr", location(), "Неоднозначный текст.");
            inline = true;
            break;
          case "t":
            requirePart(parent === "is" && inline && !text, location(), "Нужен простой текст.");
            text = true;
            break;
          case "f":
            requirePart(parent === "c" && f === null && ["", "normal", "shared"].includes(a(n, "t")),
              location(), "Неоднозначная формула.");
            break;
        }
      },
      close(n, value) {
        if (n.local === "v") raw = value;
        if (n.local === "t") raw = decodeRun(value);
        if (n.local === "f") f = value;
        if (n.local !== "c") return;
        const at = location();
        if (f !== null) {
          // Never expose the cached result as the value of a formula, even for shared followers.
          cells.set(addr, { kind: "formula", type, raw: f });
        } else if (type === "s") {
          const index = integer(raw ?? "", at);
          requirePart(index < table.length, at, "Не найдена общая строка.");
          cells.set(addr, { kind: "text", type, raw: table[index] });
        } else if (type === "inlineStr" && text) {
          cells.set(addr, { kind: "text", type, raw: raw! });
        } else if (type !== "n" || raw !== null) {
          const numeric = type === "n" && /^(General|@|0(?:\.[0#]+)?)$/i.test(style) &&
            /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/.test(raw ?? "");
          cells.set(addr, { kind: numeric ? "number" : "invalid", type, raw: raw ?? "" });
        }
        addr = "";
      },
    });
    requirePart(sections === 1, name, "Нет матрицы.");
    return { name, cells, merges };
  });
}
