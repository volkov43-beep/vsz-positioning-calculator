import { fail } from "../../storage/validation";
import { bound, limits, workingSheets, metaSheet, archiveSheet } from "../schema";
import { attribute as a, DRAW, integer, PKG, R, related, scan, X, yes, type Budget, type Parts } from "./xml";
import { requirePart } from "./zip";

const office = "application/vnd.openxmlformats-officedocument.";
const sheetMime = office + "spreadsheetml.";
function mime(name: string) {
  if (name.endsWith(".rels")) return "application/vnd.openxmlformats-package.relationships+xml";
  if (name.endsWith(".png")) return "image/png";
  if (name === "docProps/core.xml") return "application/vnd.openxmlformats-package.core-properties+xml";
  if (name === "docProps/app.xml") return office + "extended-properties+xml";
  if (name.includes("/theme/")) return office + "theme+xml";
  if (name.includes("/drawings/")) return office + "drawing+xml";
  if (name.includes("/worksheets/")) return sheetMime + "worksheet+xml";
  return sheetMime + (name === "xl/workbook.xml" ? "sheet.main" : name.slice(3, -4)) + "+xml";
}
function manifest(parts: Parts, budget: Budget) {
  const defaults = new Map<string, string>(),
    overrides = new Map<string, string>();
  const path = "[Content_Types].xml";
  const optional = new Map([
    ["xml", "application/xml"],
    ["jpeg", "image/jpeg"],
    ["jpg", "image/jpeg"],
    ["fntdata", "application/x-fontdata"],
  ]);
  scan(parts, path, budget, {
    open(n, parent) {
      requirePart(n.uri === PKG + "content-types", path, "Неизвестное пространство имён.");
      if (!parent && n.local === "Types") return;
      const type = a(n, "ContentType");
      if (parent === "Types" && n.local === "Default") {
        const ext = a(n, "Extension");
        requirePart(
          !defaults.has(ext) &&
            (optional.get(ext) === type ||
              (ext === "xml" && type === mime("xl/workbook.xml")) ||
              (ext === "png" && type === "image/png") ||
              (ext === "rels" && type === mime("_rels/.rels"))),
          path,
          "Неизвестный тип частей.",
        );
        defaults.set(ext, type);
      } else {
        const uri = a(n, "PartName"),
          name = uri.slice(1);
        requirePart(
          parent === "Types" &&
            n.local === "Override" &&
            uri.startsWith("/") &&
            parts.has(name) &&
            !overrides.has(name) &&
            type === mime(name),
          path,
          "Неверный тип или адрес части.",
        );
        overrides.set(name, type);
      }
    },
  });
  for (const name of parts.keys())
    if (name !== path)
      requirePart(
        (overrides.get(name) ?? defaults.get(name.split(".").pop()!)) === mime(name),
        name,
        "Отсутствует правильный тип содержимого.",
      );
}

const rootRels = "_rels/.rels",
  bookRels = "xl/_rels/workbook.xml.rels";
const drawingRels = "xl/worksheets/_rels/sheet1.xml.rels",
  imageRels = "xl/drawings/_rels/drawing1.xml.rels";
