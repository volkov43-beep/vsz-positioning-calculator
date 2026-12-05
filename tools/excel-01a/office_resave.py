"""Open, save and print the synthetic workbook controls in Calc with a private profile."""
import argparse
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from lxml import etree as ET
from read_controls import MASTER, X, project_workbook, require
from verify_edits import run as prepare_edits
from verify_print import make_print_copies, verify_pdfs

HERE = Path(__file__).resolve().parent


def convert(files, destination, output_format, profile):
    destination.mkdir()
    subprocess.run(["soffice", "-env:UserInstallation=" + profile.as_uri(), "--headless", "--convert-to",
                    output_format, "--outdir", str(destination), *map(str, files)], check=True, timeout=600)
    suffix = "." + output_format.split(":")[0]
    for source in files:
        require((destination / source.with_suffix(suffix).name).is_file(), "Calc не создал файл для " + source.name)


def verify(model, books):
    schema = json.loads((model / "schema.json").read_text())
    originals = [books / (name + ".xlsx") for name in schema["books"]]
    cases_file = model / "edits/cases.json"
    if not cases_file.exists():
        prepare_edits(model, books)
    text_cases = [c for c in json.loads(cases_file.read_text()) if "expectedRows" in c]
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        profile, saved, pdfs = root / "profile", root / "xlsx", root / "pdf"
        copies = make_print_copies(books / MASTER.name, root)
        text_files = [model / "edits" / (c["name"] + ".xlsx") for c in text_cases]
        convert(originals + copies + text_files, saved, "xlsx", profile)

        # This path only reads output just produced by Calc from the synthetic controls.
        for file in originals:
            dto = project_workbook(saved / file.name, schema, calc_saved=True)
            (root / (file.stem + ".read.json")).write_text(json.dumps(dto, ensure_ascii=False))
        edit_dir = root / "edits"
        edit_dir.mkdir()
        for file in text_files:
            path = saved / file.name
            dto = project_workbook(path, schema, calc_saved=True)
            (edit_dir / (file.stem + ".json")).write_text(json.dumps(dto, ensure_ascii=False))
            if file.stem.startswith("literal-"):
                with ZipFile(path) as z:
                    matrix = ET.fromstring(z.read("xl/worksheets/sheet3.xml"))
                    types = [matrix.find(f".//{X}c[@r='{col}8']").get("t") for col in "DEF"]
                    require(all(t in ("s", "inlineStr") for t in types), file.name + " — типы D8:F8")
                    print(file.name, "после Calc, типы D8:F8", types, flush=True)
        (edit_dir / "cases.json").write_text(json.dumps(text_cases, ensure_ascii=False))
        for check in ("check", "check-edits"):
            subprocess.run(["node", HERE / "control.mjs", check, model, root], cwd=HERE.parents[1], check=True)

        reopened = root / "reopened"
        repeat = [saved / "literal-inline.xlsx", saved / "all-escape-codes.xlsx"]
        convert(repeat, reopened, "xlsx", profile)
        for file in repeat:
            before = json.loads((edit_dir / (file.stem + ".json")).read_text())
            # Even an ordinary OOXML reader must recover the protected output on the second save.
            require(project_workbook(reopened / file.name, schema) == before, file.name + " — повторное открытие в Calc")
        print("Два сохранения Calc — совпали составные литералы и все 65 536 написаний _xNNNN_", flush=True)

        convert([saved / p.name for p in originals + copies], pdfs, "pdf:calc_pdf_Export", profile)
        verify_pdfs(pdfs, schema)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model_dir", type=Path)
    parser.add_argument("books", nargs="?", type=Path, default=MASTER.parent)
    args = parser.parse_args()
    verify(args.model_dir.resolve(), args.books.resolve())
