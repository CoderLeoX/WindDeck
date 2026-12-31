/* eslint-disable @typescript-eslint/explicit-module-boundary-types */
import { Injectable } from '@angular/core'
import { TranslateService } from '@ngx-translate/core'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap'

import { HostAppService, Platform } from './api/hostApp'
import { HostWindowService } from './api/hostWindow'
import { ProfilesService } from './services/profiles.service'
import { AppService } from './services/app.service'
import { CommandProvider, Command, CommandLocation, CommandContext } from './api/commands'
import { SplitContainer, SplitDirection, SplitTabComponent } from './components/splitTab.component'
import { BaseTabComponent } from './components/baseTab.component'
import { SaveLayoutModalComponent, SaveLayoutSelection } from './components/saveLayoutModal.component'
import { TabsService } from './services/tabs.service'
import { SplitLayoutProfilesService } from './profiles'
import { TAB_COLORS } from './utils'
import { firstValueFrom, Subscription } from 'rxjs'
import { OpenSessionFinderModalComponent, openSessionFinderAdapter } from './components/openSessionFinderModal.component'
import { selectOpenSession } from './components/profileTreeOpenSessions'
import { HotkeysService } from './services/hotkeys.service'

/** @hidden */
@Injectable({ providedIn: 'root' })
export class CoreCommandProvider extends CommandProvider {
    private findingOpenSessions = false

    constructor (
        private hostApp: HostAppService,
        private profilesService: ProfilesService,
        private translate: TranslateService,
        private app: AppService,
        private splitLayoutProfilesService: SplitLayoutProfilesService,
        private ngbModal: NgbModal,
        private tabsService: TabsService,
        private hostWindow: HostWindowService,
        private hotkeys: HotkeysService,
    ) {
        super()
    }

    async switchTabProfile (tab: BaseTabComponent) {
        const profile = await this.profilesService.showProfileSelector().catch(() => null)
        if (!profile) {
            return
        }

        const params = await this.profilesService.newTabParametersForProfile(profile)
        if (!params) {
            return
        }

        await this.app.replaceTabAfterClose(tab, () => this.tabsService.create(params))
    }

    async showProfileSelector () {
        const profile = await this.profilesService.showProfileSelector().catch(() => null)
        if (profile) {
            this.profilesService.launchProfile(profile)
        }
    }

    async findOpenSessions (): Promise<void> {
        if (this.hostApp.platform !== Platform.Windows || this.findingOpenSessions) { return }
        this.findingOpenSessions = true
        // The focused modal buttons must not trigger global terminal
        // shortcuts. Keep this local to the modal's actual lifetime.
        this.hotkeys.clearCurrentKeystrokes()
        this.hotkeys.disable()
        try {
            const modal = this.ngbModal.open(OpenSessionFinderModalComponent, {
                keyboard: false, ariaLabelledBy: 'open-session-finder-title',
            })
            // Subscribe before result: a fast, unanimated modal may hide
            // synchronously. Focus the terminal only after dismissal animation.
            const hidden = firstValueFrom(modal.hidden).catch(() => undefined)
            const selected = await modal.result.catch(() => null) as BaseTabComponent|null
            await hidden
            // NgbModal's no-animation path restores the old focus with
            // setTimeout after emitting hidden; let that complete first.
            await new Promise<void>(resolve => setTimeout(resolve, 0))
            if (selected) {
                selectOpenSession(() => this.app.tabs, selected, openSessionFinderAdapter(this.translate),
                    root => this.app.selectTab(root),
                    (root, leaf) => {
                        if (root instanceof SplitTabComponent) { root.focus(leaf) }
                    })
            }
        } finally {
            this.hotkeys.clearCurrentKeystrokes()
            this.hotkeys.enable()
            this.findingOpenSessions = false
        }
    }

