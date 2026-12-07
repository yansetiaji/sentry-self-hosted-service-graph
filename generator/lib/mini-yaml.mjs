// AI agents: read AGENTS.md (root of the service-graph folder) before editing.
//
// Minimal block-YAML reader (zero dependencies) for the small, regular YAML
// files this generator reads: `taskbroker/config.yml` and the
// sentry-kafka-schemas `topics/*.yaml` files.
//
// Supported: nested block mappings, block sequences (scalars or mappings),
// scalars (plain, "double", 'single', numbers, booleans, null), and `#`
// comments. Flow collections (`[a, b]`, `{a: 1}`) and multi-line scalars are
// returned as their raw text. Anchors, aliases and tags are NOT supported;
// docker-compose.yml is never parsed with this — `docker compose config`
// renders it to JSON instead.

function stripComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function parseScalar(raw) {
  const v = raw.trim();
  if (v === '' || v === '~' || v === 'null') return null;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?\d+$/.test(v)) return Number(v);
  if (/^-?\d+\.\d+$/.test(v)) return Number(v);
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1);
  }
  // Simple flow collections only: `[]`, `[a, b]` (no nesting) and `{}`.
  if (v === '{}') return {};
  if (v.startsWith('[') && v.endsWith(']') && !/[[\]{}]/.test(v.slice(1, -1))) {
    const inner = v.slice(1, -1).trim();
    return inner ? inner.split(',').map((x) => parseScalar(x)) : [];
  }
  return v;
}

function tokenize(text) {
  const out = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = stripComment(rawLine).replace(/\s+$/, '');
    if (!line.trim() || line.trim() === '---') continue;
    const indent = line.length - line.trimStart().length;
    out.push({ indent, text: line.trim() });
  }
  return out;
}

function splitKeyValue(text) {
  // "key: value" or "key:" — keys in our files never contain ": ".
  const m = text.match(/^("[^"]*"|'[^']*'|[^:]+?):(?:\s+(.*))?$/);
  if (!m) return null;
  return { key: parseScalar(m[1]), value: m[2] === undefined ? undefined : m[2] };
}

function parseBlock(lines, start, indent) {
  // Returns [value, nextIndex]
  if (start >= lines.length) return [null, start];
  const first = lines[start];
  if (first.text.startsWith('- ') || first.text === '-') {
    const arr = [];
    let i = start;
    while (i < lines.length && lines[i].indent === indent && (lines[i].text.startsWith('- ') || lines[i].text === '-')) {
      const itemText = lines[i].text === '-' ? '' : lines[i].text.slice(2);
      const kv = itemText ? splitKeyValue(itemText) : null;
      if (kv && !itemText.startsWith('"') && !itemText.startsWith("'")) {
        // Sequence of mappings: re-parse the item as a mapping at a deeper indent.
        const childIndent = indent + 2;
        const synthetic = [{ indent: childIndent, text: itemText }];
        let j = i + 1;
        while (j < lines.length && lines[j].indent > indent) {
          synthetic.push(lines[j]);
          j++;
        }
        const [obj] = parseBlock(synthetic, 0, childIndent);
        arr.push(obj);
        i = j;
      } else if (itemText) {
        arr.push(parseScalar(itemText));
        i++;
      } else {
        const [child, next] = parseBlock(lines, i + 1, lines[i + 1] ? lines[i + 1].indent : indent + 2);
        arr.push(child);
        i = next;
      }
    }
    return [arr, i];
  }
  const obj = {};
  let i = start;
  while (i < lines.length && lines[i].indent === indent) {
    const kv = splitKeyValue(lines[i].text);
    if (!kv) throw new Error(`mini-yaml: cannot parse line: ${lines[i].text}`);
    if (kv.value !== undefined && /^[|>][-+]?$/.test(kv.value.trim())) {
      // Block scalar (literal "|" keeps newlines, folded ">" joins with spaces).
      const folded = kv.value.trim().startsWith('>');
      const parts = [];
      let j = i + 1;
      while (j < lines.length && lines[j].indent > indent) {
        parts.push(lines[j].text);
        j++;
      }
      obj[kv.key] = parts.join(folded ? ' ' : '\n');
      i = j;
    } else if (kv.value !== undefined && kv.value !== '') {
      obj[kv.key] = parseScalar(kv.value);
      i++;
    } else if (i + 1 < lines.length && lines[i + 1].indent > indent) {
      const [child, next] = parseBlock(lines, i + 1, lines[i + 1].indent);
      obj[kv.key] = child;
      i = next;
    } else if (i + 1 < lines.length && lines[i + 1].indent === indent && lines[i + 1].text.startsWith('- ')) {
      // "key:" followed by a sequence at the same indent (valid YAML).
      const [child, next] = parseBlock(lines, i + 1, indent);
      obj[kv.key] = child;
      i = next;
    } else {
      obj[kv.key] = null;
      i++;
    }
  }
  return [obj, i];
}

export function parseYaml(text) {
  const lines = tokenize(text);
  if (!lines.length) return null;
  const [value] = parseBlock(lines, 0, lines[0].indent);
  return value;
}
