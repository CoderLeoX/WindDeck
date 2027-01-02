/* eslint-disable @typescript-eslint/explicit-module-boundary-types */
import { Component, Input, HostListener, HostBinding, ViewChildren, ViewChild, ElementRef, Optional, Inject, OnDestroy } from '@angular/core'
import { trigger, style, animate, transition, state } from '@angular/animations'
import { NgbDropdown, NgbModal } from '@ng-bootstrap/ng-bootstrap'
import { CdkDragDrop } from '@angular/cdk/drag-drop'
import { firstValueFrom } from 'rxjs'

import { HostAppService, Platform } from '../api/hostApp'
import { HotkeysService } from '../services/hotkeys.service'
import { Logger, LogService } from '../services/log.service'
import { ConfigService } from '../services/config.service'
import { ThemesService } from '../services/themes.service'
import { UpdaterService } from '../services/updater.service'
import { ProfilesService } from '../services/profiles.service'
import { CommandService } from '../services/commands.service'

import { BaseTabComponent } from './baseTab.component'
import { SafeModeModalComponent } from './safeModeModal.component'
import { TabBodyComponent } from './tabBody.component'
import { SplitTabComponent } from './splitTab.component'
import { canShowWindowsProfileTree, windowsProfileTreeWidth } from './profileTreeLayout'
import { FloatingSidebarFrame, FloatingSidebarPoint, clampFloatingSidebarPoint, parseFloatingSidebarPoint } from './workspaceFloatingSidebar'
import { WorkspaceConnectionAction, WorkspaceConnectionControl, WorkspaceConnectionTab } from '../api/workspaceConnection'
import { WorkspaceQuickBarItem, WorkspaceQuickBarProvider } from '../api/workspaceQuickBar'
import { describeWorkspaceSession, WorkspaceSessionStatus } from './workspaceSessionStatus'
import { getOpenSessions, OpenSessionAdapter, savedProfileKey, selectOpenSession } from './profileTreeOpenSessions'
import { navigatorConnectAddress, navigatorRows, navigatorScopeMatches, NavigatorRow, sameNavigatorRow } from './workspaceSessionNavigator'
import { WorkspaceNavigatorKeyboard } from './workspaceNavigatorKeyboard'
import { WorkspaceNavigatorSelection, WorkspaceSessionNavigatorModalComponent } from './workspaceSessionNavigatorModal.component'
import { parseWorkspaceSSHAddress } from './workspaceAddress'
import type { ProfileTreeComponent } from './profileTree.component'
import type { PartialProfile, Profile } from '../api/profileProvider'
import { createWorkspaceSession, openWorkspaceProfileManager, showWorkspaceProfileEditor, WorkspaceSessionType } from './workspaceProfileActions'
import { TranslateService } from '@ngx-translate/core'
import { AppService, Command, CommandLocation, FileTransfer, HostWindowService, PlatformService } from '../api'

function makeTabAnimation (dimension: string, size: number) {
    return [
        state('in', style({
            'flex-basis': '{{size}}',
            [dimension]: '{{size}}',
        }), {
            params: { size: `${size}px` },
        }),
        transition(':enter', [
            style({
                'flex-basis': '1px',
                [dimension]: '1px',
            }),
            animate('250ms ease-out', style({
                'flex-basis': '{{size}}',
                [dimension]: '{{size}}',
            })),
        ]),
        transition(':leave', [
            style({
                'flex-basis': 'auto',
                'padding-left': '*',
                'padding-right': '*',
                [dimension]: '*',
            }),
            animate('250ms ease-in-out', style({
                'padding-left': 0,
                'padding-right': 0,
                [dimension]: '0',
            })),
        ]),
    ]
}

/** @hidden */
@Component({
    selector: 'app-root',
    templateUrl: './appRoot.component.pug',
    styleUrls: ['./appRoot.component.scss'],
    animations: [
        trigger('animateTab', makeTabAnimation('width', 200)),
    ],
})
export class AppRootComponent implements OnDestroy {
    Platform = Platform
    @Input() ready = false
    @Input() leftToolbarButtons: Command[]
    @Input() rightToolbarButtons: Command[]
    @HostBinding('class.platform-win32') platformClassWindows = process.platform === 'win32'
    @HostBinding('class.platform-darwin') platformClassMacOS = process.platform === 'darwin'
    @HostBinding('class.platform-linux') platformClassLinux = process.platform === 'linux'
    @HostBinding('class.no-tabs') noTabs = true
    @ViewChildren(TabBodyComponent) tabBodies: TabBodyComponent[]
    @ViewChild('workspaceProfileTree') private workspaceProfileTree?: ProfileTreeComponent
    @ViewChild('workspaceAddressInput') private workspaceAddressInput?: ElementRef<HTMLInputElement>
    @ViewChild('workspaceAddressButton') private workspaceAddressButton?: ElementRef<HTMLButtonElement>
    @ViewChild('activeTransfersDropdown') activeTransfersDropdown: NgbDropdown
    unsortedTabs: BaseTabComponent[] = []
    updatesAvailable = false
    activeTransfers: FileTransfer[] = []
    // Transient presentation only; never overwrite saved panel preferences.
    workspaceFocusLayout = false
    workspaceConnectionToolbarVisible = this.readWorkspaceConnectionToolbar()
    workspaceAddressEditing = false
    workspaceAddressDraft = ''
    workspaceAddressError = false
    private workspaceAddressLaunching = false
    private workspaceAddressFocusToken?: object
    private workspaceNavigatorOpen = false
    private navigatorLauncher?: WorkspaceNavigatorKeyboard
    // Match the existing per-device session tree width and folder preferences.
    workspaceSidebarOnRight = this.readWorkspaceSidebarDock()
    workspaceSidebarPinned = this.readWorkspaceSidebarPin()
    workspaceSidebarRevealed = false
    workspaceSidebarFloating = this.readWorkspaceFloatingMode()
    workspaceSidebarFloatingOpen = true
    workspaceSidebarFloatingPosition = this.readWorkspaceFloatingPosition()
    private workspaceSidebarFloatingPreview?: FloatingSidebarPoint
    private workspaceSidebarFloatDrag?: {
        pointerId: number, x: number, y: number, origin: FloatingSidebarPoint,
        frame: FloatingSidebarFrame, handle: HTMLElement, container: HTMLElement
    }
    private viewportWidth = window.innerWidth
    private logger: Logger

