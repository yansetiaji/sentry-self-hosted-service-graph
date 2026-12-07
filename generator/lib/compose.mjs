// AI agents: read AGENTS.md (root of the service-graph folder) before editing.
//
// Loads the fully-resolved Compose model with `docker compose config` (read
// only: it renders files, it never creates containers) and normalizes the
// parts the graph needs.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Environment variables that are safe and useful to show (endpoints, sizing).
// Anything else is dropped so secrets from .env / .env.custom never reach the HTML.
const ENV_ALLOWLIST = new Set([
  'SNUBA', 'VROOM', 'SNUBA_SETTINGS', 'CLICKHOUSE_HOST', 'DEFAULT_BROKERS', 'REDIS_HOST',
  'SENTRY_BASE_URL', 'KAFKA_BOOTSTRAP_SERVERS', 'LAUNCHPAD_WORKER_RPC_HOST', 'LAUNCHPAD_WORKER_CONCURRENCY', 'LAUNCHPAD_ENV',
  'TASKBROKER_KAFKA_CLUSTERS__DEFAULT__ADDRESS', 'TASKBROKER_DB_PATH',
  'SENTRY_BUCKET_PROFILES', 'SENTRY_SNUBA_HOST', 'SENTRY_KAFKA_BROKERS_PROFILING', 'SENTRY_KAFKA_BROKERS_OCCURRENCES',
  'UPTIME_CHECKER_RESULTS_KAFKA_CLUSTER', 'UPTIME_CHECKER_REDIS_HOST', 'UPTIME_CHECKER_ALLOW_INTERNAL_IPS', 'UPTIME_CHECKER_FAILURE_RETRIES',
  'DB_HOST', 'DB_NAME', 'DB_USER', 'POOL_MODE', 'MAX_CLIENT_CONN', 'AUTH_TYPE',
  'MAX_MEMORY_USAGE_RATIO', 'MAILNAME',
  'KAFKA_PROCESS_ROLES', 'KAFKA_LOG_RETENTION_HOURS', 'KAFKA_MESSAGE_MAX_BYTES', 'KAFKA_LISTENERS', 'KAFKA_ADVERTISED_LISTENERS',
  'KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR', 'POSTGRES_HOST_AUTH_METHOD', 'SENTRY_EVENT_RETENTION_DAYS', 'COMPOSE_PROFILES',
]);
const SECRETISH = /(secret|password|passwd|token|_key\b|access_key|private)/i;

