import { ConfigManager, type Config } from "./config.js";
import { SqlPool } from "./sql-pool.js";
import { resolveMode, type ModeCliArgs, type ResolvedMode } from "./mode.js";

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
}

/**
 * Build the shared core for a long-lived server mode: one ConfigManager plus one
 * SqlPool. With the mode off the config watcher reconciles live changes into the
 * pool; in single-database mode the watcher is deliberately not started
 * (ADR-0001 — a restart is the only way to change the fixed database), the
 * fixed database is validated, and one startup line names the mode.
 *
 * @param cli CLI-declared mode inputs (`--single-database`); the environment
 *   variable and config sources are read from the process and the loaded config.
 */
export async function buildCore(cli: ModeCliArgs = {}): Promise<ServerCore> {
  const configManager = new ConfigManager();
  const pool = new SqlPool();
  const config = await configManager.loadConfig();
  const mode = resolveMode(cli, process.env, config);

  if (mode.singleDatabase) {
    const fixedDatabase = resolveFixedDatabase(config);
    // stdout is the MCP protocol channel in stdio mode, so logs go to stderr.
    console.error(`single-database mode: fixed database '${fixedDatabase}'`);
    return { configManager, pool, mode };
  }

  configManager.startWatching((newConfig) => {
    try {
      pool.reconcile(newConfig);
    } catch (error) {
      console.error("Auto-reload error: Failed to reconcile SqlPool", error);
    }
  });
  return { configManager, pool, mode };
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