function relationships(parts: Parts, budget: Budget, path: string, base: string, allowed: Record<string, RegExp>) {
  const targets = new Map<string, string>(),
    used = new Set<string>();
  scan(parts, path, budget, {
    open(n, parent) {
      requirePart(n.uri === PKG + "relationships", path, "Неверное пространство отношений.");
      if (n.local === "Relationships" && !parent) return;
      const id = a(n, "Id"),
        type = a(n, "Type"),
        raw = a(n, "Target");
      requirePart(
        parent === "Relationships" &&
          n.local === "Relationship" &&
          id &&
          !targets.has(id) &&
          ["", "Internal"].includes(a(n, "TargetMode")) &&
          /^\/?[\w./-]+$/.test(raw),
        path,
        "Неоднозначное или внешнее отношение.",
      );
      const segments = raw.startsWith("/") ? [] : base.split("/").filter(Boolean);
      for (const part of raw.replace(/^\//, "").split("/")) {
        if (part === "..") requirePart(segments.pop(), path, "Цель вне книги.");
        else {
          requirePart(part && part !== ".", path, "Некорректный адрес цели.");
          segments.push(part);
        }
      }
      const target = segments.join("/");
      requirePart(
        Object.hasOwn(allowed, type) && allowed[type].test(target) && parts.has(target) && !used.has(target),
        path,
        "Неподдерживаемая связь или отсутствующая часть.",
      );
      targets.set(id, target);
      used.add(target);
    },
  });
  return targets;
}
export interface Sheet {
  name: string;
  path: string;
}
export function packageSheets(parts: Parts, budget: Budget) {
  manifest(parts, budget);
  const root = relationships(parts, budget, rootRels, "", {
    [R + "/officeDocument"]: /^xl\/workbook\.xml$/,
    [R + "/extended-properties"]: /^docProps\/app\.xml$/,
    [PKG + "relationships/metadata/core-properties"]: /^docProps\/core\.xml$/,
  });
  const links = relationships(parts, budget, bookRels, "xl", {
    [R + "/worksheet"]: /^xl\/worksheets\/sheet[1-6]\.xml$/,
    [R + "/styles"]: /^xl\/styles\.xml$/,
    [R + "/theme"]: /^xl\/theme\/theme1\.xml$/,
    [R + "/sharedStrings"]: /^xl\/sharedStrings\.xml$/,
  });
  const drawing = relationships(parts, budget, drawingRels, "xl/worksheets", {
    [R + "/drawing"]: /^xl\/drawings\/drawing1\.xml$/,
  });
  const image = relationships(parts, budget, imageRels, "xl/drawings", { [R + "/image"]: /^xl\/media\/image1?\.png$/ });
  const reachable = new Set([
    "[Content_Types].xml",
    rootRels,
    bookRels,
    drawingRels,
    imageRels,
    ...root.values(),
    ...links.values(),
    ...drawing.values(),
    ...image.values(),
  ]);
  requirePart(
    [...root.values()].includes("xl/workbook.xml") &&
      drawing.size === 1 &&
      image.size === 1 &&
      [...parts.keys()].every((path) => reachable.has(path)),
    "Книга",
    "Недоступная или лишняя часть.",
  );
  const sheets: Sheet[] = [],
    names = [...workingSheets, metaSheet, archiveSheet];
  const used = new Set<string>(),
    ids = new Set<number>();
  const drawingTags = new Set(
    (
      "wsDr oneCellAnchor twoCellAnchor from to col colOff row rowOff ext pic nvPicPr cNvPr cNvPicPr " +
      "picLocks blipFill blip stretch fillRect spPr prstGeom avLst clientData ln noFill off xfrm"
    ).split(" "),
  );
  const themeTags = new Set(
    (
      "theme themeElements clrScheme dk1 dk2 lt1 lt2 accent1 accent2 accent3 accent4 accent5 accent6 " +
      "hlink folHlink srgbClr sysClr fontScheme majorFont minorFont latin ea cs font fmtScheme fillStyleLst solidFill schemeClr " +
      "gradFill gsLst gs lin tileRect tint shade satMod lumMod lumOff alpha lnStyleLst ln prstDash effectStyleLst effectStyle " +
      "effectLst outerShdw bgFillStyleLst objectDefaults extraClrSchemeLst path fillToRect"
    ).split(" "),
  );
  const workbookTags = new Set(
    "workbook fileVersion workbookPr workbookProtection bookViews workbookView sheets sheet definedNames definedName calcPr extLst ext".split(
      " ",
    ),
  );
  scan(parts, "xl/workbook.xml", budget, {
    open(n, parent) {
      if (!parent) requirePart(n.uri === X && n.local === "workbook", "Книга", "Неверный корневой элемент.");
      if (n.uri === "http://schemas.libreoffice.org/" && n.local === "extCalcPr" && parent === "ext") return;
      requirePart(n.uri === X && workbookTags.has(n.local), "Книга", "Неподдерживаемый элемент книги.");
      if (n.local === "sheet") {
        const i = sheets.length,
          name = a(n, "name"),
          path = links.get(related(n, "id"));
        bound(i + 1, limits.sheets, "Книга");
        const id = integer(a(n, "sheetId"), name),
          state = a(n, "state") || "visible";
        requirePart(
          parent === "sheets" &&
            name === names[i] &&
            path &&
            path.startsWith("xl/worksheets/") &&
            !used.has(path) &&
            id > 0 &&
            !ids.has(id) &&
            (i < 4 ? state === "visible" : ["hidden", "veryHidden"].includes(state)),
          name,
          "Проверьте состав, порядок и видимость листов.",
        );
        sheets.push({ name, path });
        used.add(path);
        ids.add(id);
      }
    },
    close(n, text) {
      if (n.local !== "definedName") return;
      const i = integer(a(n, "localSheetId"), "Область печати");
      const match = /^(?:'([^']+)'|([^'!]+))!(\$(?:[A-M]\$)?[1-9]\d*:\$(?:[A-M]\$)?[1-9]\d*)$/.exec(text);
      requirePart(
        ["_xlnm.Print_Area", "_xlnm.Print_Titles"].includes(a(n, "name")) &&
          match &&
          (match[1] ?? match[2]) === workingSheets[i] &&
          !yes(a(n, "function")) &&
          !yes(a(n, "vbProcedure")),
        "Книга",
        "Недопустимое выражение в именованном диапазоне.",
      );
    },
  });
  requirePart(
    sheets.length >= 5 && [...links.values()].filter((p) => p.startsWith("xl/worksheets/")).length === sheets.length,
    "Книга",
    "Отсутствуют рабочие листы.",
  );
  for (const path of parts.keys()) {
    if (!(path.startsWith("docProps/") || path === "xl/theme/theme1.xml" || path === "xl/drawings/drawing1.xml")) continue;
    scan(parts, path, budget, {
      open(n) {
        if (path.startsWith("docProps/")) {
          requirePart(
            [
              PKG + "metadata/core-properties",
              "http://purl.org/dc/elements/1.1/",
              "http://purl.org/dc/terms/",
              "http://schemas.openxmlformats.org/officeDocument/2006/extended-properties",
              "http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes",
            ].includes(n.uri),
            path,
            "Неподдерживаемые метаданные.",
          );
        } else {
          const graphic = path === "xl/drawings/drawing1.xml";
          requirePart(
            (n.uri === DRAW + "main" || (graphic && n.uri === DRAW + "spreadsheetDrawing")) &&
              (graphic ? drawingTags : themeTags).has(n.local),
            path,
            "Неподдерживаемая графика или тема.",
          );
        }
        for (const attr of Object.values(n.attributes))
          if (attr.uri === R)
            requirePart(
              path === "xl/drawings/drawing1.xml" && n.local === "blip" && attr.local === "embed" && image.has(attr.value),
              path,
              "Внешнее или неизвестное изображение.",
            );
      },
    });
  }
  return { sheets, drawing, imagePath: [...image.values()][0] };
}
export async function checkLogo(parts: Parts, path: string) {
  const digest = await crypto.subtle.digest("SHA-256", parts.get(path)!);
  if (
    Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, "0")).join("") !==
    "f3763a5d0c274bee618b2b4e22ba63232f6ec89534e99a731e76b1e11b9f8ed0"
  )
    fail(path, "Изображение не совпадает с заводским знаком утверждённой формы.");
}
