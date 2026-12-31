import { NgModule } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import { NgbModule } from '@ng-bootstrap/ng-bootstrap'
import { ToastrModule } from 'ngx-toastr'
import { NgxColorsModule } from 'ngx-colors'

import TabbyCorePlugin, { ConfigProvider, HotkeyProvider, CLIHandler, CommandProvider, WorkspaceQuickBarProvider } from 'tabby-core'
import { SettingsTabProvider } from 'tabby-settings'

import { AppearanceSettingsTabComponent } from './components/appearanceSettingsTab.component'
import { ColorSchemeSettingsTabComponent } from './components/colorSchemeSettingsTab.component'
import { TerminalSettingsTabComponent } from './components/terminalSettingsTab.component'
import { ColorPickerComponent } from './components/colorPicker.component'
import { ColorSchemePreviewComponent } from './components/colorSchemePreview.component'
import { SearchPanelComponent } from './components/searchPanel.component'
import { StreamProcessingSettingsComponent } from './components/streamProcessingSettings.component'
import { LoginScriptsSettingsComponent } from './components/loginScriptsSettings.component'
import { QuickBarEditorModalComponent } from './components/quickBarEditorModal.component'
import { QuickBarCommandEditorModalComponent } from './components/quickBarCommandEditorModal.component'
import { TerminalWorkspaceQuickBar } from './services/workspaceQuickBar.service'
import { LogTailPreviewComponent } from './components/logTailPreview.component'
import { RxRecordViewComponent } from './components/rxRecordView.component'
import { TerminalToolbarComponent } from './components/terminalToolbar.component'
import { ColorSchemeSelectorComponent } from './components/colorSchemeSelector.component'
import { InputProcessingSettingsComponent } from './components/inputProcessingSettings.component'
import { ColorSchemeSettingsForModeComponent } from './components/colorSchemeSettingsForMode.component'

import { TerminalDecorator } from './api/decorator'
import { TerminalContextMenuItemProvider } from './api/contextMenuProvider'
import { TerminalColorSchemeProvider } from './api/colorSchemeProvider'
import { TerminalSettingsTabProvider, AppearanceSettingsTabProvider, ColorSchemeSettingsTabProvider } from './settings'
import { DebugDecorator } from './features/debug'
import { TerminalConfigProvider } from './config'
import { TerminalHotkeyProvider } from './hotkeys'
import { TerminalCommandProvider } from './commands'

import { Frontend } from './frontends/frontend'
import { XTermFrontend, XTermWebGLFrontend } from './frontends/xtermFrontend'
import { TerminalCLIHandler } from './cli'
import { DefaultColorSchemes } from './colorSchemes'

/** @hidden */
@NgModule({
    imports: [
        CommonModule,
        FormsModule,
        NgbModule,
        ToastrModule,
        TabbyCorePlugin,
        NgxColorsModule,
    ],
    providers: [
        { provide: SettingsTabProvider, useClass: AppearanceSettingsTabProvider, multi: true },
        { provide: SettingsTabProvider, useClass: ColorSchemeSettingsTabProvider, multi: true },
        { provide: SettingsTabProvider, useClass: TerminalSettingsTabProvider, multi: true },

        { provide: ConfigProvider, useClass: TerminalConfigProvider, multi: true },
        { provide: HotkeyProvider, useClass: TerminalHotkeyProvider, multi: true },
        // Do not install the inherited ZMODEM auto-detector. Even rejecting or
        // retracting a detection can transmit bytes to an unarmed session.
        // Re-enable only behind an explicit, session-bound transfer lease.
        { provide: TerminalDecorator, useClass: DebugDecorator, multi: true },

        { provide: CommandProvider, useExisting: TerminalCommandProvider, multi: true },
        { provide: WorkspaceQuickBarProvider, useExisting: TerminalWorkspaceQuickBar },

        { provide: CLIHandler, useClass: TerminalCLIHandler, multi: true },
        { provide: TerminalColorSchemeProvider, useClass: DefaultColorSchemes, multi: true },
    ],
    declarations: [
        ColorPickerComponent,
        ColorSchemePreviewComponent,
        ColorSchemeSelectorComponent,
        AppearanceSettingsTabComponent,
        ColorSchemeSettingsTabComponent,
        TerminalSettingsTabComponent,
        SearchPanelComponent,
        StreamProcessingSettingsComponent,
        LoginScriptsSettingsComponent,
        TerminalToolbarComponent,
        LogTailPreviewComponent,
        RxRecordViewComponent,
        QuickBarEditorModalComponent,
        QuickBarCommandEditorModalComponent,
        InputProcessingSettingsComponent,
        ColorSchemeSettingsForModeComponent,
    ],
    exports: [
        ColorPickerComponent,
        ColorSchemeSelectorComponent,
        SearchPanelComponent,
        StreamProcessingSettingsComponent,
        LoginScriptsSettingsComponent,
        TerminalToolbarComponent,
        LogTailPreviewComponent,
        RxRecordViewComponent,
        InputProcessingSettingsComponent,
    ],
})
export default class TerminalModule { } // eslint-disable-line @typescript-eslint/no-extraneous-class

export { TerminalDecorator, TerminalContextMenuItemProvider, TerminalColorSchemeProvider }
export { Frontend, XTermFrontend, XTermWebGLFrontend }
export { BaseTerminalTabComponent } from './api/baseTerminalTab.component'
export { ConnectableTerminalTabComponent } from './api/connectableTerminalTab.component'
export * from './api/interfaces'
export * from './middleware/streamProcessing'
export * from './middleware/loginScriptProcessing'
export * from './middleware/oscProcessing'
export * from './middleware/utf8Splitter'
export * from './middleware/inputProcessing'
export * from './api/middleware'
export * from './session'
export { LoginScriptsSettingsComponent, StreamProcessingSettingsComponent }
export { MultifocusService } from './services/multifocus.service'
export { TerminalColorScheme } from 'tabby-core' // was previously defined in this plugin

export { formatSerialQuickCommandEndpoint, formatSSHQuickCommandEndpoint } from './quickCommands'

export * from './recording/dailySessionLog'
export * from './recording/serialRecording'
export * from './recording/currentLogOpener'
export * from './recording/manualRecordingStart'
export * from './recording/recordingCommands'
export * from './recording/profileRecordingSettings'
export * from './recording/serialDeadline'
