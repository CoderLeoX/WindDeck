import { Component, HostBinding, HostListener, Input } from '@angular/core'
import { TranslateService } from '@ngx-translate/core'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap'
import deepClone from 'clone-deep'
import FuzzySearch from 'fuzzy-search'

import { ConfigService } from '../services/config.service'
import { ProfilesService } from '../services/profiles.service'
import { AppService } from '../services/app.service'
import { CommandService } from '../services/commands.service'
import { PlatformService } from '../api/platform'
import { HostAppService, Platform } from '../api/hostApp'
import { profileTreeMinWidth, profileTreeMaxWidth, windowsProfileTreeWidth } from './profileTreeLayout'
import { MenuItemOptions, ProfileProvider } from '../api/index'
import { PartialProfileGroup, ProfileGroup, PartialProfile, Profile } from '../index'
import { BaseComponent } from './base.component'
import { BaseTabComponent } from './baseTab.component'
import { SplitTabComponent } from './splitTab.component'
import { profileTreeEndpoint } from './profileTreeSearch'
import { createWorkspaceSession, openWorkspaceProfileManager, showWorkspaceProfileEditor } from './workspaceProfileActions'
import { duplicateEndpointDraft, sessionFolderChoices, SessionFolderChoice } from './profileTreeManagement'
import { beginOpenRootReorder, groupOpenSessions, resolveOpenRootReorder, OpenRootReorder, OpenSessionGroup, getOpenSessions, indexOpenProfiles, nextOpenProfilePane, OpenProfileSummary, OpenSessionAdapter, OpenSessionEntry, savedProfileKey, selectOpenSession } from './profileTreeOpenSessions'

interface CollapsableProfileGroup extends ProfileGroup {
    collapsed: boolean
    children: PartialProfileGroup<CollapsableProfileGroup>[]
}

/** @hidden */
@Component({
    selector: 'profile-tree',
    styleUrls: ['./profileTree.component.scss'],
    templateUrl: './profileTree.component.pug',
})
export class ProfileTreeComponent extends BaseComponent {
    profileGroups: PartialProfileGroup<ProfileGroup>[] = []
    rootGroups: PartialProfileGroup<ProfileGroup>[] = []

    filteredProfiles: PartialProfile<Profile>[] = []
    @Input() filter = ''
    @Input() @HostBinding('class.workspace-dock-right') dockRight = false
    openSessionsCollapsed = false

    private readonly openSessionAdapter: OpenSessionAdapter<BaseTabComponent> = {
        leaves: root => root instanceof SplitTabComponent ? root.getAllTabs() : [root],
        focusedLeaf: root => root instanceof SplitTabComponent ? root.getFocusedTab() : root,
        isSession: tab => {
            const profile = (tab as BaseTabComponent & { profile?: PartialProfile<Profile> }).profile
            return !!profile && typeof profile.type === 'string'
        },
        title: tab => tab.displayTitle || this.translate.instant('Session'),
    }


    panelMinWidth = profileTreeMinWidth
    panelMaxWidth = profileTreeMaxWidth
    panelInternalWidth: number = parseInt(window.localStorage.profileTreeWidth ?? '300')
    panelStartWidth = this.panelInternalWidth
    panelIsResizing = false
    panelStartX = 0
    private panelStartRight = false
    private treeGeneration = 0
    private filterGeneration = 0
    private searchLaunchPending = false
    private filteredQuery = ''
    private profileTreeDestroyed = false
    private closingOpenSession = false
    private readonly collapsedOpenRoots = new WeakSet<BaseTabComponent>()
    openRootDragTargetIndex: number|undefined
    private openRootDrag?: { pointerId: number, x: number, y: number, snapshot: OpenRootReorder<BaseTabComponent> }
    @HostBinding('class.open-root-dragging')
    get isDraggingOpenRoot (): boolean {
        return this.openRootDrag !== undefined
    }

    constructor (
        private app: AppService,
        private commands: CommandService,
        private hostApp: HostAppService,
        private platform: PlatformService,
        private config: ConfigService,
        private profilesService: ProfilesService,
        private translate: TranslateService,
        private ngbModal: NgbModal,
    ) {
        super()
    }

    async ngOnInit (): Promise<void> {
        this.subscribeUntilDestroyed(this.config.changed$, () => this.loadTreeItems())
        await this.loadTreeItems()
    }


    ngOnDestroy (): void {
        this.profileTreeDestroyed = true
        this.clearOpenRootDrag()
        super.ngOnDestroy()
    }

    get isWindowsProfileTree (): boolean {
        return this.hostApp.platform === Platform.Windows
    }

    get canQuickConnect (): boolean {
        return this.isWindowsProfileTree && !this.config.store.commandBlacklist.includes('core:profile-selector')
    }

    get canManageProfiles (): boolean {
        // The desktop settings plugin handles creating and editing profiles.
        return this.isWindowsProfileTree && typeof window['nodeRequire'] === 'function'
    }

