// Pure helpers for scripts/with-db.ts (unit-tested in scripts/test).

export interface WithDbPlan {
  readonly envName: string;
  /** Node entry file of the package script, relative to the repo root. */
  readonly file: string;
  readonly args: readonly string[];
}

const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;

/**
 * Parses `<ENV_NAME> <package-script> [args...]`. Only package scripts of the form
 * `node <file>` are supported: they run directly with the current Node, with no
 * shell, so arguments with spaces (search:debug questions) pass through intact.
 */
export function planWithDb(argv: readonly string[], scripts: Readonly<Record<string, string>>): WithDbPlan {
  const [envName, script, ...args] = argv;
  if (!envName || !script) throw new Error('Usage: node scripts/with-db.ts <ENV_NAME> <package-script> [args...]');
  if (!ENV_NAME.test(envName)) throw new Error(`Not an environment variable name: ${envName}`);
  const command = scripts[script];
  if (command === undefined) throw new Error(`No package script named "${script}".`);
  const match = /^node (\S+\.ts)$/.exec(command.trim());
  if (!match?.[1]) throw new Error(`"${script}" is not a "node <file>.ts" script.`);
  return { envName, file: match[1], args };
}

/** The child environment: DATABASE_URL taken from envName, nothing else changed. */
export function childEnv(env: Readonly<Record<string, string | undefined>>, envName: string): Record<string, string | undefined> {
  const url = env[envName]?.trim();
  if (!url) throw new Error(`${envName} is not set (put it in .env).`);
  return { ...env, DATABASE_URL: url };
}
