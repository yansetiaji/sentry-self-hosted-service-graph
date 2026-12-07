// AI agents: read AGENTS.md (root of the service-graph folder) before editing.
//
// Evidence strings → structured, linkable references.
//   "<repo>@<ref>:<path>[:<line>]"        upstream file
//   "self-hosted:<path>[:<line>]"         file in this repo
//   "self-hosted:docker-compose.yml#svc"  line of service `svc`
//   "self-hosted:<path>?<text>"           first line containing <text>
// Local anchors are resolved against the working tree; failures are
// collected as validation errors so drift is caught on upgrades.
import fs from 'node:fs';
import path from 'node:path';

export class EvidenceResolver {
  constructor({ repoRoot, repos, selfHostedRef, serviceLines, upstreamDir }) {
    this.repoRoot = repoRoot;
    this.repos = repos;
    this.selfHostedRef = selfHostedRef;
    this.serviceLines = serviceLines;
    this.upstreamDir = upstreamDir;
    this.cache = new Map();
    this.fileCache = new Map();
    this.errors = [];
    this.warnings = [];
  }

  readLocal(p) {
    if (!this.fileCache.has(p)) {
      const abs = path.join(this.repoRoot, p);
      this.fileCache.set(p, fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8').split(/\r?\n/) : null);
    }
    return this.fileCache.get(p);
  }

  resolve(raw, where = '') {
    const key = raw;
    if (this.cache.has(key)) return this.cache.get(key);
    const result = this.#resolve(raw, where);
    this.cache.set(key, result);
    return result;
  }

  #resolve(raw, where) {
    if (typeof raw !== 'string' || !raw) {
      this.errors.push(`evidence must be a non-empty string (${where})`);
      return { raw: String(raw), display: String(raw), url: null };
    }
    if (raw.startsWith('self-hosted:')) return this.#resolveLocal(raw.slice('self-hosted:'.length), raw, where);
    const m = raw.match(/^([a-z0-9-]+)@([^:]+):(.+?)(?::(\d+))?$/);
    if (!m) {
      this.errors.push(`unparseable evidence "${raw}" (${where})`);
      return { raw, display: raw, url: null };
    }
    const [, repo, ref, p, line] = m;
    if (!this.repos[repo]) this.errors.push(`unknown repo "${repo}" in evidence "${raw}" (${where})`);
    if (this.upstreamDir) {
      const abs = path.join(this.upstreamDir, repo, p);
      if (!fs.existsSync(abs)) this.warnings.push(`upstream path not found in --upstream-dir: ${repo}/${p} (${where})`);
      else if (line && fs.statSync(abs).isFile()) {
        const n = fs.readFileSync(abs, 'utf8').split(/\r?\n/).length;
        if (Number(line) > n) this.warnings.push(`line ${line} beyond end of ${repo}/${p} (${n} lines) (${where})`);
      }
    }
    const isFile = /\.[a-z0-9]+$/i.test(p);
    const url = this.repos[repo] ? `${this.repos[repo]}/${isFile ? 'blob' : 'tree'}/${ref}/${p}${line ? `#L${line}` : ''}` : null;
    return { raw, repo, ref, path: p, line: line ? Number(line) : null, display: `${repo}@${ref} · ${p}${line ? `:${line}` : ''}`, url };
  }

  #resolveLocal(spec, raw, where) {
    let p = spec;
    let line = null;
    let anchor = null;
    let search = null;
    const q = spec.indexOf('?');
    const h = spec.indexOf('#');
    if (q > 0) {
      p = spec.slice(0, q);
      search = spec.slice(q + 1);
    } else if (h > 0) {
      p = spec.slice(0, h);
      anchor = spec.slice(h + 1);
    } else {
      const m = spec.match(/^(.+?):(\d+)$/);
      if (m) {
        p = m[1];
        line = Number(m[2]);
      }
    }
    const lines = this.readLocal(p);
    if (!lines) {
      this.errors.push(`local evidence file missing: ${p} (${raw}; ${where})`);
    } else if (anchor) {
      line = p === 'docker-compose.yml' ? this.serviceLines[anchor] ?? null : null;
      if (!line) this.errors.push(`service anchor #${anchor} not found in ${p} (${where})`);
    } else if (search) {
      const idx = lines.findIndex((l) => l.includes(search));
      if (idx < 0) this.errors.push(`text "${search}" not found in ${p} (${where})`);
      else line = idx + 1;
    } else if (line && line > lines.length) {
      this.errors.push(`line ${line} beyond end of ${p} (${where})`);
    }
    const base = this.repos['self-hosted'];
    const url = base && this.selfHostedRef ? `${base}/blob/${this.selfHostedRef}/${p}${line ? `#L${line}` : ''}` : null;
    return { raw, repo: 'self-hosted', ref: this.selfHostedRef, path: p, line, local: true, display: `self-hosted · ${p}${line ? `:${line}` : ''}`, url };
  }
}
