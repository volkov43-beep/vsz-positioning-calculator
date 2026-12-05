"""Populate the approved XLSX layout with the TS projection. Writes only text, counts and a local logo."""
import argparse
import copy
import json
import re
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
from lxml import etree as ET

X = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
P = "http://schemas.openxmlformats.org/package/2006/relationships"
CT = "http://schemas.openxmlformats.org/package/2006/content-types"
SPACE = "{http://www.w3.org/XML/1998/namespace}space"
XQ = "{" + X + "}"
ESCAPE_START = re.compile(r"_(?=[xX][0-9a-fA-F]{4}_)")
# Calc can write a bare space escape or collapse two tokens sharing an underscore.
CALC_AMBIGUOUS = re.compile(r"_[xX](?:0020_|[0-9a-fA-F]{4}_[xX][0-9a-fA-F]{4}_)")


def element(tag, **attrs):
    return ET.Element(XQ + tag, **attrs)


def xml(node):
    return ET.tostring(node, encoding="UTF-8", xml_declaration=True)


def get_cell(sheet, column, number):
    data = sheet.find(XQ + "sheetData")
    row = data.find(f"{XQ}row[@r='{number}']")
    if row is None:
        row = ET.SubElement(data, XQ + "row", r=str(number))
    address = column + str(number)
    cell = row.find(f"{XQ}c[@r='{address}']")
    if cell is None:
        cell = ET.SubElement(row, XQ + "c", r=address)
    return cell


def write(sheet, column, row, value):
    set_value(get_cell(sheet, column, row), value)


def write_text(parent, value):
    escaped = ESCAPE_START.sub("_x005F_", value).replace("\r", "_x000D_")
    ET.SubElement(parent, XQ + "t", {SPACE: "preserve"}).text = escaped


def set_value(cell, value, *, input_text=False):
    for child in list(cell):
        cell.remove(child)
    cell.attrib.pop("t", None)
    if value is None:
        return
    if type(value) is int:
        ET.SubElement(cell, XQ + "v").text = str(value)
        return
    cell.set("t", "inlineStr")
    inline = ET.SubElement(cell, XQ + "is")
    if input_text and CALC_AMBIGUOUS.search(value):
        # Keep the underscore in its own text run. Its explicit input colour
        # matches the cell and prevents Calc from merging the runs on save.
        start = 0
        for match in ESCAPE_START.finditer(value):
            if start < match.start():
                write_text(ET.SubElement(inline, XQ + "r"), value[start:match.start()])
            run = ET.SubElement(inline, XQ + "r")
            ET.SubElement(ET.SubElement(run, XQ + "rPr"), XQ + "color", rgb="FF215B42")
            write_text(run, "_")
            start = match.end()
        if start < len(value):
            write_text(ET.SubElement(inline, XQ + "r"), value[start:])
    else:
        write_text(inline, value)


def write_source(sheet, column, row, value):
    if value == "":
        value = "«»"
    elif value == "«»" or (isinstance(value, str) and value.startswith("\\")):
        value = "\\" + value
    set_value(get_cell(sheet, column, row), value, input_text=True)


def expand(sheet, start, stride, count):
    data = sheet.find(XQ + "sheetData")
    sample = [data.find(f"{XQ}row[@r='{start + offset}']") for offset in range(stride)]
    for row in list(data):
        if int(row.get("r")) >= start:
            data.remove(row)
    for i in range(count):
        for offset, original in enumerate(sample):
            row = copy.deepcopy(original)
            n = str(start + i * stride + offset)
            row.set("r", n)
            for c in row.findall(XQ + "c"):
                c.set("r", re.sub(r"[0-9]+$", n, c.get("r")))
            data.append(row)


def print_settings(sheet, landscape):
    prop = sheet.find(XQ + "sheetPr")
    if prop is None:
        prop = element("sheetPr")
        sheet.insert(0, prop)
    if prop.find(XQ + "pageSetUpPr") is None:
        ET.SubElement(prop, XQ + "pageSetUpPr", fitToPage="1")
    margins = sheet.find(XQ + "pageMargins")
    margins.attrib.update({key: "0.3" for key in ("top", "bottom", "left", "right")})
    setup = sheet.find(XQ + "pageSetup")
    if setup is None:
        setup = element("pageSetup")
        sheet.insert(sheet.index(margins) + 1, setup)
    setup.attrib.update(dict(paperSize="9", orientation="landscape" if landscape else "portrait",
                        fitToWidth="1", fitToHeight="0"))


def stable_layout(parts):
    # The optional layout editor generates random relationship IDs; canonicalise references together.
    for name in sorted(n for n in parts if n.endswith(".rels")):
        root = ET.fromstring(parts[name])
        parent = name.replace("/_rels/", "/")[:-5]
        doc = ET.fromstring(parts[parent]) if parent in parts else None
        mapping = {}
        for i, rel in enumerate(sorted(root, key=lambda r: (r.get("Type"), r.get("Target"))), 1):
            mapping[rel.get("Id")] = "rId" + str(i)
            rel.set("Id", "rId" + str(i))
        if doc is not None:
            for node in doc.iter():
                for key, value in list(node.attrib.items()):
                    if key.startswith("{" + R + "}") and value in mapping:
                        node.set(key, mapping[value])
                if ET.QName(node).localname == "cNvPr":
                    node.set("name", "Логотип ВСЗ")
            parts[parent] = xml(doc)
        parts[name] = xml(root)