    canCreateProfile (type: 'ssh'|'serial'): boolean {
        return this.canManageProfiles && this.config.enabledServices(this.profilesService.getProviders()).some(provider => provider.id === type)
    }

    async createProfile (type: 'ssh'|'serial', groupId = ''): Promise<void> {
        await createWorkspaceSession({
            config: this.config, profiles: this.profilesService, platform: this.platform, translate: this.translate,
            canCreate: protocol => !this.profileTreeDestroyed && this.canCreateProfile(protocol),
            showEditor: (draft, provider) => this.showProfileEditor(draft, provider),
        }, type, groupId)
    }

    async createProfileGroup (parentGroupId = ''): Promise<void> {
        if (!this.canManageProfiles || (parentGroupId && !this.profilesService.resolveProfileGroup(parentGroupId))) { return }
        await this.editProfileGroup({ id: 'new', name: '', icon: 'far fa-folder', parentGroupId: parentGroupId || undefined })
    }

    async openConnectionSelector (): Promise<void> {
        if (this.canQuickConnect) {
            await this.commands.run('core:profile-selector', {})
        }
    }

    async openProfileManager (): Promise<void> {
        if (this.canManageProfiles) {
            await openWorkspaceProfileManager(this.app, () => this.openConnectionSelector())
        }
    }

    private async loadTreeItems (): Promise<void> {
        if (this.profileTreeDestroyed) { return }
        const generation = ++this.treeGeneration
        this.resetSearchResults()
        try {
            let groups = await this.profilesService.getProfileGroups({ includeNonUserGroup: true, includeProfiles: true })
            if (this.profileTreeDestroyed || generation !== this.treeGeneration) { return }
            const profileGroupCollapsed = this.readProfileGroupCollapse()

            for (const group of groups) {
                if (group.profiles?.length) {
                    // remove template profiles
                    group.profiles = group.profiles.filter(x => !x.isTemplate)

                    // remove blocklisted profiles
                    group.profiles = group.profiles.filter(x => x.id && !this.config.store.profileBlacklist.includes(x.id))
                }
            }

            if (!this.config.store.terminal.showBuiltinProfiles) { groups = groups.filter(g => g.id !== 'built-in') }

            groups.sort((a, b) => a.name.localeCompare(b.name))
            groups.sort((a, b) => (a.id === 'built-in' || !a.editable ? 1 : 0) - (b.id === 'built-in' || !b.editable ? 1 : 0))
            groups.sort((a, b) => (a.id === 'ungrouped' ? 0 : 1) - (b.id === 'ungrouped' ? 0 : 1))
            this.profileGroups = groups.map(g => ProfileTreeComponent.intoPartialCollapsableProfileGroup(g, profileGroupCollapsed[g.id] === true))
            await this.onFilterChange()
        } catch (error) {
            if (!this.profileTreeDestroyed && generation === this.treeGeneration) {
                console.error('Error occurred while loading profiles:', error)
            }
        }
    }

    private async showProfileEditor (profile: PartialProfile<Profile>, provider: ProfileProvider<Profile>): Promise<PartialProfile<Profile>|null> {
        return showWorkspaceProfileEditor(this.ngbModal, profile, provider)
    }

    private async editProfile (profile: PartialProfile<Profile>): Promise<void> {
        const provider = this.profilesService.providerForProfile(profile)
        if (!provider) { throw new Error('Cannot edit a profile without a provider') }
        const result = await this.showProfileEditor(profile, provider)
        if (!result) { return }
        await this.profilesService.writeProfile(result)
        await this.config.save()
    }

    private async editProfileGroup (group: PartialProfileGroup<CollapsableProfileGroup>): Promise<void> {
        const { EditProfileGroupModalComponent } = window['nodeRequire']('tabby-settings')

        const modal = this.ngbModal.open(
            EditProfileGroupModalComponent,
            { size: 'lg' },
        )

        modal.componentInstance.group = deepClone(group)
        modal.componentInstance.providers = this.profilesService.getProviders()

        const result: PartialProfileGroup<ProfileGroup & { group: PartialProfileGroup<CollapsableProfileGroup>, provider?: ProfileProvider<Profile> }> | null = await modal.result.catch(() => null)
        if (!result) { return }
        if (!result.group) { return }

        if (result.provider) {
            return this.editProfileGroupDefaults(result.group, result.provider)
        }

        delete result.group.collapsed
        delete result.group.children
        await this.profilesService.writeProfileGroup(result.group)
        await this.config.save()
    }

    private async editProfileGroupDefaults (group: PartialProfileGroup<CollapsableProfileGroup>, provider: ProfileProvider<Profile>): Promise<void> {
        const { EditProfileModalComponent } = window['nodeRequire']('tabby-settings')

        const modal = this.ngbModal.open(
            EditProfileModalComponent,
            { size: 'lg' },
        )
        const model = group.defaults?.[provider.id] ?? {}
        model.type = provider.id
        modal.componentInstance.profile = Object.assign({}, model)
        modal.componentInstance.profileProvider = provider
        modal.componentInstance.defaultsMode = 'group'

        const result = await modal.result.catch(() => null)
        if (result) {
            // Fully replace the config
            for (const k in model) {
                // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
                delete model[k]
            }
            Object.assign(model, result)
            if (!group.defaults) {
                group.defaults = {}
            }
            group.defaults[provider.id] = model
        }
        return this.editProfileGroup(group)
    }

