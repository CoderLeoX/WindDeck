# WindDeck

**面向嵌入式系统与日常工程工作的开源终端工作台。**

[English](README.md) · [源码构建](docs/BUILDING.md) ·
[RC17 验收证据](docs/RC17-VALIDATION.md) · [参与贡献](CONTRIBUTING.md) ·
[许可证与致谢](NOTICE.md)

WindDeck 聚焦嵌入式 Linux、RTOS 工程师的串口调试、SSH、文件传输及连续诊断日志记录，
提供独立维护的 Windows 优先工作台。

项目基于 MIT 许可的开源 [Tabby](https://github.com/Eugeny/tabby) 源码建设，致敬
[WindTerm](https://github.com/kingToolbox/WindTerm) 的用户体验与工程工作流。
我们参考公开文档并使用 REA 等工具进行行为分析，以确定功能需求与验收标准，而非复制
闭源实现、专有资源或品牌。WindDeck 是独立项目，不隶属于两者。

## 当前候选版本：0.1.0-rc.17

本次 Windows x64 构建采用冻结源码
[`3cca6a1`](https://github.com/CoderLeoX/WindDeck/tree/3cca6a1b9f3eb60edb1aca94a6003581862eeb3b)，
已通过 **524 项 TAP 源码回归测试及 2 项日志健康检查**。同一不可变候选包的工作台、
连接、日志和 SFTP 专项验收已经通过；串口日志专项和 **15/15 项原有包级回归**也已通过。
它仍是未签名候选版，不是稳定发行版或真实硬件认证版本。
详见 [RC17 验收记录](docs/RC17-VALIDATION.md)。

| 功能 | 已验证行为及边界 |
|---|---|
| 串口 | 按次配置端口、波特率及询问，取消不打开设备，明确错误、独占及重连保护。Windows 原生枚举及合成对端已验；物理 UART/USB 转接器收发和热插拔仍待验。 |
| SSH | 已保存会话与快速连接，显式主机指纹/身份选择、密码回退，单窗格断开/连接/重连，对隔离本地服务器验证 PTY 与双向回显；不自动扫描私钥。真实用户服务器不在本次覆盖范围内。 |
| 工作台 | 会话树、分组、端点搜索、标签页、上下左右四方向分屏、单窗格连接控制、聚焦布局、全屏、窄窗恢复与持久化。实际验证的布局快捷键只改变本地界面，不向终端发送字节。 |
| QuickBar | 持久化命令组、编辑、面向目标会话的明确确认与取消、实际终端发送及回显；此前回归范围继续纳入验收清单。 |
| 文件传输 | 双栏 SFTP，支持显式路径、前进/后退/返回上级、刷新及过滤；失败或迟到的目录响应不污染导航历史。双向复制 SHA-256 一致、同名不覆盖、取消无副作用和重连均已验。 |
| 连续日志 | 按需开启 RAW RX 与可选时间戳文本，支持文件名格式、时间戳格式、日期和大小切卷、暂停/恢复、查看当前文件及关闭。RC17 模拟日期翻转与大小切卷通过；RC15 还完成过真实午夜验证。物理串口录制及 RC17 长时间自然午夜测试仍待验。 |
| XMODEM | XMODEM-128 上传、CRC/Checksum、取消及合成独立接收端验证；传输暂停/等待时仍可紧急断开，普通重连或波特率改动有保护。真实 U-Boot/USB 转接器仍待验，暂不承诺下载、1K、Y/ZMODEM。 |

XMODEM 不会自动发送 boot 或刷机命令。日志默认不自动开启。SSH 身份须明确选择，
不会静默导入其他终端的私钥。请备份重要日志与配置。

## 下载与试用

[RC17 Windows x64 候选包](https://github.com/CoderLeoX/WindDeck/actions/runs/52802680160/artifacts/18263388499)
为本次验收使用的同一不可变产物，尚非正式发行。包含未签名安装 EXE、便携 ZIP、
SHA-256 清单及许可证说明。GitHub Actions 产物有有效期，且可能需要登录。

- 安装版：`winddeck-0.1.0-rc.17-setup-x64.exe`
- 便携版：`winddeck-0.1.0-rc.17-portable-x64-with-crt.zip`
- [精确哈希、验收数据及未完成项](docs/RC17-VALIDATION.md)
- [原 RC6 已验证范围](docs/RC6-VALIDATION.md)

本候选包已通过所列软件/包级验收，不等于正式发行。隔离试用时请先核对 SHA-256，
使用独立目录的便携包（配置存于 `data-winddeck`）或独立安装，避免覆盖其他终端工具
配置、凭据或日志。串口使用安全的专用测试转接器，SSH 使用隔离测试目标。

RC17 同时完成了 Windows 11 实机隔离验收 13/13；Windows 10、真实串口、完整 DPI/平台
矩阵仍待验证。WindDeck 致力于接近 WindTerm 熟悉的工程工作流，但不声称所有交互完全
一致，也不暗示已经具有稳定签名发行版、经支持的 Linux/macOS 包或正式批准的版本标签。

## 开发与贡献

本仓库承载 WindDeck 源码，而非仅存放差异补丁。参见 [构建说明](docs/BUILDING.md)、
[贡献指南](CONTRIBUTING.md) 与 [发行检查表](docs/RELEASE-CHECKLIST.md)。
使用干净源码树和锁定依赖，优先通过合成测试后再使用真实设备。

欢迎提交可复现的问题、明确功能需求和最小化 PR。不要上传公司的真实设备日志、
密码、SSH 私钥、私有服务器信息或专有代码。

## 许可证与致谢

WindDeck 延续 Tabby 的 MIT 开源基础，完整保留 [原始版权及许可声明](LICENSE)。
参见 [NOTICE](NOTICE.md) 与 [第三方许可说明](THIRD-PARTY-NOTICES.md)。

WindDeck 为独立项目，对 WindTerm、Tabby 等项目的引用用于标明各自的贡献或参考来源，
不代表对方认可或参与 WindDeck。
