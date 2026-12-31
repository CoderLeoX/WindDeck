# RC20 candidate evidence status — NOT release approval

Source `c1974b05712f1f8980474edc7b7d8b6dae3f71c1`, tree `423eb06acaf6f14fb663d0bee97dfc3416ea96b8`. Windows build [52987246184](https://github.com/CoderLeoX/WindDeck/actions/runs/52987246184) success, source evidence 18338684054 SHA256 `579290508d1744c3ad36f2be59b5044b9535b7852f6fa345cd07328bfa671e58`, independently verified 548 exact TAP + 2 health. Candidate 18340210893 SHA256 `fb8d99793eff09675b59a76b508d4e502e429444da0a503aab07dcbeec8666a4`, 355560362 B; all six archive members listed in SHA256SUMS independently verified.

Immutable binding SHA256 `959e60a9e5ec471d03d3bf526d5072054774aee9ffcaec797c39dd8879415b6f`.

## Completed real Windows runs

- [Legacy 15/15](https://github.com/CoderLeoX/WindDeck/actions/runs/52989762292), exact full set, including real installation, synthetic local SSH, SFTP, XMODEM upload, logging, native dialogs, input focus and session tree.
- [Connection/address](https://github.com/CoderLeoX/WindDeck/actions/runs/52989765789), all 3 product jobs + binding green.
- [Native log menus](https://github.com/CoderLeoX/WindDeck/actions/runs/52989816471), 2 product jobs + binding green.
- [SFTP keyboard](https://github.com/CoderLeoX/WindDeck/actions/runs/52989788856), green.

All 21 completed-run artifacts were independently downloaded and checked against GitHub archive length+SHA; all 21 `source.txt` identify the exact RC20 source and build commit; all JSON pass markers were true (installation uses its dedicated job success).

| Evidence artifact | ID | Bytes | SHA256 |
|---|---|---:|---|
| winddeck-rc9-real-rsa-key-evidence | [18340895464](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18340895464) | 83809 | `796cf4239725a7c0c263f8a7faae7b43f14c31845b5f60ba12a63685b9f27f98` |
| winddeck-rc9-real-rsa-cancel-evidence | [18340835587](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18340835587) | 2257 | `f56e5cb454c4c93822d0f9035a269429714e2f628d53615836893042f7610d89` |
| winddeck-rc9-real-paste-evidence | [18340436129](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18340436129) | 91786 | `452c08ae5e7a13948c4dbb36cbdd6d419c92396639d1f6ea6d59a7438c205a8c` |
| winddeck-rc9-real-rsa-reject-evidence | [18339963390](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18339963390) | 2074 | `69df0a7ce9ac5538d22ad3c1acfd7025b140e1111c20f2308fd2591e42d9a010` |
| winddeck-rc9-real-gui-evidence | [18339928938](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18339928938) | 1186878 | `1ac671c6f44a6974170fe33f0b6d02031cc1f69625c4e9c475ebfdd3c06e18da` |
| winddeck-rc9-real-sftp-evidence | [18339819237](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18339819237) | 132448 | `f3949a713d2a61a810fc7241485e1e23ab5b5192f8519c80fd7787eae567c39a` |
| winddeck-rc9-real-session-tree-evidence | [18339804277](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18339804277) | 1678532 | `c789d1cac293c139c8df23db24b4a6fe912f796e12f582477998d3833acd8bb0` |
| winddeck-rc9-real-rsa-verify-disabled-evidence | [18339792975](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18339792975) | 84092 | `4ee42b0ab38918c42e21e6282882fab5dc5b93a44044866ded0dfe54a01fd451` |
| winddeck-rc9-real-logging-evidence | [18339622909](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18339622909) | 1742893 | `6c49c8c6e4482532104ff6d29b2464a2d015f8219e5b3b89affc17928f38a81d` |
| winddeck-rc9-real-interaction-evidence | [18339533656](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18339533656) | 1560591 | `b34a6123b98f756270b087d13316c20c09ebf180cd6bf4c0c52e2a78486c225d` |
| winddeck-rc9-real-sftp-completion-evidence | [18339423838](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18339423838) | 1086864 | `74fa06f42f7a6dd41f1c02b12525d88c45bd60d861b59dfdca16b047185a7751` |
| winddeck-rc9-real-rsa-agent-unavailable-evidence | [18339343914](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18339343914) | 84590 | `dd69704e1883bb01e0b640396486a1114e1dac25119598a0591b24d8111b5ab5` |
| winddeck-rc9-real-xmodem-gui-evidence | [18339149179](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18339149179) | 2352519 | `8bd4f069feb55f8afa894a8013e0cde777c344d1b35c3aaccb92ba77c7602535` |
| winddeck-rc9-real-install-evidence | [18339058498](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18339058498) | 2291 | `f5a1b6f0e5ed24db7fb847a995df77eb5648941e0425bdbc22ee0f2595a108be` |
| winddeck-rc9-real-rsa-fallback-evidence | [18338684824](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18338684824) | 84824 | `e81970836ab99644ab3fe7c34e680fb05f41368b0c4e026c8d2b4aa2f4f19d0c` |
| winddeck-rc20-pane-ssh-evidence | [18340585439](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18340585439) | 196784 | `2e21d257afa239af6e9bb8d608a01f581f56096ba6fe0a9145f1bcc6dc5d8fe4` |
| winddeck-rc20-pane-serial-evidence | [18339358976](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18339358976) | 2349104 | `f3c1a877ca42f252c0bf84f4dfd4e61c53b0789227c191db7a33da1f5d7c0ff0` |
| winddeck-rc20-address-entry-evidence | [18338788851](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18338788851) | 107856 | `ce04bff53453261513a3f30c9353aa0805971645edc51d488faacf1fce7d5d0a` |
| winddeck-rc20-native-log-real-ssh-evidence | [18340955210](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18340955210) | 1956823 | `1a4fe10632e6f92f7e654f935fd986fef666e6539b9cfe6d7b13b18f5966e663` |
| winddeck-rc20-native-log-real-serial-evidence | [18339952675](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18339952675) | 2819594 | `b97ba25c1db987212ae2475fc18fd321d9db105ef462ac394e74c49a2fd92d94` |
| winddeck-rc20-sftp-keyboard-evidence | [18339913711](https://github.com/CoderLeoX/WindDeck/actions/artifacts/18339913711) | 155823 | `5de958999420c17e8f60aecb303ae81655f3409bd4b3f41fa9ec4b7ac89919a4` |

## Unresolved package gate (do not publish RC20 as fully accepted)

- First new workbench [52989692230](https://github.com/CoderLeoX/WindDeck/actions/runs/52989692230) failed a fixture-only toggle: selecting an already active A1 badge cycles to A2. Evidence archive 18340377001, SHA256 72156f7ce44def7c705469b8bbdb631ef268e9598f3420ceabe19b2f398c1208.
- Retry [52990584382](https://github.com/CoderLeoX/WindDeck/actions/runs/52990584382) exercised trusted new tab/pane navigation through maximize; fixture mistakenly expected the other pane hidden rather than the actual 10%-opacity overlay background. Evidence 18340042208 SHA256 7de1bd8a7610dc7c6319ac5c5f077defbfee525af1e65b5835e10b0570618a57.
- Retry [52991392927](https://github.com/CoderLeoX/WindDeck/actions/runs/52991392927) validated actual maximize/restore and all four tab positions persisted without wrong TX, plus all preceding legacy checks; then reproduced actual Mark ArrowDown failure with correct two matches and input focus. Evidence 18340379219 SHA256 087c4467057741be4c48569d5ce386ba1d03ddbae20c07588e0236b30188148a. The Pug `keyup.down/up` bindings do not match Angular's normalized browser `arrowdown/up`. Independent focused-button test also found RC20 Mark and RC21 Mark/Pin/Unpin can leak global Home/End/Ctrl+C to a serial sink. A separate fix is required; do not weaken the actual native keyboard requirement.
- Diagnostic-only [52992365524](https://github.com/CoderLeoX/WindDeck/actions/runs/52992365524) correctly remains failed for Mark keyboard: 2/2 count unchanged by ArrowDown, trusted pointer navigation succeeds; evidence 18340334164 SHA256 c7c8986fb744582cc3eb3bf03225ec85557fd4ec13bc86c9d3242bd42ffc3113. The subsequent legacy workbench gates and actual native QuickBar default Cancel, escaped tail 03 and literal tail 5c783033, other live peer zero-TX all passed. The UTF-8 injection reached the exact first RAW cap but final fixture focus depended on a visible marker displaced by 1MiB padding; close/byte/text comparison was therefore not completed. This is not full release verification. RC21 source b49089672e180eda08130dc337f1fabd88298207 includes independent search-control fixes, new immutable build [52993719578](https://github.com/CoderLeoX/WindDeck/actions/runs/52993719578).

Main remains RC19. No physical COM, actual customer U-Boot, or Win10 parity claim follows from hosted synthetic tests. 
