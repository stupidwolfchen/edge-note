# 贴边抽屉便签（EdgeNote）— 项目定稿与整体研发交接文档

> **文档状态**：最终定稿（v1.0 Handoff Baseline）
> **适用对象**：新项目研发团队 / 独立开发者 / AI 编码助手
> **使用说明**：本文档为全新独立项目的单一事实源（Single Source of Truth），不依赖任何历史项目代码，可直接用于新仓库冷启动与分阶段交付。

---

## 1. 项目总览与产品契约

### 1.1 核心定位
面向大众办公、学习与自由职业人群的**轻量桌面贴边便签与日常待办工具**，主打「3 秒上手、不挡屏幕、永不失联、数据归自己」。

### 1.2 三大物理隐喻（全产品唯一心智模型）
1. **推回去 = 边缘耳签（Ear Tab）**：贴在屏幕左/右边缘的一枚极窄标签，仅显示柔和色条与今日剩余数；可上下拖动避开系统滚动条。
2. **拉出来 = 贴边抽屉便签（Edge Drawer）**：点击耳签或按全局快捷键丝滑滑出，一眼看清今日待办、收集箱与自由便签，直接打字回车记下、直接勾选完成，点击外部自动收回。
3. **撕下来 = 桌面小贴纸（Tear-off Sticky）**：遇到需要专注死磕的 1~3 件事或便签时，一键「撕下」钉在桌面任意位置；做完勾选即轻柔消散。

### 1.3 V1（MVP）范围与防膨胀护栏

| 维度 | V1 必须交付 | V1 明确不做（防膨胀铁律） | V2 规划 |
| :--- | :--- | :--- | :--- |
| **窗口形态** | 边缘耳签 + 贴边抽屉 + 撕下小贴纸（软上限 1~3 张） | 独立 Spotlight 速记弹窗、悬浮胶囊复杂工具条、多任务轮播 | — |
| **清单与组织** | 3 入口（今日 / 收集箱 / 便签）、结构化 `#标签`、全文搜索、2 档优先级（普通/重要）、子步骤 | P0–P3 四档优先级、多层文件夹嵌套、4 槽位并发队列 | — |
| **录入与排期** | 底部统一录入框 + 隐形 NLP + 快捷图标、晨间逐条分诊、4 类重复（每日/工作日/每周/每月）、轻量日历弹层 | 强番茄钟弹窗、复杂甘特图、外部日历同步 | 系统/ICS 日历只读投影 |
| **便签能力** | 纯文本、基础列表/链接、粘贴截图压缩、任意行一键转待办 | 重型富文本、双链、代码块、表格 | — |
| **留存与设置** | 一键复制 Markdown/纯文本日报周报、30 秒零向导首启、开机自启轻提示、2 套自适应深浅纸感主题、3 板块封顶设置 | 桌面宠物、涟漪养成游戏化、超过 3 个设置 Tab | — |
| **同步与生态** | 文件优先架构（iCloud / OneDrive / Dropbox 目录监听 + WebDAV ETag 增量同步）、完整备份 | 自建云端账号服务器、内置 MCP / CLI / HTTP API | 可选开放扩展（CLI/MCP）、基于同一同步协议的移动端伴侣 |

---

## 2. 最终确定技术栈与架构总览

### 2.1 锁定技术栈清单

