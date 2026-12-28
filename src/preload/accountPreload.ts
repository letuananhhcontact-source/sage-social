import { contextBridge, ipcRenderer } from 'electron';

/**
 * Preload for the pages of social platforms. It leaves WebSocket, fetch and the like alone, so sites
 * treat the session as an ordinary Chrome. The one thing it takes over is how a page notifies: the
 * page's own notification would not tell which account it belongs to, so the app shows one instead.
 */

function requestPersistentStorageQuietly(): void {
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      navigator.storage.persisted().then((alreadyPersisted) => {
        if (!alreadyPersisted) {
          navigator.storage.persist().catch(() => {});
        }
      }).catch(() => {});
    }
  } catch {
    // Ignore on opaque origins
  }
}

type PageNotification = { id: number; title: string; body: string; tag: string; icon: string };
type Tell = (event: 'show' | 'close', notification: PageNotification) => void;
type Listen = (heard: (id: number, type: 'show' | 'click' | 'close') => void) => void;

/** Runs in the page itself, cut off from everything in this file. */
function takeOverNotifications(tell: Tell, listen: Listen): void {
  const Native = window.Notification;
  if (!Native) return;
  const handlers = ['onshow', 'onclick', 'onclose', 'onerror'];
  const open = new Map<number, EventTarget & Record<string, unknown>>();
  let lastId = 0;

  const addressOf = (icon: unknown): string => {
    try {
      return icon ? new URL(String(icon), document.baseURI).href : '';
    } catch {
      return '';
    }
  };

  const show = (title: unknown, options: NotificationOptions = {}): object => {
    const id = ++lastId;
    const about = {
      id,
      title: String(title),
      body: String(options?.body ?? ''),
      tag: String(options?.tag ?? ''),
      icon: addressOf(options?.icon)
    };
    const events = new EventTarget();
    const own: Record<string, unknown> = {
      ...options,
      title: about.title,
      body: about.body,
      tag: about.tag,
      data: options?.data ?? null,
      close: () => {
        if (open.delete(id)) tell('close', about);
      },
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
      dispatchEvent: events.dispatchEvent.bind(events)
    };
    for (const handler of handlers) own[handler] = null;
    const notification = Object.create(Native.prototype);
    for (const [key, value] of Object.entries(own)) {
      Object.defineProperty(notification, key, { value, writable: true, configurable: true });
    }
    open.set(id, notification);
    if (open.size > 50) open.delete(open.keys().next().value!);
    tell('show', about);
    return notification;
  };

  listen((id, type) => {
    const notification = open.get(id);
    if (!notification) return;
    if (type === 'close') open.delete(id);
    const event = new Event(type, { cancelable: true });
    const handler = notification[`on${type}`];
    if (typeof handler === 'function') handler.call(notification, event);
    notification.dispatchEvent(event);
  });

  window.Notification = new Proxy(Native, {
    construct: (_target, [title, options]) => show(title, options)
  });
  if (window.ServiceWorkerRegistration) {
    const proto = window.ServiceWorkerRegistration.prototype;
    proto.showNotification = new Proxy(proto.showNotification, {
      apply: async (_target, _registration, [title, options]) => {
        show(title, options);
      }
    });
  }
}

/** The text of an incoming call the page shows, or ''. Such a box has both answers in it. */
function incomingCall(): string {
  const accept = /^(chấp nhận|trả lời|nghe|tham gia|accept|answer|join)\b/i;
  const decline = /^(từ chối|bỏ qua|decline|reject|ignore)/i;
  const call = /gọi|\bcall/i;
  for (const box of document.querySelectorAll('[role="dialog"], [role="alertdialog"]')) {
    const text = box.textContent ?? '';
    if (text.length > 600 || !call.test(`${box.getAttribute('aria-label')} ${text}`)) continue;
    const labels = [...box.querySelectorAll('button, [role="button"]')].map((button) =>
      (button.getAttribute('aria-label') || button.textContent || '').trim()
    );
    if (labels.some((label) => accept.test(label)) && labels.some((label) => decline.test(label))) {
      const heading = box.querySelector('h1, h2, h3, [role="heading"]')?.textContent;
      return (heading || box.getAttribute('aria-label') || 'Cuộc gọi đến').trim();
    }
  }
  return '';
}

function followCalls(): void {
  let ringing = '';
  setInterval(() => {
    const now = incomingCall();
    if (Boolean(now) === Boolean(ringing)) return;
    ringing = now;
    ipcRenderer.send('sage-page:call', now);
  }, 1_500);
}

try {
  contextBridge.executeInMainWorld({
    func: takeOverNotifications,
    args: [
      ((event, notification) =>
        ipcRenderer.send('sage-page:notification', event, notification)) satisfies Tell,
      ((heard) =>
        ipcRenderer.on('sage-page:notification-event', (_event, id, type) =>
          heard(id, type)
        )) satisfies Listen
    ]
  });
} catch (err) {
  console.error('[sage] The page keeps its own notifications', err);
}

function start(): void {
  requestPersistentStorageQuietly();
  followCalls();
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', start, { once: true });
} else {
  start();
}
