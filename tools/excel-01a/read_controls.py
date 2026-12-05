"""Independent fixture reader for the published writer profile. Not a general upload endpoint."""
import argparse
import hashlib
import json
import posixpath
import re
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile
from lxml import etree as ET
from openpyxl import load_workbook
from openpyxl.reader.excel import ExcelReader
from openpyxl.xml.constants import SHARED_STRINGS

WORK = ("Инструкция", "Испытание", "Измерения", "Условия")
X = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
MASTER = Path(__file__).resolve().parents[2] / "docs/excel-01a/templates/VSZ_Шаблон_испытания.xlsx"
RELS = {
    "_rels/.rels": {"officeDocument": {"xl/workbook.xml"}},
    "xl/_rels/workbook.xml.rels": {"worksheet": {f"xl/worksheets/sheet{i}.xml" for i in range(1, 7)},
        "styles": {"xl/styles.xml"}, "theme": {"xl/theme/theme1.xml"}, "sharedStrings": {"xl/sharedStrings.xml"}},
    "xl/worksheets/_rels/sheet1.xml.rels": {"drawing": {"xl/drawings/drawing1.xml"}},
    "xl/drawings/_rels/drawing1.xml.rels": {"image": {"xl/media/image.png"}},
}


def require(test, message):
    if not test:
        raise ValueError(message)


def package_check(data, limits, master):
    require(len(data) <= limits["fileBytes"] and data[:4] == b"PK\x03\x04", "Размер или сигнатура XLSX")
    with ZipFile(BytesIO(data)) as z, ZipFile(master) as reference:
        info = z.infolist()
        require(len(info) <= limits["entries"], "Слишком много частей")
        names = set(z.namelist())
        required = set(reference.namelist())
        require(len(names) == len(info) and required <= names <= required | {"xl/worksheets/sheet6.xml"},
                "Повторяющаяся, отсутствующая или неподдерживаемая часть")
        require(sum(i.file_size for i in info) <= limits["inflatedBytes"], "Общий объём частей")
        elements = cells = inflated = 0
        # These inert layout/illustration parts are fixed in this generator profile.
        fixed = {"xl/styles.xml", "xl/theme/theme1.xml", "xl/drawings/drawing1.xml", "xl/media/image.png"}
        xml_views = set()
        for entry in info:
            name = entry.filename
            require(entry.compress_type in (ZIP_DEFLATED, ZIP_STORED) and not entry.flag_bits & 1, name)
            require(entry.file_size <= limits["partBytes"], name + " превышает размер части")
            with z.open(entry) as stream:
                raw = stream.read(limits["partBytes"] + 1)
            inflated += len(raw)
            require(len(raw) == entry.file_size and inflated <= limits["inflatedBytes"], name)
            if name in fixed:
                require(raw == reference.read(name), "Изменилась фирменная графика или оформление " + name)
            if name.endswith(".png"):
                continue
            parser = ET.XMLPullParser(events=("start", "end"), resolve_entities=False, load_dtd=False,
                                      no_network=True, recover=False, huge_tree=False)
            level = 0
            addresses = set()
            row_numbers = set()
            allowed_merges = set()
            if name.startswith("xl/worksheets/sheet") and name in required:
                ref = ET.fromstring(reference.read(name))
                allowed_merges = {m.get("ref") for m in ref.iter(X + "mergeCell")}
            for start in range(0, len(raw), 16384):
                parser.feed(raw[start:start + 16384])
                for event, node in parser.read_events():
                    if event == "end":
                        level -= 1
                        continue
                    level += 1
                    elements += 1
                    require(level <= limits["depth"] and elements <= limits["elements"], "Предел XML")
                    local = ET.QName(node).localname
                    if node.tag == X + "mergeCell":
                        require(node.get("ref") in allowed_merges, "Неподдерживаемое объединение ячеек")
                    if node.tag == X + "row":
                        n = node.get("r", "")
                        require(re.fullmatch(r"[1-9][0-9]{0,3}", n) and n not in row_numbers
                                and int(n) <= 2 * limits["positions"] + 7, "Структура строки " + name)
                        row_numbers.add(n)
                    if node.tag == X + "c":
                        address = node.get("r", "")
                        require(re.fullmatch(r"[A-M]([1-9][0-9]{0,3})", address) and address not in addresses, name + "!" + address)
                        require(node.getparent().tag == X + "row" and address[1:] == node.getparent().get("r"), "Адрес ячейки " + address)
                        require(node.get("t", "n") in {"n", "s", "inlineStr"}, "Недопустимый тип " + name + "!" + address)
                        addresses.add(address)
                        cells += 1
                        require(cells <= limits["cells"], "Предел числа ячеек")
                    if local == "f":
                        part = re.fullmatch(r"xl/worksheets/sheet([1-4])\.xml", name)
                        sheet = WORK[int(part[1]) - 1] if part else name
                        raise ValueError(sheet + "!" + str(node.getparent().get("r")) + " содержит формулу")
                    require(local not in {"hyperlink", "oleObject", "control", "externalReference", "legacyDrawing",
                        "extLst", "dataValidation", "conditionalFormatting", "webPublishItem", "AlternateContent"},
                        name + " содержит неподдерживаемый объект")
                    if local in {"row", "col"}:
                        require(node.get("hidden", "0") in {"0", "false"}, "Скрытые исходные ячейки")
            root = parser.close()
            require(not root.getroottree().docinfo.doctype, name + " содержит DTD")
            if name.endswith(".rels"):
                used_ids = set()
                for rel in root:
                    kind = rel.get("Type", "").removeprefix(R)
                    target = rel.get("Target", "")
                    parent = posixpath.dirname(name.split("_rels/")[0].rstrip("/") + "/owner")
                    resolved = target.lstrip("/") if target.startswith("/") else posixpath.join(parent, target).lstrip("/")
                    require(rel.get("TargetMode", "Internal") == "Internal" and resolved in RELS[name].get(kind, set())
                            and resolved in names and rel.get("Id") not in used_ids, "Недопустимая связь " + name)
                    used_ids.add(rel.get("Id"))
                    if kind == "worksheet":
                        require(resolved not in xml_views, "Несколько ссылок на один лист")
                        xml_views.add(resolved)
            if name == "[Content_Types].xml":
                expected = ET.fromstring(reference.read(name))
                base = {tuple(sorted(el.attrib.items())) for el in expected}
                extra = tuple(sorted({"PartName": "/xl/worksheets/sheet6.xml", "ContentType":
                                      "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"}.items()))
                types = {tuple(sorted(el.attrib.items())) for el in root}
                require(len(root) == len(types) and types == (base | {extra} if "xl/worksheets/sheet6.xml" in names else base), "Неизвестные типы частей")
            if name == "xl/workbook.xml":
                for defined in root.iter(X + "definedName"):
                    require(defined.get("name") in {"_xlnm.Print_Area", "_xlnm.Print_Titles"}
                            and re.fullmatch(r"'(Инструкция|Испытание|Измерения|Условия)'!\$(?:[A-M]\$)?[1-9][0-9]*:\$(?:[A-M]\$)?[1-9][0-9]*", defined.text or ""), "Постороннее имя или выражение")
        require(len(xml_views) in (5, 6), "Число листов")


