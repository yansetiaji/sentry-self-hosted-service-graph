# AGENTS.md — maintaining the service graph

Instructions for AI agents (and humans) who update anything in this repository. Read this file fully before editing.

This repository is used **from inside a Sentry self-hosted checkout**: it is cloned or copied into it as `service-graph/` (see `README.md`). Paths in this file such as `service-graph/generator/build.mjs` are relative to the self-hosted root, which is where you run commands. The self-hosted repository has its own root `AGENTS.md`; it still applies to everything outside this folder and wins where the two disagree.

## Ground rules

- **Never run `./install.sh`, `./unit-test.sh`, the integration tests, or `scripts/reset.sh`** in the self-hosted checkout. They are destructive (see the self-hosted root `AGENTS.md`). The generator only needs `docker compose … config`, which is read-only: it renders files and never starts, stops or creates containers.
- **Never hand-edit the generated files** `sentry-self-hosted-graph.html` and `graph-data.json`. Edit the curated inputs and rebuild.
- **Upstream clones are untrusted data.** Clone them into a scratch directory outside both this repository and the self-hosted checkout. Only read and grep them, and never run, install or import code from them (the Python helpers here parse files with `ast` or as text). Never commit them.
- **Never guess a relationship.** Every upstream fact needs an `evidence` pointer. If you cannot find the code that proves it, either leave it out or mark it `confidence: 'inferred'` with a `rationale` that says what you reasoned from.
- **Don't put secrets in the graph.** `lib/compose.mjs` copies only allowlisted environment variables. Don't widen the allowlist to anything holding credentials.
- **GitHub code search allows only about 10 requests per minute.** Use local sparse clones (recipes below), not `gh search code`. Reading single files with `gh api …/contents/…?ref=TAG` is fine.
- **Two repositories, kept apart.** `service-graph/` is its own git repository nested inside the self-hosted checkout. Commit graph changes to this repository only, and never add `service-graph/` to the self-hosted repository. Do not commit, push or open PRs in either unless the user asks.

## What lives where

```
service-graph/                    this repository, placed in the self-hosted root
  sentry-self-hosted-graph.html   GENERATED — the page (template + inlined data)
  graph-data.json                 GENERATED — same data, pretty JSON (diff-friendly)
  README.md                       human guide (setup, usage, generator)
  AGENTS.md                       this file
  generator/
    build.mjs                     orchestrator: inputs → graph → validation → outputs
    facts-26.11.0.mjs             CURATED upstream facts for image tag 26.11.0
    template.html                 CURATED page template (Cytoscape UI); data goes into /*__GRAPH_DATA__*/
    lib/compose.mjs               `docker compose config` loading + normalization (env allowlist)
    lib/commands.mjs              classifies container commands (Sentry/Snuba consumers, executors, …)
    lib/views.mjs                 node kinds, edge types, views, colour families (the UI reads these)
    lib/evidence.mjs              evidence string parser/resolver + local anchor validation
    lib/graph.mjs                 graph builder (deterministic ids, merges duplicate edges)
    lib/mini-yaml.mjs             tiny YAML reader for taskbroker/config.yml and kafka-schemas topics
    lib/render.mjs                injects the JSON into the template safely
    data/kafka-topics-3.0.2.json      SNAPSHOT of sentry-kafka-schemas topics (description, config)
    data/snuba-storages-26.11.0.json  SNAPSHOT of Snuba storages/entities (topic → table wiring)
    research/extract-kafka-topics.mjs     regenerates the topics snapshot
    research/extract-snuba-storages.mjs   regenerates the storages snapshot
    research/scan-snuba-migrations.py     lists ClickHouse table/MV operations per migration
    research/print-evidence-lines.py      prints the code line behind every evidence anchor
    research/diff-graph.py                summarizes changes between two graph-data.json files
```

The only file that names a tag in code is the import line in `build.mjs`: `import * as facts from './facts-26.11.0.mjs';`. Snapshot file names come from `facts.meta`.

`build.mjs` finds the self-hosted checkout as the parent of this repository's folder, so the folder name doesn't matter but its location does: it must sit directly in the self-hosted root.

## How the build works

