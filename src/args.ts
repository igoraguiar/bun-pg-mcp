import { parseArgs } from "util";

export type Mode = "stdio" | "cli" | "http" | "rest";

export type MainArgs = {
  mode: Mode;
  httpHost: string;
  httpPort: string;
  restHost: string;
  restPort: string;
  apiToken?: string;
  version: boolean;
  /** `--single-database` — declares single-database mode from the CLI. */
  singleDatabase: boolean;
  /**
   * `--database-url <url>` — runtime fixed database. Implies single-database
   * mode and wins over every other declaration; runtime-only, never persisted.
   */
  databaseUrl?: string;
  help: boolean;
  helpTool?: string;
};

/**
 * Parse top-level CLI arguments for pg-mcp.
 * Mode, the http/rest host+port and api-token flags, version, single-database,
 * database-url and help are parsed here. All other flags are left for the
 * CLI-specific parser.
 */
export function parseMainArgs(argv: string[]): MainArgs {
  const knownFlags = new Set([
    '--mode',
    '--http-host',
    '--http-port',
    '--rest-host',
    '--rest-port',
    '--api-token',
    '--version',
    '--single-database',
    '--database-url',
  ]);
  // Boolean flags take no value, so the next argv entry must not be consumed
  // as one — a stray non-flag entry after them would otherwise be pulled into
  // the parse and rejected as an unexpected positional.
  const booleanFlags = new Set(['--version', '--single-database']);
  const filtered: string[] = [];
  let help = false;
  let helpTool: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      const next = argv[i + 1];
      if (next && !next.startsWith('-')) {
        helpTool = next;
        i++;
      } else {
        help = true;
      }
      continue;
    }
    if (arg && knownFlags.has(arg)) {
      filtered.push(arg);
      if (!booleanFlags.has(arg) && i + 1 < argv.length) {
        const next = argv[i + 1];
        if (next && !next.startsWith('--')) {
          filtered.push(next);
          i++;
        }
      }
    }
  }
  const { values } = parseArgs({
    args: filtered,
    options: {
      mode: {
        type: "string",
        default: "stdio",
      },
      "http-host": {
        type: "string",
        default: "0.0.0.0",
      },
      "http-port": {
        type: "string",
        default: "3838",
      },
      "rest-host": {
        type: "string",
        default: "",
      },
      "rest-port": {
        type: "string",
        default: "3839",
      },
      "api-token": {
        type: "string",
      },
      version: {
        type: "boolean",
        default: false,
      },
      "single-database": {
        type: "boolean",
        default: false,
      },
      "database-url": {
        type: "string",
      },
    },
    strict: false,
    allowPositionals: false,
  });

  const mode = (values.mode as string) as Mode;
  const restHost = String(values["rest-host"] ?? "");
  const apiToken = values["api-token"] as string | undefined;
  return {
    mode,
    httpHost: String(values["http-host"] ?? "0.0.0.0"),
    httpPort: String(values["http-port"] ?? "3838"),
    restHost,
    restPort: String(values["rest-port"] ?? "3839"),
    apiToken: apiToken || undefined,
    version: Boolean(values.version),
    singleDatabase: Boolean(values["single-database"]),
    databaseUrl: (values["database-url"] as string | undefined) || undefined,
    help,
    helpTool,
  };
}
