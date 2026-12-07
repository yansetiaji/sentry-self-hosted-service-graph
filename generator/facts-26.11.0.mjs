// AI agents: read AGENTS.md (root of the service-graph folder) before editing.
//
// Curated upstream facts for Sentry self-hosted 26.11.0.
//
// Everything that can be read from this repository (Compose services, their
// commands/consumer groups, depends_on, volumes, taskbroker/config.yml) is
// derived by build.mjs. This module only holds what lives *upstream* or needs
// judgement: which code produces to which Kafka topic, ClickHouse tables and
// materialized views, Redis key-spaces, Postgres domains, S3 buckets, runtime
// HTTP calls, pipelines and findings.
//
// Evidence format (validated by build.mjs):
//   "<repo>@<ref>:<path>[:<line>]"        upstream file (GitHub link in the UI)
//   "self-hosted:<path>[:<line>]"         file in this repo
//   "self-hosted:docker-compose.yml#svc"  line of the `svc:` definition
//   "self-hosted:<path>?<text>"           first line of <path> containing <text>
// Confidence: "config" (stated in this repo's config), "code" (read in upstream
// source at the tag), "inferred" (reasoned; must carry a `rationale`).

export const TAG = '26.11.0';

const S = (p) => `sentry@${TAG}:${p}`;
const SN = (p) => `snuba@${TAG}:${p}`;
const R = (p) => `relay@${TAG}:${p}`;
const TB = (p) => `taskbroker@${TAG}:${p}`;
const UC = (p) => `uptime-checker@${TAG}:${p}`;
const VR = (p) => `vroom@${TAG}:${p}`;
const LP = (p) => `launchpad@${TAG}:${p}`;
const SY = (p) => `symbolicator@${TAG}:${p}`;
const SW = (p) => `seaweedfs@4.51:${p}`;
const NS3 = (p) => `sentry-nodestore-s3@main:${p}`;
const SH = (p) => `self-hosted:${p}`;

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------
export const meta = {
  imageTag: TAG,
  kafkaSchemasVersion: '3.0.2', // sentry@26.11.0 uv.lock pins sentry-kafka-schemas 3.0.2
  snubaStoragesSnapshot: 'data/snuba-storages-26.11.0.json',
  kafkaTopicsSnapshot: 'data/kafka-topics-3.0.2.json',
  repos: {
    sentry: 'https://github.com/getsentry/sentry',
    snuba: 'https://github.com/getsentry/snuba',
    relay: 'https://github.com/getsentry/relay',
    taskbroker: 'https://github.com/getsentry/taskbroker',
    'uptime-checker': 'https://github.com/getsentry/uptime-checker',
    vroom: 'https://github.com/getsentry/vroom',
    launchpad: 'https://github.com/getsentry/launchpad',
    symbolicator: 'https://github.com/getsentry/symbolicator',
    'sentry-kafka-schemas': 'https://github.com/getsentry/sentry-kafka-schemas',
    'sentry-nodestore-s3': 'https://github.com/getsentry/sentry-nodestore-s3',
    seaweedfs: 'https://github.com/seaweedfs/seaweedfs',
    'self-hosted': 'https://github.com/getsentry/self-hosted',
  },
};

// ---------------------------------------------------------------------------
// Service categories (colour + filter groups) and per-service summaries.
// Every Compose service must appear here (build.mjs validates this).
// ---------------------------------------------------------------------------
export const categories = [
  { id: 'edge', label: 'Edge & ingestion', description: 'Public entry point and the ingestion edge (nginx, Relay).' },
  { id: 'sentry-core', label: 'Sentry web & tasks', description: 'Django web app, task workers, scheduler and cleanup cron (Sentry image).' },
  { id: 'sentry-consumer', label: 'Sentry Kafka consumers', description: 'Sentry-image containers that consume Kafka topics (`sentry run consumer …`).' },
  { id: 'snuba', label: 'Snuba', description: 'Snuba API, ClickHouse writers, replacer and alert-subscription executors (Snuba image).' },
  { id: 'aux', label: 'Auxiliary services', description: 'Taskbroker, Symbolicator, vroom, uptime-checker, Launchpad.' },
  { id: 'infra', label: 'Infrastructure', description: 'Data stores and plumbing: Kafka, Redis/Valkey, Postgres, pgbouncer, ClickHouse, SeaweedFS, memcached, SMTP.' },
];

export const services = {
  nginx: { category: 'edge', role: 'reverse proxy', summary: 'Reverse proxy published on $SENTRY_BIND. Routes SDK ingestion paths to Relay and everything else to web; serves self-hosted JS SDK bundles from /var/www.' },
  relay: { category: 'edge', role: 'ingestion edge', summary: 'Relay in processing mode: authenticates and normalizes envelopes, applies quotas and filters, then produces each item type to its Kafka topic.' },

  web: { category: 'sentry-core', role: 'web/API', summary: 'Sentry Django app (uWSGI :9000): UI, REST API, auth. Reads Postgres/Redis/nodestore, queries Snuba, enqueues tasks.' },
  taskworker: { category: 'sentry-core', role: 'task worker', summary: 'Runs Sentry tasks pulled from taskbroker over gRPC: event saving, post-processing, alerts, notifications, deletions, replay/profile processing, span segments.' },
  taskscheduler: { category: 'sentry-core', role: 'task scheduler', summary: '`sentry run taskworker-scheduler`: enqueues periodic (cron-like) tasks onto the `taskworker` topic; run state kept in Redis.' },
  'sentry-cleanup': { category: 'sentry-core', role: 'retention cron', summary: 'Cron container running `sentry cleanup --days $SENTRY_EVENT_RETENTION_DAYS` daily at 00:00 (old Postgres rows, nodestore, unused files).' },

  'events-consumer': { category: 'sentry-consumer', role: 'ingest consumer', summary: 'Consumes `ingest-events`: stores the raw event in the Redis processing store, preprocesses it and dispatches process/symbolicate/save tasks.' },
  'attachments-consumer': { category: 'sentry-consumer', role: 'ingest consumer', summary: 'Consumes `ingest-attachments`: attachment chunks, individual attachments, events with attachments and user reports.' },
  'transactions-consumer': { category: 'sentry-consumer', role: 'ingest consumer', summary: 'Consumes `ingest-transactions` and dispatches `save_event_transaction` tasks.' },
  'ingest-feedback-events': { category: 'sentry-consumer', role: 'ingest consumer', summary: 'Consumes `ingest-feedback-events` and dispatches `save_event_feedback` tasks (feedback becomes an issue-platform occurrence).' },
  'metrics-consumer': { category: 'sentry-consumer', role: 'metrics indexer', summary: 'Release-health metrics indexer: resolves metric strings to integer IDs (Postgres `sentry_stringindexer`) and produces `snuba-metrics`.' },
  'process-spans': { category: 'sentry-consumer', role: 'span buffer', summary: 'Consumes `ingest-spans`, assembles segments in the Redis span buffer, then dispatches `process_segment` tasks.' },
  'ingest-occurrences': { category: 'sentry-consumer', role: 'issue platform', summary: 'Issue-platform consumer: saves occurrences (performance, crons, uptime, feedback, profiling issues) as events/groups and emits them on `generic-events`.' },
  'ingest-monitors': { category: 'sentry-consumer', role: 'crons', summary: 'Crons check-in consumer: records check-ins, marks failures, and drives the crons clock (`monitors-clock-tick`).' },
  'monitors-clock-tick': { category: 'sentry-consumer', role: 'crons', summary: 'Crons clock: on each minute tick dispatches mark-missed / mark-timeout work to `monitors-clock-tasks`.' },
  'monitors-clock-tasks': { category: 'sentry-consumer', role: 'crons', summary: 'Executes crons clock tasks: marks missed and timed-out check-ins and raises incidents.' },
  'uptime-results': { category: 'sentry-consumer', role: 'uptime', summary: 'Consumes uptime check results: updates Postgres, runs uptime detectors (issues), writes results to EAP.' },
  'post-process-forwarder-errors': { category: 'sentry-consumer', role: 'post-process', summary: 'Reads `events` only after Snuba committed them (follows `snuba-commit-log` / `snuba-consumers`) and dispatches `post_process_group` tasks.' },
  'post-process-forwarder-transactions': { category: 'sentry-consumer', role: 'post-process', summary: 'Reads `transactions` after Snuba committed them (follows `snuba-transactions-commit-log` / `transactions_group`) and dispatches post-process tasks.' },
  'post-process-forwarder-issue-platform': { category: 'sentry-consumer', role: 'post-process', summary: 'Reads `generic-events` after Snuba committed them (follows `snuba-generic-events-commit-log` / `generic_events_group`) and dispatches post-process tasks.' },

  'snuba-api': { category: 'snuba', role: 'query API', summary: 'Snuba HTTP API (:1218): the only path from Sentry to ClickHouse (queries, subscriptions, deletes). Runs ClickHouse migrations at install (`snuba bootstrap`).' },
  'snuba-errors-consumer': { category: 'snuba', role: 'ClickHouse writer', summary: 'Writes error events from `events` into `errors_local`; emits `snuba-commit-log` and `event-replacements`.' },
  'snuba-outcomes-consumer': { category: 'snuba', role: 'ClickHouse writer', summary: 'Writes outcomes from `outcomes` into `outcomes_raw_local`.' },
  'snuba-outcomes-billing-consumer': { category: 'snuba', role: 'ClickHouse writer', summary: 'Writes billing outcomes from `outcomes-billing` into `outcomes_raw_local`.' },
  'snuba-outcomes-accepted-consumer': { category: 'snuba', role: 'outcome aggregator', summary: 'Counts EAP items read from `snuba-items` and produces aggregated ACCEPTED outcomes to `outcomes-billing`. It does not write ClickHouse.' },
  'snuba-group-attributes-consumer': { category: 'snuba', role: 'ClickHouse writer', summary: 'Writes issue (group) attribute snapshots from `group-attributes` into `group_attributes_local`.' },
  'snuba-replacer': { category: 'snuba', role: 'replacer', summary: 'Applies error replacements (merge, unmerge, delete, tombstone, tag deletion) from `event-replacements` to `errors_local`.' },
  'snuba-transactions-consumer': { category: 'snuba', role: 'ClickHouse writer', summary: 'Writes transactions from `transactions` into `transactions_local`; emits `snuba-transactions-commit-log`.' },
  'snuba-replays-consumer': { category: 'snuba', role: 'ClickHouse writer', summary: 'Writes replay events from `ingest-replay-events` into `replays_local`.' },
  'snuba-issue-occurrence-consumer': { category: 'snuba', role: 'ClickHouse writer', summary: 'Writes issue-platform events from `generic-events` into `search_issues_local_v2`; emits `snuba-generic-events-commit-log`.' },
  'snuba-metrics-consumer': { category: 'snuba', role: 'ClickHouse writer', summary: 'Writes release-health metrics from `snuba-metrics` into `metrics_raw_v2_local`; emits `snuba-metrics-commit-log`.' },
  'snuba-profiling-profiles-consumer': { category: 'snuba', role: 'ClickHouse writer', summary: 'Writes transaction-profile metadata from `processed-profiles` into `profiles_local`.' },
  'snuba-profiling-functions-consumer': { category: 'snuba', role: 'ClickHouse writer', summary: 'Writes per-function profile aggregates from `profiles-call-tree` into `functions_raw_local`.' },
  'snuba-profiling-profile-chunks-consumer': { category: 'snuba', role: 'ClickHouse writer', summary: 'Writes continuous-profiling chunk metadata from `snuba-profile-chunks` into `profile_chunks_local`.' },
  'snuba-eap-items-consumer': { category: 'snuba', role: 'ClickHouse writer', summary: 'Writes EAP trace items (spans, logs, trace metrics, uptime results, …) from `snuba-items` into `eap_items_1_local`; emits `snuba-items-commit-log`.' },
  'snuba-subscription-consumer-events': { category: 'snuba', role: 'alert subscriptions', summary: 'Alert-rule subscriptions on errors: follows `snuba-consumers` commits on `snuba-commit-log`, runs scheduled ClickHouse queries, publishes `events-subscription-results`.' },
  'snuba-subscription-consumer-transactions': { category: 'snuba', role: 'alert subscriptions', summary: 'Alert-rule subscriptions on transactions: follows `transactions_group`, publishes `transactions-subscription-results`.' },
  'snuba-subscription-consumer-metrics': { category: 'snuba', role: 'alert subscriptions', summary: 'Alert-rule subscriptions on release-health metrics (sets, counters): follows `snuba-metrics-consumers`, publishes `metrics-subscription-results`.' },
  'snuba-subscription-consumer-eap-items': { category: 'snuba', role: 'alert subscriptions', summary: 'Alert-rule subscriptions on EAP items (spans, logs, metrics): follows `eap_items_group`, publishes `subscription-results-eap-items`.' },

  taskbroker: { category: 'aux', role: 'task broker', summary: 'Consumes the `taskworker` topic plus raw topics that become tasks, stores activations in SQLite, serves them to workers over gRPC :50051, produces retries/DLQ.' },
  'launchpad-taskworker': { category: 'aux', role: 'build analysis', summary: 'Launchpad worker (`application=launchpad`): analyses mobile build artifacts (size analysis, build distribution) and reports results back to web.' },
  symbolicator: { category: 'aux', role: 'symbolication', summary: 'Symbolicator (HTTP :3021): native, JavaScript/source-map, JVM/ProGuard and profile frame symbolication; caches debug files on its volume.' },
  'symbolicator-cleanup': { category: 'aux', role: 'cache cleanup', summary: '`symbolicator cleanup --repeat 1h`: prunes the shared Symbolicator cache volume.' },
  vroom: { category: 'aux', role: 'profiling API', summary: 'Profiling read API (HTTP :8085): serves profiles, chunks and flamegraphs from the S3 `profiles` bucket. Ingestion moved into Sentry (vroomrs).' },
  'uptime-checker': { category: 'aux', role: 'uptime checks', summary: 'Runs uptime checks against monitored URLs using check configs from Redis and produces `uptime-results`; HTTP API :12345 for previews.' },

  kafka: { category: 'infra', role: 'event bus', summary: 'Single-node Kafka (Confluent 7.6, KRaft broker+controller) on :9092. Retention 3 h (KAFKA_LOG_RETENTION_HOURS), 50 MB max message.' },
  redis: { category: 'infra', role: 'key-value store', summary: 'Valkey 8.1 (Redis-compatible) on :6379. DB 0: Sentry, Relay, uptime-checker. DB 1: Snuba. maxmemory 0 with volatile-lru.' },
  postgres: { category: 'infra', role: 'relational DB', summary: 'PostgreSQL 18: Sentry\'s relational database (`postgres`). Clients go through pgbouncer; install steps connect directly.' },
  pgbouncer: { category: 'infra', role: 'connection pool', summary: 'pgbouncer in transaction pooling mode in front of Postgres (MAX_CLIENT_CONN 10000).' },
  clickhouse: { category: 'infra', role: 'columnar store', summary: 'ClickHouse 26.8, single node, database `default`. Written and queried only by Snuba (HTTP :8123).' },
  seaweedfs: { category: 'infra', role: 'object store', summary: 'SeaweedFS `weed mini` 4.51: S3-compatible object store (:8333) hosting buckets `nodestore` and `profiles`.' },
  memcached: { category: 'infra', role: 'cache', summary: 'memcached 1.6: Django CACHES backend for all Sentry-image containers (item size limit from SENTRY_MAX_EXTERNAL_SOURCEMAP_SIZE).' },
  smtp: { category: 'infra', role: 'mail relay', summary: 'Exim4 SMTP relay used by Sentry to send email (MAILNAME = SENTRY_MAIL_HOST; optional SES relay).' },
};

