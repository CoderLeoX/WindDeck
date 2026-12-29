# Workbench: quick connections and saved sessions

The Windows workbench toolbar now separates two actions that used to be spread across the connection selector and sidebar:

- **Quick connect** opens the existing connection selector. The SSH and Serial shortcuts open that selector filtered to the selected protocol. A connection starts only after the existing selector accepts the chosen endpoint.
- **New session** opens the existing profile editor for a blank SSH or Serial profile. Save creates a saved session, without connecting; Cancel leaves settings unchanged. It never clones an existing profile or its credentials. Existing configured provider defaults can still apply and should be reviewed in the editor.
- **Sessions / Manage profiles** from the toolbar, main Session menu, or sidebar opens the same profiles settings tab rather than stacking duplicate tabs. Existing session-folder actions remain in the sidebar and profiles editor.

The New session entry remains available when the sidebar is hidden or the viewport is too narrow for it. At compact viewport widths, secondary toolbar buttons use icons with their accessible names and tooltips; the two primary connection/creation actions remain labelled. Protocol/session control, QuickBar confirmation, logging and status information retain the original RC8 implementation.

This change is a WindDeck-native refinement of the session workflow, not a reproduction of WindTerm's proprietary implementation.

## Source regression

Run from the repository with the existing development dependencies:

```
node --test tabby-core/test/profileTreeSessionWorkflow.test.mjs tabby-core/test/winddeckWorkbench.template.test.mjs tabby-core/test/profileTreeWorkbench.test.mjs
```

The optional `workspaceSessionEntry.browser.mjs` fixture renders the actual Pug toolbar and sidebar action markup with Angular and NgbDropdown in Chromium, using synthetic provider/native-editor adapters. It requires `playwright-core`, `esbuild`, `sass`, `bootstrap`, and `@fortawesome/fontawesome-free` in the test environment. Set `CHROMIUM_EXECUTABLE` and optionally `SCREENSHOT` to the desired output file. It does not connect to real devices or SSH endpoints.