    private tabOrderCommands (tab: BaseTabComponent): Command[] {
        const roots = [...this.app.tabs]
        const index = roots.indexOf(tab)
        if (tab.parent || index < 0) { return [] }
        const bounds = this.app.getTabReorderBounds(tab)
        if (bounds.min >= bounds.max || index < bounds.min || index > bounds.max ||
            roots.slice(bounds.min, bounds.max + 1).some(root => root.pinned !== tab.pinned)) { return [] }
        const pins = roots.map(root => root.pinned)
        const title = tab.displayTitle
        const parent = 'core:tab-order'
        const action = (id: string, label: string, target: number): Command => ({
            id: parent + '-' + id,
            parent,
            label,
            locations: [CommandLocation.TabHeaderMenu],
            run: target === index ? undefined : async () => {
                // Menu may have been opened over an inactive tab. Never
                // substitute the active tab, or use a stale order/pin section.
                if (tab.parent || tab.displayTitle !== title || this.app.tabs.length !== roots.length ||
                    this.app.tabs.some((root, i) => root !== roots[i] || root.pinned !== pins[i])) { return }
                this.app.moveTabToIndex(tab, target)
            },
        })
        return [{
            id: parent,
            label: this.translate.instant('Move tab within pin section'),
            locations: [CommandLocation.TabHeaderMenu],
            group: 'core:common',
            weight: -1.35,
        },
        action('earlier', this.translate.instant('Move earlier'), Math.max(index - 1, bounds.min)),
        action('later', this.translate.instant('Move later'), Math.min(index + 1, bounds.max)),
        action('first', this.translate.instant('Move to first in section'), bounds.min),
        action('last', this.translate.instant('Move to last in section'), bounds.max)]
    }

    private layoutSaveGuard (tab: SplitTabComponent): () => boolean {
        const root = tab.root
        const leaves = tab.getAllTabs()
        const profileOf = (leaf: BaseTabComponent): unknown => (leaf as BaseTabComponent & {profile?: unknown}).profile
        const profiles = leaves.map(profileOf)
        const capture = (container: SplitContainer): (() => boolean) => {
            const children = [...container.children]
            const ratios = [...container.ratios]
            const orientation = container.orientation
            const nested = children.filter((child): child is SplitContainer => child instanceof SplitContainer).map(capture)
            return () => container.orientation === orientation &&
                container.children.length === children.length &&
                children.every((child, i) => container.children[i] === child) &&
                container.ratios.length === ratios.length &&
                ratios.every((ratio, i) => container.ratios[i] === ratio) &&
                nested.every(current => current())
        }
        const structure = capture(root)
        return () => leaves.length > 1 && !tab.parent && this.app.tabs.includes(tab) &&
            tab.root === root && structure() && leaves.every((leaf, i) => leaf.parent === tab && profileOf(leaf) === profiles[i])
    }

    private async saveSplitLayout (tab: SplitTabComponent, layoutCurrent: () => boolean): Promise<void> {
        if (!layoutCurrent()) { return }
        // Resolve actual group identities (the listing API returns clones).
        // Reject duplicate/cyclic paths, deleted, replaced or renamed folders
        // rather than silently writing to a new folder of the same ID/name.
        const groups = this.profilesService.getSyncProfileGroups()
        const counts = new Map<string, number>()
        for (const group of groups) { counts.set(group.id, (counts.get(group.id) ?? 0) + 1) }
        const folders = groups.flatMap(group => {
            if (!group.id || counts.get(group.id) !== 1) { return [] }
            const seen = new Set<string>()
            const chain: (() => boolean)[] = []
            const names: string[] = []
            let id: string|undefined = group.id
            while (id) {
                const ref = this.profilesService.resolveProfileGroup(id)
                if (!ref || seen.has(id) || counts.get(id) !== 1) { return [] }
                const {id: key, name, parentGroupId} = ref
                seen.add(key)
                names.unshift(name)
                chain.push(() => this.profilesService.resolveProfileGroup(key) === ref &&
                    ref.id === key && ref.name === name && ref.parentGroupId === parentGroupId)
                id = parentGroupId
            }
            return [{id: group.id, name: names.join(' / '), current: () => {
                const currentGroups = this.profilesService.getSyncProfileGroups()
                return [...seen].every(key => currentGroups.filter(item => item.id === key).length === 1) &&
                    chain.every(check => check())
            }}]
        })
        let dialog: SaveLayoutModalComponent|undefined
        const modal = this.ngbModal.open(SaveLayoutModalComponent, { keyboard: false, beforeDismiss: () => dialog?.canDismiss() ?? true })
        dialog = modal.componentInstance as SaveLayoutModalComponent
        dialog.folders = folders.map(({id, name}) => ({id, name}))
        const result: SaveLayoutSelection|null = await modal.result.catch(() => null)
        if (!result || typeof result.name !== 'string' || typeof result.group !== 'string') { return }
        const name = result.name.trim()
        if (!name || name.length > 128) { return }
        const selected = folders.find(folder => folder.id === result.group)
        const isCurrent = () => layoutCurrent() && (!result.group || !!selected?.current())
        if (!isCurrent()) { return }
        await this.splitLayoutProfilesService.createProfile(tab, name, result.group, isCurrent)
    }

