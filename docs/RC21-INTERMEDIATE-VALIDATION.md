# WindDeck RC21 阶段验收（不是发布版本）

## 结论

RC21 是独立集成候选，用来验证 RC20 真实 Windows Mark 方向键与局部焦点误发修复，以及持续彩色标记、QuickBar 分组/控制字符、标签及 Finder 工作流。未合入 main，不作为可替代 WindTerm 的正式版本。现有 main RC19 不变。RC21 继承的自动 ZMODEM 探测会向未明确授权的会话发送协议字节，RC22 已移除该自动装饰器并正在验证，故不建议把 RC21 当作正式日用版本。

- 产品源：`b49089672e180eda08130dc337f1fabd88298207` / tree `1a98c68f3ca6db6806c36d4e681058ffe1895e93`
- 构建 CI：`bbaee925951edcac07f263547bc4a4fe5d30bdbf` / [run 52993719578](https://github.com/CoderLeoX/WindDeck/actions/runs/52993719578)
- 功能投影：1035 条，SHA-256 `d6fb5a0325a2ef0f006bc45538abd5022bb3b23740affb3df0ad11371109894f`
- 绑定清单 SHA-256：`53c7f92bbfbe795f8bcfef13668676f2482fe2ca8d3f315e1fa0d2b1cdcc4a67`
- Windows 真源码 563/563 TAP、2 健康门、实际 Angular JIT Chromium 159.0.8154.59：Mark/Pin/Unpin/Close 局部按键误发 0，正向终端 Home/End/Ctrl+C 精确 7B，普通/Mark 搜索方向键计数各按实际操作变化。
- 21 个旧真实 Windows 包验收均通过，全部证据独立下载并核对 ZIP SHA、字节数、同一包、源码、CI 身份和布尔结果/安装通过令牌。物理 COM/Win10 未验证；公司 Win11 登录桌面此前锁定，未启动候选，不访问 COM6。

## 不可变候选包

|对象|Artifact ID|字节|SHA-256|
|--|--:|--:|--|
|候选外层 ZIP|18342487012|355654893|`74a0f51023657bfdf6944837a5fdf0276b8c9ea14561978c0dea62d6c0fbfd60`|
|源构建证据|18342936504|76334|`9d4b794948124b6208b74109181d19f8409932667de3ee26dd708c768e567b21`|
|Portable 内部 ZIP|-|186533890|`6ff7657fa2b16cd49b5dd73d41d0405c2f1bbaf3008566e607bd2ff19c0652c2`|
|Setup EXE|-|169740902|`3f2e287d4b7a1f77cb707aad37a3af0d5a0d29d7b5964306d0b105e70e66aaca`|

外层 6 个实际文件和 SHA256SUMS 全部一致。包为未发布诊断候选。

## 旧整包门

- [15 组真实 Windows 旧功能](https://github.com/CoderLeoX/WindDeck/actions/runs/52996484020) 15/15（另绑定预检通过）
- [SSH/串口连接与地址编辑](https://github.com/CoderLeoX/WindDeck/actions/runs/52996549505) 3/3
- [SSH/串口原生日志](https://github.com/CoderLeoX/WindDeck/actions/runs/52996485802) 2/2
- [SFTP 键盘操作](https://github.com/CoderLeoX/WindDeck/actions/runs/52996530209) 1/1

|Artifact|字节|SHA-256|
|--|--:|--|
|18343575142 winddeck-rc9-real-paste-evidence|91945|`ae526ab115813cb755bb2d6eb4742a8acc2c33c85c342948d1661471b0c9baf8`|
|18343560142 winddeck-rc9-real-sftp-evidence|133003|`cd935b61381e11f07eb401d2626a4f1bb47873adca586304655735c691a09307`|
|18343550151 winddeck-rc9-real-session-tree-evidence|1689890|`d80ac337178200d8d33ea041300871208c0f70168b17e288f4f7dc92c0b2d186`|
|18343505774 winddeck-rc9-real-rsa-reject-evidence|2073|`43c0b503cf357c546f9c68e1d9127c62a4c78673aaf7f90e8fef8605544970f8`|
|18343415139 winddeck-rc9-real-rsa-agent-unavailable-evidence|85108|`1d21a33b5721975855c35971dac6a3a3b6d1a937f4f09ff766301474f4e5362b`|
|18343410420 winddeck-rc9-real-interaction-evidence|1563489|`f78954cf8b4f1b1cedc54d65f997e5e5c0454a3134547ca09a97f035af1645f6`|
|18343405486 winddeck-rc9-real-gui-evidence|1193029|`daa6d6d209215065a4777a482a8fcfdecb52292e953b2a17d766717c7243655e`|
|18343386188 winddeck-rc9-real-xmodem-gui-evidence|2339256|`4253c7bd5216610d173e0332547255da0390ca8a73bffea8aa19fc24c9abc492`|
|18343321399 winddeck-rc9-real-rsa-verify-disabled-evidence|84472|`fd85464d9ede029fe26f9d2365bfafe81698fcc75f767a1b94863a0a58608156`|
|18343276565 winddeck-rc9-real-rsa-cancel-evidence|2256|`45854e7c43fe6251b8f80d6ef8280ba5386ebd24ee407bf8329e78d499154dce`|
|18342967800 winddeck-rc9-real-rsa-key-evidence|84449|`dcf249c4713df1dacf80a09d462a96ceabcd833d297ddb79112f9d179a395452`|
|18342424828 winddeck-rc9-real-sftp-completion-evidence|1090547|`bdc2d34971afc189a052fad2584e5d774822ee8756ac5d81aef792e6bd38783a`|
|18342419462 winddeck-rc9-real-install-evidence|2285|`55220c4dacf17bb4800659000b59ca9267b280fef45835c492163eabb9ea8b47`|
|18342073509 winddeck-rc9-real-logging-evidence|1694400|`96193a5fffe7e826a4eb539e50752e9cfd005690b6cdc6cff07d77d82fc750a6`|
|18341169676 winddeck-rc9-real-rsa-fallback-evidence|84990|`cfa157dcc341ea03522532b9dce156441b79dbc322dee6496795ce9d414c5499`|
|18343570595 winddeck-rc20-address-entry-evidence|110235|`0301c33223b2bc263a52466bee5f775d81f0a96dbecc23339042772b69023b6f`|
|18342798630 winddeck-rc20-pane-ssh-evidence|197826|`87071d6a7d36bebfbda88604cc4a66306e5af6fbee53b7d8d780427720d1447a`|
|18341838980 winddeck-rc20-pane-serial-evidence|2338044|`6006e1d56ab17819407acd69ea4a13e389117d5547d81239fcc9a0a87071cb1b`|
|18343426269 winddeck-rc20-native-log-real-serial-evidence|2805066|`2ccdc8af6ec1b181b52227d987bc04a4cad8368f5758dcf0186e67ddb0372b9a`|
|18343415460 winddeck-rc20-native-log-real-ssh-evidence|1914527|`5b14ec0a7d3b2f4fe7ec851a8fd6b58ad6fe62bd29b491925c7df380257ab057`|
|18342532852 winddeck-rc20-sftp-keyboard-evidence|157312|`772ada09804c0739fcaeba6c7969aaf071e0b035d74200ba9082f83104b83f58`|

## 新工作台门：分阶段证据，非整门通过

|真实同包运行|证据|结果|
|--|--|--|
|[52996462109](https://github.com/CoderLeoX/WindDeck/actions/runs/52996462109)|18341614194 `115d8d37924b118357634e624609febc1c2106a63991dbd6dc48ad7311e4d14e`|真实方向键、直接 Finder、布局通过；前两个标记被窗口滚动裁出，颜色见证未完成。|
|[52997811675](https://github.com/CoderLeoX/WindDeck/actions/runs/52997811675)|18344115996 `672ad32a8ac2d14e9381fa81bde89e079d93b2548449955f42af6f79d3d46395`|改选居中行；第一个红色，第二个普通 xterm 选区灰覆盖。独立实际 Chromium 真 xterm 复现蓝→灰→蓝，标记数量不变。|
|[52998649003](https://github.com/CoderLeoX/WindDeck/actions/runs/52998649003)|18344310886 `dc5f10019f45265a05e0b7afec11786f52d7dcb445ac2e30e1cf867e25be44a0`|可信鼠标取消普通选区且零 TX，两个指定真实行红/蓝在关闭 Search 前后正确显示、切换会话检查通过；重新打开 Search 的悬停位置移动导致 Unpin 测试未执行。|
|[52999489790](https://github.com/CoderLeoX/WindDeck/actions/runs/52999489790)|18343792327 `344ba96ad44cdd8e50db285611e598ca242c6ce7d92533a204d6d69ca0c2e1cc`|真实 Mark/Pin/Unpin Home/End/Ctrl+C 零 TX；双色固定标记关闭 Search、切换、返回、清除全部通过；原布局/Finder/日志浏览/菜单通过。QuickBar 原生 Cancel、解释 03、旧 literal 5c783033、分组筛选、别名 03、其他 peer 0TX 全通过；下一日志预览在鼠标按下前因悬停后位置变化中止，预览/UTF8 边界仍无真实同包结论。|

RC21 四次诊断使用同一 immutable bundle，不改产品。未将失败的整门标记通过。RC22 已加入严格同包预览点击稳定性检查：仅在尚未鼠标按下时重试几何稳定，实际点击、只读复制、零 TX、UTF8 轮转/RAW 字节均必须完整通过。

## 后续 RC22（独立候选）

产品 `6a51ec02aef041958db1fec7d493082c29614f4a` / tree `4d5497d6ac12fbede0971915f1ba928d9d3c6e7a`，离线 Linux 虚拟串口 171/171，QuickBar 31/31，相关 core 51/51；真实 Chromium 8 门通过。新增显式 XMODEM 接收及原子不覆盖保存、会话 Rename/Locate、未授权 ZMODEM 保护。Windows 独立构建 [53000002373](https://github.com/CoderLeoX/WindDeck/actions/runs/53000002373)，尚未发布。只有同一实际包全部通过后才可评估发布。真实 Win10/Win11 物理串口、U-Boot、完整 WindTerm 功能 100% 等价仍不能声称已验证。
