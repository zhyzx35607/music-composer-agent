"""Exercise the saved-composition chord-sheet editor, reload, and exports."""

from __future__ import annotations

import os
import re
import shutil
import socket
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
CACHE = ROOT / ".factory-cache" / "chord-sheets"


def run_browser_smoke(folder: Path) -> None:
    temp = CACHE / "tmp"
    temp.mkdir(parents=True, exist_ok=True)
    with socket.socket() as port_socket:
        port_socket.bind(("127.0.0.1", 0))
        port = port_socket.getsockname()[1]
    environment = dict(os.environ)
    environment.update(
        {
            "TMPDIR": str(temp),
            "PLAYWRIGHT_BROWSERS_PATH": str(CACHE / "playwright-browsers"),
            "CHORD_SHEET_CHORDPRO_OUTPUT": str(folder / "after-the-rain.cho"),
            "CHORD_SHEET_PDF_OUTPUT": str(folder / "after-the-rain.pdf"),
            "PLAYWRIGHT_PORT": str(port),
            "CI": "1",
            "npm_config_cache": str(CACHE / "npm-cache"),
        }
    )
    playwright = FRONTEND / "node_modules" / ".bin" / "playwright"
    if not playwright.exists():
        subprocess.run(
            ["npm", "ci", "--cache", str(CACHE / "npm-cache")],
            cwd=FRONTEND,
            env=environment,
            check=True,
        )
    browser_cache = CACHE / "playwright-browsers"
    if not any(browser_cache.glob("chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell")):
        subprocess.run(
            [str(playwright), "install", "chromium", "--only-shell"],
            cwd=FRONTEND,
            env=environment,
            check=True,
        )
    subprocess.run(
        ["npm", "run", "test:e2e", "--", "e2e/chord-sheets.spec.mjs"],
        cwd=FRONTEND,
        env=environment,
        check=True,
    )


def inspect_pdf(path: Path) -> None:
    content = path.read_bytes()
    assert content.startswith(b"%PDF-"), "PDF export is missing a PDF header"
    info = subprocess.run(["pdfinfo", str(path)], check=True, capture_output=True, text=True)
    pages = re.search(r"^Pages:\s+(\d+)$", info.stdout, re.MULTILINE)
    assert pages and int(pages[1]) >= 1, f"PDF has no readable pages:\n{info.stdout}"
    extracted = subprocess.run(
        ["pdftotext", str(path), "-"], check=True, capture_output=True, text=True
    ).stdout
    for expected in ("After the Rain", "Verse", "The road turns gold at dawn", "G", "D"):
        assert expected in extracted, f"PDF text is missing {expected!r}:\n{extracted}"
    print(f"Inspected PDF: {pages[1]} page(s), title, section, lyric, and chord text")


def inspect_chordpro(path: Path) -> None:
    content = path.read_text(encoding="utf-8")
    for expected in (
        "{title: After the Rain}",
        "{start_of_verse: Verse}",
        "[G]The road turns [D]gold at dawn",
        "{end_of_verse}",
    ):
        assert expected in content, f"ChordPro export is missing {expected!r}:\n{content}"
    print("Round-tripped ChordPro through the editor: section, lyrics, and chord positions preserved")


def main() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    try:
        with tempfile.TemporaryDirectory(prefix="chord-sheets-smoke-", dir=ROOT) as temp_dir:
            folder = Path(temp_dir)
            run_browser_smoke(folder)
            chordpro = folder / "after-the-rain.cho"
            pdf = folder / "after-the-rain.pdf"
            assert chordpro.is_file() and pdf.is_file(), "browser did not save both exports"
            inspect_chordpro(chordpro)
            inspect_pdf(pdf)
            print("Saved-composition chord-sheet smoke passed")
    finally:
        shutil.rmtree(CACHE / "tmp", ignore_errors=True)


if __name__ == "__main__":
    main()
