# WindDeck RC29 验收（Windows x64）

未签名的工程候选版 0.1.0-rc.29。基于已验 RC28b，新增显式手动单文件 ZMODEM 上传，保留全部旧功能和安全边界，不声称完整 WindTerm 等价、物理硬件认证或稳定签名发行。

## 精确版本、构建与软件包

- 产品 `68300f44ac25490bcb78ed33eedb92084078799d`，tree `c63a56f208e4a18344f61f75a91717f97f2490b9`，功能清单1,108 项 SHA-256 `fcbf818c276d50569bdb6bc72b976b3dac4bb15e69646458e6c3c76bb51a5a08`。
- 独立 CI `76cfa3cbf87a984db8badf1c3c7b9f69b6331355`，tree `a6a49a1a9d7f99a0f6d4a9482150929dda2bc04e`，[构建53118770653](https://github.com/CoderLeoX/WindDeck/actions/runs/53118770653) 成功。
- [候选归档18394621275](https://github.com/CoderLeoX/WindDeck/actions/runs/53118770653/artifacts/18394621275)，356,252,793 B，SHA-256 `a53c354a7a5210af3de09c1e1bd1d56b3370d870892bc667a274efbd73a7368b`。
- [源码证据18394033549](https://github.com/CoderLeoX/WindDeck/actions/runs/53118770653/artifacts/18394033549)，111,493 B，SHA-256 `32fe0232da092badb0c18a4210ee177f499068ab30c3c00b525b5e0475d2f433`。
- 同包验收不可变绑定 SHA-256 `3cbb8071f3ed94f75011533a7a9016da0f076aac51746ff6ddd9ee4ced99dcf9`。

| 精确产物 | 字节数 | SHA-256 |
|---|---:|---|
| winddeck-0.1.0-rc.29-setup-x64.exe | 170,017,364 | `62a70d6af75ea20ef9175a273ca6545c41f83d0969e19870611f1f4ef7bf00fd` |
| winddeck-0.1.0-rc.29-portable-x64-with-crt.zip | 186,871,180 | `c2c6d82d7d6468685f6a886016e52bfbb8bde1033537f2ec6503685f7d2d3ee5` |

独立复核候选归档七个成员、六个 SHA256SUMS 条目及源码归档79个成员，实际外层哈希、CRC、源码身份一致。Windows 28组 TAP 742/742、18组真实 Chromium/JIT、两项日志健康检查均通过。手动 ZMODEM 独立协议13/13，实际 Windows JIT 18个可信操作，预授权前/旧 drain 数据无回放，不授权不发送，明确确认后才传输，终止 OO 的真实 drain 检查通过。64MiB 合成 ACK 的内存边界实测 65,540 次 write、max1316B frame，收敛后额外 ArrayBuffers 峰值1,336B、最终0；源文件分配不计入，非 UART 带宽或整机内存结论。

## 手动 ZMODEM 真实 Windows 原生验收

[原生日志与串口53121782996](https://github.com/CoderLeoX/WindDeck/actions/runs/53121782996) 两项实际门禁通过。最终 [串口证据18394133279](https://github.com/CoderLeoX/WindDeck/actions/runs/53121782996/artifacts/18394133279)，4,603,955 B SHA-256 `b35f662b26dd0a7a01c3ed74962e9a6cb2deb27a6d6b93855c8b7bf811e73429`，54个成员、CRC/绑定均精确。

- ZMODEM 11/11 实际检查，9个真实进程所属原生确认窗，精确文件、SHA、端口、波特率，默认 Cancel；文件通过实际 renderer 文件控件选择，非 OS 原生文件选择器验证。合成受控 COM297 at115200 五次打开，资源全部释放，无物理串口使用。
- 独立 Python CRC 对端，CRC16/32 ZRPOS 多次回退、丢 ACK/重复 ACK 有界，精确 1,025B 文件 SHA-256 `da32dd07522cdf12e6486bced6ef6a956730382210ad4193f0112a9c76b15436`。CRC16、CRC32 成功场景均为真实软件包串口协议交互；模拟远端保护拒绝、取消按钮/Ctrl+C、末尾 OO drain 失败、碎片迟到数据隔离均通过，未额外发送。
- 普通 RAW 31B SHA-256 `a13fe9a68cdf5f5859adfe65b29a695bf1ffdebd431ea5c77166aef03e444cc5`，协议字节排除160B，普通数据精确。未授权阶段39B 保持普通流，无自动协议发送。
- 同包旧 YMODEM 接收12/12、17个实际原生对话窗、精确1025B SHA-256 `6f3ffe215809bd9f15d621207f962185c1f3a44eafe9114e1ebb4bdd45d6c18b`，RAW31B、534B协议字节隔离；既有 X/Y、Ctrl+C 与录像测试未降级。

手动 ZMODEM 仅支持单文件主动授权上传，最大64MiB，ASCII 基名。不会自动运行远端 rz/命令，无预授权发送或自动检测；有界重试、CRC、明确终止和协议隔离。不能保证任意远端遵守保护策略、失败回滚或删除远端残留；不支持下载、批量、跨连接恢复或高速流式模式。

## 全量同包原生验收

22/22 个实际门禁，保留全部旧检查加 ZMODEM11；22份最终归档独立重新下载验证 SHA-256、CRC、精确 source/package 绑定。实际独立安装及便携 GUI 启动均先于后续并行原生测试。

| 工作流 | 实际门禁 | 结果 |
|---|---:|---|
| [旧功能53121325168](https://github.com/CoderLeoX/WindDeck/actions/runs/53121325168) | 14 | PASS（单项 SFTP-completion 未通过，后续同包复验） |
| [连接与地址53121729148](https://github.com/CoderLeoX/WindDeck/actions/runs/53121729148) | 3 | PASS |
| [SFTP keyboard 53121767319](https://github.com/CoderLeoX/WindDeck/actions/runs/53121767319) | 1 | PASS |
| [原生日志与串口53121782996](https://github.com/CoderLeoX/WindDeck/actions/runs/53121782996) | 2 | PASS |
| [工作台53121747817](https://github.com/CoderLeoX/WindDeck/actions/runs/53121747817) | 1 | PASS，89/89实际检查 |
| [SFTP-completion 53122353079](https://github.com/CoderLeoX/WindDeck/actions/runs/53122353079) | 1 | PASS，同包单项复验 |

原 SFTP-completion 在本地文件窗格打开前 timeout，未发生文件传输，失败归档18394800959，113,220 B，SHA-256 `d83a8ece250ce45346e6a70942cc8be04a2f2d1bc851a26fe423e01d9e5a462b` 保留。原来只获得 button 焦点、无同一实际点击见证，SFTP TS/Pug 与 RC28b 完全相同；无法直接归因于产品。仅加强 QA 的精确前置稳定命中与单次实际按鼠标，没有再次发送/放宽条件。最终 [复验18394227747](https://github.com/CoderLeoX/WindDeck/actions/runs/53122353079/artifacts/18394227747) 四次稳定同按钮探测、五个可信 pointer/mouse/click 事件，aria-expanded false→true，实际 local pane 打开，初始对端事件不变；所有旧文件哈希、冲突保护、pending CLOSE、取消和32B部分失败保留检查通过。产品未改。

最终 [工作台归档18394777751](https://github.com/CoderLeoX/WindDeck/actions/runs/53121747817/artifacts/18394777751)，5,134,437 B SHA-256 `9e487e4576133571b9c9ca53cb3b107888f6172b43b00ba070ba76ff3cc1ac72`，51个成员独立验证。89/89 工作台检查、layoutErrors=0：实际广播选择后 Ctrl+C 第一次稳定鼠标选择即通过，3个可信键、21对端字节完全不变；日志分页512B重叠零TX；87B显式 CRLF 多行命令、两条安全会话导入，重启均精确持久化且无自动连接。实际完整新进程右Dock宽300、内容980、视口1280×660、无恢复会话、22个诊断阶段4.925秒、重启布局错误0。

### 最终22份原生证据 SHA-256

| Run | Artifact | Bytes | SHA-256 |
|---:|---:|---:|---|
| 53121325168 | [18395085086](https://github.com/CoderLeoX/WindDeck/actions/runs/53121325168/artifacts/18395085086) | 1,202,052 | `4cbb1c50ed9ef70a95cf94c66eed05a7e2cc10c7b3e48d049b75019dd41e680c` |
| 53121325168 | [18395070015](https://github.com/CoderLeoX/WindDeck/actions/runs/53121325168/artifacts/18395070015) | 1,701,029 | `37c35cea126486b4796b529dfe2477430106dfd27bd9744c09f3081378e499d6` |
| 53121325168 | [18395065013](https://github.com/CoderLeoX/WindDeck/actions/runs/53121325168/artifacts/18395065013) | 2,257 | `15667d6a241b74fb60e306fc808a7874028e264f19baa951169fe2383904802c` |
| 53121325168 | [18394895464](https://github.com/CoderLeoX/WindDeck/actions/runs/53121325168/artifacts/18394895464) | 84,566 | `7849c18275af82b2344def2b31686ce9f8332ea11dc896189dfdc8500564c3e0` |
| 53121325168 | [18394875586](https://github.com/CoderLeoX/WindDeck/actions/runs/53121325168/artifacts/18394875586) | 1,559,848 | `1ca499722c12f38c5d076b671e6021e974fe48c34352abe35755249564533285` |
| 53121325168 | [18394775989](https://github.com/CoderLeoX/WindDeck/actions/runs/53121325168/artifacts/18394775989) | 86,259 | `a7588c72ebe5a67986321c5840ef821ae6236d281b5a143203c67850700382c5` |
| 53121325168 | [18394518722](https://github.com/CoderLeoX/WindDeck/actions/runs/53121325168/artifacts/18394518722) | 1,699,877 | `d82a7f040cd8b09790edf1c25a96114c9c43673db5481e6736a698b45115e6a0` |
| 53121325168 | [18394247646](https://github.com/CoderLeoX/WindDeck/actions/runs/53121325168/artifacts/18394247646) | 134,475 | `c1c004822029c1652a1d2277848b5c0d78454b8b5848d4ddb34682133a79d615` |
| 53121325168 | [18394226663](https://github.com/CoderLeoX/WindDeck/actions/runs/53121325168/artifacts/18394226663) | 2,300 | `7da4f95f47444c3e6ce6303fbd2fdc555ba68feae75f45cdd2ccfd2be10ddd13` |
| 53121325168 | [18394129774](https://github.com/CoderLeoX/WindDeck/actions/runs/53121325168/artifacts/18394129774) | 84,688 | `f3640664ed21580e1519ffed78bbaf643a145f369313d853f3559b2ff5702156` |
| 53121325168 | [18394062261](https://github.com/CoderLeoX/WindDeck/actions/runs/53121325168/artifacts/18394062261) | 2,074 | `2024f9ba5410fb97ce3cab07db0e364f7c0164feb2186f1cf52c3aa0017a379c` |
| 53121325168 | [18393739378](https://github.com/CoderLeoX/WindDeck/actions/runs/53121325168/artifacts/18393739378) | 2,669,271 | `130c85595dab20e1923359bb8ed120295ea56529987bf47ba2cb5393a55d37ce` |
| 53121325168 | [18393454387](https://github.com/CoderLeoX/WindDeck/actions/runs/53121325168/artifacts/18393454387) | 85,650 | `0734098a1be34524171c43f7a7d7117bbb3ad5799d7c5ba7128b35574e018ab2` |
| 53121325168 | [18393079944](https://github.com/CoderLeoX/WindDeck/actions/runs/53121325168/artifacts/18393079944) | 91,156 | `e8aefb066fcb77dd43acd8bfb4d63d3557f0d1beee5d5b96f0ff5a0e3b790b27` |
| 53121729148 | [18394926178](https://github.com/CoderLeoX/WindDeck/actions/runs/53121729148/artifacts/18394926178) | 109,969 | `51a19e14af8c6ec94103483bb61f12a172b9981d70238db99e82728ce503aa34` |
| 53121729148 | [18394462538](https://github.com/CoderLeoX/WindDeck/actions/runs/53121729148/artifacts/18394462538) | 2,669,108 | `c637d2a01cb34bbdf5a8d80fe1ca726245ff2fc7a9ce89f0f578e5fec52d7199` |
| 53121729148 | [18394327270](https://github.com/CoderLeoX/WindDeck/actions/runs/53121729148/artifacts/18394327270) | 197,204 | `3e6a15ffcdf82f9293cb35ff4701b391b549e4e78d73b1fd7283f99e901b5cd4` |
| 53121767319 | [18394762407](https://github.com/CoderLeoX/WindDeck/actions/runs/53121767319/artifacts/18394762407) | 151,651 | `72126038c8524557ee62d17595e2cf2fda794b5db5f1c75b7713a50be15143c1` |
| 53121782996 | [18394626617](https://github.com/CoderLeoX/WindDeck/actions/runs/53121782996/artifacts/18394626617) | 1,919,852 | `fc717acb3e73074cefa6bbebc203c5bad5ae9b185b14618197b7f9b29699fa76` |
| 53121782996 | [18394133279](https://github.com/CoderLeoX/WindDeck/actions/runs/53121782996/artifacts/18394133279) | 4,603,955 | `b35f662b26dd0a7a01c3ed74962e9a6cb2deb27a6d6b93855c8b7bf811e73429` |
| 53121747817 | [18394777751](https://github.com/CoderLeoX/WindDeck/actions/runs/53121747817/artifacts/18394777751) | 5,134,437 | `9e487e4576133571b9c9ca53cb3b107888f6172b43b00ba070ba76ff3cc1ac72` |
| 53122353079 | [18394227747](https://github.com/CoderLeoX/WindDeck/actions/runs/53122353079/artifacts/18394227747) | 1,101,471 | `b7bee323388665e76b5b859e95f4e632a33a27e0783f9d62b949f3b1178d962a` |

## 边界与历史证据

[RC28b](RC28-VALIDATION.md) 的广播几何/选择保护、日志分页、会话导入及多行 QuickBar 功能已全部同包回归。历史 [RC25真实 UTC 跨午夜30分钟合成串口](RC25-MIDNIGHT-SOAK.md) 的14,327帧精确、旧日文件冻结、新日增长、同 writer 重连及零TX证明仅适用于其原精确包；RC29 普通 writer 路径未改。物理 CH340/UART、USB 热插拔、真实 U-Boot、用户真实 SSH 主机、Windows 10、完整屏幕行时间戳和完整 DPI/平台矩阵仍未实际验收。不暗示完整 WindTerm 等价、正式签名发行或经验证 Linux/macOS 二进制支持。
