import fs from 'node:fs/promises';
import path from 'node:path';
import type { CookiesSetDetails, Session } from 'electron';
import { browserSignInOf, PLATFORMS, resolveAccountStartUrl } from '@shared/platforms';
import type { BrowserSignInState, SocialAccount } from '@shared/types';
import {
  findSignInBrowser,
  SignInBrowser,
  type BrowserCookie,
  type InstalledBrowser
} from './signInBrowser';

const POLL_MS = 1_000;
/** Sites set the rest of their cookies while they open the first page after signing in. */
const SETTLE_MS = 2_500;
const PROFILE_PREFIX = 'sage-sign-in-';

interface Attempt {
  account: SocialAccount;
  browserName: string;
  /** Missing until the window is open. */
  browser?: SignInBrowser;
  /** The site's cookies as last seen, for when the person closes the window themselves. */
  cookies: BrowserCookie[];
  state: BrowserSignInState;
  over: boolean;
}

interface BrowserSignInOptions {
  tempDir: string;
  getAccount: (accountId: string) => SocialAccount | undefined;
  getSession: (account: SocialAccount) => Promise<Session>;
  /** Opens the account's page again, now signed in. */
  reopen: (account: SocialAccount, localStorage: Record<string, string>) => Promise<void>;
  onState: (state: BrowserSignInState | null) => void;
  onToast: (kind: 'info' | 'success' | 'warning', text: string) => void;
}

/** `sites` are registrable domains: `x.com` covers `.x.com` and `api.x.com`, not `box.com`. */
export function isCookieOfSites(domain: string, sites: string[]): boolean {
  const host = domain.replace(/^\./, '').toLowerCase();
  return sites.some((site) => host === site || host.endsWith(`.${site}`));
}

export function toCookieDetails(cookie: BrowserCookie): CookiesSetDetails {
  const host = cookie.domain.replace(/^\./, '');
  return {
    url: `${cookie.secure ? 'https' : 'http'}://${host}${cookie.path}`,
    name: cookie.name,
    value: cookie.value,
    // Left out, the cookie stays with this one host, as `__Host-` cookies must.
    domain: cookie.domain.startsWith('.') ? cookie.domain : undefined,
    path: cookie.path,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    expirationDate: cookie.session || cookie.expires <= 0 ? undefined : cookie.expires,
    sameSite:
      cookie.sameSite === 'None'
        ? 'no_restriction'
        : cookie.sameSite === 'Strict'
          ? 'strict'
          : cookie.sameSite === 'Lax'
            ? 'lax'
            : 'unspecified'
  };
}

/**
 * Signs an account in through Chrome or Edge. Google and some others refuse to do that from inside
 * another app, whatever it looks like, so the person signs in where it is allowed, and the account
 * takes over the site's session. Nothing about the Google account itself is kept.
 */
export class BrowserSignIn {
  private readonly options: BrowserSignInOptions;
  private attempt: Attempt | null = null;

  constructor(options: BrowserSignInOptions) {
    this.options = options;
    void this.removeLeftovers();
  }

  async start(accountId: string, askedByGoogle: boolean): Promise<void> {
    const account = this.options.getAccount(accountId);
    const config = account && browserSignInOf(account);
    if (!account || !config || this.attempt?.account.id === accountId) return;
    await this.cancel();

    const installed = await findSignInBrowser();
    if (!installed) {
      this.options.onToast(
        'warning',
        'Cần có Chrome hoặc Edge trên máy để đăng nhập theo cách này. Hãy cài một trong hai rồi thử lại.'
      );
      return;
    }
    const attempt: Attempt = {
      account,
      browserName: installed.name,
      cookies: [],
      over: false,
      state: {
        accountId,
        accountName: account.name,
        siteName: account.platform === 'web' ? config.sites[0] : PLATFORMS[account.platform].name,
        browserName: installed.name,
        phase: 'opening',
        askedByGoogle,
        detectsSignIn: Boolean(config.cookie)
      }
    };
    this.attempt = attempt;
    this.options.onState(attempt.state);
    void this.run(attempt, installed).catch((err: unknown) => {
      console.error('[browser-sign-in]', err);
      void this.end(attempt, [
        'warning',
        `Chưa đăng nhập được bằng ${installed.name}. Hãy thử lại.`
      ]);
    });
  }

  /** The person says they are done, for sites where that cannot be seen. */
  async finish(): Promise<void> {
    const attempt = this.attempt;
    if (!attempt?.browser || attempt.state.phase !== 'waiting') return;
    await this.look(attempt).catch(() => {});
    if (attempt.over || this.attempt !== attempt) return;
    if (attempt.state.detectsSignIn && !this.isSignedIn(attempt)) {
      this.update(attempt, {
        message: `Chưa thấy tài khoản ${attempt.state.siteName} nào đăng nhập trong cửa sổ ${attempt.browserName}.`
      });
      return;
    }
    await this.takeOver(attempt);
  }

