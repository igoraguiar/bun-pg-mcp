import { handlers } from "./handlers.js";
import { ConfigManager } from "./config.js";
import { SqlPool } from "./sql-pool.js";
import { invokeTool } from "./invoke.js";

function coerceValue(value: string): any {
	if (value === "true") return true;
	if (value === "false") return false;
	if (value === "null") return null;
	if (/^-?\d+$/.test(value)) return Number(value);
	if (/^-?\d+\.\d+$/.test(value)) return Number(value);
	return value;
}

export function parseCliArgs(argv: string[]) {
	const args: Record<string, any> = {};
	let tool: string | null = null;
	let help = false;
	let helpTool: string | undefined;
	let verbose = false;
	let format = "json";
	let database: string | undefined;

	for (let i = 0; i < argv.length; i++) {
		const token = argv[i];
		if (!token) continue;
		if (token === "--mode" || token === "-m") {
			i++;
			continue;
		}
		if (token === "--tool" || token === "-t") {
			tool = argv[i + 1] ?? null;
			i++;
			continue;
		}
		if (token === "--help" || token === "-h") {
			const next = argv[i + 1];
			if (next && !next.startsWith("--")) {
				helpTool = next;
				i++;
			} else {
				help = true;
			}
			continue;
		}
		if (token === "--verbose" || token === "-v") {
			verbose = true;
			continue;
		}
		if (token === "--database" || token === "-d") {
			database = argv[i + 1];
			i++;
			continue;
		}
		if (token === "--format" || token === "-f") {
			format = argv[i + 1] ?? "json";
			i++;
			continue;
		}
		if (token.startsWith("--")) {
			const key = token.slice(2);
			const next = argv[i + 1];
			if (next && !next.startsWith("--")) {
				const val = coerceValue(next);
				if (key in args) {
					if (!Array.isArray(args[key])) {
						args[key] = [args[key]];
					}
					args[key].push(val);
				} else {
					args[key] = val;
				}
				i++;
			} else {
				args[key] = true;
			}
		}
	}

	if (database) {
		args.database = database;
	}
	return { tool, args, help, helpTool, verbose, format };
}

export function listTools() {
	return handlers.map((h) => ({ name: h.name, description: h.description }));
}

export function getToolSchema(toolName: string) {
	const h = handlers.find((h) => h.name === toolName);
	return h?.schema ?? null;
}

/**
 * Print CLI help as JSON to stdout: usage, supported flags, and available tools.
 */
export function printHelp() {
	const tools = handlers.map(h => ({
		name: h.name,
		description: h.description,
		args: Object.keys(h.schema),
	}));
	const flags = [
		{ flag: "--tool, -t <name>", description: "Tool to execute (required unless --help or --skill is given)" },
		{ flag: "--database, -d <name>", description: "Target database; required when multiple databases are configured" },
		{ flag: "--format, -f <format>", description: "Output format; only 'json' is supported" },
		{ flag: "--verbose, -v", description: "Print debug info to stderr" },
		{ flag: "--help, -h [tool]", description: "Print this help, or help for a specific tool" },
		{ flag: "--skill", description: "Print an AI agent skill (SKILL.md) documenting this CLI to stdout" },
	];
	console.log(JSON.stringify({
		usage: "pg-mcp --mode cli --tool <name> [--key value...]",
		flags,
		tools,
	}, null, 2));
}

export function printToolHelp(toolName: string) {
	const h = handlers.find((h) => h.name === toolName);
	if (!h) {
		console.error(`Tool ${toolName} not found`);
		return;
	}
	const args = Object.keys(h.schema).map(k => ({ name: k }));
	console.log(JSON.stringify({
		tool: h.name,
		description: h.description,
		args,
		resultFormat: {
			type: "object",
			properties: {
				tool: "string",
				durationMs: "number",
				timestamp: "string",
				result: "any",
				error: "string?"
			}
		}
	}, null, 2));
}

/**
 * Run a single tool from the CLI and return its canonical JSON envelope.
 *
 * The CLI constructs a fresh dependency pair per invocation (one-shot process),
 * then delegates all validation / timing / envelope work to the shared
 * {@link invokeTool} core so every transport executes tools identically.
 */
export async function runTool(
	toolName: string,
	args: Record<string, unknown>,
	_verbose = false,
) {
	const configManager = new ConfigManager();
	const pool = new SqlPool();
	return invokeTool(toolName, args, { configManager, pool });
}