| 层级 | 选定技术 | 选型理由与关键约束 |
| :--- | :--- | :--- |
| **桌面宿主框架** | **Tauri v2**（macOS Universal + Windows x64） | 安装包约 8–12 MB，耳签常驻态内存可压至 30–60 MB，显著提高用户开启「开机自启」的意愿 |
| **共享无 GUI 核心库** | **Rust 2021** 独立 Workspace Crate（`crates/edgenote-core`） | 承载数据模型、原子存储、字段级 LWW 合并、目录监听、WebDAV 同步、WebP 压缩与日报生成；零 GUI 依赖，可独立单测，V2 可经 UniFFI 复用到 iOS/Android |
| **前端 UI 框架** | **React 19 + TypeScript 5（strict）+ Vite 6** | 生态成熟、编译快、组件边界清晰 |
| **样式与主题系统** | **Tailwind CSS v3 + 原生 CSS 变量**（`data-preset` × `data-theme`） | 严格锁定 Tailwind v3 + 语义化 CSS 变量，默认跟随 `prefers-color-scheme`，零首屏闪白；严禁硬编码主题色 |
| **前端状态管理** | **Zustand（极轻）或 React Context** | Rust Core 为唯一事实源；前端仅保存派生视图快照与瞬态 UI 状态（搜索词、当前 Tab、展开态） |
| **Tauri 官方插件** | `global-shortcut`、`notification`、`autostart`、`dialog`、`updater`、`clipboard-manager` | 覆盖全局快捷键、原生通知、开机自启、目录选择、应用内更新与剪贴板图片读取 |
| **Rust 核心依赖** | `serde`、`serde_json`、`uuid`（v7）、`chrono`、`sha2`、`notify`、`reqwest`、`quick-xml`、`image`（含 WebP 编码） | 全部纯 Rust / 跨平台成熟库，无重型外部原生动态库依赖 |
| **平台原语封装** | macOS：`objc2` + `objc2-app-kit`（`NSPanel` 非抢焦与全屏空间检测）<br>Windows：`windows-sys`（Win32 非抢焦、DWM 阴影与全屏检测） | 严格隔离在 `src-tauri/src/platform/` 模块内，业务层禁止散落条件编译 |
| **测试与质量门禁** | 前端：`tsc --noEmit` + Vitest + Testing Library<br>后端：`cargo clippy` + `cargo test --workspace` | 每次合并前全量自动化通过 |

### 2.2 系统分层架构图

```mermaid
flowchart TB
    subgraph Frontend["WebView 前端层 (React 19 + TS + Tailwind v3)"]
        DrawerUI["DrawerView (耳签 <-> 3入口抽屉)"]
        StickyUI["StickyView (极简撕下贴纸 · 最多3窗)"]
    end

    subgraph Host["Tauri v2 桌面宿主层 (src-tauri)"]
        IPC["Thin IPC Commands & Event Emitter"]
        WinMgr["Window Manager (耳签/抽屉单窗切换 + 按需贴纸窗)"]
        Platform["Platform Layer (macOS NSPanel / Win32 / 全屏检测 / 托盘 / 自动更新)"]
    end

    subgraph Core["无 GUI 共享核心库 (crates/edgenote-core)"]
        Model["Domain Models & Recurrence & Report"]
        Index["Local Search & Tag Index (内存/本机缓存可重建)"]
        Merge["Field-Level LWW Merger & Conflict Absorber"]
        SyncFS["Local Folder Watcher (iCloud / OneDrive / Dropbox)"]
        SyncDAV["WebDAV Adapter (PROPFIND / ETag / If-Match)"]
        Assets["Image Compressor (WebP <= 1920px) & 30d GC"]
    end

    DrawerUI <--> IPC
    StickyUI <--> IPC
    IPC <--> WinMgr
    IPC <--> Index
    WinMgr <--> Platform
    Index <--> Merge
    Merge <--> Model
    Merge <--> SyncFS
    Merge <--> SyncDAV
    Merge <--> Assets
```

---

## 3. 窗口拓扑与交互状态机契约

### 3.1 窗口拓扑设计（低内存零闪烁）
- **主窗口 `drawer`（常驻单例 WebView）**：
  - 在 **耳签态（Ear Tab）** 与 **抽屉态（Drawer Open / Pinned）** 之间通过单窗口尺寸与位置原子切换（`26×84px` ↔ `340×min(680, 0.82*workAreaH)`），避免双窗口通信抖动，常驻时仅占 1 个 WebView 内存。
  - 透明无边框（`transparent: true`, `decorations: false`, `shadow: false` 由 CSS 精确绘制阴影与边缘贴合）。
- **贴纸窗口 `sticky-<entityId>`（按需创建，软上限 3 个）**：
  - 仅在用户点击「撕下」时通过**异步命令**创建，勾选完成或点击「收回」立即 `close()` 销毁释放内存。
  - 置顶（`alwaysOnTop: true`），不抢占工作区焦点，尺寸固定宽 `256px`、高自适应（`52px–220px`）。

### 3.2 状态机与关键交互规则

