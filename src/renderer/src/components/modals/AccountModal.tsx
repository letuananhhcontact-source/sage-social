import React, { useEffect, useState } from 'react';
import {
  ACCOUNT_ACCENT_SWATCHES,
  accountKind,
  accountUsingApp,
  browserSignInOf,
  desktopAppOf,
  normalizeSiteUrl,
  PLATFORM_ORDER,
  PLATFORMS
} from '@shared/platforms';
import type {
  CreateAccountInput,
  PlatformId,
  SocialAccount,
  UpdateAccountInput,
  ZaloInstallInfo
} from '@shared/types';
import { errorText } from '../../lib/format';
import { PlatformIcon } from '../icons/PlatformIcons';
import { LiquidSlidingGroup, type LiquidStretchIntensity } from '../liquid/LiquidSlidingGroup';
import { Group, Notice, Row, Segmented, Switch } from '../ui/Controls';
import { Sheet } from '../ui/Sheet';

interface AccountModalProps {
  initialPlatform: PlatformId;
  account?: SocialAccount;
  accounts: SocialAccount[];
  zaloInstall: ZaloInstallInfo;
  backdrop: string | null;
  stretch: LiquidStretchIntensity;
  onClose: () => void;
  onCreate: (input: CreateAccountInput) => Promise<void>;
  onUpdate: (input: UpdateAccountInput) => Promise<void>;
  onDelete: (accountId: string, deleteNetworkData: boolean) => Promise<void>;
}

/** The usual way to open a platform, unless another account already holds its only sign-in. */
function firstFreeVariant(platform: PlatformId, accounts: SocialAccount[]): string {
  const { variants } = PLATFORMS[platform];
  return (variants.find((v) => !accountUsingApp(accounts, v.id)) ?? variants[0]).id;
}