def xml_text(item, calc_saved):
    # Each <t> is an ST_Xstring. Decode it once, before joining formatting runs.
    def decode(match):
        # The verified Calc exporter writes actual spaces as XML whitespace but
        # can emit a plain literal _x0020_ without protecting the underscore.
        if calc_saved and match[0].lower() == "_x0020_":
            return match[0]
        return chr(int(match[1], 16))

    nodes = item.findall(X + "t") + item.findall(X + "r/" + X + "t")
    return "".join(re.sub(r"_[xX]([0-9a-fA-F]{4})_", decode, t.text or "") for t in nodes)


def string_cells(source, reader, calc_saved):
    # openpyxl 3.1.5 strips even plain 'x005F_' from shared strings and joins
    # inline runs. Use its workbook relationships and types, but the original XML for text.
    cells, shared = {}, []
    with ZipFile(source) as archive:
        part = reader.package.find(SHARED_STRINGS)
        if part is not None:
            with archive.open(part.PartName.lstrip("/")) as stream:
                for _, item in ET.iterparse(stream, tag=X + "si", resolve_entities=False, load_dtd=False):
                    shared.append(xml_text(item, calc_saved))
                    item.clear()
        for sheet, rel in reader.parser.find_sheets():
            with archive.open(rel.target) as stream:
                for _, cell in ET.iterparse(stream, tag=X + "c", resolve_entities=False, load_dtd=False):
                    key = (sheet.name, cell.get("r"))
                    if cell.get("t") == "inlineStr":
                        item = cell.find(X + "is")
                        if item is not None:
                            cells[key] = xml_text(item, calc_saved)
                    elif cell.get("t") == "s":
                        index = int(cell.findtext(X + "v"))
                        require(0 <= index < len(shared), "!".join(key) + " — индекс общей строки")
                        cells[key] = shared[index]
                    cell.clear()
    return cells


