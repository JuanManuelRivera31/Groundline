// Demo page behaviour:
// - the chat shows a recorded real answer as a labelled example until the first question;
// - each suggestion chip asks its question in the inline chat, bringing the chat into view
//   (smooth, or instant with prefers-reduced-motion) without moving focus to the field.
import type { AskResponseBody } from '@groundline/widget';
import { EXAMPLE_QUESTION, EXAMPLE_RESPONSE } from './example.ts';

interface ChatElement extends HTMLElement {
  ask(question: string): Promise<void>;
  showExample(question: string, body: AskResponseBody): boolean;
}

function isChat(el: Element | null): el is ChatElement {
  return el !== null && typeof (el as Partial<ChatElement>).ask === 'function';
}

/** Scrolls the chat into view only when part of it is hidden (below the sticky nav or the fold). */
export function bringIntoView(chat: HTMLElement, win: Window): void {
  const rect = chat.getBoundingClientRect();
  const nav = win.document.querySelector('.nav')?.getBoundingClientRect().height ?? 0;
  if (rect.top >= nav && rect.bottom <= win.innerHeight) return;
  const reduce = win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  chat.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
}

const wired = new WeakSet<Document>();

export function wireChips(doc: Document): void {
  if (wired.has(doc)) return;
  wired.add(doc);
  doc.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button.chip') : null;
    const question = target?.dataset.question;
    if (!target || !question) return;
    const chat = doc.querySelector('groundline-chat');
    if (!isChat(chat)) return;
    if (doc.defaultView) bringIntoView(chat, doc.defaultView);
    void chat.ask(question);
  });
}

/** Shows the recorded example once the chat element is defined. */
export async function showExample(doc: Document): Promise<boolean> {
  const registry = doc.defaultView?.customElements;
  if (!registry) return false;
  await registry.whenDefined('groundline-chat');
  const chat = doc.querySelector('groundline-chat');
  return isChat(chat) && typeof chat.showExample === 'function' ? chat.showExample(EXAMPLE_QUESTION, EXAMPLE_RESPONSE) : false;
}

wireChips(document);
void showExample(document);
