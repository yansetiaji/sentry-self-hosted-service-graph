// AI agents: read AGENTS.md (root of the service-graph folder) before editing.
//
// Catalog of node kinds, edge types and views. The HTML template is generic:
// it renders whatever this catalog declares (legend, filters, tabs).
//
// Edge `semantics`:
//   data     — arrow follows the data (producer→topic, writer→table, store→reader)
//   request  — arrow follows the call (caller→callee, dependent→dependency)
//   meta     — structure (containment, inheritance)
// Storage access edges carry `access` r|w|rw: w is drawn service→store,
// r is drawn store→service, rw is drawn service→store with arrows at both ends.

export const NODE_KINDS = {
  service: { label: 'Compose service', shape: 'round-rectangle' },
  template: { label: 'Compose x-* template', shape: 'round-heptagon' },
  external: { label: 'External actor', shape: 'ellipse' },
  'kafka-topic': { label: 'Kafka topic', shape: 'tag' },
  'kafka-group': { label: 'Kafka consumer group', shape: 'round-hexagon' },
  'ch-database': { label: 'ClickHouse database', shape: 'barrel' },
  'ch-table': { label: 'ClickHouse table', shape: 'barrel' },
  'ch-mv': { label: 'ClickHouse materialized view', shape: 'cut-rectangle' },
  'redis-db': { label: 'Redis logical DB', shape: 'barrel' },
  'redis-keyspace': { label: 'Redis key-space', shape: 'bottom-round-rectangle' },
  'pg-database': { label: 'Postgres database', shape: 'barrel' },
  'pg-domain': { label: 'Postgres table group', shape: 'rectangle' },
  's3-bucket': { label: 'S3 bucket', shape: 'concave-hexagon' },
  'seaweed-component': { label: 'SeaweedFS component', shape: 'round-octagon' },
  volume: { label: 'Docker named volume', shape: 'barrel' },
  'bind-mount': { label: 'Bind mount (repo path)', shape: 'rhomboid' },
  'install-step': { label: 'Install / operator script', shape: 'octagon' },
};

export const EDGE_TYPES = {
  depends_on: { label: 'Compose depends_on', semantics: 'request', group: 'Compose' },
  inherits: { label: 'Uses x-* defaults', semantics: 'meta', group: 'Compose' },
  http: { label: 'HTTP call', semantics: 'request', group: 'Runtime calls' },
  grpc: { label: 'gRPC call', semantics: 'request', group: 'Runtime calls' },
  smtp: { label: 'SMTP', semantics: 'request', group: 'Runtime calls' },
  pg: { label: 'Postgres connection', semantics: 'request', group: 'Runtime calls' },
  memcached: { label: 'memcached', semantics: 'request', group: 'Runtime calls' },
  'task-delivery': { label: 'Task delivery (workers pull)', semantics: 'data', group: 'Kafka & tasks' },
  'kafka-produce': { label: 'Produces to topic', semantics: 'data', group: 'Kafka & tasks' },
  'kafka-subscribe': { label: 'Topic → consumer group', semantics: 'data', group: 'Kafka & tasks' },
  'kafka-member': { label: 'Group → member container', semantics: 'data', group: 'Kafka & tasks' },
  'kafka-sync': { label: 'Reads commit log (waits for Snuba)', semantics: 'data', group: 'Kafka & tasks' },
  'kafka-follow': { label: "Follows another group's progress", semantics: 'meta', group: 'Kafka & tasks' },
  'kafka-feed': { label: 'Topic feeds container (shortcut)', semantics: 'data', group: 'Kafka & tasks' },
  'ch-write': { label: 'Inserts into table', semantics: 'data', group: 'ClickHouse' },
  'ch-mutate': { label: 'Mutates table (replacements)', semantics: 'data', group: 'ClickHouse' },
  'ch-read': { label: 'Table read by', semantics: 'data', group: 'ClickHouse' },
  'ch-mv': { label: 'Materialized view', semantics: 'data', group: 'ClickHouse' },
  'ch-view': { label: 'Merge table reads', semantics: 'data', group: 'ClickHouse' },
  'ch-contains': { label: 'Database contains', semantics: 'meta', group: 'ClickHouse' },
  'redis-access': { label: 'Redis access', semantics: 'data', group: 'Redis' },
  'redis-contains': { label: 'DB contains key-space', semantics: 'meta', group: 'Redis' },
  'pg-access': { label: 'Table-group access', semantics: 'data', group: 'Postgres' },
  'pg-contains': { label: 'Database contains', semantics: 'meta', group: 'Postgres' },
  'pg-hosts': { label: 'Server hosts database', semantics: 'meta', group: 'Postgres' },
  's3-access': { label: 'S3 bucket access', semantics: 'data', group: 'Volumes & S3' },
  'hosted-on': { label: 'Bucket stored on', semantics: 'meta', group: 'Volumes & S3' },
  'part-of': { label: 'Component of', semantics: 'meta', group: 'Volumes & S3' },
  mount: { label: 'Mounts volume / path', semantics: 'data', group: 'Volumes & S3' },
  filestore: { label: 'Filestore writes/reads (/data/files)', semantics: 'data', group: 'Volumes & S3' },
  install: { label: 'Install / operator step', semantics: 'request', group: 'Install-time' },
  'agg-kafka': { label: 'Uses Kafka (summary)', semantics: 'data', group: 'Data-store summary' },
  'agg-clickhouse': { label: 'Uses ClickHouse (summary)', semantics: 'data', group: 'Data-store summary' },
  'agg-redis': { label: 'Uses Redis (summary)', semantics: 'data', group: 'Data-store summary' },
  'agg-s3': { label: 'Uses S3 (summary)', semantics: 'data', group: 'Data-store summary' },
};

