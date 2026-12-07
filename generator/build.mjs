#!/usr/bin/env node
// AI agents: read AGENTS.md (root of the service-graph folder) before editing.
//
// Builds service-graph/graph-data.json and service-graph/sentry-self-hosted-graph.html
// from (1) the resolved Compose model (`docker compose config`, read-only),
// (2) taskbroker/config.yml, (3) snapshots in generator/data/, and
// (4) curated upstream facts in generator/facts-<tag>.mjs.
//
// Usage: node service-graph/generator/build.mjs [--check] [--compose-json f]
//        [--env-file f]... [--compose-file f]... [--out dir] [--upstream-dir dir]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { loadComposeModel, normalizeServices, normalizeTemplates, normalizeVolumes, serviceLines } from './lib/compose.mjs';
import { classifyCommand } from './lib/commands.mjs';
import { EvidenceResolver } from './lib/evidence.mjs';
import { GraphBuilder } from './lib/graph.mjs';
import { parseYaml } from './lib/mini-yaml.mjs';
import { renderHtml } from './lib/render.mjs';
import { EDGE_TYPES, FAMILIES, NODE_KINDS, TRACE_EDGE_TYPES, VIEWS, edgeFamily, nodeFamily } from './lib/views.mjs';
import * as facts from './facts-26.11.0.mjs';

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const out = { 'env-file': [], 'compose-file': [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check' || a === '--quiet') out[a.slice(2)] = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else if (['--compose-json', '--out', '--upstream-dir'].includes(a)) out[a.slice(2)] = argv[++i];
    else if (a === '--env-file' || a === '--compose-file') out[a.slice(2)].push(argv[++i]);
    else throw new Error(`unknown argument: ${a} (see --help)`);
  }
  return out;
}

const HELP = `Build the Sentry self-hosted service graph.

  node service-graph/generator/build.mjs [options]

  --check               validate only; write nothing (exit 1 on errors)
  --compose-json FILE   use a pre-rendered \`docker compose config --format json\`
  --env-file FILE       pass to docker compose (repeatable, e.g. .env then .env.custom)
  --compose-file FILE   pass -f to docker compose (repeatable; default: auto-discovery,
                        which includes docker-compose.override.yml)
  --out DIR             output directory (default: service-graph/)
  --upstream-dir DIR    directory with upstream clones (<DIR>/<repo>/…) to verify
                        upstream evidence paths and line numbers
  --quiet               only print errors and the summary line
`;

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  process.stdout.write(HELP);
  process.exit(0);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const graphDir = path.resolve(here, '..');
const repoRoot = path.resolve(graphDir, '..');
const outDir = args.out ? path.resolve(args.out) : graphDir;
const log = (...m) => {
  if (!args.quiet) console.log(...m);
};

