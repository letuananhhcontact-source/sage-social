import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ACCOUNT_ACCENT_SWATCHES,
  accountUsingApp,
  DESKTOP_APPS,
  normalizeSiteUrl,
  PLATFORMS
} from '@shared/platforms';
import type {
  AppSettings,
  CreateAccountInput,
  PlatformId,
  SocialAccount,
  UpdateAccountInput
} from '@shared/types';
import { createAccountFingerprint } from './zaloGuard';

interface PersistedAppConfig {
  schemaVersion: number;
  accounts: SocialAccount[];
  settings: AppSettings;
  activePlatform: PlatformId;
  activeAccountId: string | null;
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  dataStoragePath: '',
  storageConfigured: false,
  networkVaultEnabled: false,
  networkVaultPath: '',
  networkVaultUncPath: '',
  autoSyncIntervalMinutes: 5,
  maxSnapshotsPerAccount: 5,
  saveDownloadsToNetwork: true,
  minimizeToTray: true,
  hardwareAcceleration: true,
  liquidStretchIntensity: 'fluid',
  matchAccountSurface: true,
  reduceTransparency: false,
  sidebarCollapsed: false,
  openExternalLinksInBrowser: true,
  alertsInDoNotDisturb: true,
  zaloExecutablePath: '',
  directNetworkZalo: false
};

/** 3: WhatsApp accounts opened by an earlier version moved from the website to the app. */
const SCHEMA_VERSION = 4;

export const CONFIG_FILE_NAME = 'sage-social-config.json';
/** Written by the app while it was still called Prism Social. Read once, never modified. */
export const LEGACY_CONFIG_FILE_NAME = 'prism-social-config.json';

async function readConfigFile(dataDir: string): Promise<Partial<PersistedAppConfig> | null> {
  try {
    return JSON.parse(await fs.readFile(path.join(dataDir, CONFIG_FILE_NAME), 'utf8'));
  } catch {
    // Not there yet (or unreadable): fall back to the Prism Social config in the same folder.
  }
  try {
    const legacy = JSON.parse(
      await fs.readFile(path.join(dataDir, LEGACY_CONFIG_FILE_NAME), 'utf8')
    ) as Partial<PersistedAppConfig>;
    // Prism Social always synced to its vault path; there was no on/off switch.
    const networkVaultPath = legacy.settings?.networkVaultPath || '';
    return {
      ...legacy,
      settings: {
        ...DEFAULT_SETTINGS,
        ...(legacy.settings || {}),
        networkVaultEnabled: Boolean(networkVaultPath)
      }
    };
  } catch {
    return null;
  }
}

/** Only `web` accounts choose their own address, and only an ordinary web address. */
function siteUrlFor(platform: PlatformId, input?: string): string | undefined {
  if (platform !== 'web') return undefined;
  const url = normalizeSiteUrl(input ?? '');
  if (!url) throw new Error('Địa chỉ trang web chưa đúng.');
  return url;
}

function assertAppIsFree(accounts: SocialAccount[], variantId: string, accountId?: string): void {
  const other = accountUsingApp(accounts, variantId, accountId);
  if (!other) return;
  const { name } = DESKTOP_APPS[variantId];
  throw new Error(
    `Ứng dụng ${name} chỉ đăng nhập được một tài khoản trên mỗi máy, và ${other.name} đang dùng. Hãy chọn kiểu mở khác.`
  );
}

export class AppStore {
  private configPath: string;
  private readonly chromiumVersion: string;
  private state: PersistedAppConfig;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(userDataDir: string, chromiumVersion: string) {
    this.configPath = path.join(userDataDir, CONFIG_FILE_NAME);
    this.chromiumVersion = chromiumVersion;
    this.state = {
      schemaVersion: SCHEMA_VERSION,
      accounts: [],
      settings: { ...DEFAULT_SETTINGS },
      activePlatform: 'zalo',
      activeAccountId: null
    };
  }

  getConfigPath(): string {
    return this.configPath;
  }

  getDataDir(): string {
    return path.dirname(this.configPath);
  }

  async load(): Promise<void> {
    const hadConfig = await fs.access(this.configPath).then(
      () => true,
      () => false
    );
    const parsed = await readConfigFile(path.dirname(this.configPath));
    if (!parsed) {
      if (hadConfig) {
        // Keep the unreadable file: it may still be recoverable by hand.
        await fs.copyFile(this.configPath, `${this.configPath}.${Date.now()}.bak`).catch(() => {});
      }
      await this.persist();
      return;
    }
    this.applyParsedConfig(parsed);
    if (this.normalizeAccounts() || !hadConfig) {
      await this.persist();
    }
  }

