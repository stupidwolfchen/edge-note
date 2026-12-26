# EdgeNote

轻盈、顺手、可自由停靠在屏幕边缘的跨端任务与便签桌面工具（Tauri v2 + React 19 + Rust Core）。

## 三个核心物理隐喻

1. **贴边耳签（Ear Tab）**：收起态缩为 `28×84` 书签耳签，贴靠屏幕左/右边缘，支持纵向拖拽定位（自动钳制在 `[0.12, 0.88]` 避开滚动条与菜单栏），点击或按 `Alt+N` 即可唤出。
2. **边缘抽屉（Edge Drawer）**：展开态尺寸为 `344×min(680, 0.82*工作区高度)`，聚合「今日」「收集箱」「便签」三视图、昨日未完结晨间分诊、日历回顾、日报生成与 3 组极简设置。失焦自动收回，点图钉可常开。
3. **撕下小贴纸（Tear-Off Sticky）**：将任意任务或便签撕下成为独立的透明置顶小窗（全局软上限 3 张），勾选完成即自动消散关闭，并在重启后恢复位置。

## 技术栈

- **桌面宿主**：Tauri v2（`src-tauri/`），支持 macOS、Windows 与 Linux 安全降级。
- **核心引擎**：纯 Rust 无 GUI 共享库 `edgenote-core`（`crates/edgenote-core/`），原子文件优先存储（`tmp -> sync_all -> rename`）、字段级 LWW 合并与云盘冲突副本吸收、WebP 图片去重压缩、30 天归档与孤儿资产 GC、`notify` 目录监听、WebDAV ETag 增量同步以及 `.zip` 完整备份/恢复。
- **前端界面**：React 19 + TypeScript + Tailwind CSS v3 + CSS 变量语义令牌（`paper` 彩纸手账 / `celadon` 青釉彩瓷，默认跟随系统深浅色），在普通浏览器下提供基于 `localStorage` 的完整桌面交互预览。

## 本地开发与构建

```bash
# 安装前端依赖
npm install

# 启动浏览器预览（含 EarTab、Drawer、撕下贴纸与 mock 数据）
npm run dev

# 类型检查、单测与前端构建
npx tsc --noEmit && npm test && npm run build

# 启动 Tauri 桌面端开发窗口
npx tauri dev

# Rust 核心库与宿主静态检查及单元测试
cargo clippy --workspace --all-targets
cargo test --workspace
```

> WebDAV 密码仅在当前运行会话的内存中暂存，不会写入 `device_state.json` 或任何同步目录文件。

## V1 反膨胀边界

为了保持桌面端轻盈、专注与可维护，V1 刻意不包含以下内容：

- 不内置重型 MCP / 本地 HTTP 服务、CLI 子命令体系或桌面宠物模块。
- 设置面板严格收敛为 3 个分组：**停靠与外观**、**同步与备份**、**提醒与偏好**。
- 撕下贴纸窗口严格限制单卡轻交互与软上限 3 张，避免多窗堆叠与内存失控。
- 不同步本机窗口位置、停靠边、快捷键或 WebDAV 凭据（严格隔离在 OS 应用数据目录）。
- 发布签名与自动更新模板位于 `.github/workflows/release.yml`；启用 updater 时需在 CI Secrets 中配置 `TAURI_SIGNING_PRIVATE_KEY` 与对应公钥，避免在本地仓库提交空公钥或占位密钥。
