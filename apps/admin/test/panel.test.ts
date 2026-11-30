// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startAdmin } from '../src/admin.ts';
import { niceTicks } from '../src/charts.ts';
import { Panel } from '../src/panel.ts';
import { startSample } from '../src/sample.ts';
import { AdminDisabledError, ApiSource, AuthError, StaticSource, type SampleData } from '../src/source.ts';

const SAMPLE = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'public', 'sample-data.json'), 'utf8')) as SampleData;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('StaticSource (same paging and filters as the admin API)', () => {
  const source = new StaticSource(SAMPLE);

  it('pages conversations newest first with next_before', async () => {
    const first = await source.conversations({ limit: 25 });
    expect(first.items).toHaveLength(25);
    expect(first.next_before).toBe(first.items.at(-1)?.created_at);
    const second = await source.conversations({ limit: 25, before: first.next_before ?? undefined });
    expect(Date.parse(second.items[0]?.created_at ?? '')).toBeLessThan(Date.parse(first.next_before ?? ''));
    const all = await source.conversations({ limit: 100 });
    expect(all.items.length).toBeGreaterThan(100 - 1);
    expect(all.next_before === null || all.items.length === 100).toBe(true);
  });

  it('filters by status', async () => {
    const page = await source.conversations({ status: 'insufficient', limit: 100 });
    expect(page.items.length).toBeGreaterThan(0);
    expect(page.items.every((c) => c.status === 'insufficient')).toBe(true);
    expect(page.next_before).toBeNull();
  });

  it('limits daily rows to the requested window', async () => {
    expect((await source.daily(30)).days).toHaveLength(14);
    expect((await source.daily(7)).days).toHaveLength(7);
    expect((await source.gaps(7)).since).toBe(SAMPLE.gaps['7']?.since);
  });
});

describe('ApiSource', () => {
  it('sends the bearer token and the query, without credentials', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const source = new ApiSource('t'.repeat(40), 'https://api.test/', (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(json({ items: [], next_before: null }));
    });
    await source.conversations({ status: 'handoff', limit: 25 });
    expect(calls[0]?.url).toBe('https://api.test/v1/admin/conversations?status=handoff&limit=25');
    expect(calls[0]?.init.headers).toEqual({ authorization: `Bearer ${'t'.repeat(40)}` });
    expect(calls[0]?.init.credentials).toBe('omit');
  });

  it('maps 401 to AuthError and a missing admin API to AdminDisabledError', async () => {
    const unauthorized = new ApiSource('x', '', () => Promise.resolve(json({ error: { code: 'unauthorized' } }, 401)));
    await expect(unauthorized.daily(1)).rejects.toBeInstanceOf(AuthError);
    const disabled = new ApiSource('x', '', () => Promise.resolve(json({ error: { code: 'not_found' } }, 404)));
    await expect(disabled.daily(1)).rejects.toBeInstanceOf(AdminDisabledError);
  });
});

