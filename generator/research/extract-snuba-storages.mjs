#!/usr/bin/env node
// AI agents: read AGENTS.md (root of the service-graph folder) before editing.
//
// Snapshot Snuba storage + entity wiring from a local checkout of
// getsentry/snuba: which Kafka topic each storage consumes, which ClickHouse
// tables it writes/reads, and its commit-log / replacement / subscription /
// DLQ topics. Files are read as text (line-based); nothing is executed.
//
// Usage:
//   node extract-snuba-storages.mjs <snuba-checkout> <tag> > ../data/snuba-storages-<tag>.json
import fs from 'node:fs';
import path from 'node:path';

const [, , checkout, tag] = process.argv;
if (!checkout || !tag) {
  console.error('usage: extract-snuba-storages.mjs <snuba-checkout> <tag>');
  process.exit(2);
}
const base = path.join(checkout, 'snuba', 'datasets', 'configuration');

function listYaml(kind) {
  const out = [];
  for (const dataset of fs.readdirSync(base).sort()) {
    const dir = path.join(base, dataset, kind);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.yaml')).sort()) {
      out.push({ dataset, file: path.join(dir, f), rel: `snuba/datasets/configuration/${dataset}/${kind}/${f}` });
    }
  }
  return out;
}

// Line-based reader for the few scalar keys we need. Storage YAMLs contain
// large flow-style column lists that a tiny YAML parser cannot handle, so we
// only track top-level blocks and their direct `key: value` children.
function readScalars(text) {
  const result = { top: {}, blocks: {} };
  let block = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').replace(/\s+$/, '');
    if (!line.trim()) continue;
    const indent = line.length - line.trimStart().length;
    const m = line.trim().match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (indent === 0) {
      block = null;
      if (!m) continue;
      if (m[2] === '' || m[2] === undefined) {
        block = m[1];
        result.blocks[block] = result.blocks[block] || {};
      } else {
        result.top[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    } else if (indent === 2 && block && m && m[2] !== '' && !m[2].startsWith('[') && !m[2].startsWith('{')) {
      result.blocks[block][m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  return result;
}

const storages = {};
for (const { dataset, file, rel } of listYaml('storages')) {
  const s = readScalars(fs.readFileSync(file, 'utf8'));
  const key = s.blocks.storage?.key;
  if (!key) continue;
  const sl = s.blocks.stream_loader || {};
  storages[key] = {
    dataset,
    file: rel,
    kind: s.top.kind ?? null,
    setKey: s.blocks.storage?.set_key ?? null,
    readiness: s.top.readiness_state ?? null,
    localTable: s.blocks.schema?.local_table_name ?? null,
    distTable: s.blocks.schema?.dist_table_name ?? null,
    processor: sl.processor ?? null,
    defaultTopic: sl.default_topic ?? null,
    commitLogTopic: sl.commit_log_topic ?? null,
    replacementTopic: sl.replacement_topic ?? null,
    subscriptionSchedulerMode: sl.subscription_scheduler_mode ?? null,
    subscriptionScheduledTopic: sl.subscription_scheduled_topic ?? null,
    subscriptionResultTopic: sl.subscription_result_topic ?? null,
    dlqTopic: sl.dlq_topic ?? null,
    replacer: s.blocks.replacer_processor?.processor ?? null,
  };
}

const entities = {};
for (const { dataset, file, rel } of listYaml('entities')) {
  const text = fs.readFileSync(file, 'utf8');
  const name = (text.match(/^name:\s*(\S+)/m) || [])[1];
  if (!name) continue;
  // Storage keys referenced under the top-level `storages:` list.
  const storagesBlock = text.split(/^storages:\s*$/m)[1]?.split(/^[A-Za-z_]+:/m)[0] ?? '';
  const keys = [...storagesBlock.matchAll(/storage:\s*([a-z0-9_]+)/g)].map((m) => m[1]);
  entities[name] = { dataset, file: rel, storages: [...new Set(keys)] };
}

process.stdout.write(
  JSON.stringify({ source: `getsentry/snuba@${tag} snuba/datasets/configuration/*/{storages,entities}/*.yaml`, tag, storages, entities }, null, 2) + '\n',
);
