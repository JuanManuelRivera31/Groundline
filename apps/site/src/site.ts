// Demo page behaviour: each suggestion chip asks its question in the inline chat.
interface ChatElement extends HTMLElement {
  ask(question: string): Promise<void>;
}

function isChat(el: Element | null): el is ChatElement {
  return el !== null && typeof (el as Partial<ChatElement>).ask === 'function';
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
    const reduce = doc.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches ?? false;
    chat.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'nearest' });
    void chat.ask(question);
  });
}

wireChips(document);
