# Sentry self-hosted service graph

An interactive map of how a [Sentry self-hosted](https://github.com/getsentry/self-hosted) deployment is wired. It covers every Docker Compose service and its dependencies, plus the data paths between them: Kafka topics and consumer groups, ClickHouse tables and materialized views, Redis key-spaces, Postgres table groups, Docker volumes and the SeaweedFS S3 store.

This repository does not run anything. You place it inside a self-hosted checkout and it builds a graph of **that checkout**: its `docker-compose.yml`, `.env` and config files, combined with curated facts about the upstream Sentry, Snuba and Relay code at the same image tag. The curated facts currently match self-hosted **26.11.0**.

Contents:

- `sentry-self-hosted-graph.html` — the graph. Open it in a browser.
- `graph-data.json` — the same data as plain JSON, for scripts and diffs.
- `generator/` — the code that rebuilds both files.
- `AGENTS.md` — maintenance notes for AI agents (and humans) updating the facts after an upgrade.

Setup is first, then Part 1 (reading the graph) and Part 2 (regenerating it).

---

## Setup — add this repository to a Sentry self-hosted checkout

The generator expects to live in a folder directly inside the self-hosted checkout, next to `docker-compose.yml`. It works out the checkout's location from its own position. The steps below call that folder `service-graph/`; any name works as long as it sits in the self-hosted root.

### 1. Check the prerequisites

- `git`, and Node.js 18 or newer (`node --version`). No `npm install` is needed.
- The Docker CLI with Compose v2 (`docker compose version`). The generator only runs `docker compose … config`, which renders the Compose files and never starts or changes containers. The Docker daemon does not need to be running.
- A Sentry self-hosted checkout: the directory that contains `docker-compose.yml`, `.env` and `install.sh`.

### 2. Get a self-hosted checkout

Use the directory your Sentry deployment runs from. You can also make a separate checkout of the same release, which is safer if you only want the graph: the generator reads files and changes nothing either way.

```sh
git clone https://github.com/getsentry/self-hosted.git
cd self-hosted
git checkout 26.11.0          # the release your deployment runs; see SENTRY_IMAGE in .env
```

Run every command below from this directory, the **self-hosted root**.

### 3. Put this repository inside it

Either clone it, which lets you update it later with `git pull`:

```sh
git clone https://github.com/<owner>/<this-repository>.git service-graph
```

Or copy a folder you already have:

```sh
cp -R /path/to/this-repository ./service-graph
```

Replace `<owner>/<this-repository>` and `/path/to/this-repository` with your own values. Afterwards the layout must be:

```
self-hosted/
  docker-compose.yml
  .env
  …
  service-graph/
    README.md
    AGENTS.md
    generator/build.mjs
    …
```

### 4. Keep it out of self-hosted's `git status`

The folder is a separate repository, so it shows up as untracked in the self-hosted checkout. Hide it locally without editing any tracked file:

```sh
echo 'service-graph/' >> .git/info/exclude
```

Skip this if your self-hosted directory is not a git checkout (for example, an extracted release archive). The graph still builds, but the evidence links into self-hosted files then have no GitHub URL.

### 5. Check that the facts match your Sentry version

The curated facts are written for one image tag. Compare your deployment's tag with the facts file:

```sh
grep SENTRY_IMAGE= .env
ls service-graph/generator/facts-*.mjs
```

If they match (for example `sentry:26.11.0` and `facts-26.11.0.mjs`), continue. If they don't, the build may still pass, but relationships that changed upstream will be out of date or fail validation. Follow the version-bump workflow in `service-graph/AGENTS.md`, or ask an AI agent to do it.

### 6. Build the graph

Validate first; this writes nothing:

```sh
node service-graph/generator/build.mjs --check
```

Then build:

```sh
node service-graph/generator/build.mjs
```

If your deployment keeps settings in `.env.custom`, pass both env files, the same way `install.sh` does:

```sh
node service-graph/generator/build.mjs --env-file .env --env-file .env.custom
```

A `docker-compose.override.yml` in the self-hosted root is picked up automatically. The build prints a summary (service count, topics by status, shared consumer groups) and writes two files into `service-graph/`:

- `sentry-self-hosted-graph.html`
- `graph-data.json`

### 7. Open it

Open `service-graph/sentry-self-hosted-graph.html` in a current browser: double-click it, or drag it into a browser window. The page needs internet access to load its graph libraries from a CDN. Part 1 below explains how to read it.

### 8. Keep it up to date

- **New version of this repository:**
  ```sh
  git -C service-graph pull
  node service-graph/generator/build.mjs
  ```
- **After changing your deployment** (Compose file, `.env`, `.env.custom`, override, `taskbroker/config.yml`): rebuild with step 6.
- **After upgrading Sentry** (`git pull` or a new release tag in the self-hosted checkout): repeat step 5. If the tag changed, the facts need the version-bump workflow in `AGENTS.md` before the graph can be trusted.

### 9. Decide what to commit in this repository

The two generated files describe the checkout they were built from; the About panel shows its tag, commit and build time. You have two options:

- **Commit them** as a reference build, so people can open the graph without running anything. Rebuild and commit again whenever the facts change.
- **Ignore them** (add both file names to this repository's `.gitignore`), so everyone builds against their own deployment.

Never commit `.env.custom` or other files from the self-hosted checkout into this repository. The generator only copies allowlisted, non-secret environment values into the graph.

### 10. Remove it

```sh
rm -rf service-graph
```

Then delete the `service-graph/` line from `.git/info/exclude`. Nothing else in the self-hosted checkout was changed.

---

## Part 1 — Using the graph

### Opening it

Open `service-graph/sentry-self-hosted-graph.html` in a current browser: double-click it, or drag it into a browser window.

The page loads its graph libraries (Cytoscape.js and two layout plugins) from cdnjs.cloudflare.com and cdn.jsdelivr.net, so **it needs internet access**. If they can't be reached, a banner explains why the canvas is empty. All the data is embedded in the file; nothing is sent anywhere.

### The views

The tabs at the top switch between views. Each view is a different slice of the same graph.

| Tab | What it answers |
|---|---|
| **Services** | Which containers exist, what each one waits for at startup (`depends_on`), and which containers call each other over HTTP and gRPC. |
| **Data stores** | Which containers use Kafka, Redis, ClickHouse, Postgres (through pgbouncer), S3, memcached and SMTP. This is a summary: each line stands for many topics or tables. |
| **Kafka** | Every producer → topic → consumer group → member container, plus the commit-log topics that make post-processing and alerting wait for Snuba. |
| **ClickHouse** | Database `default`: which topic feeds which Snuba writer, the table it inserts into, materialized views between tables, and who reads each table. Sentry only reaches ClickHouse through `snuba-api`. |
| **Redis** | The two logical databases (DB 0: Sentry, Relay, uptime-checker; DB 1: Snuba) and their key-spaces, with who writes and who reads each one. |
| **Postgres** | Containers → pgbouncer → database `postgres` → about 12 table groups, with who writes and reads each group. |
| **Volumes & S3** | Every named volume and bind mount: which containers mount it, what it stores, whether it survives `docker compose down -v`. Also SeaweedFS (`weed mini`) and its buckets `nodestore` and `profiles`. |
| **Everything** | All layers together. Use it with a pipeline, a focus or Trace, otherwise it is too dense to read. |

### Reading the graph

- **Colour = system**, the same in every tab: blue Sentry, orange Kafka, teal Snuba, amber Redis, pink edge & external, green Postgres, purple ClickHouse, red volumes & S3, grey other. The **Legend** tab (right panel) shows all of them.
- **Shape = kind of thing.** Rounded box = container. Tag = Kafka topic. Hexagon = consumer group. Barrel = database, table or volume. Notched box = materialized view. Rhombus = bind-mounted path from this repo.
- **Arrows:**
  - A **filled arrowhead** means data moves that way. Examples: a producer writes into a topic, a topic feeds a group, a writer inserts into a table, a table is read by a service.
  - A **hollow arrowhead** means a request or dependency: caller → callee, or dependent → dependency.
  - **Arrowheads at both ends** mean the container both reads and writes that store.
- **Line styles:**
  - `depends_on` lines are dashed when the service waits until the dependency is *healthy*, and dotted when it only waits until the dependency has *started*.
  - Faint, finely dashed lines are paths that only exist when an option or feature flag is turned on. They are hidden unless you tick *Show paths that are off by default*.
  - Faint lines are *inferred* relationships. Click one to read the rationale.
- **Node borders:**
  - Dashed = idle, legacy or conditional. For example, a topic that install creates but nothing uses on self-hosted, or a ClickHouse table that still exists but is no longer written.
  - Double border = dead-letter topic.
  - Thick border = consumer group shared by several containers. A rebalance in that group pauses all of them.

Every relationship carries a **confidence**:

- *config*: stated in this repository's config files;
- *code*: read in the upstream source at the image tag;
- *inferred*: reasoned from the code, with the rationale shown.

### Filtering and focusing

All of these live in the left sidebar. On a narrow screen, open it with **☰ Filters**.

- **Compose profile.** *feature-complete* is the default in `.env` and shows all 53 services. *errors-only* shows the 28 services that run with `COMPOSE_PROFILES=errors-only`, and hides the topics and tables that only feature-complete containers use.
- **Focus (per-service graph).** Pick a node under *Add*, double-click it in the graph, or press **Focus** in its details. Only its neighbourhood stays visible.
  - **Depth** is the number of hops to include.
  - **Direction**: *outgoing* follows the arrows (what it depends on, calls and sends data to); *incoming* goes the other way (who depends on it or sends to it).
  - You can focus several nodes at once. Remove one with its ✕ chip.
- **Layers in this view.** Turn each relationship type on or off. The number is how many exist in total.
- **Node kinds in this view.** Hide whole kinds, such as consumer groups.
- **Options:**
  - *Hide idle / legacy*: on by default in the Kafka, ClickHouse and Everything tabs.
  - *Bundle x-\* template dependencies*: the 18 Sentry-image containers share one `depends_on` block (`x-sentry-defaults`), and the 19 Snuba containers share another (`x-snuba-defaults`). When bundled, each block is drawn once through a template node. A focused graph always shows a service's own edges.
  - *Show paths that are off by default* and *Show install / operator scripts*: extra layers, both off by default.
  - Node and edge labels, and flow animation.
- **Services.** Untick containers, or a whole category, to hide them everywhere. *All* and *None* reset the list.
- **Reset** (top right of the canvas) clears the filters, focus and selection for the current tab.

### Following data end to end

- **Pipeline** (sidebar). These are pre-built end-to-end paths:
  - error events, transactions, spans → EAP, logs & trace metrics;
  - session replays, profiling, crons, uptime;
  - outcomes, the issue platform & feedback, release health;
  - metric-alert subscriptions, the task pipeline;
  - the deletion gap.

  With *Show only the pipeline* ticked, you see just that path, laid out top to bottom. Untick it to see the path highlighted inside the Everything tab.
- **Details panel** (click any node or edge).
  - It shows the description, attributes (image, command, healthcheck, environment endpoints, consumer group, topic settings, table engine, …) and every connection, grouped by system. The connections include ones hidden in the current tab; those are greyed out.
  - Click a name to jump to it. The page switches to the tab where that kind of node lives.
  - The **Evidence** list links to the exact file and line on GitHub: this repository at the checked-out commit, or upstream at 26.11.0.
  - For a container, the panel reads as a **service card**: compose dependencies, runtime calls, Kafka topics it produces and consumes, ClickHouse tables, Redis key-spaces, Postgres groups, S3 buckets and volumes.
- **Trace downstream / upstream** (details panel) highlights everything the node's data flows into, or comes from, within the current tab, following data edges only.
- **Search** (top bar, or press `/`) finds services, topics, groups, tables, key-spaces and volumes by name.

### Other tools

- **Table** (canvas toolbar) lists the visible relationships as rows: from, relation, to, detail and evidence. Use it to copy, or as a text alternative to the picture.
- **PNG** downloads an image of the visible graph. **JSON** downloads the visible subgraph.
- **Layout.**
  - *Layered →* and *Layered ↓* place data flow in columns or rows. *Force* clusters related nodes. *Concentric* puts hubs in the middle.
  - **Re-layout** runs the layout again. **Fit** (or press `f`) frames the graph.
  - You can drag nodes. Their positions are kept per tab until you change the filters.
- **Links.** The address bar keeps the current state: tab, profile, focus, pipeline, selection, hidden services and options. Copy the URL to share an exact view, e.g. `…/sentry-self-hosted-graph.html#view=kafka&focus=cg%3Asnuba-consumers&depth=1`.
- **Theme.** The ◐ button cycles through *follow system*, light and dark.
- **Keyboard:** `/` search · `Esc` clear the selection and highlights · `f` fit.

### Findings

The **Findings** tab lists observations that came out of comparing this repository with the upstream code. Each has evidence and a *Show in graph* button. Highlights:

- **Deletes that never happen.** Deleting issues makes snuba-api queue lightweight deletes for issue-platform and EAP rows on `snuba-lw-deletions-*`. No container consumes those topics in `docker-compose.yml`.
- **`scripts/backup.sh` does not back up any volume.** It only exports configuration (`sentry export`). Event data, ClickHouse, Kafka, files and S3 buckets are not included.
- **Kafka keeps messages for only 3 hours.** A consumer that is down for longer loses data.
- **Shared consumer groups.** `snuba-consumers` covers 7 containers on 7 topics; `ingest-consumer` and `post-process-forwarder` cover 3 each.
- **Leftover vroom wiring.** vroom's Kafka/Snuba settings and its `sentry-vroom` volume are no longer used.
- Plus: idle topics, ClickHouse tables that exist but receive no writes, and which volumes survive `down -v`.

### Limits worth knowing

- Postgres and Redis are shown at a **logical** level: table groups and key-spaces, not every table or key. `web` and `taskworker` touch almost every Postgres group.
- Relationships to the right of a store (who reads a table, which code produces a topic) come from reading upstream code at 26.11.0. Options you change at runtime, through Sentry's options UI or `sentry.conf.py`, can switch on paths shown as "off by default".
- Topic partition counts and live lag are not shown; the page is a static map, not monitoring.

---

## Part 2 — Running the generator

### Prerequisites

- This repository placed in a self-hosted checkout as described in **Setup** above.
- Node.js 18 or newer. No `npm install` is needed: the generator has no dependencies.
- The Docker CLI with Compose v2. The generator only runs `docker compose … config`, which renders the Compose files to JSON. It does not start, stop or create anything, and the Docker daemon does not need to be running.
- Run commands from the **self-hosted root** (the directory with `docker-compose.yml`), not from inside `service-graph/`.

### Regenerate

```sh
node service-graph/generator/build.mjs
```

This rewrites `service-graph/graph-data.json` and `service-graph/sentry-self-hosted-graph.html`. It prints a summary: service, node and edge counts, topics by status, shared consumer groups, and any warnings.

Validate without writing anything (exit code 1 on errors):

```sh
node service-graph/generator/build.mjs --check
```

### Options

| Flag | Use |
|---|---|
| `--check` | Validate only; write nothing. |
| `--env-file FILE` | Passed to `docker compose` (repeatable), e.g. `--env-file .env --env-file .env.custom` when you keep overrides in `.env.custom`, like `install.sh` does. |
| `--compose-file FILE` | Passed as `-f` (repeatable). Without it, Compose auto-discovers `docker-compose.yml` and, if present, `docker-compose.override.yml`. |
| `--compose-json FILE` | Use a pre-rendered `docker compose --profile feature-complete config --format json` instead of calling Docker, e.g. when generating on a machine without Docker. |
| `--out DIR` | Write the two output files to another directory. |
| `--upstream-dir DIR` | Check that every upstream evidence path and line number exists in local upstream clones (`DIR/<repo>/…`). See `AGENTS.md`. |
| `--quiet` | Only print errors and the summary line. |

Example without Docker on the target machine. Render the JSON wherever Docker is available, copy it over, then:

```sh
docker compose --profile feature-complete config --format json > /tmp/compose.json
node service-graph/generator/build.mjs --compose-json /tmp/compose.json
```

### When to re-run

Re-run the generator after you:

- change `docker-compose.yml`, `.env`, `.env.custom`, `docker-compose.override.yml` or `taskbroker/config.yml` — for example to add or remove a consumer, change a consumer group, enable a profile, or mount a volume;
- upgrade self-hosted (`git pull` / a new release tag), so new services and commands appear.

The generator **fails loudly** when the deployment no longer matches the curated facts, for example:

- a new consumer command it does not recognize;
- a Snuba storage writing a table it does not know;
- a config line that the evidence points to has moved or disappeared.

That is your cue that the upstream facts need refreshing for the new version. Follow `AGENTS.md`, or ask an AI agent to.

Customizations that only add services through an override still build; they show up under **Custom** with a warning.

### Outputs

- `sentry-self-hosted-graph.html` — about 1 MB. The data is inlined; the libraries come from the CDN.
- `graph-data.json` — pretty-printed with stable ordering, so `git diff` or `generator/research/diff-graph.py` shows exactly what changed between two runs. It contains the nodes, edges, views, pipelines, findings and resolved evidence links.
- Environment values copied into the graph are limited to an allowlist of endpoints and sizing values. Anything that looks like a secret is never included, even if you pass `.env.custom`.

### Troubleshooting

| Symptom | Fix |
|---|---|
| Page shows "Could not load the graph library" | The browser cannot reach cdnjs.cloudflare.com / cdn.jsdelivr.net (offline, proxy, or content blocker). Allow those hosts, or open the page on a machine with internet access. |
| `could not run docker` | Install the Docker CLI with Compose v2, or use `--compose-json`. |
| `docker compose … config failed` | Usually a missing env file or an invalid override. Run the printed command by hand to see the Compose error. |
| `validation error(s); nothing written` | The deployment changed in a way the curated facts don't cover. Read the listed errors; most name the file and line to update. See "Validation errors" in `AGENTS.md`. |
| A view looks cramped | Hide node kinds or layers, focus on a service, pick a pipeline, or switch the layout. Zoom with the mouse wheel or a trackpad pinch. |

### Updating for a new Sentry version

Image tags in `.env` are bumped by the release pipeline. When they change, the upstream facts in `generator/facts-26.11.0.mjs` must be re-checked against the new upstream code. `AGENTS.md` has the step-by-step workflow and the exact research commands.
