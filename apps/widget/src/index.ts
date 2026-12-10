import { defineGroundlineChat, GroundlineChat, TAG } from './widget.ts';

export { GroundlineChat, TAG, defineGroundlineChat };
export { askApi, parseAskResponse, requestHandoff } from './client.ts';
export { EXAMPLE_LABEL, viewFor } from './view.ts';
export type { AskResponseBody } from './types.ts';

const FORWARDED = ['data-title', 'data-demo', 'data-support-url'] as const;

/**
 * What `<script src=".../widget.js" data-api="...">` does: registers the element,
 * gives every <groundline-chat> on the page the API base, and adds a floating
 * one when the page has none.
 */
export function mount(doc: Document, script: HTMLScriptElement | null): GroundlineChat[] {
  defineGroundlineChat(doc.defaultView?.customElements ?? customElements);
  let api = script?.dataset.api;
  if (!api && script?.src) {
    try {
      api = new URL(script.src, doc.baseURI).origin;
    } catch {
      api = undefined;
    }
  }
  const existing = [...doc.querySelectorAll<GroundlineChat>(TAG)];
  if (existing.length > 0) {
    for (const chat of existing) if (api && !chat.hasAttribute('data-api')) chat.setAttribute('data-api', api);
    return existing;
  }
  const chat = doc.createElement(TAG);
  if (!(chat instanceof GroundlineChat)) throw new Error(`${TAG} is registered by another script.`);
  if (api) chat.setAttribute('data-api', api);
  for (const name of FORWARDED) {
    const value = script?.getAttribute(name);
    if (value !== null && value !== undefined) chat.setAttribute(name, value);
  }
  doc.body.appendChild(chat);
  return [chat];
}
