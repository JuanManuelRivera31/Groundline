// `pnpm wrangler <args...>`: runs apps/api's wrangler with CLOUDFLARE_API_TOKEN and
// CLOUDFLARE_ACCOUNT_ID from .env in its environment (no `wrangler login`). Output is
// scrubbed line by line: those values and e-mail addresses never reach the terminal.
// Non-interactive: stdin is closed, so a prompt fails instead of waiting.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { CLOUDFLARE_VARS, scrubOutput, wranglerEnv } from './lib/wrangler-env.ts';

const root = join(import.meta.dirname, '..');
const apiDir = join(root, 'apps', 'api');
const envFile = join(root, '.env');

/** Spawns wrangler in apps/api with the Cloudflare credentials; resolves with its exit code. */
export function runWrangler(
  args: readonly string[],
  options: { input?: string; quiet?: boolean; scrub?: readonly string[] } = {},
): Promise<{ code: number; output: string }> {
  const dotenv = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
  const env = wranglerEnv(process.env, dotenv);
  const secrets = [...CLOUDFLARE_VARS.map((name) => env[name] ?? ''), ...(options.scrub ?? [])];
  const bin = join(createRequire(join(apiDir, 'package.json')).resolve('wrangler/package.json'), '..', 'bin', 'wrangler.js');
  const child = spawn(process.execPath, [bin, ...args], { cwd: apiDir, env, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.end(options.input ?? '');

  let output = '';
  const pipeLines = (stream: NodeJS.ReadableStream, write: (s: string) => void): void => {
    let pending = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk: string) => {
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        const clean = scrubOutput(line, secrets);
        output += `${clean}\n`;
        if (!options.quiet) write(`${clean}\n`);
      }
    });
    stream.on('end', () => {
      if (pending !== '') {
        const clean = scrubOutput(pending, secrets);
        output += clean;
        if (!options.quiet) write(clean);
      }
    });
  };
  pipeLines(child.stdout, (s) => process.stdout.write(s));
  pipeLines(child.stderr, (s) => process.stderr.write(s));
  return new Promise((resolve) => {
    child.on('close', (code) => {
      resolve({ code: code ?? 1, output });
    });
  });
}

if (import.meta.main) {
  runWrangler(process.argv.slice(2))
    .then(({ code }) => process.exit(code))
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    });
}
