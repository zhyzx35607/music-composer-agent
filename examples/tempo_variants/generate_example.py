"""通过正式 CLI 导出原速、慢速和加速三个 MIDI 练习版本。"""

from __future__ import annotations

import argparse
from pathlib import Path
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[2]
SCORE = Path(__file__).with_name("tempo-variants.music.json").resolve()
DEFAULT_OUTPUT_DIR = Path(tempfile.gettempdir()) / "music-composer-tempo-variants"
VARIANTS = (
    ("original", "1"),
    ("slow-75", "0.75"),
    ("fast-125", "1.25"),
)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=DEFAULT_OUTPUT_DIR,
        help=(
            "生成 MIDI 的目录（默认使用系统临时目录："
            f"{DEFAULT_OUTPUT_DIR}）"
        ),
    )
    args = parser.parse_args(argv)

    output_dir = args.output_dir.expanduser()
    if not output_dir.is_absolute():
        output_dir = (Path.cwd() / output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    for label, ratio in VARIANTS:
        destination = output_dir / f"tempo-variants-{label}.mid"
        command = [
            sys.executable,
            "-m",
            "music_composer_agent",
            "midi-export",
            str(SCORE),
            "--tempo-ratio",
            ratio,
            "--out",
            str(destination),
        ]
        subprocess.run(command, cwd=ROOT, check=True)
    print(f"已生成速度版本：{output_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