  /**
   * Relocates the store config file to a newly chosen local storage directory.
   * When `adoptExistingIfPresent` is true (e.g. first launch pointing at an existing
   * SageSocialData directory) and no accounts exist in memory yet, loads the existing
   * accounts from that folder instead of overwriting them!
   */
  async relocate(
    newUserDataDir: string,
    options?: {
      adoptExistingIfPresent?: boolean;
      overrideSettings?: Partial<AppSettings>;
    }
  ): Promise<{ adoptedExistingAccounts: number }> {
    const nextConfigPath = path.join(newUserDataDir, CONFIG_FILE_NAME);
    let adoptedExistingAccounts = 0;

    if (options?.adoptExistingIfPresent && this.state.accounts.length === 0) {
      // A fresh directory has no config: the current state is persisted below.
      const parsed = await readConfigFile(newUserDataDir);
      if (parsed && Array.isArray(parsed.accounts) && parsed.accounts.length > 0) {
        this.applyParsedConfig(parsed);
        this.normalizeAccounts();
        adoptedExistingAccounts = this.state.accounts.length;
      }
    }

    this.configPath = nextConfigPath;
    if (options?.overrideSettings) {
      this.state.settings = {
        ...this.state.settings,
        ...options.overrideSettings
      };
    }
    await this.persist();
    return { adoptedExistingAccounts };
  }

  private applyParsedConfig(parsed: Partial<PersistedAppConfig>): void {
    this.state = {
      schemaVersion: parsed.schemaVersion ?? 2,
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      settings: {
        ...DEFAULT_SETTINGS,
        ...(parsed.settings || {})
      },
      activePlatform: parsed.activePlatform || 'zalo',
      activeAccountId: parsed.activeAccountId ?? null
    };
  }

  private normalizeAccounts(): boolean {
    let mutated = false;
    for (const account of this.state.accounts) {
      if (!account.fingerprint?.userAgent) {
        account.fingerprint = createAccountFingerprint(this.chromiumVersion);
        mutated = true;
      }
      if (typeof account.vaultRevision !== 'number') {
        account.vaultRevision = 0;
        mutated = true;
      }
      if (!account.proxy) {
        account.proxy = { enabled: false, rules: '' };
        mutated = true;
      }
    }
    return mutated;
  }

  /**
   * Runs once after an update. Since notifications came, every account runs in the background.
   * Since real apps came, the first WhatsApp account, until then a web page, opens in the installed
   * app; returns that account.
   */
  async upgradeAccounts(whatsAppInstalled: boolean): Promise<SocialAccount | null> {
    const from = this.state.schemaVersion;
    if (from >= SCHEMA_VERSION) return null;
    this.state.schemaVersion = SCHEMA_VERSION;
    for (const account of this.state.accounts) account.keepAlive = true;
    const account =
      from < 3 && whatsAppInstalled
        ? this.state.accounts.find((a) => a.platform === 'whatsapp' && a.variantId === 'wa-web')
        : undefined;
    if (account) account.variantId = 'wa-app';
    await this.persist();
    return account ?? null;
  }

  getAccounts(): SocialAccount[] {
    return this.state.accounts;
  }

  getAccountById(id: string): SocialAccount | undefined {
    return this.state.accounts.find((a) => a.id === id);
  }

  getSettings(): AppSettings {
    return this.state.settings;
  }

  getActivePlatform(): PlatformId {
    return this.state.activePlatform;
  }

  getActiveAccountId(): string | null {
    return this.state.activeAccountId;
  }

  async setActiveSelection(platform: PlatformId, accountId: string | null): Promise<void> {
    this.state.activePlatform = platform;
    this.state.activeAccountId = accountId;
    if (accountId) {
      const acc = this.getAccountById(accountId);
      if (acc) {
        acc.lastActiveAt = new Date().toISOString();
      }
    }
    await this.persist();
  }

  async createAccount(input: CreateAccountInput): Promise<SocialAccount> {
    const platformDef = PLATFORMS[input.platform];
    const variantId = input.variantId || platformDef.variants[0].id;
    assertAppIsFree(this.state.accounts, variantId);
    const existingForPlatform = this.state.accounts.filter((a) => a.platform === input.platform);
    const defaultName = `${platformDef.name} ${existingForPlatform.length + 1}`;
    const accentColor =
      input.accentColor ||
      ACCOUNT_ACCENT_SWATCHES[this.state.accounts.length % ACCOUNT_ACCENT_SWATCHES.length] ||
      platformDef.accentHex;

    const now = new Date().toISOString();
    const account: SocialAccount = {
      id: `${input.platform}_${crypto.randomUUID().slice(0, 8)}`,
      platform: input.platform,
      name: (input.name || defaultName).trim() || defaultName,
      variantId,
      customUrl: siteUrlFor(input.platform, input.customUrl),
      accentColor,
      keepAlive: input.keepAlive ?? platformDef.keepAliveDefault,
      zoomFactor: 1,
      muted: false,
      proxy: input.proxy || { enabled: false, rules: '' },
      fingerprint: createAccountFingerprint(this.chromiumVersion),
      createdAt: now,
      lastActiveAt: now,
      vaultRevision: 0
    };

    this.state.accounts.push(account);
    this.state.activePlatform = account.platform;
    this.state.activeAccountId = account.id;
    await this.persist();
    return account;
  }

