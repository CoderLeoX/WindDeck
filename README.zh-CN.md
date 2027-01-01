# WindDeck

**面向嵌入式系统与日常工程工作的开源终端工作台。**

[English](README.md) · [源码构建](docs/BUILDING.md) ·
[RC31 验收证据](docs/RC31-VALIDATION.md) · [参与贡献](CONTRIBUTING.md) ·
[许可证与致谢](NOTICE.md)

WindDeck 聚焦嵌入式 Linux、RTOS 工程师的串口调试、SSH、文件传输及连续诊断日志记录，
提供独立维护的 Windows 优先工作台。

项目基于 MIT 许可的开源 [Tabby](https://github.com/Eugeny/tabby) 源码建设，致敬
[WindTerm](https://github.com/kingToolbox/WindTerm) 的用户体验与工程工作流。
我们参考公开文档并使用 REA 等工具进行行为分析，以确定功能需求与验收标准，而非复制
闭源实现、专有资源或品牌。WindDeck 是独立项目，不隶属于两者。

## 当前候选版本：0.1.0-rc.31

Windows x64 验收通过版本采用冻结源码
[`960e51c`](https://github.com/CoderLeoX/WindDeck/tree/960e51c4176f15d491af285e0a3334edfc29c271)。
**753/753 项源码测试、2/2 项日志健康检查、20 组真实 Windows Chromium/JIT 回归、
22/22 项同一产物原生验收** 全部通过（其中工作台实际 93/93）。
真实独立安装和便携启动、SSH localhost、Windows 原生串口枚举及软件模拟对端已验。
这是未签名候选版，非稳定发行或真实硬件认证版本。
详见 [RC31 验收记录](docs/RC31-VALIDATION.md)。

| 功能 | 行为及已验证边界 |
|---|---|
| 串口 | 按次配置端口、波特率和询问，取消不打开设备，明确错误、独占、定时发送、RX HEX 与重连保护。Windows 原生枚举及合成对端已验，物理 UART/USB 转接器收发、热插拔待验。 |
| SSH 与地址栏 | 已保存会话、快速连接、显式主机指纹/身份、密码回退及单窗格断开/连接/重连；支持 DNS/IPv4 与可选端口，明确确认且默认取消，编辑器焦点保留；编辑当前合法 SSH 地址时自动预填并全选，不自动连接。会话浏览支持当前分组/同层/协议/全部范围，精确聚焦打开窗格或定位已保存会话，不自动连接。可本地预览并显式导入安全 WindTerm 会话字段，不导入凭据、脚本或自动连接。使用普通默认配置/历史，非私密/临时隔离连接模式；地址栏不支持 IPv6、URL 内嵌凭据。 |
| 工作台 | 会话树、分组、端点搜索、已打开会话查找、标签页、四向分屏和 View 中的几何相邻窗格导航、单窗格控制、聚焦、全屏、同一标签栏真实拖拽排序、栏外释放取消、过期状态防护及固定边界、Dock 位置、分屏布局模板保存（不复制内联凭据与历史）。实际 Windows 工作台 93/93。 |
| 终端输入与搜索 | 智能 Ctrl+C：选中文本只复制不发送；未选择时每次独立按键只发送一次中断，按住重复不额外发送。全局/分屏广播不向锁定窗格发送；广播红框不改变终端几何、不会清除已有选区。多关键词 Mark、独立窗格持久着色、启用/移除/换色、固定 Mark 行直接字面 Find（退出恢复原搜索选项）与本地焦点。 |
| QuickBar | 持久化命令组、排序、分组过滤、数据型分组导入导出、普通/转义命令及目标确认。支持右键或铅笔逐条编辑或移除已保存命令，明确保存/取消、防止过期配置覆盖，不自动发送。显式多行字面命令支持 LF/CRLF/CR 和字节预览。F6 可显式配置为安全选择器快捷键，未配置保留正常终端按键。 |
| 文件传输 | 双栏 SFTP、地址栏、目录历史、过滤刷新；面板本地键盘操作与终端隔离、文件哈希一致、同名不覆盖和取消已验。 |
| 连续日志 | 手动或配置自动开启记录，RAW RX、可选时间戳文本、文件名/时间戳格式、日期/大小切卷、暂停恢复、原生逐窗格 Log 菜单及当前 writer 所属文本日志有界 64 KiB 分页预览（上一页/下一页/末尾/直接页码定位）、字面查找、大小写、选择复制且不误发送。独立有界 RX 时间记录保留 1024 条，支持逐条文字查找、大小写、冻结快照/显式刷新、窗格独立及本地复制不误发送；非物理终端屏幕逐行时间戳。RC31 实际 Windows 合成 SSH/串口原生门已通过；另有前版 RC24 同包合成串口 30 分钟实测（14,257 帧、字节一致、重连同 writer、Stop 文件不变）。独立的 [RC25 真实 UTC 跨午夜合成 COM293 30 分钟实测](docs/RC25-MIDNIGHT-SOAK.md) 已通过（14,327 帧、字节一致、旧日期文件冻结、新日期继续增长、0TX）；RC31 普通日志 writer 路径未改动。物理串口及 Windows 10 仍待验。 |
| 显式串口文件传输 | 清晰的 File transfer 工具栏入口说明发 X/Y/Z、收 X/Y，不自动识别发送协议。XMODEM-128/1K 上传（CRC/Checksum）、不覆盖现有文件的原子 XMODEM 下载、显式单文件 YMODEM 上传/下载；Windows 合成独立对端正负控、紧急断开、取消及迟到帧隔离已验。新增显式单文件 ZMODEM 上传（最大64MiB，CRC16/32，有界重传/取消，默认取消和精确目标确认）；Windows 合成独立对端已验。ZMODEM 下载/自动侦测/流式高速模式、YMODEM 多文件、物理串口仍待验。 |

已禁用继承的 ZMODEM 自动检测：拒绝未经授权的对端初始化也可能向当前会话发送协议字节。
按场景使用显式 XMODEM、YMODEM、手动 ZMODEM 上传或 SFTP。

XMODEM 不会自动发送 boot 或刷机命令。日志默认不自动开启。SSH 身份须明确选择，
不会静默导入其他终端的私钥。请备份重要日志与配置。

## 下载与试用

[RC31 Windows x64 候选包](https://github.com/CoderLeoX/WindDeck/actions/runs/53133421437/artifacts/18400126638)
为当前验收使用的同一不可变产物，尚非正式发行。包含未签名安装 EXE、便携 ZIP、
SHA-256 清单及许可证说明。GitHub Actions 产物有有效期，且可能需要登录。

- 安装版：`winddeck-0.1.0-rc.31-setup-x64.exe`
- 便携版：`winddeck-0.1.0-rc.31-portable-x64-with-crt.zip`
- [精确哈希、验收数据及未完成项](docs/RC31-VALIDATION.md)
- [历史 RC30 验收](docs/RC30-VALIDATION.md) · [历史 RC29 验收](docs/RC29-VALIDATION.md) · [历史 RC28b 验收](docs/RC28-VALIDATION.md) · [历史 RC27 验收](docs/RC27-VALIDATION.md) · [历史 RC26 验收](docs/RC26-VALIDATION.md) · [历史 RC25 验收](docs/RC25-VALIDATION.md) · [历史 RC24 验收](docs/RC24-VALIDATION.md) · [历史 RC22 验收](docs/RC22-VALIDATION.md) · [RC19 验收](docs/RC19-VALIDATION.md) · [RC6 验收](docs/RC6-VALIDATION.md)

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
