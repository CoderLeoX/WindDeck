# RC6 actual session-tree GUI checkpoint

Independent fixture based on RC5 validation-only commit
6234ac750139245b5bee3ae508f90ee3c225d4be. It does not schedule a build,
replace RC5 evidence, or change product code. Integrate the two scripts
into the same exact-package disposable Win runner that already launches
workbench-gui.mjs with synthetic WD-SMOKE-SSH / WD-SMOKE-SERIAL profiles.

Before any operation the existing launcher must confirm its OS CDP
listener belongs to the fresh candidate process and bind the selected
artifact identity. The script separately verifies Windows disposable-run
authorization, current image path/normal-mode renderer and config marker.
Run normal before app shutdown, restart after the existing launcher
starts a genuinely new owned process with the same synthetic portable
config:

    node session-tree-gui.mjs $CDP_PORT $EVIDENCE_DIR $CONFIG_YAML normal $OWNED_PID
    # stop the exact owned app and start a fresh instance using the same config
    node session-tree-gui.mjs $NEW_CDP_PORT $EVIDENCE_DIR $CONFIG_YAML restart $NEW_OWNED_PID

Normal requires a fresh fixture. It creates only synthetic profile/folder
names. Existing profile/QuickBar/user data are not read or imported beyond
the disposable configuration marker. A new serial profile stores a fake
COM947 and is never opened. Unique Enter opens a synthetic SSH tab pointing
only at an ephemeral loopback TCP listener that immediately closes its
socket. That proves the exact tab opened and actual loopback connection was
attempted; it does **not** claim authentication, real SSH shell or physical
serial validation (the existing independent connectivity gate owns that).

Native folder context menu is selected by exact owned Windows UIAutomation
MenuItem InvokePattern, not Angular methods or unscoped global input.
Direct GUI modal creation/save/cancel and parent folder, node indentation,
safe host/COM/folder search, negative username search, blank/multiple Enter,
actual Chromium IME composition (compositionstart witness), unique Enter,
800 CSS-pixel narrow/restore and actual new process persistence are required.
The source-level credential getter tests cover password/key-path exclusion;
this fixture deliberately does not set or read any password/private key.

Require both JSON files pass=true, exceptions=0, all normal checks true,
restart actualNewProcessPersistence=true, distinct owner/renderer PIDs, and
preserve PNGs with the package digest/source binding. Native menu or IME
unavailable => fail closed (no DOM handler or model mutation workaround).
Host syntax/unit verification is not Windows proof.
