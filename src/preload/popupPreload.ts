import { ipcRenderer } from 'electron';

interface CardContent {
  id: number;
  title: string;
  lines: string[];
  avatar?: string;
  sender?: { name: string; text: string; picture?: string };
  preview?: string;
  still: boolean;
}

const LEAVES_IN_MS = 160;
/** Left free above and below the cards. */
const SCREEN_MARGIN = 16;

const STYLE = `
  :root {
    color-scheme: light dark;
    --card: #fbfbfd; --edge: rgba(0, 0, 0, 0.1); --label: rgba(0, 0, 0, 0.87);
    --label-2: rgba(50, 50, 57, 0.8); --press: #f0f0f3; --fill: rgba(118, 118, 128, 0.2);
    --accent: #007aff; --shadow: 0 6px 18px rgba(0, 0, 0, 0.18), 0 1px 3px rgba(0, 0, 0, 0.1);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --card: #2c2c2f; --edge: rgba(255, 255, 255, 0.13); --label: rgba(255, 255, 255, 0.92);
      --label-2: rgba(235, 235, 245, 0.72); --press: #38383c; --fill: rgba(118, 118, 128, 0.4);
      --accent: #0a84ff; --shadow: 0 6px 18px rgba(0, 0, 0, 0.42), 0 1px 3px rgba(0, 0, 0, 0.3);
    }
  }
  * { box-sizing: border-box; margin: 0; }
  html, body { background: transparent; overflow: hidden; user-select: none; cursor: default; }
  body { font: 13px/1.4 'Segoe UI Variable Text', 'Segoe UI', sans-serif; color: var(--label); }
  #cards { display: flex; flex-direction: column; gap: 10px; padding: 12px 12px 14px; }
  .card { position: relative; border-radius: 16px; background: var(--card); border: 1px solid var(--edge);
    box-shadow: var(--shadow); animation: come 240ms cubic-bezier(0.2, 0.9, 0.3, 1); }
  .card.leaving { opacity: 0; transform: translateX(14px); transition: opacity ${LEAVES_IN_MS}ms ease-in, transform ${LEAVES_IN_MS}ms ease-in; }
  .still, .still.leaving { animation: none; transition: none; transform: none; }
  @media (prefers-reduced-motion: reduce) { .card, .card.leaving { animation: none; transition: none; transform: none; } }
  @keyframes come { from { opacity: 0; transform: translateX(22px); } }
  .open { display: grid; grid-template-columns: 44px 1fr; gap: 0 12px; width: 100%; padding: 12px 14px;
    border: 0; border-radius: 15px; background: none; color: inherit; font: inherit; text-align: left; }
  .open:active { background: var(--press); }
  .avatar { width: 44px; height: 44px; border-radius: 50%; object-fit: cover; }
  .words { min-width: 0; align-self: center; }
  .title { padding-right: 22px; font-weight: 600; font-size: 13.5px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .line { overflow: hidden; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; }
  .line + .line, .line.only { color: var(--label-2); -webkit-line-clamp: 2; }
  .preview, .sender { grid-column: 1 / -1; width: 100%; margin-top: 10px; border-radius: 8px; border: 1px solid var(--edge); overflow: hidden; }
  .preview { display: block; }
  /* Looks like Zalo's own pop-up, which is shown as a picture in the same place. */
  .sender { position: relative; display: flex; align-items: center; gap: 12px; min-height: 80px;
    padding: 12px 14px 12px 16px; background: #fff; color: #081c36; }
  .sender::before { content: ''; position: absolute; inset: 0 auto 0 0; width: 4px; background: #3cc46c; }
  .sender-picture { flex: none; width: 48px; height: 48px; border-radius: 50%; object-fit: cover; }
  .sender-name { font-weight: 600; font-size: 14.5px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .sender-text { margin-top: 1px; color: #5a6981; overflow: hidden; overflow-wrap: anywhere; white-space: pre-line;
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; }
  /* Older cards shrink to their heading once there are too many for the screen. */
  .card:not(.small) .brief, .small .sender, .small .preview, .small .has-brief .line:not(.brief) { display: none; }
  .line.brief { -webkit-line-clamp: 1; }
  .small .open { padding: 9px 14px; }
  .dismiss { position: absolute; top: 8px; right: 8px; width: 22px; height: 22px; padding: 0; border: 0;
    border-radius: 50%; background: none; color: var(--label-2); display: grid; place-items: center; }
  .dismiss:hover { background: var(--fill); color: var(--label); }
`;

