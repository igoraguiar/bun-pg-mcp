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
  help: boolean;
  helpTool?: string;
};

/**
 * Parse top-level CLI arguments for pg-mcp.
 * Only mode, http-host, http-port, version and help are parsed here.
 * All other flags are left for the CLI-specific parser.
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
  ]);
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
      if (arg !== '--version' && i + 1 < argv.length) {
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
    help,
    helpTool,
  };
}
