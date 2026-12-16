"""Exercise named workstation drafts across a full browser/server restart."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import venv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
EXAMPLE = ROOT / "examples" / "track_mix" / "after-rain.music.json"
SECTION_NAME = "雨滴片段"
SECTION_START = 4
SECTION_END = 12
DRAFT_STORAGE_KEY = "music-composer.workstation-drafts.v1"
PROJECT_STORAGE_KEY = "composer-v2.project"
sys.dont_write_bytecode = True


SETUP_DRIVER = r"""
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const config = JSON.parse(await readFile(process.argv[2], 'utf8'))
const require = createRequire(join(config.frontend, 'package.json'))
const { chromium, expect } = require('@playwright/test')
const executablePath = existsSync(chromium.executablePath()) ? chromium.executablePath() : config.chromium
assert.ok(executablePath && existsSync(executablePath), 'No cached Chromium found; install Chromium with Playwright first')
const context = await chromium.launchPersistentContext(config.profile, {
  executablePath, headless: true, acceptDownloads: true, viewport: { width: 1440, height: 1000 },
})
await context.tracing.start({ screenshots: true, snapshots: true, sources: true })
const page = context.pages()[0] ?? await context.newPage()
page.setDefaultTimeout(20000)
const evidence = { console_errors: [], page_errors: [], server_errors: [], drafts: [] }
page.on('console', message => { if (message.type() === 'error') evidence.console_errors.push(message.text()) })
page.on('pageerror', error => evidence.page_errors.push(error.message))
page.on('response', response => { if (response.status() >= 500) evidence.server_errors.push({ status: response.status(), url: response.url() }) })

async function importScore(path) {
  await page.getByRole('button', { name: '打开作品', exact: true }).click()
  await page.locator('input[aria-label="打开乐谱或版本记录"]').setInputFiles(path)
}

async function saveDraft(title) {
  await page.getByRole('textbox', { name: '草稿名称', exact: true }).fill(title)
  await page.getByRole('button', { name: '另存为草稿', exact: true }).click()
  await expect(page.getByText(title, { exact: true })).toBeVisible()
  evidence.drafts.push(title)
}