```mermaid
stateDiagram-v2
    [*] --> DrawerOpen: "首次安装启动（带 3 条轻示范项）"
    [*] --> EarTab: "日常启动（默认静默贴边）"
    EarTab --> DrawerOpen: "点击耳签 / 全局快捷键 Alt+N / (可选)悬停 220ms"
    DrawerOpen --> EarTab: "点击外部失焦 / 按 Esc / 点击收起"
    DrawerOpen --> DrawerPinned: "点击图钉锁定常开"
    DrawerPinned --> DrawerOpen: "再次点击图钉解除锁定"
    DrawerOpen --> StickySpawned: "点击任务或便签的「撕下」（上限 3 张）"
    StickySpawned --> DrawerOpen: "点击贴纸「收回」或勾选完成消散"
```

- **防误触铁律**：
  1. 耳签默认仅**点击展开**；“悬停滑出”默认关闭，开启后必须有 `220ms` 延迟，且全屏演示/视频/游戏时自动禁用热区并隐藏耳签。
  2. 耳签支持沿屏幕左/右边缘自由上下拖动，纵向比例 `earTabYRatio` 钳制在 `[0.12, 0.88]` 避开滚动条常用区与任务栏。
  3. 默认全局快捷键避免与系统热键冲突（推荐 `Alt+N` 或 `Ctrl+Shift+Space`，禁用 Windows 冲突的 `Alt+Space`）。
- **CJK 输入法守卫（强制实现）**：
  - 封装统一 Hook `useImeGuard()`，所有输入框的 `Enter` / `Esc` 回调必须检查 `e.nativeEvent.isComposing || e.keyCode === 229 || (Date.now() - lastCompositionEndAt < 40)`，防止中文选词误提交或误收起抽屉。
- **跨端 Tauri v2 安全铁律**：
  - 严禁在同步 `#[tauri::command]`、菜单回调或持有 `Mutex` 锁期间调用 `WebviewWindowBuilder::build()`（一律在 `async fn` 中先释放锁，再异步创建窗口）。
  - `tauri.conf.json` 必须配置双格式 CSP（`connect-src 'self' ipc: http://ipc.localhost` 与 `img-src 'self' asset: http://asset.localhost blob: data:`）及 `dragDropEnabled: false`（防止原生拖拽拦截前端 HTML5 排序拖拽）。

---

## 4. 数据模型与文件优先存储规范

### 4.1 同步目录布局（本地云盘目录与 WebDAV 完全同构）

```text
<sync-root>/
├── schema.json                   # { "protocolVersion": 1, "minAppVersion": "1.0.0" }
├── preferences.json              # SyncedPreferences（外观/跨日/日报格式等跨端同步）
├── tasks/
│   ├── active/
│   │   └── <uuid-v7>.json        # 单条活跃任务独立文件（并发编辑不同任务零冲突）
│   └── archive/
│       └── YYYY-MM.json          # 完成/放弃超过 30 天的任务按月合并归档
├── notes/
│   └── <uuid-v7>.json            # 单张自由便签（含文本、标签与附件引用）
└── assets/
    └── <sha256-16>.webp          # 内容寻址不可变压缩图片（天然去重）
```

> **重要隔离**：
> - `LocalDeviceState`（本机 `deviceId`、停靠侧、耳签纵向位置、贴纸坐标、开机自启开关、快捷键）与本地全文索引缓存一律存放在**操作系统本机应用目录/缓存目录**，绝不写入 `<sync-root>/`。
> - 严禁将 SQLite 数据库文件直接放入 iCloud / OneDrive / Dropbox 目录。

### 4.2 核心实体 Schema（JSON 字段采用 `camelCase`）

