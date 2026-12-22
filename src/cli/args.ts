/** Runs what reads the user's input: a mistake there prints its message, without a stack trace, and ends with code 1. */
export function orStop<T>(read: () => T): T {
  try {
    return read();
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}

/** Minimal `--key value` parser with defaults. */
export function parseArgs(argv: string[], defaults: Record<string, string>): Record<string, string> {
  const out = { ...defaults };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) throw new Error(`Unexpected argument ${a}. In PowerShell, the two dashes need quotes: npm run <command> "--" --${Object.keys(defaults)[0]} …`);
    const key = a.slice(2);
    if (!(key in defaults)) throw new Error(`Unknown option --${key}; options: ${Object.keys(defaults).join(", ")}`);
    out[key] = argv[++i] ?? "";
  }
  return out;
}