export const AccountModal: React.FC<AccountModalProps> = ({
  initialPlatform,
  account,
  accounts,
  zaloInstall,
  backdrop,
  stretch,
  onClose,
  onCreate,
  onUpdate,
  onDelete
}) => {
  const [platform, setPlatform] = useState<PlatformId>(account?.platform || initialPlatform);
  const definition = PLATFORMS[platform];
  const [name, setName] = useState(account?.name || '');
  const [variantId, setVariantId] = useState(
    account?.variantId || firstFreeVariant(platform, accounts)
  );
  const [siteUrl, setSiteUrl] = useState(account?.customUrl || '');
  const [accentColor, setAccentColor] = useState(account?.accentColor || definition.accentHex);
  const [keepAlive, setKeepAlive] = useState(account?.keepAlive ?? definition.keepAliveDefault);
  const [proxyEnabled, setProxyEnabled] = useState(account?.proxy.enabled || false);
  const [proxyRules, setProxyRules] = useState(account?.proxy.rules || '');
  const [confirming, setConfirming] = useState<'delete' | 'reset' | null>(null);
  const [deleteNetworkCopy, setDeleteNetworkCopy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [installedApps, setInstalledApps] = useState<Record<string, boolean>>();

  const variant = definition.variants.find((v) => v.id === variantId) || definition.variants[0];
  const app = desktopAppOf({ platform, variantId: variant.id });
  const appUser = accountUsingApp(accounts, variant.id, account?.id);
  // The edited account changes while the sheet is open, when its picture does.
  const { avatar: picture, avatarKey } = accounts.find((a) => a.id === account?.id) ?? {};
  const picksPicture = Boolean(app) || (Boolean(picture) && avatarKey === 'manual');

  useEffect(() => {
    void window.sageApi.detectDesktopApps().then(setInstalledApps);
  }, []);

  const choosePlatform = (next: PlatformId): void => {
    setPlatform(next);
    setVariantId(firstFreeVariant(next, accounts));
    setAccentColor(PLATFORMS[next].accentHex);
    setKeepAlive(PLATFORMS[next].keepAliveDefault);
  };

  const run = async (work: () => Promise<unknown>, fallback: string): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      await work();
      onClose();
    } catch (err) {
      setError(errorText(err, fallback));
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent): void => {
    e.preventDefault();
    const customUrl = platform === 'web' ? normalizeSiteUrl(siteUrl) : undefined;
    if (customUrl === null) {
      setError('Địa chỉ trang web chưa đúng. Ví dụ: banhang.shopee.vn');
      return;
    }
    const defaultName = customUrl
      ? new URL(customUrl).hostname.replace(/^www\./, '')
      : definition.name;
    const shared = {
      variantId: variant.id,
      customUrl,
      accentColor,
      keepAlive,
      proxy: { enabled: proxyEnabled, rules: proxyRules.trim() }
    };
    void run(
      () =>
        account
          ? onUpdate({ id: account.id, name: name.trim() || account.name, ...shared })
          : onCreate({ platform, name: name.trim() || defaultName, ...shared }),
      'Chưa lưu được tài khoản.'
    );
  };

  return (
    <Sheet
      title={account ? account.name : 'Thêm tài khoản'}
      width={560}
      backdrop={backdrop}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Hủy
          </button>
          <button
            type="submit"
            form="account-form"
            className="btn btn-primary"
            disabled={busy || Boolean(appUser)}
          >
            {account ? 'Lưu' : 'Thêm và mở'}
          </button>
        </>
      }
    >
      <form id="account-form" className="form" onSubmit={submit}>
        {!account && (
          <LiquidSlidingGroup
            activeId={platform}
            axis="horizontal"
            radius={12}
            stretchIntensity={stretch}
            className="platform-picker"
            role="radiogroup"
            label="Nền tảng"
          >
            {PLATFORM_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={id === platform}
                data-liquid-id={id}
                className="platform-option"
                onClick={() => choosePlatform(id)}
              >
                <PlatformIcon platform={id} size={28} active />
                {PLATFORMS[id].name}
              </button>
            ))}
          </LiquidSlidingGroup>
        )}

        {platform === 'web' && (
          <label className="form-field">
            <span>Địa chỉ trang web</span>
            <input
              type="text"
              inputMode="url"
              className="field"
              value={siteUrl}
              autoFocus={!account}
              spellCheck={false}
              placeholder="banhang.shopee.vn"
              onChange={(e) => setSiteUrl(e.target.value)}
            />
            <p className="help">{variant.description}</p>
          </label>
        )}

        <label className="form-field">
          <span>Tên hiển thị</span>
          <input
            type="text"
            className="field"
            value={name}
            autoFocus={!account && platform !== 'web'}
            placeholder={platform === 'web' ? 'Ví dụ: Shopee bán hàng' : `Ví dụ: ${definition.name} bán hàng`}
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        {definition.variants.length > 1 && (
          <div className="form-field">
            <span>Kiểu mở</span>
            <Segmented
              label="Kiểu mở"
              value={variant.id}
              stretch={stretch}
              options={definition.variants.map((v) => ({ id: v.id, label: v.label }))}
              onChange={setVariantId}
            />
            <p className="help">{variant.description}</p>
            {variant.id === 'zalo-native' && !zaloInstall.found && (
              <Notice tone="warn">
                Chưa tìm thấy Zalo PC trên máy. Hãy cài Zalo, hoặc chọn Zalo.exe trong Cài đặt, mục Chung.
              </Notice>
            )}
            {app && appUser && (
              <Notice tone="warn">
                {appUser.name} đang dùng ứng dụng {app.name}. Hãy chọn kiểu mở khác cho tài khoản này.
              </Notice>
            )}
            {app && !appUser && installedApps?.[app.variantId] === false && (
              <Notice tone="warn">
                Máy này chưa cài {app.name}.{' '}
                <button
                  type="button"
                  className="link"
                  onClick={() => void window.sageApi.openAppDownload(app.variantId)}
                >
                  Mở trang tải {app.name}
                </button>
              </Notice>
            )}
          </div>
        )}

        <div className="form-field">
          <span>Màu đại diện</span>
          <div className="swatches" role="radiogroup" aria-label="Màu đại diện">
            {ACCOUNT_ACCENT_SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                role="radio"
                aria-checked={accentColor.toLowerCase() === hex.toLowerCase()}
                aria-label={`Màu ${hex}`}
                className="swatch"
                style={{ background: hex, color: hex }}
                onClick={() => setAccentColor(hex)}
              />
            ))}
          </div>
        </div>

        {account && picksPicture && (
          <Group>
            <Row
              title="Ảnh đại diện"
              detail={
                picture || !app
                  ? undefined
                  : `${app.name} không cho app khác đọc ảnh đại diện. Bạn có thể chọn một ảnh trên máy.`
              }
            >
              <div className="btn-row">
                {picture && (
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={() => void window.sageApi.clearAvatar(account.id)}
                  >
                    Bỏ ảnh
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() => {
                    setError('');
                    window.sageApi
                      .chooseAvatar(account.id)
                      .catch((err) => setError(errorText(err, 'Chưa đổi được ảnh.')));
                  }}
                >
                  {picture ? 'Đổi ảnh…' : 'Chọn ảnh…'}
                </button>
              </div>
            </Row>
          </Group>
        )}

        {account && variantId === account.variantId && browserSignInOf(account) && (
          <Group>
            <Row
              title="Đăng nhập bằng Chrome hoặc Edge"
              detail="Dùng khi trang báo lỗi lúc đăng nhập trong app."
            >
              <button
                type="button"
                className="btn btn-small"
                onClick={() => void window.sageApi.startBrowserSignIn(account.id)}
              >
                Mở trình duyệt
              </button>
            </Row>
          </Group>
        )}

        <Group>
          <Row
            title="Chạy nền và nhận thông báo"
            detail="Báo tin nhắn, cuộc gọi mới cả khi bạn chưa mở tài khoản này."
          >
            <Switch
              label="Chạy nền và nhận thông báo"
              checked={keepAlive}
              onChange={setKeepAlive}
            />
          </Row>
        </Group>

        {!app && (
          <Group>
            <Row title="Dùng proxy riêng">
              <Switch label="Dùng proxy riêng" checked={proxyEnabled} onChange={setProxyEnabled} />
            </Row>
            {proxyEnabled && (
              <div className="row">
                <input
                  type="text"
                  className="field"
                  aria-label="Địa chỉ proxy"
                  value={proxyRules}
                  placeholder="socks5://127.0.0.1:1080"
                  onChange={(e) => setProxyRules(e.target.value)}
                />
              </div>
            )}
          </Group>
        )}

        {account && (
          <Group>
            {accountKind(account) === 'zalo-pc' && (
              <Row
                title="Làm mới dữ liệu Zalo trên máy"
                detail="Khi Zalo kẹt ở Đang gửi hoặc lỗi đồng bộ. Phải đăng nhập lại sau đó."
              >
                {confirming === 'reset' ? (
                  <button
                    type="button"
                    className="btn btn-small btn-danger"
                    disabled={busy}
                    onClick={() =>
                      run(
                        () => window.sageApi.resetNativeZaloProfile(account.id),
                        'Chưa làm mới được dữ liệu Zalo.'
                      )
                    }
                  >
                    Làm mới, đăng nhập lại
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={() => setConfirming('reset')}
                  >
                    Làm mới…
                  </button>
                )}
              </Row>
            )}
            <Row title="Xóa tài khoản khỏi app">
              {confirming !== 'delete' && (
                <button
                  type="button"
                  className="btn btn-small btn-danger-plain"
                  onClick={() => setConfirming('delete')}
                >
                  Xóa…
                </button>
              )}
            </Row>
            {confirming === 'delete' && (
              <div className="row row-stack">
                <div className="inline-switch">
                  <Switch
                    label="Xóa cả bản lưu trên ổ Network"
                    checked={deleteNetworkCopy}
                    onChange={setDeleteNetworkCopy}
                  />
                  <span>Xóa cả bản lưu trên ổ Network</span>
                </div>
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={busy}
                    onClick={() =>
                      run(() => onDelete(account.id, deleteNetworkCopy), 'Chưa xóa được tài khoản.')
                    }
                  >
                    Xóa {account.name}
                  </button>
                  <button type="button" className="btn" onClick={() => setConfirming(null)}>
                    Giữ lại
                  </button>
                </div>
              </div>
            )}
          </Group>
        )}

        {error && <Notice tone="error">{error}</Notice>}
      </form>
    </Sheet>
  );
};
