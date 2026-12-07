#!/usr/bin/env node
// AI agents: read AGENTS.md (root of the service-graph folder) before editing.
//
// Snapshot Kafka topic metadata from a local checkout of
// getsentry/sentry-kafka-schemas (only its `topics/` folder is needed).
// The files are read as data; nothing from the checkout is executed.
//
// Usage:
//   node extract-kafka-topics.mjs <sentry-kafka-schemas-checkout> <version> > ../data/kafka-topics-<version>.json
import fs from 'node:fs';
import path from 'node:path';
import { parseYaml } from '../lib/mini-yaml.mjs';

const [, , checkout, version] = process.argv;
if (!checkout || !version) {
  console.error('usage: extract-kafka-topics.mjs <sentry-kafka-schemas-checkout> <version>');
  process.exit(2);
}
const dir = path.join(checkout, 'topics');
const topics = {};
for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.yaml')).sort()) {
  const doc = parseYaml(fs.readFileSync(path.join(dir, file), 'utf8')) || {};
  const name = file.replace(/\.yaml$/, '');
  topics[name] = {
    pipeline: doc.pipeline ?? null,
    description: typeof doc.description === 'string' ? doc.description.trim() : null,
    declaredProducers: doc.services?.producers ?? [],
    declaredConsumers: doc.services?.consumers ?? [],
    schemaType: Array.isArray(doc.schemas) && doc.schemas.length ? doc.schemas[doc.schemas.length - 1].type ?? null : null,
    creationConfig: doc.topic_creation_config ?? {},
  };
}
process.stdout.write(
  JSON.stringify(
    {
      source: `getsentry/sentry-kafka-schemas@${version} topics/*.yaml`,
      version,
      topics,
    },
    null,
    2,
  ) + '\n',
);
