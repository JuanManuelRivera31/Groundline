// `pnpm smoke:api <command> --url <base>`: manual checks against a deployed (or local) demo API.
// Prints one line per request: label, HTTP status, API status, end-to-end latency,
// cf-placement and cf-ray. ADMIN_TOKEN is read from .env, never from the command line,
// and is never printed. Every /v1/ask counts against the per-IP limit (15 per UTC day).
//
//   checks                                   health, foreign Origin (403), 501 characters (400),
//                                            admin without / with a bad token (401), admin views (200)
//   probe [--path /v1/health] [--repeat 5] [--admin]
//   ask --questions <file.json> [--gap-ms 75000] [--out <file.jsonl>]
//                                            file: [{"label": "...", "question": "..."}, ...]
//   burst --question "<q>" [--count 4]       back-to-back questions (the 4th in a minute gets 429)
//   handoff --conversation <id>
//   cached                                   ADR-0017: asks only the chips the cache lookup reports as cached,
//                                            22 s apart; PASS when each returns cached: true and the
//                                            Gemini call count (api_usage) does not move
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { verifyCached } from './lib/cache-warm.ts';

const root = join(import.meta.dirname, '..');
const envFile = join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const { values, positionals } = parseArgs({
  allowPositionals: true,
  strict: true,
  options: {
    url: { type: 'string' },
    path: { type: 'string', default: '/v1/health' },
    repeat: { type: 'string', default: '5' },
    admin: { type: 'boolean', default: false },
    questions: { type: 'string' },
    question: { type: 'string' },
    count: { type: 'string', default: '4' },
    'gap-ms': { type: 'string', default: '75000' },
    conversation: { type: 'string' },
    out: { type: 'string' },
  },
});

const command = positionals[0];
const base = values.url?.replace(/\/+$/, '');
if (!command || !base) {
  console.log('Usage: pnpm smoke:api <checks|probe|ask|burst|handoff|cached> --url <base> [options] (see scripts/smoke-api.ts)');
  process.exit(1);
}
const adminToken = process.env.ADMIN_TOKEN?.trim() ?? '';

interface Sample {
  readonly label: string;
  readonly at: string;
  readonly http: number;
  readonly apiStatus: string;
  readonly ms: number;
  readonly placement: string | null;
  readonly ray: string | null;
  readonly retryAfter: string | null;
  readonly body: unknown;
}

async function call(label: string, path: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}): Promise<Sample> {
  const started = performance.now();
  const at = new Date().toISOString();
  const res = await fetch(`${base ?? ''}${path}`, { ...init, headers: { 'user-agent': 'groundline-smoke/1.0', ...init.headers } });
  const text = await res.text();
  const ms = Math.round(performance.now() - started);
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // keep the text (e.g. a Cloudflare error page)
  }
  const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const error = record.error as { code?: string } | undefined;
  const apiStatus = typeof record.status === 'string' ? record.status : (error?.code ?? (typeof body === 'string' ? body.slice(0, 40).replace(/\s+/g, ' ') : '-'));
  const sample: Sample = {
    label,
    at,
    http: res.status,
    apiStatus,
    ms,
    placement: res.headers.get('cf-placement'),
    ray: res.headers.get('cf-ray'),
    retryAfter: res.headers.get('retry-after'),
    body,
  };
  const extra = sample.retryAfter ? `  retry-after=${sample.retryAfter}` : '';
  const sources = Array.isArray(record.sources) ? `  sources=${record.sources.length}` : '';
  console.log(`${label.padEnd(28)} ${String(res.status).padEnd(4)} ${apiStatus.padEnd(14)} ${String(ms).padStart(6)} ms  placement=${sample.placement ?? '-'}  ray=${sample.ray ?? '-'}${sources}${extra}`);
  if (values.out) appendFileSync(values.out, `${JSON.stringify(sample)}\n`, 'utf8');
  return sample;
}

const ask = (label: string, question: string, headers: Record<string, string> = {}): Promise<Sample> =>
  call(label, '/v1/ask', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ question }) });
const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

function requireAdminToken(): string {
  if (adminToken.length < 32) throw new Error('ADMIN_TOKEN (at least 32 characters) is missing in .env.');
  return adminToken;
}

async function main(): Promise<void> {
  switch (command) {
    case 'checks': {
      const token = requireAdminToken();
      await call('health', '/v1/health');
      await ask('foreign origin', 'How do I add a goal?', { origin: 'https://evil.example' });
      await ask('501 characters', 'a'.repeat(501));
      await call('admin without token', '/v1/admin/conversations');
      await call('admin bad token', '/v1/admin/conversations', { headers: bearer('x'.repeat(40)) });
      await call('admin conversations', '/v1/admin/conversations?limit=20', { headers: bearer(token) });
      await call('admin handoffs', '/v1/admin/handoffs', { headers: bearer(token) });
      await call('admin gaps', '/v1/admin/gaps?days=30', { headers: bearer(token) });
      await call('admin daily', '/v1/admin/daily?days=7', { headers: bearer(token) });
      return;
    }
    case 'probe': {
      const repeat = Number(values.repeat);
      const headers = values.admin ? bearer(requireAdminToken()) : {};
      for (let i = 1; i <= repeat; i++) await call(`${values.path} #${i}`, values.path, { headers });
      return;
    }
    case 'ask': {
      if (!values.questions) throw new Error('--questions <file.json> is required.');
      const list = JSON.parse(readFileSync(values.questions, 'utf8')) as { label: string; question: string }[];
      const gap = Number(values['gap-ms']);
      for (const [i, q] of list.entries()) {
        if (i > 0) await sleep(gap);
        await ask(q.label, q.question);
      }
      return;
    }
    case 'burst': {
      if (!values.question) throw new Error('--question is required.');
      const count = Number(values.count);
      for (let i = 1; i <= count; i++) await ask(`burst #${i}`, values.question);
      return;
    }
    case 'handoff': {
      if (!values.conversation) throw new Error('--conversation <id> is required.');
      await call('handoff', '/v1/handoff', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conversation_id: values.conversation, note: 'Smoke test: please ignore.' }),
      });
      await call('handoff again (idempotent)', '/v1/handoff', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conversation_id: values.conversation }),
      });
      return;
    }
    case 'cached': {
      const report = await verifyCached({
        base: base ?? '',
        adminToken: requireAdminToken(),
        fetch: (url, init = {}) => fetch(url, { ...init, headers: { 'user-agent': 'groundline-smoke/1.0', ...(init.headers as Record<string, string> | undefined) } }),
        sleep: (ms) => sleep(ms),
        log: (line) => {
          console.log(line);
        },
        now: () => Date.now(),
      });
      if (values.out) appendFileSync(values.out, `${JSON.stringify({ command: 'cached', at: new Date().toISOString(), ...report })}\n`, 'utf8');
      if (!report.passed) process.exitCode = 1;
      return;
    }
    default:
      throw new Error(`Unknown command: ${command}`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
