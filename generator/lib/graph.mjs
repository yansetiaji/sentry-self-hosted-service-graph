// AI agents: read AGENTS.md (root of the service-graph folder) before editing.
//
// Small graph builder with deterministic ids. Adding the same edge twice
// merges labels/evidence instead of duplicating it.
export class GraphBuilder {
  constructor(edgeTypes, nodeKinds) {
    this.edgeTypes = edgeTypes;
    this.nodeKinds = nodeKinds;
    this.nodeMap = new Map();
    this.edgeMap = new Map();
    this.errors = [];
  }

  addNode(id, data) {
    if (!data.kind || !this.nodeKinds[data.kind]) this.errors.push(`node ${id}: unknown kind "${data.kind}"`);
    const existing = this.nodeMap.get(id);
    if (existing) {
      Object.assign(existing, { ...data, attrs: { ...(existing.attrs || {}), ...(data.attrs || {}) } });
      return existing;
    }
    const node = { id, ...data };
    this.nodeMap.set(id, node);
    return node;
  }

  hasNode(id) {
    return this.nodeMap.has(id);
  }

  node(id) {
    return this.nodeMap.get(id);
  }

  // data: { label, evidence[], confidence, rationale?, access?, conditional?, ... }
  addEdge(type, source, target, data = {}) {
    if (!this.edgeTypes[type]) this.errors.push(`edge ${source} → ${target}: unknown type "${type}"`);
    const suffix = data.idSuffix ? `#${data.idSuffix}` : data.conditional ? '#conditional' : '';
    const id = `${type}:${source}->${target}${suffix}`;
    const { idSuffix, ...rest } = data;
    const existing = this.edgeMap.get(id);
    if (existing) {
      const labels = new Set([...(existing.labels || []), ...(rest.label ? [rest.label] : [])]);
      existing.labels = [...labels];
      existing.label = existing.labels.join(' · ');
      existing.evidence = [...new Set([...(existing.evidence || []), ...(rest.evidence || [])])];
      if (rest.confidence && rank(rest.confidence) > rank(existing.confidence)) existing.confidence = rest.confidence;
      if (rest.rationale && !existing.rationale) existing.rationale = rest.rationale;
      return existing;
    }
    const edge = {
      id,
      type,
      source,
      target,
      ...rest,
      labels: rest.label ? [rest.label] : [],
      evidence: [...new Set(rest.evidence || [])],
    };
    this.edgeMap.set(id, edge);
    return edge;
  }

  nodes() {
    return [...this.nodeMap.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  edges() {
    return [...this.edgeMap.values()].sort((a, b) => a.id.localeCompare(b.id));
  }
}

// Higher = stronger evidence; when merging, keep the strongest.
function rank(c) {
  return { inferred: 1, code: 2, config: 3 }[c] ?? 0;
}