    constructor (
        private hotkeys: HotkeysService,
        private commands: CommandService,
        private profiles: ProfilesService,
        public updater: UpdaterService,
        public hostWindow: HostWindowService,
        public hostApp: HostAppService,
        public config: ConfigService,
        public app: AppService,
        private platform: PlatformService,
        log: LogService,
        private ngbModal: NgbModal,
        private translate: TranslateService,
        _themes: ThemesService,
        @Optional() @Inject(WorkspaceQuickBarProvider) public quickBarProvider: WorkspaceQuickBarProvider|null,
    ) {
        // document.querySelector('app-root')?.remove()
        this.logger = log.create('main')
        this.logger.info('v', platform.getAppVersion())

        this.hotkeys.hotkey$.subscribe((hotkey: string) => {
            if (hotkey === 'workspace-focus-layout') {
                this.toggleWorkspaceFocusLayout()
                return
            }
            if (hotkey.startsWith('tab-')) {
                const index = parseInt(hotkey.split('-')[1])
                if (index <= this.app.tabs.length) {
                    this.app.selectTab(this.app.tabs[index - 1])
                }
            }
        })

        // Commit any in-progress MRU traversal when the user releases a modifier key.
        // This mirrors the way Alt+Tab works in desktop window managers: you cycle while
        // holding the modifier and the selection is confirmed when you let go.
        this.hotkeys.keyEvent$.subscribe(event => {
            // keyEvent$ also carries wheel and mouse events
            if (!(event instanceof KeyboardEvent) || event.type !== 'keyup') {
                return
            }
            if (['Control', 'Meta', 'Alt', 'Shift'].includes(event.key)) {
                this.app.commitMRUTraversal()
            }
        })

        this.hostWindow.windowCloseRequest$.subscribe(async () => {
            this.app.closeWindow()
        })

        if (window['safeModeReason']) {
            ngbModal.open(SafeModeModalComponent)
        }

        this.app.tabOpened$.subscribe(tab => {
            this.unsortedTabs.push(tab)
            this.noTabs = false
            this.app.emitTabDragEnded()
        })

        this.app.tabRemoved$.subscribe(tab => {
            for (const tabBody of this.tabBodies) {
                if (tabBody.tab === tab) {
                    tabBody.detach()
                }
            }
            this.unsortedTabs = this.unsortedTabs.filter(x => x !== tab)
            this.noTabs = app.tabs.length === 0
            this.app.emitTabDragEnded()
        })

        platform.fileTransferStarted$.subscribe(transfer => {
            this.activeTransfers.push(transfer)
            this.activeTransfersDropdown.open()
        })

        config.ready$.toPromise().then(async () => {
            this.leftToolbarButtons = await this.getToolbarButtons(false)
            this.rightToolbarButtons = await this.getToolbarButtons(true)

            setInterval(() => {
                if (this.updater.available && this.config.store.enableAutomaticUpdates) {
                    this.updater.check().then(available => {
                        this.updatesAvailable = available
                    })
                }
            }, 3600 * 12 * 1000)
        })
    }

    async ngOnInit () {
        this.config.ready$.toPromise().then(() => {
            this.ready = true
            this.app.emitReady()
        })

        // While the window is being dragged, suppress the split-pane layout
        // transition (see splitTab.component.scss). Animating pane geometry on
        // every resize frame triggers a full-layer repaint that flickers the
        // terminal; the transition is only wanted for split/close/maximize.
        let resizeEndTimeout: any = null
        window.addEventListener('resize', () => {
            document.body.classList.add('resizing')
            if (resizeEndTimeout) {
                clearTimeout(resizeEndTimeout)
            }
            resizeEndTimeout = setTimeout(() => {
                document.body.classList.remove('resizing')
            }, 200)
        })
    }

    @HostListener('dragover')
    onDragOver () {
        return false
    }

    @HostListener('drop')
    onDrop () {
        return false
    }

    hasVerticalTabs () {
        return this.config.store.appearance.tabsLocation === 'left' || this.config.store.appearance.tabsLocation === 'right'
    }

    get targetTabSize (): any {
        if (this.hasVerticalTabs()) {
            return '*'
        }
        return this.config.store.appearance.flexTabs ? '*' : '200px'
    }

    onTabsReordered (event: CdkDragDrop<BaseTabComponent[]>) {
        const tab: BaseTabComponent = event.item.data
        if (event.previousContainer === event.container) {
            if (event.isPointerOverContainer) {
                this.app.moveDraggedRootTabToIndex(tab, event.previousIndex, event.currentIndex)
            }
            return
        }
        if (!this.app.tabs.includes(tab)) {
            if (tab.parent instanceof SplitTabComponent) {
                tab.parent.removeTab(tab)
                this.app.wrapAndAddTab(tab)
            }
        }
        this.app.moveTabToIndex(tab, event.currentIndex)
    }

    onTransfersChange () {
        if (this.activeTransfers.length === 0) {
            this.activeTransfersDropdown.close()
        }
    }

    @HostBinding('class.vibrant') get isVibrant () {
        return this.config.store?.appearance.vibrancy
    }

    private async getToolbarButtons (aboveZero: boolean): Promise<Command[]> {
        return (await this.commands.getCommands({ tab: this.app.activeTab ?? undefined }))
            .filter(x => x.locations.includes(aboveZero ? CommandLocation.RightToolbar : CommandLocation.LeftToolbar))
    }

    @HostListener('window:resize')
    onWorkspaceResize (): void {
        this.viewportWidth = window.innerWidth
    }

    get showWorkbench (): boolean {
        return this.ready && this.hostApp.platform === Platform.Windows && !this.hostWindow.isFullscreen
    }

    hasProtocol (type: string): boolean {
        return this.config.enabledServices(this.profiles.getProviders()).some(provider => provider.id === type)
    }

    async openProtocol (type?: string): Promise<void> {
        if (this.config.store.commandBlacklist.includes('core:profile-selector')) {
            return
        }
        const profile = await this.profiles.showProfileSelector(type).catch(() => null)
        if (profile) {
            await this.profiles.launchProfile(profile)
        }
    }

    get canCreateSavedSession (): boolean {
        return this.showWorkbench && typeof window['nodeRequire'] === 'function' &&
            (this.hasProtocol('ssh') || this.hasProtocol('serial'))
    }

