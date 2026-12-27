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
import { ProfileProvider } from '../api/index'
import { PartialProfileGroup, ProfileGroup, PartialProfile, Profile } from '../index'
import { BaseComponent } from './base.component'
import { BaseTabComponent } from './baseTab.component'
import { SplitTabComponent } from './splitTab.component'
import { getOpenSessions, OpenSessionAdapter, OpenSessionEntry, selectOpenSession } from './profileTreeOpenSessions'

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
    private treeGeneration = 0
    private filterGeneration = 0
    private profileTreeDestroyed = false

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

    async openConnectionSelector (): Promise<void> {
        if (this.canQuickConnect) {
            await this.commands.run('core:profile-selector', {})
        }
    }

    async openProfileManager (): Promise<void> {
        if (!this.canManageProfiles) {
            return
        }
        try {
            const { SettingsTabComponent } = window['nodeRequire']('tabby-settings')
            this.app.openNewTabRaw({
                type: SettingsTabComponent,
                inputs: { activeTab: 'profiles' },
            })
        } catch {
            // The selector remains usable when the settings plugin is unavailable.
            await this.openConnectionSelector()
        }
    }

    private async loadTreeItems (): Promise<void> {
        if (this.profileTreeDestroyed) { return }
        const generation = ++this.treeGeneration
        try {
            let groups = await this.profilesService.getProfileGroups({ includeNonUserGroup: true, includeProfiles: true })
            if (this.profileTreeDestroyed || generation !== this.treeGeneration) { return }
            const profileGroupCollapsed = JSON.parse(window.localStorage.profileGroupCollapsed ?? '{}')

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
            this.profileGroups = groups.map(g => ProfileTreeComponent.intoPartialCollapsableProfileGroup(g, profileGroupCollapsed[g.id] ?? false))
            await this.onFilterChange()
        } catch (error) {
            if (!this.profileTreeDestroyed && generation === this.treeGeneration) {
                console.error('Error occurred while loading profiles:', error)
            }
        }
    }

    private async editProfile (profile: PartialProfile<Profile>): Promise<void> {
        const { EditProfileModalComponent } = window['nodeRequire']('tabby-settings')
        const modal = this.ngbModal.open(
            EditProfileModalComponent,
            { size: 'lg' },
        )

        const provider = this.profilesService.providerForProfile(profile)
        if (!provider) { throw new Error('Cannot edit a profile without a provider') }

        modal.componentInstance.partialProfile = deepClone({ ...profile })
        modal.componentInstance.profileProvider = provider

        const result = await modal.result.catch(() => null)
        if (!result) { return }

        result.type = provider.id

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

    async profileContextMenu (profile: PartialProfile<Profile>, event: MouseEvent): Promise<void> {
        event.preventDefault()

        this.platform.popupContextMenu([
            {
                type: 'normal',
                label: this.translate.instant('Run'),
                click: () => this.launchProfile(profile),
            },
            {
                type: 'normal',
                label: this.translate.instant('Edit profile'),
                click: () => this.editProfile(profile),
                enabled: !(profile.isBuiltin ?? profile.isTemplate),
            },
        ])
    }

    async groupContextMenu (group: PartialProfileGroup<CollapsableProfileGroup>, event: MouseEvent): Promise<void> {
        event.preventDefault()
        this.platform.popupContextMenu([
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

    get openSessions (): OpenSessionEntry<BaseTabComponent>[] {
        // Read the existing app/split state on demand, including title and pane-focus changes.
        return this.isWindowsProfileTree && !this.profileTreeDestroyed
            ? getOpenSessions(this.app.tabs, this.app.activeTab, this.openSessionAdapter)
            : []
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

    async launchProfile<P extends Profile> (profile: PartialProfile<P>): Promise<any> {
        return this.profilesService.launchProfile(profile)
    }

    async onFilterChange (): Promise<void> {
        if (this.profileTreeDestroyed) { return }
        const generation = ++this.filterGeneration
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
            const matches = new FuzzySearch(
                profiles.filter(p => !p.isTemplate && p.id && !this.config.store.profileBlacklist.includes(p.id)),
                ['name', 'description'],
                { sort: false },
            ).search(q)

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

    ////// RESIZING //////
    startResize (event: MouseEvent): void {
        this.panelIsResizing = true
        this.panelStartX = event.clientX
        this.panelStartWidth = this.panelWidth
        event.preventDefault()
    }

    @HostListener('document:mousemove', ['$event'])
    onMouseMove (event: MouseEvent): void {
        if (!this.panelIsResizing) { return }
        const delta = event.clientX - this.panelStartX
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

    private saveProfileGroupCollapse (group: PartialProfileGroup<CollapsableProfileGroup>): void {
        const profileGroupCollapsed = JSON.parse(window.localStorage.profileGroupCollapsed ?? '{}')
        profileGroupCollapsed[group.id] = group.collapsed
        window.localStorage.profileGroupCollapsed = JSON.stringify(profileGroupCollapsed)
    }

    private static intoPartialCollapsableProfileGroup (group: PartialProfileGroup<ProfileGroup>, collapsed: boolean): PartialProfileGroup<CollapsableProfileGroup> {
        const collapsableGroup = {
            ...group,
            collapsed,
        }
        return collapsableGroup
    }

}