// edgeTypes: { type: true|false } → available in the view, default on/off.
// where: optional { type: { target: [...ids] } } restricts an edge type to some endpoints.
export const VIEWS = [
  {
    id: 'services',
    label: 'Services',
    summary: 'Compose services and how they depend on and call each other. Shared x-sentry-defaults / x-snuba-defaults dependencies are bundled through template nodes (toggle "Bundle templates").',
    nodeKinds: ['service', 'template', 'external'],
    edgeTypes: { depends_on: true, inherits: true, http: true, grpc: true, 'task-delivery': false, smtp: false, pg: false, memcached: false, 'agg-kafka': false, 'agg-clickhouse': false, 'agg-redis': false, 'agg-s3': false },
    layout: 'fcose',
  },
  {
    id: 'storage',
    label: 'Data stores',
    summary: 'Which containers use which data store (Kafka, Redis, ClickHouse, Postgres via pgbouncer, S3, memcached, SMTP). Open the detailed tabs for topic / table / key level.',
    nodeKinds: ['service', 'external'],
    edgeTypes: { 'agg-kafka': true, 'agg-clickhouse': true, 'agg-redis': true, 'agg-s3': true, pg: true, memcached: true, smtp: true, http: false, grpc: false },
    layout: 'fcose',
  },
  {
    id: 'kafka',
    label: 'Kafka',
    summary: 'Producers → topics → consumer groups → member containers. Commit-log edges show who waits for Snuba; taskbroker turns topics into tasks for workers.',
    nodeKinds: ['service', 'kafka-topic', 'kafka-group'],
    edgeTypes: { 'kafka-produce': true, 'kafka-subscribe': true, 'kafka-member': true, 'kafka-sync': true, 'kafka-follow': false, 'task-delivery': true },
    layout: 'fcose',
    hideIdleDefault: true,
  },
  {
    id: 'clickhouse',
    label: 'ClickHouse',
    summary: 'Database `default`: which topic feeds which Snuba writer, which table it inserts into, materialized views between tables, and who reads (snuba-api, alert executors). Sentry reaches ClickHouse only through snuba-api.',
    nodeKinds: ['service', 'kafka-topic', 'ch-database', 'ch-table', 'ch-mv'],
    edgeTypes: { 'kafka-feed': true, 'ch-write': true, 'ch-mutate': true, 'ch-mv': true, 'ch-view': true, 'ch-read': true, 'ch-contains': false, http: true },
    where: { http: { target: ['svc:snuba-api'] }, 'kafka-feed': { targetCategory: ['snuba'] } },
    layout: 'dagre-lr',
    hideIdleDefault: true,
  },
  {
    id: 'redis',
    label: 'Redis',
    summary: 'Logical DBs and key-spaces: DB 0 is shared by Sentry, Relay and uptime-checker; DB 1 belongs to Snuba. Arrows show write (→ key-space) and read (key-space →).',
    nodeKinds: ['service', 'redis-db', 'redis-keyspace'],
    edgeTypes: { 'redis-access': true, 'redis-contains': true },
    layoutSkipReadAccess: true,
    layout: 'dagre-lr',
    hideIdleDefault: false,
  },
  {
    id: 'postgres',
    label: 'Postgres',
    summary: 'Sentry-image containers connect through pgbouncer to database `postgres`; table groups show which containers write or read each domain.',
    nodeKinds: ['service', 'pg-database', 'pg-domain'],
    edgeTypes: { pg: true, 'pg-hosts': true, 'pg-contains': true, 'pg-access': true },
    layoutSkipReadAccess: true,
    layout: 'dagre-lr',
  },
  {
    id: 'volumes',
    label: 'Volumes & S3',
    summary: 'Named volumes and bind mounts per container (what is stored, survives `down -v`, backed up?) and the SeaweedFS `weed mini` S3 store with its buckets.',
    nodeKinds: ['service', 'template', 'volume', 'bind-mount', 's3-bucket', 'seaweed-component'],
    edgeTypes: { mount: true, inherits: true, filestore: true, 's3-access': true, 'hosted-on': true, 'part-of': true },
    where: { inherits: { target: ['tpl:x-sentry-defaults'] } },
    layout: 'dagre-lr',
  },
  {
    id: 'everything',
    label: 'Everything',
    summary: 'All layers at once: use it with a pipeline, a service focus or Trace to follow data end to end.',
    nodeKinds: ['service', 'external', 'kafka-topic', 'kafka-group', 'ch-database', 'ch-table', 'ch-mv', 'redis-db', 'redis-keyspace', 'pg-database', 'pg-domain', 's3-bucket', 'seaweed-component', 'volume'],
    edgeTypes: {
      http: true, grpc: true, smtp: true, pg: true, memcached: false, 'task-delivery': true,
      'kafka-produce': true, 'kafka-subscribe': true, 'kafka-member': true, 'kafka-sync': true, 'kafka-follow': false,
      'ch-write': true, 'ch-mutate': true, 'ch-read': true, 'ch-mv': true, 'ch-view': true, 'ch-contains': false,
      'redis-access': true, 'redis-contains': false, 'pg-access': true, 'pg-contains': false, 'pg-hosts': true,
      's3-access': true, 'hosted-on': true, 'part-of': false, mount: false, filestore: true, depends_on: false,
    },
    layout: 'fcose',
    hideIdleDefault: true,
  },
];

