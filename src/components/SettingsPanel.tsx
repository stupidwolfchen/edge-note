import { useEffect, useState } from 'react';
import {
  ArchiveRestore,
  ArrowLeft,
  CheckCircle2,
  Cloud,
  Download,
  FolderSync,
  HardDrive,
  Keyboard,
  Loader2,
  Monitor,
  Moon,
  RefreshCw,
  Sun,
  TriangleAlert,
} from 'lucide-react';
import {
  configureSync,
  exportFullArchive,
  importFullArchive,
  isTauriEnv,
  triggerSyncNow,
  updateLocalDeviceState,
  updatePreferences,
} from '../lib/api';
import { applyTheme, persistTheme } from '../lib/theme';
import type {
  DockEdge,
  LocalDeviceState,
  ReportFormat,
  SyncBackend,
  SyncedPreferences,
  SyncStatus,
  ThemeMode,
  ThemePreset,
} from '../types';

export interface SettingsPanelProps {
  preferences: SyncedPreferences;
  deviceState: LocalDeviceState;
  syncStatus: SyncStatus;
  onBack: () => void;
  onNotify: (msg: string) => void;
  onReload: () => void | Promise<void>;
}

const BACKENDS: Array<{
  key: SyncBackend;
  label: string;
  desc: string;
  icon: typeof HardDrive;
}> = [
  { key: 'local_only', label: '仅本机', desc: '离线安全存储', icon: HardDrive },
  { key: 'folder', label: '目录同步', desc: 'iCloud / OneDrive', icon: FolderSync },
  { key: 'webdav', label: 'WebDAV', desc: '坚果云 / 自建', icon: Cloud },
];