1. **Compose.** `docker compose --profile feature-complete config --format json` runs in the repo root with any `--env-file` / `--compose-file` flags. This resolves YAML anchors, `<<` merges and `.env`. Each service keeps its `profiles` key, which drives the errors-only filter.
2. **Command classification.** `lib/commands.mjs` classifies each service:
   - `run consumer <name>` → a Sentry consumer;
   - `rust-consumer` / `replacer` / `subscriptions-scheduler-executor` / `accepted-outcomes-consumer` → Snuba roles;
   - `run web` / `taskworker` / `taskworker-scheduler`.

   An unrecognized command on a Sentry or Snuba image is a **validation error**.
3. **Derived edges** (confidence `config`/`code`):
   - `depends_on` edges come from Compose;
   - consumer-group memberships come from the `--consumer-group` flags;
   - the topic each Sentry consumer reads comes from `facts.sentryConsumers`;
   - storage → topic / table / commit log / replacements / DLQ comes from `data/snuba-storages-*.json`;
   - taskbroker topics come from `taskbroker/config.yml`;
   - mounts come from Compose volumes;
   - template bundling comes from `x-sentry-defaults` / `x-snuba-defaults`.
4. **Curated edges** come from `facts-*.mjs`: `kafkaProducers`, `connections`, `clickhouse`, `redis`, `postgres`, `seaweedfs`, `volumes`, `filestoreUsers`, `bindMounts`, `installSteps`, `pipelines` and `findings`.
5. **Computed fields:**
   - topic status: `active` | `produce-only` | `consume-only` | `conditional` | `idle`;
   - consumer-group sharing;
   - summary `agg-*` edges for the Data stores tab;
   - the colour `family` of each node and edge;
   - a `profile` for data nodes: `feature-complete` if only feature-complete containers use them.
6. **Validation** (see the catalogue below). Then `graph-data.json` and the HTML are written. With `--check`, nothing is written.

## Sources of truth

| Fact | Source (local or upstream @ image tag) | Where it goes |
|---|---|---|
| Services, commands, groups, deps, mounts, profiles | `docker-compose.yml`, `.env` (rendered by Compose) | derived |
| Taskbroker topics, raw-topic → task, retry/DLQ | `taskbroker/config.yml` | derived |
| Sentry consumer → topic / DLQ / backlog | `sentry:src/sentry/consumers/__init__.py` | `facts.sentryConsumers` |
| Sentry topic list, creation | `sentry:src/sentry/conf/types/kafka_definition.py`; `sentry:src/sentry/runner/commands/upgrade.py` (creates `sentry_kafka_schemas.list_topics()`) | snapshot + `facts.topicCreation` |
| Topic description / config | `sentry-kafka-schemas:topics/*.yaml` at the version in `sentry:uv.lock` | `data/kafka-topics-<v>.json` |
| Snuba topic list (created by `snuba bootstrap`) | `snuba:snuba/utils/streams/topics.py`, `snuba:snuba/cli/bootstrap.py` | `facts.topicCreation.snubaBootstrap.topics` |
| Who produces each topic (Sentry) | `grep Topic.X` in `sentry:src/sentry` → producing module → container that runs it | `facts.kafkaProducers` |
| Relay topics | `relay:relay-kafka/src/config.rs`, `relay:relay-server/src/services/store.rs` | `facts.kafkaProducers` |
| Storage ↔ topic ↔ table | `snuba:snuba/datasets/configuration/*/storages/*.yaml` | `data/snuba-storages-<tag>.json` |
| Entities read by snuba-api / executors | `snuba:snuba/datasets/configuration/*/entities/*.yaml` | snapshot + `facts.clickhouse.apiReads`, `facts.subscriptionReads` |
| ClickHouse tables and materialized views | `snuba:snuba/snuba_migrations/**` (applied groups only: readiness complete/deprecate) | `facts.clickhouse` |
| Snuba CLI defaults (replacer group, accepted outcomes, executor) | `snuba:snuba/cli/*.py`, `snuba:rust_snuba/src/*` | `facts.snubaCli` |
| Redis use | `sentry:src/sentry/conf/server.py` (`*_REDIS_CLUSTER`), module call sites; `snuba:snuba/redis.py` + `get_redis_client` callers; `relay-config/src/redis.rs`; `uptime-checker/src/check_config_provider/redis_config_provider.rs` | `facts.redis` |
| Postgres domains | `db_table` declarations in `sentry:src/sentry/**/models*.py` + writers | `facts.postgres` |
| HTTP/gRPC calls | `nginx.conf`, `relay/config.example.yml`, `sentry/*.example.*`, `docker-compose.yml` env + upstream callers | `facts.connections` |
| SeaweedFS | `docker-compose.yml` (`weed mini …`), `seaweedfs:weed/command/mini.go` at the image's version, `install/bootstrap-s3-*.sh`, `install/migrate-seaweedfs-kek.sh` | `facts.seaweedfs` |
| Nodestore on S3 | `sentry/Dockerfile` (installs getsentry/sentry-nodestore-s3), `sentry-nodestore-s3:sentry_nodestore_s3/backend.py` | `facts.seaweedfs.buckets` |
| Volume contents | `docker-compose.yml` comments, `install/*.sh`, `sentry/config.example.yml`, upstream storage code | `facts.volumes`, `facts.filestoreUsers` |

