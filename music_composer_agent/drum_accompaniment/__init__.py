"""Generate, save, reopen, and export a separate MIDI drum accompaniment."""

from .core import (
    PROJECT_FORMAT,
    add_drum_accompaniment,
    create_project,
    export_midi,
    generate_drum_notes,
    load_project,
    normalize_config,
    save_project,
)

__all__ = [
    "PROJECT_FORMAT",
    "add_drum_accompaniment",
    "create_project",
    "export_midi",
    "generate_drum_notes",
    "load_project",
    "normalize_config",
    "save_project",
]
