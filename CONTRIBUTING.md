# 参与 SerialFlow 开发

先在 Windows 上配置开发环境。没有硬件时可以用内置生成器和 VCOM1 / VCOM2 复现大部分数据处理问题。

## 提交问题

请附上 Windows 版本、应用版本或提交号、接口类型、最小复现步骤、预期和实际结果。数据解析问题建议附一帧脱敏后的原始字节、行尾、字段类型及期望值。涉及连接时说明问题能否在虚拟端口复现。请不要附带完整设备日志或私有地址。

## 代码位置

| 路径 | 负责内容 |
| --- | --- |
| `src/workbench/` | 导航、连接标签、分栏和状态栏 |
| `src/serial/` | 连接会话、终端、发送编码、日志缓冲 |
| `src/plugins/workflow/` | 节点、连线校验、运算、组帧与自动发送 |
| `src/plugins/regex/` | 提取规则、采样历史和示波器 |
| `src/preferences/` | 主题和中英文界面文案 |
| `src-tauri/src/` | Rust 桌面入口、设备 I/O、解析、文件录制和 IPC |
| `scripts/` | Windows 工具链选择和前端测试 |

协议或数据流改动请同步更新[架构文档](docs/architecture.md)和[使用指南](docs/user-guide.md)。设计记录和路线图包含规划内容，当前操作以使用指南为准。

## 配置开发环境

需要 Windows、Node.js 22.12 或更高版本（推荐 24）、npm、Rust stable MSVC 和 WebView2 Runtime。请在 Visual Studio Build Tools 中安装「使用 C++ 的桌面开发」和 Windows SDK。可参阅 [Tauri Windows 环境准备](https://v2.tauri.app/start/prerequisites/)。

在项目根目录打开 PowerShell。首次获取代码可运行 `git clone https://github.com/angelina421/SerialFlow.git`，再执行 `cd SerialFlow`。

```powershell
rustup toolchain install stable-msvc
npm ci
npm run tauri dev
```

运行 `npm run build:installer` 生成安装向导，默认输出到 `target/release/bundle/nsis/`。首次打包需联网获取 NSIS 工具。GitHub Actions 构建通过后，可在对应任务的 Artifacts 中下载压缩包，解压后运行安装程序。

若只想预览前端，可用 `npm run dev`，浏览器预览无法访问桌面串口接口。

## 本地检查

在项目根目录运行。桌面开发和前端预览都占用 5173 端口，启动其中一个即可。

```powershell
npm ci
npm test
npm run build
rustup component add rustfmt clippy --toolchain stable-msvc
cargo +stable-msvc fmt --all -- --check
cargo +stable-msvc clippy --workspace --all-targets --locked -- -D warnings
cargo +stable-msvc test --workspace --locked
npm run build:installer
```

改动终端时，分别核对文本和 HEX 发送、暂停期间继续接收、筛选、恢复和清空。改动工作流时，验证离线示例以及停止后不再自动发送。虚拟端口不能验证波特率、USB 驱动和真实设备时序。界面改动请检查深浅主题、窄窗口及键盘焦点。

## 提交改动

1. 从 `develop` 建立 `feature/<name>` 分支，保持一次提交解决一个可描述的问题。
2. 为行为变化补上回归测试，保留锁文件。请勿提交构建目录、本地工作树、抓包或私有配置。
3. 提交 PR 到 `develop`，写清修改原因、复现步骤、执行过的检查和未验证的设备。界面修改可附脱敏截图。
4. 审核意见在原分支修正。维护者审核后使用 `--no-ff` 合并。发布分支从 `develop` 创建，紧急修复分支从 `main` 创建。发布后同步回 `develop`。
