import { ipcMain, type WebContents } from 'electron';
import type { PlatformId, SocialAccount } from '@shared/types';
import type { AccountNotifier } from './accountNotifier';
import { isCallText, senderInNews, TitleNews } from './alertRules';
import { pictureByName, pictureOfPage } from './senderPicture';

/** Everywhere else the unread count also has likes, comments and the like in it. */
const COUNTS_MESSAGES_ONLY = new Set<PlatformId>(['zalo', 'telegram', 'whatsapp', 'line', 'discord']);

interface WebAlertsOptions {
  notifier: AccountNotifier;
  getAccount: (accountId: string) => SocialAccount | undefined;
  /** The account a page belongs to. */
  accountOf: (page: WebContents) => string | null;
  pageOf: (accountId: string) => WebContents | null;
  isInFront: (accountId: string) => boolean;
}

/** Notices new messages from what pages notify about, and from the titles of pages and apps. */
export class WebAlerts {
  private readonly options: WebAlertsOptions;
  private readonly titles = new Map<string, TitleNews>();
  /** Calls a page has announced by a notification, which it closes when the call ends. */
  private readonly callNotifications = new Map<string, number>();

  constructor(options: WebAlertsOptions) {
    this.options = options;

    ipcMain.on('sage-page:notification', (event, type: unknown, about: unknown) => {
      const accountId = options.accountOf(event.sender);
      if (accountId) this.notified(accountId, event.sender, type, about);
    });
    ipcMain.on('sage-page:call', (event, caller: unknown) => {
      const accountId = options.accountOf(event.sender);
      if (!accountId) return;
      if (caller) options.notifier.call(accountId, { caller: String(caller).slice(0, 200) });
      else options.notifier.endCall(accountId);
    });
  }

  /** The page or app was opened again. */
  restarted(accountId: string): void {
    this.titlesOf(accountId).restart(Date.now());
  }

  titleChanged(accountId: string, title: string, unread: number): void {
    const { notifier, getAccount, isInFront } = this.options;
    const account = getAccount(accountId);
    if (!account) return;
    const titles = this.titlesOf(accountId);
    // An arbitrary site may write anything there, so only its number counts.
    const said = account.platform === 'web' ? '' : title;
    if (isInFront(accountId)) {
      titles.seen(said, unread, Date.now());
      return;
    }
    const news = titles.update(said, unread, Date.now());
    if (news === null) return;
    if (!news) notifier.plain(accountId, plainNews(account, unread));
    else if (isCallText(news)) notifier.call(accountId, { caller: news, lastsMs: 30_000 });
    else {
      const sender = senderInNews(news);
      const page = this.options.pageOf(accountId);
      notifier.message(accountId, {
        sender: sender?.name,
        text: sender?.text ?? news,
        senderPicture: sender && page ? pictureByName(page, sender.name) : undefined
      });
    }
  }

  private notified(accountId: string, page: WebContents, type: unknown, about: unknown): void {
    const { id, title, body, icon } = (about ?? {}) as Record<string, unknown>;
    if (typeof id !== 'number' || typeof title !== 'string' || typeof body !== 'string') return;
    const { notifier } = this.options;
    const tellPage = (event: 'show' | 'click'): void => {
      if (!page.isDestroyed()) page.send('sage-page:notification-event', id, event);
    };

    if (type === 'close') {
      if (this.callNotifications.get(accountId) !== id) return;
      this.callNotifications.delete(accountId);
      notifier.endCall(accountId);
    } else if (type === 'show') {
      tellPage('show');
      // Lets the page go to the conversation.
      const onOpen = (): void => tellPage('click');
      if (isCallText(title, body)) {
        this.callNotifications.set(accountId, id);
        notifier.call(accountId, { caller: title, onOpen });
      } else {
        const silent = page.isCurrentlyAudible();
        const senderPicture =
          typeof icon === 'string' && icon ? pictureOfPage(page, icon) : undefined;
        notifier.message(accountId, { sender: title, text: body, senderPicture, silent, onOpen });
      }
    }
  }

  private titlesOf(accountId: string): TitleNews {
    let titles = this.titles.get(accountId);
    if (!titles) {
      titles = new TitleNews(Date.now());
      this.titles.set(accountId, titles);
    }
    return titles;
  }
}

function plainNews(account: SocialAccount, unread: number): { line: string; text: string } {
  return COUNTS_MESSAGES_ONLY.has(account.platform)
    ? { line: 'Có tin nhắn mới', text: `${unread} tin chưa đọc` }
    : { line: 'Có tin nhắn hoặc thông báo mới', text: `${unread} mục chưa đọc` };
}