## Data model reference

**Node ids** (`kind`):

| Prefix | Kind | Example |
|---|---|---|
| `svc:` | `service` | `svc:snuba-errors-consumer` |
| `tpl:` | `template` | `tpl:x-sentry-defaults` |
| `ext:` | `external` | `ext:clients` |
| `topic:` | `kafka-topic` | `topic:ingest-events` |
| `cg:` | `kafka-group` | `cg:snuba-consumers` |
| `ch:db:` | `ch-database` | `ch:db:default` |
| `ch:tbl:` | `ch-table` | `ch:tbl:errors_local` |
| `ch:mv:` | `ch-mv` | `ch:mv:outcomes_mv_hourly_local_v2` |
| `redis:db:` | `redis-db` | `redis:db:0` |
| `redis:ks:` | `redis-keyspace` | `redis:ks:span-buffer` |
| `pg:db:` | `pg-database` | `pg:db:postgres` |
| `pg:dom:` | `pg-domain` | `pg:dom:crons` |
| `s3:bucket:` | `s3-bucket` | `s3:bucket:nodestore` |
| `sw:` | `seaweed-component` | `sw:filer` |
| `vol:` | `volume` | `vol:sentry-data` |
| `bind:` | `bind-mount` | `bind:./relay` |
| `inst:` | `install-step` | `inst:install/bootstrap-snuba.sh` |

**Edge ids** are `<type>:<source>-><target>`, with an optional `#suffix`: `#conditional`, or the mount target path. Adding the same edge twice merges labels and evidence.

**Edge direction rules.** These are what makes the arrows meaningful; keep them.

- `semantics: data` (filled arrow): the arrow follows the data. Examples: producer → topic → group → member; writer → table; table → reader; MV source → MV → destination.
- `semantics: request` (hollow arrow): the arrow follows the call or dependency, from caller or dependent to callee or dependency. Types: `depends_on`, `http`, `grpc`, `smtp`, `pg`, `memcached`, `install`.
- `semantics: meta`: structure (containment, inheritance); drawn without arrows.
- Storage access edges carry `access`. Always use `addAccess()` in `build.mjs`:
  - `w` is drawn service → store;
  - `r` is drawn store → service;
  - `rw` is drawn service → store with `bidirectional: true` (arrows at both ends).

**Required fields:**

- Nodes need `kind`, `label` and `summary`. Data nodes also take `status` (`active` | `idle` | `legacy` | `conditional`) and `evidence`.
- Every non-derived edge needs:
  - `evidence[]` — at least one entry;
  - `confidence` — `config` | `code` | `inferred`;
  - `rationale` when `confidence` is `inferred`.
- `conditional: { option, default }` marks paths that are off by default. They are hidden unless the user ticks *Show paths that are off by default*.

**Evidence strings** (validated by `lib/evidence.mjs`):

- `"<repo>@<ref>:<path>[:<line>]"` — the repo must be a key of `facts.meta.repos`.
- `"self-hosted:<path>[:<line>]"`
- `"self-hosted:docker-compose.yml#<service>"` — resolves to the `  <service>:` line.
- `"self-hosted:<path>?<exact text>"` — resolves to the first line containing the text.

Prefer `#service` and `?text` anchors for local files: they survive line shifts, and they fail validation when the text disappears, which is how drift gets caught.

## Version-bump workflow

