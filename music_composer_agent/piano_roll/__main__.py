"""Import or export a saveable piano-roll project."""

from __future__ import annotations

import argparse
from pathlib import Path

from .core import export_midi, import_midi, load_project, save_project


def main() -> int:
    parser = argparse.ArgumentParser(description="Import and export piano-roll MIDI projects")
    commands = parser.add_subparsers(dest="command", required=True)

    import_command = commands.add_parser("import", help="save a selected MIDI track as a project")
    import_command.add_argument("midi", type=Path)
    import_command.add_argument("--track", type=int, required=True, help="zero-based melodic track")
    import_command.add_argument("--out", type=Path, required=True, help="project JSON path")

    export_command = commands.add_parser("export", help="export project notes to a MIDI file")
    export_command.add_argument("project", type=Path)
    export_command.add_argument("--out", type=Path, required=True, help="output MIDI path")

    args = parser.parse_args()
    if args.command == "import":
        project = import_midi(args.midi.read_bytes(), args.track)
        save_project(project, args.out)
        print(f"Saved {len(project['notes'])} notes from track {args.track} to {args.out}")
    else:
        args.out.write_bytes(export_midi(load_project(args.project)))
        print(f"Exported {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