```ts
export interface Task {
  id: string;                            // UUID v7
  title: string;
  notes: string | null;
  status: 'todo' | 'done' | 'dropped';
  bucket: 'inbox' | 'scheduled';         // inbox 无日期；scheduled 绑定日期
  scheduledDate: string | null;          // 'YYYY-MM-DD'（bucket==='scheduled' 时非空）
  dueTime: string | null;                // 'HH:mm'
  priority: 'normal' | 'high';           // 收敛为 2 档
  tags: string[];                        // 结构化标签，不含 '#' 前缀
  recurrence: RecurrenceRule | null;
  subtasks: Subtask[];
  pinnedSticky: boolean;
  focusedSec: number;
  sourceNoteId: string | null;           // 由便签行转化时记录来源 ID
  sortOrder: number;
  completedAt: string | null;            // ISO-8601 UTC
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;              // 软删除墓碑，保留 30 天后 GC
  deviceId: string;
  fieldUpdatedAt: Record<string, string>;
}

export interface Subtask {
  id: string;
  title: string;
  done: boolean;
  sortOrder: number;
  updatedAt: string;
}

export interface RecurrenceRule {
  freq: 'daily' | 'weekdays' | 'weekly' | 'monthly';
  weekdays?: number[];                   // 0(Sun)..6(Sat)
  dayOfMonth?: number;                   // 1..31（月末不足天数自动贴合当月最后一天）
}

export interface StickyNote {
  id: string;                            // UUID v7
  title: string;
  body: string;                          // 纯文本 + 列表/链接 + 图片引用 ![](assets/<hash>.webp)
  tags: string[];
  colorTone: 'paper' | 'sage' | 'sand' | 'mist';
  pinnedInList: boolean;
  pinnedSticky: boolean;
  archived: boolean;
  attachments: string[];                 // 引用的 <sha256-16>.webp 文件名列表
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  deviceId: string;
  fieldUpdatedAt: Record<string, string>;
}

export interface SyncedPreferences {
  themePreset: 'paper' | 'celadon';
  themeMode: 'system' | 'light' | 'dark';
  rolloverHour: number;                  // 默认 4
  soundEnabled: boolean;
  reportFormat: 'markdown' | 'plain';
  updatedAt: string;
  deviceId: string;
  fieldUpdatedAt: Record<string, string>;
}

export interface LocalDeviceState {
  deviceId: string;                      // 首次启动生成的随机 UUID
  syncBackend: 'local_only' | 'folder' | 'webdav';
  syncFolderPath: string | null;
  webdavUrl: string | null;
  webdavUsername: string | null;         // 密码存 OS Keychain / Credential Manager
  dockEdge: 'left' | 'right';
  earTabYRatio: number;                  // 默认 0.38，钳制 [0.12, 0.88]
  hoverToOpen: boolean;                  // 默认 false
  autostartEnabled: boolean;
  globalShortcut: string;                // 默认 "Alt+N"
  onboardingDone: boolean;
  stickyWindowBounds: Record<string, { x: number; y: number; w: number; h: number }>;
}
```

---

## 5. 同步引擎、冲突自愈与附件管线规范

### 5.1 原子写入协议
每次写入任意 `.json` 文件必须执行：
1. 序列化为格式化 UTF-8 JSON 并写入同目录 `<filename>.tmp.<deviceId>.<epochMs>`。
2. 调用 `sync_all()` 刷盘。
3. 执行原子 `rename(tmp, target)` 替换目标文件（避免云盘同步客户端读到不完整文件）。

### 5.2 字段级 LWW 合并与冲突副本自愈
- **标量字段**：比较 `fieldUpdatedAt[field]`（缺省回退实体 `updatedAt`），较新时间戳胜出；时间戳相同时比较 `deviceId` 字典序作为确定性决胜条件。
- **子步骤数组**：按 `subtask.id` 求并集，同 ID 子步骤按各自的 `updatedAt` 决胜，最后按 `sortOrder` 排序。
- **云盘冲突副本自动吸收**：文件监听器或全量扫描若检测到云盘冲突命名文件（如 `*conflicted copy*`、`*冲突副本*`、`<uuid> 2.json`），自动解析内部 `id`，与主文件 `<id>.json` 执行合并、原子写回主文件并删除冲突副本，用户全程无感。

### 5.3 WebDAV 增量同步触发时机与协议
- **触发点**：应用启动、抽屉展开（距上次同步 > 15s）、本地写入防抖 `2s` 后、设置页手动点击同步。
- **增量流程**：`PROPFIND`（获取目录文件列表及各自 `ETag`）→ 仅 `GET` 远端 `ETag` 变更的文件并与本地合并 → 仅 `PUT` 本地有变更或合并产出新版本的文件（携带 `If-Match: <oldEtag>`；遇 `412 Precondition Failed` 时重新 `GET → merge → retry PUT`，最多重试 3 次）。
- **凭证安全**：WebDAV 密码禁止明文写入 JSON，统一使用操作系统密钥链（macOS Keychain / Windows Credential Manager）。