    canCreateWorkspaceProtocol (type: WorkspaceSessionType): boolean {
        return this.canCreateSavedSession && this.hasProtocol(type)
    }

    async newWorkspaceSession (type: WorkspaceSessionType): Promise<void> {
        await createWorkspaceSession({
            config: this.config, profiles: this.profiles, platform: this.platform, translate: this.translate,
            canCreate: protocol => this.canCreateWorkspaceProtocol(protocol),
            showEditor: (draft, provider) => showWorkspaceProfileEditor(this.ngbModal, draft, provider),
        }, type)
    }

    async openProfileManager (): Promise<void> {
        await openWorkspaceProfileManager(this.app, () => this.openProtocol())
    }

    async runWorkspaceAction (id: string): Promise<void> {
        if (this.config.store.commandBlacklist.includes(id)) {
            return
        }
        const contexts = this.commands.getActiveContexts()
        const command = (await this.commands.getCommandsWithContexts(contexts)).find(item => item.id === id)
        await command?.run?.()
    }

    showCommands (): void {
        void this.commands.showSelector()
    }

    toggleWorkspaceFocusLayout (): void {
        if (this.showWorkbench) { this.workspaceFocusLayout = !this.workspaceFocusLayout }
    }

    private readWorkspaceConnectionToolbar (): boolean {
        try { return window.localStorage.workspaceConnectionToolbarVisible !== 'false' } catch { return true }
    }

    get canToggleWorkspaceConnectionToolbar (): boolean {
        if (!this.showWorkbench || this.workspaceFocusLayout || this.workspaceAddressEditing || this.workspaceAddressLaunching || this.workspaceNavigatorOpen) { return false }
        const phase = this.workspaceConnection?.phase
        return !phase || phase === 'Connected' || phase === 'Disconnected' || phase === 'CH340 recovery suggested'
    }

    toggleWorkspaceConnectionToolbar (): void {
        if (!this.canToggleWorkspaceConnectionToolbar) { return }
        if (this.workspaceConnectionToolbarVisible) {
            const active = document.activeElement as HTMLElement|null
            if (active?.closest('.workspace-toolbar')) {
                const layout = active.closest('app-root')?.querySelector<HTMLElement>('.workspace-layout-menu .workspace-menu-button')
                layout?.focus()
                // Never leave a hidden toolbar owning keyboard focus.
                if (document.activeElement === active) { return }
            }
        }
        this.workspaceConnectionToolbarVisible = !this.workspaceConnectionToolbarVisible
        try { window.localStorage.workspaceConnectionToolbarVisible = String(this.workspaceConnectionToolbarVisible) } catch { /* window-local */ }
    }

    private readWorkspaceSidebarDock (): boolean {
        try { return window.localStorage.profileTreeDockSide === 'right' } catch { return false }
    }

    get canDockWorkspaceSidebar (): boolean {
        return this.showWorkbench && this.showProfileSidebar && !this.workspaceFocusLayout
    }

    toggleWorkspaceSidebarDock (): void {
        if (!this.canDockWorkspaceSidebar) { return }
        this.workspaceSidebarOnRight = !this.workspaceSidebarOnRight
        // Do not broadcast a config change: it would reload the session tree and clear its search.
        try { window.localStorage.profileTreeDockSide = this.workspaceSidebarOnRight ? 'right' : 'left' } catch { /* Layout works for this window even with storage unavailable. */ }
    }

    private readWorkspaceSidebarPin (): boolean {
        try { return window.localStorage.profileTreePinned !== 'false' } catch { return true }
    }

    get workspaceSidebarAutoHideActive (): boolean {
        return this.canDockWorkspaceSidebar && !this.workspaceSidebarPinned && !this.workspaceSidebarFloating
    }

    get workspaceSidebarDrawerHidden (): boolean {
        return this.workspaceSidebarAutoHideActive && !this.workspaceSidebarRevealed
    }

    private blurWorkspaceSidebarFocus (): void {
        const active = document.activeElement as HTMLElement|null
        if (active?.closest('profile-tree')) { active.blur() }
    }

    toggleWorkspaceSidebarPin (event?: Event): void {
        if (!this.canDockWorkspaceSidebar || this.workspaceSidebarFloating) { return }
        const launcher = event?.currentTarget as HTMLElement|null
        // The rail disappears on pinning. Keep keyboard focus on a stable
        // layout control if this window's rail button owned it, never xterm.
        if (!this.workspaceSidebarPinned && launcher?.classList.contains('workspace-sidebar-pin') &&
            document.activeElement === launcher) {
            const layout = launcher.closest('app-root')?.querySelector<HTMLElement>('.workspace-layout-menu .workspace-menu-button')
            layout?.focus()
        }
        if (this.workspaceSidebarPinned) { this.blurWorkspaceSidebarFocus() }
        this.workspaceSidebarPinned = !this.workspaceSidebarPinned
        this.workspaceSidebarRevealed = false
        // Same device-local preference model as side and width; no config reload.
        try { window.localStorage.profileTreePinned = String(this.workspaceSidebarPinned) } catch { /* Keep this window usable. */ }
    }

    toggleWorkspaceSidebarReveal (): void {
        if (!this.workspaceSidebarAutoHideActive) { return }
        if (this.workspaceSidebarRevealed) { this.blurWorkspaceSidebarFocus() }
        this.workspaceSidebarRevealed = !this.workspaceSidebarRevealed
    }

    closeWorkspaceSidebarOnContentPointer (event: PointerEvent): void {
        if (!this.workspaceSidebarAutoHideActive || !this.workspaceSidebarRevealed ||
            event.button !== 0 || !event.isPrimary) { return }
        this.blurWorkspaceSidebarFocus()
        this.workspaceSidebarRevealed = false
        // Keep the actual pointer event/default action intact; it belongs to the clicked terminal.
    }

    workspaceSidebarEscape (event: KeyboardEvent): void {
        if (event.key !== 'Escape' || event.isComposing) { return }
        if (this.workspaceSidebarFloatingActive) {
            event.preventDefault()
            event.stopPropagation()
            if (event.type === 'keydown' && !event.repeat && this.workspaceSidebarFloatingOpen) { this.toggleWorkspaceSidebarFloatingOpen() }
            return
        }
        if (!this.workspaceSidebarAutoHideActive) { return }
        event.preventDefault()
        event.stopPropagation()
        if (event.type !== 'keydown' || event.repeat || !this.workspaceSidebarRevealed) { return }
        const source = event.currentTarget as HTMLElement|null
        const rail = source?.closest('.window')?.querySelector<HTMLElement>('.workspace-sidebar-reveal')
        // Move only to the stable local launcher before hiding. A held Escape
        // subsequently reaches the same rail guard, not a terminal textarea.
        if (rail) {
            rail.focus()
            if (document.activeElement !== rail) { return }
        } else { return }
        this.workspaceSidebarRevealed = false
    }