// ---------------------------------------------------------------------------
// Kafka
// ---------------------------------------------------------------------------

// `sentry run consumer <name>` definitions (src/sentry/consumers/__init__.py).
export const sentryConsumers = {
  'ingest-monitors': { topic: 'ingest-monitors', evidence: S('src/sentry/consumers/__init__.py:340') },
  'monitors-clock-tick': { topic: 'monitors-clock-tick', evidence: S('src/sentry/consumers/__init__.py:345') },
  'monitors-clock-tasks': { topic: 'monitors-clock-tasks', evidence: S('src/sentry/consumers/__init__.py:349') },
  'monitors-incident-occurrences': { topic: 'monitors-incident-occurrences', evidence: S('src/sentry/consumers/__init__.py:354') },
  'uptime-results': { topic: 'uptime-results', evidence: S('src/sentry/consumers/__init__.py:358') },
  'ingest-occurrences': { topic: 'ingest-occurrences', evidence: S('src/sentry/consumers/__init__.py:367') },
  'ingest-events': { topic: 'ingest-events', dlq: 'ingest-events-dlq', stale: 'ingest-events-backlog', evidence: S('src/sentry/consumers/__init__.py:372') },
  'ingest-feedback-events': { topic: 'ingest-feedback-events', dlq: 'ingest-feedback-events-dlq', evidence: S('src/sentry/consumers/__init__.py:382') },
  'ingest-attachments': { topic: 'ingest-attachments', dlq: 'ingest-attachments-dlq', evidence: S('src/sentry/consumers/__init__.py:391') },
  'ingest-transactions': { topic: 'ingest-transactions', dlq: 'ingest-transactions-dlq', stale: 'ingest-transactions-backlog', evidence: S('src/sentry/consumers/__init__.py:400') },
  'ingest-metrics': { topic: 'ingest-metrics', dlq: 'ingest-metrics-dlq', evidence: S('src/sentry/consumers/__init__.py:407') },
  'metrics-last-seen-updater': { topic: 'snuba-metrics', evidence: S('src/sentry/consumers/__init__.py:416') },
  'post-process-forwarder-issue-platform': { topic: 'generic-events', evidence: S('src/sentry/consumers/__init__.py:424') },
  'post-process-forwarder-transactions': { topic: 'transactions', evidence: S('src/sentry/consumers/__init__.py:434') },
  'post-process-forwarder-errors': { topic: 'events', evidence: S('src/sentry/consumers/__init__.py:444') },
  'process-spans': { topic: 'ingest-spans', dlq: 'ingest-spans-dlq', evidence: S('src/sentry/consumers/__init__.py:454') },
};
// DLQ routing is on by default (`--enable-dlq/--disable-dlq`, default True).
export const sentryDlqEvidence = S('src/sentry/runner/commands/run.py:586');
// Stale/backlog topics are only used with `--stale-threshold-sec` (not set in Compose).
export const sentryStaleEvidence = S('src/sentry/runner/commands/run.py:592');

// Snuba CLI behaviour not visible in Compose.
export const snubaCli = {
  replacerDefaultGroup: { value: 'snuba-replacers', evidence: SN('snuba/cli/replacer.py:22') },
  acceptedOutcomes: {
    // Reads the storage's default topic (eap_items → snuba-items), aggregates, produces outcomes.
    evidence: [SN('snuba/cli/accepted_outcomes_consumer.py'), SN('rust_snuba/src/accepted_outcomes_consumer.rs:212')],
  },
  subscriptionExecutor: {
    // Combined scheduler+executor: consumes the commit log, keeps subscriptions in Redis,
    // runs queries and produces results. The scheduled-subscriptions-* topics are not used.
    evidence: [SN('snuba/subscriptions/combined_scheduler_executor.py:71'), SN('snuba/cli/subscriptions_scheduler_executor.py')],
  },
  dlqEvidence: SN('rust_snuba/src/consumer.rs:220'),
  commitLogEvidence: SN('snuba/consumers/consumer_config.py'),
};

// Which tables each subscription executor queries (per dataset/entity).
export const subscriptionReads = {
  events: { tables: ['errors_local'], evidence: SN('snuba/datasets/configuration/events/entities/events.yaml') },
  transactions: { tables: ['transactions_local'], evidence: SN('snuba/datasets/configuration/transactions/entities/transactions.yaml') },
  metrics: { tables: ['metrics_sets_v2_local', 'metrics_counters_v2_local'], evidence: SN('snuba/datasets/configuration/metrics/entities/metrics_sets.yaml') },
  events_analytics_platform: { tables: ['eap_items_1_local'], evidence: SN('snuba/datasets/entities/storage_selectors/eap_items.py:33') },
};

// Producers that are not derivable from Compose or Snuba storage configs.
// `services` may list several producers sharing one label/evidence.
// `conditional`: produced only when an option/feature is enabled; default off on self-hosted.
export const kafkaProducers = [
  // --- Relay (processing mode) -------------------------------------------
  ...[
    ['ingest-events', 'Error events (no attachments)'],
    ['ingest-attachments', 'Events with attachments, attachment chunks, user reports'],
    ['ingest-transactions', 'Transaction events'],
    ['ingest-feedback-events', 'User feedback events'],
    ['ingest-monitors', 'Cron monitor check-ins'],
    ['ingest-metrics', 'Release-health metrics extracted from sessions'],
    ['profiles', 'Profiles and continuous-profiling chunks'],
    ['ingest-replay-recordings', 'Replay recordings (+ replay event payloads)'],
    ['ingest-spans', 'Spans'],
    ['snuba-items', 'Trace items: logs, trace metrics and other EAP item types (straight to Snuba)'],
    ['outcomes', 'Non-billing outcomes (filtered, invalid, client discards)'],
    ['outcomes-billing', 'Billing outcomes (accepted, rate-limited)'],
  ].map(([topic, label]) => ({
    services: ['relay'],
    topic,
    label,
    confidence: 'code',
    evidence: [R('relay-kafka/src/config.rs'), R('relay-server/src/services/store.rs')],
  })),

  // --- Sentry: eventstream ---------------------------------------------
  { services: ['taskworker'], topic: 'events', label: 'save_event → eventstream insert (errors); replacement messages from merge / unmerge / delete / reprocessing tasks', confidence: 'code', evidence: [S('src/sentry/event_manager.py:1250'), S('src/sentry/eventstream/kafka/backend.py'), S('src/sentry/eventstream/snuba.py:261'), S('src/sentry/deletions/tasks/nodestore.py')] },
  { services: ['web'], topic: 'events', label: 'Replacement messages from API actions (e.g. tag-key deletion)', confidence: 'code', evidence: [S('src/sentry/api/endpoints/project_tagkey_details.py'), S('src/sentry/eventstream/snuba.py:344')] },
  { services: ['taskworker'], topic: 'transactions', label: 'save_event_transaction → eventstream insert', confidence: 'code', evidence: [S('src/sentry/ingest/consumer/processors.py:279'), S('src/sentry/event_manager.py:1250')] },
  { services: ['ingest-occurrences'], topic: 'generic-events', label: 'Issue-platform occurrences saved → eventstream insert', confidence: 'code', evidence: [S('src/sentry/issues/ingest.py:385'), S('src/sentry/issues/occurrence_consumer.py:96')] },

  // --- Sentry: group attributes ------------------------------------------
  { services: ['taskworker', 'web', 'ingest-occurrences'], topic: 'group-attributes', label: 'Group snapshot on every Group post_save / update signal', confidence: 'code', evidence: [S('src/sentry/issues/attributes.py:232')] },

  // --- Sentry: issue platform occurrences ---------------------------------
  { services: ['taskworker'], topic: 'ingest-occurrences', label: 'Feedback issues, statistical detectors, performance problems (process_segment), processing errors, web vitals, profiling issues', confidence: 'code', evidence: [S('src/sentry/issues/producer.py:53'), S('src/sentry/feedback/usecases/ingest/create_feedback.py'), S('src/sentry/tasks/statistical_detectors.py'), S('src/sentry/spans/consumers/process_segments/message.py:508'), S('src/sentry/profiles/task.py:1597')] },
  { services: ['web'], topic: 'ingest-occurrences', label: 'User-created issues and feedback submitted through the API', confidence: 'code', evidence: [S('src/sentry/issues/endpoints/project_user_issue.py'), S('src/sentry/feedback/usecases/ingest/create_feedback.py')] },
  { services: ['uptime-results'], topic: 'ingest-occurrences', label: 'Uptime detector issues (workflow engine)', confidence: 'code', evidence: [S('src/sentry/uptime/consumers/results_consumer.py:496'), S('src/sentry/workflow_engine/handlers/detector_outcome/issue_platform.py')] },
  { services: ['ingest-monitors', 'monitors-clock-tasks'], topic: 'ingest-occurrences', label: 'Crons incident occurrences (sent directly: crons.dispatch_incident_occurrences_to_consumer = False)', confidence: 'code', evidence: [S('src/sentry/monitors/logic/incident_occurrence.py:81'), S('src/sentry/options/defaults.py:3107')] },
  { services: ['ingest-monitors', 'monitors-clock-tasks'], topic: 'monitors-incident-occurrences', label: 'Queued incident occurrences (only when crons.dispatch_incident_occurrences_to_consumer is enabled)', confidence: 'code', conditional: { option: 'crons.dispatch_incident_occurrences_to_consumer', default: 'False' }, evidence: [S('src/sentry/monitors/logic/incident_occurrence.py:84')] },

  // --- Sentry: crons clock ------------------------------------------------
  { services: ['ingest-monitors'], topic: 'monitors-clock-tick', label: 'Clock ticks dispatched once all partitions passed the minute', confidence: 'code', evidence: [S('src/sentry/monitors/clock_dispatch.py:149')] },
  { services: ['monitors-clock-tick'], topic: 'monitors-clock-tasks', label: 'Mark-missed / mark-timeout tasks per tick', confidence: 'code', evidence: [S('src/sentry/monitors/clock_tasks/producer.py'), S('src/sentry/monitors/consumers/clock_tick_consumer.py')] },
  { services: ['taskworker'], topic: 'ingest-monitors', label: 'Clock pulse (`monitors-clock-pulse` schedule) keeps the crons clock moving without check-ins', confidence: 'code', evidence: [S('src/sentry/monitors/tasks/clock_pulse.py:38'), S('src/sentry/conf/server.py:1099')] },

  // --- Sentry: metrics indexer -------------------------------------------
  { services: ['metrics-consumer'], topic: 'snuba-metrics', label: 'Indexed release-health metrics', confidence: 'code', evidence: [S('src/sentry/sentry_metrics/configuration.py:72')] },

  // --- Sentry: EAP (snuba-items) -----------------------------------------
  { services: ['taskworker'], topic: 'snuba-items', label: 'EAP spans from process_segment; processing errors from post_process; preprod size/distribution metrics', confidence: 'code', evidence: [S('src/sentry/spans/consumers/process_segments/tasks.py:124'), S('src/sentry/processing_errors/eap/producer.py:54'), S('src/sentry/tasks/post_process.py:1393'), S('src/sentry/preprod/eap/write.py:47')] },
  { services: ['web'], topic: 'snuba-items', label: 'Preprod build-distribution metrics (installable artifact download endpoint)', confidence: 'code', evidence: [S('src/sentry/preprod/api/endpoints/project_installable_preprod_artifact_download.py'), S('src/sentry/preprod/eap/write.py:150')] },
  { services: ['uptime-results'], topic: 'snuba-items', label: 'Uptime check results as EAP items', confidence: 'code', evidence: [S('src/sentry/uptime/consumers/eap_producer.py:43'), S('src/sentry/uptime/consumers/results_consumer.py:472')] },
  { services: ['taskworker'], topic: 'snuba-items', label: 'Off by default: error/issue-platform events forwarded to EAP, replay trace items, profile-function EAP rows, workflow evaluations, telemetry classifiers', confidence: 'code', conditional: { option: 'eventstream.eap_forwarding_rate / replay.recording.ingest-trace-items.rollout / feature flags', default: '0.0 / 0.0 / off' }, evidence: [S('src/sentry/eventstream/snuba.py:219'), S('src/sentry/replays/lib/kafka.py:58'), S('src/sentry/profiles/task.py:1611'), S('src/sentry/workflow_engine/processors/evaluations/tracking.py:26'), S('src/sentry/telemetry_classifiers/eap/producer.py')] },

  // --- Sentry: replays and profiles --------------------------------------
  { services: ['taskworker'], topic: 'ingest-replay-events', label: 'process_replay_recording task publishes replay events', confidence: 'code', evidence: [S('src/sentry/replays/tasks.py:195'), S('src/sentry/replays/lib/kafka.py:94')] },
  { services: ['taskworker'], topic: 'processed-profiles', label: 'Transaction-profile metadata (vroomrs)', confidence: 'code', evidence: [S('src/sentry/profiles/task.py:1644')] },
  { services: ['taskworker'], topic: 'profiles-call-tree', label: 'Function aggregates per profile / chunk', confidence: 'code', evidence: [S('src/sentry/profiles/task.py:1610')] },
  { services: ['taskworker'], topic: 'snuba-profile-chunks', label: 'Continuous-profiling chunk metadata', confidence: 'code', evidence: [S('src/sentry/profiles/task.py:1703')] },

  // --- Sentry: outcomes (billing outcomes go to outcomes-billing) -------------
  { services: ['taskworker', 'web', 'events-consumer', 'attachments-consumer', 'transactions-consumer', 'ingest-feedback-events', 'ingest-monitors', 'process-spans'], topic: 'outcomes', label: 'track_outcome(): filtered / invalid / discarded outcomes', confidence: 'code', evidence: [S('src/sentry/utils/outcomes.py:188'), S('src/sentry/ingest/consumer/processors.py:295'), S('src/sentry/spans/consumers/process/flusher.py:304'), S('src/sentry/monitors/consumers/monitor_consumer.py')] },
  { services: ['taskworker', 'web', 'events-consumer', 'attachments-consumer', 'transactions-consumer', 'ingest-feedback-events', 'ingest-monitors', 'process-spans'], topic: 'outcomes-billing', label: 'track_outcome(): ACCEPTED and RATE_LIMITED outcomes', confidence: 'code', evidence: [S('src/sentry/utils/outcomes.py:158'), S('src/sentry/utils/outcomes.py:237')] },

  // --- Sentry: tasks -------------------------------------------------------
  { services: ['web', 'taskworker'], topic: 'taskworker', label: 'Task dispatch (`.delay()` / `apply_async`); all namespaces route to `taskworker` on self-hosted', confidence: 'code', evidence: [S('src/sentry/taskworker/adapters.py:80'), S('src/sentry/conf/server.py:882')] },
  { services: ['taskscheduler'], topic: 'taskworker', label: 'Scheduled (cron-like) tasks from TASKWORKER_REGION_SCHEDULES', confidence: 'code', evidence: [S('src/sentry/runner/commands/run.py:112'), S('src/sentry/conf/server.py:1058')] },
  { services: ['events-consumer', 'attachments-consumer'], topic: 'taskworker', label: 'preprocess_event spawns process / symbolicate / save_event tasks', confidence: 'code', evidence: [S('src/sentry/ingest/consumer/processors.py:324')] },
  { services: ['transactions-consumer'], topic: 'taskworker', label: 'save_event_transaction.delay()', confidence: 'code', evidence: [S('src/sentry/ingest/consumer/processors.py:279')] },
  { services: ['ingest-feedback-events'], topic: 'taskworker', label: 'save_event_feedback.delay()', confidence: 'code', evidence: [S('src/sentry/ingest/consumer/processors.py:287')] },
  { services: ['process-spans'], topic: 'taskworker', label: 'process_segment_task.apply_async() for each flushed segment', confidence: 'code', evidence: [S('src/sentry/spans/consumers/process/flusher.py:277')] },
  { services: ['post-process-forwarder-errors', 'post-process-forwarder-transactions', 'post-process-forwarder-issue-platform'], topic: 'taskworker', label: 'post_process_group.apply_async()', confidence: 'code', evidence: [S('src/sentry/eventstream/kafka/dispatch.py:54')] },

  // --- Snuba ---------------------------------------------------------------
  { services: ['snuba-api'], topic: 'snuba-lw-deletions-generic-events', label: 'Lightweight delete requests for issue-platform rows (search_issues), e.g. from Sentry deletion tasks', confidence: 'code', evidence: [SN('snuba/web/bulk_delete_query.py:65'), S('src/sentry/deletions/tasks/nodestore.py:267')] },
  { services: ['snuba-api'], topic: 'snuba-lw-deletions-eap-items', label: 'Lightweight delete requests for EAP rows (DeleteTraceItems from group deletions; eventstream.eap.deletion-enabled = True)', confidence: 'code', evidence: [SN('snuba/web/bulk_delete_query.py:68'), SN('snuba/web/rpc/v1/endpoint_delete_trace_items.py:161'), S('src/sentry/eventstream/eap.py:23')] },
  { services: ['snuba-api'], topic: 'snuba-queries', label: 'Query log (only when RECORD_QUERIES is enabled)', confidence: 'code', conditional: { option: 'Snuba settings RECORD_QUERIES', default: 'False' }, evidence: [SN('snuba/state/__init__.py:71'), SN('snuba/settings/__init__.py:210')] },

  // --- Other services -----------------------------------------------------
  { services: ['uptime-checker'], topic: 'uptime-results', label: 'Uptime check results', confidence: 'code', evidence: [UC('src/app/config.rs:270'), SH('docker-compose.yml?UPTIME_CHECKER_RESULTS_KAFKA_CLUSTER')] },
];

