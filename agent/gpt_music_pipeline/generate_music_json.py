from __future__ import annotations

import argparse
import json
from pathlib import Path

from gpt_music_client import generate_music_json
from prompt_builder import build_prompt
from validate_music_json import validate_music_json

ROOT = Path(__file__).resolve().parent
OUTPUTS = ROOT / "outputs"


def main() -> None:
    parser = argparse.ArgumentParser(description="生成并校验 GPT 音乐 JSON。")
    parser.add_argument("--request", required=True, help="音乐创作需求文本")
    parser.add_argument("--duration", type=float, default=30, help="目标时长（秒）")
    parser.add_argument("--style", default="", help="可选的音乐风格")
    parser.add_argument("--mood", default="", help="可选的情绪氛围")
    parser.add_argument("--model", default=None, help="API 模型名称")
    parser.add_argument("--timeout", type=int, default=90, help="API 超时时间（秒）")
    parser.add_argument(
        "--output",
        default=str(OUTPUTS / "generated_music.json"),
        help="JSON 输出路径",
    )
    args = parser.parse_args()

    ui_parameters = {
        "duration_seconds": args.duration,
        "pure_instrumental": True,
    }
    if args.style:
        ui_parameters["style"] = args.style
    if args.mood:
        ui_parameters["mood"] = args.mood

    prompt = build_prompt(args.request, ui_parameters, args.duration)
    music_json = generate_music_json(prompt, model=args.model, timeout_seconds=args.timeout)
    warnings = validate_music_json(music_json)

    output_path = Path(args.output)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(music_json, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"saved: {output_path}")
    print("validation: ok")
    for warning in warnings:
        print(f"warning: {warning}")


if __name__ == "__main__":
    main()
