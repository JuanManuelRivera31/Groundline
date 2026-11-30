import { Panel } from './panel.ts';
import { loadSample, type Fetcher } from './source.ts';

/** /sample-dashboard: the admin panel over the static sample dataset. */
export async function startSample(doc: Document, mountPoint: HTMLElement, url: string, fetcher?: Fetcher): Promise<Panel | null> {
  try {
    const source = await loadSample(url, fetcher);
    const panel = new Panel(doc, source);
    mountPoint.replaceChildren(panel.root);
    await panel.show('conversations');
    return panel;
  } catch {
    const p = doc.createElement('p');
    p.className = 'error';
    p.setAttribute('role', 'alert');
    p.textContent = 'The sample data could not be loaded.';
    mountPoint.replaceChildren(p);
    return null;
  }
}
