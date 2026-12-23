# DriveTidy

**面向 Windows 10 / 11 的 C 盘分级清理工具。** 用 Tauri 2 + Next.js 16 构建，本地优先，支持按安全等级确认清理，也可以接入你自己的 OpenAI 兼容 LLM，辅助判断那些“拿不准”的缓存与旧文件。

当前版本：**v0.1.0**

![DriveTidy 空间概览](docs/screenshots/overview.png)

> 截图来自 Windows 桌面端 v0.1.0，扫描的是开发机的 C 盘；不同机器上的扫描结果会不同。

## 为什么是 DriveTidy

- **先分级，再清理。** 25 条内置建议分为“可放心清理 / 建议先确认 / 谨慎处理”三层。安全项默认勾选，谨慎项必须手动选择，高风险系统项目只给建议。
- **每次清理都可确认、可回退。** 清理前展示项目、体积与影响；可选择永久删除，或先移入回收站。
- **AI 只做顾问，不做执行者。** 模型看到的是候选项目的元数据，不是文件内容；任何建议都需要你手动勾选并再次确认。
- **安全边界写在 Rust 里。** 前端不能指定任意删除路径；清理时会重新计算规则路径、解析符号链接并拒绝受保护的系统目录。
- **所有数据留在本机。** 不登录、不收集遥测、没有中转服务器；清理记录保存在本地。

## 功能

### 空间概览

- 读取 C 盘总容量、已用 / 可用空间与当前权限状态。
- 用仪表盘展示 C 盘占用，并把空间拆成“安全可清理 / 谨慎可清理 / 人工确认 / 其他已用 / 可用空间”。
- 展示本次扫描可立即清理的空间、需要管理员权限的项目、AI 候选数量与最近清理记录。

### 清理建议

![DriveTidy 清理建议](docs/screenshots/cleanup.png)

- 25 条内置规则，覆盖 Windows 临时目录、浏览器缓存、着色器缓存、错误报告、缩略图、更新缓存、回收站、开发工具缓存、Windows.old、休眠文件、WinSxS 与系统还原点等。
- 按风险分层展示，支持展开查看理由、处理建议与实际扫描路径。
- 安全项默认勾选；需要管理员权限的项目在标准权限下会被锁定。
- 支持“永久删除”和“移入回收站”两种方式；谨慎项或回收站项目必须额外勾选确认。
- 清理前显示总量、项目列表、风险级别与后果；清理后展示实际释放空间与自动跳过（被占用、无权限或已不存在）的项目。
- Rust 后端自动跳过符号链接 / 目录联接，并在删除前校验根路径，拒绝驱动器根目录、Windows、用户目录、Program Files、ProgramData 等关键路径。

### AI 研判

- 自动寻找“拿不准”的候选：
  - 位于 AppData 中、超过 24 MB 且 30 天内没有内容变化的缓存 / 日志目录；
  - Downloads / Desktop 中超过 50 MB、至少 14 天未修改的旧安装包、压缩包、映像、日志与转储文件。
- 支持任意 OpenAI 兼容的 `/chat/completions` 接口，例如 DeepSeek、OpenAI 兼容服务与本地 Ollama。
- 模型返回“建议清理 / 建议保留 / 需要确认”、置信度、中文理由与风险等级。
- **不会自动勾选、不会自动删除。** 只提供“勾选 AI 建议清理项”的显式按钮，最终仍需二次确认。
- 可配置接口地址、模型名称、API Key 与可选网络代理，并支持测试连接。

### 清理记录

- 记录每次清理的时间、来源（清理建议 / AI 研判）、方式、体积、项目数与自动跳过数量。
- 记录只保存在本机，最多保留 100 条，可一键清空（不会影响已清理文件或恢复任何内容）。

### 设置与隐私

- 深色 / 浅色主题，刷新后保持。
- AI 研判可独立关闭；关闭后不会向任何模型服务发送数据。
- API Key 只保存在当前设备的 WebView 本地存储（localStorage）中，不会发送给 DriveTidy 的任何服务器。
- 实际发送给 LLM 的内容：文件名、路径（其中的用户名替换为 `%USERPROFILE%`）、大小、修改时间、文件数量、来源与扩展名。**不会读取或上传文件内容。**