export function loadComposeModel({ repoRoot, composeJsonFile, envFiles = [], composeFiles = [] }) {
  if (composeJsonFile) {
    return { model: JSON.parse(fs.readFileSync(composeJsonFile, 'utf8')), command: `(read from ${composeJsonFile})` };
  }
  const args = ['compose'];
  for (const f of composeFiles) args.push('-f', f);
  for (const e of envFiles) args.push('--env-file', e);
  // All profiles, so feature-complete services are included; each service keeps its `profiles` key.
  args.push('--profile', 'feature-complete', 'config', '--format', 'json');
  const res = spawnSync('docker', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (res.error) {
    throw new Error(`could not run docker (${res.error.message}). Install the Docker CLI or pass --compose-json <file>.`);
  }
  if (res.status !== 0) {
    throw new Error(`docker ${args.join(' ')} failed:\n${res.stderr}`);
  }
  return { model: JSON.parse(res.stdout), command: `docker ${args.join(' ')}` };
}

function rel(repoRoot, p) {
  if (!p) return p;
  if (path.isAbsolute(p) && p.startsWith(repoRoot)) {
    const r = path.relative(repoRoot, p);
    return r ? `./${r}` : '.';
  }
  return p;
}

function redactTokens(tokens) {
  return tokens.map((t) => (SECRETISH.test(t) && /=/.test(t) ? t.replace(/=.*/, '=<redacted>') : t));
}

function imageTemplate(image) {
  if (!image) return null;
  if (image === 'sentry-self-hosted-local' || image === 'sentry-cleanup-self-hosted-local') return 'x-sentry-defaults';
  if (/getsentry\/snuba:/.test(image)) return 'x-snuba-defaults';
  return null;
}

export function normalizeServices(model, repoRoot) {
  const out = [];
  for (const [name, svc] of Object.entries(model.services || {})) {
    const env = {};
    for (const [k, v] of Object.entries(svc.environment || {})) {
      if (ENV_ALLOWLIST.has(k) && !SECRETISH.test(k) && v !== null && v !== '') env[k] = String(v);
    }
    const dependsOn = Object.entries(svc.depends_on || {}).map(([dep, cfg]) => ({
      name: dep,
      condition: cfg?.condition ?? 'service_started',
      required: cfg?.required ?? true,
      restart: Boolean(cfg?.restart),
    }));
    const volumes = (svc.volumes || []).map((v) => ({
      type: v.type,
      source: v.type === 'bind' ? rel(repoRoot, v.source) : v.source,
      target: v.target,
      readOnly: Boolean(v.read_only),
    }));
    const hc = svc.healthcheck || null;
    let healthcheck = null;
    if (hc && !hc.disable) {
      const test = Array.isArray(hc.test) ? hc.test.filter((t) => t !== 'CMD' && t !== 'CMD-SHELL').join(' ') : String(hc.test || '');
      healthcheck = {
        test: test.length > 160 ? `${test.slice(0, 157)}…` : test,
        kind: /health\.txt|heartbeat/.test(test) ? 'heartbeat file' : /http|wget|curl|check_http/.test(test) ? 'http' : 'command',
        interval: hc.interval ?? null,
      };
    }
    const command = Array.isArray(svc.command) ? redactTokens(svc.command.map(String)) : svc.command ? redactTokens(String(svc.command).split(/\s+/)) : [];
    out.push({
      name,
      image: svc.image ?? null,
      build: svc.build ? { context: rel(repoRoot, svc.build.context), args: svc.build.args ? Object.keys(svc.build.args) : [] } : null,
      template: imageTemplate(svc.image),
      profiles: svc.profiles || [],
      profile: (svc.profiles || []).includes('feature-complete') ? 'feature-complete' : 'always',
      dependsOn,
      command,
      entrypoint: Array.isArray(svc.entrypoint) ? svc.entrypoint.join(' ') : svc.entrypoint ?? null,
      environment: env,
      ports: (svc.ports || []).map((p) => `${p.published ?? ''}:${p.target}/${p.protocol ?? 'tcp'}`),
      volumes,
      healthcheck,
      restart: svc.restart ?? null,
      ulimitNofile: svc.ulimits?.nofile?.soft ?? null,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function normalizeTemplates(model, repoRoot) {
  const templates = {};
  for (const key of ['x-sentry-defaults', 'x-snuba-defaults']) {
    const t = model[key];
    if (!t) continue;
    templates[key] = {
      dependsOn: Object.entries(t.depends_on || {}).map(([dep, cfg]) => ({ name: dep, condition: cfg?.condition ?? 'service_started' })),
      // Template volumes are short-syntax strings ("sentry-data:/data", "./sentry:/etc/sentry", "./geoip:/geoip:ro").
      volumes: (t.volumes || []).map((v) => {
        if (typeof v !== 'string') return { source: rel(repoRoot, v.source), target: v.target, readOnly: Boolean(v.read_only) };
        const [source, target, mode] = v.split(':');
        return { source: source.startsWith('.') ? `./${path.normalize(source)}`.replace('././', './') : source, target, readOnly: mode === 'ro' };
      }),
    };
  }
  return templates;
}

export function normalizeVolumes(model) {
  return Object.entries(model.volumes || {})
    .map(([key, v]) => ({ key, name: v.name ?? key, external: Boolean(v.external) }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

// Line numbers of top-level service keys in docker-compose.yml (for evidence anchors).
export function serviceLines(composeText) {
  const lines = composeText.split(/\r?\n/);
  const map = {};
  let inServices = false;
  lines.forEach((line, i) => {
    if (/^services:\s*$/.test(line)) inServices = true;
    else if (/^\S/.test(line) && !/^services:/.test(line)) inServices = inServices && false;
    const m = line.match(/^ {2}([a-z0-9][a-z0-9_-]*):\s*$/);
    if (inServices && m && !(m[1] in map)) map[m[1]] = i + 1;
  });
  return map;
}