    async provide (context: CommandContext): Promise<Command[]> {
        const commands: Command[] = [
            {
                id: 'core:profile-selector',
                locations: [CommandLocation.LeftToolbar, CommandLocation.StartPage],
                label: this.translate.instant('Profiles & connections'),
                weight: 12,
                icon: this.hostApp.platform === Platform.Web
                    ? require('./icons/plus.svg')
                    : require('./icons/profiles.svg'),
                run: async () => this.showProfileSelector(),
                hotkey: 'profile-selector',
            },
            ...(this.hostApp.platform === Platform.Windows ? [{
                id: 'core:find-open-sessions',
                label: this.translate.instant('Find open sessions'),
                locations: [],
                run: async () => this.findOpenSessions(),
            }] : []),
            {
                id: 'core:reopen-tab',
                label: this.translate.instant('Reopen last tab'),
                locations: [],
                hotkey: 'reopen-tab',
                run: async () => this.app.reopenLastTab(),
            },
            {
                id: 'core:toggle-fullscreen',
                label: this.translate.instant('Toggle fullscreen mode'),
                locations: [],
                hotkey: 'toggle-fullscreen',
                run: async () => this.hostWindow.toggleFullscreen(),
            },
            ...this.profilesService.getRecentProfiles().map((profile, index) => ({
                id: `core:recent-profile-${index}`,
                label: profile.name,
                locations: [CommandLocation.StartPage],
                icon: require('./icons/history.svg'),
                weight: 20,
                run: async () => {
                    const p = (await this.profilesService.getProfiles()).find(x => x.id === profile.id) ?? profile
                    this.profilesService.launchProfile(p)
                },
            })),
        ]

        if (context.tab) {
            const tab = context.tab

            if (!tab.parent) {
                commands.push({
                    id: `core:close-tab`,
                    label: this.translate.instant('Close tab'),
                    locations: [CommandLocation.TabHeaderMenu],
                    weight: 99,
                    group: 'core:close',
                    hotkey: 'close-tab',
                    run: tab.effectivelyPinned ? undefined : async () => {
                        await this.app.closeTab(tab, true)
                    },
                })
            }

            commands.push({
                id: `core:close`,
                label: this.translate.instant('Close'),
                locations: [CommandLocation.TabBodyMenu],
                weight: 99,
                group: 'core:close',
                run: tab.effectivelyPinned ? undefined : async () => {
                    await this.app.closeTab(tab, true)
                },
            })

            if (!context.tab.parent) {
                commands.push(...[{
                    id: 'core:close-other-tabs',
                    label: this.translate.instant('Close other tabs'),
                    locations: [CommandLocation.TabHeaderMenu],
                    weight: 99.1,
                    group: 'core:close',
                    run: async () => {
                        for (const t of this.app.tabs.filter(x => x !== tab)) {
                            await this.app.closeTab(t, true)
                        }
                    },
                },
                {
                    id: 'core:close-tabs-to-the-right',
                    label: this.translate.instant('Close tabs to the right'),
                    locations: [CommandLocation.TabHeaderMenu],
                    weight: 99.2,
                    group: 'core:close',
                    run: async () => {
                        for (const t of this.app.tabs.slice(this.app.tabs.indexOf(tab) + 1)) {
                            await this.app.closeTab(t, true)
                        }
                    },
                },
                {
                    id: 'core:close-tabs-to-the-left',
                    label: this.translate.instant('Close tabs to the left'),
                    locations: [CommandLocation.TabHeaderMenu],
                    weight: 99.3,
                    group: 'core:close',
                    run: async () => {
                        for (const t of this.app.tabs.slice(0, this.app.tabs.indexOf(tab))) {
                            await this.app.closeTab(t, true)
                        }
                    },
                }])
            }

            if (!tab.parent) {
                commands.push({
                    id: 'core:rename-tab',
                    label: this.translate.instant('Rename tab'),
                    locations: [CommandLocation.TabHeaderMenu],
                    group: 'core:common',
                    weight: -1.7,
                    hotkey: 'rename-tab',
                    run: async () => this.app.renameTab(tab),
                })
                commands.push({
                    id: 'core:duplicate-tab',
                    label: this.translate.instant('Duplicate tab'),
                    locations: [CommandLocation.TabHeaderMenu],
                    group: 'core:common',
                    weight: -1.6,
                    hotkey: 'duplicate-tab',
                    run: async () => this.app.duplicateTab(tab),
                })
                commands.push({
                    id: 'core:pin-tab',
                    label: this.translate.instant('Pin tab'),
                    locations: [CommandLocation.TabHeaderMenu],
                    group: 'core:common',
                    weight: -1.5,
                    checked: tab.pinned,
                    hotkey: 'pin-tab',
                    run: async () => this.app.toggleTabPinned(tab),
                })
            }

            if (!tab.parent) {
                commands.push(...this.tabOrderCommands(tab))
                // Act on the app's tab list, so only offered for the active top-level tab
                const tabActions: [string, string, () => any][] = [
                    ['restart-tab', this.translate.instant('Restart tab'), () => this.app.restartTab(tab)],
                    ['toggle-last-tab', this.translate.instant('Toggle last tab'), () => this.app.toggleLastTab()],
                    ['next-tab', this.translate.instant('Next tab'), () => this.app.nextTab()],
                    ['previous-tab', this.translate.instant('Previous tab'), () => this.app.previousTab()],
                    ['next-mru-tab', this.translate.instant('Next tab (MRU order)'), () => this.app.nextMRUTab()],
                    ['previous-mru-tab', this.translate.instant('Previous tab (MRU order)'), () => this.app.previousMRUTab()],
                    ['move-tab-left', this.translate.instant('Move tab to the left'), () => this.app.moveSelectedTabLeft()],
                    ['move-tab-right', this.translate.instant('Move tab to the right'), () => this.app.moveSelectedTabRight()],
                ]
                if (tab instanceof SplitTabComponent) {
                    tabActions.push(
                        ['explode-tab', this.translate.instant('Turn current tab\'s panes into separate tabs'), () => this.app.explodeTab(tab)],
                        ['combine-tabs', this.translate.instant('Combine all tabs into the current tab'), () => this.app.combineTabsInto(tab)],
                    )
                }
                for (const [hotkey, label, run] of tabActions) {
                    commands.push({ id: `core:${hotkey}`, label, locations: [], hotkey, run: async () => run() })
                }
            }
            if (!tab.parent) {
                commands.push({
                    id: 'core:tab-color',
                    label: this.translate.instant('Color'),
                    group: 'core:common',
                    locations: [CommandLocation.TabHeaderMenu],
                    weight: -1.4,
                })
                for (const color of TAB_COLORS) {
                    commands.push({
                        id: `core:tab-color-${color.name.toLowerCase()}`,
                        parent: 'core:tab-color',
                        label: this.translate.instant(color.name) ?? color.name,
                        fullLabel: this.translate.instant('Set tab color to {color}', { color: this.translate.instant(color.name) }),
                        checked: tab.color === color.value,
                        locations: [CommandLocation.TabHeaderMenu],
                        run: async () => {
                            tab.color = color.value
                        },
                    })
                }
            }

            if (tab.parent instanceof SplitTabComponent && tab.parent.getAllTabs().length > 1) {
                commands.push({
                    id: 'core:rename-pane',
                    label: this.translate.instant('Rename pane'),
                    group: 'core:pane-title',
                    locations: [CommandLocation.TabBodyMenu],
                    weight: -1.9,
                    run: async () => this.app.renameTab(tab),
                })
                commands.push({
                    id: 'core:show-pane-label',
                    label: this.translate.instant('Show pane label'),
                    group: 'core:pane-title',
                    locations: [CommandLocation.TabBodyMenu],
                    weight: -1.8,
                    checked: !!tab.customTitle && tab.customTitleVisible,
                    run: tab.customTitle ? async () => {
                        tab.setCustomTitleVisible(!tab.customTitleVisible)
                        this.app.emitTabsChanged()
                    } : undefined,
                })
            }

            if (tab.parent instanceof SplitTabComponent) {
                const directions: SplitDirection[] = ['r', 'b', 'l', 't']
                commands.push({
                    id: 'core:split',
                    label: this.translate.instant('Split'),
                    group: 'core:close',
                    weight: 99.5,
                    locations: [CommandLocation.TabBodyMenu, CommandLocation.TabHeaderMenu],
                })
                for (const dir of directions) {
                    commands.push({
                        id: `core:split-${dir}`,
                        label: {
                            r: this.translate.instant('Right'),
                            b: this.translate.instant('Down'),
                            l: this.translate.instant('Left'),
                            t: this.translate.instant('Up'),
                        }[dir],
                        fullLabel: {
                            r: this.translate.instant('Split to the right'),
                            b: this.translate.instant('Split to the down'),
                            l: this.translate.instant('Split to the left'),
                            t: this.translate.instant('Split to the up'),
                        }[dir],
                        locations: [CommandLocation.TabBodyMenu, CommandLocation.TabHeaderMenu],
                        parent: 'core:split',
                        hotkey: { r: 'split-right', b: 'split-bottom', l: 'split-left', t: 'split-top' }[dir],
                        run: async () => {
                            (tab.parent as SplitTabComponent).splitTab(tab, dir)
                        },
                    })
                }

                commands.push({
                    id: 'core:switch-profile',
                    label: this.translate.instant('Switch profile'),
                    group: 'core:profiles',
                    weight: 10.1,
                    // The hotkey works on any pane, the menu item needs something to tell apart
                    locations: tab.parent.getAllTabs().length > 1 ? [CommandLocation.TabBodyMenu, CommandLocation.TabHeaderMenu] : [],
                    hotkey: 'switch-profile',
                    run: async () => this.switchTabProfile(tab),
                })

                const split = tab.parent
                commands.push({
                    id: 'core:close-pane',
                    label: this.translate.instant('Close focused pane'),
                    locations: [],
                    hotkey: 'close-pane',
                    run: tab.effectivelyPinned ? undefined : async () => this.app.closeTab(tab, true),
                })
                if (split.getAllTabs().length > 1) {
                    const paneActions: [string, string, () => void][] = [
                        ['pane-maximize', this.translate.instant('Maximize the active pane'), () => split.maximize(split.getMaximizedTab() ? null : tab)],
                        ['pane-nav-up', this.translate.instant('Focus the pane above'), () => split.navigate('t')],
                        ['pane-nav-down', this.translate.instant('Focus the pane below'), () => split.navigate('b')],
                        ['pane-nav-left', this.translate.instant('Focus the pane on the left'), () => split.navigate('l')],
                        ['pane-nav-right', this.translate.instant('Focus the pane on the right'), () => split.navigate('r')],
                        ['pane-nav-previous', this.translate.instant('Focus previous pane'), () => split.navigateLinear(-1)],
                        ['pane-nav-next', this.translate.instant('Focus next pane'), () => split.navigateLinear(1)],
                        ['pane-increase-vertical', this.translate.instant('Increase vertical split size'), () => split.resizePane('v')],
                        ['pane-decrease-vertical', this.translate.instant('Decrease vertical split size'), () => split.resizePane('dv')],
                        ['pane-increase-horizontal', this.translate.instant('Increase horizontal split size'), () => split.resizePane('h')],
                        ['pane-decrease-horizontal', this.translate.instant('Decrease horizontal split size'), () => split.resizePane('dh')],
                    ]
                    for (const [hotkey, label, run] of paneActions) {
                        commands.push({ id: `core:${hotkey}`, label, locations: [], hotkey, run: async () => run() })
                    }
                }
            }

            if (tab instanceof SplitTabComponent && tab.getAllTabs().length > 1) {
                const layoutCurrent = this.layoutSaveGuard(tab)
                commands.push({
                    id: 'core:save-split-tab-as-profile',
                    label: this.translate.instant('Save layout as profile'),
                    group: 'core:common',
                    weight: -1.3,
                    locations: [CommandLocation.TabHeaderMenu],
                    run: () => this.saveSplitLayout(tab, layoutCurrent),
                })
            }
        }

        return commands
    }
}

