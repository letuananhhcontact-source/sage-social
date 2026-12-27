import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { PLATFORM_ORDER } from '@shared/platforms';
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
  ScreenPickerRequest,
  SocialAccount,
  StorageSetupState,
  UpdateAccountInput,
  VaultStatusSummary,
  ZaloInstallInfo
} from '@shared/types';
import { AmbientAurora } from './components/liquid/AmbientAurora';
import { LiquidGlassFilter } from './components/liquid/LiquidGlassFilter';
import { AccountBar } from './components/layout/AccountBar';
import { EmptyStage } from './components/layout/EmptyStage';
import { FindBar } from './components/layout/FindBar';
import { PlatformRail } from './components/layout/PlatformRail';
import { AccountModal } from './components/modals/AccountModal';
import { NetworkGateOverlay } from './components/modals/NetworkGateOverlay';
import { ScreenPickerModal } from './components/modals/ScreenPickerModal';
import { SettingsModal } from './components/modals/SettingsModal';
import { StorageSetupOverlay } from './components/modals/StorageSetupOverlay';
import { VaultModal } from './components/modals/VaultModal';

type ActiveModal =
  | null
  | { kind: 'add-account' }
  | { kind: 'edit-account'; account: SocialAccount }
  | { kind: 'vault' }
  | { kind: 'settings'; tab?: 'appearance' | 'storage' | 'behavior' | 'shortcuts' };

