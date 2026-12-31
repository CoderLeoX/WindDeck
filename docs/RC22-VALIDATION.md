# WindDeck RC22 验证报告

## 版本绑定（实际 Windows 安装包，非源码推断）

- 功能代码提交：`6a51ec02aef041958db1fec7d493082c29614f4a`，tree `4d5497d6ac12fbede0971915f1ba928d9d3c6e7a`。
- 功能投影1043路径 SHA256 `d58011610b286bde1d3b2d8716c0cc824abb52cea5d0e58002744d507420d83a`。
- [唯一成功候选构建 53002041384](https://github.com/CoderLeoX/WindDeck/actions/runs/53002041384)，CI `e6eb5338650a07c999ffc673392cb4d7f108eba0`。
- [候选外层 ZIP 18345672717](https://github.com/CoderLeoX/WindDeck/actions/runs/53002041384/artifacts/18345672717)，355568668 B，SHA256 `0a48b67f03cd2f2413392fe66c77f5ccf2310b277a3aaf3545266f1220a9c552`。
- [源码验证证据 18345992959](https://github.com/CoderLeoX/WindDeck/actions/runs/53002041384/artifacts/18345992959)，79544 B，SHA256 `b8d5fbd1d1cf1a6e1b582b216d54a93ab10236922421b0d195ba0175445bccba`。
- 同包绑定 manifest SHA256 `d5c82811bd2cc38e4e40c87c9d899195c891a41225a0d05a20cd00a52a1b30b7`。
- Setup x64 169700760 B SHA256 `19c912744888b130e5477973420d083791d449dcc1d29008caf85361c8866483`；Portable x64 + CRT 186488945 B SHA256 `51edb818cc35de3ed8ad10104e883ca768ed53049217d88e49cc8b27206c656f`。

## 变更和基线

在 RC19 的连接、日志、SFTP、XMODEM 上传和工作台基线上：
1. 多模式文字 Mark、持续 Pin/Unpin，实际 Angular 键盘事件，逐窗格隔离；本地 Home/End/Ctrl+C 不向设备发送。
2. QuickBar 明确转义控制字节，默认取消确认；组过滤下拉框和 native 焦点防护；指定会话单独发送。
3. 标签位置四向、窗格焦点、打开会话 Finder、活动会话重命名/定位保存的配置。旧会话连接身份不变。
4. RX 文本日志 UTF-8 分段边界修复、RAW 不变；日志尾部预览、刷新/复制均为本地操作。
5. XMODEM CRC/checksum 接收（显式目标确认，原子写入/不覆盖，取消后的迟到协议字节隔离），关闭未经用户明确操作的旧 ZMODEM 自动发送。

## 证据

实际 Windows 构建：599/599 TAP + 2 健康检查 + 两组实际 Angular JIT。此前初次 CI 只在独立 JIT fixture 缺少根 Bootstrap CSS（锁定版本5.3.8）失败；补齐临时测试工具/清理，不改功能源码。独立检查所有候选成员 SHA 一致。以下为独立 Windows 实际同包验收制品，均验证 ZIP 长度、SHA256、source.txt、exact-build-binding，使用合成隔离串口（非物理 COM）及本机 SSH。

| 验收项 | Run / Artifact | SHA256 |
| --- | --- | --- |
| rc9-real-logging | [53005113495 / 18347255727](https://github.com/CoderLeoX/WindDeck/actions/runs/53005113495/artifacts/18347255727) | `a2e15735b9050cf9c39fb1f8c35393d34874952d39d27a762d249f85fd2904ee` |
| rc9-real-install | [53005113495 / 18347240021](https://github.com/CoderLeoX/WindDeck/actions/runs/53005113495/artifacts/18347240021) | `07708820fe39ec2b0e3e38436fd5441d20e9fd73decff235a530b4a387650c0a` |
| rc9-real-session-tree | [53005113495 / 18346751088](https://github.com/CoderLeoX/WindDeck/actions/runs/53005113495/artifacts/18346751088) | `83532613dd36df2c15739267c57f1ad65c0e258ea9ae9e807064bd989bdc207c` |
| rc9-real-xmodem-gui | [53005113495 / 18346641532](https://github.com/CoderLeoX/WindDeck/actions/runs/53005113495/artifacts/18346641532) | `2ca27437165a6e397c0956ba6fb21cf16ca1eb806f5cf5350ded7c987548355d` |
| rc9-real-paste | [53005113495 / 18346537712](https://github.com/CoderLeoX/WindDeck/actions/runs/53005113495/artifacts/18346537712) | `170b3d6c14178c7e9b9a60c67f6612e06169aa23e46ffb9302381eef450d5e7e` |
| rc9-real-gui | [53005113495 / 18346306608](https://github.com/CoderLeoX/WindDeck/actions/runs/53005113495/artifacts/18346306608) | `8f808ce360a67890ad59b9e0458c9bfef93e528447d663fdeb253645dc639640` |
| rc9-real-rsa-cancel | [53005113495 / 18346251744](https://github.com/CoderLeoX/WindDeck/actions/runs/53005113495/artifacts/18346251744) | `def1e284ca71bf160cc4c3f7b83c4cd33de9d6145db6ac990ea8e201c9de53f4` |
| rc9-real-rsa-fallback | [53005113495 / 18346107419](https://github.com/CoderLeoX/WindDeck/actions/runs/53005113495/artifacts/18346107419) | `5bd891d840591925f82fdc48634c603572c12df8ca9d05b1843f2f2ba462d624` |
| rc9-real-interaction | [53005113495 / 18345952390](https://github.com/CoderLeoX/WindDeck/actions/runs/53005113495/artifacts/18345952390) | `a5f257f1d030ab394982c2bca036d2b125cc8208c1053590a3f292ff96aa1830` |
| rc9-real-rsa-reject | [53005113495 / 18345813303](https://github.com/CoderLeoX/WindDeck/actions/runs/53005113495/artifacts/18345813303) | `be975f9633155c67e91e4a9df13545a886a4b393c902257a90aaec7b3e1771d6` |
| rc9-real-rsa-verify-disabled | [53005113495 / 18345738559](https://github.com/CoderLeoX/WindDeck/actions/runs/53005113495/artifacts/18345738559) | `d7abd3bbd4f1e838882d7905daff42f2559731cee9b619eb658d0778286fa0bc` |
| rc9-real-sftp | [53005113495 / 18345738485](https://github.com/CoderLeoX/WindDeck/actions/runs/53005113495/artifacts/18345738485) | `9e80cbf9a69302cc895624f18fcd58dfbc7993432641893745c0cde6341ca794` |
| rc9-real-sftp-completion | [53005113495 / 18345514060](https://github.com/CoderLeoX/WindDeck/actions/runs/53005113495/artifacts/18345514060) | `09924eaab2c25fefd9279785c91dd94f527480afde3f28faa95d47c7af74fbb8` |
| rc9-real-rsa-agent-unavailable | [53005113495 / 18345103943](https://github.com/CoderLeoX/WindDeck/actions/runs/53005113495/artifacts/18345103943) | `ab2437542a8d523405843810e47d208d9a66ca483c76b46d4d77fde615ed3903` |
| rc9-real-rsa-key | [53005113495 / 18344904691](https://github.com/CoderLeoX/WindDeck/actions/runs/53005113495/artifacts/18344904691) | `6793b7679ab87d08517f0862fd77bc3f5222fc259df3d0b40419efc97b39429d` |
| rc20-pane-serial | [53005173286 / 18347040666](https://github.com/CoderLeoX/WindDeck/actions/runs/53005173286/artifacts/18347040666) | `5118b32c16f66db3fdf8a4319fa4bfca691666dfcda4eb830f5d586aeee3c076` |
| rc20-pane-ssh | [53005173286 / 18346621091](https://github.com/CoderLeoX/WindDeck/actions/runs/53005173286/artifacts/18346621091) | `33621a3e3e4528ca2e79931a0b7a6cdcc48fdd5ec5155f58d7fad213f49e390c` |
| rc20-address-entry | [53005173286 / 18346192431](https://github.com/CoderLeoX/WindDeck/actions/runs/53005173286/artifacts/18346192431) | `a51487578d74406f1b0f39ecf5aa2450c022e5b656de2662f4f5d62370bc2856` |
| rc20-sftp-keyboard | [53005033938 / 18346258105](https://github.com/CoderLeoX/WindDeck/actions/runs/53005033938/artifacts/18346258105) | `ffe460f54b009ff72d4a3fbe01c77fedac29e639d6898f3da786cbf5cd2ea5b6` |
| rc22-native-log-real-ssh | [53005148113 / 18346042459](https://github.com/CoderLeoX/WindDeck/actions/runs/53005148113/artifacts/18346042459) | `808c414d3696714b1fb95e1f462bef2a4fdbc6831095f07c0b5267c3cc9b6822` |
| RC22 workbench 实际 GUI | [53006149103 / 18346494365](https://github.com/CoderLeoX/WindDeck/actions/runs/53006149103/artifacts/18346494365) | `b00eb3515322a6cbf3a2ec5858a7aea93dce5c0c0e847fe497c82933b96bad33` |
| RC22 独立接收原生 GUI （同包） | [53012379158 / 18348798098](https://github.com/CoderLeoX/WindDeck/actions/runs/53012379158/artifacts/18348798098) | `57b941857aea748ea3301d939b6cbfe4d18757c688225890dfc09346d354850e` |

**总计22/22 项实际同包验收制品通过（15 既有、3 连接与窗格、1 SFTP、1 原生日志、1 工作台、1 独立接收）。** 旧门与独立新增门分别保留，不将跳过旧门的独立接收运行计为旧上传通过。证据归档按 GitHub Actions 7 天自动保留策略；上述 SHA256 可用于核验。

- Workbench 60/60 必选检查：原生重命名菜单8组、4种键盘释放证据；定位保存会话准确；真实 Mark/Pin 两色持续/关搜索/切窗格，回到原页后色彩持久，Unpin 清除；QuickBar 控制字节 03 仅向指定会话，默认 Cancel/旧字面值原语义不变；日志尾部 preview 真实剪贴板，UTF-8 跨 RAW 分块1MiB+11字节，分块中断仍保存完整字节流；实际退出重启，布局错误0。
- 独立原生接收 8/8：14个 renderer 可信点击；11个进程所属原生对话框，包括5次实际 Windows 物理命中、键盘完整文件名录入、单次 Enter，以及5次严格确认明确完整路径且默认 Cancel。原始1025B/含协议填充1152B，独立 Python CRC 和字节内容严格一致，控制字节 `43 06 06 06`。文件 SHA256 `738297c13c43554b839036ffdffcc6f212bb2f0fd55ea3dd3878de14f594f74b`。抢占目标文件保留原内容；最终 ACK drain 中 Cancel、Ctrl+C 各自24/24迟到字节隔离，均未落目标文件、无额外 TX；真实 Windows 独占文件句柄探测及清理成功。
- 未授权协议数据：实际合成串口66/66字节、SSH RX 原始日志逐字节一致、无非预期 TX。ZMODEM 自动识别/自动应答已禁用（避免未经明确用户开启的串口或 SSH 数据引发自动协议发送），不是宣称实现完整 ZMODEM。
- 此候选窗口曾出现验收夹具几何移动、Recent/保存项同名、Win32 programmatic Edit 读回不等于 Shell 内部所选路径等问题。严格目标校验拒绝了默认 Documents 路径，**没有发送确认或协议字节**，实际 OS 物理命中/键盘输入后真实确认完整路径相符才继续。工作台初次归档验证器 PowerShell Item 属性歧义也在不改变产品的情况下修正。第三次接收复验中旧上传夹具尚未建立 Start 实际触发证据，等待 receiver waiting 超时（此时无 transfer、Start 仍可用、0/1025、零非预期 TX），旧上传独立通过制品已保留；接收使用 receiver-only runner 明确不宣称本次重复旧上传。这些均非绕过应用正负控制。

## 仍需真实设备/用户验收的边界

- Windows Actions 实际安装包和隔离合成串口测试，不等同于实体 USB 串口、U-Boot 硬件、Win10/Win11 用户真实驱动组合全量验收；未触碰用户 COM6。公司电脑锁屏，不伪造物理机通过。
- 本次关闭 ZMODEM 自动应答；用户主动 YMODEM 发送、分组导入导出、逐标记配色管理及标签顺序完整原生验收在下一独立版本，不混入 RC22。
- 无法据此声称 WindTerm 所有功能、性能和交互 100% 等价。先使用精确已通过包，后续比对真实使用工作流继续推进。

本文件为验证后 docs-only 追加；测试对象始终指向开头的精确功能代码提交。