// Topic notes surfaced in the UI (why a topic is idle, etc.).
export const topicNotes = {
  'monitors-incident-occurrences': 'Idle: crons.dispatch_incident_occurrences_to_consumer defaults to False, so incidents go straight to ingest-occurrences. No consumer is deployed either.',
  'scheduled-subscriptions-events': 'Idle: the combined `subscriptions-scheduler-executor` schedules and executes in one process and skips the scheduled-subscriptions topics.',
  'scheduled-subscriptions-transactions': 'Idle: see scheduled-subscriptions-events.',
  'scheduled-subscriptions-metrics': 'Idle: see scheduled-subscriptions-events.',
  'scheduled-subscriptions-eap-items': 'Idle: see scheduled-subscriptions-events.',
  'snuba-queries': 'Idle: Snuba RECORD_QUERIES = False, and the querylog migration group is not applied on self-hosted (readiness PARTIAL).',
  'ingest-events-backlog': 'Idle: only used with `--stale-threshold-sec`, which Compose does not pass.',
  'ingest-transactions-backlog': 'Idle: only used with `--stale-threshold-sec`, which Compose does not pass.',
  'snuba-lw-deletions-generic-events': 'Produced by snuba-api, but no `lw-deletions` consumer runs in docker-compose.yml, so these deletes are never applied.',
  'snuba-lw-deletions-eap-items': 'Produced by snuba-api, but no `lw-deletions` consumer runs in docker-compose.yml, so these deletes are never applied.',
  'taskworker-control': 'Idle: only used by control-silo processes in a split (SaaS) deployment; self-hosted is a monolith that routes tasks to `taskworker`.',
  'snuba-metrics': 'Also the input of Sentry consumer `metrics-last-seen-updater`, which self-hosted does not deploy.',
  'buffered-segments': 'Idle: segments now go straight to the process_segment task (kept registered for its schema).',
};

// ---------------------------------------------------------------------------
// Runtime HTTP / gRPC / SMTP / pool connections (request direction).
// `services` lists callers; data-store fan-in (Redis/Kafka/ClickHouse/S3) is
// derived from the detailed layers instead.
// ---------------------------------------------------------------------------
export const externals = [
  { id: 'ext:clients', label: 'SDKs & browsers', summary: 'Sentry SDKs sending envelopes, users using the web UI and API clients.' },
  { id: 'ext:monitored-urls', label: 'Monitored URLs', summary: 'Targets of uptime checks (any HTTP(S) endpoint configured in an uptime monitor).' },
  { id: 'ext:mail', label: 'Email recipients', summary: 'Outbound email: direct delivery, or relayed through SES when SES_* is set.' },
];

export const connections = [
  { from: ['ext:clients'], to: 'nginx', type: 'http', label: 'HTTP :80 (host port $SENTRY_BIND)', confidence: 'config', evidence: [SH('docker-compose.yml?$SENTRY_BIND:80/tcp')] },
  { from: ['nginx'], to: 'relay', type: 'http', label: 'relay:3000 — /api/store/, /api/<project>/…, /api/0/relays/', confidence: 'config', evidence: [SH('nginx.conf?proxy_pass http://relay;'), SH('nginx.conf?server relay:3000')] },
  { from: ['nginx'], to: 'web', type: 'http', label: 'web:9000 — UI, API, /_static, /_assets', confidence: 'config', evidence: [SH('nginx.conf?proxy_pass http://sentry;'), SH('nginx.conf?server web:9000')] },
  { from: ['relay'], to: 'web', type: 'http', label: 'upstream http://web:9000/ — relay registration, project configs (fallback to Redis cache), public keys', confidence: 'config', evidence: [SH('relay/config.example.yml?upstream:')] },
  { from: ['web', 'taskworker'], to: 'snuba-api', type: 'http', label: 'snuba-api:1218 — queries, subscription CRUD, delete requests', confidence: 'config', evidence: [SH('docker-compose.yml?SNUBA: "http://snuba-api:1218"'), S('src/sentry/conf/server.py:1816')] },
  { from: ['web'], to: 'vroom', type: 'http', label: 'vroom:8085 — profile, chunk and flamegraph APIs', confidence: 'code', evidence: [SH('docker-compose.yml?VROOM: "http://vroom:8085"'), S('src/sentry/profiles/utils.py'), S('src/sentry/api/endpoints/project_profiling_profile.py')] },
  { from: ['taskworker'], to: 'vroom', type: 'http', label: 'vroom:8085 — statistical detectors read profile data', confidence: 'code', evidence: [S('src/sentry/tasks/statistical_detectors.py')] },
  { from: ['taskworker'], to: 'symbolicator', type: 'http', label: 'symbolicator:3021 — native / JS / JVM symbolication, profile symbolication, ProGuard', confidence: 'code', evidence: [SH('sentry/config.example.yml?url: "http://symbolicator:3021"'), S('src/sentry/tasks/symbolication.py'), S('src/sentry/tasks/store.py'), S('src/sentry/profiles/task.py:558')] },
  { from: ['symbolicator'], to: 'web', type: 'http', label: 'web:9000 — "sentry" source: fetches debug files and artifact bundles through the internal URL', confidence: 'code', evidence: [S('src/sentry/lang/native/sources.py:443'), SH('sentry/config.example.yml?system.internal-url-prefix')] },
  { from: ['web'], to: 'uptime-checker', type: 'http', label: 'uptime-checker:12345 — Test Monitor previews and assertion validation', confidence: 'config', evidence: [SH('sentry/sentry.conf.example.py?api_endpoint="uptime-checker:12345"'), S('src/sentry/uptime/checker_api.py')] },
  { from: ['uptime-checker'], to: 'ext:monitored-urls', type: 'http', label: 'HTTP(S) uptime checks', confidence: 'code', evidence: [UC('src/app/config.rs')] },
  { from: ['launchpad-taskworker'], to: 'web', type: 'http', label: 'web:9000 — download preprod artifacts, upload size analysis and results (RPC shared secret)', confidence: 'code', evidence: [SH('docker-compose.yml?SENTRY_BASE_URL: "http://web:9000"'), LP('src/launchpad/sentry_client.py:177')] },
  { from: ['taskworker'], to: 'taskbroker', type: 'grpc', label: 'taskbroker:50051 — GetTask / SetTaskStatus (application=sentry)', confidence: 'config', evidence: [SH('docker-compose.yml?--rpc-host=taskbroker:50051'), TB('src/grpc/server.rs:44')] },
  { from: ['launchpad-taskworker'], to: 'taskbroker', type: 'grpc', label: 'taskbroker:50051 — GetTask / SetTaskStatus (application=launchpad)', confidence: 'config', evidence: [SH('docker-compose.yml?LAUNCHPAD_WORKER_RPC_HOST'), LP('src/launchpad/worker/app.py')] },
  { from: ['web', 'taskworker'], to: 'smtp', type: 'smtp', label: 'smtp:25 — notification and account email', confidence: 'config', evidence: [SH("sentry/config.example.yml?mail.host: 'smtp'")] },
  { from: ['smtp'], to: 'ext:mail', type: 'smtp', label: 'Outbound SMTP (direct or SES relay)', confidence: 'config', evidence: [SH('docker-compose.yml#smtp')] },
  { from: ['pgbouncer'], to: 'postgres', type: 'pg', label: 'postgres:5432 — DB `postgres`, POOL_MODE=transaction', confidence: 'config', evidence: [SH('docker-compose.yml?DB_HOST: postgres'), SH('docker-compose.yml?POOL_MODE: transaction')] },
];
// Every Sentry-image container (derived: image sentry-self-hosted-local / sentry-cleanup-self-hosted-local):
export const sentryImageConnections = [
  { to: 'pgbouncer', type: 'pg', label: 'pgbouncer:5432 — Django DATABASES (DB `postgres`)', confidence: 'config', evidence: [SH('sentry/sentry.conf.example.py?"HOST": "pgbouncer"')] },
  { to: 'memcached', type: 'memcached', label: 'memcached:11211 — Django CACHES', confidence: 'config', evidence: [SH('sentry/sentry.conf.example.py?"LOCATION": ["memcached:11211"]')] },
];

