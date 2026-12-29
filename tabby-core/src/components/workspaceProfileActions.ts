import type { NgbModal } from '@ng-bootstrap/ng-bootstrap'
import type { TranslateService } from '@ngx-translate/core'
import type { PartialProfile, Profile, ProfileProvider } from '../api/profileProvider'
import type { PlatformService } from '../api/platform'
import type { ProfilesService } from '../services/profiles.service'
import type { ConfigService } from '../services/config.service'
import type { AppService } from '../services/app.service'
import deepClone from 'clone-deep'

export type WorkspaceSessionType = 'ssh'|'serial'

/** Shared Windows workbench entry: the native settings editor owns the draft. */
export async function showWorkspaceProfileEditor (modal: NgbModal, profile: PartialProfile<Profile>, provider: ProfileProvider<Profile>): Promise<PartialProfile<Profile>|null> {
    try {
        const { EditProfileModalComponent } = window['nodeRequire']('tabby-settings')
        const ref = modal.open(EditProfileModalComponent, { size: 'lg' })
        ref.componentInstance.partialProfile = deepClone({ ...profile })
        ref.componentInstance.profileProvider = provider
        const result = await ref.result.catch(() => null)
        if (result) { result.type = provider.id }
        return result
    } catch {
        return null
    }
}

interface CreationContext {
    config: ConfigService
    profiles: ProfilesService
    platform: PlatformService
    translate: TranslateService
    canCreate: (type: WorkspaceSessionType) => boolean
    showEditor: (draft: PartialProfile<Profile>, provider: ProfileProvider<Profile>) => Promise<PartialProfile<Profile>|null>
}

/** Create a blank saved profile, never launch it or copy another profile's credentials. */
export async function createWorkspaceSession (context: CreationContext, type: WorkspaceSessionType, groupId = ''): Promise<void> {
    const { config, profiles, platform, translate, canCreate, showEditor } = context
    if ((type !== 'ssh' && type !== 'serial') || !canCreate(type)) { return }
    if (groupId && !profiles.resolveProfileGroup(groupId)) { return }
    const provider = config.enabledServices(profiles.getProviders()).find(p => p.id === type)
    if (!provider) { return }
    const draft: PartialProfile<Profile> = {
        type, name: '', group: groupId, options: {},
        icon: type === 'ssh' ? 'fas fa-desktop' : 'fas fa-microchip',
    }
    const result = await showEditor(draft, provider)
    if (!result || !canCreate(type)) { return }
    if (result.group && !profiles.resolveProfileGroup(result.group)) {
        await platform.showMessageBox({
            type: 'warning',
            message: translate.instant('The selected session folder no longer exists. Create the session again.'),
            buttons: [translate.instant('OK')],
        })
        return
    }
    delete result.id
    result.type = type
    result.isBuiltin = false
    result.isTemplate = false
    if (!result.name?.trim()) {
        result.name = provider.getSuggestedName(profiles.getConfigProxyForProfile(result)) ||
            translate.instant(type === 'ssh' ? 'SSH connection' : 'Serial connection')
    }
    await profiles.newProfile(result)
    await config.save()
}

/** Both the top toolbar and session tree locate the same existing settings tab. */
export async function openWorkspaceProfileManager (app: AppService, fallback: () => Promise<void>): Promise<void> {
    try {
        const { SettingsTabComponent } = window['nodeRequire']('tabby-settings')
        const existing = app.tabs.find(tab => tab instanceof SettingsTabComponent)
        if (existing) {
            app.selectTab(existing)
            Object.assign(existing, { activeTab: 'profiles' })
        } else {
            app.openNewTabRaw({ type: SettingsTabComponent, inputs: { activeTab: 'profiles' } })
        }
    } catch {
        await fallback()
    }
}
