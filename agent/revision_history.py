"""Content-addressed arrangement history with branch comparison."""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
from collections import defaultdict
from pathlib import Path
from typing import Any

from agent.music_theory.analysis import bar_beats


def sha256_json(value: Any) -> str:
    """Hash canonical UTF-8 JSON using Python's finite-number representation."""
    payload = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _track_key(track: dict) -> tuple:
    return ("id", track["id"]) if "id" in track else ("channel", track["channel"], track["name"])


def _pair_notes(old: list[dict], new: list[dict]) -> tuple[list[dict], list[dict], list[dict]]:
    """Match IDs first, then exact values, then unambiguous onset or pitch."""
    remaining_old, remaining_new = list(old), list(new)
    changed = []
    for get_key in (lambda n: ("id", n["id"]) if "id" in n else None,
                    sha256_json,
                    lambda n: ("start", n["start"]) if "id" not in n else None,
                    lambda n: ("pitch", n["pitch"]) if "id" not in n else None):
        before_by, after_by = defaultdict(list), defaultdict(list)
        for n in remaining_old:
            before_by[get_key(n)].append(n)
        for n in remaining_new:
            after_by[get_key(n)].append(n)
        matched_before, matched_after = [], []
        for key, before in before_by.items():
            after = after_by.get(key, [])
            if key is None or not after or (len(before) != 1 or len(after) != 1) and get_key != sha256_json:
                continue
            for a, b in zip(before, after, strict=False):
                matched_before.append(a)
                matched_after.append(b)
                if a != b:
                    changed.append({"before": a, "after": b})
        # Use identities so equally valued duplicate notes can be matched one at a time.
        old_ids, new_ids = {id(n) for n in matched_before}, {id(n) for n in matched_after}
        remaining_old = [n for n in remaining_old if id(n) not in old_ids]
        remaining_new = [n for n in remaining_new if id(n) not in new_ids]
    return remaining_old, remaining_new, changed


def diff_scores(before: dict, after: dict) -> dict:
    """Compare any two snapshots and report affected tracks, measures and notes."""
    old_length, new_length = (bar_beats(s["time_signature"]) for s in (before, after))
    baked_before, baked_after = copy.deepcopy(before), copy.deepcopy(after)
    old_tracks = {_track_key(t): t for t in baked_before.pop("tracks")}
    new_tracks = {_track_key(t): t for t in baked_after.pop("tracks")}
    metadata = {k: {"before": baked_before.get(k), "after": baked_after.get(k)}
                for k in sorted(baked_before.keys() | baked_after.keys()) if baked_before.get(k) != baked_after.get(k)}
    changed_bars: set[int] = set()
    tracks = []

    def touch(n: dict, size: float) -> None:
        first, last = int(n["start"] // size), int((n["start"] + n["duration"] - 1e-9) // size)
        changed_bars.update(range(first + 1, last + 2))

    for key in dict.fromkeys([*old_tracks, *new_tracks]):
        a, b = old_tracks.get(key, {}), new_tracks.get(key, {})
        removed, added, modified = _pair_notes(a.get("notes", []), b.get("notes", []))
        track_metadata = {k: {"before": a.get(k), "after": b.get(k)}
                          for k in sorted((a.keys() | b.keys()) - {"notes"}) if a.get(k) != b.get(k)}
        if not (removed or added or modified or track_metadata):
            continue
        for note in removed + [m["before"] for m in modified]:
            touch(note, old_length)
        for note in added + [m["after"] for m in modified]:
            touch(note, new_length)
        tracks.append({"name": (b or a)["name"], "channel": (b or a)["channel"], "metadata": track_metadata,
                       "added": added, "removed": removed, "modified": modified})
    return {"metadata": metadata, "changed_bars": sorted(changed_bars), "tracks": tracks}


class RevisionHistory:
    """Version tree whose node IDs link immutable scores, plans and parent IDs."""

    def __init__(self, payload: dict | None = None) -> None:
        self.nodes: dict[str, dict] = {}
        self.head: str | None = None
        if payload is not None:
            if payload.get("version") != 1:
                raise ValueError("unsupported revision history schema")
            for node in payload["nodes"]:
                claimed = node["id"]
                actual = self.add(node["music"], plan=node["plan"], parent_id=node["parent_id"], root=True)
                if claimed != actual or node != self.nodes[actual]:
                    raise ValueError(f"invalid revision evidence: {claimed}")
            head = payload["head"]
            if head is not None and head not in self.nodes:
                raise ValueError("unknown revision history head")
            self.head = head

    def add(self, music: dict, *, plan: dict | None = None, parent_id: str | None = None, root: bool = False) -> str:
        parent_id = parent_id if root or parent_id is not None else self.head
        if parent_id is not None and parent_id not in self.nodes:
            raise ValueError(f"unknown parent version: {parent_id}")
        music, plan = copy.deepcopy(music), copy.deepcopy(plan)
        hashes = {"music_sha256": sha256_json(music), "plan_sha256": sha256_json(plan), "parent_id": parent_id}
        identifier = sha256_json(hashes)
        self.nodes[identifier] = {"id": identifier, **hashes, "title": music["title"], "music": music, "plan": plan,
                                  "diff": diff_scores(self.nodes[parent_id]["music"], music) if parent_id else None}
        self.head = identifier
        return identifier

    def compare(self, before_id: str, after_id: str) -> dict:
        return diff_scores(self.nodes[before_id]["music"], self.nodes[after_id]["music"])

    def to_dict(self) -> dict:
        return copy.deepcopy({"version": 1, "nodes": list(self.nodes.values()), "head": self.head})


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("history", type=Path)
    parser.add_argument("before", nargs="?")
    parser.add_argument("after", nargs="?")
    args = parser.parse_args()
    history = RevisionHistory(json.loads(args.history.read_text(encoding="utf-8")))
    if bool(args.before) != bool(args.after):
        parser.error("supply both version IDs to compare")
    result = history.compare(args.before, args.after) if args.before else {"valid": True, "head": history.head}
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