  async importAccounts(accounts: SocialAccount[]): Promise<SocialAccount[]> {
    const imported: SocialAccount[] = [];
    for (const incoming of accounts) {
      if (this.getAccountById(incoming.id)) continue;
      // The other PC's WhatsApp or LINE account may meet one that already uses the app here.
      const variantId = accountUsingApp(this.state.accounts, incoming.variantId)
        ? PLATFORMS[incoming.platform].variants.find((v) => !DESKTOP_APPS[v.id])!.id
        : incoming.variantId;
      const sanitized: SocialAccount = {
        ...incoming,
        variantId,
        fingerprint: incoming.fingerprint?.userAgent
          ? incoming.fingerprint
          : createAccountFingerprint(this.chromiumVersion),
        proxy: incoming.proxy || { enabled: false, rules: '' },
        zoomFactor: incoming.zoomFactor || 1,
        vaultRevision: incoming.vaultRevision || 0
      };
      this.state.accounts.push(sanitized);
      imported.push(sanitized);
    }
    if (imported.length > 0) {
      await this.persist();
    }
    return imported;
  }

  async updateAccount(input: UpdateAccountInput): Promise<SocialAccount | null> {
    const account = this.getAccountById(input.id);
    if (!account) return null;
    if (input.variantId) assertAppIsFree(this.state.accounts, input.variantId, account.id);

    if (typeof input.name === 'string' && input.name.trim()) {
      account.name = input.name.trim();
    }
    if (typeof input.variantId === 'string') {
      account.variantId = input.variantId;
    }
    if (typeof input.customUrl === 'string') {
      account.customUrl = siteUrlFor(account.platform, input.customUrl);
    }
    if (typeof input.accentColor === 'string') {
      account.accentColor = input.accentColor;
    }
    if (typeof input.keepAlive === 'boolean') {
      account.keepAlive = input.keepAlive;
    }
    if (typeof input.muted === 'boolean') {
      account.muted = input.muted;
    }
    if (input.proxy) {
      account.proxy = {
        enabled: Boolean(input.proxy.enabled),
        rules: (input.proxy.rules || '').trim(),
        bypassRules: input.proxy.bypassRules?.trim() || undefined
      };
    }

    await this.persist();
    return account;
  }

  async updateAccountSyncMeta(
    accountId: string,
    revision: number,
    syncedAt: string
  ): Promise<void> {
    const account = this.getAccountById(accountId);
    if (!account) return;
    account.vaultRevision = revision;
    account.lastSyncedAt = syncedAt;
    await this.persist();
  }

  async setAccountAvatar(
    accountId: string,
    avatar: string | undefined,
    avatarKey: string | undefined
  ): Promise<void> {
    const account = this.getAccountById(accountId);
    if (!account) return;
    account.avatar = avatar;
    account.avatarKey = avatarKey;
    await this.persist();
  }

  async updateAccountZoom(accountId: string, zoomFactor: number): Promise<void> {
    const account = this.getAccountById(accountId);
    if (!account) return;
    account.zoomFactor = Math.max(0.5, Math.min(2.0, Number(zoomFactor.toFixed(2))));
    await this.persist();
  }

  async deleteAccount(accountId: string): Promise<boolean> {
    const idx = this.state.accounts.findIndex((a) => a.id === accountId);
    if (idx === -1) return false;
    const removed = this.state.accounts[idx];
    this.state.accounts.splice(idx, 1);

    if (this.state.activeAccountId === accountId) {
      const sibling = this.state.accounts.find((a) => a.platform === removed.platform);
      this.state.activeAccountId = sibling ? sibling.id : null;
    }
    await this.persist();
    return true;
  }

  async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    this.state.settings = {
      ...this.state.settings,
      ...patch
    };
    await this.persist();
    return this.state.settings;
  }

  private persist(): Promise<void> {
    const payload = JSON.stringify(this.state, null, 2);
    const nextWrite = this.writeQueue
      .catch(() => {})
      .then(async () => {
        await fs.mkdir(path.dirname(this.configPath), { recursive: true });
        const suffix = crypto.randomBytes(3).toString('hex');
        const tmpPath = `${this.configPath}.${process.pid}.${Date.now()}.${suffix}.tmp`;
        try {
          await fs.writeFile(tmpPath, payload, 'utf8');
          await fs.rename(tmpPath, this.configPath);
        } catch (err) {
          await fs.unlink(tmpPath).catch(() => {});
          throw err;
        }
      });
    this.writeQueue = nextWrite.catch(() => {});
    return nextWrite;
  }
}
