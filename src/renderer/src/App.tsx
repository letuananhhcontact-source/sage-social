import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { BellOff, CircleCheck, CloudOff, Info, SunMoon, TriangleAlert } from 'lucide-react';
import { accountKind, PLATFORM_ORDER, PLATFORMS, platformsInUse } from '@shared/platforms';
import { PLATFORM_SURFACES } from '@shared/surfaces';
import type {
  AccountRuntimeStatus,
  AppSettings,
  AppShortcutAction,
  ConfigureStorageInput,
  ConfigureStorageResult,
  CreateAccountInput,
  FindResultInfo,
  NetworkGateState,
  PlatformId,
  ResolvedTheme,
  BrowserSignInState,
  ScreenPickerRequest,
  SocialAccount,
  StorageSetupState,
  TransferDirection,
  TransferProgress,
  UpdateAccountInput,
  VaultStatusSummary,
  ZaloInstallInfo
} from '@shared/types';
import { Banner } from './components/layout/Banner';
import { FindBar } from './components/layout/FindBar';
import { Sidebar } from './components/layout/Sidebar';
import { StageMessage } from './components/layout/StageMessage';
import { Toolbar } from './components/layout/Toolbar';
import { TrafficLights } from './components/layout/TrafficLights';
import { GlassLayers } from './components/liquid/Glass';
import { AccountModal } from './components/modals/AccountModal';
import { NetworkGateOverlay } from './components/modals/NetworkGateOverlay';
import { BrowserSignInSheet } from './components/modals/BrowserSignInSheet';
import { ScreenPickerModal } from './components/modals/ScreenPickerModal';
import { StorageSetupOverlay } from './components/modals/StorageSetupOverlay';
import { TransferSheet } from './components/modals/TransferSheet';
import { SettingsWindow, type SettingsTab } from './components/settings/SettingsWindow';
import { Sheet } from './components/ui/Sheet';
import { formatTime } from './lib/format';
import { useDoNotDisturb } from './lib/useDoNotDisturb';

type ActiveModal =
  | null
  | { kind: 'add-account'; platform?: PlatformId }
  | { kind: 'edit-account'; account: SocialAccount }
  | { kind: 'transfer'; direction: TransferDirection }
  | { kind: 'settings'; tab?: SettingsTab };

interface ToastMessage {
  id: number;
  kind: 'info' | 'success' | 'warning';
  text: string;
}

const TOAST_ICONS = {
  info: <Info size={16} className="muted" />,
  success: <CircleCheck size={16} className="tone-text-ok" />,
  warning: <TriangleAlert size={16} className="tone-text-warn" />
};

/** Platforms whose light/dark hint was closed. Some apps keep a choice this one cannot change. */
const THEME_HINT_KEY = 'theme-hint-dismissed';

/** Platforms without an entry have no light/dark choice of their own. */
const THEME_HINT_PLACE: Partial<Record<PlatformId, string>> = {
  zalo: 'trong Cài đặt của Zalo, mục Giao diện',
  facebook: 'Chế độ tối thành Tự động trong Facebook',
  instagram: 'giao diện trong cài đặt của Instagram',
  linkedin: 'Dark mode thành Device settings trong LinkedIn',
  telegram: 'giao diện thành theo hệ thống trong Telegram',
  whatsapp: 'giao diện thành theo hệ thống trong cài đặt của WhatsApp',
  x: 'nền trong cài đặt Hiển thị của X',
  tiktok: 'chế độ tối trong menu của TikTok',
  threads: 'giao diện trong menu của Threads',
  discord: 'giao diện thành đồng bộ với máy tính trong cài đặt của Discord'
};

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

const DEFAULT_VAULT_STATUS: VaultStatusSummary = {
  enabled: false,
  configured: false,
  networkPath: '',
  reachable: false,
  state: 'unconfigured',
  pendingAccounts: [],
  detectedDrives: [],
  message: 'Đang lưu cục bộ (Ổ đĩa Network đang tắt)'
};

const DEFAULT_NETWORK_GATE: NetworkGateState = {
  mode: 'connected',
  networkPath: '',
  reason: '',
  retrying: false,
  detectedDrives: []
};

const DEFAULT_STORAGE_SETUP: StorageSetupState = {
  required: false,
  currentDataPath: '',
  localDrives: [],
  networkDrives: []
};

