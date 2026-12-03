import { ConfigManager } from "./config.js";
import { SqlPool } from "./sql-pool.js";

/**
 * Core dependency pair shared by every long-lived server mode. Constructed once
 * per process so auto-reload -> pool reconciliation is wired exactly once and
 * never duplicated across transports or sessions.
 */
export interface ServerCore {
  configManager: ConfigManager;
  pool: SqlPool;
}

/**
 * Build the shared core for a long-lived server mode: one ConfigManager plus one
 * SqlPool with the config watcher already reconciling live changes into the pool.
 */
export function buildCore(): ServerCore {
  const configManager = new ConfigManager();
  const pool = new SqlPool();
  configManager.startWatching((newConfig) => {
    try {
      pool.reconcile(newConfig);
    } catch (error) {
      console.error("Auto-reload error: Failed to reconcile SqlPool", error);
    }
  });
  return { configManager, pool };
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