// ---------------------------------------------------------------------------
// ClickHouse (single node, database `default`)
// status: active | legacy (exists, not written) | idle (exists, nothing uses it on self-hosted)
// ---------------------------------------------------------------------------
const M = (p) => SN(`snuba/snuba_migrations/${p}`);
export const clickhouse = {
  database: 'default',
  databaseEvidence: [SN('snuba/settings/__init__.py:105'), SH('docker-compose.yml?CLICKHOUSE_HOST: clickhouse')],
  systemDatabaseNote: 'ClickHouse `system` database. Self-hosted disables the query/trace/metric log tables (clickhouse/config.xml) and the installer truncates leftover query logs.',
  tables: [
    { name: 'errors_local', engine: 'ReplacingMergeTree', group: 'events', status: 'active', summary: 'Error events, one row per event (Discover, issue search, alerts).', evidence: [M('events/0011_rebuild_errors.py:119')] },
    { name: 'transactions_local', engine: 'ReplacingMergeTree', group: 'transactions', status: 'active', summary: 'Transaction events (legacy performance data).', evidence: [M('transactions/0001_transactions.py:66')] },
    { name: 'discover_local', engine: 'Merge(^errors_local$|^transactions_local$)', group: 'discover', status: 'active', summary: 'Merge table that reads errors_local and transactions_local together for Discover.', evidence: [M('discover/0008_discover_fix_add_local_table.py:61')] },
    { name: 'search_issues_local_v2', engine: 'ReplacingMergeTree', group: 'search_issues', status: 'active', summary: 'Issue-platform events (performance, crons, uptime, feedback, profiling issues).', evidence: [M('search_issues/0005_search_issues_v2.py:73')] },
    { name: 'search_issues_local', engine: 'ReplacingMergeTree', group: 'search_issues', status: 'legacy', summary: 'Superseded v1 table; still created by migrations, no longer written.', evidence: [M('search_issues/0004_rebuild_search_issues_with_version.py:102')] },
    { name: 'group_attributes_local', engine: 'ReplacingMergeTree', group: 'group_attributes', status: 'active', summary: 'Latest attributes per issue (status, assignee, priority…) for issue search.', evidence: [M('group_attributes/0001_group_attributes.py:39')] },
    { name: 'outcomes_raw_local', engine: 'MergeTree', group: 'outcomes', status: 'active', summary: 'Raw outcomes (accepted / filtered / rate-limited / invalid / client discards).', evidence: [M('outcomes/0001_outcomes.py:44')] },
    { name: 'outcomes_hourly_local', engine: 'SummingMergeTree', group: 'outcomes', status: 'active', summary: 'Hourly outcome rollups (Stats page, usage).', evidence: [M('outcomes/0001_outcomes.py:55')] },
    { name: 'outcomes_daily_local_v2', engine: 'SummingMergeTree', group: 'outcomes', status: 'active', summary: 'Daily outcome rollups.', evidence: [M('outcomes/0010_outcomes_daily_fixed_partitioning.py:42')] },
    { name: 'llm_proxy_cost_raw_local', engine: 'MergeTree', group: 'outcomes', status: 'idle', summary: 'Created by migrations; no `snuba-llm-proxy-cost` consumer runs on self-hosted.', evidence: [M('outcomes/0013_llm_proxy_cost.py:44')] },
    { name: 'metrics_raw_v2_local', engine: 'MergeTree', group: 'metrics', status: 'active', summary: 'Raw release-health metric buckets (sessions/users).', evidence: [M('metrics/0022_repartition_polymorphic_table.py:42')] },
    { name: 'metrics_counters_v2_local', engine: 'AggregatingMergeTree', group: 'metrics', status: 'active', summary: 'Aggregated counter metrics (session counts).', evidence: [M('metrics/0025_metrics_counters_aggregate_v2.py:27')] },
    { name: 'metrics_distributions_v2_local', engine: 'AggregatingMergeTree', group: 'metrics', status: 'active', summary: 'Aggregated distribution metrics (session duration).', evidence: [M('metrics/0029_metrics_distributions_aggregate_v2.py:36')] },
    { name: 'metrics_sets_v2_local', engine: 'AggregatingMergeTree', group: 'metrics', status: 'active', summary: 'Aggregated set metrics (unique users).', evidence: [M('metrics/0028_metrics_sets_aggregate_v2.py:27')] },
    { name: 'replays_local', engine: 'ReplacingMergeTree', group: 'replays', status: 'active', summary: 'Replay events (one row per replay segment event).', evidence: [M('replays/0001_replays.py:62')] },
    { name: 'replays_aggregated_local', engine: 'AggregatingMergeTree', group: 'replays', status: 'active', summary: 'Per-hour aggregated replay rows for the replay index.', evidence: [M('replays/0019_add_materialization.py:29')] },
    { name: 'profiles_local', engine: 'ReplacingMergeTree', group: 'profiles', status: 'active', summary: 'Transaction-profile metadata (bytes live in the S3 `profiles` bucket).', evidence: [M('profiles/0001_profiles.py:45')] },
    { name: 'functions_raw_local', engine: 'MergeTree', group: 'functions', status: 'active', summary: 'Per-function samples extracted from profiles.', evidence: [M('functions/0001_functions.py:110')] },
    { name: 'functions_mv_local', engine: 'AggregatingMergeTree', group: 'functions', status: 'active', summary: 'Aggregated function metrics (flamegraph/function trends).', evidence: [M('functions/0001_functions.py:86')] },
    { name: 'profile_chunks_local', engine: 'ReplacingMergeTree', group: 'profile_chunks', status: 'active', summary: 'Continuous-profiling chunk metadata.', evidence: [M('profile_chunks/0001_create_profile_chunks_table.py:43')] },
    { name: 'eap_items_1_local', engine: 'ReplacingMergeTree', group: 'events_analytics_platform', status: 'active', summary: 'EAP trace items: spans, logs, trace metrics, uptime results, processing errors, preprod metrics, accepted outcomes are derived from it.', evidence: [M('events_analytics_platform/0024_items.py:20')] },
    { name: 'eap_items_1_downsample_8_local', engine: 'ReplacingMergeTree', group: 'events_analytics_platform', status: 'active', summary: '1/8 sampled tier of eap_items_1_local (fast, extrapolated queries).', evidence: [M('events_analytics_platform/0032_sampled_storage_views.py:116')] },
    { name: 'eap_items_1_downsample_64_local', engine: 'ReplacingMergeTree', group: 'events_analytics_platform', status: 'active', summary: '1/64 sampled tier of eap_items_1_local.', evidence: [M('events_analytics_platform/0032_sampled_storage_views.py:116')] },
    { name: 'eap_items_1_downsample_512_local', engine: 'ReplacingMergeTree', group: 'events_analytics_platform', status: 'active', summary: '1/512 sampled tier of eap_items_1_local.', evidence: [M('events_analytics_platform/0032_sampled_storage_views.py:116')] },
    { name: 'eap_item_co_occurring_attrs_2_local', engine: 'SummingMergeTree', group: 'events_analytics_platform', status: 'active', summary: 'Which attribute keys occur together (attribute autocomplete in Explore).', evidence: [M('events_analytics_platform/0062_add_count_to_co_occurring_attrs.py:104')] },
    { name: 'eap_item_co_occurring_attrs_1_local', engine: 'ReplacingMergeTree', group: 'events_analytics_platform', status: 'legacy', summary: 'v1 co-occurring attributes; its materialized view was dropped in EAP migration 0063, so it is no longer fed.', evidence: [M('events_analytics_platform/0030_smart_autocomplete_items.py:68'), M('events_analytics_platform/0063_remove_old_co_occurring_attrs_mv.py:23')] },
    { name: 'eap_items_2_local', engine: 'ReplacingMergeTree (copy of eap_items_1_local)', group: 'events_analytics_platform', status: 'idle', summary: 'EAP v2 table created by migration 0069. Nothing writes it on self-hosted (the consumer runs `--storage eap_items`) and reads stay on v1 unless runtime option `eap_items_2_tiers` is set.', evidence: [M('events_analytics_platform/0069_create_eap_items_2_tables.py:151'), SN('snuba/datasets/entities/storage_selectors/eap_items.py:18')] },
    { name: 'eap_items_2_downsample_8_local', engine: 'ReplacingMergeTree', group: 'events_analytics_platform', status: 'idle', summary: 'v2 1/8 tier (idle, see eap_items_2_local).', evidence: [M('events_analytics_platform/0069_create_eap_items_2_tables.py:64')] },
    { name: 'eap_items_2_downsample_64_local', engine: 'ReplacingMergeTree', group: 'events_analytics_platform', status: 'idle', summary: 'v2 1/64 tier (idle).', evidence: [M('events_analytics_platform/0069_create_eap_items_2_tables.py:65')] },
    { name: 'eap_items_2_downsample_512_local', engine: 'ReplacingMergeTree', group: 'events_analytics_platform', status: 'idle', summary: 'v2 1/512 tier (idle).', evidence: [M('events_analytics_platform/0069_create_eap_items_2_tables.py:66')] },
    { name: 'groupedmessage_local', engine: 'ReplacingMergeTree', group: 'events (cdc)', status: 'legacy', summary: 'Postgres CDC mirror of groups. CDC is deprecated; nothing writes it.', evidence: [M('events/0007_groupedmessages.py:32'), SN('snuba/migrations/group_loader.py:91')] },
    { name: 'groupassignee_local', engine: 'ReplacingMergeTree', group: 'events (cdc)', status: 'legacy', summary: 'Postgres CDC mirror of assignees. CDC is deprecated; nothing writes it.', evidence: [M('events/0008_groupassignees.py:26')] },
    { name: 'migrations_local', engine: 'ReplacingMergeTree', group: 'system', status: 'active', summary: 'Snuba migration state (written by `snuba bootstrap` / `migrations migrate`).', evidence: [SN('snuba/migrations/system_migrations/0001_migrations.py:39')] },
  ],
  // Materialized views: source table → view → destination table.
  materializedViews: [
    { name: 'outcomes_mv_hourly_local_v2', from: 'outcomes_raw_local', to: 'outcomes_hourly_local', evidence: [M('outcomes/0012_outcomes_matview_quantity64.py:44')] },
    { name: 'outcomes_mv_daily_local_v3', from: 'outcomes_raw_local', to: 'outcomes_daily_local_v2', evidence: [M('outcomes/0012_outcomes_matview_quantity64.py:70')] },
    { name: 'metrics_counters_polymorphic_mv_v4_local', from: 'metrics_raw_v2_local', to: 'metrics_counters_v2_local', evidence: [M('metrics/0027_fix_migration_0026.py:31')] },
    { name: 'metrics_distributions_polymorphic_mv_v4_local', from: 'metrics_raw_v2_local', to: 'metrics_distributions_v2_local', evidence: [M('metrics/0032_redo_0030_and_0031_without_timestamps.py:34')] },
    { name: 'metrics_sets_polymorphic_mv_v4_local', from: 'metrics_raw_v2_local', to: 'metrics_sets_v2_local', evidence: [M('metrics/0032_redo_0030_and_0031_without_timestamps.py:58')] },
    { name: 'replays_aggregation_mv', from: 'replays_local', to: 'replays_aggregated_local', evidence: [M('replays/0019_add_materialization.py:43')] },
    { name: 'functions_local', from: 'functions_raw_local', to: 'functions_mv_local', note: 'v1 view (migration 0001); migration 0004 adds functions_v2_local without dropping it.', evidence: [M('functions/0001_functions.py:71')] },
    { name: 'functions_v2_local', from: 'functions_raw_local', to: 'functions_mv_local', evidence: [M('functions/0004_functions_v2.py:133')] },
    { name: 'eap_items_1_downsample_8_mv_10', from: 'eap_items_1_local', to: 'eap_items_1_downsample_8_local', evidence: [M('events_analytics_platform/0068_downsample_mv_carry_version.py:34'), M('events_analytics_platform/templates.py:154')] },
    { name: 'eap_items_1_downsample_64_mv_10', from: 'eap_items_1_local', to: 'eap_items_1_downsample_64_local', evidence: [M('events_analytics_platform/0068_downsample_mv_carry_version.py:34')] },
    { name: 'eap_items_1_downsample_512_mv_10', from: 'eap_items_1_local', to: 'eap_items_1_downsample_512_local', evidence: [M('events_analytics_platform/0068_downsample_mv_carry_version.py:34')] },
    { name: 'eap_item_co_occurring_attrs_3_mv', from: 'eap_items_1_local', to: 'eap_item_co_occurring_attrs_2_local', evidence: [M('events_analytics_platform/0062_add_count_to_co_occurring_attrs.py:106')] },
    { name: 'eap_item_co_occurring_attrs_4_mv', from: 'eap_items_2_local', to: 'eap_item_co_occurring_attrs_2_local', idle: true, evidence: [M('events_analytics_platform/0072_co_occurring_attrs_from_eap_items_2.py:63')] },
    { name: 'eap_items_2_downsample_8_mv_1', from: 'eap_items_2_local', to: 'eap_items_2_downsample_8_local', idle: true, evidence: [M('events_analytics_platform/0070_create_eap_items_2_downsample_mvs.py:92')] },
    { name: 'eap_items_2_downsample_64_mv_1', from: 'eap_items_2_local', to: 'eap_items_2_downsample_64_local', idle: true, evidence: [M('events_analytics_platform/0070_create_eap_items_2_downsample_mvs.py:92')] },
    { name: 'eap_items_2_downsample_512_mv_1', from: 'eap_items_2_local', to: 'eap_items_2_downsample_512_local', idle: true, evidence: [M('events_analytics_platform/0070_create_eap_items_2_downsample_mvs.py:92')] },
  ],
  // Merge-engine table reading other tables.
  merges: [{ name: 'discover_local', from: ['errors_local', 'transactions_local'], evidence: [M('discover/0008_discover_fix_add_local_table.py:61')] }],
  // Tables snuba-api reads for queries (entities → storages → local tables).
  apiReads: [
    'errors_local', 'transactions_local', 'discover_local', 'search_issues_local_v2', 'group_attributes_local',
    'outcomes_raw_local', 'outcomes_hourly_local', 'outcomes_daily_local_v2',
    'metrics_raw_v2_local', 'metrics_counters_v2_local', 'metrics_distributions_v2_local', 'metrics_sets_v2_local',
    'replays_local', 'replays_aggregated_local', 'profiles_local', 'functions_raw_local', 'functions_mv_local', 'profile_chunks_local',
    'eap_items_1_local', 'eap_items_1_downsample_8_local', 'eap_items_1_downsample_64_local', 'eap_items_1_downsample_512_local',
    'eap_item_co_occurring_attrs_2_local',
  ],
  apiReadsEvidence: [SN('snuba/datasets/configuration'), SN('snuba/datasets/entities/storage_selectors/eap_items.py:33')],
  // Migration groups that self-hosted does NOT apply.
  skippedMigrationGroups: [
    { group: 'querylog', reason: 'readiness PARTIAL; self-hosted SUPPORTED_STATES = {deprecate, complete}', evidence: [SN('snuba/migrations/groups.py:120'), SN('snuba/settings/settings_self_hosted.py:25')] },
    { group: 'test_migration', reason: 'readiness PARTIAL', evidence: [SN('snuba/migrations/groups.py:140')] },
  ],
};

