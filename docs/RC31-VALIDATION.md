# WindDeck RC31 验收（Windows x64）

未签名工程候选 0.1.0-rc.31，基于已验 RC30，三项小范围改进：空间分屏导航、固定 Mark 行直接 Find、串口文件传输入口及方向说明。没有改变会话结构、连接、记录 writer 或 X/Y/Z 协议传输逻辑。

## 源码冻结及首次构建失败

- 最终源码 `960e51c4176f15d491af285e0a3334edfc29c271/tree7aa23e1ce9aa8a879972f3758487e321bc4f6c32`，功能清单1,113项 SHA-256 `a103fb53acf42b34b5659ba25d2b393225c5e82b5c2b2e177d33e8fd9f7fc68a`。已验 RC30 main `6a6f9354d61d52cf8bf7db1c09cf846ec4cff7ef` 之上严格12路径。
- 三个原始候选：空间导航235770e2，固定 Mark6ce8e8c9，文件传输入口af529a4d。原始联合033ddf2/tree1af4af3。
- 首次构建 [53130917909](https://github.com/CoderLeoX/WindDeck/actions/runs/53130917909) 源码归档18398783683、96,394B、SHA-256 `43cd5cd46cafa215ae72289b9d536f5767db591be6fa352094fafec9342777b7`，CRC全部通过、30组 TAP753/753无失败/跳过、20组真实 Chromium/JIT与旧日志健康均通过；但实际 TypeScript 声明生成报 searchPanel.component.ts:248 TS2345，参数 PinnedMarkPattern 缺少快照数组元素声明所需的 matches 字段，未生成候选软件包。
- 修正仅方法参数声明 `PinnedMarkSnapshot['patterns'][number]`，调用点本来就是快照行，保留严格对象身份；没有 TypeScript 运行逻辑改动。独立原始型别负控准确复现，修正 strict TS 与该方法对应 Angular strictTemplates AOT 通过；完整组件源测试9/9和真实 Chromium Manager复验通过，应用 JS 输出字节完全一致。未减少任何门禁。
- 修正后 CI `62d9da9a3a2e7920c2d2b03ad116587c96d5f92b/tree3373841029ed85e5a14fb0327504fbd7fa732b19`，[全量重建53133421437](https://github.com/CoderLeoX/WindDeck/actions/runs/53133421437)；全量活跃脚本/包装器、源树及精确 SHA 绑定重算，只改来源、投影和该类型源文件 pin。

## 行为与安全边界

- View 中新增四向空间导航，复用现有几何选择算法，不修改分屏拓扑、连接、配置或 pane 顺序。只有相邻方向存在可用窗格才可操作；可信键释放后才执行，持键跨焦点和取消不发送，真实4个 xterm 测试 A→B→D→B→A 无TX，明确的下一按键发送一次120。
- 固定 Mark 行新增 Find，保留每个颜色、启用状态与固定项，仅本地设置当前 literal，支持原有管道符、反斜杠、CJK，选项临时切换并在停止、切换窗格、明确保存时正确恢复；窗口失焦、持键跨焦点/关闭无TX，明确后续 Enter 一次13和原有 q113。真实浏览器旧颜色WebGL ID不变。
- 串口 toolbar 由误导的 XMODEM 通用入口改为 File transfer，清楚显示发 X/Y/Z、收 X/Y；Z 下载/自动检测未支持且不会隐式发送。保留每一个原始协议按钮、独立原生确认及全部后台逻辑，真实4个 viewport 保留操作布局。
- 当前便携程序仍非正式签名发行；真实Win10、物理 UART/USB 热插拔、真实 SSH 目标、完整 DPI 和屏幕物理逐行时间戳仍未实际认证。完整 WindTerm 等价不作宣称。记录功能包括显式手动/配置自动、RAW/文本/时间戳/名称格式、日期与大小切卷，之前 RC25 实际跨UTC午夜证据和 RC19 SSH 60分钟历史证据独立范围见历史记录。

## 正式重建产物与同包原生验收

正式重建已成功：实际独立下载83个源码证据成员 CRC 与 SHA 全部一致，正式 TS 声明生成、webpack及安装包打包成功。30组 TAP 753/753 无失败/跳过，20组真实 Chromium/JIT，2项日志健康通过。

- [正式候选归档18400126638](https://github.com/CoderLeoX/WindDeck/actions/runs/53133421437/artifacts/18400126638)，356,288,501 B，SHA-256 `ddc0ed75e528c71c8c16f6a7b1d8860ef56087bdf67177ddedab9db80ae2f67e`。
- [正式源码归档18399064806](https://github.com/CoderLeoX/WindDeck/actions/runs/53133421437/artifacts/18399064806)，114,188 B，SHA-256 `0b4c11ee8145b090a8424b81bf293c2c259682010549d5b614c2db7036ab3dd5`。
- 实际候选归档7成员与6条 SHA256SUMS 均独立复核。

| 精确产物 | Bytes | SHA-256 |
|---|---:|---|
| winddeck-0.1.0-rc.31-setup-x64.exe | 170,035,168 | `58a15047b2aa5eca46c3484fb1a61de23489649598bd9b1e3abb0a0f5b77ddf5` |
| winddeck-0.1.0-rc.31-portable-x64-with-crt.zip | 186,890,257 | `5341538ff78527148bf2e0015a83fde1e2d6b8604ab973a4fc25b8dd4d15d6b3` |

## 同包原生验收（22/22 PASS）

不可变原生绑定 SHA-256 `353a6661baf7159fdf8913fd7fe1a3439e5ecdbc4ed870530c71121fd93c9d59`。先实际独立安装及便携 GUI/SSH 回显，再并行所有其他原生门禁，22份最终归档全部独立下载验 CRC、外层 SHA、精确包与源/CI 身份。

| 原生工作流 | 门禁数 | 结果 |
|---|---:|---|
| [旧功能53135961463](https://github.com/CoderLeoX/WindDeck/actions/runs/53135961463) | 15 | PASS |
| [连接及地址53136559205](https://github.com/CoderLeoX/WindDeck/actions/runs/53136559205) | 3 | PASS |
| [SFTP键盘53136530874](https://github.com/CoderLeoX/WindDeck/actions/runs/53136530874) | 1 | PASS |
| [专用串口及日志53136579678](https://github.com/CoderLeoX/WindDeck/actions/runs/53136579678) | 2 | PASS |
| [Workbench53136600187](https://github.com/CoderLeoX/WindDeck/actions/runs/53136600187) | 1 | PASS（93/93） |

最终 Workbench 归档18401350880，5,120,523B、SHA-256 `f1469255f97d9afdfa07fc023cfca56a83fb2ca07b7e6e0b40a6dcceff28cd7a`、51成员、93/93真实检查全部通过，layoutErrors=0：
- 实际新固定 Mark Find 指定收到的 `WD_RX_A1_00291` 字面文本，精确选择且固定项不变，禁用项无法Find；可信 held Enter 从 Find 跨实际 xterm 三个键无误发送。
- 实际四个几何方向的分屏与反方向回切准确：B3→B5/B6/B7/B8（右、下、左、上），每组两端边界禁用正确，根数量1，配置与对端数量未变，0TX；View菜单持键跨焦点可信三键0TX。
- 旧 RC30 直接日志跳页、同锚定精确字节及轮换拒绝、RC28 导入/QuickBar 与释放焦点安全均保留。实际完整新进程右Dock300、内容980、宽1280、无恢复会话、重启布局错误0。

实际专用串口归档18401310484，4,631,159B SHA `e64bdedb35546b42c2d307bec5352b20d4b68db0cdae0cf7674f28115d0b6148`，54成员。实际 Windows 合成 UART 对端 Z11/11、Y接收12/12、9/17 原生确认窗口，独立协议 CRC/丢ACK/重传/取消/迟到隔离等旧验收均通过；新 File transfer 工具栏在 Y/Z 两组实际真实点击命中。普通 RAW 31B 完全一致，Z/Y协议排除160/534B，未用物理串口。

## 全量22份最终同包原生证据

| Run | Artifact | Bytes | SHA-256 |
|---:|---:|---:|---|
| 53135961463 | [18401100094](https://github.com/CoderLeoX/WindDeck/actions/runs/53135961463/artifacts/18401100094) | 89,989 | `b94b3da1c184044f86f00cff21619b380e67dd35bf31c9a94e0ea537670b1d48` |
| 53135961463 | [18400925044](https://github.com/CoderLeoX/WindDeck/actions/runs/53135961463/artifacts/18400925044) | 1,201,898 | `957b64f9d5455afb85086e89808b715356b6a0fd29e38fe4dc2e6ef383ba98be` |
| 53135961463 | [18400921095](https://github.com/CoderLeoX/WindDeck/actions/runs/53135961463/artifacts/18400921095) | 85,361 | `3ed01be3fa97720fbb1c017b2533e23f97049b24cbeb73eeadfad69979bca3ae` |
| 53135961463 | [18400850492](https://github.com/CoderLeoX/WindDeck/actions/runs/53135961463/artifacts/18400850492) | 2,255 | `57c110b3ca1bdd215534b3c624d2710400c178a2c866dbc1164adac93955861e` |
| 53135961463 | [18400840835](https://github.com/CoderLeoX/WindDeck/actions/runs/53135961463/artifacts/18400840835) | 1,699,363 | `45388f1d5efc5242b47376b95b94330bdb12dae6b8058cd874b499bc8db0fc28` |
| 53135961463 | [18400650935](https://github.com/CoderLeoX/WindDeck/actions/runs/53135961463/artifacts/18400650935) | 2,072 | `55e25e9f12e2a6008dd5ae539f457995a8711abcb56fbfba114d52e61f4cb680` |
| 53135961463 | [18400640692](https://github.com/CoderLeoX/WindDeck/actions/runs/53135961463/artifacts/18400640692) | 84,522 | `c4c63b6ca9fc362b05e72a164c999e041e1e3f9fa2f758d2953cb18fffe1cd22` |
| 53135961463 | [18400545627](https://github.com/CoderLeoX/WindDeck/actions/runs/53135961463/artifacts/18400545627) | 2,295 | `47d99ec5b63c21ffc0228912eabdd613f705c33049892d2f24b0eec4ce512425` |
| 53135961463 | [18400423166](https://github.com/CoderLeoX/WindDeck/actions/runs/53135961463/artifacts/18400423166) | 2,682,780 | `223d06404159e35686c645845710d73df9a5c689d9ab128d6c08089c0b7cf8f0` |
| 53135961463 | [18400326356](https://github.com/CoderLeoX/WindDeck/actions/runs/53135961463/artifacts/18400326356) | 86,276 | `86cac6bd5d3611320135b4ce8e261a0c43fd36118e93962cbb8e178c8fc25d09` |
| 53135961463 | [18400074509](https://github.com/CoderLeoX/WindDeck/actions/runs/53135961463/artifacts/18400074509) | 1,098,556 | `973881dffb71b758db166bff4e8a942c0d5182c896102c2b7b3eeca836c7af20` |
| 53135961463 | [18400074389](https://github.com/CoderLeoX/WindDeck/actions/runs/53135961463/artifacts/18400074389) | 1,701,219 | `b3a0e06549366878ddb0824975518b619b5e4fe9eee7a5ff211c6d3c5d4432b8` |
| 53135961463 | [18400032338](https://github.com/CoderLeoX/WindDeck/actions/runs/53135961463/artifacts/18400032338) | 1,559,958 | `b60ed1102c00b961dae5122b1c8223cc5489d2ba1c43c50d17fe6f1bdf82082d` |
| 53135961463 | [18399933500](https://github.com/CoderLeoX/WindDeck/actions/runs/53135961463/artifacts/18399933500) | 135,318 | `ee89b9c9e2706a1458d470e4b5b9f1f4265f82869a305831f0e64aa98f9f5e94` |
| 53135961463 | [18399917628](https://github.com/CoderLeoX/WindDeck/actions/runs/53135961463/artifacts/18399917628) | 84,664 | `c6e411adf38c98a1afcb89244054c468ab18099e2da1a6d3b95198d4a471c6f3` |
| 53136559205 | [18400726041](https://github.com/CoderLeoX/WindDeck/actions/runs/53136559205/artifacts/18400726041) | 197,565 | `ea3af4170f942fd1115d440bba3a8d44d77e1fcd8727d28066cfbe5cbb0dee84` |
| 53136559205 | [18400592267](https://github.com/CoderLeoX/WindDeck/actions/runs/53136559205/artifacts/18400592267) | 110,888 | `0052d504aad1347c0957a3afe741abec62871bcf80e549d48a88e7499e36bf19` |
| 53136559205 | [18400311800](https://github.com/CoderLeoX/WindDeck/actions/runs/53136559205/artifacts/18400311800) | 2,683,454 | `f592d0a1c471ef12695cf12876473416fd5a6c59f831cb001833d097d0deffc3` |
| 53136530874 | [18399364761](https://github.com/CoderLeoX/WindDeck/actions/runs/53136530874/artifacts/18399364761) | 145,509 | `7489eea91270f4b916ce41e29a81fdf703c24a2f3602242716cab9d794f65029` |
| 53136579678 | [18401310484](https://github.com/CoderLeoX/WindDeck/actions/runs/53136579678/artifacts/18401310484) | 4,631,159 | `e64bdedb35546b42c2d307bec5352b20d4b68db0cdae0cf7674f28115d0b6148` |
| 53136579678 | [18401185463](https://github.com/CoderLeoX/WindDeck/actions/runs/53136579678/artifacts/18401185463) | 1,917,494 | `c875fdf4d783365ed27741f228850ed0d04df43f27b4b79e1d17cf46d3403ec5` |
| 53136600187 | [18401350880](https://github.com/CoderLeoX/WindDeck/actions/runs/53136600187/artifacts/18401350880) | 5,120,523 | `f1469255f97d9afdfa07fc023cfca56a83fb2ca07b7e6e0b40a6dcceff28cd7a` |

## 验收范围

本版为实际验证的未签名工程候选。真实 Windows 10、物理UART/USB热插拔、实际 U-Boot、用户真实 SSH 主机和完整 DPI/平台矩阵待验证；不声称与 WindTerm 100% 完全等价。底层协议、录制与版本证据均可从 [RC30](RC30-VALIDATION.md) 与 [RC29](RC29-VALIDATION.md) 追溯。
