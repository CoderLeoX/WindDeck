# WindDeck RC19 validation / RC19 验收记录

**Candidate / 候选版本:** `0.1.0-rc.19`, Windows x64, unsigned / 未签名。
All package results below refer to the same immutable candidate. Scope is
software/package acceptance, not full WindTerm parity, a stable release,
code signing or physical serial certification.

## Immutable source and package / 冻结源码与产物

- [Source commit / 源码](https://github.com/CoderLeoX/WindDeck/tree/ae305022be6b93c57afe81ad4dc6079d74914661):
  `ae305022be6b93c57afe81ad4dc6079d74914661`
- Source Git tree: `0ce346bb9c407202bd545616e6e3fdc32b0c8b50`
- Functional source projection SHA-256:
  `880b85fb19a81d36081e8a56f80d35ba8880ed3ff4a086aa6dd38da03398aa9b`
- [Windows build run 52823634258](https://github.com/CoderLeoX/WindDeck/actions/runs/52823634258);
  CI commit `a57fe307ddaa7715c024d63d492a16b6286cdd5d`
- Common release binding manifest SHA-256:
  `5cb788e2dffe78d6bdeec451f03cc49be0a330e6eec1cb61259ccdf8148ebda0`

| GitHub Actions archive / 归档 | Bytes | ZIP SHA-256 |
|---|---:|---|
| [Original candidate 18272061074](https://github.com/CoderLeoX/WindDeck/actions/runs/52823634258/artifacts/18272061074) | 355,526,672 | `b5ec48784c09ff12156c1bc5f639b97ee569801ca3959b912ab5befeb8ae5dd1` |
| [Build/source evidence 18271409135](https://github.com/CoderLeoX/WindDeck/actions/runs/52823634258/artifacts/18271409135) | 74,339 | `80d5e36286a904a4cb1ca509e645b517267bf0fc672ca9f579e8975d975537f3` |

| Package member / 成员 | Bytes | SHA-256 |
|---|---:|---|
| `winddeck-0.1.0-rc.19-setup-x64.exe` | 169,679,901 | `2ff515b814b4962dc9b5e6e07187f47bac8330109431a8f8340bb85a609746f9` |
| `winddeck-0.1.0-rc.19-portable-x64-with-crt.zip` | 186,463,934 | `b37398388f8f5fe6da4b4e58e2ecde951b2b0b4df259074c732bd098bf972da4` |

The original package contains `SHA256SUMS` and independent
license/notice files. Independent package jobs verify the same pinned release
binding and original archive/source evidence, without rebuilding the software.
后续纯文档提交不会改变上述二进制出处。

## Acceptance matrix / 验收矩阵

All final cloud rows passed on the original package; no software rebuild was used in the strict retries. / 以下云端结果以同一个冻结产物进行验收，严格复验未重新构建软件。

| Gate / 项目 | Result / 结果 | Run | Evidence artifact |
|---|---|---|---|
| Source regression / 源码回归 | 539/539 TAP + 2/2 health | [52823634258](https://github.com/CoderLeoX/WindDeck/actions/runs/52823634258) | [18271409135](https://github.com/CoderLeoX/WindDeck/actions/runs/52823634258/artifacts/18271409135) |
| Legacy package / 原有门 | 12 initial + 3 strict retry = 15/15 | [52826107187](https://github.com/CoderLeoX/WindDeck/actions/runs/52826107187) | — |
| Legacy strict retry / 原有严格复验 | 3/3 (same package) | [52826883473](https://github.com/CoderLeoX/WindDeck/actions/runs/52826883473) | — |
| Workbench / 工作台 | 48/48 | [52826067752](https://github.com/CoderLeoX/WindDeck/actions/runs/52826067752) | [18272600801](https://github.com/CoderLeoX/WindDeck/actions/runs/52826067752/artifacts/18272600801) |
| SFTP navigation + keys / 文件传输 | 12/12 + 16/16 | [52826122806](https://github.com/CoderLeoX/WindDeck/actions/runs/52826122806) | [18271203457](https://github.com/CoderLeoX/WindDeck/actions/runs/52826122806/artifacts/18271203457) |
| Native Log / 原生日志 | 3/3 jobs, SSH 29/29, menus each 10/10 | [52826100589](https://github.com/CoderLeoX/WindDeck/actions/runs/52826100589) | [18272566307](https://github.com/CoderLeoX/WindDeck/actions/runs/52826100589/artifacts/18272566307) |
| Native Log synthetic serial / 合成串口日志 | Same run, independent serial evidence | [52826100589](https://github.com/CoderLeoX/WindDeck/actions/runs/52826100589) | [18272805675](https://github.com/CoderLeoX/WindDeck/actions/runs/52826100589/artifacts/18272805675) |
| Connection + address / 连接与地址 | 4/4 jobs; address focus/TX | [52826856844](https://github.com/CoderLeoX/WindDeck/actions/runs/52826856844) | [18271854701](https://github.com/CoderLeoX/WindDeck/actions/runs/52826856844/artifacts/18271854701) |
| SSH pane / SSH 窗格 | Actual loopback peers | [52826856844](https://github.com/CoderLeoX/WindDeck/actions/runs/52826856844) | [18273275764](https://github.com/CoderLeoX/WindDeck/actions/runs/52826856844/artifacts/18273275764) |
| Serial pane / 串口窗格 | Independent synthetic peer | [52826856844](https://github.com/CoderLeoX/WindDeck/actions/runs/52826856844) | [18271969759](https://github.com/CoderLeoX/WindDeck/actions/runs/52826856844/artifacts/18271969759) |

**Public acceptance artifact ZIP SHA-256:**

- 18272600801: `22e8f7efbce5e4c6059f054dd3f7c0af95d1d5e782ae2d47fe6070980af7d83c`
- 18271203457: `5182c662647711cbf2ca3e4c54bcfb0dadcc6ccf8404e12713285d7e181d75db`
- 18272566307: `2df178adc94a571ccdbe0ac126e8a7fc18216e0545972e9683addfa6b17943d9`
- 18272805675: `4989b47ac142afa3e58f0987e6b5e3a4d89f01413cb6646dc361ca345b88e54d`
- 18271854701: `1c486ab4cca169a574ccdf747d0c15d4992f5fc8ddd1b3e390169be9b142cad9`
- 18273275764: `641467ae16f6e9b7b9e1882e301f2f567c36fb02192bce64bd3c89406aeee162`
- 18271969759: `93f86bf09c3d0c4a7f02aa1c440d7f0c2362558efcc66af348bfcdf6a7c17ece`

**Hands-on Windows 11 / 真实 Windows 11:** targeted address confirmation/focus check 6/6, Chinese-localized desktop; after native Cancel, focus remained in the address editor at 0/104/315 ms, 0 unintended TX. Deliberate terminal Escape delivered 1 byte; a separate explicit loopback session exchanged the intended 24 B nonce. A separate desktop regression passed 13/13. These are independent scoped counts, not a combined count of unique cases; private desktop evidence is not published. No physical UART or real external SSH endpoint used.

### Actual product behavior / 已实测行为

- **Workbench:** Alt+Enter and F11 in/out stay local with zero unintended
  terminal TX. Four-direction splits, session menus and narrow layout pass;
  zero layout exceptions, no isolated data contamination.
  / 工作台：聚焦/全屏、四向分屏、会话菜单、窄窗恢复通过，零误发和布局异常。

- **Quick address:** the address bar admits unambiguous DNS names or IPv4
  addresses, optional SSH port (default 22), with or without `ssh://`.
  It rejects malformed values, IPv6, URL credentials, commands and control
  characters. The launch confirmation defaults to Cancel and rechecks
  global host-key verification and the captured address before opening.
  This uses the ordinary profile/default/history flow; it is not a
  private, no-history, or per-connection isolated SSH mode. Actual package
  acceptance includes 20 trusted clicks, native default Cancel/explicit Connect, multiline
  paste rejection, real Enter, isolated SSH host key/password, exact 22 B
  intentional nonce, zero unintended TX, expected recent entries and
  unchanged persistent configuration boundaries. RC19 also verified Cancel focus immediately, at +100 and +300 ms, Escape 0 unintended TX while editing and deliberate terminal Escape 1 byte, and restores only
  the still-current address editor on native confirmation cancellation or
  error, guarding deferred xterm and window-focus callbacks.
  / 地址栏仅支持 DNS/IPv4 及可选端口，默认取消，启动前复核全局 HostKey
  验证开关及地址；遵循正常默认配置与历史，不是隐私或临时隔离模式，不支持
  IPv6、URL 内嵌凭据等。最终包级实测包括 20 次可信点击、原生默认取消/明确连接、
  multiline paste 拒绝、真实 Enter、隔离 SSH HostKey/密码、22B 明确发送回显及
  0B 非预期发送、普通近期访问与配置边界校验。RC19 验证取消后立即、约100及300ms时的编辑器焦点，编辑时 Escape 误发0B、明确终端 Escape 1B，并修复原生确认取消/异常后的
  原编辑器焦点恢复，并保护延迟终端及窗口聚焦回调，避免按键误发。

- **SFTP:** the original 12/12 navigation and transfer checks plus 16/16
  keyboard scenarios passed on the same package. Real peer requests prove
  failed and late directory listings do not corrupt history, held F5 does
  not duplicate requests, disabled commands cause no I/O, and local
  refresh clears stale selection. Remote/local panes each exercised 13
  protected key cases (including remaps), 123 trusted target keydown/up
  witnesses, **0 unintended authenticated-shell bytes**. Input field Home/
  End/Backspace are native; outside the filer the actual SSH terminal sent
  Enter/F5/Home/End exactly `0d1b5b31357e1b4f481b4f46` (12 bytes).
  Clipboard, layout and rendered prior echo remained unchanged.
  SHA-256 transfers: upload 135,789 B, download 301,031 B; both existing
  destinations survived collisions, cancellation caused no transfer I/O,
  and reconnect reverified the host key. Zero layout errors.
  / SFTP：原有12项及新16项通过，迟到响应与失败路径不污染历史，重复 F5
  不重复请求；本地/远端各13项受保护按键，123个真实目标键事件，Shell误发0B，
  正常终端输入12B保持原样；剪贴板、布局、回显不变。双向 SHA 一致、
  防覆盖、取消无 I/O、重连及布局零错误。

- **Capture and native Log menu:** leaf-local menu opens, starts, pauses,
  resumes, stops and cancels/browses the existing per-connection recording.
  Windows UIAutomation used the actual menu rather than calling internal
  controllers. SSH exact RAW 136 B, pause-excluded 68 B; synthetic serial
  exact RAW 61 B, pause-excluded 30 B; unintended TX 0 on both.
  The same artifact repeated legacy timestamp/name formatting, date/size
  rotation (simulated midnight), log-file handle release and paced XMODEM.
  / 日志原生菜单直接控制当前叶子连接，SSH RAW 136B、暂停排除68B；
  合成串口 RAW61B、暂停排除30B；两者误发0B。保留时间戳、命名、大小分片、
  模拟跨日、文件句柄释放及 XMODEM 回归。没有以模拟午夜替代自然午夜。
  Historical **RC15**, not RC19, separately exercised natural midnight on
  isolated Windows localhost SSH with 343 markers and 5,488 RAW bytes across
  two dates, zero loss/duplicates. / 自然午夜历史验证属于 RC15，不等同 RC19
  或物理串口。

### RC18 historical checkpoint / RC18 历史检查点

RC18 passed its cloud package regression (15/15), targeted UI/SFTP/logging
and final SSH/serial/address checks, all on [RC18 artifact 18269835358](https://github.com/CoderLeoX/WindDeck/actions/runs/52815674678/artifacts/18269835358).
Its isolated hands-on Windows test exposed a late-focus conflict after
native address confirmation Cancel. It was **not merged into main or published
as a release**. RC19 fixes the address-editor/terminal focus race and reruns
the same-package gates against its own exact artifact. Previous package
evidence is not counted as RC19 acceptance.
RC18 云端通过，但实际窗口取消确认后的延迟焦点竞争暴露问题，未合入主干或正式发布；
RC19 修复该问题后，以自身不可变产物全量复验。历史 RC18 不计作 RC19 验收。

- RC18 SFTP first attempt [52818737382](https://github.com/CoderLeoX/WindDeck/actions/runs/52818737382)
  failed a test fixture's raw Windows path comparison after the actual child
  directory had opened; the canonical-path strict [retry](https://github.com/CoderLeoX/WindDeck/actions/runs/52819493651)
  passed on the same RC18 artifact. RC19 [52826122806](https://github.com/CoderLeoX/WindDeck/actions/runs/52826122806)
  repeated that exact strengthened gate successfully on its own immutable
  artifact, without a fixture retry.
- RC18 first legacy [52818743248](https://github.com/CoderLeoX/WindDeck/actions/runs/52818743248)
  supplied 12 valid gates; strict [retry](https://github.com/CoderLeoX/WindDeck/actions/runs/52820118449)
  supplied three more, with original interaction assertions retained.

## Remaining limits / 待验证边界

- Windows 10, physical USB-UART RX/TX and hotplug, real user SSH endpoints
  and actual U-Boot hardware XMODEM.
- Complete Windows DPI/platform matrix; actual long-duration RC19 natural
  midnight recording.
- Formal distribution/license review, maintainer-approved version/tag
  and code signing. No stable release or complete WindTerm parity claim.

物理串口及真实 U-Boot、Windows 10、真实用户 SSH、完整 DPI/平台矩阵、
RC19 长时自然午夜与正式签名发布仍不在已完成覆盖范围内；不声称完全复刻 WindTerm。

See [README](../README.md), [Chinese README](../README.zh-CN.md),
[historical RC17 validation](RC17-VALIDATION.md), [RC6 validation](RC6-VALIDATION.md),
[MIT license](../LICENSE), [NOTICE](../NOTICE.md), [third-party notices](../THIRD-PARTY-NOTICES.md).
GitHub Actions artifacts can expire and may require sign-in.