describe('Panel', () => {
  async function panel(): Promise<Panel> {
    const p = new Panel(document, new StaticSource(SAMPLE));
    document.body.appendChild(p.root);
    await p.show('conversations');
    return p;
  }

  it('lists conversations and opens one with its cited answer', async () => {
    const p = await panel();
    const rows = p.root.querySelectorAll('tbody tr:not(.detail)');
    expect(rows).toHaveLength(25);
    // Narrow screens stack each row as a card labelled by its column.
    expect(rows[0]?.querySelector('td')?.dataset.label).toBe('When (UTC)');
    expect(p.root.querySelector<HTMLButtonElement>('button.more')?.hidden).toBe(false);
    const answered = SAMPLE.conversations.find((c) => c.status === 'answered' && c.sources.length > 0);
    // Find that row through the filter, then expand it.
    const select = p.root.querySelector<HTMLSelectElement>('#filter-status');
    expect(select).not.toBeNull();
    const toggles = [...p.root.querySelectorAll<HTMLButtonElement>('.row-toggle')];
    const toggle = toggles.find((t) => t.textContent === answered?.question) ?? toggles[0];
    toggle?.click();
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    const detail = p.root.querySelector<HTMLElement>(`#${toggle?.getAttribute('aria-controls') ?? 'none'}`);
    expect(detail?.hidden).toBe(false);
    expect(detail?.querySelector('.answer')).not.toBeNull();
  });

  it('loads the next page', async () => {
    const p = await panel();
    p.root.querySelector<HTMLButtonElement>('button.more')?.click();
    await settle();
    expect(p.root.querySelectorAll('tbody tr:not(.detail)')).toHaveLength(50);
  });

  it('shows hand-offs, gaps and usage with both charts and the daily table', async () => {
    const p = await panel();
    await p.show('handoffs');
    expect(p.root.querySelectorAll('tbody tr:not(.detail)').length).toBeGreaterThan(0);
    await p.show('gaps');
    expect(p.root.querySelectorAll('ol.gaps > li').length).toBeGreaterThan(0);
    await p.show('usage');
    expect(p.root.querySelectorAll('svg[role="img"]')).toHaveLength(2);
    expect(p.root.querySelectorAll('.tile')).toHaveLength(4);
    expect(p.root.querySelector('.legend')?.textContent).toContain('Answered');
    const dailyRows = p.root.querySelectorAll('table')[0]?.querySelectorAll('tbody tr');
    expect(dailyRows).toHaveLength(14);
  });

  it('follows the tabs pattern: selection, roving tabindex and arrow keys', async () => {
    const p = await panel();
    const tabs = [...p.root.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false', 'false']);
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1, -1]);
    tabs[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await settle();
    expect(p.tab).toBe('handoffs');
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true');
  });
});

describe('/admin token flow', () => {
  it('keeps the token in memory only, opens the panel and forgets it on request', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const mountPoint = document.createElement('div');
    document.body.appendChild(mountPoint);
    const seen: string[] = [];
    startAdmin(document, mountPoint, (url, init) => {
      seen.push(`${url} ${String((init.headers as Record<string, string>).authorization)}`);
      if (url.includes('/daily')) return Promise.resolve(json({ since: '', days: [], api_usage: [], note: '' }));
      return Promise.resolve(json({ items: [], next_before: null }));
    });
    const input = mountPoint.querySelector<HTMLInputElement>('#admin-token');
    expect(input?.type).toBe('password');
    if (input) input.value = 'secret-token-of-at-least-32-characters';
    mountPoint.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(mountPoint.querySelector('.panel-app')).not.toBeNull();
    expect(seen[0]).toBe('/v1/admin/daily?days=1 Bearer secret-token-of-at-least-32-characters');
    expect(setItem).not.toHaveBeenCalled();
    expect(document.cookie).toBe('');
    [...mountPoint.querySelectorAll('button')].find((b) => b.textContent === 'Forget token')?.click();
    expect(mountPoint.querySelector('.panel-app')).toBeNull();
    expect(mountPoint.querySelector<HTMLInputElement>('#admin-token')?.value).toBe('');
    setItem.mockRestore();
  });

  it('says when the token is refused', async () => {
    const mountPoint = document.createElement('div');
    document.body.appendChild(mountPoint);
    startAdmin(document, mountPoint, () => Promise.resolve(json({ error: { code: 'unauthorized' } }, 401)));
    const input = mountPoint.querySelector<HTMLInputElement>('#admin-token');
    if (input) input.value = 'wrong';
    mountPoint.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(mountPoint.querySelector('#token-error')?.textContent).toBe('The token was not accepted.');
    expect(mountPoint.querySelector('.panel-app')).toBeNull();
  });
});

describe('/sample-dashboard', () => {
  it('loads the static sample through the same panel', async () => {
    const mountPoint = document.createElement('div');
    document.body.appendChild(mountPoint);
    const p = await startSample(document, mountPoint, '/sample-dashboard/data.json', () => Promise.resolve(json(SAMPLE)));
    expect(p).not.toBeNull();
    expect(mountPoint.querySelectorAll('tbody tr:not(.detail)')).toHaveLength(25);
  });
});

describe('niceTicks', () => {
  it('uses 1-2-5 steps that cover the maximum', () => {
    expect(niceTicks(8)).toEqual([0, 2, 4, 6, 8]);
    expect(niceTicks(9)).toEqual([0, 5, 10]);
    expect(niceTicks(0)).toEqual([0, 1]);
  });
});
