import { marker as _ } from '@biesbjerg/ngx-translate-extract-marker'
import slugify from 'slugify'
import { v4 as uuidv4 } from 'uuid'
import { Injectable } from '@angular/core'
import { ConfigService, NewTabParameters, PartialProfile, Profile, ProfileProvider, RecoveryToken, NotificationsService, TranslateService } from './api'
import { SplitTabComponent, SplitTabRecoveryProvider } from './components/splitTab.component'
import { detachLayoutRecoveryToken } from './layoutRecoverySnapshot'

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
        return this.splitTabRecoveryProvider.recover(detachLayoutRecoveryToken(profile.options.recoveryToken))
    }

    getDescription (): string {
        return ''
    }

    async createProfile (tab: SplitTabComponent, name: string, group = '', isCurrent: () => boolean = () => true): Promise<void> {
        if (!isCurrent()) { return }
        let token: RecoveryToken
        try {
            token = detachLayoutRecoveryToken(await tab.getLayoutRecoveryToken())
        } catch {
            this.notifications.error(this.translate.instant('This layout could not be safely serialized. No profile was saved.'))
            return
        }
        if (!isCurrent()) { return }
        let inlinePassword = false
        const countLeaves = (value: RecoveryToken|null): number|null => {
            if (!value || typeof value.type !== 'string' || !value.type) { return null }
            if (value.type !== 'app:split-tab') {
                // Legacy SSH profiles can contain an inline password. Do
                // not duplicate it into a new layout. Vault/keytar references
                // and ordinary persisted profile options remain unchanged.
                if (value.profile?.type === 'ssh' && typeof value.profile.options?.password === 'string') {
                    inlinePassword = true
                }
                return 1
            }
            if (!Array.isArray(value.children) || !value.children.length) { return null }
            const counts = value.children.map((child: RecoveryToken|null) => countLeaves(child))
            return counts.some((count: number|null) => count === null) ? null :
                counts.reduce((sum: number, count: number) => sum + count, 0)
        }
        if (!token || token.type !== 'app:split-tab' || countLeaves(token) !== tab.getAllTabs().length) {
            this.notifications.error(this.translate.instant('This layout contains panes that cannot be restored. No profile was saved.'))
            return
        }
        if (inlinePassword) {
            this.notifications.error(this.translate.instant('This layout contains an inline SSH password. Use the credential store before saving a new layout.'))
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