// ---------------------------------------------------------------------------
// Redis / Valkey (logical key-spaces)
// access: "r" | "w" | "rw" from the service's point of view.
// ---------------------------------------------------------------------------
export const redis = {
  databases: [
    { id: 'redis:db:0', label: 'DB 0 — Sentry, Relay, uptime-checker', evidence: [SH('sentry/sentry.conf.example.py?"db": "0"'), SH('relay/config.example.yml?redis: redis://redis:6379'), SH('docker-compose.yml?UPTIME_CHECKER_REDIS_HOST')] },
    { id: 'redis:db:1', label: 'DB 1 — Snuba', evidence: [SN('snuba/settings/settings_self_hosted.py:21'), SH('docker-compose.yml?REDIS_HOST: redis')] },
  ],
  keyspaces: [
    { id: 'relay-project-configs', db: 0, label: 'Relay project configs', keys: 'relayconfig:{public_key}', summary: 'Computed project configs. Sentry writes, Relay reads (falls back to HTTP upstream).', access: [['taskworker', 'w'], ['relay', 'r']], confidence: 'code', evidence: [S('src/sentry/relay/projectconfig_cache/redis.py'), R('relay-server/src/services/projects/source/redis.rs:129'), R('relay-config/src/config.rs:1253')] },
    { id: 'quotas', db: 0, label: 'Quotas & rate-limit counters', keys: 'quota:*', summary: 'RedisQuota counters. Relay enforces and increments; Sentry reads usage and configures quotas.', access: [['relay', 'rw'], ['web', 'r']], confidence: 'code', evidence: [SH('sentry/sentry.conf.example.py?SENTRY_QUOTAS'), R('relay-config/src/redis.rs:172'), S('src/sentry/quotas/redis.py')] },
    { id: 'processing-store', db: 0, label: 'Event processing store', keys: 'e:{cache_key}', summary: 'Raw event payloads between the ingest consumers and the save_event / save_event_transaction tasks.', access: [['events-consumer', 'w'], ['attachments-consumer', 'w'], ['transactions-consumer', 'w'], ['taskworker', 'rw']], confidence: 'code', evidence: [S('src/sentry/conf/server.py:1744'), S('src/sentry/ingest/consumer/processors.py:231')] },
    { id: 'attachment-cache', db: 0, label: 'Attachment cache', keys: 'attachment chunks & metadata', summary: 'Attachment chunks held until the event is saved (DefaultAttachmentCache on the Redis default cache).', access: [['attachments-consumer', 'w'], ['events-consumer', 'w'], ['taskworker', 'r']], confidence: 'code', evidence: [S('src/sentry/ingest/consumer/processors.py:353'), S('src/sentry/conf/server.py:1740')] },
    { id: 'app-cache', db: 0, label: 'Sentry default cache', keys: 'various', summary: 'SENTRY_CACHE (RedisCache): dedupe keys, short-lived app caches, sessions.', access: [['web', 'rw'], ['taskworker', 'rw'], ['events-consumer', 'rw'], ['transactions-consumer', 'rw']], confidence: 'config', evidence: [SH('sentry/sentry.conf.example.py?SENTRY_CACHE = "sentry.cache.redis.RedisCache"'), S('src/sentry/ingest/consumer/processors.py:328')] },
    { id: 'buffers', db: 0, label: 'Write buffers', keys: 'b:*', summary: 'RedisBuffer: counter increments (times_seen, last_seen…) batched and flushed to Postgres by tasks.', access: [['taskworker', 'rw'], ['web', 'w']], confidence: 'config', evidence: [SH('sentry/sentry.conf.example.py?SENTRY_BUFFER = "sentry.buffer.redis.RedisBuffer"')] },
    { id: 'digests', db: 0, label: 'Notification digests', keys: 'd:*', summary: 'Digest timelines for batched alert emails.', access: [['taskworker', 'rw']], confidence: 'config', evidence: [SH('sentry/sentry.conf.example.py?SENTRY_DIGESTS')] },
    { id: 'rate-limiter', db: 0, label: 'Rate limiter', keys: 'rl:*', summary: 'RedisRateLimiter for notifications and API endpoints.', access: [['web', 'rw'], ['taskworker', 'rw']], confidence: 'config', evidence: [SH('sentry/sentry.conf.example.py?SENTRY_RATELIMITER')] },
    { id: 'span-buffer', db: 0, label: 'Span buffer', keys: 'span-buf:*', summary: 'Spans grouped by trace/segment until the segment is complete, then flushed to process_segment.', access: [['process-spans', 'rw'], ['taskworker', 'rw']], confidence: 'code', rationale: 'taskworker access: process_segment dedupe keys use Redis (get_dedupe_redis_client).', evidence: [S('src/sentry/spans/buffer.py:150'), S('src/sentry/spans/consumers/process_segments/tasks.py:45')] },
    { id: 'uptime-configs', db: 0, label: 'Uptime check configs', keys: 'uptime:configs:{p}, uptime:updates:{p}', summary: 'Sentry publishes check configs per partition; uptime-checker loads them and consumes the update queue.', access: [['taskworker', 'w'], ['uptime-checker', 'rw']], confidence: 'code', evidence: [S('src/sentry/uptime/config_producer.py:39'), UC('src/check_config_provider/redis_config_provider.rs:27')] },
    { id: 'crons-clock', db: 0, label: 'Crons clock state', keys: 'monitors clock / partition timestamps', summary: 'Per-partition clock positions used to emit global clock ticks; system-incident detection.', access: [['ingest-monitors', 'rw'], ['monitors-clock-tick', 'rw']], confidence: 'code', rationale: 'monitors-clock-tick access: system_incidents.py reads/writes the same cluster when processing ticks.', evidence: [S('src/sentry/monitors/clock_dispatch.py:163'), S('src/sentry/monitors/system_incidents.py:72')] },
    { id: 'task-scheduler', db: 0, label: 'Task scheduler run state', keys: 'RunStorage keys', summary: 'Last-run timestamps so each periodic task fires once per interval.', access: [['taskscheduler', 'rw']], confidence: 'code', evidence: [S('src/sentry/runner/commands/run.py:124')] },
    { id: 'alerting-state', db: 0, label: 'Alerting & workflow-engine state', keys: 'various', summary: 'Workflow-engine buffers, incident rules, dynamic sampling rules, statistical detectors, escalation thresholds, self-chain idempotency.', access: [['taskworker', 'rw'], ['web', 'rw'], ['uptime-results', 'rw']], confidence: 'inferred', rationale: 'All of these *_REDIS_CLUSTER settings point at "default"; exact key usage per container is spread across many modules.', evidence: [S('src/sentry/conf/server.py:184'), S('src/sentry/taskworker/selfchain_idempotency.py:37')] },
    { id: 'metrics-indexer-limiter', db: 0, label: 'Metrics indexer write limiter', keys: 'sentry-metrics indexer limits', summary: 'Write-rate limiter for new metric strings in the release-health indexer.', access: [['metrics-consumer', 'rw']], confidence: 'code', evidence: [S('src/sentry/conf/server.py:1878'), S('src/sentry/sentry_metrics/configuration.py:75')] },

    { id: 'snuba-cache', db: 1, label: 'Snuba query cache', keys: 'cache', summary: 'Result cache for identical ClickHouse queries.', access: [['snuba-api', 'rw']], confidence: 'code', evidence: [SN('snuba/web/db_query.py:84')] },
    { id: 'snuba-rate-limiter', db: 1, label: 'Snuba rate limiter & allocation policies', keys: 'rate_limiter', summary: 'Concurrent/byte-scanned limits per referrer and project.', access: [['snuba-api', 'rw'], ['snuba-subscription-consumer-events', 'rw'], ['snuba-subscription-consumer-transactions', 'rw'], ['snuba-subscription-consumer-metrics', 'rw'], ['snuba-subscription-consumer-eap-items', 'rw']], confidence: 'inferred', rationale: 'Subscription executors run queries through the same query pipeline that applies the rate limiter.', evidence: [SN('snuba/state/rate_limit.py:33'), SN('snuba/query/allocation_policies/bytes_scanned_base.py:15')] },
    { id: 'snuba-subscription-store', db: 1, label: 'Alert subscriptions', keys: 'subscription_store', summary: 'Subscriptions created by Sentry through snuba-api; executors load them per partition.', access: [['snuba-api', 'w'], ['snuba-subscription-consumer-events', 'r'], ['snuba-subscription-consumer-transactions', 'r'], ['snuba-subscription-consumer-metrics', 'r'], ['snuba-subscription-consumer-eap-items', 'r']], confidence: 'code', evidence: [SN('snuba/subscriptions/subscription.py:17'), SN('snuba/subscriptions/combined_scheduler_executor.py:33')] },
    { id: 'snuba-replacements-store', db: 1, label: 'Replacement state', keys: 'replacements_store', summary: 'Per-project replacement flags (excluded groups, FINAL needed) written by the replacer and applied at query time.', access: [['snuba-replacer', 'w'], ['snuba-api', 'r']], confidence: 'code', evidence: [SN('snuba/replacers/replacements_and_expiry.py:17'), SN('snuba/replacers/projects_query_flags.py:21')] },
    { id: 'snuba-config', db: 1, label: 'Snuba config store', keys: 'config', summary: 'Used by the lightweight-deletes consumer, which self-hosted does not run (idle).', access: [], idle: true, confidence: 'code', evidence: [SN('snuba/lw_deletions/strategy.py:76')] },
    { id: 'snuba-dlq', db: 1, label: 'Snuba DLQ replay instructions', keys: 'dlq', summary: 'Used by `snuba dlq-consumer`, which self-hosted does not run (idle).', access: [], idle: true, confidence: 'code', evidence: [SN('snuba/consumers/dlq.py:18')] },
    { id: 'snuba-optimize', db: 1, label: 'Snuba optimize state', keys: 'optimize', summary: 'Used by `snuba optimize`, which self-hosted does not schedule (idle).', access: [], idle: true, confidence: 'code', evidence: [SN('snuba/cli/optimize.py:141')] },
    { id: 'snuba-admin-auth', db: 1, label: 'Snuba admin auth', keys: 'admin_auth', summary: 'Used by snuba-admin, which self-hosted does not deploy (idle).', access: [], idle: true, confidence: 'code', evidence: [SN('snuba/admin/auth.py:19')] },
    { id: 'snuba-manual-jobs', db: 1, label: 'Snuba manual jobs', keys: 'manual_jobs', summary: 'Used by Snuba manual jobs, not run on self-hosted (idle).', access: [], idle: true, confidence: 'code', evidence: [SN('snuba/manual_jobs/redis.py:9')] },
  ],
};

// ---------------------------------------------------------------------------
// Postgres (logical domains of the `postgres` database)
// ---------------------------------------------------------------------------
const CONSUMERS_READING_PROJECTS = ['events-consumer', 'attachments-consumer', 'transactions-consumer', 'ingest-feedback-events', 'ingest-monitors', 'ingest-occurrences', 'process-spans', 'uptime-results', 'monitors-clock-tasks'];
export const postgres = {
  database: 'postgres',
  evidence: [SH('sentry/sentry.conf.example.py?"NAME": "postgres"'), SH('docker-compose.yml?DB_NAME: postgres')],
  note: 'About 311 Django models declare an explicit db_table at 26.11.0; the domains below group them by Django app / table prefix. Tables listed per domain are representative, not exhaustive.',
  domains: [
    { id: 'core', label: 'Core: orgs, projects, users & settings', tables: ['auth_user', 'sentry_organization', 'sentry_project', 'sentry_team', 'sentry_projectkey', 'sentry_option', 'sentry_apitoken', 'sentry_dashboard', 'explore_exploresavedquery'], access: [['web', 'rw'], ['taskworker', 'rw'], ['sentry-cleanup', 'w'], ...CONSUMERS_READING_PROJECTS.map((s) => [s, 'r'])], confidence: 'code', rationale: 'Consumers resolve projects/orgs (Project.objects.get_from_cache) for every message.', evidence: [S('src/sentry/ingest/consumer/simple_event.py:64'), S('src/sentry/models/project.py')] },
    { id: 'issues', label: 'Issues: groups, hashes, activity, attachments metadata', tables: ['sentry_groupedmessage', 'sentry_grouphash', 'sentry_groupassignee', 'sentry_activity', 'sentry_eventattachment', 'sentry_userreport', 'sentry_groupemailthread'], access: [['taskworker', 'rw'], ['ingest-occurrences', 'rw'], ['web', 'rw'], ['attachments-consumer', 'w'], ['sentry-cleanup', 'w']], confidence: 'code', evidence: [S('src/sentry/event_manager.py'), S('src/sentry/issues/occurrence_consumer.py:96'), S('src/sentry/ingest/consumer/processors.py:411'), S('src/sentry/runner/commands/cleanup.py:219')] },
    { id: 'releases-files', label: 'Releases, artifacts & file metadata', tables: ['sentry_release', 'sentry_releasefile', 'sentry_artifactbundle', 'sentry_projectdebugfile', 'sentry_file', 'sentry_fileblob', 'sentry_commit', 'sentry_deploy'], access: [['web', 'rw'], ['taskworker', 'rw'], ['sentry-cleanup', 'w']], confidence: 'code', rationale: 'Blob bytes live on the filesystem filestore (sentry-data volume); rows here are metadata.', evidence: [S('src/sentry/models/files/abstractfileblob.py:236'), S('src/sentry/runner/commands/cleanup.py:1257')] },
    { id: 'alerts-workflow', label: 'Alerts & workflow engine', tables: ['sentry_alertrule', 'sentry_rule', 'sentry_snubaquery', 'sentry_querysubscription', 'workflow_engine_detector', 'workflow_engine_workflow', 'sentry_incident'], access: [['web', 'rw'], ['taskworker', 'rw'], ['uptime-results', 'rw'], ['monitors-clock-tasks', 'r']], confidence: 'code', rationale: 'uptime-results runs process_detectors; crons detectors are looked up when incidents are raised.', evidence: [S('src/sentry/uptime/consumers/results_consumer.py:66'), S('src/sentry/monitors/logic/incident_occurrence.py:147')] },
    { id: 'crons', label: 'Crons: monitors & check-ins', tables: ['sentry_monitor', 'sentry_monitorenvironment', 'sentry_monitorcheckin', 'sentry_monitorincident'], access: [['ingest-monitors', 'rw'], ['monitors-clock-tasks', 'rw'], ['monitors-clock-tick', 'r'], ['web', 'rw'], ['taskworker', 'rw']], confidence: 'code', evidence: [S('src/sentry/monitors/consumers/monitor_consumer.py'), S('src/sentry/monitors/consumers/clock_tasks_consumer.py')] },
    { id: 'uptime', label: 'Uptime monitors', tables: ['uptime_uptimesubscription', 'uptime_uptimesubscriptionregion', 'uptime_uptimeresponsecapture'], access: [['uptime-results', 'rw'], ['web', 'rw'], ['taskworker', 'rw']], confidence: 'code', evidence: [S('src/sentry/uptime/consumers/results_consumer.py')] },
    { id: 'metrics-indexer', label: 'Metrics string indexer', tables: ['sentry_stringindexer'], access: [['metrics-consumer', 'rw'], ['web', 'r'], ['taskworker', 'r']], confidence: 'code', rationale: 'Release-health queries resolve indexed strings when reading metrics.', evidence: [S('src/sentry/sentry_metrics/indexer/postgres/models.py:37')] },
    { id: 'replays', label: 'Replays metadata', tables: ['replays_replayrecordingsegment', 'replays_replaydeletionjob'], access: [['taskworker', 'rw'], ['web', 'rw']], confidence: 'inferred', rationale: 'Replay deletion jobs are created via API and executed by tasks; recording segments are stored in the filestore.', evidence: [S('src/sentry/replays/tasks.py:198')] },
    { id: 'preprod', label: 'Preprod (mobile builds)', tables: ['sentry_preprodartifact', 'sentry_preprodartifactsizemetrics', 'sentry_preprodartifactsizecomparison', 'sentry_installablepreprodartifact'], access: [['web', 'rw'], ['taskworker', 'rw']], confidence: 'code', rationale: 'Launchpad never touches Postgres; it updates artifacts through the web API.', evidence: [S('src/sentry/preprod/tasks.py:1083'), LP('src/launchpad/sentry_client.py:255')] },
    { id: 'integrations', label: 'Integrations, identities & notifications', tables: ['sentry_integration', 'sentry_organizationintegration', 'sentry_identity', 'sentry_notificationsettingoption', 'sentry_sentryapp', 'sentry_servicehook'], access: [['web', 'rw'], ['taskworker', 'rw']], confidence: 'inferred', rationale: 'Integration setup happens in web; webhooks/notifications are sent from tasks.', evidence: [S('src/sentry/integrations')] },
    { id: 'hybrid-cloud', label: 'Hybrid-cloud outboxes & mappings', tables: ['sentry_regionoutbox', 'sentry_controloutbox', 'sentry_organizationmapping', 'sentry_regiontombstone'], access: [['web', 'w'], ['taskworker', 'rw']], confidence: 'inferred', rationale: 'Model saves write outboxes; drain tasks process them, even in a monolith.', evidence: [S('src/sentry/hybridcloud')] },
    { id: 'nodestore-legacy', label: 'Legacy nodestore_node', tables: ['nodestore_node'], access: [['taskworker', 'r'], ['web', 'r'], ['sentry-cleanup', 'w']], confidence: 'code', conditional: { option: 'SENTRY_NODESTORE_OPTIONS read_through / delete_through', default: 'only appended by install/bootstrap-s3-nodestore.sh when nodestore_node had rows' }, evidence: [NS3('sentry_nodestore_s3/backend.py:86'), SH('install/bootstrap-s3-nodestore.sh?read_through')] },
  ],
};