Use this when the `*_IMAGE` tags in `.env` change (e.g. 26.11.0 → 26.12.0). Work in a scratch directory **outside** both repositories, called `$SCRATCH` below.

1. **Read the new tags.**
   ```sh
   grep _IMAGE= .env
   grep -E 'image: "?(valkey|postgres|confluentinc|clickhouse|chrislusf/seaweedfs|nginx|memcached)' docker-compose.yml
   grep -n 'BASE_IMAGE:' docker-compose.yml    # ClickHouse is built from this base image
   ```
2. **See what breaks on the Compose side.** Read the errors: new consumers, renamed flags, moved config lines.
   ```sh
   node service-graph/generator/build.mjs --check
   ```
3. **Start a facts file for the new tag.** Copy `generator/facts-<old>.mjs` to `generator/facts-<new>.mjs`, set `TAG`, and point the import line in `build.mjs` at it. Keep the old file until the new build passes, then delete it.
4. **Clone the upstream repos** at the new tag (see "Clone the upstream repos" under Research recipes).
5. **Refresh the snapshots** with the snapshot recipe. Update `meta.kafkaSchemasVersion`, `meta.kafkaTopicsSnapshot` and `meta.snubaStoragesSnapshot` in the facts file, then delete the old snapshot files.
6. **Re-run every research recipe below.** Compare with the facts and update:
   - consumers, producers, gates and option defaults;
   - Relay topics;
   - Snuba CLI behaviour;
   - ClickHouse tables and MVs;
   - Redis key-spaces;
   - Postgres domains;
   - SeaweedFS ports and flags;
   - volumes;
   - pipelines;
   - findings (are they still true?).

   Update line numbers in the evidence.
7. **Validate**, including the upstream evidence, then eyeball that every anchored line still says what the fact claims:
   ```sh
   node service-graph/generator/build.mjs --check --upstream-dir "$SCRATCH/upstream"
   python3 -I service-graph/generator/research/print-evidence-lines.py service-graph/graph-data.json "$SCRATCH/upstream"
   ```
   `print-evidence-lines.py` reads the last written `graph-data.json`. Run it after a real build (step 8) to check the new anchors.
8. **Build**, keeping the previous data for comparison, and review the printed report:
   - topics consumed but never produced — usually a missing producer fact;
   - produce-only topics;
   - idle topics;
   - shared groups.
   ```sh
   cp service-graph/graph-data.json "$SCRATCH/graph-data.old.json"
   node service-graph/generator/build.mjs
   ```
9. **Check the page** with headless Chrome (recipe below). All views must reach `data-status="ready"`; read the screenshots.
10. **Summarize the change** for the user. Report what was added or removed, notable new findings, and anything you marked `inferred`.
    ```sh
    python3 -I service-graph/generator/research/diff-graph.py "$SCRATCH/graph-data.old.json" service-graph/graph-data.json
    ```

## Research recipes

All commands below were run against 26.11.0. Set these first:

```sh
TAG=26.11.0                          # Sentry/Snuba/Relay image tag from .env
SCRATCH=/path/to/scratch             # outside both repositories; never committed
UP="$SCRATCH/upstream"
REPO="$PWD"                          # the self-hosted checkout (run from its root)
```

### Clone the upstream repos

Shallow, blob-less, sparse clones (about 210 MB, under a minute):

```sh
mkdir -p "$UP" && cd "$UP"
clone() { url=$1; ref=$2; dir=$3; shift 3
  git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$ref" --filter=blob:none --sparse "$url" "$dir" &&
  git -C "$dir" sparse-checkout set "$@"; }
clone https://github.com/getsentry/sentry.git "$TAG" sentry src/sentry
clone https://github.com/getsentry/snuba.git "$TAG" snuba snuba rust_snuba
clone https://github.com/getsentry/relay.git "$TAG" relay relay-kafka relay-server/src relay-config
clone https://github.com/getsentry/taskbroker.git "$TAG" taskbroker src
clone https://github.com/getsentry/uptime-checker.git "$TAG" uptime-checker src
clone https://github.com/getsentry/vroom.git "$TAG" vroom cmd internal
clone https://github.com/getsentry/launchpad.git "$TAG" launchpad src
clone https://github.com/getsentry/symbolicator.git "$TAG" symbolicator crates/symbolicator-service
KS=$(grep -A1 '^name = "sentry-kafka-schemas"' sentry/uv.lock | sed -n 's/^version = "\(.*\)"/\1/p')
clone https://github.com/getsentry/sentry-kafka-schemas.git "$KS" sentry-kafka-schemas topics
SW=$(grep -o 'chrislusf/seaweedfs:[0-9.]*' "$REPO/docker-compose.yml" | cut -d: -f2)
clone https://github.com/seaweedfs/seaweedfs.git "$SW" seaweedfs weed/command
git clone --quiet --depth 1 https://github.com/getsentry/sentry-nodestore-s3.git sentry-nodestore-s3
cd "$REPO"
```

