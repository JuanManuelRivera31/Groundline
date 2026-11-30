import { PALETTE } from './tokens.ts';

const vars = Object.entries(PALETTE)
  .map(([k, v]) => `--gl-${k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}:${v};`)
  .join('');

/** Shadow-root stylesheet. Injected through adoptedStyleSheets, so a strict style-src CSP does not block it. */
export const WIDGET_CSS = `
:host{${vars}all:initial;display:block;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:var(--gl-ink);-webkit-font-smoothing:antialiased}
:host([hidden]){display:none}
*,*::before,*::after{box-sizing:border-box}
:focus-visible{outline:2px solid var(--gl-focus);outline-offset:2px}
.sr{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
button{font:inherit;cursor:pointer}
button:disabled{cursor:not-allowed;opacity:.6}
.launcher{position:fixed;right:20px;bottom:20px;z-index:2147483000;display:flex;align-items:center;gap:8px;padding:12px 18px;border:0;border-radius:999px;background:var(--gl-accent);color:var(--gl-accent-ink);font-weight:600;box-shadow:0 6px 20px rgba(16,24,32,.22)}
.launcher svg{width:18px;height:18px}
.panel{display:flex;flex-direction:column;background:var(--gl-paper);border:1px solid var(--gl-line);border-radius:14px;overflow:hidden}
:host(:not([inline])) .panel{position:fixed;right:20px;bottom:84px;z-index:2147483000;width:min(400px,calc(100vw - 40px));height:min(640px,calc(100vh - 120px));box-shadow:0 16px 48px rgba(16,24,32,.24)}
:host(:not([inline])) .panel[hidden]{display:none}
:host([inline]) .panel{height:var(--gl-height,600px);box-shadow:0 1px 2px rgba(16,24,32,.06)}
.head{display:flex;align-items:flex-start;gap:12px;padding:14px 16px;border-bottom:1px solid var(--gl-line)}
.head h2{margin:0;font-size:16px;line-height:1.3;font-weight:650}
.head p{margin:2px 0 0;font-size:13px;color:var(--gl-muted)}
.head .close{margin-left:auto;border:0;background:transparent;color:var(--gl-ink);width:32px;height:32px;border-radius:8px;font-size:20px;line-height:1}
.head .close:hover{background:var(--gl-surface)}
.log{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:14px;overscroll-behavior:contain}
.empty{margin:auto 0;color:var(--gl-muted);font-size:14px;text-align:center}
.q{align-self:flex-end;max-width:85%;margin:0;padding:9px 13px;border-radius:12px 12px 2px 12px;background:var(--gl-accent-soft);white-space:pre-wrap;overflow-wrap:anywhere}
.turn{align-self:stretch;padding:12px 14px;border-radius:2px 12px 12px 12px;background:var(--gl-surface);overflow-wrap:anywhere}
.turn>:first-child{margin-top:0}
.turn>:last-child{margin-bottom:0}
.label{display:inline-block;margin:0 0 8px;padding:2px 9px;border-radius:999px;font-size:12.5px;font-weight:650;letter-spacing:.01em}
.t-idk .label{color:var(--gl-idk-ink);background:var(--gl-idk-bg)}
.t-handoff .label{color:var(--gl-handoff-ink);background:var(--gl-handoff-bg)}
.t-declined .label{color:var(--gl-declined-ink);background:var(--gl-declined-bg)}
.t-busy .label,.t-limited .label{color:var(--gl-busy-ink);background:var(--gl-busy-bg)}
.t-blocked .label{color:var(--gl-blocked-ink);background:var(--gl-blocked-bg)}
.body p{margin:0 0 8px}
.body ol,.body ul{margin:0 0 8px;padding-left:22px}
.body li{margin:2px 0}
.body pre{margin:0 0 8px;padding:10px 12px;border-radius:8px;background:var(--gl-code-bg);overflow-x:auto;font-size:13px;line-height:1.45}
.body code{font:13px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--gl-code-bg);padding:1px 4px;border-radius:4px}
.body pre code{padding:0;background:none}
a{color:var(--gl-accent);text-underline-offset:2px}
a.cite{font-size:12.5px;font-weight:650;text-decoration:none;padding:0 1px;vertical-align:1px}
a.cite:hover{text-decoration:underline}
.refs{margin-top:10px;padding-top:10px;border-top:1px solid var(--gl-line)}
.refs h3{margin:0 0 6px;font-size:12.5px;font-weight:650;letter-spacing:.04em;text-transform:uppercase;color:var(--gl-muted)}
.refs ol,.refs ul{margin:0;padding:0;list-style:none}
.refs li{position:relative;margin:0 0 6px;font-size:14px;line-height:1.4}
.refs .host{display:block;font-size:12.5px;color:var(--gl-muted)}
.tip{display:none;position:absolute;left:0;right:0;bottom:calc(100% + 6px);z-index:2;max-height:220px;overflow:auto;padding:10px 12px;border-radius:8px;background:var(--gl-ink);color:var(--gl-paper);font-size:13px;line-height:1.45;white-space:pre-wrap;box-shadow:0 8px 24px rgba(16,24,32,.25)}
.tip p{margin:0 0 6px}
.tip p:last-child{margin:0}
.tip .tip-h{font-weight:650}
.refs li:hover .tip,.refs li:focus-within .tip{display:block}
.refs.tips-off li .tip{display:none}
.human{margin-top:12px;display:flex;flex-direction:column;align-items:flex-start;gap:8px}
.human button{padding:8px 14px;border-radius:8px;border:1px solid var(--gl-accent);background:var(--gl-paper);color:var(--gl-accent);font-weight:600}
.human button:hover:not(:disabled){background:var(--gl-accent-soft)}
.human p{margin:0;font-size:14px}
.loading{color:var(--gl-muted);font-size:14px;display:flex;align-items:center;gap:8px}
.dots{display:inline-flex;gap:3px}
.dots i{width:6px;height:6px;border-radius:50%;background:var(--gl-muted);animation:gl-b 1.2s infinite ease-in-out}
.dots i:nth-child(2){animation-delay:.15s}
.dots i:nth-child(3){animation-delay:.3s}
@keyframes gl-b{0%,80%,100%{opacity:.25}40%{opacity:1}}
form{display:flex;flex-direction:column;gap:6px;padding:12px 16px 10px;border-top:1px solid var(--gl-line)}
form label{font-size:13px;font-weight:600}
.row{display:flex;gap:8px;align-items:flex-end}
textarea{flex:1;min-height:44px;max-height:140px;resize:vertical;padding:10px 12px;border:1px solid var(--gl-control);border-radius:10px;font:inherit;color:var(--gl-ink);background:var(--gl-paper)}
.send{min-height:44px;padding:0 16px;border:0;border-radius:10px;background:var(--gl-accent);color:var(--gl-accent-ink);font-weight:600}
.meta{display:flex;justify-content:space-between;gap:8px;font-size:12.5px;color:var(--gl-muted)}
.meta .over{color:var(--gl-busy-ink);font-weight:600}
.notice{margin:0;padding:8px 16px 12px;font-size:12.5px;color:var(--gl-muted)}
@media (max-width:480px){
:host(:not([inline])) .panel{right:0;bottom:0;left:0;top:0;width:100%;height:100%;border-radius:0;border:0}
.launcher{right:14px;bottom:14px}
}
@media (prefers-reduced-motion:reduce){.dots i{animation:none;opacity:.7}}
`;
