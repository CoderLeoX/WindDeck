# WindDeck 0.1.0-rc.24 验收报告

## 结论

此报告仅对应下文精确的修复版二进制，不对应此前未发布、启动失败的 RC24 包。Windows 云端隔离环境中，正式原生整包验收 **22/22**、Workbench **73/73**、Windows 源码测试 **661/661**、两项健康检查、十组真实 Chromium/JIT 回归全部通过。已验证实际安装、卸载、独立配置、便携运行、SSH 和串口软件边界。建议使用下文 SHA256 的修复版替换旧 RC22/RC23。

**范围限制**：实际测试使用 Windows 2022 x64 runner、独立 localhost SSH/SFTP 和原生串口软件模拟边界（COM293/COM294）；未接触公司 COM6 或用户物理串口，未实测 Win10/CH340/真实 U-Boot 对端，不能宣称所有 WindTerm 功能完全等同。自动 ZMODEM 检测仍禁用，避免远端流量触发未经授权发送；RX 时间记录为有界逻辑接收记录，而非重流式屏幕逐行时间戳；未宣称外部生产服务器、长时间物理链路或自然跨午夜的本版本全量验收。注意项目生成的是未签名候选安装包。

## 版本唯一性

- 修复版代码：`fd73dc162d43dd06e206df83a3cd458fd1e93459`，tree `af0169c00491c6c5df0f33d9d6d5a02cd1abc778`。
- 1071 个编译来源路径的功能投影 SHA256：`0e04decfe8de61c4bbd5fc012c3b6a83b44748c7b011054d308768437389c444`。
- 构建 CI：`8f2593a756431d4fb6ad409ac5a97e0e6c1b3caf`，[Windows 全量构建 53032306576](https://github.com/CoderLeoX/WindDeck/actions/runs/53032306576)。
- 构建产物：artifact **18359280291**，355881227 B，SHA256 `2ed8638c7269e145e7f28abeda483367a971a7f470c802c3d5af98b81f28d732`；源码日志 artifact **18358114118**，93417 B，SHA256 `b9f596f307f2f9ef24ea1a3574bf1a8d0eaf9a98e733d5881299863a5176ad09`。
- 精确包绑定 SHA256 `d1a06d25b90e75c5d2f528fbad829218030eeee7a6c94144540eecc46415e296`，外层 zip 与全部六个成员独立校验。

| 文件 | 大小 | SHA256 |
|---|---:|---|
| winddeck-0.1.0-rc.24-setup-x64.exe | 169839165 B | `9c269d97c885c5b9872de99a1687e2b201a18967cfee41d7a4ea50786c217481` |
| winddeck-0.1.0-rc.24-portable-x64-with-crt.zip | 186670414 B | `29bb2c5a587435187a363034749ef378d7a2e98a4404d09fe4e389a59cb3441f` |

## 关键修复及真实验收

| 功能 | 实际验证结果 |
|---|---|
| Ctrl+C | 上一版选中文本可能误发 03，未选中可能重复发送；修复为选中只复制、未选中每次独立按键恰好一次中断、持续按住不会重复中断。Windows 实际 SSH 根广播/分屏、锁定兄弟会话、局部表单和剪贴板全通过；真实串口软件边界，选中持续按住零发送，未选中按住一次、释放再按一次，线端精确 `[[03],[03]]`。实际 JIT 30/30。 |
| 实际启动 | 初始 RC24 真包在便携与安装两种路径都出现 SelectorService eager decorator metadata 的 HotkeysService TDZ。最小修复为仅终端安全选择器真正使用时懒获取 Angular Injector；普通选择器无需解析 HotkeysService。旧负控产生 NG0200/ReferenceError，新真实 DI/编译元数据测试 2/2；实际封装元数据只有 NgbModal/Injector；修复版先经过真实双启动（NSIS 安装卸载、便携界面+SSH），再启动剩余门。 |
| 日志 | 原始 RAW、文本、时间戳、文件名模板、大小/日期切片、暂停继续、中文 UTF-8 跨切片、关闭刷盘、查看当前切片与复制；真实 SSH/串口软件边界，不向串口误发。 |
| RX 时间记录 | 实际 UI 1024 条保留上限、中文分片输入、Windows 本地时区时间戳、选择复制、暂停跳过、会话独立、关闭再开清理、RAW 精确不变、零非预期发送、显式 q 正向。JIT 双会话 1200 条/会话，写入 p95 6.4 ms。 |
| QuickBar | F6 默认仍传原终端键；用户在设置显式绑定后才进入本地安全选择器。真实持键 Escape/Enter、不同按键组合、默认取消/明确目标发送、导入组/重启持久化、控制字节03精确且只到目标。 |
| 保存布局 | 真实六次 SSH 密码提示 Remember 未选，禁止模板复制内联密码/会话历史；横→纵嵌套三叶结构，捕获后调整现有几何不修改快照。显式重新启动三路新连接，原布局还原、错误会话零发送；真正进程重启后模板一致、无自动连接。四种持键场景、真实窗口失焦和焦点安全。 |
| 其他 | 实际 SFTP 双窗格及键盘隔离、标签页排序/固定边界13次原生动作、目录定位及会话重命名、标记管理/持久颜色、文件传输 XMODEM 上传 CRC1K/128/checksum、下载正负控8/8、YMODEM 上传6/6，持最终ACK错误/取消及迟到帧隔离。 |

## 真实同包执行

每个通过的归档都独立下载、核对字节数/SHA256、source.txt 的源码与 CI 身份，exact-build-binding.txt 的同一包编号/SHA和661测试数，以及每个正式结果的 pass。以下未混入前次失败二进制或其他构建。

- [旧有15门 + 真便携/安装启动 53035269548](https://github.com/CoderLeoX/WindDeck/actions/runs/53035269548)：15/15。
- [SSH pane/address 53035698892](https://github.com/CoderLeoX/WindDeck/actions/runs/53035698892)：2/2；原 pane-serial 旧未证明点击的失败保留，重跑只跑其自身。
- [隔离 pane-serial 修复验收 53037069150](https://github.com/CoderLeoX/WindDeck/actions/runs/53037069150)：1/1；两次真实 Cancel 均一次实际命中、可信且面板忙态解除；实际 held XMODEM 紧急断开、禁止重连/波特率改动、恢复重连2→3。其他两个已通过门未重复。
- [SFTP 53035757413](https://github.com/CoderLeoX/WindDeck/actions/runs/53035757413)：1/1。
- [原生日志、串口 Ctrl+C、XMODEM/YMODEM 53035737950](https://github.com/CoderLeoX/WindDeck/actions/runs/53035737950)：2/2。
- [Workbench 53037050900](https://github.com/CoderLeoX/WindDeck/actions/runs/53037050900)：1/1，73/73。原 late bubble 观察器漏掉已实际处理的 Ctrl+C，夹具改为 document capture，严格确认真实 down/repeat/up，保留完整剪贴板与线端证据；未修改产品。

### 22 个精确归档

| Artifact ID | 测试 | 字节数 | SHA256 |
|---:|---|---:|---|
| [18358936461](https://github.com/CoderLeoX/WindDeck/actions/runs/53035269548/artifacts/18358936461) | winddeck-rc9-real-install-evidence | 2304 | `c5d6dad63054930f0791bc327af59d788fb62fad49f942e40cc88f2bbc85b561` |
| [18358921232](https://github.com/CoderLeoX/WindDeck/actions/runs/53035269548/artifacts/18358921232) | winddeck-rc9-real-gui-evidence | 1196144 | `95ba0c291d4b6f87774d2ac8fe549c67d3d98e568819fc054788449c8a340604` |
| [18359440537](https://github.com/CoderLeoX/WindDeck/actions/runs/53035269548/artifacts/18359440537) | winddeck-rc9-real-session-tree-evidence | 1691808 | `8b1834f4425f1315207ab124b66444ba56440ba6bca0e8a9039253187ca2167e` |
| [18359820263](https://github.com/CoderLeoX/WindDeck/actions/runs/53035269548/artifacts/18359820263) | winddeck-rc9-real-rsa-key-evidence | 84139 | `2c6ef88a91ea3f3f18aba9989f3599453a1e58bb522c3f8a54d51b44635ccd97` |
| [18359585593](https://github.com/CoderLeoX/WindDeck/actions/runs/53035269548/artifacts/18359585593) | winddeck-rc9-real-rsa-agent-unavailable-evidence | 85105 | `5aa2f71b9a2ebdff946ec57a5433fef6955b91ee652b07ac3a8396923fc5ad79` |
| [18359496362](https://github.com/CoderLeoX/WindDeck/actions/runs/53035269548/artifacts/18359496362) | winddeck-rc9-real-rsa-fallback-evidence | 84437 | `999bd49f19aaa1279a1af20fcedb06714baefb75a36a5c9a1fae29b5555bc03e` |
| [18358887051](https://github.com/CoderLeoX/WindDeck/actions/runs/53035269548/artifacts/18358887051) | winddeck-rc9-real-interaction-evidence | 1556194 | `d3640c73d81b23ce9a74eeecd98c30542b81c3768c6f53d3febbb36d81fea577` |
| [18358871556](https://github.com/CoderLeoX/WindDeck/actions/runs/53035269548/artifacts/18358871556) | winddeck-rc9-real-paste-evidence | 90509 | `3a438618be19e127a7a8e7fff0e81d347a7cea0fb5950b0f445be3d67d5ae1c6` |
| [18358866939](https://github.com/CoderLeoX/WindDeck/actions/runs/53035269548/artifacts/18358866939) | winddeck-rc9-real-sftp-completion-evidence | 1096422 | `037d495b6b8939a290a3edd737f5e44d614f2ef7bbc73fa4c4f544192b4256a9` |
| [18358753330](https://github.com/CoderLeoX/WindDeck/actions/runs/53035269548/artifacts/18358753330) | winddeck-rc9-real-sftp-evidence | 134028 | `8667f540c2a3e7384d0583ebf4018a833146e32a3bfcdce2d53e689db71b2bba` |
| [18358614013](https://github.com/CoderLeoX/WindDeck/actions/runs/53035269548/artifacts/18358614013) | winddeck-rc9-real-logging-evidence | 1699373 | `194e2b96a2a59c408d686ca48275f8e2184cf5324fefa58b183dc1f37b469941` |
| [18358613713](https://github.com/CoderLeoX/WindDeck/actions/runs/53035269548/artifacts/18358613713) | winddeck-rc9-real-rsa-reject-evidence | 2072 | `e23dd8ebd9bd86bd6858db6b97207230e50a5884e36d33167620f522d759ae57` |
| [18358427929](https://github.com/CoderLeoX/WindDeck/actions/runs/53035269548/artifacts/18358427929) | winddeck-rc9-real-rsa-cancel-evidence | 2255 | `2c9c34e94edd07acd54b2aedc96c189998ea830812fc7bbd4de025e82f26354e` |
| [18357829444](https://github.com/CoderLeoX/WindDeck/actions/runs/53035269548/artifacts/18357829444) | winddeck-rc9-real-rsa-verify-disabled-evidence | 84987 | `6bb520ef687891083927b722b875452319eb1b6c563b99a1b24499e30f967f23` |
| [18359232474](https://github.com/CoderLeoX/WindDeck/actions/runs/53035698892/artifacts/18359232474) | winddeck-rc20-pane-ssh-evidence | 198457 | `13d2940c1edb459a83eadbd77e9a73c72a5a772a3b4d809131f8e4351f0ea724` |
| [18358961505](https://github.com/CoderLeoX/WindDeck/actions/runs/53035698892/artifacts/18358961505) | winddeck-rc20-address-entry-evidence | 109550 | `8108a1f45ffa30072d3af5a04b6ecadb74bd040b133588846473b1e02f9e27ee` |
| [18358753604](https://github.com/CoderLeoX/WindDeck/actions/runs/53035269548/artifacts/18358753604) | winddeck-rc9-real-xmodem-gui-evidence | 2564424 | `7b686a2be1f15fc3784dba7fb6d27b7037f1d4aa33943fe4d8fb3d54e33c3725` |
| [18359635688](https://github.com/CoderLeoX/WindDeck/actions/runs/53035757413/artifacts/18359635688) | winddeck-rc20-sftp-keyboard-evidence | 145830 | `e16a70992e4e63d0916ccdd4418596e0bae12dc2ce08ad08946b6c3c1c6065da` |
| [18359372404](https://github.com/CoderLeoX/WindDeck/actions/runs/53035737950/artifacts/18359372404) | winddeck-rc24-native-log-real-ssh-evidence | 1909110 | `ac77ce6e8c39480ade3f8232650e1d7487e2bea12232ea62c339e40c3ff47fae` |
| [18357614427](https://github.com/CoderLeoX/WindDeck/actions/runs/53035737950/artifacts/18357614427) | winddeck-rc24-native-log-real-serial-evidence | 3980071 | `d4b5e755716a737086575647cbf2a8bad08808dbe97a40d490dc828414872237` |
| [18359357051](https://github.com/CoderLeoX/WindDeck/actions/runs/53037069150/artifacts/18359357051) | winddeck-rc20-pane-serial-evidence | 2565617 | `48c61bce3dc8a0eccbde147512bb28c5c98645da33ab1f4dddbdbf51228e0ff2` |
| [18359143299](https://github.com/CoderLeoX/WindDeck/actions/runs/53037050900/artifacts/18359143299) | winddeck-rc24-workbench-parity-evidence | 4056924 | `3c75b3a2a7dfa4536941b9b651e126f8781d557f007ce49fa931da75f7271958` |

旧候选失败的原始证据另见 [RC23 中间验收](https://github.com/CoderLeoX/WindDeck/blob/rc23-intermediate-validation/docs/RC23-INTERMEDIATE-VALIDATION.md) 与 [RC24 启动阻断](https://github.com/CoderLeoX/WindDeck/blob/rc24-unreleased-startup-failure/docs/RC24-UNRELEASED-STARTUP-FAILURE.md)。这些不是可发布安装包。