Sparse cone mode always includes root files (`uv.lock`, `go.mod`, …).

### Snapshots (topics and Snuba storages)

```sh
node service-graph/generator/research/extract-kafka-topics.mjs "$UP/sentry-kafka-schemas" "$KS" > service-graph/generator/data/kafka-topics-$KS.json
node service-graph/generator/research/extract-snuba-storages.mjs "$UP/snuba" "$TAG" > service-graph/generator/data/snuba-storages-$TAG.json
```

### Kafka (Sentry)

Consumer definitions: name → default topic, DLQ, backlog topic. Update `facts.sentryConsumers`.

```sh
grep -n -E '^    "[a-z0-9-]+": \{|"topic": Topic|"dlq_topic"|"stale_topic"' "$UP/sentry/src/sentry/consumers/__init__.py"
```

Every Topic enum value:

```sh
awk '/^class Topic\(Enum\):/{p=1;next} p&&/^class /{p=0} p' "$UP/sentry/src/sentry/conf/types/kafka_definition.py" | grep -o '"[a-z0-9-]*"'
```

Every module that references each topic. Read each producing module and decide which container runs it:

- a consumer strategy runs in that consumer's container;
- a task body runs in `taskworker`;
- an API endpoint runs in `web`;
- a schedule runs in `taskscheduler`.

```sh
(cd "$UP/sentry/src/sentry" && grep -rn --include='*.py' -o -E '\bTopic\.[A-Z_]+' . | grep -v -E '/tests?/|testutils|conftest' | awk -F: '{print $3" "$1}' | sort -u)
```

Gates and their defaults. Repeat for every option a producer checks:

```sh
grep -n -A3 '"eventstream.eap_forwarding_rate"' "$UP/sentry/src/sentry/options/defaults.py"
grep -n -A3 '"crons.dispatch_incident_occurrences_to_consumer"' "$UP/sentry/src/sentry/options/defaults.py"
```

DLQ default for `sentry run consumer`:

```sh
grep -n -A4 '"--enable-dlq/--disable-dlq"' "$UP/sentry/src/sentry/runner/commands/run.py"
```

### Kafka (Relay, Snuba, others)

```sh
grep -n -E '^\s+[a-z_]+: \(KafkaTopic::' "$UP/relay/relay-kafka/src/config.rs"
grep -n -E 'KafkaTopic::[A-Za-z]+' "$UP/relay/relay-server/src/services/store.rs"
awk '/^class Topic\(Enum\):/{p=1;next} p&&/^def /{p=0} p' "$UP/snuba/snuba/utils/streams/topics.py" | grep -o '"[a-z0-9_-]*"'
grep -n -A2 '"--consumer-group"' "$UP/snuba/snuba/cli/replacer.py"
grep -n -E 'raw_topic|accepted_outcomes_topic|ProduceAcceptedOutcome' "$UP/snuba/rust_snuba/src/accepted_outcomes_consumer.rs"
grep -n -E 'commit_log_topic|result_topic' "$UP/snuba/snuba/subscriptions/combined_scheduler_executor.py"
grep -n -E 'STORAGE_TOPIC|Topic\.LW_' "$UP/snuba/snuba/web/bulk_delete_query.py"
grep -n -E '^RECORD_QUERIES' "$UP/snuba/snuba/settings/__init__.py"
grep -n 'results_kafka_topic' "$UP/uptime-checker/src/app/config.rs"
grep -n -E 'application|TASKWORKER_TOPIC' "$UP/launchpad/src/launchpad/worker/app.py"
grep -n 'application' "$UP/taskbroker/src/grpc/server.rs"
```