// ---------------------------------------------------------------------------
// SeaweedFS (S3) — `weed mini`
// ---------------------------------------------------------------------------
export const seaweedfs = {
  components: [
    { id: 'sw:master', label: 'master :9333', summary: 'Cluster master (volume assignment). Health: /cluster/healthz.', evidence: [SW('weed/command/mini.go:442')] },
    { id: 'sw:volume', label: 'volume server :9340', summary: 'Stores object bytes in volume files under /data (index: leveldbLarge in /data/idx).', evidence: [SW('weed/command/mini.go:372'), SH('docker-compose.yml?-volume.index=leveldbLarge')] },
    { id: 'sw:filer', label: 'filer :8888', summary: 'Namespace / metadata (buckets, object keys) in LevelDB at /data/filerldb2.', evidence: [SW('weed/command/mini.go:468'), SW('weed/command/mini.go:391')] },
    { id: 'sw:s3', label: 'S3 gateway :8333', summary: 'S3 API used by Sentry and vroom (credentials sentry/sentry). SSE-S3 KEK in /data/.mini_sse_kek.', evidence: [SW('weed/command/mini.go:374'), SW('weed/command/mini.go:739'), SH('docker-compose.yml?AWS_ACCESS_KEY_ID: sentry')] },
    { id: 'sw:admin', label: 'Admin UI :12535', summary: 'Enabled by default in weed mini (-admin.ui=true; legacy port 23646). Not published to the host.', evidence: [SW('weed/command/mini.go:436'), SW('weed/command/mini.go:59')] },
    { id: 'sw:tables', label: 'Iceberg :8181 / Lance :9101', summary: 'S3 Tables endpoints (Iceberg REST catalog, Lance namespace) that weed mini enables by default. Sentry does not use them; they are not published to the host.', evidence: [SW('weed/command/mini.go:531'), SW('weed/command/mini.go:532')] },
  ],
  buckets: [
    {
      name: 'nodestore',
      summary: 'Raw event payloads (NodeStore) for errors, transactions and issue-platform events.',
      keyLayout: 'nodestore/<node_id> (zstd-compressed when smaller)',
      lifecycle: 'Expiration after $SENTRY_EVENT_RETENTION_DAYS days (bucket lifecycle rule)',
      createdBy: 'install/bootstrap-s3-nodestore.sh',
      profile: 'all',
      access: [
        { service: 'taskworker', access: 'rw', label: 'save_event writes; post_process / reprocessing read; deletion tasks delete', confidence: 'code', evidence: [S('src/sentry/event_manager.py'), S('src/sentry/deletions/tasks/nodestore.py'), NS3('sentry_nodestore_s3/backend.py:102')] },
        { service: 'ingest-occurrences', access: 'w', label: 'EventManager.save for issue-platform events', confidence: 'code', evidence: [S('src/sentry/issues/occurrence_consumer.py:96')] },
        { service: 'web', access: 'r', label: 'Event details / JSON views read node data', confidence: 'inferred', rationale: 'Event payloads are only stored in nodestore; every event-detail API response loads them.', evidence: [NS3('sentry_nodestore_s3/backend.py:86')] },
      ],
      evidence: [SH('sentry/sentry.conf.example.py?SENTRY_NODESTORE = "sentry_nodestore_s3.S3PassthroughDjangoNodeStorage"'), SH('install/bootstrap-s3-nodestore.sh?mb s3://nodestore'), SH('sentry/Dockerfile?sentry-nodestore-s3')],
    },
    {
      name: 'profiles',
      summary: 'Processed profiles and continuous-profiling chunks (vroomrs output).',
      keyLayout: '<org>/<project>/<profile_id> and chunk paths (vroomrs storage_path)',
      lifecycle: 'Expiration after $SENTRY_EVENT_RETENTION_DAYS days (bucket lifecycle rule)',
      createdBy: 'install/bootstrap-s3-profiles.sh (feature-complete only)',
      profile: 'feature-complete',
      access: [
        { service: 'taskworker', access: 'w', label: 'process_profile_from_kafka saves profiles and chunks', confidence: 'code', evidence: [S('src/sentry/profiles/task.py:1584'), S('src/sentry/profiles/task.py:1697')] },
        { service: 'vroom', access: 'r', label: 'Serves profiles, chunks and flamegraphs', confidence: 'code', evidence: [VR('cmd/vroom/main.go:49'), SH('docker-compose.yml?SENTRY_BUCKET_PROFILES')] },
      ],
      evidence: [SH("sentry/config.example.yml?filestore.profiles-backend: 's3'"), SH('install/bootstrap-s3-profiles.sh?mb s3://profiles')],
    },
  ],
};

// ---------------------------------------------------------------------------
// Docker volumes: what each named volume holds (mount wiring comes from Compose)
// ---------------------------------------------------------------------------
export const volumes = {
  'sentry-data': { persistence: 'persistent', summary: 'Sentry filestore and caches mounted at /data in every Sentry-image container.', contents: ['/data/files — filesystem filestore: event attachments (eventattachments/v1/…), release artifacts & source maps, debug files (dSYM, ProGuard…), replay recording segments, preprod artifacts, data exports, avatars', '/data/dsym-cache, /data/releasefile-cache — local caches', '/data/custom-packages — PYTHONUSERBASE for enhance-image packages'], evidence: [SH("sentry/config.example.yml?location: '/data/files'"), SH('docker-compose.yml?PYTHONUSERBASE'), S('src/sentry/models/eventattachment.py:40'), S('src/sentry/replays/lib/storage.py:239')] },
  'sentry-postgres': { persistence: 'persistent', summary: 'PostgreSQL 18 cluster (PGDATA /var/lib/postgresql/18/docker): every table of database `postgres`.', contents: ['18/docker — PG data directory (PG_VERSION, base/, pg_wal/…)'], evidence: [SH('install/upgrade-postgres.sh?/db/18/docker')] },
  'sentry-redis': { persistence: 'persistent', summary: 'Valkey data dir: RDB snapshots (dump.rdb) of DB 0 and DB 1.', contents: ['dump.rdb — Valkey default save points apply (redis.conf only sets maxmemory and policy); AOF off by default'], confidence: 'inferred', rationale: 'redis.conf does not set save/appendonly, so Valkey defaults (RDB snapshots in the working dir /data) apply.', evidence: [SH('redis.conf?maxmemory-policy')] },
  'sentry-kafka': { persistence: 'persistent', summary: 'Kafka log dirs: partitions of every topic, __consumer_offsets (all consumer-group offsets) and KRaft __cluster_metadata.', contents: ['<topic>-<partition>/ segment files (retention 3 h)', '__consumer_offsets-*', '__cluster_metadata-0 (KRaft)'], confidence: 'inferred', rationale: 'cp-kafka default KAFKA_LOG_DIRS is /var/lib/kafka/data; KRaft metadata lives in the first log dir.', evidence: [SH('docker-compose.yml?KAFKA_LOG_RETENTION_HOURS')] },
  'sentry-clickhouse': { persistence: 'persistent', summary: 'ClickHouse data and metadata for database `default` (all Snuba tables) and `system`.', contents: ['store/ — table parts', 'metadata/ — table/view DDL'], evidence: [SH('docker-compose.yml?sentry-clickhouse:/var/lib/clickhouse')] },
  'sentry-seaweedfs': { persistence: 'persistent', summary: 'SeaweedFS weed mini data: S3 object bytes and metadata for buckets `nodestore` and `profiles`.', contents: ['volume files (*.dat) — object bytes', 'idx/ — needle index (leveldbLarge)', 'filerldb2/ — filer metadata (bucket and key namespace)', '.mini_sse_kek, .mini_kek_passphrase — SSE-S3 key encryption key', 'mini.options — computed settings', '.sentry-seaweedfs-kek-migrated — install marker'], evidence: [SH('docker-compose.yml?-volume.dir.idx=/data/idx'), SW('weed/command/mini.go:739'), SH('install/migrate-seaweedfs-kek.sh?.mini_sse_kek')] },
  'sentry-symbolicator': { persistence: 'cache', summary: 'Symbolicator caches (re-downloaded on demand), shared with symbolicator-cleanup.', contents: ['objects/, object_meta/ — downloaded debug files', 'symcaches/, cficaches/, ppdb_caches/, sourcemap_caches/, sourcefiles/, proguard/, auxdifs/ — derived caches', 'diagnostics/'], evidence: [SY('crates/symbolicator-service/src/caching/cleanup.rs:28'), SH('symbolicator/config.example.yml?cache_dir')] },
  'sentry-taskbroker': { persistence: 'persistent', summary: 'Taskbroker SQLite database of in-flight task activations. Losing it loses up to ~2048 pending tasks.', contents: ['/opt/sqlite/taskbroker-activations.sqlite'], evidence: [SH('docker-compose.yml?TASKBROKER_DB_PATH'), SH('docker-compose.yml?If this volume is')] },
  'sentry-vroom': { persistence: 'legacy', summary: 'Legacy local profile storage (/var/vroom/sentry-profiles). Unused: vroom reads profiles from S3 since 25.10.', contents: ['(empty on new installs)'], evidence: [SH('docker-compose.yml?SENTRY_BUCKET_PROFILES'), SH('install/bootstrap-s3-profiles.sh?sentry-vroom'), VR('cmd/vroom/config.go:11')] },
  'sentry-nginx-www': { persistence: 'optional', summary: 'Self-hosted JS SDK loader bundles served at /js-sdk/ (only when SETUP_JS_SDK_ASSETS=1).', contents: ['/var/www/js-sdk/<version>/bundle*.min.js'], evidence: [SH('install/setup-js-sdk-assets.sh?/var/www/js-sdk'), SH('nginx.conf?location ^~ /js-sdk/')] },
  'sentry-nginx-cache': { persistence: 'ephemeral', summary: 'nginx cache / temp directory (/var/cache/nginx).', contents: ['proxy temp files'], evidence: [SH('docker-compose.yml?sentry-nginx-cache:/var/cache/nginx')] },
  'sentry-secrets': { persistence: 'ephemeral', summary: 'cp-kafka secrets directory (/etc/kafka/secrets). Empty with the PLAINTEXT listeners used here.', contents: ['(empty unless SSL/SASL is configured)'], confidence: 'inferred', rationale: 'All listeners are PLAINTEXT (KAFKA_LISTENER_SECURITY_PROTOCOL_MAP).', evidence: [SH('docker-compose.yml?KAFKA_LISTENER_SECURITY_PROTOCOL_MAP')] },
  'sentry-smtp': { persistence: 'ephemeral', summary: 'Exim4 mail spool: queued outbound mail.', contents: ['/var/spool/exim4'], evidence: [SH('docker-compose.yml?sentry-smtp:/var/spool/exim4')] },
  'sentry-smtp-log': { persistence: 'ephemeral', summary: 'Exim4 logs.', contents: ['/var/log/exim4'], evidence: [SH('docker-compose.yml?sentry-smtp-log:/var/log/exim4')] },
  'sentry-kafka-log': { persistence: 'ephemeral', summary: 'Mounted at /var/lib/kafka/log; cp-kafka logs to stdout and keeps data in /var/lib/kafka/data, so this is normally empty.', contents: ['(normally empty)'], confidence: 'inferred', rationale: 'Compose lists it under "ephemeral data"; cp-kafka writes log4j output to stdout.', evidence: [SH('docker-compose.yml?sentry-kafka-log:/var/lib/kafka/log')] },
  'sentry-clickhouse-log': { persistence: 'ephemeral', summary: 'ClickHouse server logs (level warning).', contents: ['/var/log/clickhouse-server'], evidence: [SH('clickhouse/config.xml?<level>warning</level>')] },
};
// Who writes what to the shared sentry-data filestore (beyond "mounted rw").
export const filestoreUsers = [
  { service: 'web', access: 'rw', label: 'Uploads (debug files, release artifacts, preprod artifacts, avatars) and downloads', confidence: 'code', evidence: [S('src/sentry/models/files/utils.py:77')] },
  { service: 'taskworker', access: 'rw', label: 'Attachments on save, artifact assembly, replay recording segments, exports', confidence: 'code', evidence: [S('src/sentry/replays/lib/storage.py:95'), S('src/sentry/models/eventattachment.py:142')] },
  { service: 'attachments-consumer', access: 'w', label: 'Individual attachments saved directly by the consumer', confidence: 'code', evidence: [S('src/sentry/ingest/consumer/processors.py:411')] },
  { service: 'sentry-cleanup', access: 'w', label: 'Deletes unused file blobs (cleanup_unused_files)', confidence: 'code', evidence: [S('src/sentry/runner/commands/cleanup.py:1257')] },
];

