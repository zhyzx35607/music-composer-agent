# Night Bus Pocket

`night-bus-pocket.tap.json` is an original one-bar 4/4 groove at 92 BPM. It places the snare on beats 2 and 4, adds kick pickups just before beats 3 and 1 of the next bar, and varies closed-hat accents across eighth notes. The example selects eighth-note quantization while retaining original timing, so its previews show the syncopated pickups before and after snapping.

Preview both timing choices from the repository root:

```sh
python -m music_composer_agent.tap_rhythm preview examples/tap_rhythm/night-bus-pocket.tap.json
python -m music_composer_agent.tap_rhythm export examples/tap_rhythm/night-bus-pocket.tap.json --timing original --out night-bus-pocket.mid
```

The MIDI uses General MIDI percussion note 36 for kick, 38 for snare, and 42 for closed hi-hat on channel 10. The browser workstation can audition the saved arrangement locally and exports the same percussion mapping without a separate audio service.

Run the browser smoke from the repository root after installing frontend dependencies with `npm ci` in `frontend/`:

```sh
cd frontend
npm run test:e2e -- e2e/tap-rhythm.spec.mjs
```

It enters taps through the recorder's A/S/H keys after its real count-in, checks both timing previews, saves and reopens the composition, inspects the downloaded MIDI note ticks, then imports and auditions that percussion track through the workstation's local Web Audio player.
