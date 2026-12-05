"""Build and exercise the three production distributions, the native Calc round trip and the memory benchmark."""

import argparse
import os
import subprocess
import sys
from pathlib import Path
from tempfile import mkdtemp

ROOT = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--browser", help="Path to a desktop Chromium executable")
parser.add_argument("--output", type=Path, help="Parent for a fresh evidence directory (defaults to system temp)")
args = parser.parse_args()
if args.output:
    args.output.mkdir(parents=True, exist_ok=True)
out = Path(mkdtemp(prefix="vsz-excel-01b-", dir=args.output)).resolve()
print("Результаты:", out, flush=True)


def run(*command):
    subprocess.run(command, cwd=ROOT, env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"}, check=True)


run("npm", "run", "build", "--", "--outDir", str(out / "standard"))
run("npm", "run", "build", "--", "--mode", "pages", "--outDir", str(out / "pages"))
run("npm", "run", "build:demo")
options = ["--html", str(ROOT / "dist/VSZ-calculator-07D3.html")]
if args.browser:
    options += ["--browser", args.browser]
run(
    sys.executable,
    ROOT / "tests/excel-browser/acceptance.py",
    *options,
    "--standard",
    out / "standard",
    "--pages",
    out / "pages",
    "--output",
    out / "physical"
)
run(sys.executable, ROOT / "tests/excel-browser/performance.py", *options, "--output", out / "benchmark")
print("Проверки пройдены. Результаты:", out)
