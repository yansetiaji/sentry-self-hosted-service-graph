#!/usr/bin/env python3
# AI agents: read AGENTS.md (root of the service-graph folder) before editing.
#
# Summarizes what changed between two graph-data.json files (e.g. before and
# after an image-tag bump): added/removed nodes and edges, and topic or table
# status changes. Derived summary edges (agg-*) are ignored.
#
# Usage: python3 -I diff-graph.py OLD/graph-data.json NEW/graph-data.json
import json
import sys

if len(sys.argv) != 3:
    sys.exit("usage: diff-graph.py <old graph-data.json> <new graph-data.json>")
old = json.load(open(sys.argv[1], encoding="utf-8"))
new = json.load(open(sys.argv[2], encoding="utf-8"))


def nodes(d):
    return {n["id"]: n for n in d["nodes"]}


def edges(d):
    return {e["id"]: e for e in d["edges"] if not e["type"].startswith("agg-")}


on, nn = nodes(old), nodes(new)
oe, ne = edges(old), edges(new)
print(f"meta: {old['meta'].get('imageTag')} -> {new['meta'].get('imageTag')}")
for title, a, b in (("nodes", on, nn), ("edges", oe, ne)):
    added = sorted(set(b) - set(a))
    removed = sorted(set(a) - set(b))
    print(f"\n{title}: +{len(added)} -{len(removed)}")
    for i in added:
        print(f"  + {i}")
    for i in removed:
        print(f"  - {i}")
changed = [(i, on[i].get("status"), nn[i].get("status")) for i in sorted(set(on) & set(nn)) if on[i].get("status") != nn[i].get("status")]
print(f"\nstatus changes: {len(changed)}")
for i, a, b in changed:
    print(f"  ~ {i}: {a} -> {b}")
