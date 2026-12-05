"""Exercise disposable copies of the actual workbooks. No cases write to the template directory."""
import base64
import copy
import hashlib
import json
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
from lxml import etree as ET
from package import XQ, build, get_cell, write, xml
from read_controls import MASTER, read_book, require


def archive_from(data, size):
    chunks = []
    for start in range(0, len(data), size):
        part = data[start:start + size]
        chunks.append({"index": len(chunks) + 1, "bytes": len(part), "data": base64.b64encode(part).decode()})
    return {"bytes": len(data), "count": len(chunks), "digest": hashlib.sha256(data).hexdigest(), "chunks": chunks}


def run(model_dir, books):
    schema = json.loads((model_dir / "schema.json").read_text())
    with ZipFile(MASTER) as z:
        master = {name: z.read(name) for name in z.namelist()}
    parts = {}
    with ZipFile(books / "VSZ_T06_с_историей.xlsx") as z:
        parts = {name: z.read(name) for name in z.namelist()}
    work = model_dir / "edits"
    work.mkdir(exist_ok=True)
    cases = []

    def check(name, expected, group=None, physical=False, error=None, data=None, **evidence):
        path = work / (name + ".xlsx")
        if data is not None:
            with ZipFile(path, "w", ZIP_DEFLATED) as z:
                for k, v in data.items():
                    z.writestr(k, v)
        try:
            dto = read_book(path, schema)
        except ValueError as exc:
            if error is None or error not in str(exc):
                raise
            cases.append({"name": name, "readerRefusal": str(exc)})
            return
        require(error is None, name + " должен был дать отказ независимого читателя")
        (work / (name + ".json")).write_text(json.dumps(dto, ensure_ascii=False))
        cases.append(dict(name=name, state=expected, group=group, physical=physical, **evidence))

    def changed_part(index, edit):
        key = f"xl/worksheets/sheet{index}.xml"
        root = ET.fromstring(parts[key])
        edit(root)
        return {**parts, key: xml(root)}

    for name, sheet, column, row, value, group, physical in [
        ("coordinate", 3, "C", 12, "500.00001", "Координаты", True),
        ("observation", 3, "M", 16, "−0,00100", "Наблюдения", False),
        ("unit", 3, "D", 9, "мм", "Единицы наблюдений", True),
        ("title", 2, "C", 6, "Повторное испытание", "Название", False),
        ("date", 2, "C", 7, "2024-02-29", "Дата", False),
        ("machine", 2, "C", 8, "Учебная модель Б", "Модель станка", True),
        ("serial", 2, "C", 9, "000017", "Номера оборудования", True),
        ("inventory", 2, "C", 10, "000021", "Номера оборудования", True),
        ("axis", 2, "C", 14, "Y", "Ось", True),
        ("frame", 2, "C", 20, "Другая база", "Система отсчёта", True),
        ("positive", 2, "C", 21, "Влево", "Направление и знак", True),
    ]:
        check(name, "changed", group, physical, data=changed_part(sheet, lambda root: write(root, column, row, value)))

    def reorder(sheet):
        data = sheet.find(XQ + "sheetData")
        for n in (8, 9, 10, 11):
            row = data.find(f"{XQ}row[@r='{n}']")
            new = str(n + (2 if n < 10 else -2))
            # Swap addresses and re-sort at the end, just as a row move does in a spreadsheet.
            row.set("new", new)
        for row in data:
            if "new" in row.attrib:
                n = row.attrib.pop("new")
                row.set("r", n)
                for cell in row:
                    cell.set("r", cell.get("r").rstrip("0123456789") + n)
        data[:] = sorted(data, key=lambda item: int(item.get("r")))
    check("row-order", "changed", "Порядок позиций", True, data=changed_part(3, reorder))

    def formula(sheet):
        cell = get_cell(sheet, "D", 8)
        for child in list(cell):
            cell.remove(child)
        cell.attrib.pop("t", None)
        ET.SubElement(cell, XQ + "f").text = "1+1"
        ET.SubElement(cell, XQ + "v").text = "2"
    check("formula-cache", None, error="Измерения!D8", data=changed_part(3, formula))
    check("numeric-paste", None, error="Измерения!D8", data=changed_part(3, lambda s: write(s, "D", 8, 40)))
    check("outside-form", None, error="Испытание!D8", data=changed_part(2, lambda s: write(s, "D", 8, "Примечание")))
    check("missing-header", None, error="Измерения!D7", data=changed_part(3, lambda s: write(s, "D", 7, None)))
    check("removed-archive", None, error="типы частей", data={k: v for k, v in parts.items() if k != "xl/worksheets/sheet6.xml"})
    check("oversize-string", "rejected", data=changed_part(3, lambda s: write(s, "D", 8, "0" * 4097)))
    check("future-version", "rejected", data=changed_part(5, lambda s: write(s, "B", 2, "9.0")))
    check("outer-hash", "rejected", data=changed_part(6, lambda s: write(s, "B", 3, "0" * 64)))
    check("chunk-order", "rejected", data=changed_part(6, lambda s: write(s, "A", 5, 2)))
    def omit(sheet):
        data = sheet.find(XQ + "sheetData")
        data.remove(data[-1])
    check("missing-fragment", "rejected", data=changed_part(6, omit))

    full = json.loads((model_dir / "VSZ_T06_с_историей.json").read_text())
    for label, fixture in [("inner-hash", "changed-raw-old-hash"), ("forged-result", "altered-result-rehashed")]:
        dto = copy.deepcopy(full)
        data = Path("docs/meeting-04/exchange-examples/negative/" + fixture + ".vsz-trial.json").read_bytes()
        dto["archive"] = archive_from(data, schema["limits"]["chunkBytes"])
        dto["visible"]["fields"]["title"] = "Также изменён видимый заголовок"
        build(master, schema, dto, work / (label + ".xlsx"))
        check(label, "rejected")

    name = "exact-text"
    dto = json.loads((model_dir / "VSZ_Шаблон_испытания.json").read_text())
    samples = ["0", "-0", "−0,00100", "40.000", "0,00001", "1e-12", "abc", "1e-", " ", "",
               None, "0." + "0" * 4093 + "1", "=1+1", "+1", "-1", "@текст", "_x000D_", "A\rB", "«»", "\\строка"]
    dto["visible"]["fields"].update(date="2024-02-29", serial="000017", inventory="000001")
    for i in range(2):
        dto["visible"]["rows"].append(dict(ordinal=i+1, target=["0", "40.000"][i], values=samples[10*i:10*i+10],
                                           units=["мм", "мкм"] * 5))
    build(master, schema, dto, work / (name + ".xlsx"))
    actual = read_book(work / (name + ".xlsx"), schema)
    require(actual == dto, "Потеря написания, даты, единицы или номера в физическом файле")
    check(name, "template", expectedRows=dto["visible"]["rows"])

    # Identical source text in the two physical string representations.
    row = dict(ordinal=1, target="001.00", units=["мм", "мкм"] * 5,
               values=["_x0031_", "_x000D_", "A\rB", "_x005F_", "_x00aF_", "_xFFFF_",
                       "_x0020_", "A_x0031__x000D_B", "x005F_", "_x005F_x0031_"])
    dto["visible"]["rows"] = [row]
    inline_file = work / "literal-inline.xlsx"
    build(master, schema, dto, inline_file)
    check("literal-inline", "template", expectedRows=[row])
    with ZipFile(inline_file) as z:
        shared_parts = {name: z.read(name) for name in z.namelist()}
    matrix_part = "xl/worksheets/sheet3.xml"
    shared_part = "xl/sharedStrings.xml"
    matrix = ET.fromstring(shared_parts[matrix_part])
    strings = ET.fromstring(shared_parts[shared_part])
    for col in "DEFGHIJKLM":
        cell = get_cell(matrix, col, 8)
        require(cell.get("t") == "inlineStr", "Ожидалась inlineStr в " + col + "8")
        item = cell.find(XQ + "is")
        item.tag = XQ + "si"
        index = len(strings)
        strings.append(item)
        cell.set("t", "s")
        ET.SubElement(cell, XQ + "v").text = str(index)
    shared_parts.update({matrix_part: xml(matrix), shared_part: xml(strings)})
    check("literal-shared", "template", data=shared_parts, expectedRows=[row])

    # Former writer profile and plain manual input: compare a literal space
    # escape with a real ASCII space after the first native Calc save.
    with ZipFile(inline_file) as z:
        plain_parts = {name: z.read(name) for name in z.namelist()}
    matrix = ET.fromstring(plain_parts[matrix_part])
    write(matrix, "J", 8, "_x0020_")
    write(matrix, "M", 8, " ")
    plain_row = copy.deepcopy(row)
    plain_row["values"][9] = " "
    check("plain-calc-space", "template", data=plain_parts | {matrix_part: xml(matrix)}, expectedRows=[plain_row])

    # Exercise all four hex digits without creating 65,536 individual test files.
    chunks = ["|".join(f"_x{code:04X}_" for code in range(start, start + 64)) for start in range(0, 65536, 64)]
    rows = []
    for start in range(0, len(chunks), 10):
        values = chunks[start:start + 10]
        rows.append(dict(ordinal=len(rows) + 1, target=str(start), units=["мм"] * 10,
                         values=values + [None] * (10 - len(values))))
    dto["visible"]["rows"] = rows
    build(master, schema, dto, work / "all-escape-codes.xlsx")
    check("all-escape-codes", "template", expectedRows=rows)

    control = json.loads((model_dir / "temperature-control.json").read_text())
    def temperature_edit(name, addresses, edit):
        dto = copy.deepcopy(control)
        edit(dto["visible"]["temperatures"])
        build(master, schema, dto, work / (name + ".xlsx"))
        check(name, "changed", "Температурные точки", addresses=["Условия!" + a for a in addresses])

    def two_fields(points):
        points[0]["start"] = "20.010"
        points[1]["end"] = "22.125"

    temperature_edit("temperature-end", ["D72"], lambda points: points[0].update(end="20.025"))
    temperature_edit("temperature-two-fields", ["C72", "D73"], two_fields)
    temperature_edit("temperature-add", ["B74", "D74"],
                     lambda points: points.append(dict(location="Кожух", start=None, end="22.875")))
    temperature_edit("temperature-remove", ["B73", "C73", "D73"], lambda points: points.pop())
    (work / "cases.json").write_text(json.dumps(cases, ensure_ascii=False))
    print(len(cases), "вариантов XLSX")


if __name__ == "__main__":
    run(Path(sys.argv[1]), Path(sys.argv[2]))
