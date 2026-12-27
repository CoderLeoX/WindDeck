import { Injectable } from '@angular/core'
import * as mixpanel from 'mixpanel'
import { v4 as uuidv4 } from 'uuid'
import { ConfigService } from './config.service'
import { PlatformService } from '../api'

@Injectable({ providedIn: 'root' })
export class HomeBaseService {
    appVersion: string
    mixpanel: any

    get analyticsAvailable (): boolean {
        return !!process.env.WINDTERM_ANALYTICS_TOKEN?.trim()
    }

    /** @hidden */
    private constructor (
        private config: ConfigService,
        private platform: PlatformService,
    ) {
        this.appVersion = platform.getAppVersion()

        if (this.config.store.enableAnalytics === true && !this.config.store.enableWelcomeTab) {
            this.enableAnalytics()
        }
    }

    openGitHub (): void {
        // User explicitly opens source, with no attached configuration, diagnostics or metadata.
        this.platform.openExternal('https://github.com/CoderLeoX/WindDeck')
    }

    enableAnalytics (): void {
        // An imported opt-in must never send data to the upstream project.
        const token = process.env.WINDTERM_ANALYTICS_TOKEN?.trim()
        if (this.config.store.enableAnalytics !== true || !token || process.env.TABBY_DEV) {
            return
        }
        if (!window.localStorage.analyticsUserID) {
            window.localStorage.analyticsUserID = uuidv4()
        }
        this.mixpanel = (mixpanel as any).init(token)
        if (!window.localStorage.installEventSent) {
            this.mixpanel.track('freshInstall', this.getAnalyticsProperties())
            window.localStorage.installEventSent = true
        }
        this.mixpanel.track('launch', this.getAnalyticsProperties())
    }

    getAnalyticsProperties (): Record<string, string> {
        return {
            distinct_id: window.localStorage.analyticsUserID,
            platform: process.platform,
            os: this.platform.getOSRelease(),
            version: this.appVersion,
        }
    }
}