    private managedProfile (profile: PartialProfile<Profile>): PartialProfile<Profile>|undefined {
        if (!this.canManageProfiles || this.profileTreeDestroyed || !savedProfileKey(profile) ||
            (profile.type !== 'ssh' && profile.type !== 'serial') ||
            !this.config.enabledServices(this.profilesService.getProviders()).some(p => p.id === profile.type)) {
            return undefined
        }
        const current = this.profilesService.resolveEditableProfile(profile.id, profile.type)
        return current && !(this.config.store.profileBlacklist ?? []).includes(current.id) ? current : undefined
    }

    private moveFolderChoices (): SessionFolderChoice[] {
        return sessionFolderChoices(this.profilesService.getSyncProfileGroups())
    }

    private async duplicateSavedEndpoint (profile: PartialProfile<Profile>): Promise<void> {
        const current = this.managedProfile(profile)
        if (!current || (current.group && !this.profilesService.resolveProfileGroup(current.group))) { return }
        const provider = this.profilesService.providerForProfile(current)
        const draft = duplicateEndpointDraft(current, this.translate.instant('{name} copy', { name: current.name }))
        if (!provider || !draft) { return }
        const result = await this.showProfileEditor(draft, provider)
        const fresh = this.managedProfile(profile)
        if (!result || !fresh || (result.group && !this.profilesService.resolveProfileGroup(result.group))) { return }
        if ((result.group ?? '') !== (fresh.group ?? '') && !this.canMoveWithoutDefaults(fresh, result.group ?? '')) {
            await this.platform.showMessageBox({
                type: 'warning',
                message: this.translate.instant('Folder settings may change inherited connection options.'),
                detail: this.translate.instant('Keep the original folder or use the full profile editor to review group defaults.'),
                buttons: [this.translate.instant('OK')],
            })
            return
        }
        if (!result.name?.trim()) { result.name = draft.name }
        delete result.id
        result.type = current.type
        result.isBuiltin = false
        result.isTemplate = false
        await this.profilesService.newProfile(result)
        await this.config.save()
    }

    private canMoveWithoutDefaults (profile: PartialProfile<Profile>, target: string): boolean {
        const provider = this.profilesService.providerForProfile(profile)
        if (!provider || (profile.group && !this.profilesService.resolveProfileGroup(profile.group))) { return false }
        // Moving must not silently switch inherited authentication, endpoint,
        // scripts or other protocol settings. Review such cases via Edit.
        const noOverrides = (groupId: string): boolean => {
            const defaults = this.profilesService.getProviderProfileGroupDefaults(groupId, provider)
            return defaults !== null && typeof defaults === 'object' && !Array.isArray(defaults) && !Object.keys(defaults).length
        }
        return noOverrides(profile.group ?? '') && noOverrides(target)
    }

    private async moveSavedProfile (profile: PartialProfile<Profile>, target: SessionFolderChoice): Promise<void> {
        const current = this.managedProfile(profile)
        const originalGroup = current?.group ?? ''
        if (!current || originalGroup === target.id || target.ambiguous) { return }
        const targetIsCurrent = (): boolean => !target.id || this.moveFolderChoices().some(x => x.id === target.id && x.path === target.path && !x.ambiguous)
        if (!targetIsCurrent()) { return }
        if (!this.canMoveWithoutDefaults(current, target.id)) {
            await this.platform.showMessageBox({
                type: 'warning',
                message: this.translate.instant('Folder settings may change inherited connection options.'),
                detail: this.translate.instant('Use Edit profile to review the connection settings before changing folders.'),
                buttons: [this.translate.instant('OK')],
            })
            return
        }
        const result = await this.platform.showMessageBox({
            type: 'warning',
            message: this.translate.instant('Move "{name}"?', { name: current.name }),
            detail: target.path,
            buttons: [this.translate.instant('Move'), this.translate.instant('Cancel')],
            defaultId: 1,
            cancelId: 1,
        })
        const fresh = this.managedProfile(profile)
        if (result.response !== 0 || !fresh || (fresh.group ?? '') !== originalGroup ||
            !targetIsCurrent() || !this.canMoveWithoutDefaults(fresh, target.id)) { return }
        // One saved metadata field only, never materialize or rewrite options.
        // The live pane is not closed or reconnected.
        fresh.group = target.id
        await this.config.save()
    }

    private async hideSavedProfile (profile: PartialProfile<Profile>): Promise<void> {
        const current = this.managedProfile(profile)
        if (!current) { return }
        const result = await this.platform.showMessageBox({
            type: 'warning',
            message: this.translate.instant('Hide "{name}"?', { name: current.name }),
            detail: this.translate.instant('The session is kept. Use Manage profiles to show it again.'),
            buttons: [this.translate.instant('Hide'), this.translate.instant('Keep')],
            defaultId: 1,
            cancelId: 1,
        })
        const fresh = this.managedProfile(profile)
        if (result.response !== 0 || !fresh) { return }
        this.profilesService.setProfileHidden(fresh.id!, true)
        await this.config.save()
    }