### 5.4 图片附件压缩与 30 天安全 GC
- **粘贴写入**：读取剪贴板位图 → 等比缩放至长边 `≤ 1920px` → 编码 WebP（质量 `82`，编码失败降级 PNG）→ 计算 `SHA-256` 前 16 位十六进制作为文件名写入 `assets/<hash>.webp`（同名文件已存在则直接复用）。
- **孤儿回收**：仅在距上次成功同步 > 24 小时后后台运行；汇总全部未物理清除便签的 `attachments` 集合，仅清理未被引用的且 `mtime` 超过 **30 天** 的附件文件。

---

## 6. 前后端 IPC 接口契约（Commands & Events）

### 6.1 核心 Tauri Commands（全部通过 `edgenote-core` 执行）

| 分组 | Command 名称 | 入参摘要 | 返回 / 行为 |
| :--- | :--- | :--- | :--- |
| **快照与查询** | `get_workspace_snapshot` | `{ logicalToday }` | 返回今日任务、昨日待分诊项、收集箱任务、活跃便签、所有标签计数、同步状态与偏好 |
| | `search_workspace` | `{ query, tag?, includeArchive? }` | 毫秒级跨任务/历史/便签检索结果 |
| | `get_calendar_month` | `{ year, month }` | 返回该月每日任务分布与历史已完成项 |
| **任务操作** | `create_task` | `CreateTaskInput` | 创建任务并原子落盘，触发同步防抖 |
| | `update_task` | `UpdateTaskPatch` | 仅更新变更字段的 `fieldUpdatedAt` 并落盘 |
| | `toggle_task_done` | `{ id, logicalToday }` | 切换完成状态；若含重复规则则自动生成下一期实例并重置子步骤；完成时自动关闭对应贴纸窗 |
| | `triage_task` | `{ id, action: 'today'\|'inbox'\|'reschedule'\|'drop', targetDate? }` | 晨间逐条分诊原子操作 |
| | `reorder_tasks` | `{ bucket, orderedIds }` | 批量更新 `sortOrder` |
| **便签操作** | `upsert_note` | `UpsertNoteInput` | 新增或更新自由便签 |
| | `paste_note_image` | `{ noteId }` | 从系统剪贴板读取图片、压缩写入 `assets/` 并返回引用路径 |
| | `convert_note_line_to_task` | `{ noteId, lineText, targetBucket, scheduledDate? }` | 一键转化便签行为结构化 `Task` 并写入 `sourceNoteId` |
| **窗口与贴纸** | `set_drawer_state` | `{ state: 'ear'\|'open'\|'pinned' }` | 原子切换主窗口尺寸与停靠位置 |
| | `update_ear_position` | `{ dockEdge, yRatio }` | 持久化耳签停靠侧与纵向比例 |
| | `toggle_tear_off_sticky` | `{ kind: 'task'\|'note', id }`（`async`） | 打开（软上限 3 张）或关闭独立贴纸窗 |
| **复盘与同步** | `generate_report` | `{ startDate, endDate, format: 'markdown'\|'plain' }` | 生成可直接粘贴的日报/周报文本 |
| | `configure_sync` | `SyncConfigInput` | 切换本地目录或 WebDAV，立即校验连通性并执行首次合并 |
| | `trigger_sync_now` | `{}` | 手动触发一次增量同步并返回同步报告 |
| | `export_full_archive` / `import_full_archive` | `{ filePath }` | 一键打包/恢复含 `tasks`、`notes`、`preferences`、`assets` 的完整 `.zip` 备份 |

### 6.2 后端主动推送 Events
- `workspace-updated`：任意外部文件变更、同步合并完成或贴纸窗口勾选后广播，前端增量刷新视图。
- `sync-status-changed`：`{ status: 'idle' | 'syncing' | 'error', lastSyncedAt, message? }`。
- `drawer-focus-capture`：用户按下全局快捷键唤起抽屉时触发，前端自动聚焦底部录入框。