def build(master, schema, dto, output):
    parts = master.copy()
    wb = ET.fromstring(parts["xl/workbook.xml"])
    sheets = wb.find(XQ + "sheets")
    sheets[4].set("state", "veryHidden")
    roots = [ET.fromstring(parts[f"xl/worksheets/sheet{i}.xml"]) for i in range(1, 6)]
    # The layout editor emits t="str" for inert captions. Use explicit text for every authored cell.
    for sheet in roots:
        for cell in sheet.iter(XQ + "c"):
            if cell.get("t") == "str":
                text = cell.findtext(XQ + "v")
                set_value(cell, text if text else None)
    guide, trial, matrix, cond, meta = roots
    write(guide, "C", 5, dto["caption"])
    for i, key in enumerate(("format", "version", "kind"), 1):
        write(meta, "A", i, key)
        write(meta, "B", i, dto[key])
    visible = dto["visible"]
    for f in schema["fields"]:
        sheet = trial if f["sheet"] == "Испытание" else cond
        write_source(sheet, "C", f["row"], visible["fields"][f["key"]])
    rows = visible["rows"]
    if dto["kind"] == "template" and not rows:
        rows = [dict(ordinal=1, target=None, values=[None] * 10, units=["мкм"] * 10)]
    start = schema["matrixStart"]
    expand(matrix, start, 2, len(rows))
    for i, row in enumerate(rows):
        n = start + 2 * i
        write(matrix, "B", n, row["ordinal"])
        write_source(matrix, "C", n, row["target"])
        write(matrix, "C", n + 1, "Единица")
        for k, column in enumerate("DEFGHIJKLM"):
            write_source(matrix, column, n, row["values"][k])
            write(matrix, column, n + 1, row["units"][k])
    matrix.find(".//" + XQ + "pane").attrib.update(dict(xSplit="3", ySplit="7", topLeftCell="D8", activePane="bottomRight"))
    tstart = schema["temperatureStart"]
    expand(cond, tstart, 1, max(1, len(visible["temperatures"])))
    for i, point in enumerate(visible["temperatures"]):
        for c, key in zip("BCD", ("location", "start", "end")):
            write_source(cond, c, tstart + i, point[key])

    if dto["archive"] is not None:
        archive = dto["archive"]
        arc = element("worksheet")
        arc.append(element("sheetData"))
        for row, key in enumerate(("bytes", "count", "digest"), 1):
            write(arc, "A", row, key)
            write(arc, "B", row, archive[key])
        for i, chunk in enumerate(archive["chunks"], 5):
            for col, key in zip("ABC", ("index", "bytes", "data")):
                write(arc, col, i, chunk[key])
        roots.append(arc)
        link = "rIdArchive"
        ET.SubElement(sheets, XQ + "sheet", {"name": "_Архив", "sheetId": "6", "state": "veryHidden", "{" + R + "}id": link})
        name = "xl/_rels/workbook.xml.rels"
        rels = ET.fromstring(parts[name])
        ET.SubElement(rels, "{" + P + "}Relationship", Id=link, Type=R + "/worksheet", Target="worksheets/sheet6.xml")
        parts[name] = xml(rels)
        manifest = ET.fromstring(parts["[Content_Types].xml"])
        ET.SubElement(manifest, "{" + CT + "}Override", PartName="/xl/worksheets/sheet6.xml",
                      ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml")
        parts["[Content_Types].xml"] = xml(manifest)
    existing = wb.find(XQ + "definedNames")
    if existing is not None:
        wb.remove(existing)
    names = element("definedNames")
    wb.insert(wb.index(sheets) + 1, names)
    # With no explicit print areas the whole workbook prints to its used rows,
    # including positions and temperature points copied below the original form.
    ET.SubElement(names, XQ + "definedName", name="_xlnm.Print_Titles", localSheetId="2").text = "'Измерения'!$1:$7"
    for i, sheet in enumerate(roots, 1):
        if i <= 4:
            print_settings(sheet, i == 3)
        parts[f"xl/worksheets/sheet{i}.xml"] = xml(sheet)
    parts["xl/workbook.xml"] = xml(wb)
    stable_layout(parts)
    with ZipFile(output, "w") as dest:
        for name in sorted(parts):
            item = ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            item.external_attr = 0o100644 << 16
            dest.writestr(item, parts[name], compress_type=ZIP_DEFLATED, compresslevel=6)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model_dir", type=Path)
    parser.add_argument("master", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    schema = json.loads((args.model_dir / "schema.json").read_text())
    with ZipFile(args.master) as archive:
        master = {name: archive.read(name) for name in archive.namelist()}
    args.destination.mkdir(parents=True, exist_ok=True)
    for name in schema["books"]:
        model = json.loads((args.model_dir / (name + ".json")).read_text())
        build(master, schema, model, args.destination / (name + ".xlsx"))
