#!/usr/bin/env python3
# AI agents: read AGENTS.md (root of the service-graph folder) before editing.
#
# Lists the table-level operations of every Snuba migration (forward direction
# only) so the ClickHouse inventory in facts-<tag>.mjs can be refreshed.
# Files are parsed with `ast` as data; nothing is imported or executed.
# Dynamic names (f-strings, helpers) are printed as <expressions>: resolve
# those by reading the migration.
#
# Usage: python3 -I scan-snuba-migrations.py <snuba-checkout>/snuba/snuba_migrations
import ast, sys, os, glob

root = sys.argv[1]  # .../snuba/snuba/snuba_migrations
groups = [g for g in sorted(os.listdir(root)) if os.path.isdir(os.path.join(root, g)) and not g.startswith('_')]
OPS = {"CreateTable", "CreateMaterializedView", "DropTable", "RenameTable", "RunSql", "RunSqlAsCode", "InsertIntoSelect", "TruncateTable"}
KW = ("storage_set", "table_name", "view_name", "destination_table_name", "old_table_name", "new_table_name", "target", "engine", "query", "statement")

def short(node):
    try:
        s = ast.unparse(node)
    except Exception:
        s = "?"
    s = " ".join(s.split())
    return s if len(s) < 160 else s[:157] + "..."

for g in groups:
    files = sorted(glob.glob(os.path.join(root, g, "[0-9][0-9][0-9][0-9]_*.py")))
    print(f"##### GROUP {g} ({len(files)} migrations)")
    for f in files:
        tree = ast.parse(open(f).read(), f)
        found = []
        parents = {}
        for par in ast.walk(tree):
            for ch in ast.iter_child_nodes(par):
                parents[ch] = par
        def enclosing_fn(n):
            while n in parents:
                n = parents[n]
                if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    return n.name
            return "<module>"
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and not enclosing_fn(node).startswith("backwards"):
                fn = node.func
                name = fn.attr if isinstance(fn, ast.Attribute) else (fn.id if isinstance(fn, ast.Name) else None)
                if name in OPS:
                    kws = {k.arg: k.value for k in node.keywords if k.arg in KW}
                    parts = []
                    for k in ("target", "table_name", "view_name", "destination_table_name", "old_table_name", "new_table_name"):
                        if k in kws:
                            v = kws[k]
                            val = v.value if isinstance(v, ast.Constant) else "<" + short(v) + ">"
                            if k == "target":
                                val = short(v).replace("OperationTarget.", "")
                            parts.append(f"{k}={val}")
                    if name == "CreateTable" and "engine" in kws:
                        parts.append("engine=" + short(kws["engine"]).split("(")[0])
                    if name in ("RunSql", "RunSqlAsCode") and "statement" in kws:
                        parts.append("sql=" + short(kws["statement"])[:110])
                    if name == "CreateMaterializedView" and "query" in kws:
                        q = short(kws["query"])
                        i = q.upper().find("FROM ")
                        parts.append("from=" + (q[i+5:i+60] if i >= 0 else q[:60]))
                    found.append(f"    {node.lineno:4d} {name}: " + ", ".join(parts))
        # also report usages of template helpers (metrics/eap templates)
        helpers = sorted({n.func.attr if isinstance(n.func, ast.Attribute) else n.func.id for n in ast.walk(tree) if isinstance(n, ast.Call) and isinstance(getattr(n, 'func', None), (ast.Attribute, ast.Name)) and (getattr(n.func, 'attr', None) or getattr(n.func, 'id', '')).startswith(('get_', 'create_', 'drop_', 'generate_', 'build_')) and (getattr(n.func, 'attr', None) or getattr(n.func, 'id', '')) not in ('get_forward_migrations_local',)})
        tag = os.path.basename(f)[:-3]
        if found or helpers:
            print(f"  {tag}" + (f"   [helpers: {', '.join(helpers)}]" if helpers else ""))
            for line in found:
                print(line)
