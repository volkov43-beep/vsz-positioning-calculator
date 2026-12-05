"""Rebuild and compare all five XLSX files, then run independent reader and editing checks."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TEMPLATES = ROOT / "docs/excel-01a/templates"


def run(*args):
    subprocess.run(args, cwd=ROOT, check=True, env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="Каталог для пяти книг (по умолчанию временный)")
    parser.add_argument("--office", action="store_true", help="Пересохранить в Calc, сверить черновики и печать книги в PDF")
    args = parser.parse_args()
    with TemporaryDirectory() as tmp:
        model = Path(tmp) / "model"
        output = args.output.resolve() if args.output else Path(tmp) / "books"
        run("node", HERE / "control.mjs", "generate", model)
        names = json.loads((model / "schema.json").read_text())["books"]
        expected = {name: (TEMPLATES / (name + ".xlsx")).read_bytes() for name in names}
        run(sys.executable, HERE / "package.py", model, TEMPLATES / "VSZ_Шаблон_испытания.xlsx", output)
        for name in names:
            file = name + ".xlsx"
            if (output / file).read_bytes() != expected[name]:
                raise ValueError("Различаются байты контрольной книги " + file)
        run(sys.executable, HERE / "read_controls.py", model, output)
        run("node", HERE / "control.mjs", "check", model)
        run(sys.executable, HERE / "verify_edits.py", model, output)
        run("node", HERE / "control.mjs", "check-edits", model)
        if args.office:
            run(sys.executable, HERE / "office_resave.py", model, output)