    async profileContextMenu (profile: PartialProfile<Profile>, event: MouseEvent): Promise<void> {
        event.preventDefault()

        const menu: MenuItemOptions[] = [
            {
                type: 'normal',
                label: this.translate.instant('Run'),
                click: () => this.launchProfile(profile),
            },
            {
                type: 'normal',
                label: this.translate.instant('Edit profile'),
                click: () => this.editProfile(profile),
                enabled: !(profile.isBuiltin || profile.isTemplate),
            },
        ]
        const current = this.managedProfile(profile)
        if (current) {
            const folders: SessionFolderChoice[] = [
                { id: '', path: this.translate.instant('Ungrouped'), ambiguous: false },
                ...this.moveFolderChoices(),
            ]
            const destinations = folders.filter(folder => folder.id !== (current.group ?? ''))
            menu.push(
                { type: 'separator' },
                {
                    type: 'normal',
                    label: this.translate.instant('Duplicate endpoint (review settings)...'),
                    click: () => { void this.duplicateSavedEndpoint(profile) },
                },
                {
                    type: 'submenu',
                    label: this.translate.instant('Move to folder'),
                    enabled: destinations.some(folder => !folder.ambiguous),
                    submenu: destinations.map(folder => ({
                        type: 'normal' as const,
                        // A real folder called "Ungrouped" must not resemble
                        // the special no-folder destination.
                        label: folder.id ? this.translate.instant('Folder: {path}', { path: folder.path }) : folder.path,
                        enabled: !folder.ambiguous,
                        click: () => { void this.moveSavedProfile(profile, folder) },
                    })),
                },
                {
                    type: 'normal',
                    label: this.translate.instant('Hide profile...'),
                    click: () => { void this.hideSavedProfile(profile) },
                },
                {
                    type: 'normal',
                    label: this.translate.instant('Manage profiles'),
                    click: () => { void this.openProfileManager() },
                },
            )
        }
        this.platform.popupContextMenu(menu)
    }

    async groupContextMenu (group: PartialProfileGroup<CollapsableProfileGroup>, event: MouseEvent): Promise<void> {
        event.preventDefault()
        const realGroup = group.editable && !!this.profilesService.resolveProfileGroup(group.id)
        this.platform.popupContextMenu([
            ...(realGroup && this.canCreateProfile('ssh') ? [{
                type: 'normal' as const, label: this.translate.instant('New SSH session'),
                click: () => this.createProfile('ssh', group.id),
            }] : []),
            ...(realGroup && this.canCreateProfile('serial') ? [{
                type: 'normal' as const, label: this.translate.instant('New serial session'),
                click: () => this.createProfile('serial', group.id),
            }] : []),
            ...(realGroup && this.canManageProfiles ? [{
                type: 'normal' as const, label: this.translate.instant('New session folder'),
                click: () => this.createProfileGroup(group.id),
            }, { type: 'separator' as const }] : []),
            {
                type: 'normal',
                label: group.collapsed ? this.translate.instant('Expand group') : this.translate.instant('Collapse group'),
                click: () => this.toggleGroupCollapse(group),
            },
            {
                type: 'normal',
                label: this.translate.instant('Open all in group'),
                click: () => this.profilesService.launchProfiles(this.getGroupProfiles(group)),
                enabled: this.getGroupProfiles(group).some(x => !x.isBuiltin),
            },
            {
                type: 'normal',
                label: this.translate.instant('Edit group'),
                click: () => this.editProfileGroup(group),
                enabled: group.editable,
            },
        ])
    }

    private getGroupProfiles (group: PartialProfileGroup<CollapsableProfileGroup>): PartialProfile<Profile>[] {
        return [
            ...(group.profiles ?? []),
            ...(group.children ?? []).flatMap(child => this.getGroupProfiles(child)),
        ]
    }

    canRevealSavedProfile (profile: PartialProfile<Profile>): boolean {
        return !this.filter.trim() && !!this.managedProfile(profile)
    }