---

## 7. 新项目标准目录结构

```text
edge-note/
├── crates/
│   └── edgenote-core/
│       ├── Cargo.toml
│       └── src/
│           ├── lib.rs
│           ├── model.rs          # 核心实体、偏好与 Schema 版本定义
│           ├── recurrence.rs     # 每日 / 工作日 / 每周 / 每月（含月末贴合）计算
│           ├── merge.rs          # 字段级 LWW 合并、子步骤并集与冲突副本吸收
│           ├── storage.rs        # 原子 JSON 读写、30 天归档与内存搜索索引重建
│           ├── sync_fs.rs        # notify 本地目录监听与防抖同步
│           ├── sync_webdav.rs    # WebDAV PROPFIND / ETag / If-Match 适配器
│           ├── assets.rs         # 图片压缩（WebP）、SHA-256 去重与 30 天 GC
│           └── report.rs         # Markdown / 纯文本日报周报生成器
├── src-tauri/
│   ├── Cargo.toml
│   ├── tauri.conf.json           # 双格式 CSP、透明无边框主窗、updater 配置
│   └── src/
│       ├── main.rs
│       ├── lib.rs                # 插件注册、状态装配、系统托盘与全局快捷键
│       ├── commands.rs           # 薄 IPC 命令层（所有建窗命令必须 async）
│       ├── window_drawer.rs      # 耳签 <-> 抽屉尺寸位置切换、失焦自动收回
│       ├── window_sticky.rs      # 按需贴纸窗口管理（软上限 3 张、多屏安全回落）
│       └── platform/
│           ├── mod.rs
│           ├── macos.rs          # NSPanel 非抢焦、全屏空间感知、屏幕工作区
│           └── windows.rs        # Win32 非抢焦、全屏应用检测、多屏 DPI 处理
├── src/
│   ├── main.tsx                  # 按 URL query 分发 DrawerApp 或 StickyApp
│   ├── styles/
│   │   ├── tokens.css            # paper / celadon × light / dark 原生 CSS 变量
│   │   └── index.css
│   ├── lib/
│   │   ├── api.ts                # Tauri IPC 封装 + 浏览器 Mock 降级层
│   │   ├── nlp.ts                # 隐形 NLP 录入解析（日期/时刻/重复/#标签/!重要）
│   │   └── ime.ts                # CJK 输入法安全守卫 Hook
│   ├── views/
│   │   ├── DrawerApp.tsx         # 抽屉壳（顶部检索/标签 + 今日/收集箱/便签 + 底部录入）
│   │   └── StickyApp.tsx         # 极简撕下贴纸（严控代码量 < 250 行）
│   └── components/
│       ├── EarTab.tsx            # 边缘耳签（可上下拖动定位）
│       ├── TaskList.tsx          # 今日与收集箱任务列表、子步骤与拖拽排序
│       ├── TriageCard.tsx        # 昨日未完成逐条分诊卡片
│       ├── NoteList.tsx          # 自由便签、贴图展示与行级一键转待办
│       ├── CaptureBar.tsx        # 底部统一录入框 + 可撤销 NLP 芯片
│       ├── CalendarPopover.tsx   # 轻量日历与历史回看弹层
│       ├── ReportModal.tsx       # 一键复制日报/周报弹层
│       └── SettingsPanel.tsx     # 严格 3 板块封顶设置中心
├── .github/workflows/
│   ├── ci.yml                    # tsc + vitest + cargo clippy + cargo test (macOS & Win)
│   └── release.yml               # macOS 公证签名 + Windows 签名 + updater latest.json 发布
└── docs/
    └── HANDOFF.md                # 本文档
```

---

## 8. 里程碑排期、验收标准与发布门禁

### 8.1 分阶段里程碑与验收（DoD）

