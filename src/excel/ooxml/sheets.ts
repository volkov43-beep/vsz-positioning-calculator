import { fail } from "../../storage/validation";
import { bound, limits } from "../schema";
import { attribute as a, decodeRun, integer, related, scan, X, yes, type Budget, type Parts } from "./xml";
import { requirePart } from "./zip";
import type { Sheet } from "./package";

const runStyles = "rPr rFont charset family b i strike outline shadow condense extend color sz u vertAlign scheme";
const textTags = new Set(("sst si r t " + runStyles).split(" "));
function checkRunStyle(n: import("./xml").Node, parent: string, at: string) {
  if (parent !== "rPr") return;
  if (n.local === "sz") requirePart(Number(a(n, "val")) >= 5, at, "Скрытый текстовый фрагмент.");
  if (n.local === "color") {
    const rgb = a(n, "rgb").slice(-6).toUpperCase();
    requirePart(
      ["215B42", "000000", "1B2430"].includes(rgb) || a(n, "theme") === "1" || yes(a(n, "auto")),
      at,
      "Неподдерживаемый цвет фрагмента исходной строки.",
    );
  }
}
export function sharedStrings(parts: Parts, budget: Budget) {
  const result: string[] = [],
    path = "xl/sharedStrings.xml";
  if (!parts.has(path)) return result;
  let value = "";
  scan(parts, path, budget, {
    open(n, parent) {
      requirePart(n.uri === X && textTags.has(n.local), path, "Неподдерживаемый тип общей строки.");
      if (!parent) requirePart(n.local === "sst", path, "Нет таблицы общих строк.");
      if (n.local === "r") requirePart(parent === "si", path, "Неоднозначный текстовый фрагмент.");
      if (n.local === "rPr") requirePart(parent === "r", path, "Неверное оформление фрагмента.");
      checkRunStyle(n, parent, path);
      if (n.local === "si") {
        requirePart(parent === "sst", path, "Повреждена общая строка.");
        value = "";
        bound(result.length + 1, limits.cells, path);
      }
      if (n.local === "t") requirePart(parent === "si" || parent === "r", path, "Некорректный фрагмент текста.");
    },
    close(n, text) {
      if (n.local === "t") {
        value += decodeRun(text);
        bound(value.length, limits.text, path);
      }
      if (n.local === "si") result.push(value);
    },
  });
  return result;
}
export function styles(parts: Parts, budget: Budget) {
  const path = "xl/styles.xml",
    formats = new Map([
      ["0", "General"],
      ["49", "@"],
    ]);
  const xfs: { format: string; font: number; fill: number }[] = [];
  const fonts: string[] = [],
    fills: string[] = [];
  let inFonts = false,
    inFills = false;
  const small = new Set<number>();
  const safe = new Set(
    (
      "styleSheet numFmts numFmt fonts font name b i u family charset sz color scheme vertAlign strike " +
      "fills fill patternFill fgColor bgColor borders border left right top bottom diagonal vertical horizontal start end " +
      "cellStyleXfs xf alignment protection cellXfs cellStyles cellStyle colors indexedColors rgbColor tableStyles dxfs"
    ).split(" "),
  );
  scan(parts, path, budget, {
    open(n, parent) {
      requirePart(n.uri === X && safe.has(n.local), path, "Неподдерживаемый стиль книги.");
      if (!parent) requirePart(n.local === "styleSheet", path, "Нет таблицы стилей.");
      if (inFonts && n.local === "sz" && Number(a(n, "val")) < 5) small.add(fonts.length - 1);
      if (n.local === "numFmt") formats.set(a(n, "numFmtId"), a(n, "formatCode"));
      if (n.local === "fonts") inFonts = true;
      if (n.local === "fills") inFills = true;
      if (parent === "fonts" && n.local === "font") fonts.push("");
      if (parent === "fills" && n.local === "fill") fills.push("");
      const rgb = a(n, "rgb").slice(-6).toUpperCase();
      const theme = a(n, "theme"),
        index = a(n, "indexed");
      const color =
        rgb ||
        (theme === "0" || index === "1"
          ? "FFFFFF"
          : theme === "1" || index === "0"
            ? "000000"
            : theme
              ? "theme" + theme
              : index
                ? "index" + index
                : "");
      if (inFonts && n.local === "color") fonts[fonts.length - 1] = color;
      if (inFills && n.local === "fgColor") fills[fills.length - 1] = color;
      if (parent === "cellXfs" && n.local === "xf")
        xfs.push({
          format: a(n, "numFmtId") || "0",
          font: integer(a(n, "fontId") || "0", path),
          fill: integer(a(n, "fillId") || "0", path),
        });
    },
    close(n) {
      if (n.local === "fonts") inFonts = false;
      if (n.local === "fills") inFills = false;
    },
  });
  return xfs.map(
    (x) =>
      ["General", "@"].includes(formats.get(x.format) ?? "") &&
      x.font < fonts.length &&
      x.fill < fills.length &&
      !small.has(x.font) &&
      (fonts[x.font] || "000000") !== (fills[x.fill] || "FFFFFF"),
  );
}
type Value = string | number;
export interface Grid {
  name: string;
  values: Map<string, Value>;
  last: number;
  merges: Set<string>;
}
const sheetTags = new Set(
  (
    "worksheet sheetPr outlinePr pageSetUpPr tabColor dimension sheetViews sheetView pane selection sheetFormatPr " +
    "cols col sheetData row c v is r t mergeCells mergeCell printOptions pageMargins pageSetup headerFooter oddFooter oddHeader " +
    "evenFooter evenHeader firstFooter firstHeader drawing sheetProtection sheetCalcPr rowBreaks colBreaks brk " +
    runStyles
  ).split(" "),
);