/** @hidden */
@Injectable({ providedIn: 'root' })
export class TaskCompletionCommandProvider extends CommandProvider {
    constructor (
        private app: AppService,
        private translate: TranslateService,
    ) {
        super()
    }

    async provide (context: CommandContext): Promise<Command[]> {
        if (!context.tab) {
            return []
        }

        const process = await context.tab.getCurrentProcess()
        const items: Command[] = []

        const extTab: (BaseTabComponent & { __completionNotificationEnabled?: boolean, __outputNotificationSubscription?: Subscription|null }) = context.tab

        if (process) {
            items.push({
                id: 'core:process-name',
                label: this.translate.instant('Current process: {name}', process),
                group: 'core:process',
                weight: -1,
                locations: [CommandLocation.TabBodyMenu, CommandLocation.TabHeaderMenu],
            })
            items.push({
                id: 'core:notify-when-done',
                label: this.translate.instant('Notify when done'),
                group: 'core:process',
                weight: 0.01,
                checked: !!extTab.__completionNotificationEnabled,
                locations: [CommandLocation.TabBodyMenu, CommandLocation.TabHeaderMenu],
                run: async () => {
                    extTab.__completionNotificationEnabled = !extTab.__completionNotificationEnabled

                    if (extTab.__completionNotificationEnabled) {
                        this.app.observeTabCompletion(extTab).subscribe(() => {
                            new Notification(this.translate.instant('Process completed'), {
                                body: process.name,
                            }).addEventListener('click', () => {
                                this.app.selectTab(extTab)
                            })
                            extTab.__completionNotificationEnabled = false
                        })
                    } else {
                        this.app.stopObservingTabCompletion(extTab)
                    }
                },
            })
        }
        items.push({
            id: 'core:notify-on-activity',
            label: this.translate.instant('Notify on activity'),
            group: 'core:process',
            weight: 0.02,
            checked: !!extTab.__outputNotificationSubscription,
            locations: [CommandLocation.TabBodyMenu, CommandLocation.TabHeaderMenu],
            run: async () => {
                extTab.clearActivity()

                if (extTab.__outputNotificationSubscription) {
                    extTab.__outputNotificationSubscription.unsubscribe()
                    extTab.__outputNotificationSubscription = null
                } else {
                    extTab.__outputNotificationSubscription = extTab.activity$.subscribe(active => {
                        if (extTab.__outputNotificationSubscription && active) {
                            extTab.__outputNotificationSubscription.unsubscribe()
                            extTab.__outputNotificationSubscription = null
                            new Notification(this.translate.instant('Tab activity'), {
                                body: extTab.title,
                            }).addEventListener('click', () => {
                                this.app.selectTab(extTab)
                            })
                        }
                    })
                }
            },
        })
        return items
    }
}
