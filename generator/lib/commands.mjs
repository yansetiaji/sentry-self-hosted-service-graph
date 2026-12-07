// AI agents: read AGENTS.md (root of the service-graph folder) before editing.
//
// Classifies a Compose service command (token array from `docker compose
// config`) into the role the graph needs. Unknown commands on Sentry/Snuba
// images are reported as validation errors so new consumers are never
// silently dropped.

// Parses "--flag value", "--flag=value" and boolean "--flag".
export function parseFlags(tokens) {
  const flags = {};
  const positionals = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.startsWith('--')) {
      const eq = t.indexOf('=');
      if (eq > 0) {
        push(flags, t.slice(2, eq), t.slice(eq + 1));
      } else if (i + 1 < tokens.length && !tokens[i + 1].startsWith('--')) {
        push(flags, t.slice(2), tokens[i + 1]);
        i++;
      } else {
        push(flags, t.slice(2), true);
      }
    } else {
      positionals.push(t);
    }
  }
  return { flags, positionals };
}

function push(flags, key, value) {
  if (key in flags) flags[key] = [].concat(flags[key], value);
  else flags[key] = value;
}

const one = (v) => (Array.isArray(v) ? v[v.length - 1] : v);
const many = (v) => (v === undefined ? [] : [].concat(v));

export function classifyCommand(svc) {
  const tokens = svc.command;
  if (svc.template === 'x-sentry-defaults') {
    if (svc.name === 'sentry-cleanup') {
      return { kind: 'sentry-cron', schedule: tokens.join(' ') };
    }
    const { flags, positionals } = parseFlags(tokens);
    if (positionals[0] === 'run' && positionals[1] === 'consumer') {
      return {
        kind: 'sentry-consumer',
        consumer: positionals[2],
        group: one(flags['consumer-group']),
        syncTopic: one(flags['synchronize-commit-log-topic']) ?? null,
        syncGroup: one(flags['synchronize-commit-group']) ?? null,
        autoOffsetReset: one(flags['auto-offset-reset']) ?? null,
      };
    }
    if (positionals[0] === 'run' && positionals[1] === 'web') return { kind: 'sentry-web' };
    if (positionals[0] === 'run' && positionals[1] === 'taskworker') return { kind: 'sentry-taskworker', rpcHost: one(flags['rpc-host']) ?? null, concurrency: one(flags.concurrency) ?? null };
    if (positionals[0] === 'run' && positionals[1] === 'taskworker-scheduler') return { kind: 'sentry-scheduler' };
    return { kind: 'unknown', reason: `unrecognized Sentry command: ${tokens.join(' ')}` };
  }
  if (svc.template === 'x-snuba-defaults') {
    if (!tokens.length) return { kind: 'snuba-api' }; // image default CMD is `api`
    const { flags, positionals } = parseFlags(tokens);
    const cmd = positionals[0];
    if (cmd === 'rust-consumer' || cmd === 'consumer') {
      return {
        kind: 'snuba-consumer',
        storages: many(flags.storage),
        group: one(flags['consumer-group']),
        rawTopic: one(flags['raw-events-topic']) ?? null,
        autoOffsetReset: one(flags['auto-offset-reset']) ?? null,
      };
    }
    if (cmd === 'replacer') {
      return { kind: 'snuba-replacer', storages: many(flags.storage), group: one(flags['consumer-group']) ?? null, topic: one(flags['replacements-topic']) ?? null };
    }
    if (cmd === 'subscriptions-scheduler-executor') {
      return {
        kind: 'snuba-subscriptions',
        dataset: one(flags.dataset),
        entities: many(flags.entity),
        group: one(flags['consumer-group']),
        followedGroup: one(flags['followed-consumer-group']),
      };
    }
    if (cmd === 'accepted-outcomes-consumer') {
      return {
        kind: 'snuba-accepted-outcomes',
        storages: many(flags.storage),
        group: one(flags['consumer-group']),
        rawTopic: one(flags['raw-topic']) ?? null,
        acceptedTopic: one(flags['accepted-outcomes-topic']) ?? 'outcomes-billing',
      };
    }
    if (cmd === 'api') return { kind: 'snuba-api' };
    return { kind: 'unknown', reason: `unrecognized Snuba command: ${tokens.join(' ')}` };
  }
  return { kind: 'other' };
}
