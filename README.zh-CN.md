<p align="center"><img src="public/serialflow.svg" width="76" alt="SerialFlow"></p>

<h1 align="center">SerialFlow</h1>

<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong></p>

<p align="center">Windows 串口与网络调试工具 · 可视化数据处理 · 实时示波器</p>

<p align="center">
  <a href="https://github.com/angelina421/SerialFlow/releases/download/v0.1.0/SerialFlow_0.1.0_x64-setup.exe"><strong>下载 Windows 安装包</strong></a> ·
  <a href="#功能介绍">功能介绍</a> ·
  <a href="#界面截图">界面截图</a> ·
  <a href="#快速上手">快速上手</a> ·
  <a href="#工作流插件">工作流插件</a> ·
  <a href="docs/user-guide.md">完整手册</a>
</p>

## 软件下载

**[下载 SerialFlow v0.1.0 Windows x64 安装包](https://github.com/angelina421/SerialFlow/releases/download/v0.1.0/SerialFlow_0.1.0_x64-setup.exe)** · [版本说明](https://github.com/angelina421/SerialFlow/releases/tag/v0.1.0)

双击下载的安装包，按向导完成安装。如果系统缺少 WebView2，安装向导会联网下载。无需安装 Node.js 或 Rust。

## 功能介绍

SerialFlow 把设备通信、数据解析和波形显示放在同一个窗口。收到 `Hot=30.5,Cold=21.5` 后，可以把两个读数分别连到运算节点，输入 `温差 = hot - cold`，同时绘制两路温度和温差。

| 功能 | 可以做什么 |
| --- | --- |
| 多路连接 | 同时打开多个串口、TCP 客户端、TCP 服务端或 UDP 端点。同一串口的收发节点共用连接。 |
| 收发终端 | 切换 UTF-8 与 HEX，筛选 RX / TX，发送文件，保存当前日志或持续录制原始接收字节。 |
| 参数提取与组帧 | 用可视化表格或正则提取文本参数。处理二进制帧时可指定帧头、帧尾、字段类型和大小端。 |
| 节点工作流 | 将提取的参数分别连到运算、绘图或发送节点。跨设备计算可按数据中的时间戳或帧号配对。 |
| 实时示波器 | 多张图独立显示，按通道调整颜色和纵轴比例。滚轮缩放、拖动回看，用 A/B 游标测量。 |
| 无硬件测试 | 用内置波形发生器验证公式，或用一对虚拟串口测试命令和响应。 |

## 界面截图

### 连接与收发

在 VCOM1 发送 `READ TEMP`，从 VCOM2 手动回复温度。橙色 TX 和青色 RX 分别标出请求与响应。

![浅色主题下的串口终端，显示六组温度请求和响应](docs/images/terminal.png)

### 工作流与示波器

数据生成器每 20 ms 输出一个样本。参数提取节点读出 `temp`，下方示波器显示 1 Hz 正弦波。

![浅色主题下的数据生成、参数提取和绘图节点，以及实时温度曲线](docs/images/workflow.png)

## 快速上手

### 不接设备，先画一条曲线

1. 打开「工作流」。在初始画布中删除「串口接收」，保留「参数提取」到「绘图」的连线。
2. 从插件库拖入「数据生成」，将右侧 `Temp` 输出连接到「参数提取」的左侧输入。
3. 点击「运行工作流」，再点底部「绘图 1」。默认曲线在 20 和 30 之间变化，每秒一个周期。
4. 滚动鼠标缩放时间轴，按住左键拖动回看。点击「继续显示」回到最新数据。

### 用两个虚拟串口测试收发

1. 打开「连接」，选择串口 **VCOM1** 并连接。点「添加连接」，再打开 **VCOM2**。
2. 在 VCOM1 的发送框输入 `READ TEMP`，按 **Ctrl+Enter**。切到 VCOM2，确认 RX 收到了命令。
3. 在 VCOM2 发送 `Temp=25.6`，回到 VCOM1 查看回复。虚拟串口仅在当前应用实例内互通。

### 接入真实设备

选中设备的 COM 口，核对通信参数后点击「连接串口」。默认使用 **115200、8N1、无流控**。在工作流中点击「串口接收」的齿轮，选择已打开的端口。若设备逐行输出 `Temp=25.6` 这样的文本，默认规则即可提取温度。

> 文本发送默认追加 CRLF（`\r\n`），HEX 和文件按原始字节发送。点击「运行并发送」前请核对目标设备，避免将数据转发回同一输入。

更多示例见[多串口配对](docs/user-guide.md#按帧号计算两路温差)、[HEX 帧解析](docs/user-guide.md#hex-参数提取)、[示波器操作](docs/user-guide.md#示波器查看)和[本地插件预设](docs/user-guide.md#本地插件库)。

## 工作流插件

从左侧插件库拖入节点，点击齿轮或右键编辑属性。把右侧输出圆点连到下一个节点的左侧输入圆点。同一个输出可以分给多个节点，例如把原始温度同时送去计算和绘图。

| 内置插件 | 用途 | 连接示例 |
| --- | --- | --- |
| 串口接收 | 从已打开的端口读取字节。可以添加多个实例，分别绑定不同设备。 | 串口接收 → 参数提取 |
| 参数提取 | 解析文本或 HEX 帧，每个参数都有独立的数值输出。 | 从 `Hot=30.5,Cold=21.5` 提取 `hot` 和 `cold` |
| 数值运算 | 每条输入线对应一个变量，等号左侧的名称就是唯一的输出。 | `delta = hot - cold` → 绘图，温差为 `9` |
| 绘图 | 按接收时间或帧号等字段绘制波形，支持多通道和多张图。 | 把 `hot`、`cold` 和 `delta` 接到同一张图 |
| 数据生成 | 生成正弦波、方波、三角波、锯齿波、噪声或常量。 | 数据生成 → 绘图，离线测试 |
| 数据组帧 | 将多个数值按指定顺序打包为文本或二进制帧，可设置帧头、帧尾、类型和字节序。 | 两个数据生成节点 → 数据组帧 → 串口发送 |
| 命令发送 | 保存 UTF-8 或 HEX 命令，每按一次「发送」输出一次。 | 命令发送 → 串口发送，手动查询 `READ TEMP` |
| 串口发送 | 将上游数据写入已打开的端口。可同时接多条手动命令和一路自动数据。 | 数据组帧 → 串口发送，点击「运行并发送」后逐帧发送 |

### 导入自己的插件预设

下载[毫伏转伏示例](examples/plugins/millivolts.json)，在「工作流」中点击「导入」，选择保存的 JSON 文件。把「本地」里的 **mV → V** 拖到画布，接入名为 `ch1` 的数值输出，再连接绘图。输入 `1500` 时，曲线应显示 `1.5`。

预设保存在本机，使用内置节点的配置。每个文件最大 16 KiB，支持参数提取、数值运算、绘图、数据组帧和数据生成。详见[预设格式](docs/user-guide.md#本地插件库)。

## 参与开发

SerialFlow 使用 Tauri 2、Rust、React 和 TypeScript。欢迎[报告问题](https://github.com/angelina421/SerialFlow/issues)。开发环境、测试命令与打包步骤见[贡献指南](CONTRIBUTING.md)，数据处理流程见[架构文档](docs/architecture.md)。

## 代码签名政策

v0.1.0 安装包尚未签名。请参阅 [Code signing policy（代码签名政策）](docs/code-signing.md)和[隐私政策](docs/code-signing.md#privacy-policy)。

## 许可证

项目代码采用 [MIT 许可证](LICENSE)。依赖信息见[第三方声明](THIRD_PARTY_NOTICES.md)。