export function grid(
  parts: Parts,
  sheet: Sheet,
  table: string[],
  style: boolean[],
  budget: Budget,
  drawing: Map<string, string>,
): Grid {
  const { name, path } = sheet,
    values = new Map<string, Value>(),
    seen = new Set<string>(),
    merges = new Set<string>();
  let row = 0,
    address = "",
    type = "",
    value = "",
    inline = "",
    hasValue = false,
    hasInline = false,
    formatOK = true,
    last = 0;
  const invalidType = () =>
    fail(
      name + "!" + address,
      "Введите исходную запись как текст. Число, дата Excel, формула или её кеш в этом поле недопустимы.",
    );
  const maxRow =
    name === "Измерения"
      ? 7 + 2 * limits.positions
      : name === "Условия"
        ? 71 + limits.temperatures
        : name === "_Архив"
          ? 4 + Math.ceil(limits.archiveBytes / limits.chunkBytes)
          : 100;
  scan(parts, path, budget, {
    open(n, parent) {
      if (n.uri === X && n.local === "f")
        fail(name + "!" + address, "Ячейка содержит формулу. Введите исходную запись как текст.");
      requirePart(n.uri === X && sheetTags.has(n.local), name, "Неподдерживаемый элемент листа: " + n.local);
      if (!parent) requirePart(n.local === "worksheet", name, "Нет корневого элемента листа.");
      if (n.local === "sheetData") requirePart(parent === "worksheet", name, "Неверная область ячеек.");
      if (n.local === "r") requirePart(parent === "is", name + "!" + address, "Неверный фрагмент строки.");
      if (n.local === "rPr") requirePart(parent === "r", name + "!" + address, "Неверное оформление фрагмента.");
      checkRunStyle(n, parent, name + "!" + address);
      if ((n.local === "row" && n.attributes.s) || (n.local === "col" && n.attributes.style))
        requirePart(
          style[integer(a(n, n.local === "row" ? "s" : "style"), name)],
          name,
          "Скрывающее оформление строки или колонки.",
        );
      if (n.local === "drawing")
        requirePart(name === "Инструкция" && drawing.has(related(n, "id")), name, "Посторонний рисунок.");
      if (n.local === "mergeCell") merges.add(a(n, "ref"));
      if (n.local === "sheetFormatPr") requirePart(!yes(a(n, "zeroHeight")), name, "Скрытые строки листа.");
      if (n.local === "row" || n.local === "col")
        requirePart(
          !yes(a(n, "hidden")) &&
            !yes(a(n, "collapsed")) &&
            !(n.attributes.ht && Number(a(n, "ht")) <= 0) &&
            !(n.attributes.width && Number(a(n, "width")) <= 0),
          name,
          "Скрытые строки или колонки.",
        );
      if (n.local === "row") {
        const next = integer(a(n, "r"), name);
        requirePart(parent === "sheetData" && next > row, name, "Повторяющиеся или неупорядоченные строки.");
        bound(next, maxRow, name);
        row = next;
      }
      if (n.local === "c") {
        address = a(n, "r");
        const match = /^([A-Z]{1,3})([1-9]\d*)$/.exec(address);
        requirePart(
          parent === "row" && match && Number(match[2]) === row && !seen.has(address),
          name + "!" + address,
          "Повтор или неверный адрес ячейки.",
        );
        bound(++budget.cells, limits.cells, name);
        seen.add(address);
        type = a(n, "t") || "n";
        value = "";
        inline = "";
        hasValue = false;
        hasInline = false;
        formatOK = style[integer(a(n, "s") || "0", name + "!" + address)] === true;
        if (!["s", "inlineStr", "n"].includes(type)) invalidType();
      }
      if (n.local === "v") {
        requirePart(parent === "c" && !hasValue && type !== "inlineStr", name + "!" + address, "Неоднозначное значение.");
        hasValue = true;
      }
      if (n.local === "is") {
        requirePart(
          parent === "c" && type === "inlineStr" && !hasInline,
          name + "!" + address,
          "Неоднозначная текстовая ячейка.",
        );
        hasInline = true;
      }
      if (n.local === "t")
        requirePart(hasInline && (parent === "is" || parent === "r"), name + "!" + address, "Некорректный фрагмент строки.");
    },
    close(n, text) {
      if (n.local === "v") value = text;
      if (n.local === "t") {
        inline += decodeRun(text);
        bound(inline.length, limits.text, name + "!" + address);
      }
      if (n.local !== "c") return;
      if (!hasValue && !hasInline) {
        requirePart(type === "n", name + "!" + address, "Отсутствует строковое значение.");
        return;
      }
      const at = name + "!" + address;
      let cell: Value;
      if (type === "s") {
        const index = integer(value, at);
        requirePart(index < table.length, at, "Индекс общей строки вне диапазона.");
        cell = table[index];
      } else if (type === "n") {
        if (
          !(name === "Измерения" && /^B\d+$/.test(address) && row >= 8 && row % 2 === 0) &&
          !(name === "_Архив" && (["B1", "B2"].includes(address) || (row >= 5 && /^[AB]/.test(address))))
        )
          invalidType();
        cell = integer(value, at);
      } else cell = inline;
      requirePart(formatOK, at, "Оформление скрывает значение или формат ячейки не поддерживается.");
      values.set(address, cell);
      last = row;
    },
  });
  return { name, values, last, merges };
}