export function SettingsPanel({
  preferences,
  deviceState,
  syncStatus,
  onBack,
  onNotify,
  onReload,
}: SettingsPanelProps) {
  const [backend, setBackend] = useState<SyncBackend>(deviceState.syncBackend);
  const [folderPath, setFolderPath] = useState(deviceState.syncFolderPath ?? '');
  const [webdavUrl, setWebdavUrl] = useState(deviceState.webdavUrl ?? '');
  const [webdavUser, setWebdavUser] = useState(deviceState.webdavUsername ?? '');
  const [webdavPassword, setWebdavPassword] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);

  useEffect(() => {
    setBackend(deviceState.syncBackend);
    setFolderPath(deviceState.syncFolderPath ?? '');
    setWebdavUrl(deviceState.webdavUrl ?? '');
    setWebdavUser(deviceState.webdavUsername ?? '');
  }, [deviceState]);

  const handlePresetChange = async (preset: ThemePreset) => {
    persistTheme(preset, preferences.themeMode);
    applyTheme(preset, preferences.themeMode);
    await updatePreferences({ themePreset: preset });
    await onReload();
    onNotify(preset === 'paper' ? '已切换到「彩纸手账」' : '已切换到「青釉彩瓷」');
  };

  const handleModeChange = async (mode: ThemeMode) => {
    persistTheme(preferences.themePreset, mode);
    applyTheme(preferences.themePreset, mode);
    await updatePreferences({ themeMode: mode });
    await onReload();
  };

  const handleDockChange = async (dockEdge: DockEdge) => {
    await updateLocalDeviceState({ dockEdge });
    await onReload();
    onNotify(dockEdge === 'right' ? '抽屉已停靠到右侧' : '抽屉已停靠到左侧');
  };

  const handleSaveSync = async () => {
    setSyncBusy(true);
    try {
      const report = await configureSync({
        syncBackend: backend,
        syncFolderPath: backend === 'folder' ? folderPath.trim() || null : null,
        webdavUrl: backend === 'webdav' ? webdavUrl.trim() || null : null,
        webdavUsername: backend === 'webdav' ? webdavUser.trim() || null : null,
        webdavPassword: backend === 'webdav' ? webdavPassword || null : null,
      });
      await onReload();
      onNotify(report.status.message ?? '同步配置已保存');
    } catch (err) {
      onNotify(`保存同步失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSyncBusy(false);
    }
  };

  const handleSyncNow = async () => {
    setSyncBusy(true);
    try {
      const report = await triggerSyncNow();
      await onReload();
      onNotify(report.status.message ?? '同步完成');
    } catch (err) {
      onNotify(`同步失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSyncBusy(false);
    }
  };

  const handleExportArchive = async () => {
    try {
      let targetPath = `edgenote-backup-${new Date().toISOString().slice(0, 10)}.zip`;
      if (isTauriEnv()) {
        const dialogMod = await import('@tauri-apps/plugin-dialog');
        const chosen = await dialogMod.save({
          defaultPath: targetPath,
          filters: [{ name: 'EdgeNote Backup', extensions: ['zip'] }],
        });
        if (!chosen) return;
        targetPath = chosen;
      }
      const saved = await exportFullArchive(targetPath);
      onNotify(`已导出备份：${saved}`);
    } catch (err) {
      onNotify(`导出失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleImportArchive = async () => {
    try {
      let targetPath = 'edgenote-backup.zip';
      if (isTauriEnv()) {
        const dialogMod = await import('@tauri-apps/plugin-dialog');
        const chosen = await dialogMod.open({
          multiple: false,
          filters: [{ name: 'EdgeNote Backup', extensions: ['zip'] }],
        });
        if (!chosen || typeof chosen !== 'string') return;
        targetPath = chosen;
      }
      await importFullArchive(targetPath);
      await onReload();
      onNotify('备份已成功恢复');
    } catch (err) {
      onNotify(`导入失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const statusTone =
    syncStatus.state === 'error'
      ? {
          bg: 'var(--en-rose-soft)',
          text: 'var(--en-rose)',
          border: 'var(--en-rose-border)',
          icon: TriangleAlert,
          label: '异常',
        }
      : syncStatus.state === 'syncing'
        ? {
            bg: 'var(--en-sky-soft)',
            text: 'var(--en-sky)',
            border: 'var(--en-sky-border)',
            icon: Loader2,
            label: '同步中',
          }
        : {
            bg: 'var(--en-emerald-soft)',
            text: 'var(--en-emerald)',
            border: 'var(--en-emerald-border)',
            icon: CheckCircle2,
            label: '就绪',
          };
  const StatusIcon = statusTone.icon;

  return (
    <div className="en-animate-pop-in space-y-3 pb-3">
      {/* Header back bar */}
      <div className="flex items-center justify-between gap-2 pb-1">
        <button
          type="button"
          onClick={onBack}
          className="en-press inline-flex items-center gap-1.5 rounded-xl border border-en-border bg-en-surface px-2.5 py-1.5 text-xs font-bold text-en-ink hover:bg-en-surface-2"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          返回清单
        </button>
        <h2 className="text-sm font-bold text-en-ink">偏好设置</h2>
      </div>

      {/* Section 1: 停靠与外观 */}
      <section className="space-y-3 rounded-2xl border border-en-border bg-en-surface p-3 shadow-card">
        <div className="flex items-center gap-2">
          <span
            className="h-4 w-1.5 rounded-full"
            style={{ backgroundColor: 'var(--en-primary-vivid)' }}
            aria-hidden="true"
          />
          <h3 className="text-xs font-bold text-en-ink">1. 停靠与外观</h3>
        </div>

        {/* Dock edge */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-en-ink-2">贴边位置</span>
          <div className="inline-flex rounded-xl border border-en-border bg-en-bg p-0.5">
            {(['left', 'right'] as DockEdge[]).map((edge) => {
              const active = deviceState.dockEdge === edge;
              return (
                <button
                  key={edge}
                  type="button"
                  aria-pressed={active}
                  onClick={() => void handleDockChange(edge)}
                  className="en-press rounded-lg px-2.5 py-1 text-[11px] font-bold"
                  style={{
                    backgroundColor: active ? 'var(--en-primary-soft)' : 'transparent',
                    color: active ? 'var(--en-primary-text-soft)' : 'var(--en-muted)',
                  }}
                >
                  {edge === 'left' ? '左侧停靠' : '右侧停靠'}
                </button>
              );
            })}
          </div>
        </div>

        {/* Trigger mode */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-en-ink-2">展开方式</span>
          <div className="inline-flex rounded-xl border border-en-border bg-en-bg p-0.5">
            {[
              { value: false, label: '点击展开' },
              { value: true, label: '悬停 220ms' },
            ].map((opt) => {
              const active = deviceState.hoverToOpen === opt.value;
              return (
                <button
                  key={opt.label}
                  type="button"
                  aria-pressed={active}
                  onClick={async () => {
                    await updateLocalDeviceState({ hoverToOpen: opt.value });
                    await onReload();
                  }}
                  className="en-press rounded-lg px-2.5 py-1 text-[11px] font-bold"
                  style={{
                    backgroundColor: active ? 'var(--en-sky-soft)' : 'transparent',
                    color: active ? 'var(--en-sky)' : 'var(--en-muted)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Colorful Theme Preset Swatch Picker */}
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-en-ink-2">色彩主题</span>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                {
                  key: 'paper' as ThemePreset,
                  label: '彩纸手账',
                  desc: '暖米纸面 · 珊瑚活力',
                  dots: [
                    'var(--en-tag-coral-vivid)',
                    'var(--en-amber-vivid)',
                    'var(--en-emerald-vivid)',
                    'var(--en-violet-vivid)',
                  ],
                },
                {
                  key: 'celadon' as ThemePreset,
                  label: '青釉彩瓷',
                  desc: '清透冰青 · 翡翠点缀',
                  dots: [
                    'var(--en-celadon-accent-light)',
                    'var(--en-sky-vivid)',
                    'var(--en-amber-vivid)',
                    'var(--en-rose-vivid)',
                  ],
                },
              ]
            ).map((preset) => {
              const active = preferences.themePreset === preset.key;
              return (
                <button
                  key={preset.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => void handlePresetChange(preset.key)}
                  className="en-press flex flex-col items-start gap-1.5 rounded-xl border p-2.5 text-left"
                  style={{
                    backgroundColor: active ? 'var(--en-primary-soft)' : 'var(--en-bg)',
                    borderColor: active ? 'var(--en-primary-vivid)' : 'var(--en-border)',
                  }}
                >
                  <div className="flex items-center gap-1" aria-hidden="true">
                    {preset.dots.map((color, i) => (
                      <span
                        key={i}
                        className="h-3 w-3 rounded-full border border-en-surface"
                        style={{ backgroundColor: color, forcedColorAdjust: 'none' }}
                      />
                    ))}
                  </div>
                  <div>
                    <div className="text-xs font-bold text-en-ink">{preset.label}</div>
                    <div className="text-[10px] text-en-muted">{preset.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Color mode */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-en-ink-2">深浅模式</span>
          <div className="inline-flex rounded-xl border border-en-border bg-en-bg p-0.5">
            {(
              [
                { key: 'system' as ThemeMode, label: '系统', icon: Monitor },
                { key: 'light' as ThemeMode, label: '浅色', icon: Sun },
                { key: 'dark' as ThemeMode, label: '深色', icon: Moon },
              ]
            ).map((m) => {
              const active = preferences.themeMode === m.key;
              const Icon = m.icon;
              return (
                <button
                  key={m.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => void handleModeChange(m.key)}
                  className="en-press inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold"
                  style={{
                    backgroundColor: active ? 'var(--en-violet-soft)' : 'transparent',
                    color: active ? 'var(--en-violet)' : 'var(--en-muted)',
                  }}
                >
                  <Icon size={11} aria-hidden="true" />
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Global shortcut readout */}
        <div className="flex items-center justify-between rounded-xl border border-en-border bg-en-bg px-2.5 py-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-en-ink-2">
            <Keyboard size={13} aria-hidden="true" />
            全局唤出快捷键
          </span>
          <kbd className="rounded-lg border border-en-border-strong bg-en-surface px-2 py-0.5 font-mono text-[11px] font-bold text-en-ink">
            {deviceState.globalShortcut}
          </kbd>
        </div>
      </section>

      {/* Section 2: 同步与备份 */}
      <section className="space-y-3 rounded-2xl border border-en-border bg-en-surface p-3 shadow-card">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className="h-4 w-1.5 rounded-full"
              style={{ backgroundColor: 'var(--en-sky-vivid)' }}
              aria-hidden="true"
            />
            <h3 className="text-xs font-bold text-en-ink">2. 同步与备份</h3>
          </div>
          <span
            className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-bold"
            style={{
              backgroundColor: statusTone.bg,
              color: statusTone.text,
              borderColor: statusTone.border,
            }}
          >
            <StatusIcon
              size={11}
              className={syncStatus.state === 'syncing' ? 'animate-spin' : ''}
              aria-hidden="true"
            />
            {statusTone.label}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {BACKENDS.map((opt) => {
            const active = backend === opt.key;
            const Icon = opt.icon;
            return (
              <button
                key={opt.key}
                type="button"
                aria-pressed={active}
                onClick={() => setBackend(opt.key)}
                className="en-press flex flex-col items-center gap-1 rounded-xl border p-2 text-center"
                style={{
                  backgroundColor: active ? 'var(--en-sky-soft)' : 'var(--en-bg)',
                  borderColor: active ? 'var(--en-sky-vivid)' : 'var(--en-border)',
                  color: active ? 'var(--en-sky)' : 'var(--en-ink-2)',
                }}
              >
                <Icon size={14} aria-hidden="true" />
                <span className="text-[11px] font-bold">{opt.label}</span>
                <span className="text-[9.5px] text-en-muted">{opt.desc}</span>
              </button>
            );
          })}
        </div>

        {backend === 'folder' ? (
          <div className="space-y-1">
            <label htmlFor="sync-folder-path" className="text-[11px] font-semibold text-en-ink-2">
              同步目录路径
            </label>
            <input
              id="sync-folder-path"
              type="text"
              value={folderPath}
              onChange={(e) => setFolderPath(e.target.value)}
              placeholder="例如：~/Library/Mobile Documents/EdgeNote"
              className="w-full rounded-xl border border-en-border bg-en-bg px-2.5 py-1.5 text-xs text-en-ink placeholder:text-en-muted focus:border-en-sky-vivid focus:outline-none"
            />
          </div>
        ) : null}

        {backend === 'webdav' ? (
          <div className="space-y-2">
            <div>
              <label htmlFor="sync-webdav-url" className="text-[11px] font-semibold text-en-ink-2">
                WebDAV 地址
              </label>
              <input
                id="sync-webdav-url"
                type="url"
                value={webdavUrl}
                onChange={(e) => setWebdavUrl(e.target.value)}
                placeholder="https://dav.jianguoyun.com/dav/EdgeNote/"
                className="mt-0.5 w-full rounded-xl border border-en-border bg-en-bg px-2.5 py-1.5 text-xs text-en-ink placeholder:text-en-muted focus:border-en-sky-vivid focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <label htmlFor="sync-webdav-user" className="text-[11px] font-semibold text-en-ink-2">
                  账号
                </label>
                <input
                  id="sync-webdav-user"
                  type="text"
                  autoComplete="username"
                  value={webdavUser}
                  onChange={(e) => setWebdavUser(e.target.value)}
                  className="mt-0.5 w-full rounded-xl border border-en-border bg-en-bg px-2.5 py-1.5 text-xs text-en-ink focus:border-en-sky-vivid focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="sync-webdav-pass" className="text-[11px] font-semibold text-en-ink-2">
                  应用密码
                </label>
                <input
                  id="sync-webdav-pass"
                  type="password"
                  autoComplete="current-password"
                  value={webdavPassword}
                  onChange={(e) => setWebdavPassword(e.target.value)}
                  placeholder="留空保持不变"
                  className="mt-0.5 w-full rounded-xl border border-en-border bg-en-bg px-2.5 py-1.5 text-xs text-en-ink placeholder:text-en-muted focus:border-en-sky-vivid focus:outline-none"
                />
              </div>
            </div>
          </div>
        ) : null}

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={syncBusy}
            onClick={() => void handleSaveSync()}
            className="en-press flex-1 rounded-xl border border-en-border bg-en-bg px-3 py-1.5 text-xs font-bold text-en-ink hover:bg-en-surface-2 disabled:opacity-50"
          >
            保存配置
          </button>
          <button
            type="button"
            disabled={syncBusy}
            onClick={() => void handleSyncNow()}
            className="en-press inline-flex flex-1 items-center justify-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-bold disabled:opacity-50"
            style={{
              backgroundColor: 'var(--en-sky-soft)',
              color: 'var(--en-sky)',
              borderColor: 'var(--en-sky-border)',
            }}
          >
            <RefreshCw size={12} className={syncBusy ? 'animate-spin' : ''} aria-hidden="true" />
            立即同步
          </button>
        </div>

        {syncStatus.message ? (
          <p className="text-[11px] text-en-muted">{syncStatus.message}</p>
        ) : null}

        <div className="grid grid-cols-2 gap-2 border-t border-en-border pt-2.5">
          <button
            type="button"
            onClick={() => void handleExportArchive()}
            className="en-press inline-flex items-center justify-center gap-1.5 rounded-xl border border-en-border bg-en-bg px-2.5 py-1.5 text-xs font-semibold text-en-ink hover:bg-en-surface-2"
          >
            <Download size={13} aria-hidden="true" />
            导出 .zip 备份
          </button>
          <button
            type="button"
            onClick={() => void handleImportArchive()}
            className="en-press inline-flex items-center justify-center gap-1.5 rounded-xl border border-en-border bg-en-bg px-2.5 py-1.5 text-xs font-semibold text-en-ink hover:bg-en-surface-2"
          >
            <ArchiveRestore size={13} aria-hidden="true" />
            导入恢复
          </button>
        </div>
      </section>

      {/* Section 3: 提醒与偏好 */}
      <section className="space-y-3 rounded-2xl border border-en-border bg-en-surface p-3 shadow-card">
        <div className="flex items-center gap-2">
          <span
            className="h-4 w-1.5 rounded-full"
            style={{ backgroundColor: 'var(--en-emerald-vivid)' }}
            aria-hidden="true"
          />
          <h3 className="text-xs font-bold text-en-ink">3. 提醒与偏好</h3>
        </div>

        {/* Autostart switch */}
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-en-ink">开机自动驻留耳签</div>
            <div className="text-[10.5px] text-en-muted">重启后自动贴在屏幕边缘</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={deviceState.autostartEnabled}
            aria-label="开机自动驻留耳签"
            onClick={async () => {
              await updateLocalDeviceState({
                autostartEnabled: !deviceState.autostartEnabled,
                onboardingDone: true,
              });
              await onReload();
            }}
            className="en-press inline-flex min-w-[56px] items-center justify-center rounded-full border px-2.5 py-1 text-[11px] font-bold"
            style={{
              backgroundColor: deviceState.autostartEnabled
                ? 'var(--en-emerald-soft)'
                : 'var(--en-bg)',
              color: deviceState.autostartEnabled
                ? 'var(--en-emerald)'
                : 'var(--en-muted)',
              borderColor: deviceState.autostartEnabled
                ? 'var(--en-emerald-border)'
                : 'var(--en-border-strong)',
            }}
          >
            {deviceState.autostartEnabled ? '已开启' : '已关闭'}
          </button>
        </div>

        {/* Sound switch */}
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-en-ink">轻盈完成提示音</div>
            <div className="text-[10.5px] text-en-muted">勾选任务与提醒时轻响一声</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={preferences.soundEnabled}
            aria-label="轻盈完成提示音"
            onClick={async () => {
              await updatePreferences({ soundEnabled: !preferences.soundEnabled });
              await onReload();
            }}
            className="en-press inline-flex min-w-[56px] items-center justify-center rounded-full border px-2.5 py-1 text-[11px] font-bold"
            style={{
              backgroundColor: preferences.soundEnabled
                ? 'var(--en-amber-soft)'
                : 'var(--en-bg)',
              color: preferences.soundEnabled ? 'var(--en-amber)' : 'var(--en-muted)',
              borderColor: preferences.soundEnabled
                ? 'var(--en-amber-border)'
                : 'var(--en-border-strong)',
            }}
          >
            {preferences.soundEnabled ? '已开启' : '已关闭'}
          </button>
        </div>

        {/* Rollover hour */}
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="pref-rollover-hour" className="text-xs font-semibold text-en-ink">
            逻辑换日时间
          </label>
          <select
            id="pref-rollover-hour"
            value={preferences.rolloverHour}
            onChange={async (e) => {
              await updatePreferences({ rolloverHour: Number(e.target.value) });
              await onReload();
            }}
            className="rounded-xl border border-en-border bg-en-bg px-2.5 py-1 text-xs font-semibold text-en-ink focus:border-en-primary-vivid focus:outline-none"
          >
            {[0, 1, 2, 3, 4, 5, 6].map((h) => (
              <option key={h} value={h}>
                凌晨 {String(h).padStart(2, '0')}:00
              </option>
            ))}
          </select>
        </div>

        {/* Default report format */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-en-ink">默认日报格式</span>
          <div className="inline-flex rounded-xl border border-en-border bg-en-bg p-0.5">
            {(['markdown', 'plain'] as ReportFormat[]).map((fmt) => {
              const active = preferences.reportFormat === fmt;
              return (
                <button
                  key={fmt}
                  type="button"
                  aria-pressed={active}
                  onClick={async () => {
                    await updatePreferences({ reportFormat: fmt });
                    await onReload();
                  }}
                  className="en-press rounded-lg px-2.5 py-1 text-[11px] font-bold"
                  style={{
                    backgroundColor: active ? 'var(--en-violet-soft)' : 'transparent',
                    color: active ? 'var(--en-violet)' : 'var(--en-muted)',
                  }}
                >
                  {fmt === 'markdown' ? 'Markdown' : '纯文本'}
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
