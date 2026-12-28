import { BrowserWindow, ipcMain, powerMonitor, screen, type IpcMainEvent } from 'electron';

const WIDTH = 384;
/** Space around the cards for their shadows, inside the window. */
const EDGE = 4;
const SHOWN_FOR_MS = 8_000;
const TICK_MS = 500;
/** Nobody is at the computer: what is shown waits for them. */
const AWAY_AFTER_S = 45;
const MOST_CARDS = 6;

const PAGE = `data:text/html;charset=utf-8,${encodeURIComponent(
  '<!doctype html><html lang="vi"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">' +
    '<title>Sage Social</title></head><body></body></html>'
)}`;

export interface PopupAlert {
  accountId: string;
  title: string;
  lines: string[];
  /** `data:` addresses. */
  avatar?: string;
  sender?: { name: string; text: string; picture?: string };
  preview?: string;
  onOpen: () => void;
}

interface AlertPopupsOptions {
  preloadPath: string;
  /** Without movement. */
  isStill: () => boolean;
}

interface Card {
  id: number;
  alert: PopupAlert;
  leftMs: number;
}

/**
 * The app's own notifications in the corner of the screen, for while Windows only collects its own
 * out of sight. The window exists as long as it shows something.
 */
export class AlertPopups {
  private readonly options: AlertPopupsOptions;
  private window: BrowserWindow | null = null;
  private ready = false;
  private cards: Card[] = [];
  private nextId = 1;
  private height = 0;
  private pointerInside = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(options: AlertPopupsOptions) {
    this.options = options;
    const on = (channel: string, act: (value: unknown) => void): void => {
      ipcMain.on(channel, (event: IpcMainEvent, value: unknown) => {
        if (this.window && event.sender === this.window.webContents) act(value);
      });
    };
    on('sage-popup:ready', () => {
      this.ready = true;
      for (const card of this.cards) this.send(card);
    });
    on('sage-popup:height', (height) => this.fit(Number(height)));
    on('sage-popup:pointer', (inside) => (this.pointerInside = inside === true));
    on('sage-popup:dismiss', (id) => this.drop((card) => card.id === id));
    on('sage-popup:open', (id) => {
      const card = this.cards.find((each) => each.id === id);
      if (!card) return;
      this.drop((each) => each === card);
      card.alert.onOpen();
    });
  }

  show(alert: PopupAlert): void {
    const card: Card = { id: this.nextId++, alert, leftMs: SHOWN_FOR_MS };
    this.cards.push(card);
    if (this.cards.length > MOST_CARDS) this.drop((each) => each === this.cards[0]);
    if (!this.window) this.open();
    else if (this.ready) this.send(card);
    this.timer ??= setInterval(() => this.tick(), TICK_MS);
  }

  /** The user is looking at the account now. */
  clear(accountId: string): void {
    this.drop((card) => card.alert.accountId === accountId);
  }

  close(): void {
    this.cards = [];
    this.end();
  }

  private open(): void {
    const window = new BrowserWindow({
      width: WIDTH,
      height: 100,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      // Must not take the keyboard from what the user is typing in.
      focusable: false,
      alwaysOnTop: true,
      title: 'Sage Social',
      webPreferences: {
        preload: this.options.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false
      }
    });
    this.window = window;
    this.ready = false;
    this.height = 0;
    this.pointerInside = false;
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.webContents.on('render-process-gone', () => this.close());
    window.on('closed', () => {
      if (this.window === window) this.window = null;
    });
    void window.loadURL(PAGE).catch(() => this.close());
  }

  private send({ id, alert }: Card): void {
    this.window?.webContents.send('sage-popup:add', {
      id,
      title: alert.title,
      lines: alert.lines,
      avatar: alert.avatar,
      sender: alert.sender,
      preview: alert.preview,
      still: this.options.isStill()
    });
  }

  private drop(matches: (card: Card) => boolean): void {
    const gone = this.cards.filter(matches);
    if (gone.length === 0) return;
    this.cards = this.cards.filter((card) => !gone.includes(card));
    if (this.ready) {
      for (const { id } of gone) this.window?.webContents.send('sage-popup:remove', id);
    } else if (this.cards.length === 0) {
      this.end();
    }
  }

  /** The page reports how much room its cards take; none once the last has faded. */
  private fit(height: number): void {
    const window = this.window;
    if (!window || !Number.isFinite(height)) return;
    if (height <= 0) {
      if (this.cards.length === 0) this.end();
      return;
    }
    const { workArea } = screen.getPrimaryDisplay();
    this.height = Math.min(Math.ceil(height), workArea.height);
    window.setBounds({
      x: workArea.x + workArea.width - WIDTH - EDGE,
      y: workArea.y + workArea.height - this.height - EDGE,
      width: WIDTH,
      height: this.height
    });
    if (!window.isVisible()) {
      window.setAlwaysOnTop(true, 'pop-up-menu');
      window.showInactive();
    }
  }

  private tick(): void {
    if (this.pointerInside || powerMonitor.getSystemIdleTime() >= AWAY_AFTER_S) return;
    for (const card of this.cards) card.leftMs -= TICK_MS;
    this.drop((card) => card.leftMs <= 0);
  }

  private end(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const window = this.window;
    this.window = null;
    this.ready = false;
    if (window && !window.isDestroyed()) window.destroy();
  }
}