export const bindMounts = {
  './sentry': { summary: 'Sentry configuration: sentry.conf.py, config.yml, enhance-image.sh, requirements.txt (deprecated); backup.json written here by scripts/backup.sh.', evidence: [SH('scripts/_lib.sh?backup.json')] },
  './geoip': { summary: 'GeoLite2-City.mmdb for IP geolocation (Relay and Sentry), maintained by install/geoip.sh.', evidence: [SH('install/geoip.sh?GeoLite2-City.mmdb')] },
  './certificates': { summary: 'Custom CA certificates added to the trust store at container start (update-ca-certificates).', evidence: [SH('sentry/entrypoint.sh?update-ca-certificates')] },
  './healthcheck': { summary: 'check_http.py used by HTTP healthchecks.', evidence: [SH('docker-compose.yml?/healthcheck/check_http.py')] },
  './relay': { summary: 'Relay config.yml and credentials.json (generated by install/ensure-relay-credentials.sh).', evidence: [SH('install/ensure-relay-credentials.sh?RELAY_CREDENTIALS_JSON=relay/credentials.json')] },
  './symbolicator': { summary: 'Symbolicator config.yml (cache dir, bind address, statsd).', evidence: [SH('symbolicator/config.example.yml?cache_dir')] },
  './taskbroker': { summary: 'Taskbroker config.yml (topics, consumer groups, raw-topic → task mapping, DLQ).', evidence: [SH('taskbroker/config.yml?kafka_topics:')] },
  './clickhouse/config.xml': { summary: 'ClickHouse overrides: memory ratio, disabled system log tables, merge-tree settings.', evidence: [SH('clickhouse/config.xml?max_server_memory_usage_to_ram_ratio')] },
  './clickhouse/default-password.xml': { summary: 'ClickHouse `default` user with empty password, reachable from any network.', evidence: [SH('clickhouse/default-password.xml?<password>')] },
  './redis.conf': { summary: 'Valkey config: maxmemory 0, maxmemory-policy volatile-lru.', evidence: [SH('redis.conf?maxmemory 0')] },
  './nginx.conf': { summary: 'nginx routing (Relay vs web), timeouts, real-IP handling.', evidence: [SH('nginx.conf?upstream relay')] },
};

// ---------------------------------------------------------------------------
// Install-time / operator steps (hidden by default in the UI)
// targets: node ids (svc:, vol:, bind:, ch:db:, pg:db:, s3:bucket:, topic:…)
// ---------------------------------------------------------------------------
export const installSteps = [
  { script: 'install/create-docker-volumes.sh', label: 'Create external volumes', targets: ['vol:sentry-clickhouse', 'vol:sentry-data', 'vol:sentry-kafka', 'vol:sentry-postgres', 'vol:sentry-redis', 'vol:sentry-seaweedfs'], evidence: [SH('install/create-docker-volumes.sh?create_volume sentry-data')] },
  { script: 'install/upgrade-clickhouse.sh', label: 'Step-wise ClickHouse version upgrades', targets: ['svc:clickhouse'], evidence: [SH('install/upgrade-clickhouse.sh?Upgrading clickhouse to 26.8')] },
  { script: 'install/cleanup-clickhouse.sh', label: 'Drop/truncate ClickHouse query-log tables', targets: ['ch:db:system'], evidence: [SH('install/cleanup-clickhouse.sh?TRUNCATE TABLE IF EXISTS system.query_log')] },
  { script: 'install/ensure-relay-credentials.sh', label: 'Generate relay/credentials.json', targets: ['bind:./relay'], evidence: [SH('install/ensure-relay-credentials.sh?credentials generate')] },
  { script: 'install/ensure-sentry-data-ownership.sh', label: 'chown /data to uid 999', targets: ['vol:sentry-data'], evidence: [SH('install/ensure-sentry-data-ownership.sh?SENTRY_UID = 999')] },
  { script: 'install/migrate-seaweedfs-kek.sh', label: 'Migrate SeaweedFS SSE key for weed mini', targets: ['vol:sentry-seaweedfs'], evidence: [SH('install/migrate-seaweedfs-kek.sh?/data/.mini_sse_kek')] },
  { script: 'install/upgrade-postgres.sh', label: 'Postgres major upgrade + reindex', targets: ['vol:sentry-postgres'], evidence: [SH('install/upgrade-postgres.sh?REINDEX DATABASE postgres')] },
  { script: 'install/bootstrap-s3-nodestore.sh', label: 'Create nodestore bucket + lifecycle', targets: ['s3:bucket:nodestore'], evidence: [SH('install/bootstrap-s3-nodestore.sh?mb s3://nodestore')] },
  { script: 'install/bootstrap-snuba.sh', label: 'snuba bootstrap --force (ClickHouse migrations, Snuba topics)', targets: ['ch:db:default', 'svc:kafka'], evidence: [SH('install/bootstrap-snuba.sh?bootstrap --force')] },
  { script: 'install/bootstrap-s3-profiles.sh', label: 'Create profiles bucket + lifecycle', targets: ['s3:bucket:profiles'], evidence: [SH('install/bootstrap-s3-profiles.sh?mb s3://profiles')] },
  { script: 'install/set-up-and-migrate-database.sh', label: 'sentry upgrade --create-kafka-topics (Django migrations, Sentry topics, delete stale groups)', targets: ['pg:db:postgres', 'svc:kafka'], evidence: [SH('install/set-up-and-migrate-database.sh?--create-kafka-topics'), SH('install/set-up-and-migrate-database.sh?kafka-consumer-groups')] },
  { script: 'install/migrate-pgbouncer.sh', label: 'Point DATABASES at pgbouncer', targets: ['bind:./sentry'], evidence: [SH('install/migrate-pgbouncer.sh?"HOST": "pgbouncer"')] },
  { script: 'install/geoip.sh', label: 'Install/update GeoLite2 database', targets: ['bind:./geoip'], evidence: [SH('install/geoip.sh?geoipupdate')] },
  { script: 'install/setup-js-sdk-assets.sh', label: 'Download JS SDK bundles (SETUP_JS_SDK_ASSETS=1)', targets: ['vol:sentry-nginx-www'], evidence: [SH('install/setup-js-sdk-assets.sh?browser.sentry-cdn.com')] },
  { script: 'scripts/backup.sh', label: 'sentry export → sentry/backup.json (configuration only)', targets: ['pg:db:postgres', 'bind:./sentry'], evidence: [SH('scripts/_lib.sh?web export')] },
  { script: 'scripts/restore.sh', label: 'sentry import from sentry/backup.json', targets: ['pg:db:postgres'], evidence: [SH('scripts/_lib.sh?web import')] },
  { script: 'scripts/reset.sh', label: 'down --volumes + remove every sentry-* volume', targets: 'ALL_VOLUMES', evidence: [SH('scripts/_lib.sh?down --volumes'), SH("scripts/_lib.sh?grep '^sentry-'")] },
];

// ---------------------------------------------------------------------------
// Pipelines: node paths highlighted together (consecutive nodes must be
// connected by an edge in either direction; build.mjs validates).
// ---------------------------------------------------------------------------
export const pipelines = [
  { id: 'errors', label: 'Error events', summary: 'SDK error → Relay → ingest consumer → save task → events → Snuba → errors_local; post-process after Snuba commits.', paths: [
    ['ext:clients', 'svc:nginx', 'svc:relay', 'topic:ingest-events', 'cg:ingest-consumer', 'svc:events-consumer', 'topic:taskworker', 'cg:taskworker', 'svc:taskbroker', 'svc:taskworker', 'topic:events', 'cg:snuba-consumers', 'svc:snuba-errors-consumer', 'ch:tbl:errors_local', 'svc:snuba-api', 'svc:web'],
    ['svc:events-consumer', 'redis:ks:processing-store', 'svc:taskworker', 's3:bucket:nodestore'],
    ['svc:taskworker', 'svc:symbolicator'],
    ['svc:snuba-errors-consumer', 'topic:snuba-commit-log', 'svc:post-process-forwarder-errors'],
    ['topic:events', 'cg:post-process-forwarder', 'svc:post-process-forwarder-errors', 'topic:taskworker'],
    ['svc:snuba-errors-consumer', 'topic:event-replacements', 'cg:snuba-replacers', 'svc:snuba-replacer', 'ch:tbl:errors_local'],
  ] },
  { id: 'transactions', label: 'Transactions', summary: 'Transaction events through save_event_transaction into transactions_local, then post-processing.', paths: [
    ['svc:relay', 'topic:ingest-transactions', 'cg:ingest-consumer', 'svc:transactions-consumer', 'topic:taskworker', 'cg:taskworker', 'svc:taskbroker', 'svc:taskworker', 'topic:transactions', 'cg:transactions_group', 'svc:snuba-transactions-consumer', 'ch:tbl:transactions_local', 'svc:snuba-api'],
    ['svc:snuba-transactions-consumer', 'topic:snuba-transactions-commit-log', 'svc:post-process-forwarder-transactions'],
    ['topic:transactions', 'cg:post-process-forwarder', 'svc:post-process-forwarder-transactions'],
  ] },
  { id: 'spans', label: 'Spans → EAP', summary: 'Spans buffered in Redis, segments processed by a task, written as EAP items and down-sampled by materialized views.', paths: [
    ['svc:relay', 'topic:ingest-spans', 'cg:process-spans', 'svc:process-spans', 'redis:ks:span-buffer'],
    ['svc:process-spans', 'topic:taskworker', 'cg:taskworker', 'svc:taskbroker', 'svc:taskworker', 'topic:snuba-items', 'cg:eap_items_group', 'svc:snuba-eap-items-consumer', 'ch:tbl:eap_items_1_local', 'ch:mv:eap_items_1_downsample_8_mv_10', 'ch:tbl:eap_items_1_downsample_8_local', 'svc:snuba-api'],
  ] },
  { id: 'logs-metrics', label: 'Logs & trace metrics', summary: 'Relay writes trace items straight to snuba-items; accepted counts become billing outcomes.', paths: [
    ['svc:relay', 'topic:snuba-items', 'cg:eap_items_group', 'svc:snuba-eap-items-consumer', 'ch:tbl:eap_items_1_local', 'svc:snuba-api', 'svc:web'],
    ['topic:snuba-items', 'cg:accepted_outcomes', 'svc:snuba-outcomes-accepted-consumer', 'topic:outcomes-billing', 'cg:snuba-consumers', 'svc:snuba-outcomes-billing-consumer', 'ch:tbl:outcomes_raw_local'],
  ] },
  { id: 'replays', label: 'Session replays', summary: 'Recordings become tasks via taskbroker; segments go to the filestore, replay events to ClickHouse.', paths: [
    ['svc:relay', 'topic:ingest-replay-recordings', 'cg:ingest-replay-recordings', 'svc:taskbroker', 'svc:taskworker', 'topic:ingest-replay-events', 'cg:snuba-consumers', 'svc:snuba-replays-consumer', 'ch:tbl:replays_local', 'ch:mv:replays_aggregation_mv', 'ch:tbl:replays_aggregated_local'],
    ['svc:taskworker', 'vol:sentry-data'],
  ] },
  { id: 'profiles', label: 'Profiling', summary: 'Profiles processed by vroomrs inside a Sentry task: bytes to S3, metadata/functions/chunks to ClickHouse; vroom serves reads.', paths: [
    ['svc:relay', 'topic:profiles', 'cg:ingest-profiles-consumers-0', 'svc:taskbroker', 'svc:taskworker', 's3:bucket:profiles', 'svc:vroom', 'svc:web'],
    ['svc:taskworker', 'topic:processed-profiles', 'cg:snuba-consumers', 'svc:snuba-profiling-profiles-consumer', 'ch:tbl:profiles_local'],
    ['svc:taskworker', 'topic:profiles-call-tree', 'cg:snuba-consumers', 'svc:snuba-profiling-functions-consumer', 'ch:tbl:functions_raw_local', 'ch:mv:functions_v2_local', 'ch:tbl:functions_mv_local'],
    ['svc:taskworker', 'topic:snuba-profile-chunks', 'cg:snuba-consumers', 'svc:snuba-profiling-profile-chunks-consumer', 'ch:tbl:profile_chunks_local'],
  ] },
  { id: 'crons', label: 'Crons', summary: 'Check-ins drive a Kafka-based clock that marks missed/timed-out check-ins and raises incidents.', paths: [
    ['svc:relay', 'topic:ingest-monitors', 'cg:ingest-monitors', 'svc:ingest-monitors', 'topic:monitors-clock-tick', 'cg:monitors-clock-tick', 'svc:monitors-clock-tick', 'topic:monitors-clock-tasks', 'cg:monitors-clock-tasks', 'svc:monitors-clock-tasks', 'topic:ingest-occurrences'],
    ['svc:taskscheduler', 'topic:taskworker', 'cg:taskworker', 'svc:taskbroker', 'svc:taskworker', 'topic:ingest-monitors'],
    ['svc:ingest-monitors', 'pg:dom:crons'],
  ] },
  { id: 'uptime', label: 'Uptime monitoring', summary: 'Configs flow through Redis to the checker; results return via Kafka to detectors and EAP.', paths: [
    ['svc:taskworker', 'redis:ks:uptime-configs', 'svc:uptime-checker', 'ext:monitored-urls'],
    ['svc:uptime-checker', 'topic:uptime-results', 'cg:uptime-results', 'svc:uptime-results', 'topic:snuba-items'],
    ['svc:uptime-results', 'topic:ingest-occurrences'],
  ] },
  { id: 'outcomes', label: 'Outcomes & usage stats', summary: 'Accepted/dropped counts from Relay and Sentry rolled up hourly and daily for the Stats page.', paths: [
    ['svc:relay', 'topic:outcomes', 'cg:snuba-consumers', 'svc:snuba-outcomes-consumer', 'ch:tbl:outcomes_raw_local', 'ch:mv:outcomes_mv_hourly_local_v2', 'ch:tbl:outcomes_hourly_local', 'svc:snuba-api'],
    ['svc:relay', 'topic:outcomes-billing', 'cg:snuba-consumers', 'svc:snuba-outcomes-billing-consumer', 'ch:tbl:outcomes_raw_local', 'ch:mv:outcomes_mv_daily_local_v3', 'ch:tbl:outcomes_daily_local_v2'],
  ] },
  { id: 'issue-platform', label: 'Issue platform & feedback', summary: 'Occurrences (feedback, performance, crons, uptime, profiling) saved by ingest-occurrences, indexed in search_issues, post-processed.', paths: [
    ['svc:relay', 'topic:ingest-feedback-events', 'cg:ingest-feedback', 'svc:ingest-feedback-events', 'topic:taskworker', 'cg:taskworker', 'svc:taskbroker', 'svc:taskworker', 'topic:ingest-occurrences', 'cg:ingest-occurrences', 'svc:ingest-occurrences', 'topic:generic-events', 'cg:generic_events_group', 'svc:snuba-issue-occurrence-consumer', 'ch:tbl:search_issues_local_v2'],
    ['topic:generic-events', 'cg:post-process-forwarder', 'svc:post-process-forwarder-issue-platform'],
    ['svc:snuba-issue-occurrence-consumer', 'topic:snuba-generic-events-commit-log', 'svc:post-process-forwarder-issue-platform'],
  ] },
  { id: 'release-health', label: 'Release health (sessions)', summary: 'Session metrics indexed against Postgres, then stored and aggregated in ClickHouse.', paths: [
    ['svc:relay', 'topic:ingest-metrics', 'cg:metrics-consumer', 'svc:metrics-consumer', 'topic:snuba-metrics', 'cg:snuba-metrics-consumers', 'svc:snuba-metrics-consumer', 'ch:tbl:metrics_raw_v2_local', 'ch:mv:metrics_counters_polymorphic_mv_v4_local', 'ch:tbl:metrics_counters_v2_local', 'svc:snuba-api'],
    ['svc:metrics-consumer', 'pg:dom:metrics-indexer'],
  ] },
  { id: 'alerts', label: 'Metric alert subscriptions', summary: 'Snuba executors follow consumer commits, query ClickHouse on schedule, results become Sentry tasks via taskbroker.', paths: [
    ['svc:taskworker', 'svc:snuba-api', 'redis:ks:snuba-subscription-store', 'svc:snuba-subscription-consumer-events'],
    ['svc:snuba-errors-consumer', 'topic:snuba-commit-log', 'cg:snuba-events-subscriptions-consumers', 'svc:snuba-subscription-consumer-events', 'topic:events-subscription-results', 'cg:query-subscription-consumer', 'svc:taskbroker', 'svc:taskworker'],
    ['ch:tbl:errors_local', 'svc:snuba-subscription-consumer-events'],
  ] },
  { id: 'tasks', label: 'Task pipeline', summary: 'Everything that calls .delay() lands on the taskworker topic; taskbroker stores activations in SQLite and hands them to workers over gRPC.', paths: [
    ['svc:web', 'topic:taskworker', 'cg:taskworker', 'svc:taskbroker', 'svc:taskworker'],
    ['svc:taskscheduler', 'topic:taskworker'],
    ['svc:taskbroker', 'vol:sentry-taskbroker'],
    ['svc:taskbroker', 'svc:launchpad-taskworker', 'svc:web'],
    ['svc:taskbroker', 'topic:taskworker-dlq'],
  ] },
  { id: 'deletions', label: 'Deletions (gap)', summary: 'Group deletions ask Snuba for lightweight deletes, which are queued to topics nobody consumes on self-hosted.', paths: [
    ['svc:taskworker', 'svc:snuba-api', 'topic:snuba-lw-deletions-generic-events'],
    ['svc:snuba-api', 'topic:snuba-lw-deletions-eap-items'],
    ['svc:taskworker', 'topic:events', 'cg:snuba-consumers', 'svc:snuba-errors-consumer', 'topic:event-replacements', 'cg:snuba-replacers', 'svc:snuba-replacer', 'ch:tbl:errors_local'],
  ] },
];

