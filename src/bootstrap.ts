import { ConfigManager, type Config } from "./config.js";
import { SqlPool } from "./sql-pool.js";
import { resolveMode, type ModeCliArgs, type ResolvedMode } from "./mode.js";
import { validatePoolConfiguration, type PoolCliArgs } from "./pool-config.js";

/**
 * Core dependency pair shared by every long-lived server mode. Constructed once
 * per process so auto-reload -> pool reconciliation is wired exactly once and
 * never duplicated across transports or sessions.
 */
export interface ServerCore {
  configManager: ConfigManager;
  pool: SqlPool;
  /**
   * Mode resolved once at startup. The tool surface and the config watcher
   * both follow it, so a running server cannot change mode mid-session.
   */
  mode: ResolvedMode;
  /** Raw `--pool-*` flag values, threaded to every resolver call site. */
  poolCli: PoolCliArgs;
}

/**
 * Build the shared core for a long-lived server mode: one ConfigManager plus one
 * SqlPool. With the mode off the config watcher reconciles live changes into the
 * pool; in single-database mode the watcher is deliberately not started
 * (ADR-0001 — a restart is the only way to change the fixed database), the
 * fixed database is validated, and one startup line names the mode.
 *
 * `--database-url` implies the mode and wins over every other declaration: the
 * fixed database is that URL itself, presented through an in-memory config, so
 * the config file's databases map is ignored, the `defaultDatabase` requirement
 * is waived, and nothing is persisted.
 *
 * @param cli CLI-declared mode inputs (`--single-database`, `--database-url`);
 *   the environment variable and config sources are read from the process and
 *   the loaded config.
 */
export async function buildCore(
  cli: ModeCliArgs & { pool?: PoolCliArgs } = {},
): Promise<ServerCore> {
  const pool = new SqlPool();
  const poolCli = cli.pool ?? {};

  // --database-url is validated up front so a typo fails at startup rather than
  // at the first query. The fixed database is presented through an in-memory
  // config, so the config file is neither read nor written.
  const configManager = buildConfigManager(cli.databaseUrl);
  const config = await configManager.loadConfig();
  validatePoolConfiguration(config, { env: process.env, cli: poolCli });
  const mode = resolveMode(cli, process.env, config);

  if (mode.singleDatabase) {
    confirmFixedDatabase(mode, config);
    return { configManager, pool, mode, poolCli };
  }

  configManager.startWatching((newConfig) => {
    try {
      pool.reconcile(newConfig, { env: process.env, cli: poolCli });
    } catch (error) {
      console.error("Auto-reload error: Failed to reconcile SqlPool", error);
    }
  });
  return { configManager, pool, mode, poolCli };
}

/**
 * Build the ConfigManager for a process. With `--database-url`, the fixed
 * database is that URL presented through an in-memory config — validated up
 * front so a typo fails at startup, never persisted, and the config file's
 * databases map is ignored. Otherwise a file-backed manager. Shared by the
 * long-lived transports (buildCore) and the one-shot CLI runner so the fixed
 * database is presented identically everywhere.
 */
export function buildConfigManager(databaseUrl: string | undefined): ConfigManager {
  const url = databaseUrl?.trim();
  if (url) {
    return ConfigManager.forFixedDatabase(createFixedDatabaseConfig(validateDatabaseUrl(url)));
  }
  return new ConfigManager();
}

/**
 * Validate the fixed database for single-database mode and log the one
 * startup line naming it. With `--database-url` the fixed database is the URL
 * itself (the `defaultDatabase` requirement is waived); otherwise it is the
 * config's `defaultDatabase` entry, which must be set and must name a
 * configured database — even when exactly one database is configured
 * (ADR-0001) — so a misconfigured lockdown fails loudly instead of serving
 * the wrong database.
 */