// Colour families: one identity per system, identical in every view
// (orange is always Kafka, violet always ClickHouse, …). `slot` is the
// categorical palette slot in the template (fixed order, validated for
// colour-vision deficiencies); 0 = neutral ink. Shape encodes node kind.
export const FAMILIES = [
  { id: 'sentry', label: 'Sentry services', slot: 1 },
  { id: 'kafka', label: 'Kafka', slot: 2 },
  { id: 'snuba', label: 'Snuba', slot: 3 },
  { id: 'redis', label: 'Redis / Valkey', slot: 4 },
  { id: 'edge', label: 'Edge & external', slot: 5 },
  { id: 'postgres', label: 'Postgres', slot: 6 },
  { id: 'clickhouse', label: 'ClickHouse', slot: 7 },
  { id: 'storage', label: 'Volumes & S3', slot: 8 },
  { id: 'neutral', label: 'Other (memcached, SMTP, templates, install)', slot: 0 },
];

const SERVICE_FAMILY = {
  nginx: 'edge', relay: 'edge', kafka: 'kafka', redis: 'redis', postgres: 'postgres', pgbouncer: 'postgres',
  clickhouse: 'clickhouse', seaweedfs: 'storage', memcached: 'neutral', smtp: 'neutral',
};
const KIND_FAMILY = {
  external: 'edge', template: 'neutral', 'install-step': 'neutral',
  'kafka-topic': 'kafka', 'kafka-group': 'kafka',
  'ch-database': 'clickhouse', 'ch-table': 'clickhouse', 'ch-mv': 'clickhouse',
  'redis-db': 'redis', 'redis-keyspace': 'redis',
  'pg-database': 'postgres', 'pg-domain': 'postgres',
  's3-bucket': 'storage', 'seaweed-component': 'storage', volume: 'storage', 'bind-mount': 'storage',
};
export function nodeFamily(n) {
  if (n.kind === 'service') {
    if (SERVICE_FAMILY[n.label]) return SERVICE_FAMILY[n.label];
    if (n.category === 'snuba') return 'snuba';
    if (n.category === 'edge') return 'edge';
    if (n.category === 'custom' || n.category === 'infra') return 'neutral';
    return 'sentry';
  }
  return KIND_FAMILY[n.kind] ?? 'neutral';
}
export function edgeFamily(e) {
  const t = e.type;
  if (t.startsWith('kafka-') || t === 'agg-kafka') return 'kafka';
  if (t === 'task-delivery') return 'sentry';
  if (t.startsWith('ch-') || t === 'agg-clickhouse') return 'clickhouse';
  if (t.startsWith('redis-') || t === 'agg-redis') return 'redis';
  if (t === 'pg' || t.startsWith('pg-')) return 'postgres';
  if (['s3-access', 'hosted-on', 'part-of', 'mount', 'filestore', 'agg-s3'].includes(t)) return 'storage';
  return 'neutral';
}

// Edge types followed by "Trace upstream / downstream" (data movement only).
export const TRACE_EDGE_TYPES = Object.entries(EDGE_TYPES)
  .filter(([, t]) => t.semantics === 'data')
  .map(([k]) => k);