export const App: React.FC = () => {
  const [ready, setReady] = useState(false);
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [activePlatform, setActivePlatform] = useState<PlatformId>('zalo');
  const [activeAccountId, setActiveAccountId] = useState<string | null>(null);
  const [lastAccountByPlatform, setLastAccountByPlatform] = useState<
    Partial<Record<PlatformId, string>>
  >({});
  const [statuses, setStatuses] = useState<Record<string, AccountRuntimeStatus>>({});
  const [vaultStatus, setVaultStatus] = useState<VaultStatusSummary>(DEFAULT_VAULT_STATUS);
  const [networkGate, setNetworkGate] = useState<NetworkGateState>(DEFAULT_NETWORK_GATE);
  const [storageSetup, setStorageSetup] = useState<StorageSetupState>(DEFAULT_STORAGE_SETUP);
  const [zaloInstall, setZaloInstall] = useState<ZaloInstallInfo>({
    found: false,
    executablePath: '',
    versionLabel: ''
  });
  const [appVersion, setAppVersion] = useState('1.0.0');
  const [chromiumVersion, setChromiumVersion] = useState('134.0.0.0');
  const [isMaximized, setIsMaximized] = useState(false);

  const [modal, setModal] = useState<ActiveModal>(null);
  const [screenPicker, setScreenPicker] = useState<ScreenPickerRequest | null>(null);
  const [browserSignIn, setBrowserSignIn] = useState<BrowserSignInState | null>(null);
  const [backdropDataUrl, setBackdropDataUrl] = useState<string | null>(null);

  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findResult, setFindResult] = useState<FindResultInfo>({
    activeMatchOrdinal: 0,
    matches: 0
  });

  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>('light');
  const [transfer, setTransfer] = useState<TransferProgress | null>(null);
  const [checkingNetwork, setCheckingNetwork] = useState(false);
  const [hiddenThemeHints, setHiddenThemeHints] = useState<string[]>(() =>
    (localStorage.getItem(THEME_HINT_KEY) || '').split(',').filter(Boolean)
  );
  const [themeHintDue, setThemeHintDue] = useState(false);
  const [shutdownMessage, setShutdownMessage] = useState<string | null>(null);
  const doNotDisturb = useDoNotDisturb();
  const [doNotDisturbHidden, setDoNotDisturbHidden] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const stageRef = useRef<HTMLDivElement>(null);
  const duplicateZaloToastShownRef = useRef<Set<string>>(new Set());

  const pushToast = useCallback((kind: ToastMessage['kind'], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-2), { id, kind, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const theme: ResolvedTheme = settings.theme === 'system' ? systemTheme : settings.theme;
  const activeStatus = activeAccountId ? statuses[activeAccountId] : undefined;
  const surfaceTheme = activeStatus?.surfaceTheme;
  // The frame follows the open account, also one that keeps its own light or dark setting.
  // Dialogs keep the app's own appearance.
  const frameTheme: ResolvedTheme = (settings.matchAccountSurface && surfaceTheme) || theme;
  const surface =
    (settings.matchAccountSurface && activeStatus?.surfaceColor) ||
    PLATFORM_SURFACES[activePlatform][frameTheme];

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.toggleAttribute('data-reduce-transparency', settings.reduceTransparency);
    root.toggleAttribute('data-still', settings.liquidStretchIntensity === 'off');
    root.style.setProperty('--platform-rgb', PLATFORMS[activePlatform].accentRgb);
  }, [
    activePlatform,
    settings.liquidStretchIntensity,
    settings.reduceTransparency,
    theme
  ]);

  // Pages repaint and are read again a moment after a change; only a lasting difference is told.
  const themeDiffers =
    Boolean(activeStatus?.mounted) && surfaceTheme !== undefined && surfaceTheme !== theme;
  useEffect(() => {
    setThemeHintDue(false);
    if (!themeDiffers) return;
    const timer = setTimeout(() => setThemeHintDue(true), 1500);
    return () => clearTimeout(timer);
  }, [themeDiffers, activeAccountId]);

  // Bootstrap application state & subscribe to Main process real-time events
  useEffect(() => {
    let mounted = true;
    const api = window.sageApi;

    api.bootstrap().then((data) => {
      if (!mounted) return;
      setAccounts(data.accounts);
      setSettings(data.settings);
      setActivePlatform(data.activePlatform);
      setActiveAccountId(data.activeAccountId);
      setStatuses(data.runtimeStatuses);
      setVaultStatus(data.vaultStatus);
      setNetworkGate(data.networkGate);
      setStorageSetup(data.storageSetup);
      setZaloInstall(data.zaloInstall);
      setAppVersion(data.appVersion);
      setChromiumVersion(data.chromiumVersion);
      setSystemTheme(data.systemTheme);
      if (data.transfer) {
        setTransfer(data.transfer);
        setModal({ kind: 'transfer', direction: data.transfer.direction });
      }
      if (data.activeAccountId) {
        setLastAccountByPlatform((prev) => ({
          ...prev,
          [data.activePlatform]: data.activeAccountId!
        }));
      }
      setReady(true);
    });

    api.isWindowMaximized().then((max) => {
      if (mounted) setIsMaximized(max);
    });

    const unsubs = [
      api.onAccountStatus((st) => {
        setStatuses((prev) => ({ ...prev, [st.accountId]: st }));
        if (st.externalDuplicateZalo) {
          if (!duplicateZaloToastShownRef.current.has(st.accountId)) {
            duplicateZaloToastShownRef.current.add(st.accountId);
            pushToast(
              'warning',
              'Tài khoản này còn đang mở trong ứng dụng Zalo riêng. Bấm nút trên thanh công cụ để đóng bản trùng.'
            );
          }
        } else {
          duplicateZaloToastShownRef.current.delete(st.accountId);
        }
      }),
      api.onAccountsChanged((list) => {
        setAccounts(list);
      }),
      api.onSettingsChanged((nextSettings) => {
        setSettings(nextSettings);
      }),
      api.onStorageSetup((st) => {
        setStorageSetup(st);
      }),
      api.onVaultStatus((vs) => {
        setVaultStatus(vs);
      }),
      api.onNetworkGate((ng) => {
        setNetworkGate(ng);
      }),
      api.onTransferProgress(setTransfer),
      api.onSystemTheme(setSystemTheme),
      api.onFindResult((res) => {
        setFindResult(res);
      }),
      api.onWindowMaximizedChange((max) => {
        setIsMaximized(max);
      }),
      api.onScreenPickerRequest((req) => {
        setScreenPicker(req);
      }),
      api.onBrowserSignIn((state) => {
        setBrowserSignIn(state);
        if (state) setModal(null);
      }),
      api.onShutdownSyncProgress((msg) => {
        setShutdownMessage(msg);
      }),
      api.onToast((t) => {
        pushToast(t.kind, t.text);
      })
    ];

    return () => {
      mounted = false;
      unsubs.forEach((u) => u());
    };
  }, [pushToast]);

  const workspaceBlocked =
    storageSetup.required || (settings.networkVaultEnabled && networkGate.mode !== 'connected');

  // Keep native WebContentsView bounds pixel-locked to `.shell-stage`
  const syncViewportBounds = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const root = document.documentElement.style;
    root.setProperty('--stage-x', `${rect.left}px`);
    root.setProperty('--stage-y', `${rect.top}px`);
    root.setProperty('--stage-w', `${rect.width}px`);
    root.setProperty('--stage-h', `${rect.height}px`);
    const findOffset = findOpen && activeAccountId ? 48 : 0;
    if (rect.width > 0 && rect.height - findOffset > 0) {
      window.sageApi.setViewportBounds({
        x: rect.left,
        y: rect.top + findOffset,
        width: rect.width,
        height: rect.height - findOffset
      });
    }
  }, [findOpen, activeAccountId]);

  useEffect(() => {
    syncViewportBounds();
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => syncViewportBounds());
    ro.observe(el);
    window.addEventListener('resize', syncViewportBounds);
    const raf = requestAnimationFrame(() => syncViewportBounds());
    const t1 = setTimeout(() => syncViewportBounds(), 140);
    const t2 = setTimeout(() => syncViewportBounds(), 320);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t1);
      clearTimeout(t2);
      ro.disconnect();
      window.removeEventListener('resize', syncViewportBounds);
    };
  }, [syncViewportBounds, ready, isMaximized]);

  // Dismiss any open Screen Picker if Storage Setup or Network Gate blocks
  useEffect(() => {
    if (workspaceBlocked && screenPicker) {
      setScreenPicker(null);
    }
  }, [workspaceBlocked, screenPicker]);

  // Capture live frosted screenshot and hide native WebContentsView whenever any overlay opens
  const anyOverlayOpen = Boolean(modal || screenPicker || browserSignIn || shutdownMessage);
  useEffect(() => {
    let cancelled = false;
    window.sageApi.setOverlayVisible(anyOverlayOpen).then((snapshot) => {
      if (!cancelled) {
        setBackdropDataUrl(anyOverlayOpen ? snapshot : null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [anyOverlayOpen]);

  const platformAccounts = useMemo(
    () => accounts.filter((a) => a.platform === activePlatform),
    [accounts, activePlatform]
  );

  const activeAccountObj = useMemo(
    () => accounts.find((a) => a.id === activeAccountId) || null,
    [accounts, activeAccountId]
  );
  const isActiveApp = activeAccountObj !== null && accountKind(activeAccountObj) !== 'web';

  const closeFindBar = useCallback(() => {
    setFindOpen(false);
    setFindQuery('');
    window.sageApi.stopFindInActive();
  }, []);

  const handleSelectPlatform = useCallback(
    async (platform: PlatformId) => {
      if (findOpen) closeFindBar();
      setActivePlatform(platform);
      const list = accounts.filter((a) => a.platform === platform);
      const remembered = lastAccountByPlatform[platform];
      const nextAccount =
        list.find((a) => a.id === remembered) || list[0] || null;
      const nextId = nextAccount ? nextAccount.id : null;
      setActiveAccountId(nextId);
      await window.sageApi.selectPlatformAndAccount(platform, nextId);
    },
    [accounts, closeFindBar, findOpen, lastAccountByPlatform]
  );

  const handleSelectAccount = useCallback(
    async (accountId: string) => {
      const target = accounts.find((a) => a.id === accountId);
      if (!target) return;
      if (findOpen) closeFindBar();
      setActivePlatform(target.platform);
      setActiveAccountId(accountId);
      setLastAccountByPlatform((prev) => ({ ...prev, [target.platform]: accountId }));
      await window.sageApi.selectPlatformAndAccount(target.platform, accountId);
    },
    [accounts, closeFindBar, findOpen]
  );

  const handleCreateAccount = async (input: CreateAccountInput): Promise<void> => {
    const created = await window.sageApi.createAccount(input);
    setAccounts((prev) => [...prev, created]);
    setActivePlatform(created.platform);
    setActiveAccountId(created.id);
    setLastAccountByPlatform((prev) => ({ ...prev, [created.platform]: created.id }));
    pushToast('success', `Đã thêm ${created.name}`);
  };

  const handleUpdateAccount = async (input: UpdateAccountInput): Promise<void> => {
    const updated = await window.sageApi.updateAccount(input);
    if (!updated) return;
    setAccounts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
    if (input.muted === undefined) pushToast('success', `Đã lưu ${updated.name}`);
  };

  const handleDeleteAccount = async (
    accountId: string,
    deleteNetworkData: boolean
  ): Promise<void> => {
    const ok = await window.sageApi.deleteAccount(accountId, deleteNetworkData);
    if (!ok) return;
    const remaining = accounts.filter((a) => a.id !== accountId);
    setAccounts(remaining);
    setLastAccountByPlatform((prev) => {
      const next = { ...prev };
      for (const pid of PLATFORM_ORDER) {
        if (next[pid] === accountId) {
          delete next[pid];
        }
      }
      return next;
    });
    duplicateZaloToastShownRef.current.delete(accountId);
    if (activeAccountId === accountId) {
      const sibling = remaining.find((a) => a.platform === activePlatform) || null;
      setActiveAccountId(sibling ? sibling.id : null);
    }
    pushToast('info', 'Đã xóa tài khoản khỏi app');
  };

  const handleUpdateSettings = async (patch: Partial<AppSettings>): Promise<void> => {
    const updated = await window.sageApi.updateSettings(patch);
    setSettings(updated);
  };

  const handleConfigureStorage = async (
    input: ConfigureStorageInput
  ): Promise<ConfigureStorageResult> => {
    const result = await window.sageApi.configureStorage(input);
    if (result.success && !result.restarting) {
      pushToast('success', `Đang lưu dữ liệu tại ${result.dataStoragePath}`);
    }
    return result;
  };

  const handleSwitchStorage = async (useNetwork: boolean, vaultPath?: string): Promise<void> => {
    if (useNetwork && vaultPath && vaultPath !== settings.networkVaultPath) {
      setVaultStatus(await window.sageApi.setNetworkVaultPath(vaultPath));
    } else {
      setVaultStatus(await window.sageApi.setNetworkVaultEnabled(useNetwork));
    }
    pushToast('info', useNetwork ? 'Đang dùng ổ Network' : 'Đang lưu trên máy này');
  };

  const handleSetVaultPath = async (vaultPath: string): Promise<void> => {
    const summary = await window.sageApi.setNetworkVaultPath(vaultPath);
    setVaultStatus(summary);
    pushToast(
      summary.reachable ? 'success' : 'warning',
      summary.reachable ? `Đã nối ổ Network tại ${vaultPath}` : summary.message
    );
  };

  const handleSyncAll = async (): Promise<void> => {
    const summary = await window.sageApi.syncAllNow();
    setVaultStatus(summary);
    pushToast(summary.state === 'synced' ? 'success' : 'warning', summary.message);
  };

  const handleReconnect = async (): Promise<void> => {
    setCheckingNetwork(true);
    try {
      setNetworkGate(await window.sageApi.reconnectNetwork());
    } finally {
      setCheckingNetwork(false);
    }
  };

  const toggleFind = useCallback(() => {
    if (!activeAccountId || isActiveApp) return;
    if (findOpen) closeFindBar();
    else setFindOpen(true);
  }, [activeAccountId, closeFindBar, findOpen, isActiveApp]);

  const handleShortcutAction = useCallback(
    (action: AppShortcutAction) => {
      if (workspaceBlocked || modal || screenPicker || browserSignIn || shutdownMessage) {
        return;
      }

      switch (action.type) {
        case 'switch-platform': {
          const targetPlatform = platformsInUse(accounts)[action.index];
          if (targetPlatform) void handleSelectPlatform(targetPlatform);
          break;
        }
        case 'cycle-account': {
          if (platformAccounts.length > 1) {
            const curIdx = platformAccounts.findIndex((a) => a.id === activeAccountId);
            const delta = action.reverse ? -1 : 1;
            const nextIdx =
              (curIdx + delta + platformAccounts.length) % platformAccounts.length;
            void handleSelectAccount(platformAccounts[nextIdx].id);
          }
          break;
        }
        case 'new-account': {
          setModal({ kind: 'add-account' });
          break;
        }
        case 'toggle-find': {
          toggleFind();
          break;
        }
        case 'reload': {
          if (!activeAccountId || isActiveApp) return;
          window.sageApi.reloadActive(action.ignoreCache);
          break;
        }
        case 'open-settings': {
          setModal({ kind: 'settings' });
          break;
        }
        case 'zoom': {
          if (!activeAccountId || isActiveApp) return;
          window.sageApi.setZoomActive(action.deltaOrReset);
          break;
        }
      }
    },
    [
      activeAccountId,
      handleSelectAccount,
      handleSelectPlatform,
      isActiveApp,
      modal,
      platformAccounts,
      screenPicker,
      browserSignIn,
      shutdownMessage,
      toggleFind,
      workspaceBlocked
    ]
  );

  // Global keyboard shortcuts (renderer window + forwarded from active WebContentsView)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return;
      if (workspaceBlocked || modal || screenPicker || browserSignIn || shutdownMessage) return;

      if (!e.shiftKey && e.key >= '1' && e.key <= '5') {
        e.preventDefault();
        handleShortcutAction({ type: 'switch-platform', index: Number(e.key) - 1 });
        return;
      }

      if (e.key === 'Tab' && platformAccounts.length > 1) {
        e.preventDefault();
        handleShortcutAction({ type: 'cycle-account', reverse: e.shiftKey });
        return;
      }

      const lower = e.key.toLowerCase();
      if (!e.shiftKey && lower === 'n') {
        e.preventDefault();
        handleShortcutAction({ type: 'new-account' });
      } else if (!e.shiftKey && lower === 'f' && activeAccountId && !isActiveApp) {
        e.preventDefault();
        handleShortcutAction({ type: 'toggle-find' });
      } else if (lower === 'r' && activeAccountId && !isActiveApp) {
        e.preventDefault();
        handleShortcutAction({ type: 'reload', ignoreCache: e.shiftKey });
      } else if (!e.shiftKey && e.key === ',') {
        e.preventDefault();
        handleShortcutAction({ type: 'open-settings' });
      } else if ((e.key === '=' || e.key === '+') && activeAccountId && !isActiveApp) {
        e.preventDefault();
        handleShortcutAction({ type: 'zoom', deltaOrReset: 0.1 });
      } else if (!e.shiftKey && e.key === '-' && activeAccountId && !isActiveApp) {
        e.preventDefault();
        handleShortcutAction({ type: 'zoom', deltaOrReset: -0.1 });
      } else if (!e.shiftKey && e.key === '0' && activeAccountId && !isActiveApp) {
        e.preventDefault();
        handleShortcutAction({ type: 'zoom', deltaOrReset: 'reset' });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    const unsubShortcut = window.sageApi.onShortcut(handleShortcutAction);
    const unsubSelect = window.sageApi.onSelectAccount((id) => {
      if (screenPicker || browserSignIn || workspaceBlocked) return;
      // Settings are saved as they change; a half-filled account form stays open.
      if (modal && modal.kind !== 'settings') return;
      setModal(null);
      void handleSelectAccount(id);
    });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unsubShortcut();
      unsubSelect();
    };
  }, [
    activeAccountId,
    handleSelectAccount,
    handleShortcutAction,
    isActiveApp,
    modal,
    platformAccounts.length,
    screenPicker,
    browserSignIn,
    shutdownMessage,
    workspaceBlocked
  ]);

  const windowControls = (closeTitle: string, onClose: () => void): React.ReactElement => (
    <TrafficLights
      isMaximized={isMaximized}
      closeTitle={closeTitle}
      onClose={onClose}
      onMinimize={() => window.sageApi.windowMinimize()}
      onMaximizeToggle={async () => setIsMaximized(await window.sageApi.windowMaximizeToggle())}
    />
  );

  const linkDown = settings.networkVaultEnabled && vaultStatus.link?.state === 'offline';
  const showThemeHint =
    !linkDown && themeDiffers && themeHintDue && THEME_HINT_PLACE[activePlatform] && !hiddenThemeHints.includes(activePlatform);

  return (
    <MotionConfig
      reducedMotion={settings.liquidStretchIntensity === 'off' ? 'always' : 'never'}
    >
      <div
        className="window"
        data-theme={frameTheme}
        style={{ '--surface': surface } as React.CSSProperties}
        data-collapsed={settings.sidebarCollapsed || undefined}
        inert={anyOverlayOpen || workspaceBlocked}
      >
        <div className="aurora" aria-hidden="true" />
        <Sidebar
          accounts={accounts}
          statuses={statuses}
          activeAccountId={activeAccountId}
          vaultStatus={vaultStatus}
          collapsed={settings.sidebarCollapsed}
          stretch={settings.liquidStretchIntensity}
          trafficLights={windowControls(
            settings.minimizeToTray ? 'Đóng cửa sổ, app vẫn chạy nền' : 'Thoát',
            () => window.sageApi.windowClose()
          )}
          onSelectAccount={handleSelectAccount}
          onAddAccount={(platform) => setModal({ kind: 'add-account', platform })}
          onToggleCollapsed={() =>
            handleUpdateSettings({ sidebarCollapsed: !settings.sidebarCollapsed })
          }
          onOpenStorage={() => setModal({ kind: 'settings', tab: 'storage' })}
          onOpenSettings={() => setModal({ kind: 'settings' })}
        />

        <div className="main">
          <Toolbar
            platform={activePlatform}
            account={activeAccountObj}
            status={activeStatus}
            vaultStatus={vaultStatus}
            theme={theme}
            findOpen={findOpen}
            onBack={() => window.sageApi.goBackActive()}
            onForward={() => window.sageApi.goForwardActive()}
            onReload={() => window.sageApi.reloadActive(false)}
            onToggleMute={() => {
              if (activeAccountObj) {
                void handleUpdateAccount({ id: activeAccountObj.id, muted: !activeAccountObj.muted });
              }
            }}
            onToggleFind={toggleFind}
            onToggleDetach={() => {
              if (activeAccountId) void window.sageApi.toggleAppDetach(activeAccountId);
            }}
            onRestartApp={() => {
              if (activeAccountId) void window.sageApi.restartApp(activeAccountId);
            }}
            onCloseExternalZalo={async () => {
              const count = await window.sageApi.closeExternalStandaloneZalo();
              if (count > 0 && activeAccountId) {
                pushToast('success', 'Đã đóng Zalo mở trùng, đang mở lại Zalo trong app');
                await window.sageApi.restartApp(activeAccountId);
              }
            }}
            onEditAccount={() => {
              if (activeAccountObj) setModal({ kind: 'edit-account', account: activeAccountObj });
            }}
            onSync={handleSyncAll}
            onToggleTheme={() => handleUpdateSettings({ theme: theme === 'dark' ? 'light' : 'dark' })}
          />

          {linkDown && (
            <Banner
              icon={<CloudOff size={16} />}
              action={{
                label: checkingNetwork ? 'Đang thử lại' : 'Thử lại ngay',
                busy: checkingNetwork,
                onClick: handleReconnect
              }}
            >
              Ổ Network mất kết nối
              {vaultStatus.link?.since ? ` từ ${formatTime(vaultStatus.link.since)}` : ''}. Bạn vẫn dùng
              bình thường, app sẽ tự đồng bộ khi có mạng lại.
            </Banner>
          )}
          {doNotDisturb && !settings.alertsInDoNotDisturb && !doNotDisturbHidden && (
            <Banner
              icon={<BellOff size={16} />}
              action={{
                label: 'Mở cài đặt',
                onClick: () => void window.sageApi.openNotificationSettings()
              }}
              onDismiss={() => setDoNotDisturbHidden(true)}
            >
              Windows đang bật Không làm phiền nên thông báo tin nhắn mới không hiện ra màn hình.
            </Banner>
          )}
          {showThemeHint && (
            <Banner
              icon={<SunMoon size={16} />}
              onDismiss={() => {
                const next = [...hiddenThemeHints, activePlatform];
                localStorage.setItem(THEME_HINT_KEY, next.join(','));
                setHiddenThemeHints(next);
              }}
            >
              {PLATFORMS[activePlatform].name} đang để riêng nền{' '}
              {surfaceTheme === 'light' ? 'sáng' : 'tối'}
              {settings.matchAccountSurface ? ' nên khung cũng theo' : ''}. Muốn{' '}
              {theme === 'light' ? 'sáng' : 'tối'} như app, đổi {THEME_HINT_PLACE[activePlatform]}.
            </Banner>
          )}

          <main ref={stageRef} className="stage">
            <StageMessage
              platform={activePlatform}
              account={activeAccountObj}
              status={activeStatus}
              onAddAccount={() => setModal({ kind: 'add-account' })}
              onRetry={() => {
                if (!activeAccountId) return;
                if (isActiveApp) void window.sageApi.restartApp(activeAccountId);
                else void window.sageApi.reloadActive(false);
              }}
              onAttach={() => {
                if (activeAccountId) void window.sageApi.toggleAppDetach(activeAccountId);
              }}
              onChooseZalo={() => setModal({ kind: 'settings', tab: 'general' })}
              onDownloadApp={(variantId) => void window.sageApi.openAppDownload(variantId)}
            />
            {findOpen && activeAccountId && !isActiveApp && (
              <FindBar
                query={findQuery}
                result={findResult}
                onChange={(val) => {
                  setFindQuery(val);
                  window.sageApi.findInActive(val, true, false);
                }}
                onNext={() => window.sageApi.findInActive(findQuery, true, true)}
                onPrev={() => window.sageApi.findInActive(findQuery, false, true)}
                onClose={closeFindBar}
              />
            )}
          </main>
        </div>
      </div>

      <AnimatePresence>
        {(modal?.kind === 'add-account' || modal?.kind === 'edit-account') && (
          <AccountModal
            key={modal.kind === 'edit-account' ? modal.account.id : 'new'}
            initialPlatform={
              (modal.kind === 'add-account' && modal.platform) || activePlatform
            }
            account={modal.kind === 'edit-account' ? modal.account : undefined}
            accounts={accounts}
            zaloInstall={zaloInstall}
            backdrop={backdropDataUrl}
            stretch={settings.liquidStretchIntensity}
            onClose={() => setModal(null)}
            onCreate={handleCreateAccount}
            onUpdate={handleUpdateAccount}
            onDelete={handleDeleteAccount}
          />
        )}

        {modal?.kind === 'transfer' && (
          <TransferSheet
            key="transfer"
            direction={modal.direction}
            networkPath={settings.networkVaultPath}
            progress={transfer}
            backdrop={backdropDataUrl}
            onSwitchOnly={(path) => handleSwitchStorage(modal.direction === 'to-network', path)}
            onClose={() => setModal(null)}
          />
        )}

        {modal?.kind === 'settings' && (
          <SettingsWindow
            key="settings"
            tab={modal.tab || 'appearance'}
            settings={settings}
            accounts={accounts}
            statuses={statuses}
            vaultStatus={vaultStatus}
            localDrives={storageSetup.localDrives}
            zaloInstall={zaloInstall}
            appVersion={appVersion}
            chromiumVersion={chromiumVersion}
            backdrop={backdropDataUrl}
            onClose={() => setModal(null)}
            onUpdateSettings={handleUpdateSettings}
            onConfigureStorage={handleConfigureStorage}
            onSetVaultPath={handleSetVaultPath}
            onReconnect={handleReconnect}
            onTransfer={(direction) => {
              setTransfer(null);
              setModal({ kind: 'transfer', direction });
            }}
            onSyncAll={handleSyncAll}
            onSyncAccount={async (id) => {
              const res = await window.sageApi.syncAccountNow(id);
              pushToast(
                res.success ? 'success' : 'warning',
                res.success ? 'Đã đồng bộ lên ổ Network' : res.error || 'Chưa đồng bộ được'
              );
            }}
            onImportFromVault={async () => {
              const imported = await window.sageApi.importAccountsFromVault();
              setAccounts((prev) => [
                ...prev,
                ...imported.filter((acc) => !prev.some((p) => p.id === acc.id))
              ]);
              pushToast(
                imported.length > 0 ? 'success' : 'info',
                imported.length > 0
                  ? `Đã lấy ${imported.length} tài khoản từ ổ Network`
                  : 'Ổ Network không có tài khoản nào mới'
              );
            }}
            onRestoreSnapshot={async (accountId, snapshotId) => {
              const ok = await window.sageApi.restoreAccountSnapshot(accountId, snapshotId);
              pushToast(
                ok ? 'success' : 'warning',
                ok ? 'Đã quay về bản lưu' : 'Chưa khôi phục được bản lưu này'
              );
              return ok;
            }}
            onBrowseZaloExe={async () => {
              const picked = await window.sageApi.browseZaloExecutable();
              if (picked) setZaloInstall(await window.sageApi.detectZaloInstall());
            }}
            onRedetectZaloExe={async () => {
              const info = await window.sageApi.detectZaloInstall();
              setZaloInstall(info);
              pushToast(
                info.found ? 'success' : 'warning',
                info.found ? `Đã tìm thấy ${info.versionLabel}` : 'Chưa tìm thấy Zalo.exe trên máy'
              );
            }}
            doNotDisturb={doNotDisturb}
            onTestNotifications={async () => {
              const count = await window.sageApi.testNotifications();
              if (!count) pushToast('info', 'Chưa có tài khoản nào để thử.');
            }}
            onOpenDevTools={() => {
              setModal(null);
              window.sageApi.openDevToolsActive();
            }}
          />
        )}

        {browserSignIn && (
          <BrowserSignInSheet
            key="browser-sign-in"
            state={browserSignIn}
            backdrop={backdropDataUrl}
            onFinish={() => void window.sageApi.finishBrowserSignIn()}
            onCancel={() => void window.sageApi.cancelBrowserSignIn()}
          />
        )}
        {screenPicker && (
          <ScreenPickerModal
            key={screenPicker.requestId}
            request={screenPicker}
            backdrop={backdropDataUrl}
            onResolve={(selection) => {
              window.sageApi.resolveScreenPicker(screenPicker.requestId, selection);
              setScreenPicker(null);
            }}
          />
        )}

        {shutdownMessage && (
          <Sheet key="shutdown" title="Đang lưu dữ liệu" width={400} backdrop={backdropDataUrl}>
            <div className="result-line">
              <span className="spinner" />
              <p>{shutdownMessage}</p>
            </div>
          </Sheet>
        )}
      </AnimatePresence>

      {ready && storageSetup.required && (
        <StorageSetupOverlay
          setup={storageSetup}
          trafficLights={windowControls('Thoát', () => window.sageApi.quitApp())}
          onComplete={handleConfigureStorage}
        />
      )}

      {ready &&
        !storageSetup.required &&
        settings.networkVaultEnabled &&
        networkGate.mode !== 'connected' && (
          <NetworkGateOverlay
            gate={networkGate}
            trafficLights={windowControls('Thoát', () => window.sageApi.quitApp())}
            onReconnect={handleReconnect}
            onWorkOffline={async () => setNetworkGate(await window.sageApi.workWithoutNetwork())}
            onBrowseNetworkFolder={async () => {
              const picked = await window.sageApi.browseNetworkFolder();
              if (picked) await handleSetVaultPath(picked);
            }}
            onSwitchToLocalMode={() => handleSwitchStorage(false)}
          />
        )}

      <div className="toasts" aria-live="polite">
        <AnimatePresence>
          {toasts.slice(-1).map((toast) => (
            <motion.div
              key={toast.id}
              className="toast glass"
              initial={{ opacity: 0, y: -14, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 460, damping: 34 }}
            >
              <GlassLayers maxRim={11} frost={20} />
              {TOAST_ICONS[toast.kind]}
              <span>{toast.text}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
};

export default App;
