import { SQL } from "bun";

/**
 * Counting the server's backends is how a test proves pg-mcp configured Bun's
 * pool rather than merely storing its own numbers. Two rules make the count
 * trustworthy:
 *
 * - the sampling connection must not count itself, so it carries a known
 *   `application_name` that the count query excludes;
 * - the sampler must run *concurrently* with the work, because Bun starts a
 *   pooled query only once it is awaited — sampling before launching the queries
 *   would always read an idle server.
 */

/** `application_name` the sampling connection uses, so it is excluded from counts. */
export const OBSERVER_APP = "pg-mcp-test-observer";

const COUNT_CLIENT_BACKENDS =
  "SELECT count(*)::int AS n FROM pg_stat_activity " +
  `WHERE backend_type = 'client backend' AND COALESCE(application_name, '') <> '${OBSERVER_APP}'`;

/**
 * Open the sampling connection: one dedicated backend, tagged so the count query
 * ignores it. Callers must `end()` it when done.
 */
export function openBackendObserver(connectionString: string): SQL {
  return new SQL({
    url: `${connectionString}?application_name=${OBSERVER_APP}`,
    max: 1,
  });
}

/** Current number of server backends, excluding the sampling connection itself. */
export async function countClientBackends(observer: SQL): Promise<number> {
  const rows = await observer.unsafe(COUNT_CLIENT_BACKENDS);
  return (rows[0] as { n: number })?.n ?? 0;
}

/** Outcome of {@linkcode peakBackendsWhile}. */
export interface BackendPeak<T = void> {
  /** Most server backends open at any sample, excluding the sampler's own. */
  peak: number;
  /** Wall-clock milliseconds `work` took. */
  elapsedMs: number;
  /** Whatever `work` resolved to. */
  result: T;
}

/**
 * Run `work` while sampling how many server backends it holds open, excluding the
 * sampling connection itself. The sampler is stopped even when `work` throws, so
 * a failing test cannot leave it polling the server.
 */
export async function peakBackendsWhile<T>(
  observer: SQL,
  work: () => Promise<T>,
): Promise<BackendPeak<T>> {
  let peak = 0;
  let stopped = false;
  const sampler = (async () => {
    while (!stopped) {
      peak = Math.max(peak, await countClientBackends(observer));
      await Bun.sleep(50);
    }
  })();
  const started = Date.now();
  try {
    const result = await work();
    return { peak, elapsedMs: Date.now() - started, result };
  } finally {
    stopped = true;
    await sampler;
  }
}