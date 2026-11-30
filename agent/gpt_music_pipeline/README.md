# Python music pipeline

This component converts prompts or supplied symbolic scores into validated `music_json`, MIDI, and optionally WAV. Set provider credentials through environment variables. No credentials are included in this repository.

## Install

Python 3.12 or newer is recommended. From the repository root:

```sh
python -m venv .venv
. .venv/bin/activate
python -m pip install -r agent/gpt_music_pipeline/requirements.txt
```

On Windows, activate `.venv\\Scripts\\activate` instead. For deterministic offline generation and analysis, install `agent/requirements-dev.txt` and use `python -m agent.generators` from the repository root; no provider key, FluidSynth, or SoundFont is needed.

## Provider configuration

```sh
export MUSIC_API_KEY='your-provider-key'
export MUSIC_API_BASE_URL='https://api.openai.com/v1'
export MUSIC_MODEL='provider-model-name'
```

## Generate and validate

```sh
python agent/gpt_music_pipeline/run_music_pipeline.py \\
  --request 'An original calm piano theme' --duration 30 \\
  --output-name calm-piano --style classical
python agent/gpt_music_pipeline/validate_music_json.py \\
  agent/gpt_music_pipeline/outputs/calm-piano.json
```

Generated files go to the ignored `outputs/` directory. MIDI conversion is available without audio rendering. WAV rendering needs a FluidSynth executable and a separately licensed General MIDI SoundFont, passed with `--fluidsynth` and `--soundfont`.

## Tests

```sh
python -m pytest agent
ruff check agent
```