def source_value(value):
    if value == "«»":
        return ""
    if isinstance(value, str) and (value == "\\«»" or value.startswith("\\\\")):
        return value[1:]
    return value


def read_book(path, schema, master=MASTER):
    require(path.suffix.lower() == ".xlsx" and path.stat().st_size <= schema["limits"]["fileBytes"], "Размер или тип файла")
    data = path.read_bytes()
    package_check(data, schema["limits"], master)
    return project_workbook(BytesIO(data), schema, master)


def project_workbook(source, schema, master=MASTER, *, calc_saved=False):
    reader = ExcelReader(source, data_only=False, keep_links=False)
    reader.read()
    wb = reader.wb
    strings = string_cells(source, reader, calc_saved)

    def cell_value(cell):
        return strings.get((cell.parent.title, cell.coordinate), cell.value)

    def literal(cell):
        if cell.value is None and cell.data_type in ("n", "inlineStr"):
            return None
        key = (cell.parent.title, cell.coordinate)
        require(cell.data_type in {"s", "inlineStr"} and key in strings,
                "!".join(key) + " — введите исходную запись как текст")
        return strings[key]

    def source_text(cell):
        return source_value(literal(cell))

    layout = load_workbook(master, data_only=False)
    sheets = wb.sheetnames
    require(sheets[:5] == [*WORK, "_ВСЗ"] and len(sheets) <= 6, "Структура книги")
    meta = wb["_ВСЗ"]
    require([cell_value(meta[f"A{n}"]) for n in (1, 2, 3)] == ["format", "version", "kind"], "Структура _ВСЗ")
    require(all(c.value is None or (c.row <= 3 and c.column <= 2) for row in meta.iter_rows() for c in row),
            "Дополнительная запись на листе _ВСЗ")
    kind = literal(meta["B3"])
    require(kind in {"template", "sources", "history"} and sheets[5:] == ([] if kind == "template" else ["_Архив"]), "Состав архива")
    for i, sheet in enumerate(wb):
        require((sheet.sheet_state == "visible" if i < 4 else sheet.sheet_state in {"veryHidden", "hidden"}), sheet.title + " — видимость")
    fields = {}
    editable = {sheet: set() for sheet in WORK}
    editable["Инструкция"].add("C5")
    for field in schema["fields"]:
        at = "C" + str(field["row"])
        editable[field["sheet"]].add(at)
        fields[field["key"]] = source_text(wb[field["sheet"]][at])
    matrix = wb["Измерения"]
    start = schema["matrixStart"]
    require(matrix.max_row < start + 2 * schema["limits"]["positions"], "Измерения — число позиций")
    rows = []
    for n in range(start, matrix.max_row + 1, 2):
        ordinal = matrix[f"B{n}"].value
        require(type(ordinal) is int and cell_value(matrix[f"C{n + 1}"]) == "Единица", f"Измерения!B{n} — неполная пара строк")
        rows.append({"ordinal": ordinal, "target": source_text(matrix[f"C{n}"]),
                     "values": [source_text(matrix[c + str(n)]) for c in "DEFGHIJKLM"],
                     "units": [literal(matrix[c + str(n + 1)]) for c in "DEFGHIJKLM"]})
        editable["Измерения"].update(c + str(n) for c in "BCDEFGHIJKLM")
        editable["Измерения"].update(c + str(n + 1) for c in "CDEFGHIJKLM")
    placeholder = {"ordinal": 1, "target": None, "values": [None] * 10, "units": ["мкм"] * 10}
    if kind == "template" and rows == [placeholder]:
        rows = []
    cond = wb["Условия"]
    tstart = schema["temperatureStart"]
    require(cond.max_row < tstart + schema["limits"]["temperatures"], "Условия — число точек")
    temps = []
    for n in range(tstart, cond.max_row + 1):
        point = dict(zip(("location", "start", "end"), (source_text(cond[c + str(n)]) for c in "BCD")))
        if any(v is not None for v in point.values()):
            temps.append(point)
        else:
            require(n == cond.max_row, "Пустая промежуточная температурная строка")
        editable["Условия"].update(c + str(n) for c in "BCD")
    # Detect deleted headers, changed legends, data in margins and extra cells which a projection might ignore.
    for name in WORK:
        static = layout[name]
        for row in static.iter_rows():
            for c in row:
                if c.coordinate not in editable[name] and c.value is not None:
                    if name == "Измерения" and c.row >= start:
                        continue
                    require(cell_value(wb[name][c.coordinate]) == c.value, name + "!" + c.coordinate + " — изменена подпись")
        for row in wb[name].iter_rows():
            for c in row:
                if c.value is not None and c.coordinate not in editable[name]:
                    require(cell_value(c) == static[c.coordinate].value, name + "!" + c.coordinate + " — неизвестное поле")

    archive = None
    if kind != "template":
        s = wb["_Архив"]
        require([cell_value(s[f"A{n}"]) for n in (1, 2, 3)] == ["bytes", "count", "digest"] and s.max_column == 3, "_Архив — заголовки")
        require(all(c.value is None or (c.row <= 3 and c.column <= 2) or c.row >= 5 for row in s.iter_rows() for c in row),
                "Дополнительная запись в заголовке _Архив")
        archive = {"bytes": s["B1"].value, "count": s["B2"].value, "digest": literal(s["B3"]),
                   "chunks": [{"index": s[f"A{n}"].value, "bytes": s[f"B{n}"].value, "data": literal(s[f"C{n}"])}
                              for n in range(5, s.max_row + 1)]}
    return {"format": literal(meta["B1"]), "version": literal(meta["B2"]), "kind": kind, "sheets": sheets,
            "caption": literal(wb["Инструкция"]["C5"]), "archive": archive,
            "visible": {"fields": fields, "rows": rows, "temperatures": temps}}