const cards = new Map<number, HTMLElement>();

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text = ''
): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  made.className = className;
  made.textContent = text;
  return made;
}

function picture(className: string, source: string): HTMLImageElement {
  const image = element('img', className);
  image.alt = '';
  image.draggable = false;
  image.src = source;
  return image;
}

function makeCard(content: CardContent): HTMLElement {
  const card = element('div', content.still ? 'card still' : 'card');
  card.setAttribute('role', 'status');

  const open = element('button', 'open');
  open.type = 'button';
  open.addEventListener('click', () => ipcRenderer.send('sage-popup:open', content.id));
  open.append(content.avatar ? picture('avatar', content.avatar) : element('span', 'avatar'));
  const words = element('div', 'words');
  words.append(element('div', 'title', content.title));
  const lines = content.lines.filter(Boolean).slice(0, 2);
  for (const line of lines) words.append(element('div', lines.length > 1 ? 'line' : 'line only', line));
  open.append(words);
  if (content.sender) {
    const { name, text } = content.sender;
    words.classList.add('has-brief');
    words.append(element('div', 'line only brief', text ? `${name}: ${text}` : name));
    const sender = element('div', 'sender');
    if (content.sender.picture) sender.append(picture('sender-picture', content.sender.picture));
    const said = element('div', 'words');
    said.append(element('div', 'sender-name', content.sender.name));
    if (content.sender.text) said.append(element('div', 'sender-text', content.sender.text));
    sender.append(said);
    open.append(sender);
  }
  if (content.preview) open.append(picture('preview', content.preview));

  const dismiss = element('button', 'dismiss');
  dismiss.type = 'button';
  dismiss.setAttribute('aria-label', 'Ẩn thông báo');
  const cross = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [name, value] of Object.entries({ width: '10', height: '10', viewBox: '0 0 10 10' })) {
    cross.setAttribute(name, value);
  }
  const stroke = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  stroke.setAttribute('d', 'M1 1l8 8M9 1L1 9');
  stroke.setAttribute('stroke', 'currentColor');
  stroke.setAttribute('stroke-width', '1.5');
  stroke.setAttribute('stroke-linecap', 'round');
  cross.append(stroke);
  dismiss.append(cross);
  dismiss.addEventListener('click', () => ipcRenderer.send('sage-popup:dismiss', content.id));

  card.append(open, dismiss);
  return card;
}

window.addEventListener('DOMContentLoaded', () => {
  document.head.append(element('style', '', STYLE));
  const list = element('div', '');
  list.id = 'cards';
  document.body.append(list);
  const report = (): void => {
    const room = window.screen.availHeight - SCREEN_MARGIN;
    const oldestFirst = [...cards.values()];
    for (const card of oldestFirst) card.classList.remove('small');
    for (const card of oldestFirst.slice(0, -1)) {
      if (list.getBoundingClientRect().height <= room) break;
      card.classList.add('small');
    }
    ipcRenderer.send('sage-popup:height', cards.size > 0 ? list.getBoundingClientRect().height : 0);
  };
  new ResizeObserver(report).observe(list);
  document.addEventListener('mouseenter', () => ipcRenderer.send('sage-popup:pointer', true));
  document.addEventListener('mouseleave', () => ipcRenderer.send('sage-popup:pointer', false));

  ipcRenderer.on('sage-popup:add', (_event, content: CardContent) => {
    const card = makeCard(content);
    cards.set(content.id, card);
    list.append(card);
    report();
  });
  ipcRenderer.on('sage-popup:remove', (_event, id: number) => {
    const card = cards.get(id);
    if (!card) return;
    card.classList.add('leaving');
    setTimeout(
      () => {
        cards.delete(id);
        card.remove();
        report();
      },
      card.classList.contains('still') ? 0 : LEAVES_IN_MS
    );
  });
  ipcRenderer.send('sage-popup:ready');
});
