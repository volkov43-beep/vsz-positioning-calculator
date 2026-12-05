"""Copy rows in the published blank and check the pages of Calc's native workbook PDFs."""
from copy import deepcopy
from zipfile import ZIP_DEFLATED, ZipFile
from lxml import etree as ET
import pymupdf
from package import XQ, write, xml
from read_controls import require

LONG_COUNT = 40


def copy_row(sheet, original, number):
    data = sheet.find(XQ + "sheetData")
    row = deepcopy(data.find(f"{XQ}row[@r='{original}']"))
    row.set("r", str(number))
    for cell in row.findall(XQ + "c"):
        column = cell.get("r").rstrip("0123456789")
        cell.set("r", column + str(number))
    data.append(row)


def make_print_copies(blank, directory):
    with ZipFile(blank) as archive:
        parts = {name: archive.read(name) for name in archive.namelist()}
    files = []
    for count in (2, LONG_COUNT):
        matrix_part, conditions_part = "xl/worksheets/sheet3.xml", "xl/worksheets/sheet4.xml"
        matrix, conditions = ET.fromstring(parts[matrix_part]), ET.fromstring(parts[conditions_part])
        for i in range(1, count):
            upper = 8 + 2 * i
            copy_row(matrix, 8, upper)
            copy_row(matrix, 9, upper + 1)
            write(matrix, "B", upper, i + 1)
            write(matrix, "C", upper, str(i * 40))
        write(matrix, "C", 8, "10.000")
        write(matrix, "C", 10, "314.159")
        write(matrix, "D", 10, "271.828")
        if count == LONG_COUNT:
            last = 8 + 2 * (count - 1)
            write(matrix, "C", last, "1900.625")
            write(matrix, "M", last, "-37.625")
        copy_row(conditions, 72, 73)
        for n, point in [(72, ("Стол", "20.01", "20.02")), (73, ("Опора шпинделя", "23.125", "24.875"))]:
            for col, value in zip("BCD", point):
                write(conditions, col, n, value)
        file = directory / f"print-{count}.xlsx"
        with ZipFile(file, "w", ZIP_DEFLATED) as archive:
            # All print definitions, styles and unedited sheets stay byte-identical to the template.
            for name, data in (parts | {matrix_part: xml(matrix), conditions_part: xml(conditions)}).items():
                archive.writestr(name, data)
        files.append(file)
    return files


def read_pages(file, headers):
    pages, matrices = [], []
    with pymupdf.open(file) as pdf:
        for number, page in enumerate(pdf, 1):
            lines = [" ".join(line.split()) for line in page.get_text(sort=True).splitlines()]
            text = "\n".join(lines)
            width, height = page.rect.width, page.rect.height
            short, long = sorted((width, height))
            require(abs(short - 595.28) < 1 and abs(long - 841.89) < 1, f"{file.name}, стр. {number} — формат A4")
            require(text.strip(), f"{file.name}, стр. {number} пустая")
            if width > height:
                require(all(label in text for label in ("Исходные измерения", "Подход в положительном направлении",
                            "Подход в отрицательном направлении")), f"{file.name}, стр. {number} — заголовки подходов")
                require(" ".join(headers) in lines, f"{file.name}, стр. {number} — заголовки B:M в ширину одной страницы")
                matrices.append(number)
            pages.append(lines)
    require(matrices, file.name + " — матрица отсутствует")
    return pages, matrices


def verify_pdfs(directory, schema):
    for name in schema["books"]:
        file = directory / (name + ".pdf")
        pages, matrices = read_pages(file, schema["header"])
        if name == "VSZ_Шаблон_испытания":
            require(len(matrices) == 1 and len(pages) == 5, "Пустой шаблон — ожидались пять содержательных страниц")
        print(f"{file.name} — {len(pages)} стр. A4, матрица {matrices}")

    pages, matrices = read_pages(directory / "print-2.pdf", schema["header"])
    measurement = "2 314.159 271.828"
    temperature = "Опора шпинделя 23.125 24.875"
    require(len(matrices) == 1 and measurement in pages[matrices[0] - 1], "На распечатке отсутствует вторая позиция")
    temperature_pages = [i for i, lines in enumerate(pages, 1) if temperature in lines and "Точки контроля температуры" in lines]
    require(len(temperature_pages) == 1, "На распечатке отсутствует вторая температурная точка")
    print(f"print-2.pdf — стр. {matrices[0]}: {measurement}; стр. {temperature_pages[0]}: {temperature}")

    pages, matrices = read_pages(directory / f"print-{LONG_COUNT}.pdf", schema["header"])
    last_row = f"{LONG_COUNT} 1900.625 -37.625"
    require(len(matrices) > 1 and last_row in pages[matrices[-1] - 1], "Последняя позиция на продолжении матрицы")
    print(f"print-{LONG_COUNT}.pdf — заголовки B:M на стр. {matrices}, последняя строка: {last_row}")
