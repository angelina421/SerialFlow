# 调研与环境

核对日期为 2026-11-24。以下来源为公开项目文档与仓库，版本锁定和传递依赖核对由引入依赖的功能负责。

## 产品与交互参考

| 参考 | 取舍与用途 | 许可或使用边界 |
| --- | --- | --- |
| [Serial Studio](https://github.com/Serial-Studio/Serial-Studio/blob/master/doc/help/License-Agreement.md) | 研究串行数据到仪表盘的配置路径，SerialFlow 侧重从已有日志选取变量 | GPL-3.0-or-later 与商业模块并存，独立实现 |
| [FluentSerialAssistant](https://github.com/txp666/FluentSerialAssistant) | 参考常用串口操作的可达性，保持快速收发路径 | GPL-3.0-or-later，独立实现 |
| [VOFA+](https://www.vofa.plus/docs/learning/dataengines/firewater/) | 对照文本与二进制数据引擎的接入差异，首版优先兼容现有文本日志 | 参考公开协议文档 |
| [VS Code](https://code.visualstudio.com/docs/editing/getting-started/userinterface) | 参考活动栏、编辑区与状态栏的角色分工 | 为 SerialFlow 独立设计布局和视觉 |
| [Node-RED](https://nodered.org/docs/user-guide/messages) | 借鉴消息来源追踪，使用会话、原始字节偏移定位样本 | 独立定义消息模型 |
| [Postman](https://learning.postman.com/latest-v-12/docs/use/use-collections/manage-collections) | 借鉴分组保存可重复执行的通信操作 | 参考使用流程 |
| [Saleae Logic 2](https://www.saleae.com/support/logic-software/viewing-and-analyzing-data/measurements-timing-markers) | 借鉴游标、时间区间测量以及波形与列表定位 | 参考使用流程 |

## 组件选型

| 阶段 | 候选 | 取舍 |
| --- | --- | --- |
| 基础工程 | [Tauri 2](https://v2.tauri.app/)、[官方模板](https://github.com/tauri-apps/create-tauri-app)、React、TypeScript、[Vite](https://vite.dev/guide/) | 采用 Rust stable MSVC、React 19 系列与 Vite 8 系列作为初始基线。模板采用 MIT 或 Apache-2.0。精确版本以初始化时验证通过的锁文件为准。 |
| 界面与状态 | [Dockview](https://github.com/dockview/dockview)、[shadcn/ui](https://github.com/shadcn-ui/ui)、[Zustand](https://github.com/pmndrs/zustand)、[Lucide](https://github.com/lucide-icons/lucide) | 面板复杂度达到需要停靠时验证 Dockview。shadcn/ui 为 MIT。图标与状态依赖在引入时逐项核对。 |
| 串口 | [serialport-rs](https://github.com/serialport/serialport-rs)、[tokio-serial](https://github.com/berkowski/tokio-serial) | 优先验证 serialport-rs 的枚举能力和独立 I/O 线程模型，含取消、超时与拔插行为。 |
| 解析和可视化 | [Rust regex](https://github.com/rust-lang/regex)、[TanStack Virtual](https://github.com/TanStack/virtual)、[uPlot](https://github.com/leeoniya/uPlot) | 分别用于同一解析引擎、终端列表与时序绘图。Rust regex 采用 MIT 或 Apache-2.0，后两项采用 MIT。 |

引入依赖时记录锁定版本、直接及传递依赖许可证和所需声明。分发前按实际依赖生成 `THIRD_PARTY_NOTICES.md`，保留相应版权声明。竞品代码和视觉素材均由 SerialFlow 独立实现。

## Windows 环境

| 项目 | 实测 |
| --- | --- |
| Node.js / npm | 24.15.0 / 11.12.1，选择 npm 作为初始包管理器 |
| Git | 2.56.1.windows.1 |
| WebView2 | 已注册 Evergreen Runtime 157.0.4341.60 |
| Rust / Cargo | PATH 与标准用户安装位置均未发现 Cargo |
| MSVC 与 Windows SDK | `vswhere` 返回无实例，标准 Windows 10 SDK 库目录未找到。需安装或确认其他现有路径。 |

对照 [Tauri Windows 前置条件](https://v2.tauri.app/start/prerequisites/)，原生构建需 Rust stable MSVC、Visual Studio C++ Build Tools 与适用的 Windows SDK。浏览器可以独立验证前端。原生启动需要验证宿主构建与 WebView2 加载。当前环境未发现需求列出的专用前端、Tauri 与 Playwright Skills。
