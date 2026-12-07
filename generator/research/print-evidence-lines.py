#!/usr/bin/env python3
# AI agents: read AGENTS.md (root of the service-graph folder) before editing.
#
# Prints the source line behind every line-anchored upstream evidence
# reference in graph-data.json, so you can eyeball that each one still points
# at the right code after an upgrade. Reads files as text only.
#
# Usage: python3 -I print-evidence-lines.py service-graph/graph-data.json <upstream-dir>
#   <upstream-dir> contains one checkout per repo: <upstream-dir>/<repo>/...
import json
import os
import sys

if len(sys.argv) != 3:
    sys.exit("usage: print-evidence-lines.py <graph-data.json> <upstream-dir>")
graph_path, upstream = sys.argv[1], sys.argv[2]
data = json.load(open(graph_path, encoding="utf-8"))
rows = []
missing = 0
for raw, ev in sorted(data["evidence"].items()):
    if ev.get("local") or not ev.get("line"):
        continue
    path = os.path.join(upstream, ev["repo"], ev["path"])
    try:
        lines = open(path, encoding="utf-8", errors="replace").read().split("\n")
        text = lines[ev["line"] - 1].strip()
    except (OSError, IndexError) as exc:
        text = f"<<missing: {exc}>>"
        missing += 1
    rows.append(f"{ev['repo']}:{ev['path']}:{ev['line']}\n    {text[:140]}")
print("\n".join(rows))
print(f"\n{len(rows)} line-anchored references, {missing} missing")
sys.exit(1 if missing else 0)
