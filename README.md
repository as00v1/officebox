# OfficeBox · Tauri 2 桌面端（全新架构）

独立工程，与旧 Electron 版**无代码依赖**。当前为框架基线：外壳、桥接、模块边界、运行时自检已就绪，业务功能后续按模块迁移。

## 目录结构

```
officebox-tauri/
├── index.html / vite.config.ts / tsconfig.json   # 前端构建（Vite + TypeScript）
├── scripts/
│   ├── icon-art.cjs                              # 自包含品牌图形
│   ├── make-icons.cjs                            # 生成 src-tauri/icons
│   └── bump-version.cjs                          # 三段式版本号统一写入（package / lock / tauri.conf / Cargo）
├── src/
│   ├── main.ts                                   # 前端入口
│   ├── bridge/                                   # 唯一 IPC 出口（页面禁止直接 import @tauri-apps/api）
│   │   ├── contracts.ts                          # Bridge 契约与数据结构
│   │   ├── client.ts                             # invoke / listen 封装、统一错误解包
│   │   └── index.ts                              # bridge 单例
│   ├── shell/                                    # 壳层
│   │   ├── contracts.ts                          # AppModule / ModuleContext / RuntimeSnapshot
│   │   ├── layout.ts                             # 侧栏（工作台导航 / 即将上线 / 底部设置与版本）/ 顶栏（面包屑 + 管理员状态）
│   │   ├── router.ts                             # hash 路由（#/<id>）+ 模块挂载/清理
│   │   ├── settings.ts                           # 设置弹窗（关于页：版本与编译信息）
│   │   └── bootstrap.ts                          # 启动流程、运行时与管理员权限探测
│   ├── modules/
│   │   ├── index.ts                              # 模块注册表
│   │   ├── overview.ts                           # 概览模块（运行时自检 / 系统状态 / 架构边界 / 迁移进度 / 快捷入口）
│   │   ├── network.ts                            # 网络切换模块
│   │   └── docker.ts                             # Docker 工具模块（服务 / 客户端 / 镜像仓库）
│   └── styles/
│       ├── tokens.css                            # 设计令牌（白蓝低饱和）
│       ├── base.css                              # 基础样式与徽标
│       ├── shell.css                             # 壳层、页面容器与设置弹窗
│       ├── overview.css                          # 概览模块样式
│       ├── network.css                           # 网络切换模块样式
│       └── docker.css                            # Docker 模块样式
└── src-tauri/
    ├── Cargo.toml / build.rs / tauri.conf.json
    ├── app.manifest                              # requireAdministrator 清单 + 编译信息注入
    ├── capabilities/default.json                 # 最小权限：只开 core:default
    ├── icons/                                    # 构建前自动生成（不入库，npm run icons）
    └── src/
        ├── main.rs / lib.rs                      # 入口、插件、命令注册
        ├── state.rs                              # AppState
        ├── error.rs                              # AppError { code, message }
        ├── commands/
        │   ├── app.rs                            # app_info / ping / 管理员检测 / 提权重启
        │   ├── network.rs                        # 网卡 / 切换 / Hosts / 连通性命令
        │   ├── docker.rs                         # Docker 服务 / 客户端 / 镜像仓库命令
        │   └── config.rs                         # 配置读取 / 保存
        └── services/
            ├── ps.rs                             # 常驻 PowerShell 宿主
            ├── net.rs                            # 网卡 / 切换 / Hosts / 连通性
            ├── docker.rs                         # Docker 服务启停 / 客户端 / 镜像拉取推送 + hosts 临时映射
            ├── config.rs                         # config.json 存储
            └── sys.rs                            # 管理员检测 / 提权重启
```

## 框架约定