    private readWorkspaceFloatingMode (): boolean {
        try { return window.localStorage.profileTreeFloating === 'true' } catch { return false }
    }

    private readWorkspaceFloatingPosition (): FloatingSidebarPoint {
        try { return parseFloatingSidebarPoint(window.localStorage.profileTreeFloatingPosition) } catch { return parseFloatingSidebarPoint() }
    }

    get workspaceSidebarFloatingActive (): boolean {
        return this.canDockWorkspaceSidebar && this.workspaceSidebarFloating
    }

    get workspaceSidebarFloatingHidden (): boolean {
        return this.workspaceSidebarFloatingActive && !this.workspaceSidebarFloatingOpen
    }

    get workspaceSidebarFloatingWidth (): number {
        // Match the actual existing profile-tree width policy, including viewport clamp.
        let preferred = 300
        try { preferred = parseInt(window.localStorage.profileTreeWidth ?? '300') } catch { /* default */ }
        return windowsProfileTreeWidth(preferred, this.viewportWidth)
    }

    get workspaceSidebarFloatingPoint (): FloatingSidebarPoint {
        return this.workspaceSidebarFloatingPreview ?? this.workspaceSidebarFloatingPosition
    }

    private focusLayoutBeforeFloatingHide (): void {
        const active = document.activeElement as HTMLElement|null
        if (!active?.closest('profile-tree.workspace-sidebar-floating, .workspace-sidebar-floating-chrome')) { return }
        const layout = active.closest('app-root')?.querySelector<HTMLElement>('.workspace-layout-menu .workspace-menu-button')
        layout?.focus()
        if (document.activeElement === active) { active.blur() }
    }

    toggleWorkspaceSidebarFloating (): void {
        if (!this.canDockWorkspaceSidebar) { return }
        if (this.workspaceSidebarFloating) { this.focusLayoutBeforeFloatingHide() }
        this.clearWorkspaceSidebarFloatDrag()
        this.workspaceSidebarFloating = !this.workspaceSidebarFloating
        this.workspaceSidebarFloatingOpen = true
        this.workspaceSidebarRevealed = false
        // Preserve the previous pin/side preference, so re-docking restores it.
        try { window.localStorage.profileTreeFloating = String(this.workspaceSidebarFloating) } catch { /* window-local */ }
    }

    toggleWorkspaceSidebarFloatingOpen (): void {
        if (!this.workspaceSidebarFloatingActive) { return }
        if (this.workspaceSidebarFloatingOpen) { this.focusLayoutBeforeFloatingHide() }
        this.clearWorkspaceSidebarFloatDrag()
        this.workspaceSidebarFloatingOpen = !this.workspaceSidebarFloatingOpen
    }

    private getWorkspaceFloatFrame (container: HTMLElement, chrome: HTMLElement): FloatingSidebarFrame|undefined {
        const body = container.querySelector<HTMLElement>('profile-tree.workspace-sidebar-floating')
        if (!body || !container.contains(chrome)) { return undefined }
        const size = container.getBoundingClientRect(), header = chrome.getBoundingClientRect(), panel = body.getBoundingClientRect()
        if (header.width <= 0 || panel.height <= 0 || size.width <= 0 || size.height <= 0) { return undefined }
        return { width: size.width, height: size.height, panelWidth: Math.max(header.width, panel.width), panelHeight: header.height + panel.height }
    }

    startWorkspaceSidebarFloatDrag (event: PointerEvent): void {
        if (!this.workspaceSidebarFloatingActive || !this.workspaceSidebarFloatingOpen || this.workspaceSidebarFloatDrag ||
            !event.isPrimary || event.button !== 0) { return }
        const handle = event.currentTarget as HTMLElement|null
        const chrome = handle?.closest<HTMLElement>('.workspace-sidebar-floating-chrome')
        const container = chrome?.closest<HTMLElement>('.window')
        if (!handle || !chrome || !container) { return }
        const frame = this.getWorkspaceFloatFrame(container, chrome)
        if (!frame) { return }
        const panelRect = chrome.getBoundingClientRect(), frameRect = container.getBoundingClientRect()
        event.preventDefault()
        event.stopPropagation()
        try { handle.setPointerCapture(event.pointerId) } catch { return }
        this.workspaceSidebarFloatDrag = {
            pointerId: event.pointerId, x: event.clientX, y: event.clientY,
            origin: { x: panelRect.left - frameRect.left, y: panelRect.top - frameRect.top },
            frame, handle, container,
        }
    }