| 阶段 | 核心交付 | 必须通过的验收标准（DoD） |
| :--- | :--- | :--- |
| **M1 · 骨架与清单闭环** | Tauri v2 工程初始化、`edgenote-core` 模型与原子本地存储、耳签↔抽屉丝滑切换、图钉锁定、`今日/收集箱`、结构化 `#标签` 与全局搜索 | - 耳签可上下拖动并重启记忆位置<br>- 点击外部自动收回、图钉锁定不收回<br>- 全局快捷键 `Alt+N` 滑出并直接聚焦输入框<br>- 搜索与 `#标签` 筛选响应 < 30ms<br>- CJK 输入法回车选词不误提交 |
| **M2 · 自由便签与撕下贴纸** | `便签` 视图（纯文本 + 列表/链接 + 剪贴板粘贴 WebP 压缩图 + 行级一键转待办）、任务/便签「撕下钉在桌面」独立小贴纸 | - 粘贴 5MB PNG 截图后自动压缩为 WebP 并按哈希去重<br>- 便签行点击「→待办」立刻出现在今日/收集箱并保留标记<br>- 撕下贴纸软上限 3 张；勾选完成贴纸自动关闭且抽屉状态同步 |
| **M3 · 留存闭环与首启打磨** | 隐形 NLP 录入、晨间逐条分诊、4 类重复规则、轻量历史日历弹层、一键复制日报/周报、30 秒零向导首启 + 开机自启轻提示、3 板块设置与双主题 | - 4 类重复（含每月 31 日跨小月自动贴合月末）单测 100% 覆盖<br>- 昨日未完成项可逐条完成 4 项分诊动作<br>- 日报 Markdown/纯文本一键复制可直接粘贴到飞书/钉钉<br>- 系统深浅色切换零闪白 |
| **M4 · 零服务端同步与正式发布** | 本地云盘目录监听与 LWW 冲突自愈、WebDAV 增量同步、30 天墓碑/孤儿附件 GC、完整 `.zip` 备份导入、代码签名/公证与 `tauri-plugin-updater` | - 模拟双端同时修改同一任务不同字段，合并后零数据丢失<br>- 模拟云盘产生 `*conflicted copy*` 文件，客户端自动吸收并清理副本<br>- macOS DMG 通过 Apple Notarization，Windows 安装包通过签名校验，无未知来源拦截<br>- 应用内更新端到端验证通过 |

### 8.2 性能与体验硬性基线
- **冷启动至耳签就绪**：`< 500ms`
- **耳签点击滑出抽屉响应**：`< 100ms`（60fps 丝滑无掉帧）
- **耳签常驻闲置内存（单 WebView）**：`< 60 MB`（空闲 CPU `< 0.5%`）
- **安装包体积**：macOS Universal `< 15 MB`，Windows x64 `< 10 MB`

---

## 9. 配套交付与 Day-1 冷启动指引

### 9.1 配套设计参考文档
- **高层产品规划大纲**：[drawer-note-blueprint.md](file:///home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/5777197d-1ac0-4ade-a9c5-d0c7fd819734/drawer-note-blueprint.md)
- **详细交互与同步算法补充**：[drawer-note-detailed-spec.md](file:///home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/5777197d-1ac0-4ade-a9c5-d0c7fd819734/drawer-note-detailed-spec.md)
- **可交互桌面概念原型**：[drawer-note-prototype.html](file:///home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/5777197d-1ac0-4ade-a9c5-d0c7fd819734/drawer-note-prototype.html)

### 9.2 新仓库 Day-1 开工顺序（可直接复制给研发或 AI Agent）
1. 创建空仓库并放入本文档作为 `docs/HANDOFF.md`。
2. 初始化 Rust Workspace（`crates/edgenote-core`）并优先跑通 `model.rs`、`recurrence.rs`、`merge.rs`、`storage.rs` 与 `report.rs` 的全套单元测试（`cargo test -p edgenote-core`）。
3. 使用 `create-tauri-app` 初始化 Tauri v2 + React 19 + TS + Tailwind v3 壳，配置双格式 CSP、`dragDropEnabled: false` 与 `tokens.css` 双主题变量。
4. 按 M1 → M2 → M3 → M4 顺序小步迭代，每步均通过：
   ```bash
   npx tsc --noEmit && npm test && npm run build
   cargo clippy --workspace --all-targets && cargo test --workspace
   ```
5. M4 阶段接入 GitHub Actions 签名/公证与 `tauri-plugin-updater` 自动更新流，发布 v1.0.0。