1. **分层单向**：`modules → shell → bridge → Tauri command → services`。页面拿不到 `@tauri-apps/api`，换桥接只改 `bridge/`。
2. **模块即页面**：实现 `AppModule`（`id / title / summary / mount / unmount?`），在 `src/modules/index.ts` 登记；路由为 `#/<id>`，异步挂载期间切走会自动逆序清理。
3. **清理成对**：模块内注册的定时器、事件订阅都走 `onCleanup`；`mount` 抛错时壳层展示错误卡片，不拖垮壳层。
4. **Rust 命令薄**：`commands/` 只做参数校验与类型转换；进程、Docker、Hosts、网络、本地 HTTP 模拟等放 `services/`。
5. **权限最小化**：`capabilities/default.json` 只开 `core:default`；不暴露通用 shell / fs / http，按模块加专用 command。
6. **启动提权**：可执行文件内嵌 `requireAdministrator` 清单，启动瞬间由 Windows 直接弹出 UAC，不再先启动再关闭重启；页内仍保留手动提权入口兜底。
7. **资源外置与导入**：加密机 `swsoft_engine.dll`、APIP SDK 与 `bridge.jar` 不随安装包分发，由用户在 SM4 加解密页头「导入 SDK」选择本机目录，复制到用户数据目录（`%APPDATA%\com.officebox.app`）；**不打包 JRE**。
8. **Java 桥**：`services/java.rs` 用一次性子进程调用本机 JRE（A 方案），每次请求独立 JVM、仅加载 `bridge.jar`，默认 30 秒超时。

## 环境要求

- Node.js 20+
- Rust stable（MSVC）：`rustup default stable-msvc`
- Visual Studio Build Tools（Desktop development with C++）
- WebView2 Runtime（Win11 / 正常更新的 Win10 自带；内网老机器准备离线安装包）

## 命令

```bat
npm install
npm run icons          :: 生成 src-tauri/icons（tauri:dev / tauri:build 前会自动执行）
npm run dev            :: 仅浏览器预览外壳（概览页显示浏览器预览状态）
npm run build          :: 类型检查 + 前端构建
npm run tauri:dev      :: 启动 Tauri 窗口（需要 Rust 工具链）
npm run tauri:build    :: 构建安装包（正式包建议放 CI）
```

## 云端构建（GitHub Actions）

`.github/workflows/build-desktop.yml` 在 GitHub 的 `windows-latest` 上完成编译并上传安装包，本机无需安装 Rust 与 VS Build Tools。

- 仅手动触发：仓库 **Actions → Build Desktop → Run workflow**（推送代码、打 tag 均不自动构建）
- 产物位置：该次运行的 **Artifacts → officebox-windows-v<版本号>**（如 v1.4.0，仅 NSIS `setup.exe`）
- 首次构建约 6–12 分钟（下载并编译 Tauri 依赖），之后有 Cargo 缓存会快不少

## Java 桥与加密机 SDK（SM4 密钥信封）

SM4 页的「密钥信封（SDK）」模式需要本机 64 位 Java 与加密机 SDK。**在 SM4 加解密页头点击「导入 SDK」**选择本机目录导入（客户端内唯一入口，设置弹窗只保留关于页）。

- **可选择的目录**
  - `sdk` 根目录（含 `hermes/` 与 `lib/`，旧项目 `sdk` 目录）
  - `hermes` 目录（含 `swsoft_engine.dll`，导入时会校验 64 位）
  - `java-bridge` 目录（含 `bridge.jar`）
  - 旧项目根目录：一次导入 `sdk/` 与 `java-bridge/`