    private resolveWorkspaceFloatPoint (event: PointerEvent): FloatingSidebarPoint|undefined {
        const drag = this.workspaceSidebarFloatDrag
        if (!drag || drag.pointerId !== event.pointerId || !this.workspaceSidebarFloatingActive || !this.workspaceSidebarFloatingOpen ||
            event.currentTarget !== drag.handle || !drag.handle.isConnected) { return undefined }
        const chrome = drag.handle.closest<HTMLElement>('.workspace-sidebar-floating-chrome')
        const frame = chrome && this.getWorkspaceFloatFrame(drag.container, chrome)
        if (!frame || frame.width !== drag.frame.width || frame.height !== drag.frame.height ||
            frame.panelWidth !== drag.frame.panelWidth || frame.panelHeight !== drag.frame.panelHeight) { return undefined }
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) { return undefined }
        return clampFloatingSidebarPoint({
            x: drag.origin.x + event.clientX - drag.x, y: drag.origin.y + event.clientY - drag.y,
        }, frame)
    }

    moveWorkspaceSidebarFloatDrag (event: PointerEvent): void {
        if (this.workspaceSidebarFloatDrag?.pointerId !== event.pointerId) { return }
        event.preventDefault()
        event.stopPropagation()
        this.workspaceSidebarFloatingPreview = this.resolveWorkspaceFloatPoint(event)
    }

    finishWorkspaceSidebarFloatDrag (event: PointerEvent): void {
        if (this.workspaceSidebarFloatDrag?.pointerId !== event.pointerId) { return }
        event.preventDefault()
        event.stopPropagation()
        const point = this.resolveWorkspaceFloatPoint(event)
        this.clearWorkspaceSidebarFloatDrag()
        if (!point) { return }
        this.workspaceSidebarFloatingPosition = point
        try { window.localStorage.profileTreeFloatingPosition = JSON.stringify(point) } catch { /* window-local */ }
    }

    @HostListener('window:blur')
    clearWorkspaceSidebarFloatDrag (): void {
        this.workspaceSidebarFloatDrag = undefined
        this.workspaceSidebarFloatingPreview = undefined
    }

    cancelWorkspaceSidebarFloatDrag (event: PointerEvent): void {
        if (this.workspaceSidebarFloatDrag?.pointerId === event.pointerId) { this.clearWorkspaceSidebarFloatDrag() }
    }

    async toggleSessionStatusBar (): Promise<void> {
        if (!this.showWorkbench || this.workspaceFocusLayout) { return }
        this.config.store.showSessionStatusBar = !this.config.store.showSessionStatusBar
        await this.config.save()
    }

    async toggleQuickBarPanel (): Promise<void> {
        if (this.workspaceFocusLayout) { return }
        this.config.store.terminal.showQuickBarPanel = !this.config.store.terminal.showQuickBarPanel
        await this.config.save()
    }

    trackQuickBarIndex (index: number): number {
        return index
    }

    async activateQuickBarItem (item: WorkspaceQuickBarItem): Promise<void> {
        if (!this.config.store.commandBlacklist.includes('terminal:quickbar')) {
            await this.quickBarProvider?.activate(item)
        }
    }

    async modifyQuickBarItem (item: WorkspaceQuickBarItem, event: MouseEvent|KeyboardEvent): Promise<void> {
        event.preventDefault()
        event.stopPropagation()
        let heldOpeningKey: string|undefined
        if (event instanceof KeyboardEvent) {
            if (!event.isTrusted || event.repeat || event.isComposing || event.ctrlKey || event.altKey ||
                event.metaKey || event.shiftKey || event.target !== document.activeElement) { return }
            heldOpeningKey = event.code && event.code !== 'Unidentified' ? event.code : event.key
        } else if (event.type === 'contextmenu' && event.button !== 2) { return }
        if (!this.config.store.commandBlacklist.includes('terminal:manage-quickbar')) {
            await this.quickBarProvider?.modify?.(item, heldOpeningKey)
        }
    }

    async onQuickBarModifyKeyDown (item: WorkspaceQuickBarItem, event: KeyboardEvent): Promise<void> {
        event.stopPropagation()
        this.quickBarProvider?.trackModifyKeyDown?.(event)
        if (event.key === 'Enter' || event.key === ' ') {
            // Consume the opening key before native button activation. The
            // dialog retains that physical key until its actual release.
            await this.modifyQuickBarItem(item, event)
        }
    }

    get canNavigateWorkspaceTabs (): boolean {
        return this.app.tabs.length > 1 && !!this.app.activeTab
    }

    get canNavigateWorkspacePanes (): boolean {
        return this.canSplitWorkspace && (this.app.activeTab as SplitTabComponent).getAllTabs().length > 1
    }

    canFocusWorkspacePane (direction: 'l'|'r'|'t'|'b'): boolean {
        const root = this.app.activeTab
        const id = 'core:pane-nav-' + { l: 'left', r: 'right', t: 'up', b: 'down' }[direction]
        if (!this.showWorkbench || this.workspaceAddressEditing || !(root instanceof SplitTabComponent) ||
            !this.app.tabs.includes(root) || root.getMaximizedTab() || this.config.store.commandBlacklist.includes(id)) { return false }
        const leaf = root.getFocusedTab()
        const panes = root.getAllTabs()
        if (!leaf || leaf.parent !== root || !panes.includes(leaf)) { return false }
        const geometry = root.getPaneGeometry(leaf)
        if (!geometry) { return false }
        // Cached layout geometry avoids synchronous DOM reads during menu change detection.
        return panes.some(pane => {
            if (pane === leaf || pane.parent !== root) { return false }
            const candidate = root.getPaneGeometry(pane)
            if (!candidate) { return false }
            const epsilon = 0.000001
            return direction === 'l' ? candidate.x + candidate.w <= geometry.x + epsilon :
                direction === 'r' ? candidate.x >= geometry.x + geometry.w - epsilon :
                    direction === 't' ? candidate.y + candidate.h <= geometry.y + epsilon :
                        candidate.y >= geometry.y + geometry.h - epsilon
        })
    }

    async focusWorkspacePane (direction: 'l'|'r'|'t'|'b'): Promise<void> {
        if (!this.canFocusWorkspacePane(direction) || this.navigatorLauncher && !this.navigatorLauncher.idle) { return }
        const root = this.app.activeTab as SplitTabComponent
        const leaf = root.getFocusedTab()!
        const id = 'core:pane-nav-' + { l: 'left', r: 'right', t: 'up', b: 'down' }[direction]
        const command = (await this.commands.getCommandsWithContexts([{ tab: leaf }])).find(item => item.id === id)
        if (this.app.activeTab !== root || root.getFocusedTab() !== leaf || !this.canFocusWorkspacePane(direction) ||
            this.navigatorLauncher && !this.navigatorLauncher.idle) { return }
        // The existing command performs the actual spatial navigation. A stale
        // or not-yet-rendered pane cannot turn a menu action into another focus.
        let target: BaseTabComponent
        try { target = root.getNearestPaneInDirection(leaf, direction) } catch { return }
        if (target === leaf || target.parent !== root || !root.getAllTabs().includes(target)) { return }
        await command?.run?.()
    }

    async setWorkspaceTabLocation (location: 'top' | 'bottom' | 'left' | 'right'): Promise<void> {
        if (!this.showWorkbench || this.workspaceFocusLayout || this.config.store.appearance.tabsLocation === location) { return }
        this.config.store.appearance.tabsLocation = location
        await this.config.save()
    }

    get canSplitWorkspace (): boolean {
        return this.app.activeTab instanceof SplitTabComponent
            && !!this.app.activeTab.getFocusedTab()
    }

    get showWindowsProfileControls (): boolean {
        return this.hostApp.platform === Platform.Windows
            && canShowWindowsProfileTree(this.viewportWidth, this.hostWindow.isFullscreen)
    }

    get showProfileSidebar (): boolean {
        return this.config.store.showProfileTree
            && (this.hostApp.platform !== Platform.Windows || this.showWindowsProfileControls)
    }

    get showSessionStatusBar (): boolean {
        return this.ready && this.hostApp.platform === Platform.Windows
            && this.config.store.showSessionStatusBar === true && !this.hostWindow.isFullscreen
    }

    get sessionStatus (): WorkspaceSessionStatus|null {
        const root = this.app.activeTab
        const focused = root instanceof SplitTabComponent ? root.getFocusedTab() : root
        return describeWorkspaceSession(focused)
    }

    private get currentConnectionTab (): (BaseTabComponent & Partial<WorkspaceConnectionTab>)|null {
        const root = this.app.activeTab
        const focused = root instanceof SplitTabComponent ? root.getFocusedTab() : root
        return describeWorkspaceSession(focused) ? focused : null
    }

    get canEditWorkspaceAddress (): boolean {
        return this.showWorkbench && !this.workspaceFocusLayout &&
            this.hasProtocol('ssh') && !this.config.store.commandBlacklist.includes('core:profile-selector')
    }

    beginWorkspaceAddressEdit (): void {
        if (!this.canEditWorkspaceAddress || this.workspaceAddressLaunching) { return }
        const activeTab = this.app.activeTab
        const activeLeaf = this.currentConnectionTab
        const profile = (activeLeaf as (BaseTabComponent & { profile?: PartialProfile<Profile> })|null)?.profile
        const options = profile?.type === 'ssh' ? profile.options : undefined
        // Seed only the current leaf's explicit, validated endpoint. Do not
        // read credentials, labels or inherited defaults from saved profiles.
        const draft = typeof options?.host === 'string' && typeof options.port === 'number' && Number.isInteger(options.port)
            ? parseWorkspaceSSHAddress('ssh://' + (options.host.includes(':') ? '[' + options.host + ']' : options.host) + ':' + options.port)?.name ?? '' : ''
        this.workspaceAddressDraft = draft
        this.workspaceAddressError = false
        this.workspaceAddressEditing = true
        const launcher = this.workspaceAddressButton?.nativeElement
        const token = {}
        this.workspaceAddressFocusToken = token
        setTimeout(() => {
            if (this.workspaceAddressFocusToken === token && this.workspaceAddressEditing && this.canEditWorkspaceAddress && this.app.activeTab === activeTab &&
                this.currentConnectionTab === activeLeaf && this.workspaceAddressDraft === draft) {
                const editor = this.workspaceAddressInput?.nativeElement
                const focused = document.activeElement
                if (editor?.isConnected && editor.getClientRects().length &&
                    (!focused || focused === document.body || focused === document.documentElement || focused === launcher || focused === editor)) {
                    editor.focus()
                    if (draft) { editor.select() }
                }
            }
        })
    }

    cancelWorkspaceAddressEdit (): void {
        this.workspaceAddressEditing = false
        this.workspaceAddressDraft = ''
        this.workspaceAddressError = false
        setTimeout(() => this.workspaceAddressButton?.nativeElement.focus())
    }

    workspaceAddressKeydown (event: KeyboardEvent): void {
        // These keys belong to the form, not the current terminal or hotkeys.
        event.stopPropagation()
        if (event.key === 'Escape') {
            event.preventDefault()
            this.cancelWorkspaceAddressEdit()
        } else if (event.key === 'Enter' &&
            (event.isComposing || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)) {
            event.preventDefault()
        }
    }

    async submitWorkspaceAddress (event: Event): Promise<void> {
        event.preventDefault()
        event.stopPropagation()
        if (!this.canEditWorkspaceAddress || !this.workspaceAddressEditing || this.workspaceAddressLaunching) { return }
        const profile = parseWorkspaceSSHAddress(this.workspaceAddressDraft)
        if (!profile) {
            this.workspaceAddressError = true
            this.workspaceAddressDraft = ''
            this.workspaceAddressInput?.nativeElement.focus()
            return
        }
        // Native modal dismissal can re-emit the active tab's focus. Capture
        // this specific editor and pane before crossing the dialog boundary.
        const editor = this.workspaceAddressInput?.nativeElement
        const activeTab = this.app.activeTab
        const activeLeaf = this.currentConnectionTab
        this.workspaceAddressLaunching = true
        // Use the canonical, validated destination rather than retaining raw input.
        this.workspaceAddressDraft = profile.name
        this.workspaceAddressError = false
        try {
            if (this.config.store.ssh?.verifyHostKeys !== true) {
                await this.platform.showMessageBox({
                    type: 'warning',
                    message: this.translate.instant('Address entry requires SSH host key verification.'),
                    detail: this.translate.instant('Enable host key verification in SSH settings before using this entry.'),
                    buttons: [this.translate.instant('OK')],
                })
                return
            }
            // This is ordinary Quick connect, not a temporary isolated SSH path.
            // Explicitly disclose the normal configured behavior before launch.
            const result = await this.platform.showMessageBox({
                type: 'warning',
                message: this.translate.instant('Connect to {address} using current SSH settings?', { address: profile.name }),
                detail: this.translate.instant('Current SSH defaults and saved credentials may be used, including proxy or jump host, login scripts, port forwarding and connection reuse. Recent sessions and enabled tab recovery may retain this connection. Host key verification must be enabled to start this address connection.'),
                buttons: [this.translate.instant('Connect'), this.translate.instant('Cancel')],
                defaultId: 1,
                cancelId: 1,
            })
            if (result.response !== 0 || !this.canEditWorkspaceAddress || !this.workspaceAddressEditing ||
                this.workspaceAddressDraft !== profile.name || this.config.store.ssh?.verifyHostKeys !== true) { return }
            this.workspaceAddressEditing = false
            this.workspaceAddressDraft = ''
            await this.profiles.launchProfile(profile)
        } catch {
            this.logger.warn('Address-bar connection could not launch')
        } finally {
            this.workspaceAddressLaunching = false
            // Return focus only to the same still-visible editor. Window focus
            // may have returned to xterm while the native dialog was closing.
            if (editor && editor === this.workspaceAddressInput?.nativeElement && editor.isConnected &&
                editor.getClientRects().length && this.canEditWorkspaceAddress && this.workspaceAddressEditing &&
                this.workspaceAddressDraft === profile.name && this.app.activeTab === activeTab &&
                this.currentConnectionTab === activeLeaf) {
                const focused = document.activeElement
                if (!focused || focused === document.body || focused === document.documentElement ||
                    editor.closest('.workspace-address-form')?.contains(focused) ||
                    focused.matches('textarea.xterm-helper-textarea')) {
                    editor.focus()
                }
            }
        }
    }

    get workspaceSessionAddress (): string|null {
        const session = this.sessionStatus
        if (!session) { return null }
        const saved = this.currentSavedWorkspaceProfile
        return [session.protocol, ...(saved ? this.profiles.resolveProfileGroupPath(saved.group ?? '') : []),
            saved?.name || session.title || this.translate.instant('Session')].join(' / ')
    }

    private get currentSavedWorkspaceProfile (): PartialProfile<Profile>|undefined {
        const tab = this.currentConnectionTab as (BaseTabComponent & { profile?: PartialProfile<Profile> })|null
        const profile = tab?.profile
        if (!savedProfileKey(profile)) { return undefined }
        return this.profiles.resolveEditableProfile(profile?.id, profile?.type)
    }

    get canLocateWorkspaceSession (): boolean {
        const profile = this.currentSavedWorkspaceProfile
        return !!profile && this.showProfileSidebar && !this.workspaceFocusLayout &&
            !this.workspaceSidebarDrawerHidden && !this.workspaceSidebarFloatingHidden &&
            this.workspaceProfileTree?.canRevealSavedProfile(profile) === true
    }

    locateWorkspaceSession (): void {
        if (!this.canLocateWorkspaceSession) { return }
        const profile = this.currentSavedWorkspaceProfile
        const tab = this.currentConnectionTab
        const key = savedProfileKey(profile)
        if (!profile || !key || !tab) { return }
        this.workspaceProfileTree?.revealSavedProfile(profile, () =>
            this.currentConnectionTab === tab && savedProfileKey(this.currentSavedWorkspaceProfile) === key &&
            this.showProfileSidebar && !this.workspaceFocusLayout && !this.workspaceSidebarDrawerHidden && !this.workspaceSidebarFloatingHidden)
    }

    get canBrowseWorkspaceSessions (): boolean {
        return this.showWorkbench && !this.workspaceFocusLayout && !this.workspaceAddressEditing &&
            !!this.currentConnectionTab
    }

    workspaceNavigatorLauncherDown (event: KeyboardEvent, menu?: NgbDropdown): void {
        if (!(event.currentTarget instanceof HTMLElement)) { return }
        if (this.navigatorLauncher && !this.navigatorLauncher.owns(event.currentTarget)) { this.workspaceNavigatorLauncherBlur() }
        if (!this.navigatorLauncher) {
            this.navigatorLauncher = new WorkspaceNavigatorKeyboard(event.currentTarget, false)
            this.navigatorLauncher.attach()
        }
        this.navigatorLauncher.down(event)
        // Preserve normal NgbDropdown navigation; activation remains keyup-only.
        if (menu && ['ArrowUp', 'ArrowDown', 'Home', 'End', 'Tab'].includes(event.key)) { menu.onKeyDown(event) }
        if (this.navigatorLauncher?.idle) { this.workspaceNavigatorLauncherBlur() }
    }

    workspaceNavigatorLauncherUp (event: KeyboardEvent, menu?: NgbDropdown, toggle?: HTMLButtonElement): void {
        event.stopPropagation()
        const button = this.navigatorLauncher?.up(event)
        if (this.navigatorLauncher?.idle) { this.workspaceNavigatorLauncherBlur() }
        if (button instanceof HTMLButtonElement && !button.disabled) {
            if (event.key === 'Escape') {
                if (menu) { menu.close(); toggle?.focus() }
            } else { button.click(); menu?.close() }
        }
    }

    workspaceNavigatorLauncherBlur (): void {
        this.navigatorLauncher?.destroy()
        this.navigatorLauncher = undefined
    }

    ngOnDestroy (): void { this.workspaceNavigatorLauncherBlur() }

    private workspaceNavigatorAdapter (): OpenSessionAdapter<BaseTabComponent> {
        return {
            leaves: root => root instanceof SplitTabComponent ? root.getAllTabs() : [root],
            focusedLeaf: root => root instanceof SplitTabComponent ? root.getFocusedTab() : root,
            isSession: tab => {
                const type = (tab as BaseTabComponent & { profile?: PartialProfile<Profile> }).profile?.type
                return type === 'ssh' || type === 'serial'
            },
            title: tab => tab.displayTitle || this.translate.instant('Session'),
        }
    }

    private workspaceNavigatorRows (): NavigatorRow<BaseTabComponent>[] {
        const saved = this.config.store.profiles ?? []
        const groups = this.config.store.groups ?? []
        const keys = new Map<string, PartialProfile<Profile>|null>()
        const hidden = new Set(this.config.store.profileBlacklist ?? [])
        const protocols = new Set(this.config.enabledServices(this.profiles.getProviders()).map(provider => provider.id))
        for (const profile of saved) {
            if (!profile?.id) { continue }
            if (keys.has(profile.id)) { keys.set(profile.id, null) }
            else { keys.set(profile.id, profile) }
        }
        const resolve = (profile: PartialProfile<Profile>): PartialProfile<Profile>|undefined => {
            const key = savedProfileKey(profile)
            const current = profile.id ? keys.get(profile.id) : undefined
            return key && current && savedProfileKey(current) === key &&
                !hidden.has(current.id) && protocols.has(current.type) ? current : undefined
        }
        const adapter = this.workspaceNavigatorAdapter()
        const live = getOpenSessions(this.app.tabs, this.app.activeTab, adapter).map(entry => ({
            tab: entry.tab, title: entry.title, active: entry.active,
            profile: (entry.tab as BaseTabComponent & { profile?: PartialProfile<Profile> }).profile,
            ordinal: entry.duplicateCount > 1 ? entry.ordinal + '/' + entry.duplicateCount : '',
        }))
        return navigatorRows(groups, saved, live, resolve, profile =>
            this.showProfileSidebar && !this.workspaceFocusLayout &&
            !this.workspaceSidebarDrawerHidden && !this.workspaceSidebarFloatingHidden &&
            this.workspaceProfileTree?.canRevealSavedProfile(profile) === true)
    }

    async browseWorkspaceSessions (): Promise<void> {
        if (!this.canBrowseWorkspaceSessions || this.workspaceNavigatorOpen || this.navigatorLauncher && !this.navigatorLauncher.idle) { return }
        const sourceTab = this.currentConnectionTab
        const rows = this.workspaceNavigatorRows()
        const source = rows.find(row => row.kind === 'live' && row.identity === sourceTab)
        if (!sourceTab || !source) { return }
        const canConnect = () => this.config.store.ssh?.verifyHostKeys === true &&
            !this.config.store.commandBlacklist.includes('core:profile-selector')
        let connectStale = false
        const subscriptions = [
            this.config.changed$.subscribe(() => { connectStale = true }),
            this.app.activeTabChange$.subscribe(() => { if (this.currentConnectionTab !== sourceTab) { connectStale = true } }),
            sourceTab.blurred$.subscribe(() => { connectStale = true }),
            sourceTab.destroyed$.subscribe(() => { connectStale = true }),
        ]
        this.workspaceNavigatorOpen = true
        this.hotkeys.clearCurrentKeystrokes()
        this.hotkeys.disable()
        try {
            let dialog: WorkspaceSessionNavigatorModalComponent|undefined
            const modal = this.ngbModal.open(WorkspaceSessionNavigatorModalComponent, {
                keyboard: false, ariaLabelledBy: 'workspace-session-navigator-title',
                beforeDismiss: () => dialog?.canDismiss() ?? true,
            })
            dialog = modal.componentInstance as WorkspaceSessionNavigatorModalComponent
            dialog.rows = rows
            dialog.connectAllowed = canConnect()
            dialog.protocol = source.protocol
            dialog.folder = source.folder
            dialog.scope = source.folder ? 'folder' : 'protocol'
            const hidden = firstValueFrom(modal.hidden).catch(() => undefined)
            const selected = await modal.result.catch(() => null) as WorkspaceNavigatorSelection|null
            await hidden
            await new Promise<void>(resolve => setTimeout(resolve, 0))
            if (!selected || !rows.includes(selected.row) || !['folder', 'level', 'protocol', 'all'].includes(selected.scope)) { return }
            const current = (): NavigatorRow<BaseTabComponent>|undefined => {
                if (!this.showWorkbench || this.workspaceFocusLayout || this.workspaceAddressEditing ||
                    this.currentConnectionTab !== sourceTab) { return undefined }
                const fresh = this.workspaceNavigatorRows()
                if (!fresh.some(row => sameNavigatorRow(row, source))) { return undefined }
                return fresh.find(row => row.enabled && sameNavigatorRow(row, selected.row) &&
                    navigatorScopeMatches(row, selected.scope, source.protocol, source.folder))
            }
            const row = current()
            if (!row) { return }
            if (selected.action === 'connect') {
                const endpoint = navigatorConnectAddress(row)
                if (connectStale || !endpoint || !row.profile || !canConnect()) { return }
                const options = row.profile.options
                const choice = await this.platform.showMessageBox({
                    type: 'warning',
                    message: this.translate.instant('Connect saved SSH session?'),
                    detail: [row.folder?.path, row.title, row.ordinal, endpoint].filter(Boolean).join(' / ') +
                        '\n\nUses the existing saved profile, including ordinary SSH authentication, proxy, jump host, login scripts and forwarding settings. Host key verification is required. The current session is not changed.',
                    buttons: [this.translate.instant('Connect'), this.translate.instant('Cancel')],
                    defaultId: 1,
                    cancelId: 1,
                }).catch(() => null)
                const approved = current()
                if (choice?.response !== 0 || connectStale || !canConnect() || !approved?.profile ||
                    approved.profile !== row.profile || approved.profile.options !== options ||
                    navigatorConnectAddress(approved) !== endpoint) { return }
                // Open the exact saved profile using the established provider,
                // without adding a second credential-bearing Recent profile.
                await this.profiles.openNewTabForProfile(approved.profile).catch(() => this.logger.warn('Saved SSH session could not launch'))
            } else if (selected.action !== undefined) {
                return
            } else if (row.kind === 'live') {
                selectOpenSession(() => this.app.tabs, row.identity as BaseTabComponent, this.workspaceNavigatorAdapter(),
                    root => this.app.selectTab(root),
                    (root, leaf) => { if (root instanceof SplitTabComponent) { root.focus(leaf) } })
            } else if (row.profile) {
                this.workspaceProfileTree?.revealSavedProfile(row.profile, () => !!current())
            }
        } finally {
            subscriptions.forEach(subscription => subscription.unsubscribe())
            this.hotkeys.clearCurrentKeystrokes()
            this.hotkeys.enable()
            this.workspaceNavigatorOpen = false
        }
    }

    get workspaceConnection (): WorkspaceConnectionControl|null {
        return this.currentConnectionTab?.workspaceConnection ?? null
    }

    async runCurrentConnectionAction (action: WorkspaceConnectionAction): Promise<void> {
        if (action !== 'reconnect' && action !== 'disconnect') { return }
        const id = action === 'reconnect' ? 'terminal:reconnect' : 'terminal:disconnect'
        const tab = this.currentConnectionTab
        if (this.config.store.commandBlacklist.includes(id) || !tab?.runWorkspaceConnectionAction) { return }
        // Capture the exact focused leaf synchronously. The protocol tab rechecks
        // its own busy/closing state before acting, with no command-queue redirect.
        try {
            await tab.runWorkspaceConnectionAction(action)
        } catch {
            this.logger.warn('Current-session connection action failed')
        }
    }


    async toggleProfileTree (): Promise<void> {
        if (!this.showWindowsProfileControls || this.workspaceFocusLayout) {
            return
        }
        this.config.store.showProfileTree = !this.config.store.showProfileTree
        await this.config.save()
    }

    toggleMaximize (): void {
        this.hostWindow.toggleMaximize()
    }

    protected isTitleBarNeeded (): boolean {
        return (
            this.config.store.appearance.frame === 'full'
            || this.showWorkbench && this.config.store.appearance.frame === 'thin'
            ||
                this.hostApp.platform !== Platform.macOS
                && this.config.store.appearance.frame === 'thin'
                && this.config.store.appearance.tabsLocation !== 'top'
                && (this.config.store.appearance.tabsLocation !== 'bottom' || this.hostApp.platform === Platform.Windows)
        )
    }
}