try {
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'networkidle' })
  await expect(page.getByText('暂无草稿。保存草稿后，可在这里重新打开或删除。', { exact: true })).toBeVisible()
  assert.equal(await page.evaluate(key => localStorage.getItem(key), config.draft_storage_key), null,
    'Fresh browser profile unexpectedly had draft storage')

  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const projectBaseline = await page.evaluate(key => localStorage.getItem(key), config.project_storage_key)
  assert.ok(projectBaseline, 'Ordinary project storage was not written')

  await importScore(config.blank_fixture)
  await saveDraft(config.blank_title)
  assert.equal(await page.evaluate(key => localStorage.getItem(key), config.project_storage_key), projectBaseline,
    'Saving the blank draft changed composer-v2.project')

  await importScore(config.populated_fixture)
  await page.getByLabel('和弦伴奏调性').selectOption(config.chord_key)
  await page.getByLabel('和弦伴奏音区').selectOption(String(config.chord_octave))
  await page.getByRole('radio', { name: '分解和弦', exact: true }).check()
  await saveDraft(config.populated_title)
  assert.equal(await page.evaluate(key => localStorage.getItem(key), config.project_storage_key), projectBaseline,
    'Saving the populated draft changed composer-v2.project')

  const serializedDrafts = await page.evaluate(key => localStorage.getItem(key), config.draft_storage_key)
  const drafts = JSON.parse(serializedDrafts)
  assert.equal(drafts.length, 2)
  assert.deepEqual(drafts.map(draft => draft.title), [config.blank_title, config.populated_title])
  assert.equal(drafts[0].score.tracks.every(track => track.notes.length === 0), true)
  const populated = drafts[1]
  assert.deepEqual(populated.score.section_markers, [{
    id: 'draft-resume-section', name: config.section_name,
    startBeat: config.section_start, endBeat: config.section_end,
  }])
  assert.equal(populated.parameters.chordConfig.key, config.chord_key)
  assert.equal(populated.parameters.chordConfig.octave, config.chord_octave)
  assert.equal(populated.parameters.chordConfig.style, 'broken')
  Object.assign(evidence, { result: 'passed', project_baseline: projectBaseline, draft_count: drafts.length })
} catch (error) {
  evidence.result = 'failed'
  evidence.error = error.stack ?? String(error)
  await page.screenshot({ path: join(config.artifacts, 'setup-failure.png'), fullPage: true }).catch(() => {})
  await writeFile(join(config.artifacts, 'setup-failure.html'), await page.content()).catch(() => {})
  throw error
} finally {
  try {
    await writeFile(join(config.artifacts, 'setup-evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  } finally {
    try { await context.tracing.stop({ path: join(config.artifacts, 'setup-trace.zip') }) }
    finally { await context.close() }
  }
}
"""


RECOVERY_DRIVER = r"""
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const config = JSON.parse(await readFile(process.argv[2], 'utf8'))
const require = createRequire(join(config.frontend, 'package.json'))
const { chromium, expect } = require('@playwright/test')
const executablePath = existsSync(chromium.executablePath()) ? chromium.executablePath() : config.chromium
assert.ok(executablePath && existsSync(executablePath), 'No cached Chromium found; install Chromium with Playwright first')
const context = await chromium.launchPersistentContext(config.profile, {
  executablePath, headless: true, acceptDownloads: true, viewport: { width: 1440, height: 1000 },
})
await context.tracing.start({ screenshots: true, snapshots: true, sources: true })
const page = context.pages()[0] ?? await context.newPage()
page.setDefaultTimeout(20000)
const evidence = { console_errors: [], page_errors: [], server_errors: [], audio_starts: 0, downloads: [] }
page.on('console', message => { if (message.type() === 'error') evidence.console_errors.push(message.text()) })
page.on('pageerror', error => evidence.page_errors.push(error.message))
page.on('response', response => { if (response.status() >= 500) evidence.server_errors.push({ status: response.status(), url: response.url() }) })

async function download(button, filename, artifactName) {
  const pending = page.waitForEvent('download')
  await button.click()
  const file = await pending
  assert.equal(file.suggestedFilename(), filename)
  const destination = join(config.artifacts, artifactName)
  await file.saveAs(destination)
  assert.equal(await file.failure(), null)
  evidence.downloads.push(file.suggestedFilename())
}

async function exportScore(filename) {
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON', exact: true }).click()
  const file = await pending
  const destination = join(config.artifacts, filename)
  await file.saveAs(destination)
  return JSON.parse(await readFile(destination, 'utf8'))
}

try {
  await page.addInitScript(() => {
    window.__draftResumeAudioStarts = 0
    const originalStart = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...arguments_) {
      window.__draftResumeAudioStarts++
      return Reflect.apply(originalStart, this, arguments_)
    }
  })
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'networkidle' })
  await expect(page.getByText(config.blank_title, { exact: true })).toBeVisible()
  await expect(page.getByText(config.populated_title, { exact: true })).toBeVisible()
  assert.equal(await page.getByRole('button', { name: '重新打开', exact: true }).count(), 2)

  const populatedRow = page.getByText(config.populated_title, { exact: true }).locator('..').locator('..')
  await populatedRow.getByRole('button', { name: '重新打开', exact: true }).click()
  assert.equal(await page.evaluate(key => localStorage.getItem(key), config.project_storage_key), config.project_baseline,
    'Reopening a draft changed composer-v2.project')

  const restored = await exportScore('restored.music.json')
  assert.deepEqual(restored, config.expected_score, 'Reopened draft score differs from the saved score')
  await expect(page.getByLabel('和弦伴奏调性')).toHaveValue(config.chord_key)
  await expect(page.getByLabel('和弦伴奏音区')).toHaveValue(String(config.chord_octave))
  await expect(page.getByRole('radio', { name: '分解和弦', exact: true })).toBeChecked()

  const section = page.getByRole('region', { name: '歌曲段落标记' }).getByTestId('section-marker')
  await expect(section).toContainText(config.section_name)
  await expect(section).toContainText('第 2–3 小节')
  const beforePreview = await page.evaluate(() => window.__draftResumeAudioStarts)
  await section.getByRole('button', { name: `试听${config.section_name}`, exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__draftResumeAudioStarts)).toBeGreaterThan(beforePreview)
  evidence.audio_starts = await page.evaluate(() => window.__draftResumeAudioStarts) - beforePreview
  await page.getByRole('button', { name: '停止播放', exact: true }).click()

  await download(page.getByRole('button', { name: '导出 MIDI', exact: true }), `${config.song_title}.mid`, 'full-song.mid')
  await download(section.getByRole('button', { name: `导出 ${config.section_name} MIDI`, exact: true }),
    `${config.excerpt_title}.mid`, 'excerpt.mid')
  assert.equal(await page.evaluate(key => localStorage.getItem(key), config.project_storage_key), config.project_baseline,
    'Preview/export changed composer-v2.project')
  await expect(page.getByRole('alert')).toHaveCount(0)
  assert.deepEqual(evidence.console_errors, [], 'Browser console.error occurred')
  assert.deepEqual(evidence.page_errors, [], 'An uncaught browser exception occurred')
  assert.deepEqual(evidence.server_errors, [], 'An HTTP 5xx response occurred')
  Object.assign(evidence, { result: 'passed', section: config.section_name, beats: [config.section_start, config.section_end] })
} catch (error) {
  evidence.result = 'failed'
  evidence.error = error.stack ?? String(error)
  await page.screenshot({ path: join(config.artifacts, 'recovery-failure.png'), fullPage: true }).catch(() => {})
  await writeFile(join(config.artifacts, 'recovery-failure.html'), await page.content()).catch(() => {})
  throw error
} finally {
  try {
    await writeFile(join(config.artifacts, 'recovery-evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  } finally {
    try { await context.tracing.stop({ path: join(config.artifacts, 'recovery-trace.zip') }) }
    finally { await context.close() }
  }
}
"""


def prepare_fixtures(temporary: Path) -> tuple[Path, Path, dict]:
    score = json.loads(EXAMPLE.read_text(encoding="utf-8"))
    score["duration_seconds"] = score["total_beats"] * 60 / score["tempo_bpm"]
    score["section_markers"] = [{
        "id": "draft-resume-section",
        "name": SECTION_NAME,
        "startBeat": SECTION_START,
        "endBeat": SECTION_END,
    }]
    populated = temporary / "populated.music.json"
    populated.write_text(json.dumps(score, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    blank_score = json.loads(json.dumps(score))
    blank_score["title"] = "空白烟测乐谱"
    blank_score["section_markers"] = []
    for track in blank_score["tracks"]:
        track["notes"] = []
    blank = temporary / "blank.music.json"
    blank.write_text(json.dumps(blank_score, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return blank, populated, score


def prepare_dependencies(temporary: Path, environment: dict[str, str], temp_root: Path) -> None:
    dependencies = FRONTEND / "node_modules"
    if ((dependencies / "@playwright" / "test" / "package.json").is_file() and
            (dependencies / "vite" / "bin" / "vite.js").is_file()):
        return
    if dependencies.exists() or dependencies.is_symlink():
        raise RuntimeError("Frontend dependencies are incomplete; run npm ci in frontend first.")
    fingerprint = hashlib.sha256((FRONTEND / "package-lock.json").read_bytes()).hexdigest()[:12]
    dependency_root = temp_root / "draft-resume-dependencies" / fingerprint
    dependency_root.mkdir(parents=True, exist_ok=True)
    installed = dependency_root / "node_modules"
    if not (installed / "@playwright" / "test" / "package.json").is_file():
        for filename in ("package.json", "package-lock.json"):
            shutil.copyfile(FRONTEND / filename, dependency_root / filename)
        with (temporary / "npm-install.log").open("w", encoding="utf-8") as log:
            subprocess.run(["npm", "ci", "--no-audit", "--no-fund"], cwd=dependency_root,
                           env=environment, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=600)
    dependencies.symlink_to(installed, target_is_directory=True)


def cached_chromium(environment: dict[str, str]) -> str | None:
    browser_root = Path(environment.get("PLAYWRIGHT_BROWSERS_PATH", str(Path.home() / ".cache" / "ms-playwright")))
    candidates = sorted(browser_root.glob("chromium-*/chrome-*/chrome"), reverse=True)
    candidates.extend(sorted(browser_root.glob("chromium_headless_shell-*/chrome-*/headless_shell"), reverse=True))
    return str(candidates[0]) if candidates else shutil.which("chromium")


def free_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def wait_for_server(url: str, process: subprocess.Popen) -> None:
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError("Vite exited before startup; see phase Vite log.")
        try:
            with urllib.request.urlopen(url, timeout=1) as response:
                if response.status == 200:
                    return
        except (OSError, urllib.error.URLError):
            time.sleep(0.2)
    raise RuntimeError("Vite did not become ready within 60 seconds.")


def stop_process(process: subprocess.Popen) -> None:
    if process.poll() is not None:
        return
    os.killpg(process.pid, signal.SIGTERM)
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait(timeout=5)


def run_phase(temporary: Path, environment: dict[str, str], config: Path, driver: Path,
              url: str, phase: str) -> None:
    with (temporary / f"{phase}-vite.log").open("w", encoding="utf-8") as vite_log:
        server = subprocess.Popen([
            "node", str(FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"),
            "--host", "127.0.0.1", "--port", url.rsplit(":", 1)[1], "--strictPort",
        ], cwd=FRONTEND, env=environment, stdout=vite_log, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            wait_for_server(url, server)
            with (temporary / f"{phase}-browser.log").open("w", encoding="utf-8") as browser_log:
                browser = subprocess.Popen(["node", str(driver), str(config)], cwd=FRONTEND, env=environment,
                                           stdout=browser_log, stderr=subprocess.STDOUT, start_new_session=True)
                try:
                    returncode = browser.wait(timeout=240)
                    if returncode:
                        raise subprocess.CalledProcessError(returncode, browser.args)
                finally:
                    stop_process(browser)
        finally:
            stop_process(server)


def ensure_mido(temporary: Path, environment: dict[str, str]) -> Path:
    python = shutil.which("python3") or sys.executable
    check = subprocess.run([python, "-c", "import mido"], env=environment, capture_output=True)
    if check.returncode == 0:
        return Path(python)
    venv_dir = temporary / "mido-venv"
    venv.EnvBuilder(with_pip=True).create(venv_dir)
    venv_python = venv_dir / "bin" / "python"
    with (temporary / "mido-install.log").open("w", encoding="utf-8") as log:
        subprocess.run([str(venv_python), "-m", "pip", "install", "mido>=1.3,<2"], env=environment,
                       stdout=log, stderr=subprocess.STDOUT, check=True, timeout=180)
    return venv_python


def verify_midi(temporary: Path, score: dict, environment: dict[str, str]) -> dict:
    verifier = temporary / "verify-midi.py"
    expected = temporary / "expected-score.json"
    expected.write_text(json.dumps(score, ensure_ascii=False), encoding="utf-8")
    verifier.write_text(r'''import json, math, sys
from pathlib import Path
import mido

score = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
full = mido.MidiFile(sys.argv[2])
excerpt = mido.MidiFile(sys.argv[3])
ppqn = score["ticks_per_beat"]
tempo = round(60_000_000 / score["tempo_bpm"])
numerator, denominator = map(int, score["time_signature"].split("/"))

def inspect(midi):
    track_names, programs, notes, tempos, meters, ends = [], [], [], [], [], []
    for track_index, track in enumerate(midi.tracks):
        tick = 0
        track_notes = []
        track_name = ""
        for message in track:
            tick += message.time
            if message.type == "track_name":
                try: track_name = message.name.encode("latin-1").decode("utf-8")
                except (UnicodeEncodeError, UnicodeDecodeError): track_name = message.name
            elif message.type == "program_change": programs.append((track_index, tick, message.channel, message.program))
            elif message.type in {"note_on", "note_off"}: track_notes.append((tick, message.type, message.channel, message.note, message.velocity))
            elif message.type == "set_tempo": tempos.append((track_index, tick, message.tempo))
            elif message.type == "time_signature": meters.append((track_index, tick, message.numerator, message.denominator))
        track_names.append(track_name); notes.append(track_notes); ends.append(tick)
    return {"track_names": track_names, "programs": programs, "notes": notes, "tempos": tempos, "meters": meters, "ends": ends}

def expected_notes(start, end):
    result = []
    for track in score["tracks"]:
        events = []
        for note in track["notes"]:
            clipped_start = max(note["start"], start)
            clipped_end = min(note["start"] + note["duration"], end)
            if clipped_end <= clipped_start: continue
            events.append((round((clipped_start-start)*ppqn), "note_on", track["channel"], note["pitch"], note["velocity"]))
            events.append((round((clipped_end-start)*ppqn), "note_off", track["channel"], note["pitch"], 0))
        result.append(sorted(events))
    return result

full_i, excerpt_i = inspect(full), inspect(excerpt)
full_ticks = round(score["total_beats"] * ppqn)
excerpt_ticks = round((%d - %d) * ppqn)
expected_programs = [(i + 1, 0, track["channel"], track["program"]) for i, track in enumerate(score["tracks"])]
checks = {
    "full_format": full.type == 1 and full.ticks_per_beat == ppqn,
    "excerpt_format": excerpt.type == 1 and excerpt.ticks_per_beat == ppqn,
    "track_names": full_i["track_names"] == [score["title"], *[t["name"] for t in score["tracks"]]],
    "excerpt_track_names": excerpt_i["track_names"] == [f'{score["title"]} - %s', *[t["name"] for t in score["tracks"]]],
    "programs": full_i["programs"] == expected_programs and excerpt_i["programs"] == expected_programs,
    "tempo": full_i["tempos"] == [(0, 0, tempo)] and excerpt_i["tempos"] == [(0, 0, tempo)],
    "meter": full_i["meters"] == [(0, 0, numerator, denominator)] and excerpt_i["meters"] == [(0, 0, numerator, denominator)],
    "full_duration": max(full_i["ends"]) == full_ticks and math.isclose(full.length, score["duration_seconds"], abs_tol=.0001),
    "excerpt_duration": max(excerpt_i["ends"]) == excerpt_ticks and excerpt_ticks < full_ticks,
    "full_notes": [sorted(n) for n in full_i["notes"][1:]] == expected_notes(0, score["total_beats"]),
    "excerpt_notes": [sorted(n) for n in excerpt_i["notes"][1:]] == expected_notes(%d, %d),
}
report = {"ok": all(checks.values()), "checks": checks, "full": full_i, "excerpt": excerpt_i,
          "full_ticks": full_ticks, "excerpt_ticks": excerpt_ticks, "full_seconds": full.length, "excerpt_seconds": excerpt.length}
print(json.dumps(report, ensure_ascii=False))
if not report["ok"]: raise SystemExit(1)
''' % (SECTION_END, SECTION_START, SECTION_NAME, SECTION_START, SECTION_END), encoding="utf-8")
    python = ensure_mido(temporary, environment)
    result = subprocess.run([str(python), str(verifier), str(expected), str(temporary / "full-song.mid"),
                             str(temporary / "excerpt.mid")], env=environment, capture_output=True, text=True)
    (temporary / "midi-verification.log").write_text(result.stdout + result.stderr, encoding="utf-8")
    if result.returncode:
        raise RuntimeError("Independent mido verification failed; see midi-verification.log")
    return json.loads(result.stdout)


def main() -> None:
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix="draft-resume-smoke-", dir=temp_root))
    runtime = temp_root / f"r{os.getpid():x}"
    runtime.mkdir()
    profile = temporary / "chromium-profile"
    profile.mkdir()
    environment = {
        **os.environ, "CI": "1", "TMPDIR": str(runtime), "TMP": str(runtime), "TEMP": str(runtime),
        "npm_config_cache": str(temp_root / "npm-cache"), "PIP_CACHE_DIR": str(temp_root / "pip-cache"),
        "NODE_COMPILE_CACHE": str(temp_root / "node-compile-cache"), "PYTHONDONTWRITEBYTECODE": "1",
    }
    original = EXAMPLE.read_bytes()
    try:
        blank, populated, score = prepare_fixtures(temporary)
        prepare_dependencies(temporary, environment, temp_root)
        port = free_port()
        url = f"http://127.0.0.1:{port}"
        setup_driver = temporary / "setup-driver.mjs"
        recovery_driver = temporary / "recovery-driver.mjs"
        setup_driver.write_text(SETUP_DRIVER, encoding="utf-8")
        recovery_driver.write_text(RECOVERY_DRIVER, encoding="utf-8")
        common = {
            "frontend": str(FRONTEND), "artifacts": str(temporary), "profile": str(profile), "url": url,
            "chromium": cached_chromium(environment), "blank_fixture": str(blank), "populated_fixture": str(populated),
            "blank_title": "空白草稿 · 清晨", "populated_title": "雨后片段 · 继续编曲", "section_name": SECTION_NAME,
            "section_start": SECTION_START, "section_end": SECTION_END, "chord_key": "D major", "chord_octave": 4,
            "draft_storage_key": DRAFT_STORAGE_KEY, "project_storage_key": PROJECT_STORAGE_KEY,
        }
        setup_config = temporary / "setup-config.json"
        setup_config.write_text(json.dumps(common, ensure_ascii=False), encoding="utf-8")
        run_phase(temporary, environment, setup_config, setup_driver, url, "setup")
        setup_evidence = json.loads((temporary / "setup-evidence.json").read_text(encoding="utf-8"))

        recovery_config = temporary / "recovery-config.json"
        recovery_config.write_text(json.dumps({
            **common, "project_baseline": setup_evidence["project_baseline"], "expected_score": score,
            "song_title": score["title"], "excerpt_title": f"{score['title']}---{SECTION_NAME}",
        }, ensure_ascii=False), encoding="utf-8")
        run_phase(temporary, environment, recovery_config, recovery_driver, url, "recovery")
        independent = verify_midi(temporary, score, environment)
        assert EXAMPLE.read_bytes() == original, "Repository source fixture was modified"
        summary = {
            "entry": "real persistent Chromium /#/workstation, Vite and browser restarted between phases",
            "setup": setup_evidence,
            "recovery": json.loads((temporary / "recovery-evidence.json").read_text(encoding="utf-8")),
            "independent_mido": independent,
            "source_sha256": hashlib.sha256(original).hexdigest(),
        }
        (temporary / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except Exception as error:
        (temporary / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"草稿恢复烟测失败；日志、截图、trace 与中间文件保留在：{temporary}", file=sys.stderr)
        raise
    finally:
        shutil.rmtree(runtime, ignore_errors=True)
    print("草稿恢复烟测通过：空白/有内容命名草稿独立保存，浏览器与 Vite 重启后恢复；项目存储未覆盖；段落试听和完整/选段 MIDI 独立校验通过。")
    print(f"烟测产物：{temporary}")


if __name__ == "__main__":
    main()
