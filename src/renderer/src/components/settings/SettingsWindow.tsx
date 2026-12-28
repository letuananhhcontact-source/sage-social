import React, { useState } from 'react';
import { HardDrive, History, Keyboard, Monitor, Moon, Palette, Settings2, Sun } from 'lucide-react';
import type { AppSettings, ThemeMode, ZaloInstallInfo } from '@shared/types';
import type { LiquidStretchIntensity } from '../liquid/LiquidSlidingGroup';
import { LiquidSlidingGroup } from '../liquid/LiquidSlidingGroup';
import { Group, Row, Segmented, Switch } from '../ui/Controls';
import { CloseButton, Sheet } from '../ui/Sheet';
import { BackupsPage, type BackupsPageProps } from './BackupsPage';
import { StoragePage, type StoragePageProps } from './StoragePage';

export type SettingsTab = 'appearance' | 'storage' | 'backups' | 'general' | 'shortcuts';

interface SettingsWindowProps extends StoragePageProps, BackupsPageProps {
  tab: SettingsTab;
  zaloInstall: ZaloInstallInfo;
  appVersion: string;
  chromiumVersion: string;
  backdrop: string | null;
  onClose: () => void;
  onBrowseZaloExe: () => Promise<void>;
  onRedetectZaloExe: () => Promise<void>;
  /** Windows keeps notifications off the screen. */
  doNotDisturb: boolean;
  onTestNotifications: () => void;
  onOpenDevTools: () => void;
}

const TABS: { id: SettingsTab; label: string; color: string; icon: React.ReactNode }[] = [
  { id: 'appearance', label: 'Giao diện', color: '#0a7aff', icon: <Palette size={14} /> },
  { id: 'storage', label: 'Lưu trữ', color: '#6e6e73', icon: <HardDrive size={14} /> },
  { id: 'backups', label: 'Đồng bộ và bản lưu', color: '#28a745', icon: <History size={14} /> },
  { id: 'general', label: 'Chung', color: '#6e6e73', icon: <Settings2 size={14} /> },
  { id: 'shortcuts', label: 'Phím tắt', color: '#d9730d', icon: <Keyboard size={14} /> }
];

const SHORTCUTS: [string, string][] = [
  ['Ctrl 1 đến Ctrl 9', 'Chuyển nền tảng, theo thứ tự trên thanh bên'],
  ['Ctrl Tab', 'Tài khoản kế tiếp trong cùng nền tảng'],
  ['Ctrl N', 'Thêm tài khoản'],
  ['Ctrl F', 'Tìm trong trang'],
  ['Ctrl R', 'Tải lại trang'],
  ['Ctrl +, Ctrl −, Ctrl 0', 'Phóng to, thu nhỏ, cỡ gốc'],
  ['Ctrl ,', 'Mở Cài đặt']
];