## 内置清理规则

规则的唯一来源是 [`shared/cleanup-rules.json`](shared/cleanup-rules.json)，Rust 扫描器与 TypeScript 类型共用这份数据。

| 等级 | 数量 | 典型项目 |
| --- | --- | --- |
| 可放心清理（safe） | 14 | 用户临时文件、Windows 临时目录、Chrome / Edge / Firefox 缓存、系统网页缓存、DirectX / NVIDIA 着色器缓存、应用崩溃转储、错误报告缓存、传递优化缓存、预读取文件、缩略图缓存、VS Code 缓存 |
| 建议先确认（caution） | 7 | Windows 更新下载缓存、蓝屏小转储、回收站、npm / pnpm / pip / Yarn 缓存 |
| 谨慎处理（risky） | 4 | Windows.old、休眠与快速启动文件、WinSxS 旧组件、系统还原点 |

高风险项目全部标记为“仅建议”，不会被删除。它们会给出具体操作建议，例如：

```powershell
# 不使用休眠时关闭休眠，hiberfil.sys 会自动移除
powercfg /h off

# 清理 WinSxS 旧组件（需要管理员权限）
DISM /Online /Cleanup-Image /StartComponentCleanup
```

`Windows.old` 建议通过“设置 → 系统 → 存储 → 临时文件”清理；系统还原点通过“系统保护”管理。

## 安全设计

- **信任边界**：清理操作只接受规则 ID 或后端已登记的候选项 ID；前端无法传入任意文件路径。清理时 Rust 会重新展开规则并校验。
- **受保护路径**：`C:\`、Windows、WinSxS、System32、Program Files、ProgramData、用户目录、AppData 根目录、Downloads / Desktop / Documents 等不允许作为删除根；同时拒绝这些路径的祖先。
- **重解析点**：扫描不跟随符号链接 / 目录联接；清理时只处理链接本身或直接跳过，不会删除链接指向的目标。
- **管理员权限**：需要管理员权限的规则在标准权限下会被禁用；后端在执行前再次检查，避免前端绕过。
- **删除方式**：
  - 永久删除会立即释放空间，无法恢复；
  - 移入回收站需要清空回收站后才会释放空间；超过回收站容量的文件可能被 Windows 直接永久删除；
  - “回收站”规则始终是彻底清空，不受清理方式影响。
- **LLM 边界**：模型只会收到候选元数据；不会自动执行任何清理。LLM 结果可能误判，应用会明确提示。
- **候选项校验**：清理 AI 候选时只接受服务端扫描期间登记的路径，并额外要求位于当前用户目录内、不是关键路径、不是 DriveTidy 自己的数据目录。

## 技术栈

- **桌面端**：Tauri 2.13.1（Rust）
- **前端**：Next.js 16.5.3（静态导出）、React 19.3.1、Ant Design 6.7.4、Tailwind CSS 4.3.5、Zustand 5.1.0
- **扫描与清理**：Rust 标准库遍历、`trash` 回收站集成、`glob` 路径展开、`windows-sys` 系统 API
- **LLM 请求**：`reqwest` + rustls（OpenAI 兼容协议，支持 HTTP 代理）
- **构建 / 质量**：TypeScript 6.0.3、ESLint 10.17.0、Vitest 5.1.2、Playwright 1.66.1、Rust 内置测试

## 实现架构

- **Rust 清理核心**（`src-tauri/src/cleaner`）：
  - `scan.rs`：规则扫描、目录体积计算、回收站查询；
  - `clean.rs`：安全校验、永久删除、移入回收站、空回收站、部分失败统计；
  - `candidates.rs`：AI 候选项发现、登记、安全清理；
  - `llm.rs`：提示词、OpenAI 兼容请求、JSON 解析与容错；
  - `rules.rs` / `history.rs` / `platform.rs` / `types.rs`：规则加载、历史记录、Windows API 与数据类型；
  - Tauri 命令负责异步任务与前端事件推送，清理结果写入本机历史。
- **共享规则**（`shared/cleanup-rules.json`）：同一份数据同时驱动 Rust 扫描器与 TypeScript 展示层，避免两端规则分叉。
- **前端**（`app/`）：Next.js App Router 静态导出；Zustand 管理扫描结果、选择、LLM 配置与历史；Ant Design 提供交互和主题基础，自定义 CSS 负责整体视觉。
- **浏览器演示模式**（`app/lib/demo`）：`pnpm dev` / `pnpm start` 在普通浏览器中提供示例数据，用于界面预览和 E2E 测试；不会读取或修改本机文件。桌面端始终使用 Rust 真实扫描。
- **测试**（`tests/`）：Vitest 单元 / 集成测试覆盖格式化、规则、LLM 配置、演示数据与页面流程；Playwright E2E 覆盖导航、主题、布局、清理确认与 AI 研判流程。

## 开发

前置要求：

- Windows 10 / 11
- Node.js 22+
- pnpm 10+
- Rust stable（建议使用最新稳定版，含 MSVC 工具链）
- Microsoft Edge WebView2 Runtime（Windows 10 / 11 通常已自带）

安装依赖：

```bash
pnpm install
```

浏览器演示模式（示例数据，不修改本机文件）：

```bash
pnpm dev
```

桌面端开发模式：

```bash
pnpm tauri dev
```

## 测试

```bash
# 类型检查 / Lint
pnpm typecheck
pnpm lint