  async cancel(): Promise<void> {
    if (this.attempt) await this.end(this.attempt);
  }

  private async run(attempt: Attempt, installed: InstalledBrowser): Promise<void> {
    const { account } = attempt;
    const home = await fs.mkdtemp(path.join(this.options.tempDir, PROFILE_PREFIX));
    const browser = await SignInBrowser.open(
      installed,
      home,
      resolveAccountStartUrl(account.platform, account.variantId, account.customUrl),
      account.proxy.enabled ? account.proxy.rules.trim() : undefined
    );
    if (attempt.over) {
      await browser.close();
      return;
    }
    attempt.browser = browser;
    this.update(attempt, { phase: 'waiting' });

    let closed = false;
    void browser.exited.then(() => {
      closed = true;
    });
    while (!attempt.over && attempt.state.phase === 'waiting') {
      if (closed) {
        const usable = attempt.state.detectsSignIn
          ? this.isSignedIn(attempt)
          : attempt.cookies.length > 0;
        if (usable) await this.takeOver(attempt);
        else {
          await this.end(attempt, [
            'info',
            `Cửa sổ ${attempt.browserName} đã đóng khi chưa đăng nhập ${attempt.account.name}.`
          ]);
        }
        return;
      }
      await this.look(attempt).catch(() => {});
      if (attempt.state.detectsSignIn && this.isSignedIn(attempt)) {
        await Promise.race([
          new Promise((resolve) => setTimeout(resolve, SETTLE_MS)),
          browser.exited
        ]);
        await this.look(attempt).catch(() => {});
        if (!attempt.over) await this.takeOver(attempt);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }

  private async look(attempt: Attempt): Promise<void> {
    const { sites } = browserSignInOf(attempt.account)!;
    const cookies = await attempt.browser!.cookies();
    attempt.cookies = cookies.filter(
      (cookie) => !cookie.partitionKey && isCookieOfSites(cookie.domain, sites)
    );
  }

  private isSignedIn(attempt: Attempt): boolean {
    const { sites, cookie } = browserSignInOf(attempt.account)!;
    return attempt.cookies.some(
      (c) => c.name === cookie && c.value !== '' && isCookieOfSites(c.domain, [sites[0]])
    );
  }

  private async takeOver(attempt: Attempt): Promise<void> {
    if (attempt.over || attempt.state.phase === 'finishing') return;
    this.update(attempt, { phase: 'finishing', message: undefined });
    const { account, browser, cookies } = attempt;
    const { sites } = browserSignInOf(account)!;
    const { origin } = new URL(
      resolveAccountStartUrl(account.platform, account.variantId, account.customUrl)
    );
    const stored = attempt.state.detectsSignIn
      ? {}
      : await browser!.localStorage(origin).catch(() => ({}));
    await browser!.close().catch(() => {});

    const target = await this.options.getSession(account);
    // What the page stored as a visitor would mix with the session that is coming in.
    for (const old of await target.cookies.get({})) {
      if (!old.domain || !isCookieOfSites(old.domain, sites)) continue;
      const host = old.domain.replace(/^\./, '');
      await target.cookies
        .remove(`${old.secure ? 'https' : 'http'}://${host}${old.path ?? '/'}`, old.name)
        .catch(() => {});
    }
    let refused = 0;
    for (const cookie of cookies) {
      await target.cookies.set(toCookieDetails(cookie)).catch(() => {
        refused += 1;
      });
    }
    if (refused > 0) console.warn(`[browser-sign-in] ${refused} of ${cookies.length} cookies refused`);
    await target.cookies.flushStore();
    await this.options.reopen(account, stored);
    await this.end(attempt, [
      'success',
      attempt.state.detectsSignIn
        ? `Đã đăng nhập ${account.name}`
        : `Đã chuyển phiên từ ${attempt.browserName} sang ${account.name}`
    ]);
  }

  private update(attempt: Attempt, patch: Partial<BrowserSignInState>): void {
    attempt.state = { ...attempt.state, ...patch };
    if (!attempt.over) this.options.onState(attempt.state);
  }

  private async end(
    attempt: Attempt,
    toast?: Parameters<BrowserSignInOptions['onToast']>
  ): Promise<void> {
    if (attempt.over) return;
    attempt.over = true;
    if (this.attempt === attempt) {
      this.attempt = null;
      this.options.onState(null);
    }
    if (toast) this.options.onToast(...toast);
    await attempt.browser?.close().catch(() => {});
  }

  /** Profiles from a time the app was ended before it could clean up. */
  private async removeLeftovers(): Promise<void> {
    const names = await fs.readdir(this.options.tempDir).catch(() => []);
    for (const name of names) {
      if (!name.startsWith(PROFILE_PREFIX)) continue;
      await fs
        .rm(path.join(this.options.tempDir, name), { recursive: true, force: true })
        .catch(() => {});
    }
  }
}