export function confirmFixedDatabase(mode: ResolvedMode, config: Config | null): void {
  const fixedDatabase = mode.fixedDatabaseUrl
    ? databaseNameFromUrl(mode.fixedDatabaseUrl)
    : resolveFixedDatabase(config);
  // stdout is the MCP protocol channel in stdio mode, so logs go to stderr.
  console.error(`single-database mode: fixed database '${fixedDatabase}'`);
}

/**
 * Validate that `--database-url` is a proper PostgreSQL connection string so a
 * typo fails at startup rather than at the first query. The error message
 * deliberately omits the URL, which may carry credentials.
 */
function validateDatabaseUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("--database-url is not a valid PostgreSQL connection string");
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("--database-url is not a valid PostgreSQL connection string");
  }
  return url;
}

/**
 * Build the in-memory config that presents the `--database-url` fixed database
 * as the sole `default` entry with the default pool TTL (60000). It is never
 * written to disk, so the URL stays runtime-only.
 */
function createFixedDatabaseConfig(url: string): Config {
  return {
    databases: { default: { url, ttl: 60000 } },
    autoReload: false,
    defaultDatabase: "default",
  };
}

/**
 * Extract the database name from a connection string for the startup log line.
 * Only the name is shown — never the credentials.
 */
function databaseNameFromUrl(url: string): string {
  const parsed = new URL(url);
  const name = parsed.pathname.replace(/^\//, "");
  return name || parsed.hostname;
}

/**
 * Resolve the fixed database for single-database mode: the config's
 * `defaultDatabase` entry. It must be set and must name a configured database —
 * even when exactly one database is configured (ADR-0001) — so a misconfigured
 * lockdown fails loudly at startup instead of serving the wrong database.
 */
function resolveFixedDatabase(config: Config | null): string {
  const name = config?.defaultDatabase?.trim();
  if (!name) {
    throw new Error(
      'single-database mode requires "defaultDatabase" to be set; it names the fixed database'
    );
  }
  const databases = config?.databases ?? {};
  if (!databases[name]) {
    const configured = Object.keys(databases);
    throw new Error(
      `single-database mode: "defaultDatabase" '${name}' does not name a configured database` +
        (configured.length > 0
          ? ` (configured: ${configured.join(", ")})`
          : " (no databases are configured)")
    );
  }
  return name;
}

type ShutdownSignal = "SIGINT" | "SIGTERM";

interface ShutdownOptions {
  register?: (signal: ShutdownSignal, handler: () => void) => void;
  unregister?: (signal: ShutdownSignal, handler: () => void) => void;
  exit?: (code: number) => void;
}

const SHUTDOWN_SIGNALS: readonly ShutdownSignal[] = ["SIGINT", "SIGTERM"];

// Tracks the most recently installed handler so re-installation detaches the
// previous one instead of stacking duplicate listeners on the process bus.
let activeHandler: (() => void) | null = null;

/**
 * Install graceful-shutdown handlers for a long-lived server mode. On SIGINT or
 * SIGTERM all pooled database connections are closed and the process exits with
 * code 0 — even if closing throws. Injectables make the behavior unit-testable;
 * defaults wire into the real process signal bus.
 */
export function installGracefulShutdown(
  closeAll: () => void,
  opts: ShutdownOptions = {},
): () => void {
  const register =
    opts.register ?? ((signal, handler) => process.on(signal as NodeJS.Signals, handler));
  const unregister =
    opts.unregister ?? ((signal, handler) => process.removeListener(signal as NodeJS.Signals, handler));
  const exit = opts.exit ?? ((code) => process.exit(code));

  if (activeHandler) {
    for (const signal of SHUTDOWN_SIGNALS) unregister(signal, activeHandler);
  }

  const handler = (): void => {
    try {
      closeAll();
    } catch (error) {
      console.error("Error during shutdown:", error);
    } finally {
      exit(0);
    }
  };

  for (const signal of SHUTDOWN_SIGNALS) register(signal, handler);
  activeHandler = handler;
  return handler;
}
