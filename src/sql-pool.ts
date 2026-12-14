// SqlPool class for managing Bun SQL clients
import { SQL } from "bun";
import type { Config } from "./config";
import {
  resolvePool,
  stripPoolQueryParams,
  validatePoolConfiguration,
  type PoolInputs,
  type PoolOptions,
} from "./pool-config";

interface PoolEntry {
  client: SQL;
  lastUsed: number;
}

export class SqlPool {
  private reaperInterval: NodeJS.Timeout | null = null;
  private ttl: number;

  /**
   * @param ttlMs Time To Live for idle connections in milliseconds (default: 60000)
   */
  constructor(ttlMs: number = 60000) {
    this.ttl = ttlMs;
  }

  setTTL(ttlMs: number): void {
    this.ttl = ttlMs;
  }

  startIdleReaper(intervalMs: number = 30000): void {
    if (this.reaperInterval) return;
    this.reaperInterval = setInterval(() => {
      const now = Date.now();
      for (const db in this.pool) {
        const entry = this.pool[db];
        if (entry && now - entry.lastUsed > this.ttl) {
          this.evict(db);
        }
      }
    }, intervalMs);
  }

  stopIdleReaper(): void {
    if (this.reaperInterval) {
      clearInterval(this.reaperInterval);
      this.reaperInterval = null;
    }
  }
  private pool: Record<string, PoolEntry> = {};

  /**
   * Return the pooled client for a connection URL, creating it on first use.
   *
   * `poolOptions` are already resolved by the caller (see `resolvePool`) and are
   * applied **only when the client is created**: a client already in the cache
   * keeps the options it was built with, so changing a pool setting never closes
   * a connection out from under a query in flight — pool changes take effect on
   * restart (ADR-0002).
   *
   * @param database Connection URL; also the cache key.
   * @param poolOptions Effective pool options for this database.
   */
  get(database: string, poolOptions: PoolOptions = {}): SQL {
    const now = Date.now();
    if (this.pool[database]) {
      this.pool[database].lastUsed = now;
      return this.pool[database].client;
    }
    // The single point where pg-mcp's configuration becomes Bun's configuration.
    // Pool query parameters are stripped so Bun cannot re-arbitrate precedence
    // against the options pg-mcp already resolved (ADR-0002).
    const client = new SQL({ url: stripPoolQueryParams(database), ...poolOptions });
    this.pool[database] = { client, lastUsed: now };
    return client;
  }

  /** Whether a client for this connection URL is currently cached. */
  hasClient(database: string): boolean {
    return database in this.pool;
  }

  evict(database: string): void {
    const entry = this.pool[database];
    if (entry) {
      entry.client.end();
      delete this.pool[database];
    }
  }
  /**
   * Bring the pool in line with a freshly loaded config: evict clients whose
   * database is gone and create clients for new ones.
   *
   * A database whose *pool settings* changed but whose URL is unchanged keeps its
   * existing client — reconciling deliberately never rebuilds a client that may
   * have queries in flight.
   */
  reconcile(
    newConfig: Config,
    inputs: PoolInputs = { env: process.env },
  ): void {
    // Validate every entry (including same-URL agreement) before mutating the
    // pool, so a bad reload never partially reconciles.
    validatePoolConfiguration(newConfig, inputs);
    const entries = Object.values(newConfig.databases || {});
    const currentDatabases = Object.keys(this.pool);
    const newUrls = entries.map((db) => db.url);
    // Evict databases not in newConfig
    for (const db of currentDatabases) {
      if (!newUrls.includes(db)) {
        this.evict(db);
      }
    }
    // Add new databases, resolving each entry's pool options. When two entries
    // share a URL the first one to arrive creates the client and the rest are
    // no-ops, preserving the one-client-per-URL invariant.
    for (const entry of entries) {
      if (!this.pool[entry.url]) {
        this.get(entry.url, resolvePool(entry, inputs).options);
      }
    }
  }

  closeAll(): void {
    for (const db in this.pool) {
      this.evict(db);
    }
    this.pool = {};
  }
}
