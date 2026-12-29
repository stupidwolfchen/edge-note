# EdgeNote Agent & Cross-Platform Engineering Rules

> 借鉴 FloatPlan 真实跨端踩坑经验，固化为 EdgeNote 的仓库级工程约束。

## 1. Verification Commands
每次修改代码后必须执行以下校验，全部通过后方可提交 PR：
- 跨端静态门禁：`bash scripts/check-cross-platform.sh`
- 前端类型、单测与构建：`npx tsc --noEmit && npm test && npm run build`
- Rust / Tauri Clippy 与单测：`cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace`

## 2. Tauri v2 + Rust Cross-Platform Hard Rules
- **禁止同步建窗与主线程阻塞**：
  - 所有 `WebviewWindowBuilder::build()` 必须在 `async fn` + `tauri::async_runtime::spawn_blocking` 中执行，且调用前必须释放所有 `Mutex` 锁（规避 Windows WebView2 死锁）。
  - 涉及系统剪贴板（`arboard`）、ZIP 归档导入/导出或大目录扫描的命令必须为 `async fn`（必要时配合 `spawn_blocking`），避免阻塞 macOS/Windows 主线程。
- **macOS `NSPanel` 与 CJK IME 兼容**：
  - 使用 `objc2` `ClassBuilder` 注册 `EdgeNotePanel`（`NSPanel` 子类）+ `object_setClass`，禁止调用 `objc2` 私有方法 `is_kind_of_class`。
  - 仅在被动表面（耳签 `Ear` / 撕下小贴纸 `sticky-*`）启用 `NonactivatingPanel` 与 `NSStatusWindowLevel`（25）；交互式抽屉（`Open` / `Pinned`）必须移除 `NonactivatingPanel` 并保持 `NSFloatingWindowLevel`（严格低于 InputMethodKit 的 `NSPopUpMenuWindowLevel` 101），确保中文输入法候选框正常浮于窗口上方。
  - 耳签 ↔ 抽屉切换必须通过 `run_on_main_thread` + 单调递增 `DRAWER_FRAME_EPOCH` + Cocoa 原子 `setFrame_display` 执行，防止过期帧覆写或切屏闪烁。
  - `setup()` 中设置 `ActivationPolicy::Accessory`；`tauri.conf.json` 中 `drawer` 默认 `"visible": false`，避免启动时屏幕中央闪现。
- **Windows 窗口、焦点与文件系统防护**：
  - 被动窗口（耳签 / 贴纸）应用 `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW` 避免抢占焦点与污染任务栏；交互态抽屉清除 `WS_EX_NOACTIVATE` 以正常输入。
  - `WindowEvent::Focused(false)` 必须检查 `DRAWER_OPEN_BLUR_GRACE_MS`（350ms）与 `NATIVE_DIALOG_OPEN_COUNT`（原生文件选择框打开期间不自动收起抽屉）。
  - `WindowEvent::Moved` 落盘必须防抖（220ms），避免拖拽期间 60–120Hz 写入引发 Windows 共享冲突。
  - 原子文件替换统一走 `edgenote-core` 的 `atomic_replace_file`（Windows 遇杀软/云盘 `ERROR_ACCESS_DENIED` / `ERROR_SHARING_VIOLATION` 自动退避重试）。
  - `src-tauri/src/platform/` 之外禁止直接调用 `std::fs::canonicalize`（必须经 `platform::simplify_path` 剥离 Windows `\\?\` 前缀）与 `Command::new("cmd")`（子进程统一设置 `CREATE_NO_WINDOW = 0x0800_0000`）。
  - Windows 安装包构建必须叠加 `src-tauri/tauri.windows.conf.json`（`embedBootstrapper`）。
- **WebView 安全、拖拽、托盘与 CJK IME**：
  - `tauri.conf.json` 必须保留双格式 CSP（`ipc:` / `http://ipc.localhost`、`asset:` / `http://asset.localhost`）及 `dragDropEnabled: false`。
  - 托盘图标按平台区分行为：macOS `show_menu_on_left_click(true)`；Windows/Linux `show_menu_on_left_click(false)` 并绑定左键抬起切换抽屉。
  - 打包态桌面 WebView 禁用非输入框区域的原生右键菜单（Reload）与 `F5` / `Cmd+R` / `Ctrl+R`。
  - 所有 Enter/Esc 逻辑接入 `useImeGuard()` / `isImeKeyEvent()`（覆盖 `isComposing`、`key === 'Process'`、`keyCode === 229` 与 `40ms` 单调时钟窗口）。
- **单锁文件与分支规范**：
  - 仅保留仓库根目录 `Cargo.lock`，禁止在 `crates/` 子成员中提交重复 `Cargo.lock`。
  - 禁止直推 `main`，使用主题分支并经三端 CI（Ubuntu / macOS / Windows）验证后合并。
