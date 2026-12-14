"""Run the real-workstation MIDI stems export-and-reload Playwright smoke test.

The script intentionally does not install npm dependencies or browsers.  It
uses the dependencies and Chromium already available in the checkout, keeps
Playwright output and artifacts in a unique temporary directory, and returns
Playwright's exit status to the caller.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
PLAYWRIGHT_CONFIG = FRONTEND / "playwright.config.ts"
SPEC = FRONTEND / "e2e" / "midi-stems-export.spec.mjs"
FIXTURE = ROOT / "examples" / "track_mix" / "after-rain.music.json"


def available_port() -> int:
    """Return a currently unused loopback port for the Playwright web server."""

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        return int(listener.getsockname()[1])


def browser_roots(environment: dict[str, str]) -> list[Path]:
    """Resolve the browser-cache roots understood by Playwright."""

    configured = environment.get("PLAYWRIGHT_BROWSERS_PATH")
    if configured == "0":
        return [
            FRONTEND / "node_modules" / "playwright-core" / ".local-browsers",
            FRONTEND / "node_modules" / "@playwright" / "test" / ".local-browsers",
        ]
    if configured:
        configured_path = Path(configured).expanduser()
        return [configured_path if configured_path.is_absolute() else FRONTEND / configured_path]
    return [Path.home() / ".cache" / "ms-playwright"]


def cached_chromium(environment: dict[str, str]) -> Path | None:
    """Find a cached Playwright Chromium executable without installing one."""

    patterns = (
        "chromium-*/**/chrome",
        "chromium-*/**/chrome.exe",
        "chromium-*/**/Chromium",
        "chromium_headless_shell-*/**/headless_shell",
        "chromium_headless_shell-*/**/headless_shell.exe",
    )
    candidates: list[Path] = []
    for root in browser_roots(environment):
        for pattern in patterns:
            candidates.extend(path for path in root.glob(pattern) if path.is_file())
    if not candidates:
        return None
    return sorted(set(candidates), key=lambda path: str(path), reverse=True)[0]


def check_prerequisites(environment: dict[str, str]) -> tuple[dict[str, object], list[str]]:
    """Check the files needed by the existing Playwright configuration."""

    dependencies = FRONTEND / "node_modules"
    playwright = dependencies / ".bin" / "playwright"
    checks: dict[str, object] = {
        "frontend": str(FRONTEND),
        "config": str(PLAYWRIGHT_CONFIG),
        "spec": str(SPEC),
        "fixture": str(FIXTURE),
        "dependencies": str(dependencies),
        "playwright": str(playwright),
    }
    errors: list[str] = []

    for path, label in (
        (PLAYWRIGHT_CONFIG, "Playwright 配置"),
        (SPEC, "MIDI 声部导出与重载端到端测试"),
        (FIXTURE, "分轨导出示例作品"),
    ):
        if not path.is_file():
            errors.append(f"缺少{label}：{path}")

    if not dependencies.is_dir():
        errors.append(
            f"缺少前端依赖目录：{dependencies}；请先运行 npm ci --prefix frontend。"
        )
    else:
        for path, label in (
            (playwright, "Playwright 命令"),
            (dependencies / "@playwright" / "test" / "package.json", "@playwright/test"),
            (dependencies / "vite" / "package.json", "Vite"),
        ):
            if not path.is_file():
                errors.append(f"缺少{label}：{path}；请先运行 npm ci --prefix frontend。")

    chromium = cached_chromium(environment)
    checks["chromium"] = str(chromium) if chromium else None
    if chromium is None:
        configured = environment.get("PLAYWRIGHT_BROWSERS_PATH", "<默认缓存目录>")
        errors.append(
            "找不到 Playwright Chromium 缓存"
            f"（PLAYWRIGHT_BROWSERS_PATH={configured}）；"
            "请预先安装 Chromium 后重试，本脚本不会运行 playwright install。"
        )
    return checks, errors


def write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


def write_summary(path: Path, summary: dict[str, object], evidence_output: Path | None) -> None:
    content = json.dumps(summary, ensure_ascii=False, indent=2) + "\n"
    write_text(path, content)
    if evidence_output is not None:
        write_text(evidence_output, content)


def run_playwright(
    temporary: Path,
    environment: dict[str, str],
) -> tuple[subprocess.CompletedProcess[str], Path, Path, Path]:
    """Run only the MIDI stems export-and-reload spec through Playwright."""

    playwright = FRONTEND / "node_modules" / ".bin" / "playwright"
    artifacts = temporary / "playwright-artifacts"
    artifacts.mkdir(parents=True, exist_ok=True)
    command = [
        str(playwright),
        "test",
        str(SPEC),
        "--config",
        str(PLAYWRIGHT_CONFIG),
        "--output",
        str(artifacts),
    ]
    result = subprocess.run(
        command,
        cwd=FRONTEND,
        env=environment,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    stdout_path = temporary / "playwright.stdout.log"
    stderr_path = temporary / "playwright.stderr.log"
    combined_path = temporary / "playwright.log"
    write_text(stdout_path, result.stdout)
    write_text(stderr_path, result.stderr)
    write_text(
        combined_path,
        "--- stdout ---\n" + result.stdout + "\n--- stderr ---\n" + result.stderr,
    )
    if result.stdout:
        sys.stdout.write(result.stdout)
        sys.stdout.flush()
    if result.stderr:
        sys.stderr.write(result.stderr)
        sys.stderr.flush()
    return result, stdout_path, stderr_path, combined_path


def passed_test_count(output: str) -> int:
    matches = re.findall(r"(?:^|\s)(\d+) passed(?:\s|$|\()", output)
    return int(matches[-1]) if matches else 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "用现有 Playwright 配置和已缓存的 Chromium，从真实作品入口验证 MIDI 声部导出与重载。"
            "脚本不会安装 npm 依赖或浏览器。"
        )
    )
    parser.add_argument(
        "--evidence-output",
        type=Path,
        help="将摘要 JSON 另存到指定路径。",
    )
    parser.add_argument(
        "--log-output",
        type=Path,
        help="将合并后的 Playwright 日志另存到指定路径。",
    )
    arguments = parser.parse_args(argv)

    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).expanduser().resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix="midi-stems-export-smoke-", dir=temp_root))
    runtime = temporary / "runtime"
    runtime.mkdir()
    environment = {
        **os.environ,
        "CI": "1",
        "TMPDIR": str(runtime),
        "TMP": str(runtime),
        "TEMP": str(runtime),
        "PLAYWRIGHT_PORT": str(available_port()),
    }
    summary_path = temporary / "summary.json"
    checks, errors = check_prerequisites(environment)
    if errors:
        summary = {
            "result": "blocked",
            "reason": "prerequisites",
            "checks": checks,
            "errors": errors,
            "artifacts": str(temporary),
            "summary": str(summary_path),
        }
        write_summary(summary_path, summary, arguments.evidence_output)
        print("MIDI 声部导出/重载烟测未运行：前置条件不足。", file=sys.stderr)
        for error in errors:
            print(f"- {error}", file=sys.stderr)
        print(f"摘要与产物目录：{temporary}", file=sys.stderr)
        return 2

    command_status: int | None = None
    try:
        result, stdout_path, stderr_path, combined_path = run_playwright(temporary, environment)
        command_status = result.returncode
        output = result.stdout + "\n" + result.stderr
        passed = passed_test_count(output)
        status = "passed" if result.returncode == 0 and passed == 1 else "failed"
        summary = {
            "result": status,
            "returncode": result.returncode,
            "passed_tests": passed,
            "test": str(SPEC),
            "fixture": str(FIXTURE),
            "config": str(PLAYWRIGHT_CONFIG),
            "checks": checks,
            "command": [
                str(FRONTEND / "node_modules" / ".bin" / "playwright"),
                "test",
                str(SPEC),
                "--config",
                str(PLAYWRIGHT_CONFIG),
                "--output",
                str(temporary / "playwright-artifacts"),
            ],
            "artifacts": str(temporary / "playwright-artifacts"),
            "stdout_log": str(stdout_path),
            "stderr_log": str(stderr_path),
            "log": str(combined_path),
            "summary": str(summary_path),
        }
        write_summary(summary_path, summary, arguments.evidence_output)
        if arguments.log_output is not None:
            write_text(arguments.log_output, combined_path.read_text(encoding="utf-8"))
        print(f"烟测产物目录：{temporary}")
        print(f"烟测摘要：{summary_path}")
        if status == "passed":
            print("MIDI 声部导出/重载烟测通过：真实工作站已执行 1 项作品 MIDI 声部导出与重载测试。")
            return 0
        if result.returncode:
            print(f"MIDI 声部导出/重载 Playwright 烟测失败，退出码为 {result.returncode}。", file=sys.stderr)
            return result.returncode
        print("Playwright 未确认恰好 1 项 MIDI 声部导出与重载测试通过。", file=sys.stderr)
        return 1
    except Exception as error:
        summary = {
            "result": "failed",
            "returncode": command_status,
            "error": f"{type(error).__name__}: {error}",
            "artifacts": str(temporary),
            "summary": str(summary_path),
        }
        write_summary(summary_path, summary, arguments.evidence_output)
        print(f"MIDI 声部导出/重载烟测失败；产物目录：{temporary}", file=sys.stderr)
        print(f"{type(error).__name__}: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
