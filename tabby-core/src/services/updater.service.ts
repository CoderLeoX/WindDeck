export abstract class UpdaterService {
    readonly available: boolean = true
    abstract check (): Promise<boolean>
    abstract update (): Promise<void>
}
