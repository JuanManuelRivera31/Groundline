import { mount } from './index.ts';

// Bundle entry for widget.js. currentScript is only set while the script runs.
const script = document.currentScript instanceof HTMLScriptElement ? document.currentScript : null;
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => mount(document, script), { once: true });
} else {
  mount(document, script);
}