Does vroom still talk to Kafka or Snuba? No output means no:

```sh
grep -n -i -E 'kafka|snuba' "$UP/vroom/go.mod"
```

### ClickHouse

Which migration groups self-hosted applies (readiness `complete` or `deprecate`; see `SUPPORTED_STATES`):

```sh
grep -n -E 'readiness_state=ReadinessState|loader=' "$UP/snuba/snuba/migrations/groups.py"
grep -n 'SUPPORTED_STATES' "$UP/snuba/snuba/settings/settings_self_hosted.py"
```

Table and MV operations per migration (forward only). Resolve the `<dynamic>` names by reading the file. The final state is "created and not dropped later":

```sh
python3 -I service-graph/generator/research/scan-snuba-migrations.py "$UP/snuba/snuba/snuba_migrations" > "$SCRATCH/migrations.txt"
grep -n -E 'CreateMaterializedView|DropTable|RenameTable' "$SCRATCH/migrations.txt" | head -60
```

Which EAP storage tier reads use. An empty default for `eap_items_2_tiers` means v1 tables:

```sh
grep -n -E 'EAP_ITEMS_2_TIERS_OPTION|def _use_eap_items_2' "$UP/snuba/snuba/datasets/entities/storage_selectors/eap_items.py"
```

### Redis

```sh
grep -n -E '_REDIS_CLUSTER = |_CLUSTER = |SENTRY_(CACHE|BUFFER|QUOTAS|DIGESTS|RATELIMITER|EVENT_PROCESSING_STORE)' "$UP/sentry/src/sentry/conf/server.py"
grep -rn --include='*.py' 'get_redis_client(' "$UP/snuba/snuba" | grep -v -E '/tests?/|def get_redis_client'
grep -n -E 'project_configs|quotas' "$UP/relay/relay-config/src/redis.rs"
grep -n -E 'uptime:configs|uptime:updates' "$UP/uptime-checker/src/check_config_provider/redis_config_provider.rs" "$UP/sentry/src/sentry/uptime/config_producer.py"
```

### Postgres

List explicit table names to keep the domain groups honest:

```sh
grep -rhn --include='*.py' -o -E 'db_table = "[a-z0-9_]+"' "$UP/sentry/src/sentry" | grep -v test | sed -E 's/.*"([a-z0-9_]+)"/\1/' | sort -u | wc -l
```

### SeaweedFS and nodestore

```sh
grep -n -E 'Flag\.(Int|Bool)\("(master\.port|filer\.port|admin\.ui|webdav)"|mini_sse_kek|localhost:[0-9]+' "$UP/seaweedfs/weed/command/mini.go"
grep -n -E 'def |read_through|delete_through' "$UP/sentry-nodestore-s3/sentry_nodestore_s3/backend.py"
```

### Headless page check

macOS paths are shown; on Linux use `google-chrome` or `chromium`. Chrome clamps windows narrower than about 500 px, so test narrow layouts at 540 px or wider.

```sh
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
PAGE="file://$PWD/service-graph/sentry-self-hosted-graph.html"
for v in services storage kafka clickhouse redis postgres volumes everything; do
  "$CHROME" --headless=new --disable-gpu --no-first-run --user-data-dir="$SCRATCH/chrome-profile" \
    --virtual-time-budget=25000 --window-size=1600,1000 --dump-dom "$PAGE#view=$v" | grep -o '<body[^>]*>'
done
"$CHROME" --headless=new --disable-gpu --no-first-run --user-data-dir="$SCRATCH/chrome-profile" \
  --virtual-time-budget=25000 --window-size=1600,1000 --hide-scrollbars \
  --screenshot="$SCRATCH/kafka.png" "$PAGE#view=kafka"
```

Each line must show `data-status="ready"`. On a JS failure the body carries `data-status="error"` and a `data-error` attribute. Add `--enable-logging=stderr --v=0` and grep stderr for `CONSOLE` to see warnings from the page.

## Validation errors and fixes

