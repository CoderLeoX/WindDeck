import { Injectable } from '@angular/core'
import { UpdaterService } from 'tabby-core'

/** No independently authorized update feed or signing policy exists yet. */
@Injectable()
export class ElectronUpdaterService extends UpdaterService {
    readonly available = false

    async check (): Promise<boolean> {
        return false
    }

    // eslint-disable-next-line @typescript-eslint/no-empty-function
    async update (): Promise<void> { }
}
