# WindDeck RC30 验收（Windows x64）
未签名工程候选版 0.1.0-rc.30。基于已验 RC29，仅新增当前 SSH 地址便捷编辑、当前 writer 所属日志直接页码定位及文件传输日志说明，保留原有连接/日志/传输安全边界。

## 精确版本与源码构建

- 产品 `797deec8f6041880bd0edd381c5380693c47cc04`，tree `921af08a3afb49972f2ac772f25bb1316034cbe1`，功能清单1,110项 SHA-256 `867baecffed246cdb3f019f4faff1d4ef48d9a2a8c2051aff418a942cdfcfbe7`。
- 独立 CI `99e9ba5b8f07fa4a82752f46fd439eef272eec7a`，tree `8d88c129862ab8a14fb770c57e31b05bcb347505`，[构建53124818209](https://github.com/CoderLeoX/WindDeck/actions/runs/53124818209) 成功。
- [候选归档18395609012](https://github.com/CoderLeoX/WindDeck/actions/runs/53124818209/artifacts/18395609012)，356,262,668 B，SHA-256 `e6afa840527d1481ce3691a98989716526ce3b82011cb71a3bf21a7143f821a0`。
- [源码证据18396436715](https://github.com/CoderLeoX/WindDeck/actions/runs/53124818209/artifacts/18396436715)，112,671 B，SHA-256 `cfa1b65d3c79c30b17db0d27e4578ad49a63a4e713b05e27a385509d3d7be1d5`。

| 精确产物 | 字节数 | SHA-256 |
|---|---:|---|
| winddeck-0.1.0-rc.30-setup-x64.exe | 170,022,277 | `f54b4a51071e03badbfe68a4197b88f37f699be6800b9196734073cd8a7eebfd` |
| winddeck-0.1.0-rc.30-portable-x64-with-crt.zip | 186,876,637 | `d9b0e5faee8cf60e9643de81f613eedd0978ca5ac4f3ad791466d074009ee357` |

独立下载复核候选归档7成员、6条 SHA256SUMS 和源码证据81成员，实际外层哈希、CRC、版本/源码身份均一致。Windows 29组 TAP 748/748（无失败/跳过）、19组真实 Chromium/JIT、两项日志健康检查全部通过。既有742 项、18组均保留。
- 当前 SSH 地址仅从实际活动窗格的显式合法 host/port 预填并全选，直接输入可替换。不读取凭据或继承默认，不创建连接；非 SSH/无效端点留空，切换焦点或草稿变化拒绝延迟重新选中。原有显式确认/默认 Cancel/主机密钥校验保留。真实 Chromium 新旧入口均通过，未额外发起连接/对话/终端 TX。
- 日志直接页码定位仅对当前 writer 所属有效锚定文本文件，一次显式最多64KiB读取，拒绝无效页、当前页、文件轮换或旧锚点，保留原先512B重叠、UTF-8边界与 Find 查询。实际7次刷新、4次相邻分页、新增恰好2次直接跳页，读65534B，搜索4096上限，P95 4.826ms，0非预期TX；独立4GiB稀疏文件边界验证。
- 串口记录说明更新为 X/Y/Z 文件传输协议 RX；不更改 writer、协议或任何发送路径。详见 [RC29](RC29-VALIDATION.md) 的严格 Z11/native历史证据。

## 同包原生验收（22/22 PASS）

不可变验收绑定 SHA-256 `2adc9f7f122cd82ec6ff5f1b64308fb5d986a386591bf18ded0208261a72508a`。

实际 startup-first、全量22门禁、工作台91/91、Z11/11全部通过。所有归档外层SHA、CRC、精确绑定独立复核，不以源码或 JIT 代替软件包实际行为。

初次 Workbench 原生试验 [53127553100](https://github.com/CoderLeoX/WindDeck/actions/runs/53127553100)，归档18396059417、3,467,537B、SHA-256 `09d9adc42255bd5b121e9ef33c1398c8ba15520d8394ec415bedba53b03b0a6b`，独立 CRC/身份复核。60个前置实际检查均通过，RC30直接跳到页2后的磁盘范围、实际内容和查询保持都已满足。截图显示“150 matches”，但新增 QA 行误写了两反斜杠的正则，使已有正确数值匹配判据在该行失效；同源产品无变化。只允许修正单个反斜杠与对应脚本哈希后，使用相同候选包复验全部 Workbench 原有及新增判据。失败归档完整保留。

此前21个其他原生门禁均通过，包括新地址实际预填、原生严格 SFTP 真实鼠标单次打开（同按钮连续4次稳定探测、5可信事件、远端事件不变）、专用 X/Y/Z 传输与日志、Z11/11、Y接收12/12。实际地址归档18396802907、111,524B SHA `9067398aa32e581e00c09afc99e0e829e82b39acc70bf4e2ffd23b4a40a25d1f`，A/B精确地址全选、真实键入替换、无额外新会话/配置/历史/终端发送，取消无连接。专用串口归档18396707281、4,604,704B SHA `7fb4323206149772978a5476c28d3a549b25098334a8b9f24fac3bd9ae26f74e`，54成员，Z11/11、9个原生目标/文件/哈希对话窗、默认取消；X/Y旧行为保留。

最终同包 Workbench [53128596322](https://github.com/CoderLeoX/WindDeck/actions/runs/53128596322)，归档18397502858、5,111,989B、SHA-256 `9c7379d2a075a09a54c88a84a38caef29b720a9f963d20372aab0035edbdfc59`，51成员、CRC/精确绑定通过。91/91全部真，直接页码定位无效/当前页与Enter不导航，实际两次精确跳转（锚定80835B，尾页[15299,80835)，老页[0,15811)，重叠512B）、查询保持、跨焦点持键三个可信键零TX、轮换后旧页拒绝，RAW及文本未修改。真实新进程重启持久化右 Dock 宽300、内容980、窗口1280、无自动恢复会话、layoutErrors=0。之前全部旧门禁保持。

## 22份最终同包原生证据

| Run | Artifact | Bytes | SHA-256 |
|---:|---:|---:|---|
| 53127086583 | [18397495139](https://github.com/CoderLeoX/WindDeck/actions/runs/53127086583/artifacts/18397495139) | 2,256 | `a671f5647c4ad1dfca81afe462b96141beeabd15a82d62e964b30624900b5528` |
| 53127086583 | [18397365025](https://github.com/CoderLeoX/WindDeck/actions/runs/53127086583/artifacts/18397365025) | 1,108,713 | `a1f9955db963f1bdff8e278ef66595c08a3a292e9be6f56d8fff1d1a9d498700` |
| 53127086583 | [18397305273](https://github.com/CoderLeoX/WindDeck/actions/runs/53127086583/artifacts/18397305273) | 86,011 | `76e0592ede334aa8aaaff5c34c0315d4815e1ca947faa5bf378400567839a85c` |
| 53127086583 | [18397026796](https://github.com/CoderLeoX/WindDeck/actions/runs/53127086583/artifacts/18397026796) | 84,413 | `3f148ef9305ae4dd3a500918ee923f2f4aca4fad271da3651f9ca64ede1ab1c4` |
| 53127086583 | [18396981172](https://github.com/CoderLeoX/WindDeck/actions/runs/53127086583/artifacts/18396981172) | 91,408 | `9487b1650bdccf854cdfa780108e588673cdd915dba3c63aae78709a28989d86` |
| 53127086583 | [18396886370](https://github.com/CoderLeoX/WindDeck/actions/runs/53127086583/artifacts/18396886370) | 1,557,710 | `eca20d33ca2a78015c0591ff61fdfd57ed440e174d7ea2c5c915ca75cddde7e1` |
| 53127086583 | [18396742030](https://github.com/CoderLeoX/WindDeck/actions/runs/53127086583/artifacts/18396742030) | 2,387 | `76c6a9ac0764b1ab2e538a97cc168b2e1a6dda56741eb44a082b02362a760b7a` |
| 53127086583 | [18396622457](https://github.com/CoderLeoX/WindDeck/actions/runs/53127086583/artifacts/18396622457) | 2,670,589 | `98aec8ba8e1f8534434871ac8a8da1c5bbcbdf4e5c77f8e4e9b5d3877eebcb25` |
| 53127086583 | [18396442390](https://github.com/CoderLeoX/WindDeck/actions/runs/53127086583/artifacts/18396442390) | 1,695,139 | `605f6e6def05c1ea3ee25fe87ffd78e4c983cfdcfe9dd4cff8c7be158fcefb3f` |
| 53127086583 | [18396214637](https://github.com/CoderLeoX/WindDeck/actions/runs/53127086583/artifacts/18396214637) | 2,073 | `9aa34f151c4bb6ee52c660f02b59a2c8cb38c92afd3d7edea7b238c76f079aba` |
| 53127086583 | [18396089036](https://github.com/CoderLeoX/WindDeck/actions/runs/53127086583/artifacts/18396089036) | 133,240 | `988de0bc471016c23ef5864a05eb1351444922628065285b138e537f3922c2ea` |
| 53127086583 | [18395918695](https://github.com/CoderLeoX/WindDeck/actions/runs/53127086583/artifacts/18395918695) | 85,974 | `d7d15f70b109eb91e1f9cedbf65673f4a4ddd88a75b15c56d713ef5a1259da33` |
| 53127086583 | [18395834553](https://github.com/CoderLeoX/WindDeck/actions/runs/53127086583/artifacts/18395834553) | 1,200,752 | `d3fb2b7838a80ddc2cf7619bacf326ac4266e3f388e4f970296794eef9e20e9a` |
| 53127086583 | [18395629829](https://github.com/CoderLeoX/WindDeck/actions/runs/53127086583/artifacts/18395629829) | 85,676 | `795aa8c8162facd3d67a8586a09dfd77fdb43209bd23e6a929dc3efa936b126d` |
| 53127086583 | [18395609999](https://github.com/CoderLeoX/WindDeck/actions/runs/53127086583/artifacts/18395609999) | 1,700,641 | `ecce1b17dcec177a818d728b7624d2316650b9449ec16f5e7bde521565b6b91f` |
| 53127515155 | [18397232185](https://github.com/CoderLeoX/WindDeck/actions/runs/53127515155/artifacts/18397232185) | 2,657,636 | `cccf924778b613ab72f132e2e264ac468391e082fedbdbf0505037eeb3539bdf` |
| 53127515155 | [18396802907](https://github.com/CoderLeoX/WindDeck/actions/runs/53127515155/artifacts/18396802907) | 111,524 | `9067398aa32e581e00c09afc99e0e829e82b39acc70bf4e2ffd23b4a40a25d1f` |
| 53127515155 | [18395909239](https://github.com/CoderLeoX/WindDeck/actions/runs/53127515155/artifacts/18395909239) | 197,376 | `ed07d59e1dc2ef7399ee2119782b93e90618d0358a537227a5040fddded8e6f9` |
| 53127496124 | [18396592994](https://github.com/CoderLeoX/WindDeck/actions/runs/53127496124/artifacts/18396592994) | 145,981 | `9f1b0f7166fd55193cd503f5a5b6d56bf83ba9a7652cb0de43f5f39f8943ba40` |
| 53127532882 | [18396707281](https://github.com/CoderLeoX/WindDeck/actions/runs/53127532882/artifacts/18396707281) | 4,604,704 | `7fb4323206149772978a5476c28d3a549b25098334a8b9f24fac3bd9ae26f74e` |
| 53127532882 | [18396008796](https://github.com/CoderLeoX/WindDeck/actions/runs/53127532882/artifacts/18396008796) | 1,917,134 | `3a9f056dea57236a5bc47ebcb5f4c5d42b44cecd799659cea50abd9ba45adb50` |
| 53128596322 | [18397502858](https://github.com/CoderLeoX/WindDeck/actions/runs/53128596322/artifacts/18397502858) | 5,111,989 | `9c7379d2a075a09a54c88a84a38caef29b720a9f963d20372aab0035edbdfc59` |

## 边界

保持显式用户确认、无自动协议发送及不读取凭据。物理 CH340/UART、真实 USB 热插拔、真实 U-Boot、用户真实 SSH、Windows 10、完整 DPI/平台矩阵、物理屏幕逐行时间戳、完整 WindTerm 等价和正式签名发行均不作已验证声明。
