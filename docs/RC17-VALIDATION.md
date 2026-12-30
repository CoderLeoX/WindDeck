# WindDeck RC17 validation / RC17 验收记录

**Candidate / 候选版本:** `0.1.0-rc.17`, Windows x64, unsigned / 未签名。
This record scopes the software and package checks on one immutable candidate.
It is not a claim of full WindTerm parity, stable release, code signing,
or physical serial certification.

## Immutable source and package / 冻结源码与产物

- [Source commit / 源码](https://github.com/CoderLeoX/WindDeck/tree/3cca6a1b9f3eb60edb1aca94a6003581862eeb3b):
  `3cca6a1b9f3eb60edb1aca94a6003581862eeb3b`
- Source Git tree: `5b4eebdbd6e33bd2eb6d46db5216a25ee2278334`
- Functional source projection SHA-256:
  `f99d0c1c42fe65cbc61805db1f3e0c6e2d72ba824da6a6baaf89f6633ede225f`
- [Windows build run 52802680160](https://github.com/CoderLeoX/WindDeck/actions/runs/52802680160);
  CI commit `f5505913aa7f6f1678c2f742bbe3908bcc5a516b`

| GitHub Actions archive / 归档 | Bytes | ZIP SHA-256 |
|---|---:|---|
| [Original candidate 18263388499](https://github.com/CoderLeoX/WindDeck/actions/runs/52802680160/artifacts/18263388499) | 355,433,037 | `a4281937c76977f43424071b10364d1c24b339c0ae538821be5c4f4613034c12` |
| [Build/source evidence 18264590022](https://github.com/CoderLeoX/WindDeck/actions/runs/52802680160/artifacts/18264590022) | 73,120 | `c942a17e38648e0f3d68912e233d2ffcb563c434793f1f5050e3fab6e560d03b` |

| Package member / 成员 | Bytes | SHA-256 |
|---|---:|---|
| `winddeck-0.1.0-rc.17-setup-x64.exe` | 169,634,302 | `329922ca15de9250009d537e56cb3ab002071fa0cff055b00fe87b15c4b40b68` |
| `winddeck-0.1.0-rc.17-portable-x64-with-crt.zip` | 186,413,509 | `cb1f847a52355033a15950ec35ae962a910ca376efa9b1c9d36da828fdc42973` |

Package members, `SHA256SUMS` and license/notice files come from the same
original archive. The independent Windows gates verify the build/source
evidence and exact archive hashes rather than rebuilding the software.

独立 Windows 验收均核对上述源码、构建证据及候选包 SHA-256，不另行构建或替换二进制。
后续文档提交不会改变上述二进制出处。

## Acceptance matrix / 验收矩阵

Counts have different scopes and may overlap. Do not add them into a single
"all tests" total. / 各门统计范围不同，可能重叠，不将它们直接相加作为统一通过总数。

| Gate / 验收门 | Result / 结果 | Public evidence / 公开证据 |
|---|---|---|
| Source regression + capture health / 源码回归及日志健康 | 524/524 TAP + 2/2 health, PASS | [Build run](https://github.com/CoderLeoX/WindDeck/actions/runs/52802680160) |
| Workbench / 工作台 | 48/48 PASS | [Run 52805630545](https://github.com/CoderLeoX/WindDeck/actions/runs/52805630545), [artifact 18264181129](https://github.com/CoderLeoX/WindDeck/actions/runs/52805630545/artifacts/18264181129) |
| SSH + serial connection / 连接专项 | 2/2 PASS | [Run 52805795303](https://github.com/CoderLeoX/WindDeck/actions/runs/52805795303), [SSH/serial evidence 18264435400](https://github.com/CoderLeoX/WindDeck/actions/runs/52805795303/artifacts/18264435400), [18262813243](https://github.com/CoderLeoX/WindDeck/actions/runs/52805795303/artifacts/18262813243) |
| SFTP navigation + preserved transfer checks / 导航及传输 | 12/12 navigation, legacy transfer checks PASS | [Run 52805782785](https://github.com/CoderLeoX/WindDeck/actions/runs/52805782785), [artifact 18264520222](https://github.com/CoderLeoX/WindDeck/actions/runs/52805782785/artifacts/18264520222) |
| SSH logging / SSH 日志 | 28/28 PASS | [Run 52805700019](https://github.com/CoderLeoX/WindDeck/actions/runs/52805700019), [artifact 18264636103](https://github.com/CoderLeoX/WindDeck/actions/runs/52805700019/artifacts/18264636103) |
| Isolated hands-on Windows 11 / Win11 实机隔离 | 13/13 PASS (aggregate only) | Internal synthetic localhost/GUI verification; nonpublic evidence intentionally omitted. |
| Final legacy package acceptance / 最终原有包级回归 | 15/15 PASS | [Run 52806548887](https://github.com/CoderLeoX/WindDeck/actions/runs/52806548887) |
| Final serial logging acceptance / 最终串口日志验收 | PASS (synthetic COM, retained five serial/XMODEM/paced gates plus new visual logging checks) | [Run 52806597102](https://github.com/CoderLeoX/WindDeck/actions/runs/52806597102), [artifact 18263608048](https://github.com/CoderLeoX/WindDeck/actions/runs/52806597102/artifacts/18263608048) |

### Verified product behavior / 已验证行为

- **Workbench:** four-direction splits, focus layout, native fullscreen/restoration,
  session menus and narrow-window recovery. RC16 exposed 14 unintended layout-key
  TX bytes; RC17 observed zero in this targeted gate, with 0 layout errors.
  Win11 isolated cold-first-key checks also observed zero unintended TX.
  / 工作台：四向分屏、聚焦、全屏恢复、会话菜单、窄窗；专项布局快捷键误发由 14B 降至 0B，
  布局错误 0，Win11 实机隔离冷启动首键也未误发。

- **SSH and serial:** per-pane Disconnect → Connect → Reconnect; two saved
  isolated SSH identities and real local peers. Serial synthetic held
  XMODEM permits emergency Disconnect and guards reconnect/baud changes.
  CRC/checksum and RX evidence pass; physical UART is not exercised.
  / SSH 实际隔离本地对端重连；串口合成对端验证传输等待期紧急断开、
  重连与波特率保护、CRC/Checksum，未操作物理串口。

- **SFTP:** exact peer events and trusted UI interactions verify Back, Forward,
  Up, editable path, denied-path fallback, refresh preserving history/filter,
  late response discarded, and local refresh clearing stale selection.
  Upload 135,789 bytes / download 301,031 bytes match peer SHA-256;
  cancellation causes no side effects, both existing files survive collision,
  strict host key re-verification after reconnect. Zero layout errors.
  / SFTP：12 路导航历史、失败回退、刷新、迟到响应、清理旧选中项完整通过；
  双向传输校验一致、取消无写入、同名不覆盖、重连校验主机指纹、布局错误 0。

- **Logging:** opt-in raw RX and optional timestamped text; configurable
  filename/time format, pause/resume, active file path, simulated date rollover,
  size rotation and Stop/close behavior. RC17 SSH logging verified 238+102
  raw bytes across simulated day rollover in the same generation, intentionally
  skipped 204 bytes during pause, zero unintended TX, exact text and four
  independently releasable files. / RC17 SSH 日志模拟跨日同代 RAW 共 340B，
  暂停明确排除 204B，0 意外 TX，文本精确一致，4 个文件句柄已释放。
  A **separate RC15** natural-midnight hands-on localhost SSH run verified
  343 markers and 5,488 raw bytes across two dates with text, zero loss or
  duplicates and at most 4 ms event timing difference. This is not an RC17
  natural-midnight result or a physical UART result. / 另一次 RC15 自然午夜隔离
  验证：343 条标记、5488B RAW、两日文本，零丢失/重复，事件时间偏差不超过
  4ms；不等同于 RC17 自然午夜或物理串口验收。

## Remaining limits / 待验证边界

- Physical USB-UART/serial open, bidirectional data, hotplug and actual
  U-Boot hardware XMODEM; user endpoint / hardware certification.
- Separate Windows 10 and complete Windows build/DPI compatibility matrix;
  actual long-duration RC17 natural-midnight recording.
- Maintainer review of distribution and third-party license inventory, formal
  version/tag approval and code signing; no stable release claim.

仍须完成物理串口及真实 U-Boot、Windows 10 与
完整 DPI/平台矩阵、RC17 长时自然午夜；正式发布还需维护者批准版本/标签与发行审核。
未宣称完全复刻 WindTerm，未宣称通过真实硬件认证，未宣称已签名正式发行。

See [README](../README.md), [Chinese README](../README.zh-CN.md),
[historical RC6 validation](RC6-VALIDATION.md), [MIT license](../LICENSE),
[NOTICE](../NOTICE.md), [third-party notices](../THIRD-PARTY-NOTICES.md).
GitHub Actions artifacts can expire and may require sign-in.
