import { marker as _ } from '@biesbjerg/ngx-translate-extract-marker'
import slugify from 'slugify'
import deepClone from 'clone-deep'
import { v4 as uuidv4 } from 'uuid'
import { Injectable } from '@angular/core'
import { ConfigService, NewTabParameters, PartialProfile, Profile, ProfileProvider, RecoveryToken, NotificationsService, TranslateService } from './api'
import { SplitTabComponent, SplitTabRecoveryProvider } from './components/splitTab.component'

export interface SplitLayoutProfileOptions {
    recoveryToken: any
}

export interface SplitLayoutProfile extends Profile {
    options: SplitLayoutProfileOptions
}

@Injectable({ providedIn: 'root' })
export class SplitLayoutProfilesService extends ProfileProvider<SplitLayoutProfile> {
    id = 'split-layout'
    name = _('Saved layout')
    configDefaults = {
        options: {
            recoveryToken: null,
        },
    }

    constructor (
        private splitTabRecoveryProvider: SplitTabRecoveryProvider,
        private config: ConfigService,
        private notifications: NotificationsService,
        private translate: TranslateService,
    ) {
        super()
    }

    async getBuiltinProfiles (): Promise<PartialProfile<SplitLayoutProfile>[]> {
        return []
    }

    async getNewTabParameters (profile: SplitLayoutProfile): Promise<NewTabParameters<SplitTabComponent>> {
        return this.splitTabRecoveryProvider.recover(deepClone(profile.options.recoveryToken))
    }

    getDescription (): string {
        return ''
    }

    async createProfile (tab: SplitTabComponent, name: string, group = '', isCurrent: () => boolean = () => true): Promise<void> {
        if (!isCurrent()) { return }
        const token = deepClone(await tab.getRecoveryToken({ includeState: false }))
        if (!isCurrent()) { return }
        const countLeaves = (value: RecoveryToken|null): number|null => {
            if (!value || typeof value.type !== 'string' || !value.type) { return null }
            if (value.type !== 'app:split-tab') { return 1 }
            if (!Array.isArray(value.children) || !value.children.length) { return null }
            const counts = value.children.map((child: RecoveryToken|null) => countLeaves(child))
            return counts.some((count: number|null) => count === null) ? null :
                counts.reduce((sum: number, count: number) => sum + count, 0)
        }
        if (!token || token.type !== 'app:split-tab' || countLeaves(token) !== tab.getAllTabs().length) {
            this.notifications.error(this.translate.instant('This layout contains panes that cannot be restored. No profile was saved.'))
            return
        }
        const profile: PartialProfile<SplitLayoutProfile> = {
            id: `${this.id}:custom:${slugify(name)}:${uuidv4()}`,
            type: this.id,
            name,
            ...(group ? {group} : {}),
            options: {
                recoveryToken: token,
            },
        }
        this.config.store.profiles.push(profile)
        await this.config.save()
    }
}
