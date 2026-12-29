## 改动说明

- 关联 Issue / 背景：
- 核心变更：

## Tauri v2 / Rust 跨平台自查清单（借鉴 FloatPlan 踩坑经验）

> 若不涉及对应项，请保留勾选项并注明 `N/A`。

### 1. Rust 后端、并发与文件系统
- [ ] **禁止同步建窗与主线程阻塞**：`WebviewWindowBuilder::build()` 均在 `async fn` + `spawn_blocking` 中且持锁前释放；剪贴板、ZIP 归档与目录扫描等重 I/O 命令为 `async fn`。
- [ ] **Windows 文件系统安全**：原子替换走 `atomic_replace_file`（含共享冲突退避重试）；`src-tauri/src/platform/` 外未直接调用 `std::fs::canonicalize` 或 `Command::new("cmd")`。
- [ ] **平台隔离与零告警**：macOS/Windows 条件编译代码无未用 import、无私有 `objc2` API、无非 `snake_case` FFI 告警，满足 `cargo clippy --workspace --all-targets -- -D warnings`。
- [ ] **单一锁文件**：未引入 `crates/*/Cargo.lock` 重复锁文件。

### 2. 窗口生命周期、WebView 与输入法
- [ ] **macOS `NSPanel` 与 IME**：被动面（耳签/贴纸）非抢焦，交互态抽屉可激活且层级低于 IME（101）；抽屉缩放走主线程原子 frame + 帧代次防抖。
- [ ] **Windows 焦点与多屏回落**：抽屉失焦自动收起具备 350ms 保护窗及原生文件对话框守卫；贴纸拖拽落盘已防抖；贴纸坐标恢复已校验多屏可见性。
- [ ] **双格式 CSP 与拖拽**：`tauri.conf.json` 保留 `ipc:`/`http://ipc.localhost` 与 `asset:`/`http://asset.localhost`，`dragDropEnabled: false`，`visible: false`。
- [ ] **CJK 输入法守卫**：新增/修改 Enter/Esc 逻辑已使用 `useImeGuard()` / `isImeKeyEvent()`（含 `key === 'Process'` 与 `keyCode === 229`）。

### 3. 三端系统集成与验证
- [ ] **托盘与发布配置**：macOS 左键出菜单、Windows/Linux 左键切换抽屉；Windows 发布配置包含 `tauri.windows.conf.json`（`embedBootstrapper`）。
- [ ] **门禁通过**：已通过 `bash scripts/check-cross-platform.sh`、`npx tsc --noEmit && npm test && npm run build` 以及三端 CI（Ubuntu / macOS / Windows）。
