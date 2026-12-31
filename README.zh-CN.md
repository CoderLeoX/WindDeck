# WindDeck

**面向嵌入式系统与日常工程工作的开源终端工作台。**

[English](README.md) · [源码构建](docs/BUILDING.md) ·
[RC19 验收证据](docs/RC19-VALIDATION.md) · [参与贡献](CONTRIBUTING.md) ·
[许可证与致谢](NOTICE.md)

WindDeck 聚焦嵌入式 Linux、RTOS 工程师的串口调试、SSH、文件传输及连续诊断日志记录，
提供独立维护的 Windows 优先工作台。

项目基于 MIT 许可的开源 [Tabby](https://github.com/Eugeny/tabby) 源码建设，致敬
[WindTerm](https://github.com/kingToolbox/WindTerm) 的用户体验与工程工作流。
我们参考公开文档并使用 REA 等工具进行行为分析，以确定功能需求与验收标准，而非复制
闭源实现、专有资源或品牌。WindDeck 是独立项目，不隶属于两者。

## 当前候选版本：0.1.0-rc.19

本次 Windows x64 候选构建采用冻结源码
[`ae305022`](https://github.com/CoderLeoX/WindDeck/tree/ae305022be6b93c57afe81ad4dc6079d74914661)，
已通过 **539/539 项 TAP 源码回归测试及 2/2 项日志健康检查**，同一原始产物的最终云端验收通过（原有 15/15、工作台 48/48、SFTP 12/12 + 16/16、原生日志和连接/地址）。两组独立的真实 Windows 11 桌面验收均通过：地址栏焦点专项 6/6、原有桌面回归 13/13。
它仍是未签名候选版，不是稳定发行版或真实硬件认证版本。
详见 [RC19 验收记录](docs/RC19-VALIDATION.md)。

| 功能 | 行为及已验证边界 |
|---|---|
| 串口 | 按次配置端口、波特率及询问，取消不打开设备，明确错误、独占及重连保护。Windows 原生枚举及合成对端已验；物理 UART/USB 转接器收发、热插拔仍待验。 |
| SSH 与地址栏 | 已保存会话、快速连接、显式主机指纹/身份、密码回退及单窗格断开/连接/重连。地址栏接受 DNS/IPv4 与可选 SSH 端口，启动前明确确认且默认取消，要求全局主机指纹验证处于开启状态；使用普通已保存默认配置及历史。取消原生确认后仅在原编辑器仍属当前窗格时恢复其焦点，避免后续按键误发到终端。不是私密/临时隔离连接模式，不支持 IPv6、URL 内嵌凭据。 |
| 工作台 | 会话树、分组、端点搜索、标签页、四向分屏、单窗格控制、聚焦、全屏、窄窗恢复与持久化。布局快捷键留在本地；实际工作台专项 48/48 通过。 |
| QuickBar | 持久化命令组、编辑、面向目标会话的明确确认与取消、实际终端发送及回显。 |
| 文件传输 | 双栏 SFTP、显式路径、目录历史、刷新及过滤。面板焦点下支持前进/后退/上级、F5 刷新、Alt+D 地址、Home/End 首末项及 Enter 打开目录；包括自定义键位在内的已知终端发送、复制、粘贴、清屏动作不会误发到终端。实包验证面板零误发送、正常终端按键字节不变、双向传输哈希一致、同名不覆盖及取消无副作用。 |
| 连续日志 | 按需开启 RAW RX 与可选时间戳文本，支持文件名/时间戳格式、日期和大小切卷、暂停/恢复、查看当前文件及关闭。实际终端叶子窗格原生 Log 菜单直接提供当前录制动作，SSH 与合成串口菜单各 10/10 通过。RC19 模拟跨日/大小切卷及独立的 RC15 自然午夜已验证；物理串口录制及 RC19 长时自然午夜仍待验。 |
| XMODEM | XMODEM-128 与 1K 上传、合成 CRC/Checksum、取消及合成独立接收端验证；传输暂停/等待时仍可紧急断开，常规重连/波特率改动有保护。真实 U-Boot/USB 转接器仍待验，暂不承诺下载、Y/ZMODEM。 |

已禁用继承的 ZMODEM 自动检测：拒绝未授权的对端初始化也可能向当前会话发送协议字节。
请使用显式 XMODEM/SFTP；YMODEM 和显式手动 ZMODEM 尚待实现。

XMODEM 不会自动发送 boot 或刷机命令。日志默认不自动开启。SSH 身份须明确选择，
不会静默导入其他终端的私钥。请备份重要日志与配置。

## 下载与试用

[RC19 Windows x64 候选包](https://github.com/CoderLeoX/WindDeck/actions/runs/52823634258/artifacts/18272061074)
为当前验收使用的同一不可变产物，尚非正式发行。包含未签名安装 EXE、便携 ZIP、
SHA-256 清单及许可证说明。GitHub Actions 产物有有效期，且可能需要登录。

- 安装版：`winddeck-0.1.0-rc.19-setup-x64.exe`
- 便携版：`winddeck-0.1.0-rc.19-portable-x64-with-crt.zip`
- [精确哈希、验收数据及未完成项](docs/RC19-VALIDATION.md)
- [历史 RC17 验收](docs/RC17-VALIDATION.md) · [RC6 验收](docs/RC6-VALIDATION.md)

隔离试用时请先核对 SHA-256，使用独立目录的便携包
（配置存于 `data-winddeck`）或独立安装，避免覆盖其他终端工具配置、凭据或日志。
串口使用安全的专用测试转接器，SSH 使用隔离测试目标。

Windows 10、真实串口、真实用户 SSH 目标、完整 DPI/平台矩阵仍待验证。
WindDeck 致力于接近 WindTerm 熟悉的工程工作流，但不声称所有交互完全一致，也不暗示
已经具有稳定签名发行版、经支持的 Linux/macOS 包或正式批准的版本标签。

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