interface ToastMessage {
  id: number;
  kind: 'info' | 'success' | 'warning';
  text: string;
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
  const [backdropDataUrl, setBackdropDataUrl] = useState<string | null>(null);

  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findResult, setFindResult] = useState<FindResultInfo>({
    activeMatchOrdinal: 0,
    matches: 0
  });

  const [shutdownMessage, setShutdownMessage] = useState<string | null>(null);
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

  // Apply theme attribute to root
  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
  }, [settings.theme]);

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
              'Zalo PC bên ngoài đang mở trùng tài khoản này (có thể gây treo gửi tin nhắn) — bấm nút cảnh báo trên thanh để đóng bản trùng!'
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
      api.onFindResult((res) => {
        setFindResult(res);
      }),
      api.onWindowMaximizedChange((max) => {
        setIsMaximized(max);
      }),
      api.onScreenPickerRequest((req) => {
        setScreenPicker(req);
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
    const findOffset = findOpen && activeAccountId ? 52 : 0;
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
  const anyOverlayOpen = Boolean(modal || screenPicker || shutdownMessage);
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
  const activeStatusObj = activeAccountId ? statuses[activeAccountId] : undefined;
  const isActiveNativeZalo = Boolean(
    activeAccountObj &&
      activeAccountObj.platform === 'zalo' &&
      activeAccountObj.variantId === 'zalo-native'
  );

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
    pushToast('success', `Đã tạo hồ sơ độc lập "${created.name}"`);
  };

  const handleUpdateAccount = async (input: UpdateAccountInput): Promise<void> => {
    const updated = await window.sageApi.updateAccount(input);
    if (!updated) return;
    setAccounts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
    pushToast('success', `Đã cập nhật "${updated.name}"`);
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
    pushToast('info', 'Đã xóa tài khoản khỏi ứng dụng');
  };

  const handleUpdateSettings = async (patch: Partial<AppSettings>): Promise<void> => {
    const updated = await window.sageApi.updateSettings(patch);
    setSettings(updated);
  };

  const handleConfigureStorage = async (
    input: ConfigureStorageInput
  ): Promise<ConfigureStorageResult> => {
    const result = await window.sageApi.configureStorage(input);
    if (result.success) {
      if (result.importedExistingAccounts > 0) {
        pushToast(
          'success',
          `Đã nhận ${result.importedExistingAccounts} tài khoản có sẵn tại ${result.dataStoragePath}`
        );
      } else {
        pushToast('success', `Đang lưu dữ liệu tại ${result.dataStoragePath}`);
      }
    }
    return result;
  };

  const handleRefreshLocalDrives = async (): Promise<void> => {
    const [localDrives, networkDrives] = await Promise.all([
      window.sageApi.detectLocalDrives(),
      window.sageApi.detectNetworkDrives()
    ]);
    setStorageSetup((prev) => ({ ...prev, localDrives, networkDrives }));
  };

  const handleToggleNetworkVault = async (enabled: boolean): Promise<void> => {
    const summary = await window.sageApi.setNetworkVaultEnabled(enabled);
    setVaultStatus(summary);
    setSettings((prev) => ({ ...prev, networkVaultEnabled: enabled }));
    if (enabled) {
      pushToast(
        summary.reachable ? 'success' : 'info',
        summary.reachable
          ? `Đã bật đồng bộ Ổ đĩa Network: ${summary.networkPath}`
          : 'Đã bật Ổ đĩa Network — hãy chọn thư mục Vault trên ổ mạng'
      );
    } else {
      pushToast('info', 'Đã tắt Ổ đĩa Network — tiếp tục lưu dữ liệu cục bộ');
    }
  };

  const handleSetVaultPath = async (vaultPath: string): Promise<void> => {
    const summary = await window.sageApi.setNetworkVaultPath(vaultPath);
    setVaultStatus(summary);
    setSettings((prev) => ({
      ...prev,
      networkVaultEnabled: Boolean(vaultPath.trim()),
      networkVaultPath: vaultPath
    }));
    if (summary.reachable) {
      pushToast('success', `Đã kết nối Ổ đĩa Network Vault: ${vaultPath}`);
    } else {
      pushToast('warning', summary.message);
    }
  };

  const handleSyncAll = async (): Promise<void> => {
    if (!vaultStatus.enabled || !vaultStatus.configured) {
      setModal({ kind: 'vault' });
      return;
    }
    const summary = await window.sageApi.syncAllNow();
    setVaultStatus(summary);
    if (summary.reachable) {
      pushToast('success', summary.message);
    } else {
      pushToast('warning', summary.message);
    }
  };

  const handleShortcutAction = useCallback(
    (action: AppShortcutAction) => {
      if (workspaceBlocked || modal || screenPicker || shutdownMessage) {
        return;
      }

      switch (action.type) {
        case 'switch-platform': {
          const targetPlatform = PLATFORM_ORDER[action.index];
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
          if (!activeAccountId || isActiveNativeZalo) return;
          setFindOpen((open) => {
            if (open) {
              setFindQuery('');
              window.sageApi.stopFindInActive();
            }
            return !open;
          });
          break;
        }
        case 'reload': {
          if (!activeAccountId || isActiveNativeZalo) return;
          window.sageApi.reloadActive(action.ignoreCache);
          break;
        }
        case 'open-settings': {
          setModal({ kind: 'settings' });
          break;
        }
        case 'zoom': {
          if (!activeAccountId || isActiveNativeZalo) return;
          window.sageApi.setZoomActive(action.deltaOrReset);
          break;
        }
      }
    },
    [
      activeAccountId,
      handleSelectAccount,
      handleSelectPlatform,
      isActiveNativeZalo,
      modal,
      platformAccounts,
      screenPicker,
      shutdownMessage,
      workspaceBlocked
    ]
  );

  // Global keyboard shortcuts (renderer window + forwarded from active WebContentsView)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return;
      if (workspaceBlocked || modal || screenPicker || shutdownMessage) return;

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
      } else if (!e.shiftKey && lower === 'f' && activeAccountId && !isActiveNativeZalo) {
        e.preventDefault();
        handleShortcutAction({ type: 'toggle-find' });
      } else if (lower === 'r' && activeAccountId && !isActiveNativeZalo) {
        e.preventDefault();
        handleShortcutAction({ type: 'reload', ignoreCache: e.shiftKey });
      } else if (!e.shiftKey && e.key === ',') {
        e.preventDefault();
        handleShortcutAction({ type: 'open-settings' });
      } else if ((e.key === '=' || e.key === '+') && activeAccountId && !isActiveNativeZalo) {
        e.preventDefault();
        handleShortcutAction({ type: 'zoom', deltaOrReset: 0.1 });
      } else if (!e.shiftKey && e.key === '-' && activeAccountId && !isActiveNativeZalo) {
        e.preventDefault();
        handleShortcutAction({ type: 'zoom', deltaOrReset: -0.1 });
      } else if (!e.shiftKey && e.key === '0' && activeAccountId && !isActiveNativeZalo) {
        e.preventDefault();
        handleShortcutAction({ type: 'zoom', deltaOrReset: 'reset' });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    const unsubShortcut = window.sageApi.onShortcut(handleShortcutAction);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unsubShortcut();
    };
  }, [
    activeAccountId,
    handleShortcutAction,
    isActiveNativeZalo,
    modal,
    platformAccounts.length,
    screenPicker,
    shutdownMessage,
    workspaceBlocked
  ]);

  return (
    <>
      <LiquidGlassFilter />
      <AmbientAurora activePlatform={activePlatform} />

      <div className="app-shell">
        <PlatformRail
          activePlatform={activePlatform}
          accounts={accounts}
          statuses={statuses}
          vaultStatus={vaultStatus}
          stretchIntensity={settings.liquidStretchIntensity}
          onSelectPlatform={handleSelectPlatform}
          onOpenAddAccount={() => setModal({ kind: 'add-account' })}
          onOpenVault={() => setModal({ kind: 'vault' })}
          onOpenSettings={() => setModal({ kind: 'settings' })}
        />

        <AccountBar
          activePlatform={activePlatform}
          platformAccounts={platformAccounts}
          activeAccountId={activeAccountId}
          statuses={statuses}
          vaultStatus={vaultStatus}
          theme={settings.theme}
          stretchIntensity={settings.liquidStretchIntensity}
          isMaximized={isMaximized}
          onSelectAccount={handleSelectAccount}
          onOpenAddAccount={() => setModal({ kind: 'add-account' })}
          onEditAccount={(account) => setModal({ kind: 'edit-account', account })}
          onToggleMute={(acc) => handleUpdateAccount({ id: acc.id, muted: !acc.muted })}
          onBack={() => window.sageApi.goBackActive()}
          onForward={() => window.sageApi.goForwardActive()}
          onReload={() => window.sageApi.reloadActive(false)}
          onToggleFind={() => {
            if (isActiveNativeZalo) return;
            setFindOpen((prev) => {
              if (prev) {
                setFindQuery('');
                window.sageApi.stopFindInActive();
              }
              return !prev;
            });
          }}
          onToggleNativeDetach={async (accountId) => {
            const detached = await window.sageApi.toggleNativeZaloDetach(accountId);
            pushToast(
              'info',
              detached
                ? 'Đã tách cửa sổ Zalo PC ra ngoài'
                : 'Đã ghép lại cửa sổ Zalo PC vào khung Liquid Glass'
            );
          }}
          onRestartNativeZalo={async (accountId) => {
            pushToast('info', 'Đang khởi động lại ứng dụng Zalo PC...');
            await window.sageApi.restartNativeZalo(accountId);
          }}
          onCloseExternalZalo={async () => {
            const count = await window.sageApi.closeExternalStandaloneZalo();
            if (count > 0) {
              pushToast(
                'success',
                `Đã đóng ${count} cửa sổ Zalo PC trùng bên ngoài — đang khởi động lại phiên Zalo mượt mà!`
              );
              if (activeAccountId) {
                await window.sageApi.restartNativeZalo(activeAccountId);
              }
            }
          }}
          onSyncNow={handleSyncAll}
          onToggleTheme={() =>
            handleUpdateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
          }
          onMinimize={() => window.sageApi.windowMinimize()}
          onMaximizeToggle={async () => {
            const max = await window.sageApi.windowMaximizeToggle();
            setIsMaximized(max);
          }}
          onClose={() => window.sageApi.windowClose()}
        />

        {/* Main Viewport Stage */}
        <main ref={stageRef} className="shell-stage">
          {!activeAccountId && (
            <EmptyStage
              platform={activePlatform}
              dataStoragePath={settings.dataStoragePath}
              vaultStatus={vaultStatus}
              onAddAccount={() => setModal({ kind: 'add-account' })}
              onOpenVault={() => setModal({ kind: 'vault' })}
              onOpenStorageSettings={() => setModal({ kind: 'settings', tab: 'storage' })}
            />
          )}

          {/* Subtle frosted frame when WebContentsView or Native Zalo PC is launching / detached */}
          {activeAccountId && (
            <div
              className="liquid-glass"
              style={{
                width: '100%',
                height: '100%',
                borderRadius: 'var(--viewport-radius)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 14,
                padding: 28,
                textAlign: 'center',
                color: 'var(--text-secondary)',
                fontSize: 13.5
              }}
            >
              {isActiveNativeZalo ? (
                activeStatusObj?.nativeError ? (
                  <>
                    <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--status-warn)' }}>
                      Chưa mở được Zalo PC App
                    </div>
                    <div style={{ maxWidth: 460, fontSize: 13, lineHeight: 1.6 }}>
                      {activeStatusObj.nativeError}
                    </div>
                    <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
                      <button
                        type="button"
                        className="glass-btn glass-btn-primary"
                        onClick={() => window.sageApi.restartNativeZalo(activeAccountId)}
                      >
                        <RefreshCw size={15} />
                        <span>Thử mở lại Zalo PC</span>
                      </button>
                      <button
                        type="button"
                        className="glass-btn"
                        onClick={() => setModal({ kind: 'settings', tab: 'behavior' })}
                      >
                        Chọn đường dẫn Zalo.exe
                      </button>
                    </div>
                  </>
                ) : activeStatusObj?.nativeDetached ? (
                  <>
                    <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
                      {activeAccountObj?.name} đang mở ở cửa sổ Zalo PC riêng
                    </div>
                    <button
                      type="button"
                      className="glass-btn glass-btn-primary"
                      onClick={() => window.sageApi.toggleNativeZaloDetach(activeAccountId)}
                    >
                      <ExternalLink size={15} />
                      <span>Ghép lại vào khung Liquid Glass</span>
                    </button>
                  </>
                ) : activeStatusObj?.loading || !activeStatusObj?.mounted ? (
                  <>
                    <RefreshCw size={24} className="spin" style={{ color: 'var(--status-sync)' }} />
                    <div style={{ fontSize: 14.5, fontWeight: 650, color: 'var(--text-primary)' }}>
                      Đang mở ứng dụng Zalo PC chính chủ ({activeAccountObj?.name})...
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                      Cửa sổ Zalo.exe độc lập sẽ tự động ghép vào khung kính trong giây lát.
                    </div>
                    {!activeStatusObj?.loading && (
                      <button
                        type="button"
                        className="glass-btn"
                        onClick={() => window.sageApi.restartNativeZalo(activeAccountId)}
                      >
                        <RefreshCw size={14} />
                        <span>Mở lại Zalo PC</span>
                      </button>
                    )}
                  </>
                ) : (
                  <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                    Zalo PC đang hoạt động — nhấn biểu tượng tải lại nếu cửa sổ bị thu nhỏ.
                  </span>
                )
              ) : (
                <span>Đang kết nối phiên riêng biệt...</span>
              )}
            </div>
          )}

          {findOpen && activeAccountId && !isActiveNativeZalo && (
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

      {/* Liquid Glass Modals */}
      <AnimatePresence>
        {modal?.kind === 'add-account' && (
          <AccountModal
            key="add-account"
            mode="create"
            initialPlatform={activePlatform}
            zaloInstall={zaloInstall}
            backdropDataUrl={backdropDataUrl}
            stretchIntensity={settings.liquidStretchIntensity}
            onClose={() => setModal(null)}
            onCreate={handleCreateAccount}
            onUpdate={handleUpdateAccount}
          />
        )}

        {modal?.kind === 'edit-account' && (
          <AccountModal
            key={`edit-${modal.account.id}`}
            mode="edit"
            initialPlatform={modal.account.platform}
            editingAccount={modal.account}
            zaloInstall={zaloInstall}
            backdropDataUrl={backdropDataUrl}
            stretchIntensity={settings.liquidStretchIntensity}
            onClose={() => setModal(null)}
            onCreate={handleCreateAccount}
            onUpdate={handleUpdateAccount}
            onDelete={handleDeleteAccount}
          />
        )}

        {modal?.kind === 'vault' && (
          <VaultModal
            key="vault-modal"
            accounts={accounts}
            statuses={statuses}
            vaultStatus={vaultStatus}
            dataStoragePath={settings.dataStoragePath}
            backdropDataUrl={backdropDataUrl}
            onClose={() => setModal(null)}
            onOpenDataFolder={() => window.sageApi.openDataFolder()}
            onOpenStorageSettings={() => setModal({ kind: 'settings', tab: 'storage' })}
            onToggleNetworkVault={handleToggleNetworkVault}
            onSetVaultPath={handleSetVaultPath}
            onBrowseFolder={() => window.sageApi.browseNetworkFolder()}
            onSyncAll={handleSyncAll}
            onSyncAccount={async (id) => {
              const res = await window.sageApi.syncAccountNow(id);
              if (res.success) {
                pushToast('success', 'Đã đồng bộ dữ liệu tài khoản lên ổ đĩa Network');
              } else {
                pushToast('warning', res.error || 'Đồng bộ chưa thành công');
              }
            }}
            onImportFromVault={async () => {
              const imported = await window.sageApi.importAccountsFromVault();
              if (imported.length > 0) {
                setAccounts((prev) => [...prev, ...imported]);
                pushToast('success', `Đã khôi phục ${imported.length} tài khoản từ ổ đĩa Network`);
              } else {
                pushToast('info', 'Không tìm thấy tài khoản mới nào trong Vault');
              }
              return imported.length;
            }}
            onRestoreSnapshot={async (accountId, snapshotId) => {
              const ok = await window.sageApi.restoreAccountSnapshot(accountId, snapshotId);
              if (ok) {
                pushToast('success', 'Đã khôi phục phiên & lịch sử chat từ bản sao lưu');
              } else {
                pushToast('warning', 'Không thể khôi phục bản sao lưu này');
              }
              return ok;
            }}
            onOpenVaultFolder={(sub) => window.sageApi.openVaultFolder(sub)}
          />
        )}

        {modal?.kind === 'settings' && (
          <SettingsModal
            key={`settings-modal-${modal.tab || 'appearance'}`}
            settings={settings}
            localDrives={storageSetup.localDrives}
            zaloInstall={zaloInstall}
            appVersion={appVersion}
            chromiumVersion={chromiumVersion}
            backdropDataUrl={backdropDataUrl}
            initialTab={modal.tab || 'appearance'}
            onClose={() => setModal(null)}
            onUpdateSettings={handleUpdateSettings}
            onConfigureStorage={handleConfigureStorage}
            onBrowseLocalFolder={() => window.sageApi.browseLocalFolder()}
            onOpenDataFolder={() => window.sageApi.openDataFolder()}
            onRefreshLocalDrives={handleRefreshLocalDrives}
            onToggleNetworkVault={handleToggleNetworkVault}
            onBrowseZaloExe={async () => {
              const picked = await window.sageApi.browseZaloExecutable();
              if (picked) {
                const info = await window.sageApi.detectZaloInstall();
                setZaloInstall(info);
                setSettings((prev) => ({ ...prev, zaloExecutablePath: picked }));
                pushToast('success', `Đã chọn ứng dụng Zalo PC: ${picked}`);
              }
            }}
            onRedetectZaloExe={async () => {
              const info = await window.sageApi.detectZaloInstall();
              setZaloInstall(info);
              pushToast(
                info.found ? 'success' : 'warning',
                info.found
                  ? `Đã phát hiện ${info.versionLabel}`
                  : 'Chưa tìm thấy Zalo.exe trên máy'
              );
            }}
            onOpenVault={() => setModal({ kind: 'vault' })}
            onOpenDevTools={() => {
              setModal(null);
              window.sageApi.openDevToolsActive();
            }}
          />
        )}

        {screenPicker && (
          <ScreenPickerModal
            key={screenPicker.requestId}
            request={screenPicker}
            backdropDataUrl={backdropDataUrl}
            onResolve={(selection) => {
              window.sageApi.resolveScreenPicker(screenPicker.requestId, selection);
              setScreenPicker(null);
            }}
          />
        )}
      </AnimatePresence>

      {/* First-Run Local Storage Setup Overlay (Choose Drive C: or D:, Optional Network Drive off by default) */}
      {ready && storageSetup.required && (
        <StorageSetupOverlay
          setup={storageSetup}
          isMaximized={isMaximized}
          onComplete={handleConfigureStorage}
          onBrowseLocalFolder={() => window.sageApi.browseLocalFolder()}
          onBrowseNetworkFolder={() => window.sageApi.browseNetworkFolder()}
          onRefreshDrives={handleRefreshLocalDrives}
          onMinimize={() => window.sageApi.windowMinimize()}
          onMaximizeToggle={async () => {
            const max = await window.sageApi.windowMaximizeToggle();
            setIsMaximized(max);
          }}
          onQuit={() => window.sageApi.quitApp()}
        />
      )}

      {/* Strict Network Drive Gate Overlay (ONLY active when user explicitly enabled Network Vault) */}
      {ready && !storageSetup.required && settings.networkVaultEnabled && networkGate.mode !== 'connected' && (
        <NetworkGateOverlay
          gate={networkGate}
          isMaximized={isMaximized}
          onReconnect={async () => {
            const res = await window.sageApi.reconnectNetwork();
            setNetworkGate(res);
            if (res.mode !== 'connected') {
              pushToast('warning', res.reason || 'Vẫn chưa kết nối được ổ đĩa Network');
            }
          }}
          onBrowseNetworkFolder={async () => {
            const picked = await window.sageApi.browseNetworkFolder();
            if (picked) {
              await handleSetVaultPath(picked);
            }
          }}
          onSelectDriveRoot={async (vaultPath) => {
            await handleSetVaultPath(vaultPath);
          }}
          onSwitchToLocalMode={async () => {
            await handleToggleNetworkVault(false);
          }}
          onMinimize={() => window.sageApi.windowMinimize()}
          onMaximizeToggle={async () => {
            const max = await window.sageApi.windowMaximizeToggle();
            setIsMaximized(max);
          }}
          onQuit={() => window.sageApi.quitApp()}
        />
      )}

      {/* Graceful Shutdown Network Vault Sync Overlay */}
      <AnimatePresence>
        {shutdownMessage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 200,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'var(--shutdown-scrim-bg)',
              backdropFilter: 'blur(26px)'
            }}
          >
            <div
              className="liquid-glass-strong"
              style={{
                padding: '24px 30px',
                borderRadius: 22,
                display: 'flex',
                alignItems: 'center',
                gap: 14
              }}
            >
              <RefreshCw size={22} className="spin" style={{ color: 'var(--status-sync)' }} />
              <div>
                <div style={{ fontSize: 15, fontWeight: 700 }}>Đang lưu dữ liệu an toàn</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                  {shutdownMessage}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating Liquid Glass Toasts */}
      <div
        style={{
          position: 'fixed',
          top: 14,
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 180,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 6,
          pointerEvents: 'none'
        }}
      >
        <AnimatePresence>
          {toasts.slice(-1).map((t) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: -12, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.95 }}
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              className="liquid-glass-strong"
              style={{
                height: 44,
                padding: '0 16px',
                borderRadius: 99,
                fontSize: 12.5,
                fontWeight: 550,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                maxWidth: 480,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis'
              }}
            >
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 99,
                  flexShrink: 0,
                  background:
                    t.kind === 'success'
                      ? 'var(--status-ok)'
                      : t.kind === 'warning'
                        ? 'var(--status-warn)'
                        : 'var(--status-sync)'
                }}
              />
              <span>{t.text}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </>
  );
};

export default App;