| Message (prefix) | Meaning | Fix |
|---|---|---|
| `unrecognized Sentry command` / `unrecognized Snuba command` | A Compose service runs a command the classifier doesn't know | Extend `lib/commands.mjs` and the derivation `switch` in `build.mjs`; add the consumer's topics and tables |
| `Sentry consumer "<x>" is not in facts.sentryConsumers` | A new `sentry run consumer <x>` | Look it up in `consumers/__init__.py`; add the topic, DLQ and evidence |
| `Snuba storage "<x>" not in data/snuba-storages-…` | A new or renamed storage | Refresh the snapshot |
| `<svc> writes <table>, which is not in facts.clickhouse.tables` | A storage writes a table the inventory lacks | Find its migration and add the table (and any MVs) |
| `materialized view … references unknown table` | MV source or destination is missing | Add the table or fix the MV |
| `topic "<t>" … is not created by install` (warning) | A referenced topic is in neither sentry-kafka-schemas nor Snuba's enum | Check the spelling; topics may have been renamed upstream |
| `volume "<v>" has no entry in facts.volumes` | A new named volume in Compose | Describe what it stores and its persistence |
| `bind mount … is not described` (warning) | A new bind mount | Add it to `facts.bindMounts` |
| `service anchor #x not found` / `text "…" not found in <file>` | Local evidence drifted | Update the anchor text to the new config line |
| `local evidence file missing` | A referenced repo file was moved or deleted | Point at the new file |
| `unknown repo` / `unparseable evidence` | Malformed evidence string | Use the formats above; add new repos to `facts.meta.repos` |
| `inferred … has no rationale` | `confidence: 'inferred'` without an explanation | Add `rationale`, or find code evidence and use `code` |
| `pipeline <id>: no edge between A and B` | A pipeline step no longer connects | Fix the path, or add the missing relationship if it is real |
| `finding <id>: unknown node` | A finding points at a node that was removed | Update or drop the finding — and re-check that it is still true |
| `edge … unknown source/target` | A fact references a node that doesn't exist | Fix the id (prefixes above) |
| `upstream path not found` / `line … beyond end` (warning, only with `--upstream-dir`) | Upstream evidence moved | Update the path and line |

## Changing the UI

- **Views, edge types, node kinds and colour families** are data: edit `lib/views.mjs`. The template renders tabs, layer toggles, legend and shapes from it.
  - A view lists `nodeKinds` and `edgeTypes` (`true` = on by default) and sets its `layout`: `dagre-lr` | `dagre-tb` | `fcose` | `concentric`.
  - Optional view keys: `where` filters per edge type (`target`, `source`, `targetCategory`), `hideIdleDefault`, and `layoutSkipReadAccess`. The last one runs the layout without read-direction access edges, which avoids cycles in store views.
- **New edge type:** add it to `EDGE_TYPES` with `semantics` and `group`, map it in `edgeFamily()`, emit it in `build.mjs`, and add it to the views that should show it. If it needs a special line style, add a selector in the template's `stylesheet()`.
- **Colours:** families map to the categorical slots in the template's CSS (`--fam-*`, light and dark). The 8-slot order was checked for colour-vision deficiency with the dataviz palette validator. Don't add a ninth hue; fold new systems into an existing family. Shape and label are the second cue, so keep labels on by default.
- **The template is plain HTML, CSS and JS.** After editing it:
  - rebuild;
  - run `node --check` on the inline script (extract it first, or just open the page);
  - run the headless check.
- **CDN libraries** are pinned with SRI hashes. To bump one, download the exact file and compute the hash, then update the `<script>` tag:
  ```sh
  curl -s URL | openssl dgst -sha384 -binary | openssl base64 -A
  ```
  Keep versions at least two weeks old, and keep the load order: cytoscape → dagre → cytoscape-dagre → layout-base → cose-base → cytoscape-fcose.

## Verification checklist (before you report back)

```sh
node service-graph/generator/build.mjs --check                                   # exit 0
node service-graph/generator/build.mjs --check --upstream-dir "$UP"              # no warnings
node service-graph/generator/build.mjs                                           # writes both outputs
python3 -I service-graph/generator/research/print-evidence-lines.py service-graph/graph-data.json "$UP"   # 0 missing
```

Then:

- **Page:** run the headless page check above for all 8 views, and read at least the Services, Kafka, ClickHouse and Volumes screenshots.
- **Counts versus Compose:** the build summary's service count equals `docker compose --profile feature-complete config --services | wc -l`.
- **Errors-only:** the errors-only count equals the number of services without `profiles:` in `docker-compose.yml`.
