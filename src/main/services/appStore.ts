import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ACCOUNT_ACCENT_SWATCHES, PLATFORMS } from '@shared/platforms';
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
  autoSyncIntervalMinutes: 5,
  maxSnapshotsPerAccount: 5,
  saveDownloadsToNetwork: true,
  minimizeToTray: true,
  hardwareAcceleration: true,
  liquidStretchIntensity: 'fluid',
  openExternalLinksInBrowser: true,
  zaloExecutablePath: '',
  directNetworkZalo: false
};

export const CONFIG_FILE_NAME = 'sage-social-config.json';

export class AppStore {
  private configPath: string;
  private readonly chromiumVersion: string;
  private state: PersistedAppConfig;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(userDataDir: string, chromiumVersion: string) {
    this.configPath = path.join(userDataDir, CONFIG_FILE_NAME);
    this.chromiumVersion = chromiumVersion;
    this.state = {
      schemaVersion: 2,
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
    try {
      const raw = await fs.readFile(this.configPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedAppConfig>;
      this.applyParsedConfig(parsed);
      if (this.normalizeAccounts()) {
        await this.persist();
      }
    } catch {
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
      try {
        const raw = await fs.readFile(nextConfigPath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedAppConfig>;
        if (Array.isArray(parsed.accounts) && parsed.accounts.length > 0) {
          this.applyParsedConfig(parsed);
          this.normalizeAccounts();
          adoptedExistingAccounts = this.state.accounts.length;
        }
      } catch {
        // Fresh directory — persist current state cleanly below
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
      schemaVersion: 2,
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
      variantId: input.variantId || platformDef.variants[0].id,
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
      const sanitized: SocialAccount = {
        ...incoming,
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

    if (typeof input.name === 'string' && input.name.trim()) {
      account.name = input.name.trim();
    }
    if (typeof input.variantId === 'string') {
      account.variantId = input.variantId;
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