    revealSavedProfile (profile: PartialProfile<Profile>, isCurrent: () => boolean): void {
        if (!this.canRevealSavedProfile(profile) || !isCurrent()) { return }
        const key = savedProfileKey(profile)
        if (!key) { return }
        const visited = new Set<PartialProfileGroup<CollapsableProfileGroup>>()
        const find = (groups: PartialProfileGroup<CollapsableProfileGroup>[]): PartialProfileGroup<CollapsableProfileGroup>[]|undefined => {
            for (const group of groups) {
                if (visited.has(group)) { continue }
                visited.add(group)
                if (group.profiles?.some(candidate => savedProfileKey(candidate) === key)) { return [group] }
                const children = find(group.children ?? [])
                if (children) { return [group, ...children] }
            }
            return undefined
        }
        const path = find(this.rootGroups as PartialProfileGroup<CollapsableProfileGroup>[])
        if (!path) { return }
        // Explicit reveal opens only the exact ancestry for this view. No
        // profile save, stored UI preference change, focus change or launch.
        for (const group of path) { group.collapsed = false }
        const generation = this.treeGeneration
        requestAnimationFrame(() => {
            if (!isCurrent() || generation !== this.treeGeneration || !this.canRevealSavedProfile(profile)) { return }
            const tree = document.querySelector('profile-tree .profile-tree')
            const row = Array.from(tree?.querySelectorAll<HTMLElement>('.profile-row[data-saved-profile-id]') ?? [])
                .find(candidate => candidate.dataset.savedProfileId === profile.id && candidate.dataset.savedProfileType === profile.type)
            if (row?.getClientRects().length) { row.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }
        })
    }

    get canFindOpenSessions (): boolean {
        return this.isWindowsProfileTree && !this.config.store.commandBlacklist.includes('core:find-open-sessions')
    }

    async findOpenSessions (): Promise<void> {
        if (this.canFindOpenSessions && !this.profileTreeDestroyed) {
            await this.commands.run('core:find-open-sessions', {})
        }
    }

    get openSessions (): OpenSessionEntry<BaseTabComponent>[] {
        // Read the existing app/split state on demand, including title and pane-focus changes.
        return this.isWindowsProfileTree && !this.profileTreeDestroyed
            ? getOpenSessions(this.app.tabs, this.app.activeTab, this.openSessionAdapter)
            : []
    }

    get openSessionGroups (): OpenSessionGroup<BaseTabComponent>[] {
        return groupOpenSessions(this.openSessions)
    }

    trackOpenSessionGroup (_index: number, group: OpenSessionGroup<BaseTabComponent>): BaseTabComponent {
        return group.root
    }

    openSessionRootIndex (root: BaseTabComponent): number {
        return this.app.tabs.indexOf(root)
    }

    isOpenRootCollapsed (root: BaseTabComponent): boolean {
        return this.collapsedOpenRoots.has(root)
    }

    toggleOpenRootCollapsed (group: OpenSessionGroup<BaseTabComponent>): void {
        if (this.profileTreeDestroyed || !this.openSessionGroups.some(current => current.root === group.root &&
            current.entries[0].tab !== current.root)) { return }
        if (this.collapsedOpenRoots.has(group.root)) { this.collapsedOpenRoots.delete(group.root) }
        else { this.collapsedOpenRoots.add(group.root) }
    }