# 单元 + 集成测试
pnpm test

# E2E（会先执行 pnpm build）
pnpm test:e2e

# Rust 单元测试
cargo test --manifest-path src-tauri/Cargo.toml
```

当前基线：

- Vitest：18 项通过；
- Playwright：5 项通过；
- Rust：26 项通过。

## 构建与发布

本地构建 NSIS 安装包：

```bash
pnpm tauri build
```

产物位于：

```text
src-tauri/target/release/bundle/nsis/DriveTidy_0.1.0_x64-setup.exe
```

安装包当前未做代码签名，首次运行可能出现 Windows SmartScreen 提示。

GitHub Actions 工作流（[`.github/workflows/release.yml`](.github/workflows/release.yml)）会在推送 `v*` 标签时构建 Windows 安装包并自动创建 GitHub Release。发布新版本时更新 `package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json` 中的版本号，然后：

```bash
git tag v0.1.0
git push origin v0.1.0
```

## 已知限制

- 仅面向 Windows C 盘；不处理其他盘符的清理建议。
- Windows.old、WinSxS 与系统还原点只提供操作建议，不在应用内自动删除。
- 标准权限下无法清理 Windows 临时目录、传递优化缓存、预读取文件、Windows 更新缓存等需要管理员权限的项目。
- 被正在运行的程序占用的文件会被跳过，并在清理结果中提示；关闭相关程序后重新扫描即可。
- 回收站与临时目录中的缓存可能在清理后重新生成，因此扫描数字不是长期保证。
- AI 研判依赖所配置的模型质量与网络，可能误判；应用不会自动执行模型建议。
- API Key 以明文形式保存在本机 WebView localStorage 中，未使用系统凭据管理器加密。共享电脑或需要更强隔离时请勿保存 Key。
- 浏览器演示模式只能展示示例数据，无法读取或清理真实磁盘。

## 隐私

DriveTidy 没有账号系统、遥测或 DriveTidy 自营服务器。清理记录、扫描结果与 LLM 配置均保存在本机：

```text
%LOCALAPPDATA%\DriveTidy\history.json
```

LLM 请求直接由本机发往你填写的接口。请求中的候选元数据会经过以下处理：

- 路径中的当前用户目录前缀替换为 `%USERPROFILE%`；
- 不读取、不发送文件内容；
- 不发送扫描结果中的完整路径列表以外的系统信息。

## 免责声明

本项目由个人开发者（Eagle Clark）出于个人兴趣与学习目的开发和维护，仅用于学习、研究、技术交流和代码实践。本项目按“现状”提供，不附带任何明示或暗示的担保。磁盘清理具有不可逆风险：永久删除、清空回收站以及关闭休眠等操作都可能导致数据无法恢复。请在操作前确认项目用途并自行备份重要数据。因使用或无法使用本软件造成的任何直接或间接损失，均由使用者自行承担，作者不承担任何责任。

## 许可证

[MIT](LICENSE)