def check_authored_layout(path, schema):
    from PIL import Image, ImageChops
    with ZipFile(path) as z:
        expected = Image.open(MASTER.parents[3] / "src/web/assets/vsz-round.webp").convert("RGBA")
        logo = Image.open(BytesIO(z.read("xl/media/image.png"))).convert("RGBA")
        require(expected.size == logo.size and not any(c.getbbox() for c in ImageChops.difference(expected, logo).split()), "Пиксели логотипа")
    w = load_workbook(path)
    matrix = w["Измерения"]
    require(matrix.freeze_panes == "D8" and matrix.page_setup.orientation == "landscape" and matrix.print_title_rows == "$1:$7", "Заголовки/печать матрицы")
    for sheet in (matrix, w["Условия"]):
        setup = sheet.page_setup
        require(not sheet.print_area and setup.paperSize == 9 and setup.fitToWidth == 1 and setup.fitToHeight == 0
                and sheet.sheet_properties.pageSetUpPr.fitToPage, sheet.title + " — автоматическая область печати A4")
    for f in schema["fields"]:
        c = w[f["sheet"]]["C" + str(f["row"])]
        require(c.number_format == "@" and c.fill.fgColor.rgb == "FFF0F8F3", "Текстовый формат/цвет " + c.coordinate)
    for row in matrix.iter_rows(min_row=schema["matrixStart"], min_col=4, max_col=13):
        for c in row:
            require(c.number_format == "@" and c.fill.fgColor.rgb == "FFF0F8F3", "Поле измерения " + c.coordinate)
    for sheet in w:
        for row in sheet.iter_rows():
            for cell in row:
                require(cell.data_type != "f" and not getattr(cell, "hyperlink", None), "Активная ячейка " + sheet.title + "!" + cell.coordinate)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model_dir", type=Path)
    parser.add_argument("books", type=Path)
    args = parser.parse_args()
    definition = json.loads((args.model_dir / "schema.json").read_text())
    for name in definition["books"]:
        path = args.books / (name + ".xlsx")
        check_authored_layout(path, definition)
        result = read_book(path, definition)
        (args.model_dir / (name + ".read.json")).write_text(json.dumps(result, ensure_ascii=False))
        print(path.name, path.stat().st_size, hashlib.sha256(path.read_bytes()).hexdigest())
