# WindDeck RC28b 验收（Windows x64）

这是未签名工程候选版（包内版本 0.1.0-rc.28），不是稳定发行、物理硬件认证或 WindTerm 完全一致的承诺。RC28b 新增安全会话导入、当前日志有界分页和显式多行 QuickBar，修复广播提示改变终端视口、导致选择区丢失的交互问题。

## 精确版本与产物

- 产品提交 `38189353ad76416c2bb917582f8bf1a5d8949524`，tree `ed453aae73322cc90fd29a9dccacb2dbd96c4b6b`；1,102 项功能源码清单 SHA-256 `d79a125c373948cb67408049ea682d21740faecfc1139b8e64d65a86a613c2c9`。
- 独立 CI `a7686d319cafd8f786bcc9b84fa08c9fc88368b2`，tree `9a883d69e3842c0af05e5b3a1a9c5bcc91d95218`，[构建53110571607](https://github.com/CoderLeoX/WindDeck/actions/runs/53110571607) 成功。
- [同包候选归档18390518101](https://github.com/CoderLeoX/WindDeck/actions/runs/53110571607/artifacts/18390518101)，356,189,625 B，SHA-256 `5b35e4fb9d6af9cdc6c01ebff25a8678225435de43b97cdbd077f88708669d4d`。
- [源码证据18391605252](https://github.com/CoderLeoX/WindDeck/actions/runs/53110571607/artifacts/18391605252)，107,007 B，SHA-256 `7fcc36692875a6cc9a47973d06e8114952e33f064474a6f5e49d5e4b1ec6a0a1`。
- 同一不可变验收绑定 SHA-256 `48545f0ef2375297bcc9e8c5c2125dc050db8dc191c9d02d5eab35e08129809c`。

| 精确产物 | 字节数 | SHA-256 |
|---|---:|---|
| winddeck-0.1.0-rc.28-setup-x64.exe | 169,986,867 | `54cd5d3a07389573970b9ce1a0de3d7c6fdde4da1deb81116cd738dbcbc202cf` |
| winddeck-0.1.0-rc.28-portable-x64-with-crt.zip | 186,837,268 | `95f5271d9275337e6943ffe86d2215293b2542c9cb17a04030a97626d4596e55` |

独立复核候选 ZIP 七个成员和源码归档 76 个成员，外层 SHA 与实际内容一致，CRC 无异常；source.txt 对应上述 commit/tree/CI/功能清单。27 组 TAP 718/718、实际 Windows Chromium/JIT 17/17、日志健康 2/2 均通过，无失败/跳过。此前 [53110393333](https://github.com/CoderLeoX/WindDeck/actions/runs/53110393333) 在旧日志查看测试 mock 输入哈希处失败；最终仅更新一行 CI 精确输入 SHA，三项规范化匹配和所有门禁维持不变，产品无改动。

## 广播选择区问题与真实 A/B

旧实现 app-root 的 5px inline border 改变可用视口，引发真实 ResizeObserver/FitAddon，xterm 6 在行数变化时清除选择区。用户已经选中文字，但 Ctrl+C 可能按未选中文本路径向会话发送中断。原 RC28 同包严格前置检查三次均证实选择区无法保持，未发送 Ctrl+C，因此不能仅当作测试抖动。

最终修复仅在两个产品文件（+12/-2）用 class 和固定定位的 5px 红色伪元素提示替代布局 border，`pointer-events:none`，不缓存或重建旧选择区，不改变输入路由；两份旧 DOM mock 仅调整 classList 依赖。独立真实 Chromium A/B 旧版视口 980×291→970×281，行数16→15，fit 次数1→2，选择区清除；新版本尺寸、行列数、fit 次数保持不变，标记文本选择保留，按住 Ctrl+C 仅复制、零 TX；未选择时每次新按键准确向各目标发送一个03。红框四边像素覆盖100%，鼠标点击透明，旧 Ctrl+C 30/30 与独立源码50/50 均通过。

## 同包 Windows 原生验收

22/22 项实际原生门全部通过。所有22份实际原生证据归档分别重新下载，独立核验 SHA-256、ZIP CRC 和精确软件包/源码绑定。实际安装及真实便携 GUI 启动先通过再并行其余测试。无真实物理串口或 Windows 10 的声明。

| 工作流 | 实际门禁 | 结果 |
|---|---:|---|
| [旧功能53113907513](https://github.com/CoderLeoX/WindDeck/actions/runs/53113907513) | 15 | PASS |
| [连接与地址53114300478](https://github.com/CoderLeoX/WindDeck/actions/runs/53114300478) | 3 | PASS |
| [SFTP 53114279199](https://github.com/CoderLeoX/WindDeck/actions/runs/53114279199) | 1 | PASS |
| [原生日志与串口53114316741](https://github.com/CoderLeoX/WindDeck/actions/runs/53114316741) | 2 | PASS |
| [工作台53116355252](https://github.com/CoderLeoX/WindDeck/actions/runs/53116355252) | 1 | PASS，89/89 实际检查 |

首次新包工作台 [53114329308](https://github.com/CoderLeoX/WindDeck/actions/runs/53114329308) 所有81项实时操作通过（包括修复后的原生 Ctrl+C、多行 QuickBar、日志分页、会话导入），最后一组完整新进程重启持久化检查抛出通用 Error。证据18392057866，4,961,724 B、SHA-256 `27a68a39b5e93d2bf323845d87a4925d4976563332f2935f717e6e24f409bf66` 保留。该次原因无法从通用错误归因。独立审查仅给 QA 增加子阶段与只读诊断，不更改产品、任何原有检查/超时/几何阈值，单次同包复验通过。

最终原生工作台归档 [18393360358](https://github.com/CoderLeoX/WindDeck/actions/runs/53116355252/artifacts/18393360358)，5,130,622 B，SHA-256 `d46fd1c6741c65e63ea7f0fd2b5e4b401185afab8ce850d65f769b1cedce0c1f`，51 项 CRC/绑定验证通过。89/89 门禁，layoutErrors=0：

- 实际广播进入前后、稳定选区及发键前几何相同；第一次真实鼠标选择便成功。3 个可信按下/重复/释放事件，精确 Windows/renderer 剪贴板文字；21 个对端所有 TX 完全不变。一次独立未选择文本按键的旧中断路由检查保持通过。
- 当前 writer 归属文本日志分页读，尾部范围 15054–80590，前页0–15566，512B重叠和65024步进，读范围、CJK复制、查询保留及轮转重置验证，零额外 TX。
- QuickBar 真实多行草稿编辑，6 个可信本地/终端按键事件，显式 CRLF/UTF-8 87B发送、仅确认目标、其他对端字节不变，默认取消不发；实际新进程后命令可离线编辑、保留另一条、未自动连接。
- WindTerm 本地示例预览6条，2条安全导入、4跳过、2冲突；只导入非敏感协议/连接字段，默认关闭日志/脚本/凭据/自动连接；实际新进程后精确保留2份配置，无自动恢复会话。
- 原生程序先正常退出再新 PID 启动，精确同一便携身份，右侧 Dock 持久化宽300像素，内容980，视口1280×660，无恢复会话、焦点模式关闭、无溢出，全部22个诊断阶段4.527秒结束，重启布局错误0。所有旧 QuickBar、布局、标签及新导入/多行数据持久化均真。

### 22 份实际原生证据哈希

| Run | Artifact | Bytes | SHA-256 |
|---:|---:|---:|---|
| 53113907513 | [18391840462](https://github.com/CoderLeoX/WindDeck/actions/runs/53113907513/artifacts/18391840462) | 84,527 | `f8870b5285d6e7541ed1a4f70da22b684a270a6fd90d343ce16cf3d0531043d1` |
| 53113907513 | [18391646008](https://github.com/CoderLeoX/WindDeck/actions/runs/53113907513/artifacts/18391646008) | 2,254 | `0614775b116ea3a852bacef32858a4685033347654e6cce19ee1fe298f76233f` |
| 53113907513 | [18391626002](https://github.com/CoderLeoX/WindDeck/actions/runs/53113907513/artifacts/18391626002) | 86,286 | `887bc8af29c88e7a65e9b926e4bfef08124578b65966d0e77ed4988431516523` |
| 53113907513 | [18391576496](https://github.com/CoderLeoX/WindDeck/actions/runs/53113907513/artifacts/18391576496) | 91,075 | `96fecc285dec002508ce96482a637e87f4aa9dad14fe59134935312b4993b978` |
| 53113907513 | [18391552561](https://github.com/CoderLeoX/WindDeck/actions/runs/53113907513/artifacts/18391552561) | 1,700,952 | `8a127459f5618780987f73b7fc66684810fff6ef665b4fd648434af91272ac08` |
| 53113907513 | [18391536896](https://github.com/CoderLeoX/WindDeck/actions/runs/53113907513/artifacts/18391536896) | 2,071 | `162139be171638e1717594e5e0712cec0b7aca49477d7bd0ed2a124c981cd8cc` |
| 53113907513 | [18391436916](https://github.com/CoderLeoX/WindDeck/actions/runs/53113907513/artifacts/18391436916) | 85,219 | `2df77d64f62005db6f3523ea435102b76ebe624083287231f20567452d9a3502` |
| 53113907513 | [18391132352](https://github.com/CoderLeoX/WindDeck/actions/runs/53113907513/artifacts/18391132352) | 1,700,607 | `590096b8aaa5202df99fb4297fd84c230f3c0e951545121b6033be61bbd1a803` |
| 53113907513 | [18391063642](https://github.com/CoderLeoX/WindDeck/actions/runs/53113907513/artifacts/18391063642) | 2,615,889 | `abd7a99681f653d4a59005ab71b5faae8b207c97f0d76204a2d9323ff0e6966c` |
| 53113907513 | [18391008115](https://github.com/CoderLeoX/WindDeck/actions/runs/53113907513/artifacts/18391008115) | 134,527 | `1dd22e8d2b8b275ba52b4be21ba269cd644a160dfac4148ec625f64a76660641` |
| 53113907513 | [18390954815](https://github.com/CoderLeoX/WindDeck/actions/runs/53113907513/artifacts/18390954815) | 1,559,662 | `b76ae6f501a92321c470aa3cd1d7d9ba5e0845a5b7f2765fa6d58ee23af024b3` |
| 53113907513 | [18390862651](https://github.com/CoderLeoX/WindDeck/actions/runs/53113907513/artifacts/18390862651) | 2,386 | `aa79bf0d2919f7c5b079733ff58372e4c2d0ce5b9577e09d3a21e919f10fce3c` |
| 53113907513 | [18390698395](https://github.com/CoderLeoX/WindDeck/actions/runs/53113907513/artifacts/18390698395) | 1,105,044 | `4cc12e05e6123363b516959e0ca10d9c5f08ffc9eb8ae4a87799ef80909e24fc` |
| 53113907513 | [18390214556](https://github.com/CoderLeoX/WindDeck/actions/runs/53113907513/artifacts/18390214556) | 86,132 | `535aab33e6ee6833b04b65e5d744d7d0dde6834c89effe80d82eec4f53dcb7c4` |
| 53113907513 | [18390064482](https://github.com/CoderLeoX/WindDeck/actions/runs/53113907513/artifacts/18390064482) | 1,200,049 | `cac1f2cf57521c6b8a176c494b2189b68922b145103f6e34fffafad8beacab98` |
| 53114300478 | [18392175110](https://github.com/CoderLeoX/WindDeck/actions/runs/53114300478/artifacts/18392175110) | 111,041 | `71f31345f7123884f274492f682e4d8a29e6cfa687026adc5546c43edcb05ff8` |
| 53114300478 | [18391192462](https://github.com/CoderLeoX/WindDeck/actions/runs/53114300478/artifacts/18391192462) | 2,623,219 | `b364f2c5302d7959d3162f45256ede1f6db0976754ef2c17f9631c706510bc76` |
| 53114300478 | [18390159675](https://github.com/CoderLeoX/WindDeck/actions/runs/53114300478/artifacts/18390159675) | 199,221 | `1152bfb619d853dec5b669fa9ebb647b180a51d2192db4aee90c14c904c61a36` |
| 53114279199 | [18390778307](https://github.com/CoderLeoX/WindDeck/actions/runs/53114279199/artifacts/18390778307) | 157,098 | `4ff93c200004da595d8f999399124b84d928d309969f09a347ad9ac5942ee351` |
| 53114316741 | [18391473365](https://github.com/CoderLeoX/WindDeck/actions/runs/53114316741/artifacts/18391473365) | 1,920,663 | `7a9f8f851396c1db3feb22a5f17a32c86a716aad6ca28ea1225a90851e2e9ba6` |
| 53114316741 | [18391197802](https://github.com/CoderLeoX/WindDeck/actions/runs/53114316741/artifacts/18391197802) | 4,267,790 | `8cd5dd577767c3ac7c2284ee5804a53e7318153c053d78b52eb17f61d14e0cde` |
| 53116355252 | [18393360358](https://github.com/CoderLeoX/WindDeck/actions/runs/53116355252/artifacts/18393360358) | 5,130,622 | `d46fd1c6741c65e63ea7f0fd2b5e4b401185afab8ce850d65f769b1cedce0c1f` |

## 已知边界

日志分页仅限当前 writer 拥有的文本文件，单页最多64KiB，并防路径/文件身份变化和轮转；不是任意目录扫描或全文件搜索。多行 QuickBar 是显式文本，不会自动执行或广播。导入不读取或保存凭据、私钥、脚本及代理等危险字段。

此前 [RC25真实 UTC 跨午夜合成串口30分钟](RC25-MIDNIGHT-SOAK.md) 有14,327帧、22/22文件哈希、127ms跨日期，同 writer 重连和零 TX 证据；仅适用于其原精确软件包。RC28b 普通 writer 路径未改。物理 UART/USB 转接器/热插拔、真实 U-Boot、用户真实 SSH 环境及 Windows 10、完整屏幕行时间戳、手动 ZMODEM 尚未验收。本次不意味着完整 WindTerm 等价、签名稳定发行或 Linux/macOS 二进制支持。