    startOpenRootDrag (group: OpenSessionGroup<BaseTabComponent>, event: PointerEvent): void {
        if (!this.isWindowsProfileTree || this.profileTreeDestroyed || this.openRootDrag ||
            event.button !== 0 || !event.isPrimary || group.root.parent) { return }
        const snapshot = beginOpenRootReorder(this.app.tabs, group.root, root => !!root.pinned)
        const handle = event.currentTarget as HTMLElement
        if (!snapshot || !handle) { return }
        event.preventDefault()
        event.stopPropagation()
        // Pointer capture, not HTML drag-and-drop: no transferable text or tab adoption.
        try { handle.setPointerCapture(event.pointerId) } catch { return }
        this.openRootDragTargetIndex = undefined
        this.openRootDrag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, snapshot }
    }

    private resolveOpenRootDragTarget (snapshot: OpenRootReorder<BaseTabComponent>, event: PointerEvent): number|undefined {
        const handle = event.currentTarget as HTMLElement
        const sidebar = handle?.closest('profile-tree')
        const target = handle?.ownerDocument.elementFromPoint(event.clientX, event.clientY)?.closest('.open-session-group')
        if (!sidebar || !target || !sidebar.contains(target)) { return undefined }
        const index = target.getAttribute('data-open-session-root-index')
        if (index === null || !/^[0-9]+$/.test(index)) { return undefined }
        return resolveOpenRootReorder(snapshot, this.app.tabs, Number(index), root => !!root.pinned)
    }

    updateOpenRootDrag (event: PointerEvent): void {
        const drag = this.openRootDrag
        if (!drag || drag.pointerId !== event.pointerId) { return }
        event.preventDefault()
        event.stopPropagation()
        this.openRootDragTargetIndex = Math.hypot(event.clientX - drag.x, event.clientY - drag.y) >= 6
            ? this.resolveOpenRootDragTarget(drag.snapshot, event)
            : undefined
    }

    private clearOpenRootDrag (): void {
        this.openRootDrag = undefined
        this.openRootDragTargetIndex = undefined
    }

    finishOpenRootDrag (event: PointerEvent): void {
        const drag = this.openRootDrag
        if (!drag || drag.pointerId !== event.pointerId) { return }
        this.clearOpenRootDrag()
        event.preventDefault()
        event.stopPropagation()
        if (this.profileTreeDestroyed || !this.isWindowsProfileTree || drag.snapshot.source.parent ||
            Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) { return }
        const to = this.resolveOpenRootDragTarget(drag.snapshot, event)
        if (to !== undefined) { this.app.moveTabToIndex(drag.snapshot.source, to) }
    }

    @HostListener('window:blur')
    cancelOpenRootDragOnBlur (): void {
        this.clearOpenRootDrag()
    }

    cancelOpenRootDrag (event: PointerEvent): void {
        if (this.openRootDrag?.pointerId === event.pointerId) { this.clearOpenRootDrag() }
    }

    get profileSessionIndex (): Map<string, OpenProfileSummary<BaseTabComponent>> {
        return indexOpenProfiles(this.openSessions, tab =>
            savedProfileKey((tab as BaseTabComponent & { profile?: PartialProfile<Profile> }).profile))
    }

    profileSessionSummary (profile: PartialProfile<Profile>, index: Map<string, OpenProfileSummary<BaseTabComponent>>): OpenProfileSummary<BaseTabComponent>|undefined {
        const key = savedProfileKey(profile)
        return key === undefined ? undefined : index.get(key)
    }

    focusOpenProfileSession (profile: PartialProfile<Profile>, presented: OpenProfileSummary<BaseTabComponent>): void {
        if (!this.isWindowsProfileTree || this.profileTreeDestroyed) { return }
        const current = this.profileSessionSummary(profile, this.profileSessionIndex)
        const entry = nextOpenProfilePane(presented, current)
        if (entry) { this.activateOpenSession(entry) }
    }

    trackOpenSession (_index: number, entry: OpenSessionEntry<BaseTabComponent>): BaseTabComponent {
        return entry.tab
    }

    activateOpenSession (entry: OpenSessionEntry<BaseTabComponent>): void {
        if (!this.isWindowsProfileTree || this.profileTreeDestroyed) {
            return
        }
        selectOpenSession(() => this.app.tabs, entry.tab, this.openSessionAdapter,
            root => this.app.selectTab(root),
            (root, leaf) => {
                if (root instanceof SplitTabComponent) { root.focus(leaf) }
            })
    }

    private currentOpenSession (entry: OpenSessionEntry<BaseTabComponent>): OpenSessionEntry<BaseTabComponent>|undefined {
        // Resolve both identities, never a displayed title, ordinal or active tab.
        // A pane moved or closed after opening the native menu is stale.
        return this.openSessions.find(current => current.tab === entry.tab && current.root === entry.root)
    }

    openSessionContextMenu (entry: OpenSessionEntry<BaseTabComponent>, event: MouseEvent): void {
        event.preventDefault()
        event.stopPropagation()
        const current = this.currentOpenSession(entry)
        if (!current) { return }
        const visibleSavedProfile = (): PartialProfile<Profile>|undefined => {
            const live = this.currentOpenSession(entry)
            const profile = (live?.tab as (BaseTabComponent & { profile?: PartialProfile<Profile> })|undefined)?.profile
            return profile && this.canRevealSavedProfile(profile) ? profile : undefined
        }
        const profileKey = savedProfileKey(visibleSavedProfile())
        this.platform.popupContextMenu([
            {
                type: 'normal',
                label: this.translate.instant('Focus session'),
                click: () => {
                    const fresh = this.currentOpenSession(entry)
                    if (fresh) { this.activateOpenSession(fresh) }
                },
            },
            {
                type: 'normal',
                label: this.translate.instant('Rename session...'),
                enabled: !this.config.store.commandBlacklist.includes(current.tab === current.root ? 'core:rename-tab' : 'core:rename-pane'),
                click: () => {
                    const fresh = this.currentOpenSession(entry)
                    const allowed = () => !!this.currentOpenSession(entry) &&
                        !this.config.store.commandBlacklist.includes(entry.tab === entry.root ? 'core:rename-tab' : 'core:rename-pane')
                    if (fresh && allowed()) { this.app.renameTab(fresh.tab, allowed) }
                },
            },
            {
                type: 'normal',
                label: this.translate.instant('Close session...'),
                enabled: !current.tab.effectivelyPinned && !this.closingOpenSession,
                click: () => { void this.closeOpenSession(entry) },
            },
            {
                type: 'normal',
                label: this.translate.instant('Locate saved session'),
                enabled: profileKey !== undefined,
                click: () => {
                    const fresh = visibleSavedProfile()
                    if (fresh && profileKey !== undefined && savedProfileKey(fresh) === profileKey) {
                        this.revealSavedProfile(fresh, () => savedProfileKey(visibleSavedProfile()) === profileKey)
                    }
                },
            },
        ], event)
    }

    private async closeOpenSession (entry: OpenSessionEntry<BaseTabComponent>): Promise<void> {
        const current = this.currentOpenSession(entry)
        if (this.closingOpenSession || !current || current.tab.effectivelyPinned) { return }
        this.closingOpenSession = true
        try {
            const title = current.duplicateCount > 1
                ? current.title + ' (' + current.ordinal + '/' + current.duplicateCount + ')'
                : current.title
            const decision = await this.platform.showMessageBox({
                type: 'warning',
                message: this.translate.instant('Close "{title}"?', { title }),
                detail: this.translate.instant('Only this opened session will close. Other panes and saved profiles remain.'),
                buttons: [this.translate.instant('Close'), this.translate.instant('Cancel')],
                defaultId: 1,
                cancelId: 1,
            })
            const fresh = this.currentOpenSession(entry)
            if (decision.response !== 0 || !fresh || fresh.tab.effectivelyPinned) { return }
            // Use the exact leaf; preserve the application's canClose, recovery
            // and asynchronous recording drain checks. Do not close its root.
            await this.app.closeTab(fresh.tab, true)
        } finally {
            this.closingOpenSession = false
        }
    }

    async launchProfile<P extends Profile> (profile: PartialProfile<P>): Promise<any> {
        return this.profilesService.launchProfile(profile)
    }

    private resetSearchResults (): number {
        const generation = ++this.filterGeneration
        this.filteredProfiles = []
        this.filteredQuery = ''
        // Invalidate on both query and configuration changes, before any
        // provider enumeration can leave old targets clickable.
        if (this.filter.trim()) {
            this.rootGroups = [{
                id: 'search', editable: false, name: this.translate.instant('Filter results'),
                icon: 'fas fa-magnifying-glass', profiles: [],
            }]
        }
        return generation
    }

    async onFilterChange (): Promise<void> {
        if (this.profileTreeDestroyed) { return }
        const generation = this.resetSearchResults()
        try {
            const q = this.filter.trim().toLowerCase()

            if (q.length === 0) {
                this.rootGroups = this.profilesService.buildGroupTree(this.profileGroups)
                return
            }
            const profiles = await this.profilesService.getProfiles({
                includeBuiltin: this.config.store.terminal.showBuiltinProfiles,
                clone: true,
            })

            if (this.profileTreeDestroyed || generation !== this.filterGeneration) { return }
            const indexed = profiles.filter(p => !p.isTemplate && p.id && !this.config.store.profileBlacklist.includes(p.id))
                .map(profile => {
                    let endpoint = ''
                    if (profile.type === 'ssh' || profile.type === 'serial') {
                        try {
                            endpoint = profileTreeEndpoint(profile.type, this.profilesService.getConfigProxyForProfile(profile).options)
                        } catch { /* Keep the named profile searchable even if its endpoint is malformed. */ }
                    }
                    return {
                        profile,
                        name: profile.name,
                        endpoint,
                        groupPath: this.profilesService.resolveProfileGroupPath(profile.group ?? '').join(' / '),
                    }
                })
            const matches = new FuzzySearch(indexed, ['name', 'endpoint', 'groupPath'], { sort: false }).search(q)
                .map(item => item.profile)
            this.filteredProfiles = matches
            this.filteredQuery = q

            this.rootGroups = [
                {
                    id: 'search',
                    editable: false,
                    name: this.translate.instant('Filter results'),
                    icon: 'fas fa-magnifying-glass',
                    profiles: matches,
                },
            ]
        } catch (error) {
            if (!this.profileTreeDestroyed && generation === this.filterGeneration) {
                console.error('Error occurred during search:', error)
            }
        }
    }

    async openUniqueSearchResult (event: KeyboardEvent): Promise<void> {
        const target = event.currentTarget as HTMLInputElement|null
        if (event.isComposing || event.repeat || !target || target !== document.activeElement || target.value !== this.filter) { return }
        event.preventDefault()
        event.stopPropagation()
        if (this.profileTreeDestroyed || !this.filter.trim() || this.filteredQuery !== this.filter.trim().toLowerCase() ||
            this.filteredProfiles.length !== 1 || this.searchLaunchPending) { return }
        // The array is cleared before each asynchronous search. Only the most
        // recent completed single match is eligible for the explicit Enter.
        this.searchLaunchPending = true
        try {
            await this.launchProfile(this.filteredProfiles[0])
        } finally {
            this.searchLaunchPending = false
        }
    }

    clearSessionSearch (event: KeyboardEvent): void {
        if (event.isComposing || event.currentTarget !== document.activeElement || !this.filter) { return }
        event.preventDefault()
        event.stopPropagation()
        this.filter = ''
        void this.onFilterChange()
    }

    // Keyboard navigation is deliberately scoped to the focused tree row;
    // search input, terminals and the Open sessions list keep their own keys.
    navigateTree (event: KeyboardEvent, group?: PartialProfileGroup<CollapsableProfileGroup>): void {
        const row = event.currentTarget as HTMLElement|null
        if (!this.isWindowsProfileTree || this.profileTreeDestroyed || event.defaultPrevented ||
            event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
            !row || row !== document.activeElement ||
            !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) { return }
        const container = row.closest('.profile-tree-container')
        if (!container) { return }
        const rows = Array.from(container.querySelectorAll<HTMLElement>('a.tree-item[data-tree-depth]'))
        const index = rows.indexOf(row)
        if (index === -1) { return }
        const depth = Number(row.dataset.treeDepth)
        const depthOf = (item: HTMLElement): number => Number(item.dataset.treeDepth)
        event.preventDefault()
        event.stopPropagation()
        // Suppress matching keyup, too: global hotkeys must not consume a
        // keyboard operation on the tree. Only keydown moves the focus.
        if (event.type !== 'keydown') { return }

        let next: HTMLElement|undefined
        switch (event.key) {
            case 'ArrowUp': next = rows[index - 1]; break
            case 'ArrowDown': next = rows[index + 1]; break
            case 'Home': next = rows[0]; break
            case 'End': next = rows[rows.length - 1]; break
            case 'ArrowRight':
                if (group?.collapsed) {
                    this.toggleGroupCollapse(group)
                } else if (group && rows[index + 1] && depthOf(rows[index + 1]) === depth + 1) {
                    next = rows[index + 1]
                }
                break
            case 'ArrowLeft':
                if (group && !group.collapsed) {
                    this.toggleGroupCollapse(group)
                } else {
                    for (let i = index - 1; i >= 0; i--) {
                        if (depthOf(rows[i]) < depth) {
                            next = rows[i]
                            break
                        }
                    }
                }
                break
        }
        // No synthetic click, connection or config operation on focus moves.
        next?.focus()
    }

    ////// RESIZING //////
    startResize (event: MouseEvent): void {
        this.panelIsResizing = true
        this.panelStartX = event.clientX
        this.panelStartRight = this.dockRight
        this.panelStartWidth = this.panelWidth
        event.preventDefault()
    }

    @HostListener('document:mousemove', ['$event'])
    onMouseMove (event: MouseEvent): void {
        if (!this.panelIsResizing) { return }
        if (this.panelStartRight !== this.dockRight) {
            this.stopResize()
            return
        }
        const delta = (event.clientX - this.panelStartX) * (this.dockRight ? -1 : 1)
        const preferred = this.panelStartWidth + delta
        const width = this.isWindowsProfileTree
            ? windowsProfileTreeWidth(preferred, window.innerWidth)
            : Math.min(Math.max(this.panelMinWidth, preferred), this.panelMaxWidth)
        this.panelWidth = width
        window.localStorage.profileTreeWidth = width
    }

    @HostListener('document:mouseup')
    stopResize (): boolean {
        this.panelIsResizing = false
        return true
    }

    @HostBinding('style.width.px')
    get panelWidth (): number {
        // A temporary small viewport must not overwrite the persisted width.
        return this.isWindowsProfileTree
            ? windowsProfileTreeWidth(this.panelInternalWidth, window.innerWidth)
            : this.panelInternalWidth
    }

    set panelWidth (value: number) {
        this.panelInternalWidth = value
    }

    ////// GROUP COLLAPSING //////
    toggleGroupCollapse (group: PartialProfileGroup<CollapsableProfileGroup>): void {
        group.collapsed = !group.collapsed
        this.saveProfileGroupCollapse(group)
    }

    private readProfileGroupCollapse (): Record<string, boolean> {
        const result: Record<string, boolean> = Object.create(null)
        try {
            const stored = JSON.parse(window.localStorage.profileGroupCollapsed ?? '{}')
            if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
                for (const [id, collapsed] of Object.entries(stored)) {
                    if (typeof collapsed === 'boolean') { result[id] = collapsed }
                }
            }
        } catch { /* Corrupted local UI preferences must not hide all sessions. */ }
        return result
    }

    private saveProfileGroupCollapse (group: PartialProfileGroup<CollapsableProfileGroup>): void {
        const profileGroupCollapsed = this.readProfileGroupCollapse()
        profileGroupCollapsed[group.id] = group.collapsed === true
        this.persistProfileGroupCollapse(profileGroupCollapsed)
    }

    private persistProfileGroupCollapse (collapsed: Record<string, boolean>): void {
        try {
            window.localStorage.profileGroupCollapsed = JSON.stringify(collapsed)
        } catch { /* UI remains usable even when storage is unavailable. */ }
    }

    get canChangeAllGroups (): boolean {
        return this.isWindowsProfileTree && !this.profileTreeDestroyed &&
            !this.filter.trim() && this.profileGroups.length > 0
    }

    setAllGroupsCollapsed (collapsed: boolean): void {
        if (!this.canChangeAllGroups) { return }
        const stored = this.readProfileGroupCollapse()
        // buildGroupTree uses the very same group objects, including hidden
        // descendants. Do not mutate Open sessions, search rows or profiles.
        for (const group of this.profileGroups as PartialProfileGroup<CollapsableProfileGroup>[]) {
            group.collapsed = collapsed
            stored[group.id] = collapsed
        }
        this.persistProfileGroupCollapse(stored)
    }

    private static intoPartialCollapsableProfileGroup (group: PartialProfileGroup<ProfileGroup>, collapsed: boolean): PartialProfileGroup<CollapsableProfileGroup> {
        const collapsableGroup = {
            ...group,
            collapsed,
        }
        return collapsableGroup
    }

}
