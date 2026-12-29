# WindDeck

**面向嵌入式系统与日常工程工作的开源终端工作台。**

[English](README.md) · [源码构建](docs/BUILDING.md) ·
[RC6 验收证据](docs/RC6-VALIDATION.md) · [参与贡献](CONTRIBUTING.md) ·
[许可证与致谢](NOTICE.md)

WindDeck 聚焦嵌入式 Linux、RTOS 工程师的串口调试、SSH、文件传输及连续诊断日志记录，
提供独立维护的 Windows 优先工作台。

项目基于 MIT 许可的开源 [Tabby](https://github.com/Eugeny/tabby) 源码建设，致敬
[WindTerm](https://github.com/kingToolbox/WindTerm) 的用户体验与工程工作流。
我们参考公开文档并使用 REA 等工具进行行为分析，以确定功能需求与验收标准，而非复制
闭源实现、专有资源或品牌。WindDeck 是独立项目，不隶属于两者。

## 当前候选版本：0.1.0-rc.6

RC6 Windows x64 候选包基于冻结源码提交
[`a78df4f2`](https://github.com/CoderLeoX/WindDeck/tree/a78df4f22825af9712ae9be6c3a4378f7e0ae750)
构建，已通过 **361/361 项源码回归**和 **11/11 路实际 Windows 包级验收**，并通过
不可变产物与证据的最终独立核对。它仍是未签名的候选版本，不是稳定发行版，也没有通过
真实硬件认证。

| 功能 | 已验证行为及边界 |
|---|---|
| 串口工作台 | 设备与波特率配置、按次询问、取消不打开设备、明确枚举失败、独占和重连保护。Windows 原生枚举及实际 GUI 合成适配器通过；物理 UART/USB 转接器收发仍待验。 |
| SSH | 实际打包程序 GUI 对隔离本地服务器完成身份认证、PTY 及双向回显。在 Host Key 核验后，显式选择一次性 RSA-SHA2-512 私钥、密码回退、取消，不自动扫描私钥。真实用户服务器仍待复验。 |
| 工作台 | 会话树、分组、直接新建、端点搜索、标签/分屏、当前连接控制、窄窗和真实重启持久化。 |
| QuickBar | 命令分组持久化、编辑、面向目标会话的明确确认与取消、实际终端发送与回显。 |
| 文件传输 | 双栏 SFTP、双向复制 SHA-256 一致、同名不覆盖、真实重连、空文件延迟完成、取消及部分文件错误提示，均使用隔离对端验证。 |
| 连续日志 | 默认按需开启，原始 RX 与可选时间戳文本、日期/大小切卷、当前日志路径、关闭排空。实际包的 SSH RX 日志已验证；真实 24 小时和物理串口录制仍待验。 |
| XMODEM | XMODEM-128 上传、CRC/Checksum、取消及独立接收端验证，包含实际 Windows 软件对端测试。真实 U-Boot/USB 转接器仍待验，暂不承诺下载、1K、Y/ZMODEM。 |

XMODEM 不会自动发送 boot 或刷机命令。日志默认不自动开启。SSH 身份须明确选择，
不会静默导入其他终端的私钥。请备份重要日志与配置。

## 下载与试用

[**RC6 已通过软件验收的未签名 Windows x64 候选包**](https://github.com/CoderLeoX/WindDeck/actions/runs/52418588910/artifacts/18100093781)
包含安装 EXE、便携 ZIP、SHA-256 清单及许可证说明。GitHub Actions 产物有有效期，且可能需要登录。

- 安装版：`winddeck-0.1.0-rc.6-setup-x64.exe`
- 便携版：`winddeck-0.1.0-rc.6-portable-x64-with-crt.zip`
- [精确验收范围、成员哈希及证据](docs/RC6-VALIDATION.md)

建议先使用独立目录下的便携包，配置保存在独立的 `data-winddeck` 目录，或选择独立安装。
执行前核对 SHA-256，不覆盖原终端工具的配置、身份、凭据或日志；串口请使用已确认安全的
专用测试转接器，SSH 使用隔离测试目标。安装/卸载及旧终端共存已在 Windows CI 实际通过，
独立的 Windows 10/11 人工与真实硬件验收仍待进行。

当前候选包未签名，不等于稳定发行版，暂不宣称 Linux/macOS 已有正式可用发行包。
正式发行还需维护者批准源码与版本标记、审核发行许可/清单，并明确真实验收范围。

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