- 导入位置（本地复制，不上传）：
  - `%APPDATA%\com.officebox.app\sdk\hermes\`
  - `%APPDATA%\com.officebox.app\sdk\lib\`
  - `%APPDATA%\com.officebox.app\java-bridge\bridge.jar`
- **Java**：64 位 JRE 8+，在 `PATH` 或 `JAVA_HOME` 中即可（自动检测版本与位数）
- 也兼容手动放置与环境变量覆盖：`<安装目录>\sdk\hermes\`、`OFFICEBOX_HERMES_SDK`、`OFFICEBOX_BRIDGE_JAR`

后端命令：`java_detect`、`hermes_status`、`hermes_run`、`sdk_import`（原生目录选择框 + 复制到用户数据目录）、`sdk_clear`（清除已导入 SDK）。SM4 页头胶囊展示 SDK 状态，「导入 SDK」按钮可随时重新选择目录导入（原状态、失败原因在胶囊提示中显示）。

## 版本规则

采用三段式 **`MAJOR.MINOR.PATCH`**（如 `1.0.0`），版本号以 `package.json` 为准，由脚本同步到 `package-lock.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`：

| 段位 | 何时递增 | 规则 | 示例 |
|---|---|---|---|
| **PATCH（第三段）** | Bug 修复、文案/样式微调、依赖补丁、不改变功能的小改动 | `1.1.0 → 1.1.1` | 修复切换超时判断 |
| **MINOR（第二段）** | 新增功能 / 新迁移一个模块，向后兼容 | 第二段 +1，**第三段归零**：`1.1.2 → 1.2.0` | 迁移 Hosts 管理模块 |
| **MAJOR（第一段）** | 大版本升级、不兼容改动（配置格式变更、重做架构、发布里程碑） | 第一段 +1，**后两段归零**：`1.2.3 → 2.0.0` | 重构数据层，旧配置不兼容 |

操作流程：

```bat
npm run version:bump -- patch    :: 或 minor / major / 直接指定 x.y.z
npm run build                    :: 验证前端通过
git add -A && git commit -m "chore: 发布 v1.0.1"
git tag v1.0.1
git push --follow-tags
```

- 每次发版先递增版本号再提交，一个版本一个 tag（`v1.2.0`），tag 与 `package.json` 版本保持一致
- 禁止降级覆盖；回退版本时直接检出旧 tag 重新构建
- 安装包文件名由版本号生成（`OfficeBox_<version>_x64-setup.exe`），**identifier 永远不变**（`com.officebox.app`），保证新版 setup 可直接覆盖安装、用户数据保留
- 提交信息不做版本号强制要求；版本只在发版时用脚本统一更新

## 当前状态

- 已就绪：Tauri 2 配置、单实例、窗口状态恢复、类型化 bridge、hash 路由、模块生命周期、统一错误结构、图标生成、启动直接 UAC（app.manifest）。
- 界面 1.4：按 Ardot 设计稿统一为白蓝低饱和视觉——侧栏（OfficeBox 品牌、工作台分组导航、即将上线列表、底部设置 + 版本号）、顶栏（面包屑 + 管理员权限状态徽标）、概览（运行时自检 + 渐变系统状态卡 + 架构边界 + 待迁移进度 + 快捷入口）、网络、Docker、设置弹窗（关于页含应用标识、版本/Release 标签与编译信息）。
- 已迁移：**网络切换**（网卡/当前配置读取、环境 CRUD、静态 IP/掩码/网关/DNS 切换、Hosts 受管区段应用/备份/恢复/预览、盒子档位提示与连通性轮询、超时回读确认、管理员检测与启动自动提权/页内手动提权）。
  - 后端：`services/ps.rs`（常驻 PowerShell 宿主，复用一个进程避免低端 CPU 每次启动开销）、`services/net.rs`、`services/config.rs`、`services/sys.rs`。
  - 前端：`modules/network.ts` + `styles/network.css`，配置落 `%APPDATA%\com.officebox.app\config.json`（默认不带任何预置内网环境，避免仓库泄露敏感地址；新装后自行新建）。
- 已迁移：**Docker**（系统服务状态检查与按依赖顺序一键启动、客户端路径探测/保存/一键启动/进程检测、镜像仓库拉取/推送、任务进度流式日志与取消、按站点临时写入 hosts 并在结束后自动还原）。
  - 后端：`services/docker.rs`（短查询复用共享命令宿主，启动服务用独立宿主避免阻塞；镜像任务同一时间只允许一个）、`commands/docker.rs`。
  - 前端：`modules/docker.ts` + `styles/docker.css`；镜像仓库卡片内可直接填写站点名称与 IP（也可在「管理站点」维护多个），站点列表存本机 `config.json` 的 `settings.dockerRegistries`（**代码仓库不预置任何内网地址**）。
- 已迁移：**网络切换、Docker、Hosts 管理、报文格式化、正则测试、二维码、SM4 加解密**（7 / 10）。
  - 纯前端工具：`modules/format.ts`、`regex.ts`、`qr.ts`（内置 `vendor/qrcode.js`）、`hosts.ts`、`sm4.ts`（内置 `vendor/sm4.js`，含密钥信封 SDK 模式）；样式在 `styles/tools.css`。
  - Java 桥：`services/java.rs` + `commands/java.rs`；Java 检测、SDK 定位与目录导入、一次性子进程调用与 30 秒超时；SM4 页头提供「导入 SDK」入口与状态胶囊（设置弹窗仅保留关于页）。
- 未迁移：容器运维、API 模拟、Java 检测独立页面（SM4 已内嵌 Java/SDK 状态检测）。
- 待补：CSP 收紧、日志插件、托盘/自启、旧 Electron 版 `data/config.json` 导入、CI 构建与便携包脚本。
