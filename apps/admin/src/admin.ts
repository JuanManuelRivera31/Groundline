import { Panel } from './panel.ts';
import { AdminDisabledError, ApiSource, AuthError, type Fetcher } from './source.ts';

/**
 * /admin: asks for ADMIN_TOKEN and keeps it only in this closure (tab memory).
 * Nothing is written to storage or cookies; reloading the page forgets it.
 */
export function startAdmin(doc: Document, mountPoint: HTMLElement, fetcher?: Fetcher): void {
  const form = doc.createElement('form');
  form.className = 'token-form';
  form.noValidate = true;
  const label = doc.createElement('label');
  label.htmlFor = 'admin-token';
  label.textContent = 'Admin token';
  const input = doc.createElement('input');
  input.id = 'admin-token';
  input.type = 'password';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.required = true;
  input.setAttribute('aria-describedby', 'token-help token-error');
  const help = doc.createElement('p');
  help.id = 'token-help';
  help.className = 'muted';
  help.textContent = "The token stays in this tab's memory only. Reloading or closing the page forgets it.";
  const error = doc.createElement('p');
  error.id = 'token-error';
  error.className = 'error';
  error.setAttribute('role', 'alert');
  const submit = doc.createElement('button');
  submit.type = 'submit';
  submit.textContent = 'Open the panel';
  const row = doc.createElement('div');
  row.className = 'row';
  row.append(input, submit);
  form.append(label, row, help, error);

  const showForm = (message = ''): void => {
    error.textContent = message;
    mountPoint.replaceChildren(form);
    input.value = '';
    input.focus();
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const token = input.value.trim();
    if (!token) {
      showForm('Enter the admin token.');
      return;
    }
    submit.disabled = true;
    const source = new ApiSource(token, '', fetcher);
    // A cheap call checks the token before the panel opens.
    source
      .daily(1)
      .then(() => {
        const panel = new Panel(doc, source, () => {
          showForm('The token was not accepted. Enter it again.');
        });
        const bar = doc.createElement('div');
        bar.className = 'session';
        const forget = doc.createElement('button');
        forget.type = 'button';
        forget.textContent = 'Forget token';
        forget.addEventListener('click', () => {
          showForm();
        });
        bar.append(forget);
        mountPoint.replaceChildren(bar, panel.root);
        void panel.show('conversations');
      })
      .catch((err: unknown) => {
        if (err instanceof AuthError) showForm('The token was not accepted.');
        else if (err instanceof AdminDisabledError) showForm('The admin API is disabled on this deployment (no ADMIN_TOKEN).');
        else showForm('The admin API could not be reached. Try again in a moment.');
      })
      .finally(() => {
        submit.disabled = false;
      });
  });

  showForm();
}