export const SettingsWindow: React.FC<SettingsWindowProps> = (props) => {
  const { settings, onUpdateSettings, onClose, zaloInstall } = props;
  const [tab, setTab] = useState<SettingsTab>(props.tab);
  const current = TABS.find((t) => t.id === tab)!;

  return (
    <Sheet title="Cài đặt" width={820} backdrop={props.backdrop} onClose={onClose} bare>
      <nav className="prefs-nav" aria-label="Mục cài đặt">
        <LiquidSlidingGroup
          activeId={tab}
          axis="vertical"
          radius={8}
          stretchIntensity={settings.liquidStretchIntensity}
          className="prefs-list"
        >
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              data-liquid-id={item.id}
              className="prefs-item"
              aria-current={item.id === tab ? 'page' : undefined}
              onClick={() => setTab(item.id)}
            >
              <span className="prefs-icon" style={{ background: item.color }}>
                {item.icon}
              </span>
              {item.label}
            </button>
          ))}
        </LiquidSlidingGroup>
        <p className="prefs-version">
          Sage Social {props.appVersion}
          <br />
          Chromium {props.chromiumVersion.split('.')[0]}
        </p>
      </nav>

      <div className="prefs-page">
        <header className="prefs-head">
          <h2>{current.label}</h2>
          <CloseButton onClick={onClose} />
        </header>
        <div className="prefs-body scroll" key={tab}>
          {tab === 'appearance' && (
            <>
              <Group>
                <Row title="Chế độ">
                  <Segmented<ThemeMode>
                    label="Chế độ sáng tối"
                    value={settings.theme}
                    stretch={settings.liquidStretchIntensity}
                    options={[
                      { id: 'light', label: 'Sáng', icon: <Sun size={14} /> },
                      { id: 'dark', label: 'Tối', icon: <Moon size={14} /> },
                      { id: 'system', label: 'Theo Windows', icon: <Monitor size={14} /> }
                    ]}
                    onChange={(theme) => onUpdateSettings({ theme })}
                  />
                </Row>
                <Row
                  title="Khung cùng màu với tài khoản"
                  detail="Khung cửa sổ sáng, tối và lấy màu theo tài khoản đang mở, để hai phần liền nhau."
                >
                  <Switch
                    label="Khung cùng màu với tài khoản"
                    checked={settings.matchAccountSurface}
                    onChange={(value) => onUpdateSettings({ matchAccountSurface: value })}
                  />
                </Row>
              </Group>
              <Group
                title="Kính lỏng"
                footer="Trang web tự sáng tối theo app nếu trong trang đang để tự động. Zalo, WhatsApp, Telegram và LINE đổi trong cài đặt của chính ứng dụng; chọn Theo hệ thống thì ứng dụng đi theo Windows."
              >
                <Row
                  title="Chuyển động"
                  detail="Độ đàn hồi của kính khi trượt. Cài đặt này không phụ thuộc hiệu ứng của Windows."
                >
                  <Segmented<LiquidStretchIntensity>
                    label="Chuyển động"
                    value={settings.liquidStretchIntensity}
                    stretch={settings.liquidStretchIntensity}
                    options={[
                      { id: 'off', label: 'Tắt' },
                      { id: 'subtle', label: 'Nhẹ' },
                      { id: 'fluid', label: 'Vừa' },
                      { id: 'vivid', label: 'Mạnh' }
                    ]}
                    onChange={(value) => onUpdateSettings({ liquidStretchIntensity: value })}
                  />
                </Row>
                <Row title="Giảm trong suốt" detail="Thay kính bằng nền đặc, dễ đọc và nhẹ máy hơn.">
                  <Switch
                    label="Giảm trong suốt"
                    checked={settings.reduceTransparency}
                    onChange={(value) => onUpdateSettings({ reduceTransparency: value })}
                  />
                </Row>
              </Group>
            </>
          )}

          {tab === 'storage' && <StoragePage {...props} />}
          {tab === 'backups' && <BackupsPage {...props} />}

          {tab === 'general' && (
            <>
              <Group>
                <Row
                  title="Chạy nền khi đóng cửa sổ"
                  detail="Zalo và các tài khoản vẫn nhận tin. Muốn thoát hẳn, bấm chuột phải vào biểu tượng ở khay hệ thống."
                >
                  <Switch
                    label="Chạy nền khi đóng cửa sổ"
                    checked={settings.minimizeToTray}
                    onChange={(value) => onUpdateSettings({ minimizeToTray: value })}
                  />
                </Row>
                <Row
                  title="Mở liên kết ngoài bằng trình duyệt"
                  detail="Đăng nhập và cuộc gọi vẫn mở trong app."
                >
                  <Switch
                    label="Mở liên kết ngoài bằng trình duyệt"
                    checked={settings.openExternalLinksInBrowser}
                    onChange={(value) => onUpdateSettings({ openExternalLinksInBrowser: value })}
                  />
                </Row>
              </Group>
              <Group title="Thông báo">
                <Row
                  title="Thử thông báo"
                  detail="Mỗi tài khoản hiện một thông báo mẫu, có tên và ảnh đại diện của tài khoản đó."
                >
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={props.onTestNotifications}
                  >
                    Thử
                  </button>
                </Row>
                <Row
                  title="Hiện cả khi Không làm phiền"
                  detail={
                    props.doNotDisturb
                      ? 'Windows đang bật Không làm phiền. Bật mục này để tin nhắn mới vẫn hiện ở góc màn hình.'
                      : 'Khi Windows bật Không làm phiền, tin nhắn mới vẫn hiện ở góc màn hình.'
                  }
                >
                  <Switch
                    label="Hiện cả khi Không làm phiền"
                    checked={settings.alertsInDoNotDisturb}
                    onChange={(value) => onUpdateSettings({ alertsInDoNotDisturb: value })}
                  />
                </Row>
                <Row
                  title="Cho phép trong Windows"
                  detail="Nếu không thấy thông báo, kiểm tra Sage Social đã được bật trong danh sách."
                >
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={() => void window.sageApi.openNotificationSettings()}
                  >
                    Mở cài đặt
                  </button>
                </Row>
              </Group>
              <Group title="Zalo PC">
                <Row
                  title={zaloInstall.found ? zaloInstall.versionLabel : 'Chưa tìm thấy Zalo.exe'}
                  detail={zaloInstall.found ? <code>{zaloInstall.executablePath}</code> : undefined}
                >
                  <button type="button" className="btn btn-small" onClick={props.onRedetectZaloExe}>
                    Tìm lại
                  </button>
                  <button type="button" className="btn btn-small" onClick={props.onBrowseZaloExe}>
                    Chọn…
                  </button>
                </Row>
              </Group>
              <Group title="Kỹ thuật">
                <Row title="Công cụ cho nhà phát triển" detail="Mở DevTools của tài khoản đang xem.">
                  <button type="button" className="btn btn-small" onClick={props.onOpenDevTools}>
                    Mở
                  </button>
                </Row>
              </Group>
            </>
          )}

          {tab === 'shortcuts' && (
            <Group>
              {SHORTCUTS.map(([keys, label]) => (
                <Row key={keys} title={label}>
                  <kbd>{keys}</kbd>
                </Row>
              ))}
            </Group>
          )}
        </div>
      </div>
    </Sheet>
  );
};