function git(...a) {
  const r = spawnSync('git', ['-C', repoRoot, ...a], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------
const { model, command: composeCommand } = loadComposeModel({
  repoRoot,
  composeJsonFile: args['compose-json'],
  envFiles: args['env-file'],
  composeFiles: args['compose-file'],
});
const services = normalizeServices(model, repoRoot);
const svcByName = new Map(services.map((s) => [s.name, s]));
const templates = normalizeTemplates(model, repoRoot);
const volumeList = normalizeVolumes(model);
const composeText = fs.readFileSync(path.join(repoRoot, 'docker-compose.yml'), 'utf8');
const svcLines = serviceLines(composeText);
const taskbrokerCfg = parseYaml(fs.readFileSync(path.join(repoRoot, 'taskbroker', 'config.yml'), 'utf8'));
const kafkaMeta = JSON.parse(fs.readFileSync(path.join(here, facts.meta.kafkaTopicsSnapshot), 'utf8'));
const snubaMeta = JSON.parse(fs.readFileSync(path.join(here, facts.meta.snubaStoragesSnapshot), 'utf8'));
const envImages = Object.fromEntries(
  fs
    .readFileSync(path.join(repoRoot, '.env'), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.match(/^([A-Z_]+_IMAGE)=(.+)$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
const selfHosted = {
  sha: git('rev-parse', 'HEAD'),
  describe: git('describe', '--tags', '--always', '--dirty'),
};

const errors = [];
const warnings = [];
const ev = new EvidenceResolver({
  repoRoot,
  repos: facts.meta.repos,
  selfHostedRef: selfHosted.sha,
  serviceLines: svcLines,
  upstreamDir: args['upstream-dir'] ? path.resolve(args['upstream-dir']) : null,
});
const g = new GraphBuilder(EDGE_TYPES, NODE_KINDS);
const composeEv = (name) => `self-hosted:docker-compose.yml#${name}`;
const sid = (name) => (name.startsWith('ext:') ? name : `svc:${name}`);

// Storage access edge: w → service→store, r → store→service, rw → service→store (both arrows).
function addAccess(type, serviceId, storeId, access, data) {
  if (access === 'r') return g.addEdge(type, storeId, serviceId, { ...data, access: 'r' });
  return g.addEdge(type, serviceId, storeId, { ...data, access, bidirectional: access === 'rw' || undefined });
}

// ---------------------------------------------------------------------------
// 1. Services, templates, externals, depends_on
// ---------------------------------------------------------------------------
for (const svc of services) {
  const f = facts.services[svc.name];
  if (!f) warnings.push(`service "${svc.name}" is not described in facts.services (custom service?); shown under "Custom".`);
  g.addNode(sid(svc.name), {
    kind: 'service',
    label: svc.name,
    category: f?.category ?? 'custom',
    role: f?.role ?? 'custom service',
    summary: f?.summary ?? 'Service not described in the curated facts (likely added by an override).',
    profile: svc.profile,
    template: svc.template,
    attrs: {
      image: svc.image,
      build: svc.build ? `context ${svc.build.context}${svc.build.args.length ? ` (args: ${svc.build.args.join(', ')})` : ''}` : null,
      command: svc.command.length ? svc.command.join(' ') : '(image default)',
      entrypoint: svc.entrypoint,
      ports: svc.ports,
      healthcheck: svc.healthcheck ? `${svc.healthcheck.kind}: ${svc.healthcheck.test}` : null,
      environment: svc.environment,
      restart: svc.restart,
      ulimitNofile: svc.ulimitNofile,
      profiles: svc.profiles.length ? svc.profiles : ['(none: runs with every profile)'],
    },
    evidence: [composeEv(svc.name)],
  });
}
for (const name of Object.keys(facts.services)) {
  if (!svcByName.has(name)) warnings.push(`facts.services has "${name}" but Compose does not define it (removed by an override?).`);
}

const templateMembers = {};
for (const svc of services) if (svc.template) (templateMembers[svc.template] ||= []).push(svc.name);
for (const [key, tpl] of Object.entries(templates)) {
  const members = templateMembers[key] || [];
  if (!members.length) continue;
  const tid = `tpl:${key}`;
  g.addNode(tid, {
    kind: 'template',
    label: `${key} (${members.length})`,
    summary: `YAML anchor shared by ${members.length} services: same image, depends_on${tpl.volumes.length ? ', volumes' : ''} and environment.`,
    attrs: { members, dependsOn: tpl.dependsOn.map((d) => `${d.name} (${d.condition})`), volumes: tpl.volumes.map((v) => `${v.source}:${v.target}${v.readOnly ? ':ro' : ''}`) },
    evidence: [`self-hosted:docker-compose.yml?${key}:`],
  });
  for (const m of members) g.addEdge('inherits', sid(m), tid, { label: `uses ${key}`, confidence: 'config', evidence: [composeEv(m)] });
  for (const d of tpl.dependsOn) {
    g.addEdge('depends_on', tid, sid(d.name), { label: conditionLabel(d.condition), condition: d.condition, bundled: true, confidence: 'config', evidence: [`self-hosted:docker-compose.yml?${key}:`] });
  }
}
function conditionLabel(c) {
  return c === 'service_healthy' ? 'waits until healthy' : c === 'service_completed_successfully' ? 'waits until completed' : 'waits until started';
}
for (const svc of services) {
  const tpl = svc.template ? templates[svc.template] : null;
  for (const d of svc.dependsOn) {
    const viaTemplate = Boolean(tpl?.dependsOn.find((t) => t.name === d.name && t.condition === d.condition));
    g.addEdge('depends_on', sid(svc.name), sid(d.name), {
      label: `${conditionLabel(d.condition)}${d.restart ? ' · restarts with it' : ''}`,
      condition: d.condition,
      restart: d.restart || undefined,
      viaTemplate: viaTemplate || undefined,
      confidence: 'config',
      evidence: [composeEv(svc.name)],
    });
  }
}
for (const x of facts.externals) {
  g.addNode(x.id, { kind: 'external', label: x.label, summary: x.summary, category: 'external', evidence: [] });
}

// ---------------------------------------------------------------------------
// 2. Kafka: consumers (Compose commands + taskbroker config) and producers (facts)
// ---------------------------------------------------------------------------
const createdBySentry = new Set(Object.keys(kafkaMeta.topics));
const createdBySnuba = new Set(facts.topicCreation.snubaBootstrap.topics);
const allTopics = new Set([...createdBySentry, ...createdBySnuba]);
const topicRef = (t, where) => {
  if (!t) {
    errors.push(`missing topic name (${where})`);
    return 'topic:?';
  }
  if (!allTopics.has(t)) {
    warnings.push(`topic "${t}" (${where}) is not created by install (not in sentry-kafka-schemas or Snuba's Topic enum)`);
    allTopics.add(t);
  }
  return `topic:${t}`;
};
const groups = new Map(); // group → { topics:Set, members:Set, followedBy:Set }
const groupRec = (gname) => {
  if (!groups.has(gname)) groups.set(gname, { topics: new Set(), members: new Set(), followedBy: new Set() });
  return groups.get(gname);
};
function membership(group, topic, service, evidence, label) {
  if (!group) {
    errors.push(`${service}: consumer of ${topic} has no consumer group`);
    return;
  }
  const t = topicRef(topic, `${service} consumer`);
  g.addEdge('kafka-subscribe', t, `cg:${group}`, { label: `consumed by group ${group}`, confidence: 'config', evidence });
  g.addEdge('kafka-member', `cg:${group}`, sid(service), { label: label || `member of ${group}`, confidence: 'config', evidence });
  g.addEdge('kafka-feed', t, sid(service), { label: `via group ${group}${label ? ` — ${label}` : ''}`, confidence: 'config', evidence });
  const r = groupRec(group);
  r.topics.add(topic);
  r.members.add(service);
}
const SN = (p) => `snuba@${facts.TAG}:${p}`;
const storageEv = (st) => SN(st.file);

const consumerInfo = {};
for (const svc of services) {
  const cls = classifyCommand(svc);
  const node = g.node(sid(svc.name));
  const cev = composeEv(svc.name);
  switch (cls.kind) {
    case 'unknown':
      errors.push(`${svc.name}: ${cls.reason}`);
      break;
    case 'sentry-consumer': {
      const def = facts.sentryConsumers[cls.consumer];
      if (!def) {
        errors.push(`${svc.name}: Sentry consumer "${cls.consumer}" is not in facts.sentryConsumers`);
        break;
      }
      membership(cls.group, def.topic, svc.name, [cev, def.evidence], `sentry consumer "${cls.consumer}"`);
      if (def.dlq) {
        g.addEdge('kafka-produce', sid(svc.name), topicRef(def.dlq, svc.name), { label: 'Invalid messages (DLQ, enabled by default)', dlq: true, confidence: 'code', evidence: [def.evidence, facts.sentryDlqEvidence] });
      }
      if (cls.syncTopic) {
        g.addEdge('kafka-sync', topicRef(cls.syncTopic, svc.name), sid(svc.name), { label: `reads commit log; forwards only offsets committed by group ${cls.syncGroup}`, confidence: 'config', evidence: [cev] });
        g.addEdge('kafka-follow', `cg:${cls.syncGroup}`, sid(svc.name), { label: `waits for ${cls.syncGroup} to commit`, confidence: 'config', evidence: [cev] });
        groupRec(cls.syncGroup).followedBy.add(svc.name);
      }
      consumerInfo[svc.name] = { consumer: cls.consumer, group: cls.group, topic: def.topic, dlq: def.dlq ?? null, syncTopic: cls.syncTopic, syncGroup: cls.syncGroup, autoOffsetReset: cls.autoOffsetReset };
      break;
    }
    case 'snuba-consumer': {
      for (const s of cls.storages) {
        const st = snubaMeta.storages[s];
        if (!st) {
          errors.push(`${svc.name}: Snuba storage "${s}" not in ${facts.meta.snubaStoragesSnapshot}`);
          continue;
        }
        const topic = cls.rawTopic || st.defaultTopic;
        membership(cls.group, topic, svc.name, [cev, storageEv(st)], `storage ${s}`);
        g.addEdge('ch-write', sid(svc.name), `ch:tbl:${st.localTable}`, { label: `INSERT (storage ${s}, ${st.processor})`, confidence: 'code', evidence: [cev, storageEv(st)] });
        if (st.commitLogTopic) g.addEdge('kafka-produce', sid(svc.name), topicRef(st.commitLogTopic, svc.name), { label: 'Commit log: offsets durably written to ClickHouse', commitLog: true, confidence: 'code', evidence: [storageEv(st), facts.snubaCli.commitLogEvidence] });
        if (st.replacementTopic) g.addEdge('kafka-produce', sid(svc.name), topicRef(st.replacementTopic, svc.name), { label: 'Replacement messages (merge / unmerge / delete / tombstone)', confidence: 'code', evidence: [storageEv(st)] });
        if (st.dlqTopic) g.addEdge('kafka-produce', sid(svc.name), topicRef(st.dlqTopic, svc.name), { label: 'Invalid messages (DLQ)', dlq: true, confidence: 'code', evidence: [storageEv(st), facts.snubaCli.dlqEvidence] });
        consumerInfo[svc.name] = { storage: s, group: cls.group, topic, table: st.localTable, commitLog: st.commitLogTopic, dlq: st.dlqTopic, autoOffsetReset: cls.autoOffsetReset };
      }
      break;
    }
    case 'snuba-replacer': {
      const st = snubaMeta.storages[cls.storages[0]];
      if (!st) {
        errors.push(`${svc.name}: Snuba storage "${cls.storages[0]}" unknown`);
        break;
      }
      const group = cls.group || facts.snubaCli.replacerDefaultGroup.value;
      const topic = cls.topic || st.replacementTopic;
      membership(group, topic, svc.name, [cev, facts.snubaCli.replacerDefaultGroup.evidence], `replacer for storage ${cls.storages[0]} (default group)`);
      g.addEdge('ch-mutate', sid(svc.name), `ch:tbl:${st.localTable}`, { label: 'Replacements: INSERT … SELECT with is_deleted / group changes, project exclusions', confidence: 'code', evidence: [cev, storageEv(st)] });
      consumerInfo[svc.name] = { storage: cls.storages[0], group, topic, table: st.localTable };
      break;
    }
    case 'snuba-subscriptions': {
      const ents = cls.entities.map((e) => snubaMeta.entities[e]);
      if (ents.some((e) => !e)) {
        errors.push(`${svc.name}: unknown entity in ${cls.entities.join(', ')}`);
        break;
      }
      const writable = ents.flatMap((e) => e.storages).map((k) => snubaMeta.storages[k]).find((st) => st && st.kind === 'writable_storage' && st.commitLogTopic);
      if (!writable) {
        errors.push(`${svc.name}: no writable storage with a commit log for ${cls.entities.join(', ')}`);
        break;
      }
      membership(cls.group, writable.commitLogTopic, svc.name, [cev, ...facts.snubaCli.subscriptionExecutor.evidence], `scheduler-executor for ${cls.entities.join(', ')}`);
      g.addEdge('kafka-follow', `cg:${cls.followedGroup}`, sid(svc.name), { label: `schedules ticks from ${cls.followedGroup}'s committed offsets`, confidence: 'config', evidence: [cev] });
      groupRec(cls.followedGroup).followedBy.add(svc.name);
      g.addEdge('kafka-produce', sid(svc.name), topicRef(writable.subscriptionResultTopic, svc.name), { label: 'Subscription (metric alert) results', confidence: 'code', evidence: [storageEv(writable), ...facts.snubaCli.subscriptionExecutor.evidence] });
      const reads = facts.subscriptionReads[cls.dataset];
      if (!reads) errors.push(`${svc.name}: facts.subscriptionReads has no entry for dataset "${cls.dataset}"`);
      else for (const t of reads.tables) g.addEdge('ch-read', `ch:tbl:${t}`, sid(svc.name), { label: `scheduled subscription queries (${cls.dataset})`, confidence: 'code', evidence: [reads.evidence] });
      consumerInfo[svc.name] = { dataset: cls.dataset, entities: cls.entities, group: cls.group, topic: writable.commitLogTopic, follows: cls.followedGroup, results: writable.subscriptionResultTopic };
      break;
    }
    case 'snuba-accepted-outcomes': {
      const st = snubaMeta.storages[cls.storages[0]];
      if (!st) {
        errors.push(`${svc.name}: Snuba storage "${cls.storages[0]}" unknown`);
        break;
      }
      const topic = cls.rawTopic || st.defaultTopic;
      membership(cls.group, topic, svc.name, [cev, ...facts.snubaCli.acceptedOutcomes.evidence], `counts items of storage ${cls.storages[0]}`);
      g.addEdge('kafka-produce', sid(svc.name), topicRef(cls.acceptedTopic, svc.name), { label: 'Aggregated ACCEPTED outcomes (per org/project/category/minute)', confidence: 'code', evidence: [cev, ...facts.snubaCli.acceptedOutcomes.evidence] });
      if (st.dlqTopic) g.addEdge('kafka-produce', sid(svc.name), topicRef(st.dlqTopic, svc.name), { label: 'Invalid messages (DLQ)', dlq: true, confidence: 'code', evidence: [storageEv(st), ...facts.snubaCli.acceptedOutcomes.evidence] });
      consumerInfo[svc.name] = { storage: cls.storages[0], group: cls.group, topic, produces: cls.acceptedTopic, clickhouse: 'none' };
      break;
    }
    default:
      break;
  }
  if (consumerInfo[svc.name]) node.attrs.kafkaConsumer = consumerInfo[svc.name];
}

// Taskbroker: topics it consumes (incl. raw topics turned into tasks), retries and DLQ.
const tbEv = (needle) => `self-hosted:taskbroker/config.yml?${needle}`;
const rawTasks = [];
for (const [topic, cfg] of Object.entries(taskbrokerCfg.kafka_topics || {})) {
  topicRef(topic, 'taskbroker/config.yml');
  if (cfg.produce_only) continue;
  const label = cfg.raw ? `raw topic → task ${cfg.raw.taskname}` : 'task activations';
  if (cfg.raw) rawTasks.push({ topic, group: cfg.consumer_group, task: cfg.raw.taskname, namespace: cfg.raw.namespace, application: cfg.raw.application });
  membership(cfg.consumer_group, topic, 'taskbroker', [tbEv(`  ${topic}:`)], label);
}
if (taskbrokerCfg.kafka_retry_topic) g.addEdge('kafka-produce', 'svc:taskbroker', topicRef(taskbrokerCfg.kafka_retry_topic, 'taskbroker retry'), { label: 'Retries of failed tasks', confidence: 'config', evidence: [tbEv('kafka_retry_topic')] });
if (taskbrokerCfg.kafka_deadletter_topic) g.addEdge('kafka-produce', 'svc:taskbroker', topicRef(taskbrokerCfg.kafka_deadletter_topic, 'taskbroker DLQ'), { label: 'Dead-lettered tasks', dlq: true, confidence: 'config', evidence: [tbEv('kafka_deadletter_topic')] });
if (g.hasNode('svc:taskbroker')) g.node('svc:taskbroker').attrs.rawTopicTasks = rawTasks.map((r) => `${r.topic} (group ${r.group}) → ${r.task}`);

// Producers curated from upstream code.
for (const p of facts.kafkaProducers) {
  for (const s of p.services) {
    if (!svcByName.has(s)) {
      warnings.push(`producer "${s}" for topic ${p.topic} is not a Compose service; skipped`);
      continue;
    }
    if (p.confidence === 'inferred' && !p.rationale) errors.push(`inferred producer ${s} → ${p.topic} has no rationale`);
    g.addEdge('kafka-produce', sid(s), topicRef(p.topic, `producer ${s}`), {
      label: p.label,
      confidence: p.confidence,
      rationale: p.rationale,
      evidence: p.evidence,
      conditional: p.conditional ? true : undefined,
      condition: p.conditional ? `${p.conditional.option} (default ${p.conditional.default})` : undefined,
    });
  }
}

// ---------------------------------------------------------------------------
// 3. Runtime connections (HTTP / gRPC / SMTP / pool) and task delivery
// ---------------------------------------------------------------------------
for (const c of facts.connections) {
  for (const from of c.from) {
    if (!from.startsWith('ext:') && !svcByName.has(from)) {
      warnings.push(`connection from unknown service ${from}; skipped`);
      continue;
    }
    g.addEdge(c.type, sid(from), sid(c.to), { label: c.label, confidence: c.confidence, evidence: c.evidence });
    if (c.type === 'grpc' && c.to === 'taskbroker') {
      g.addEdge('task-delivery', 'svc:taskbroker', sid(from), { label: c.label.replace(/^.*?—\s*/, 'tasks pulled over gRPC — '), confidence: c.confidence, evidence: c.evidence });
    }
  }
}
const sentryImage = services.filter((s) => s.template === 'x-sentry-defaults').map((s) => s.name);
for (const c of facts.sentryImageConnections) {
  for (const s of sentryImage) g.addEdge(c.type, sid(s), sid(c.to), { label: c.label, confidence: c.confidence, evidence: c.evidence });
}

// ---------------------------------------------------------------------------
// 4. ClickHouse
// ---------------------------------------------------------------------------
const ch = facts.clickhouse;
g.addNode('ch:db:default', {
  kind: 'ch-database',
  label: `${ch.database} (ClickHouse)`,
  summary: 'Single-node ClickHouse database used by every Snuba storage (local tables only; no distributed tables on self-hosted).',
  attrs: { server: 'clickhouse:8123 (HTTP)', user: 'default (empty password)', tables: ch.tables.length, materializedViews: ch.materializedViews.length, skippedMigrationGroups: ch.skippedMigrationGroups.map((s) => `${s.group}: ${s.reason}`) },
  evidence: ch.databaseEvidence,
});
g.addNode('ch:db:system', { kind: 'ch-database', label: 'system (ClickHouse)', summary: ch.systemDatabaseNote, status: 'active', evidence: ['self-hosted:clickhouse/config.xml?query_log remove'] });
g.addEdge('ch-contains', 'svc:clickhouse', 'ch:db:default', { label: 'hosts', confidence: 'config', evidence: ch.databaseEvidence });
g.addEdge('ch-contains', 'svc:clickhouse', 'ch:db:system', { label: 'hosts', confidence: 'config', evidence: ['self-hosted:clickhouse/config.xml?query_log remove'] });
const tableNames = new Set(ch.tables.map((t) => t.name));
for (const t of ch.tables) {
  const storages = Object.entries(snubaMeta.storages).filter(([, s]) => s.localTable === t.name).map(([k, s]) => `${k} (${s.kind}, ${s.readiness})`);
  g.addNode(`ch:tbl:${t.name}`, { kind: 'ch-table', label: t.name, status: t.status, summary: t.summary, attrs: { database: ch.database, engine: t.engine, migrationGroup: t.group, snubaStorages: storages }, evidence: t.evidence });
  g.addEdge('ch-contains', 'ch:db:default', `ch:tbl:${t.name}`, { label: 'table', confidence: 'code', evidence: t.evidence });
}
for (const mv of ch.materializedViews) {
  for (const t of [mv.from, mv.to]) if (!tableNames.has(t)) errors.push(`materialized view ${mv.name} references unknown table ${t}`);
  g.addNode(`ch:mv:${mv.name}`, { kind: 'ch-mv', label: mv.name, status: mv.idle ? 'idle' : 'active', summary: `Materialized view: every insert into ${mv.from} is transformed into ${mv.to}.${mv.note ? ` ${mv.note}` : ''}`, attrs: { database: ch.database, from: mv.from, to: mv.to }, evidence: mv.evidence });
  g.addEdge('ch-contains', 'ch:db:default', `ch:mv:${mv.name}`, { label: 'view', confidence: 'code', evidence: mv.evidence });
  g.addEdge('ch-mv', `ch:tbl:${mv.from}`, `ch:mv:${mv.name}`, { label: 'triggers on insert', idle: mv.idle || undefined, confidence: 'code', evidence: mv.evidence });
  g.addEdge('ch-mv', `ch:mv:${mv.name}`, `ch:tbl:${mv.to}`, { label: 'writes rows', idle: mv.idle || undefined, confidence: 'code', evidence: mv.evidence });
}
for (const m of ch.merges) for (const src of m.from) g.addEdge('ch-view', `ch:tbl:${src}`, `ch:tbl:${m.name}`, { label: 'Merge engine reads', confidence: 'code', evidence: m.evidence });
for (const t of ch.apiReads) {
  if (!tableNames.has(t)) errors.push(`clickhouse.apiReads references unknown table ${t}`);
  g.addEdge('ch-read', `ch:tbl:${t}`, 'svc:snuba-api', { label: 'queried through Snuba entities/RPC', confidence: 'code', evidence: ch.apiReadsEvidence });
}

// ---------------------------------------------------------------------------
// 5. Redis
// ---------------------------------------------------------------------------
for (const db of facts.redis.databases) {
  g.addNode(db.id, { kind: 'redis-db', label: db.label, summary: db.label, evidence: db.evidence });
  g.addEdge('redis-contains', 'svc:redis', db.id, { label: 'logical DB', confidence: 'config', evidence: db.evidence });
}
for (const ks of facts.redis.keyspaces) {
  const id = `redis:ks:${ks.id}`;
  if (ks.confidence === 'inferred' && !ks.rationale) errors.push(`inferred key-space ${ks.id} has no rationale`);
  g.addNode(id, { kind: 'redis-keyspace', label: ks.label, status: ks.idle ? 'idle' : 'active', summary: ks.summary, attrs: { db: ks.db, keys: ks.keys, confidence: ks.confidence, rationale: ks.rationale }, evidence: ks.evidence });
  g.addEdge('redis-contains', `redis:db:${ks.db}`, id, { label: 'key-space', confidence: ks.confidence, rationale: ks.rationale, evidence: ks.evidence });
  for (const [s, access] of ks.access) {
    if (!svcByName.has(s)) {
      warnings.push(`Redis key-space ${ks.id}: unknown service ${s}`);
      continue;
    }
    addAccess('redis-access', sid(s), id, access, { label: `${ks.label} (${access})`, confidence: ks.confidence, rationale: ks.rationale, evidence: ks.evidence });
  }
}

// ---------------------------------------------------------------------------
// 6. Postgres
// ---------------------------------------------------------------------------
const pg = facts.postgres;
g.addNode('pg:db:postgres', { kind: 'pg-database', label: `${pg.database} (Postgres)`, summary: pg.note, attrs: { server: 'postgres:5432 via pgbouncer:5432 (transaction pooling)', user: 'postgres (trust auth on the Compose network)' }, evidence: pg.evidence });
g.addEdge('pg-hosts', 'svc:postgres', 'pg:db:postgres', { label: 'hosts database', confidence: 'config', evidence: pg.evidence });
for (const d of pg.domains) {
  const id = `pg:dom:${d.id}`;
  if (d.confidence === 'inferred' && !d.rationale) errors.push(`inferred Postgres domain ${d.id} has no rationale`);
  g.addNode(id, { kind: 'pg-domain', label: d.label, status: d.conditional ? 'conditional' : 'active', summary: `Representative tables: ${d.tables.join(', ')}`, attrs: { tables: d.tables, condition: d.conditional ? `${d.conditional.option} — ${d.conditional.default}` : undefined }, evidence: d.evidence });
  g.addEdge('pg-contains', 'pg:db:postgres', id, { label: 'table group', confidence: 'code', evidence: d.evidence });
  for (const [s, access] of d.access) {
    if (!svcByName.has(s)) {
      warnings.push(`Postgres domain ${d.id}: unknown service ${s}`);
      continue;
    }
    addAccess('pg-access', sid(s), id, access, { label: `${d.label} (${access})`, confidence: d.confidence, rationale: d.rationale, conditional: d.conditional ? true : undefined, evidence: d.evidence });
  }
}

// ---------------------------------------------------------------------------
// 7. SeaweedFS / S3
// ---------------------------------------------------------------------------
for (const c of facts.seaweedfs.components) {
  g.addNode(c.id, { kind: 'seaweed-component', label: c.label, summary: c.summary, evidence: c.evidence });
  g.addEdge('part-of', c.id, 'svc:seaweedfs', { label: 'runs inside weed mini', confidence: 'code', evidence: c.evidence });
}
for (const b of facts.seaweedfs.buckets) {
  const id = `s3:bucket:${b.name}`;
  g.addNode(id, { kind: 's3-bucket', label: `s3://${b.name}`, profile: b.profile === 'feature-complete' ? 'feature-complete' : undefined, summary: b.summary, attrs: { keyLayout: b.keyLayout, lifecycle: b.lifecycle, createdBy: b.createdBy, endpoint: 'http://seaweedfs:8333 (path-style, region us-east-1)' }, evidence: b.evidence });
  g.addEdge('hosted-on', id, 'sw:s3', { label: 'served by the S3 gateway', confidence: 'config', evidence: b.evidence });
  for (const a of b.access) {
    if (a.confidence === 'inferred' && !a.rationale) errors.push(`inferred bucket access ${a.service} → ${b.name} has no rationale`);
    addAccess('s3-access', sid(a.service), id, a.access, { label: a.label, confidence: a.confidence, rationale: a.rationale, evidence: a.evidence });
  }
}

// ---------------------------------------------------------------------------
// 8. Volumes and bind mounts
// ---------------------------------------------------------------------------
const mountedBy = {};
for (const v of volumeList) {
  const f = facts.volumes[v.key];
  if (!f) errors.push(`volume "${v.key}" has no entry in facts.volumes`);
  if (f?.confidence === 'inferred' && !f.rationale) errors.push(`inferred volume ${v.key} has no rationale`);
  g.addNode(`vol:${v.key}`, {
    kind: 'volume',
    label: v.key,
    status: f?.persistence === 'legacy' ? 'legacy' : 'active',
    summary: f?.summary ?? 'Not described in facts.volumes.',
    attrs: {
      dockerVolumeName: v.name,
      external: v.external,
      survivesComposeDownV: v.external ? 'yes (external)' : 'no — removed by `docker compose down -v`',
      createdBy: v.external ? 'install/create-docker-volumes.sh' : 'docker compose (first `up`)',
      removedBy: v.external ? 'scripts/reset.sh' : '`docker compose down -v`, scripts/reset.sh',
      backedUpByBackupSh: 'no (scripts/backup.sh only exports configuration via `sentry export`)',
      persistence: f?.persistence,
      contents: f?.contents,
      confidence: f?.confidence ?? 'config',
      rationale: f?.rationale,
    },
    evidence: [...(f?.evidence || []), `self-hosted:docker-compose.yml?  ${v.key}:`],
  });
}
const tplVolumes = {};
for (const [key, tpl] of Object.entries(templates)) tplVolumes[key] = tpl.volumes;
function mountNodeId(m) {
  if (m.type === 'volume') return `vol:${m.source}`;
  const id = `bind:${m.source}`;
  if (!g.hasNode(id)) {
    const f = facts.bindMounts[m.source];
    if (!f) warnings.push(`bind mount ${m.source} is not described in facts.bindMounts`);
    g.addNode(id, { kind: 'bind-mount', label: m.source, summary: f?.summary ?? 'Bind-mounted path from the repository.', attrs: { hostPath: m.source }, evidence: f?.evidence ?? [] });
  }
  return id;
}
for (const svc of services) {
  for (const m of svc.volumes) {
    if (m.type !== 'volume' && m.type !== 'bind') continue;
    const nid = mountNodeId(m);
    const viaTemplate = Boolean(svc.template && (tplVolumes[svc.template] || []).find((t) => t.source === m.source && t.target === m.target));
    addAccess('mount', sid(svc.name), nid, m.readOnly ? 'r' : 'rw', { label: `${m.target}${m.readOnly ? ' (read-only)' : ''}`, idSuffix: m.target, viaTemplate: viaTemplate || undefined, confidence: 'config', evidence: [composeEv(svc.name)] });
    (mountedBy[nid] ||= []).push(`${svc.name} → ${m.target}${m.readOnly ? ' (ro)' : ''}`);
  }
}
for (const [key, vols] of Object.entries(tplVolumes)) {
  if (!g.hasNode(`tpl:${key}`)) continue;
  for (const v of vols) {
    const nid = mountNodeId({ type: v.source.startsWith('.') ? 'bind' : 'volume', source: v.source });
    addAccess('mount', `tpl:${key}`, nid, v.readOnly ? 'r' : 'rw', { label: `${v.target}${v.readOnly ? ' (read-only)' : ''}`, idSuffix: v.target, bundled: true, confidence: 'config', evidence: [`self-hosted:docker-compose.yml?${key}:`] });
  }
}
for (const [nid, list] of Object.entries(mountedBy)) if (g.hasNode(nid)) g.node(nid).attrs.mountedBy = list;
for (const u of facts.filestoreUsers) {
  addAccess('filestore', sid(u.service), 'vol:sentry-data', u.access, { label: u.label, confidence: u.confidence, rationale: u.rationale, evidence: u.evidence });
}

// ---------------------------------------------------------------------------
// 9. Install-time steps
// ---------------------------------------------------------------------------
for (const step of facts.installSteps) {
  const id = `inst:${step.script}`;
  g.addNode(id, { kind: 'install-step', label: step.script, summary: step.label, install: true, evidence: step.evidence });
  const targets = step.targets === 'ALL_VOLUMES' ? volumeList.map((v) => `vol:${v.key}`) : step.targets;
  for (const t of targets) g.addEdge('install', id, t, { label: step.label, install: true, confidence: 'config', evidence: step.evidence });
}

// ---------------------------------------------------------------------------
// 10. Topic and consumer-group nodes (status computed from edges)
// ---------------------------------------------------------------------------
const edgesNow = g.edges();
const byTarget = (type, id) => edgesNow.filter((e) => e.type === type && e.target === id);
const bySource = (type, id) => edgesNow.filter((e) => e.type === type && e.source === id);
for (const t of [...allTopics].sort()) {
  const id = `topic:${t}`;
  const prod = byTarget('kafka-produce', id);
  const activeProd = prod.filter((e) => !e.conditional);
  const subs = bySource('kafka-subscribe', id);
  const syncs = bySource('kafka-sync', id);
  const consumed = subs.length + syncs.length > 0;
  const status = activeProd.length && consumed ? 'active' : activeProd.length ? 'produce-only' : consumed ? 'consume-only' : prod.length ? 'conditional' : 'idle';
  const m = kafkaMeta.topics[t];
  const createdBy = [createdBySentry.has(t) && 'sentry upgrade --create-kafka-topics', createdBySnuba.has(t) && 'snuba bootstrap'].filter(Boolean);
  const evidence = [];
  if (m) evidence.push(`sentry-kafka-schemas@${kafkaMeta.version}:topics/${t}.yaml`);
  if (createdBySnuba.has(t)) evidence.push(...facts.topicCreation.snubaBootstrap.evidence.slice(0, 2));
  g.addNode(id, {
    kind: 'kafka-topic',
    label: t,
    status,
    dlq: /(-dlq|dead-letter)/.test(t) || undefined,
    summary: m?.description ?? facts.topicNotes[t] ?? 'Created by snuba bootstrap (not registered in sentry-kafka-schemas).',
    attrs: {
      status,
      note: facts.topicNotes[t],
      pipeline: m?.pipeline ?? undefined,
      createdBy,
      producers: prod.map((e) => `${e.source.replace(/^svc:/, '')}${e.conditional ? ' (conditional)' : ''}`),
      consumerGroups: subs.map((e) => e.target.replace(/^cg:/, '')),
      commitLogReaders: syncs.map((e) => e.target.replace(/^svc:/, '')),
      schemaType: m?.schemaType ?? undefined,
      creationConfig: m?.creationConfig,
      declaredBySchema: m ? `producers: ${m.declaredProducers.join(', ') || '—'}; consumers: ${m.declaredConsumers.join(', ') || '—'}` : undefined,
    },
    evidence,
  });
}
for (const [gname, r] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
  g.addNode(`cg:${gname}`, {
    kind: 'kafka-group',
    label: gname,
    status: r.members.size ? 'active' : 'idle',
    shared: r.members.size > 1 || r.topics.size > 1 || undefined,
    summary: `${r.members.size} member container(s) on ${r.topics.size} topic(s).${r.members.size > 1 ? ' Shared group: a rebalance triggered by one member pauses all of them.' : ''}`,
    attrs: { topics: [...r.topics].sort(), members: [...r.members].sort(), followedBy: [...r.followedBy].sort() },
    evidence: [],
  });
}

// ---------------------------------------------------------------------------
// 11. Summary ("agg-*") edges for the Data stores view
// ---------------------------------------------------------------------------
const agg = new Map();
const aggAdd = (type, source, target, item) => {
  const key = `${type}|${source}|${target}`;
  if (!agg.has(key)) agg.set(key, { type, source, target, items: new Set() });
  agg.get(key).items.add(item);
};
for (const e of g.edges()) {
  const s = e.source.startsWith('svc:') ? e.source : null;
  const t = e.target.startsWith('svc:') ? e.target : null;
  if (e.type === 'kafka-produce' && s && !e.conditional) aggAdd('agg-kafka', s, 'svc:kafka', e.target.slice(6));
  if (e.type === 'kafka-member' && t) aggAdd('agg-kafka', 'svc:kafka', t, `group ${e.source.slice(3)}`);
  if (e.type === 'kafka-sync' && t) aggAdd('agg-kafka', 'svc:kafka', t, `commit log ${e.source.slice(6)}`);
  if ((e.type === 'ch-write' || e.type === 'ch-mutate') && s) aggAdd('agg-clickhouse', s, 'svc:clickhouse', e.target.replace('ch:tbl:', ''));
  if (e.type === 'ch-read' && t) aggAdd('agg-clickhouse', 'svc:clickhouse', t, e.source.replace('ch:tbl:', ''));
  if (e.type === 'redis-access') {
    if (e.access === 'r' && t) aggAdd('agg-redis', 'svc:redis', t, g.node(e.source)?.label ?? e.source);
    if (e.access !== 'r' && s) {
      aggAdd('agg-redis', s, 'svc:redis', g.node(e.target)?.label ?? e.target);
      if (e.access === 'rw') aggAdd('agg-redis', 'svc:redis', s, g.node(e.target)?.label ?? e.target);
    }
  }
  if (e.type === 's3-access') {
    if (e.access === 'r' && t) aggAdd('agg-s3', 'svc:seaweedfs', t, e.source.replace('s3:bucket:', 's3://'));
    if (e.access !== 'r' && s) {
      aggAdd('agg-s3', s, 'svc:seaweedfs', e.target.replace('s3:bucket:', 's3://'));
      if (e.access === 'rw') aggAdd('agg-s3', 'svc:seaweedfs', s, e.target.replace('s3:bucket:', 's3://'));
    }
  }
}
for (const a of agg.values()) {
  const items = [...a.items].sort();
  const what = { 'agg-kafka': a.source === 'svc:kafka' ? 'consumes' : 'produces to', 'agg-clickhouse': a.source === 'svc:clickhouse' ? 'reads' : 'writes', 'agg-redis': a.source === 'svc:redis' ? 'reads' : 'writes', 'agg-s3': a.source === 'svc:seaweedfs' ? 'reads' : 'writes' }[a.type];
  g.addEdge(a.type, a.source, a.target, { label: `${what} ${items.length}: ${items.slice(0, 6).join(', ')}${items.length > 6 ? ', …' : ''}`, items, confidence: 'code', evidence: [], derived: true });
}

// ---------------------------------------------------------------------------
// 12. Profiles for non-service nodes (errors-only filtering)
// ---------------------------------------------------------------------------
{
  const nodes = g.nodes();
  const edges = g.edges();
  const fcService = new Set(services.filter((s) => s.profile === 'feature-complete').map((s) => sid(s.name)));
  const isSvc = (id) => id.startsWith('svc:');
  const neighbours = new Map();
  for (const e of edges) {
    if (['install', 'inherits', 'ch-contains', 'redis-contains', 'pg-contains', 'part-of', 'hosted-on', 'agg-kafka', 'agg-clickhouse', 'agg-redis', 'agg-s3'].includes(e.type) || e.conditional) continue;
    (neighbours.get(e.source) || neighbours.set(e.source, new Set()).get(e.source)).add(e.target);
    (neighbours.get(e.target) || neighbours.set(e.target, new Set()).get(e.target)).add(e.source);
  }
  // A data node is feature-complete-only if every service reachable through
  // non-service nodes (topics ↔ groups ↔ tables …) is feature-complete-only.
  for (const n of nodes) {
    if (n.kind === 'service' || n.profile) continue;
    const seen = new Set([n.id]);
    const stack = [n.id];
    const svcs = new Set();
    while (stack.length) {
      const cur = stack.pop();
      for (const nb of neighbours.get(cur) || []) {
        if (seen.has(nb)) continue;
        seen.add(nb);
        if (isSvc(nb)) svcs.add(nb);
        else if (!nb.startsWith('ext:') && !['redis:db:0', 'redis:db:1', 'pg:db:postgres', 'ch:db:default'].includes(nb)) stack.push(nb);
      }
    }
    const always = [...svcs].filter((s) => !fcService.has(s) && !['svc:taskworker', 'svc:web', 'svc:taskbroker', 'svc:snuba-api', 'svc:kafka', 'svc:clickhouse', 'svc:redis'].includes(s));
    n.profile = svcs.size && !always.length ? 'feature-complete' : 'always';
  }
}

// ---------------------------------------------------------------------------
// 13. Pipelines and findings
// ---------------------------------------------------------------------------
const finalEdges = g.edges();
const pairIndex = new Map();
for (const e of finalEdges) {
  if (e.type.startsWith('agg-') || e.type === 'install') continue;
  for (const k of [`${e.source}|${e.target}`, `${e.target}|${e.source}`]) (pairIndex.get(k) || pairIndex.set(k, []).get(k)).push(e);
}
const pipelines = facts.pipelines.map((p) => {
  const nodeIds = new Set();
  const edgeIds = new Set();
  for (const pathNodes of p.paths) {
    for (let i = 0; i < pathNodes.length; i++) {
      const id = pathNodes[i];
      if (!g.hasNode(id)) errors.push(`pipeline ${p.id}: unknown node ${id}`);
      nodeIds.add(id);
      if (i === 0) continue;
      const between = pairIndex.get(`${pathNodes[i - 1]}|${id}`) || [];
      const preferred = between.filter((e) => !e.conditional && e.type !== 'kafka-feed' && e.type !== 'depends_on');
      const chosen = preferred.length ? preferred : between.filter((e) => e.type !== 'depends_on');
      if (!chosen.length) errors.push(`pipeline ${p.id}: no edge between ${pathNodes[i - 1]} and ${id}`);
      for (const e of chosen) edgeIds.add(e.id);
    }
  }
  return { id: p.id, label: p.label, summary: p.summary, nodes: [...nodeIds], edges: [...edgeIds] };
});
for (const f of facts.findings) for (const n of f.nodes) if (!g.hasNode(n)) errors.push(`finding ${f.id}: unknown node ${n}`);

// ---------------------------------------------------------------------------
// 14. Validation
// ---------------------------------------------------------------------------
errors.push(...g.errors);
const nodeIds = new Set(g.nodes().map((n) => n.id));
for (const e of finalEdges) {
  if (!nodeIds.has(e.source)) errors.push(`edge ${e.id}: unknown source ${e.source}`);
  if (!nodeIds.has(e.target)) errors.push(`edge ${e.id}: unknown target ${e.target}`);
  if (!e.derived && !e.evidence.length) errors.push(`edge ${e.id}: no evidence`);
  if (!['config', 'code', 'inferred'].includes(e.confidence)) errors.push(`edge ${e.id}: invalid confidence "${e.confidence}"`);
  if (e.confidence === 'inferred' && !e.rationale) errors.push(`edge ${e.id}: inferred without rationale`);
}
for (const [svc, info] of Object.entries(consumerInfo)) if (info.table && !tableNames.has(info.table)) errors.push(`${svc} writes ${info.table}, which is not in facts.clickhouse.tables`);
for (const r of rawTasks) if (!nodeIds.has(`topic:${r.topic}`)) errors.push(`taskbroker raw topic ${r.topic} missing`);

// Resolve every evidence string (validates local anchors).
const evidenceIndex = {};
const resolveAll = (list, where) => {
  for (const raw of list || []) evidenceIndex[raw] = ev.resolve(raw, where);
};
for (const n of g.nodes()) resolveAll(n.evidence, n.id);
for (const e of finalEdges) resolveAll(e.evidence, e.id);
for (const f of facts.findings) resolveAll(f.evidence, `finding ${f.id}`);
errors.push(...ev.errors);
warnings.push(...ev.warnings);

// Colour family per node / edge (identity channel in the UI).
for (const n of g.nodes()) n.family = nodeFamily(n);
for (const e of finalEdges) e.family = edgeFamily(e);

// ---------------------------------------------------------------------------
// 15. Reports and output
// ---------------------------------------------------------------------------
const nodes = g.nodes();
const count = (arr, key) => arr.reduce((m, x) => ((m[x[key]] = (m[x[key]] || 0) + 1), m), {});
const topicNodes = nodes.filter((n) => n.kind === 'kafka-topic');
const report = {
  services: services.length,
  servicesErrorsOnly: services.filter((s) => s.profile === 'always').length,
  nodesByKind: count(nodes, 'kind'),
  edgesByType: count(finalEdges, 'type'),
  topicsByStatus: count(topicNodes, 'status'),
  consumeOnlyTopics: topicNodes.filter((n) => n.status === 'consume-only').map((n) => n.label),
  produceOnlyTopics: topicNodes.filter((n) => n.status === 'produce-only').map((n) => n.label),
  conditionalTopics: topicNodes.filter((n) => n.status === 'conditional').map((n) => n.label),
  idleTopics: topicNodes.filter((n) => n.status === 'idle').map((n) => n.label),
  sharedGroups: [...groups.entries()].filter(([, r]) => r.members.size > 1 || r.topics.size > 1).map(([k, r]) => `${k}: ${r.members.size} members / ${r.topics.size} topics`),
};

const data = {
  meta: {
    title: 'Sentry self-hosted service graph',
    generatedAt: new Date().toISOString(),
    generator: 'service-graph/generator/build.mjs',
    factsFile: 'generator/facts-26.11.0.mjs',
    imageTag: facts.meta.imageTag,
    images: envImages,
    selfHosted,
    composeCommand,
    composeProject: model.name ?? null,
    kafkaSchemasVersion: kafkaMeta.version,
    snubaStorages: snubaMeta.source,
    repos: facts.meta.repos,
    counts: { services: report.services, servicesErrorsOnly: report.servicesErrorsOnly, nodes: nodes.length, edges: finalEdges.length, topics: topicNodes.length, consumerGroups: groups.size },
  },
  categories: [...facts.categories, { id: 'custom', label: 'Custom', description: 'Services not described by the curated facts (e.g. added in an override).' }, { id: 'external', label: 'External', description: 'Actors outside the Compose project.' }],
  families: FAMILIES,
  nodeKinds: NODE_KINDS,
  edgeTypes: EDGE_TYPES,
  views: VIEWS,
  traceEdgeTypes: TRACE_EDGE_TYPES,
  nodes,
  edges: finalEdges.map(({ labels, ...e }) => e),
  evidence: evidenceIndex,
  pipelines,
  findings: facts.findings,
  report,
};

log(`services: ${report.services} (${report.servicesErrorsOnly} in errors-only) | nodes: ${nodes.length} | edges: ${finalEdges.length} | topics: ${topicNodes.length} | groups: ${groups.size}`);
log('nodes by kind:', JSON.stringify(report.nodesByKind));
log('topics by status:', JSON.stringify(report.topicsByStatus));
if (report.consumeOnlyTopics.length) log('topics consumed but never produced:', report.consumeOnlyTopics.join(', '));
log('topics produced but never consumed:', report.produceOnlyTopics.join(', ') || '—');
log('topics produced only when an option is enabled:', report.conditionalTopics.join(', ') || '—');
log('idle topics:', report.idleTopics.join(', ') || '—');
log('shared consumer groups:', report.sharedGroups.join(' | '));
for (const w of [...new Set(warnings)]) console.warn(`warning: ${w}`);
for (const e of [...new Set(errors)]) console.error(`error: ${e}`);

if (errors.length) {
  console.error(`\n${new Set(errors).size} validation error(s); nothing written.`);
  process.exit(1);
}
if (args.check) {
  console.log('check passed (no files written).');
  process.exit(0);
}
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'graph-data.json'), JSON.stringify(data, null, 2) + '\n');
const html = renderHtml(path.join(here, 'template.html'), data);
fs.writeFileSync(path.join(outDir, 'sentry-self-hosted-graph.html'), html);
const shown = (f) => {
  const r = path.relative(process.cwd(), f);
  return r.startsWith('..') ? f : r;
};
console.log(`wrote ${shown(path.join(outDir, 'graph-data.json'))} and ${shown(path.join(outDir, 'sentry-self-hosted-graph.html'))}`);