// ---------------------------------------------------------------------------
// Findings (observations worth knowing; shown in the Findings panel)
// severity: info | notice | warning
// ---------------------------------------------------------------------------
export const findings = [
  { id: 'lw-deletes-unconsumed', severity: 'warning', title: 'Lightweight deletes are queued but never applied', detail: 'When Sentry deletes issues it asks Snuba to delete issue-platform and EAP rows. snuba-api turns those requests into messages on `snuba-lw-deletions-generic-events` / `snuba-lw-deletions-eap-items`, but docker-compose.yml runs no `lw-deletions` consumer, so the rows stay until ClickHouse TTL expiry. Error events are unaffected (they use the replacer).', nodes: ['topic:snuba-lw-deletions-generic-events', 'topic:snuba-lw-deletions-eap-items', 'svc:snuba-api'], evidence: [SN('snuba/web/bulk_delete_query.py:65'), S('src/sentry/deletions/tasks/nodestore.py:267'), S('src/sentry/eventstream/eap.py:23')] },
  { id: 'backup-scope', severity: 'warning', title: 'scripts/backup.sh does not back up any volume', detail: '`scripts/backup.sh` runs `sentry export` into sentry/backup.json (organizations, projects, users and settings). Events (nodestore bucket), ClickHouse data, Kafka, attachments/debug files in sentry-data and profiles are not included. Back up the six external volumes separately.', nodes: ['vol:sentry-data', 'vol:sentry-postgres', 'vol:sentry-clickhouse', 'vol:sentry-seaweedfs', 'vol:sentry-kafka', 'vol:sentry-redis'], evidence: [SH('scripts/_lib.sh?web export')] },
  { id: 'kafka-retention', severity: 'notice', title: 'Kafka keeps data for only 3 hours', detail: 'KAFKA_LOG_RETENTION_HOURS=3. A consumer that is down (or lagging) for longer than 3 hours loses the unconsumed messages of its topics.', nodes: ['svc:kafka', 'vol:sentry-kafka'], evidence: [SH('docker-compose.yml?KAFKA_LOG_RETENTION_HOURS')] },
  { id: 'shared-groups', severity: 'notice', title: 'Several containers share one consumer group', detail: '`snuba-consumers` is used by 7 containers on 7 different topics, `ingest-consumer` by 3, `post-process-forwarder` by 3, and taskbroker reads 3 subscription-result topics with `query-subscription-consumer`. A rebalance triggered by any member (restart, slow poll) pauses every member of that group.', nodes: ['cg:snuba-consumers', 'cg:ingest-consumer', 'cg:post-process-forwarder', 'cg:query-subscription-consumer'], evidence: [SH('docker-compose.yml?--consumer-group snuba-consumers'), SH('taskbroker/config.yml?query-subscription-consumer')] },
  { id: 'vroom-vestigial', severity: 'info', title: 'vroom no longer uses Kafka, Snuba or its volume', detail: 'vroom 26.11.0 has no Kafka or Snuba client (go.mod / cmd/vroom); it only reads the S3 `profiles` bucket. Its `depends_on: kafka`, SENTRY_KAFKA_BROKERS_*, SENTRY_SNUBA_HOST and the `sentry-vroom` volume mount are leftovers from before profiles ingestion moved into Sentry (vroomrs).', nodes: ['svc:vroom', 'vol:sentry-vroom'], evidence: [VR('go.mod'), VR('cmd/vroom/config.go:11'), SH('docker-compose.yml#vroom')] },
  { id: 'eap-subscriptions-errors-only', severity: 'info', title: 'EAP subscription executor runs in errors-only mode', detail: '`snuba-subscription-consumer-eap-items` has no `profiles:` entry, so it also starts with COMPOSE_PROFILES=errors-only, while the group it follows (`eap_items_group`, snuba-eap-items-consumer) only runs with feature-complete. In errors-only mode it idles.', nodes: ['svc:snuba-subscription-consumer-eap-items', 'svc:snuba-eap-items-consumer'], evidence: [SH('docker-compose.yml#snuba-subscription-consumer-eap-items'), SH('docker-compose.yml#snuba-eap-items-consumer')] },
  { id: 'idle-topics', severity: 'info', title: 'Topics that are created but idle on self-hosted', detail: 'Install creates every topic Sentry and Snuba know about, but several see no traffic here: scheduled-subscriptions-* (combined scheduler-executor), monitors-incident-occurrences (option off), snuba-queries (RECORD_QUERIES off), *-backlog (no stale threshold), generic-metrics and shared-resources topics, taskworker-control. Filter them with "Hide idle topics".', nodes: ['topic:monitors-incident-occurrences', 'topic:snuba-queries', 'topic:scheduled-subscriptions-events'], evidence: [SN('snuba/subscriptions/combined_scheduler_executor.py:71'), S('src/sentry/options/defaults.py:3107')] },
  { id: 'ch-legacy', severity: 'info', title: 'ClickHouse tables that exist but receive no writes', detail: 'groupedmessage_local / groupassignee_local (deprecated CDC), search_issues_local (v1), eap_item_co_occurring_attrs_1_local (view dropped), eap_items_2_* (v2, not enabled), llm_proxy_cost_raw_local (no consumer). Two views (functions_local, functions_v2_local) both feed functions_mv_local. querylog_local is never created (querylog group not applied).', nodes: ['ch:tbl:groupedmessage_local', 'ch:tbl:eap_items_2_local', 'ch:mv:functions_local'], evidence: [SN('snuba/snuba_migrations/events_analytics_platform/0063_remove_old_co_occurring_attrs_mv.py:23'), SN('snuba/snuba_migrations/functions/0004_functions_v2.py:133'), SN('snuba/migrations/groups.py:120')] },
  { id: 'volume-lifecycle', severity: 'info', title: 'Which volumes survive `docker compose down -v`', detail: 'The 6 external volumes (sentry-data, sentry-postgres, sentry-redis, sentry-kafka, sentry-clickhouse, sentry-seaweedfs) survive `down -v`; the 10 project-scoped ones (taskbroker SQLite, symbolicator cache, nginx, smtp, logs, vroom) do not. scripts/reset.sh removes all of them.', nodes: ['vol:sentry-taskbroker'], evidence: [SH('docker-compose.yml?external: true'), SH('scripts/_lib.sh?down --volumes')] },
  { id: 'seaweedfs-admin', severity: 'info', title: 'SeaweedFS exposes extra endpoints inside the network', detail: '`weed mini` enables its Admin UI (:12535, legacy :23646) plus Iceberg (:8181) and Lance (:9101) table endpoints by default. None is published to the host, but any container on the Compose network can reach them. Sentry only uses the S3 gateway (:8333).', nodes: ['sw:admin', 'sw:tables'], evidence: [SW('weed/command/mini.go:436'), SW('weed/command/mini.go:531'), SW('weed/command/mini.go:532')] },
];

// ---------------------------------------------------------------------------
// Topic creation at install time. A topic node exists for every topic either
// step creates (union); status is then computed from producers/consumers.
// ---------------------------------------------------------------------------
export const topicCreation = {
  // `sentry upgrade --create-kafka-topics` iterates sentry_kafka_schemas.list_topics()
  // (= every file in data/kafka-topics-<version>.json).
  sentryUpgrade: { evidence: [S('src/sentry/runner/commands/upgrade.py:96'), SH('install/set-up-and-migrate-database.sh?--create-kafka-topics')] },
  // `snuba bootstrap` creates list(Topic) from snuba/utils/streams/topics.py (1 partition each).
  snubaBootstrap: {
    evidence: [SN('snuba/cli/bootstrap.py:83'), SN('snuba/utils/streams/topics.py:8'), SH('install/bootstrap-snuba.sh?bootstrap --force')],
    topics: [
      'events', 'event-replacements', 'snuba-commit-log', 'cdc', 'transactions', 'snuba-transactions-commit-log',
      'snuba-metrics', 'outcomes', 'outcomes-billing', 'snuba-metrics-commit-log', 'scheduled-subscriptions-events',
      'scheduled-subscriptions-transactions', 'scheduled-subscriptions-metrics', 'events-subscription-results',
      'transactions-subscription-results', 'metrics-subscription-results', 'snuba-queries', 'processed-profiles',
      'profiles-call-tree', 'snuba-profile-chunks', 'ingest-replay-events', 'generic-events',
      'snuba-generic-events-commit-log', 'group-attributes', 'snuba-dead-letter-metrics', 'snuba-dead-letter-replays',
      'snuba-dead-letter-generic-events', 'snuba-dead-letter-querylog', 'snuba-dead-letter-group-attributes',
      'snuba-eap-spans-commit-log', 'scheduled-subscriptions-eap-spans', 'eap-spans-subscription-results',
      'snuba-eap-mutations', 'snuba-ourlogs', 'snuba-items', 'snuba-items-commit-log', 'scheduled-subscriptions-eap-items',
      'subscription-results-eap-items', 'snuba-dead-letter-items', 'snuba-lw-deletions-generic-events',
      'snuba-lw-deletions-eap-items', 'shared-resources-usage', 'snuba-llm-proxy-cost',
    ],
  },
};
