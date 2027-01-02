import * as C from 'constants'
import { posix as path } from 'path'
import { Component, Input, Output, EventEmitter } from '@angular/core'
import { FileUpload, DirectoryUpload, DirectoryDownload, MenuItemOptions, NotificationsService, PlatformService, CommandService, CommandLocation, LocalFileEntry, LocalDirectoryListing } from 'tabby-core'
import { SFTPSession, SFTPFile } from '../session/sftp'
import { SSHSession } from '../session/ssh'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap'
import { SFTPCreateDirectoryModalComponent } from './sftpCreateDirectoryModal.component'

interface PathSegment {
    name: string
    path: string
}

interface SFTPTarget {
    session: SSHSession
    sftp: SFTPSession
    directory: string
}

@Component({
    selector: 'sftp-panel',
    templateUrl: './sftpPanel.component.pug',
    styleUrls: ['./sftpPanel.component.scss'],
    host: {
        '(keydown)': 'onPaneKeyDown($event)',
        '(keyup)': 'onPaneKeyUp($event)',
    },
})
export class SFTPPanelComponent {
    @Input() session: SSHSession
    @Output() closed = new EventEmitter<void>()
    sftp: SFTPSession
    fileList: SFTPFile[]|null = null
    filteredFileList: SFTPFile[] = []
    @Input() path = '/'
    @Output() pathChange = new EventEmitter<string>()
    pathSegments: PathSegment[] = []
    @Input() cwdDetectionAvailable = false
    editingPath: string|null = null
    showFilter = false
    filterText = ''
    private navigationGeneration = 0
    private navigationHistory: string[] = []
    private historyIndex = -1
    private boundSession?: SSHSession
    private destroyed = false
    showLocalPane = false
    localPathInput = ''
    localListing: LocalDirectoryListing|null = null
    localSelected: LocalFileEntry|null = null
    remoteSelected: SFTPFile|null = null
    uploadName = ''
    downloadName = ''
    localTransferBusy = false
    private localNavigationGeneration = 0

    constructor (
        private ngbModal: NgbModal,
        private notifications: NotificationsService,
        public platform: PlatformService,
        private commands: CommandService,
    ) { }

    async ngOnInit (): Promise<void> {
        const session = this.boundSession = this.session
        try {
            const sftp = await session.openSFTP()
            if (this.destroyed || this.session !== session) return
            this.sftp = sftp
            await this.navigate(this.path)
        } catch (error) {
            if (this.destroyed || this.session !== session) return
            this.notifications.error(error instanceof Error ? error.message : String(error))
        }
    }

    ngOnChanges (): void {
        if (this.boundSession && this.boundSession !== this.session) this.close()
    }

    ngOnDestroy (): void {
        this.invalidate()
    }

    /** End admission immediately, without emitting a recursive close event.
     * The owning SSH tab can detach its shell while the shared transport
     * remains alive; Angular view destruction happens later. */
    invalidate (): void {
        if (this.destroyed) return
        this.destroyed = true
        ++this.navigationGeneration
        ++this.localNavigationGeneration
    }

    // The destination belongs to the action, not to the navigable panel.
    private captureTarget (): SFTPTarget|null {
        if (this.destroyed || this.boundSession !== this.session || !this.sftp) return null
        return { session: this.session, sftp: this.sftp, directory: this.path }
    }

    private isCurrentTarget (target: SFTPTarget): boolean {
        return !this.destroyed && this.session === target.session && this.boundSession === target.session && this.sftp === target.sftp
    }

    private async refreshTarget (target: SFTPTarget): Promise<void> {
        if (this.isCurrentTarget(target) && this.path === target.directory) {
            await this.navigate(target.directory)
        }
    }

    private cancelFolder (transfer: DirectoryUpload, attempted?: ReadonlySet<FileUpload>): void {
        for (const child of transfer.getChildrens()) {
            if (child instanceof DirectoryUpload) this.cancelFolder(child, attempted)
            else if (!attempted?.has(child) && !child.isCancelled()) child.cancel()
        }
    }

    private safeClipboardPath (value: string): boolean {
        // Preserve the exact remote POSIX path; do not normalize or interpret
        // escapes. Control/bidi characters and malformed Unicode cannot be
        // represented safely as a single clipboard path for manual shell use.
        return typeof value === 'string' && value.startsWith('/') && value.length <= 16384 &&
            !/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u206f\ud800-\udfff]/u.test(value)
    }

    get canCopyRemoteDirectory (): boolean {
        return !!this.captureTarget() && this.session.open && this.fileList !== null && this.safeClipboardPath(this.path)
    }

    copyRemoteDirectory (): void {
        this.createRemotePathCopy()?.()
    }

    /** Return one explicit clipboard action bound to this exact listing.
     * A delayed native context menu after navigation, refresh or disconnect
     * must never overwrite the clipboard with a stale or substituted path. */
    createRemotePathCopy (item?: SFTPFile, shellQuoted = false): (() => void)|null {
        const target = this.captureTarget()
        const listing = this.fileList
        const generation = this.navigationGeneration
        const value = item ? item.fullPath : this.path
        if (!target || !this.session.open || listing === null || !this.safeClipboardPath(value) ||
            (item && (!listing.includes(item) || !this.filteredFileList.includes(item)))) { return null }
        // POSIX shell single quoting: terminate quote, escaped apostrophe,
        // reopen quote. Clipboard-only; never send or paste into a terminal.
        const text = shellQuoted ? "'" + value.replace(/'/g, "'\\''") + "'" : value
        let used = false
        return () => {
            if (used) { return }
            used = true
            if (!this.isCurrentTarget(target) || !this.session.open || this.navigationGeneration !== generation ||
                this.path !== target.directory || this.fileList !== listing ||
                (item && (!listing.includes(item) || !this.filteredFileList.includes(item) || item.fullPath !== value))) { return }
            try {
                this.platform.setClipboard({ text })
            } catch {
                this.notifications.error('Could not copy remote path')
            }
        }
    }

    get canGoBack (): boolean {
        return !!this.captureTarget() && this.fileList !== null && this.historyIndex > 0
    }

    get canGoForward (): boolean {
        return !!this.captureTarget() && this.fileList !== null && this.historyIndex >= 0 && this.historyIndex < this.navigationHistory.length - 1
    }

    async goBack (): Promise<void> {
        if (this.canGoBack) {
            await this.navigate(this.navigationHistory[this.historyIndex - 1], true, this.historyIndex - 1)
        }
    }

    async goForward (): Promise<void> {
        if (this.canGoForward) {
            await this.navigate(this.navigationHistory[this.historyIndex + 1], true, this.historyIndex + 1)
        }
    }

    async refreshRemote (): Promise<void> {
        if (this.fileList !== null) await this.navigate(this.path)
    }

    async navigate (newPath: string, fallbackOnError = true, revisitIndex?: number): Promise<void> {
        const target = this.captureTarget()
        if (!target) return
        const generation = ++this.navigationGeneration
        const previousPath = this.navigationHistory[this.historyIndex] ?? this.path
        const pathChanged = this.path !== newPath
        this.path = newPath
        this.pathChange.next(this.path)

        if (pathChanged) this.clearFilter()
        this.remoteSelected = null

        let p = newPath
        this.pathSegments = []
        while (p !== '/' && p !== '.') {
            this.pathSegments.unshift({
                name: path.basename(p),
                path: p,
            })
            const parent = path.dirname(p)
            if (parent === p) {
                break
            }
            p = parent
        }

        this.fileList = null
        this.filteredFileList = []
        try {
            const files = await target.sftp.readdir(newPath)
            if (generation !== this.navigationGeneration || !this.isCurrentTarget(target)) {
                return
            }
            this.fileList = files

            // Only a successful, current listing is a history destination.
            // Revisit or refresh must not erase the forward stack.
            if (revisitIndex !== undefined && this.navigationHistory[revisitIndex] === newPath) {
                this.historyIndex = revisitIndex
            } else if (this.navigationHistory[this.historyIndex] !== newPath) {
                this.navigationHistory.splice(this.historyIndex + 1)
                this.navigationHistory.push(newPath)
                if (this.navigationHistory.length > 64) this.navigationHistory.shift()
                this.historyIndex = this.navigationHistory.length - 1
            }
        } catch (error) {
            if (generation !== this.navigationGeneration || !this.isCurrentTarget(target)) {
                return
            }
            this.notifications.error(error instanceof Error ? error.message : String(error))
            if (previousPath && fallbackOnError) {
                await this.navigate(previousPath, false, this.historyIndex >= 0 ? this.historyIndex : undefined)
            } else {
                // Never leave the panel stuck on "Loading" when a directory cannot be read
                this.fileList = []
                this.updateFilteredList()
            }
            return
        }

        const dirKey = a => a.isDirectory ? 1 : 0
        this.fileList.sort((a, b) =>
            dirKey(b) - dirKey(a) ||
            a.name.localeCompare(b.name))

        this.updateFilteredList()
    }

    private isLocalTargetCurrent (target: SFTPTarget): boolean {
        return this.platform.supportsLocalFileBrowser && target.session.open && this.isCurrentTarget(target)
    }

    get canShowLocalPane (): boolean {
        const target = this.captureTarget()
        return !!target && this.isLocalTargetCurrent(target)
    }

    toggleLocalPane (): void {
        if (this.canShowLocalPane) this.showLocalPane = !this.showLocalPane
    }

    async chooseLocalDirectory (): Promise<void> {
        const target = this.captureTarget()
        if (!target || !this.canShowLocalPane) return
        const directory = await this.platform.pickDirectory()
        if (directory && this.isLocalTargetCurrent(target)) await this.navigateLocal(directory)
    }

    async navigateLocal (directory: string, expectedIdentity?: string): Promise<void> {
        const target = this.captureTarget()
        if (!target || !this.canShowLocalPane) return
        const generation = ++this.localNavigationGeneration
        this.localListing = null
        this.localSelected = null
        try {
            const listing = await this.platform.listLocalFiles(directory, expectedIdentity)
            if (generation !== this.localNavigationGeneration || !this.isLocalTargetCurrent(target)) return
            this.localListing = listing
            this.localPathInput = listing.path
        } catch (error) {
            if (generation === this.localNavigationGeneration && this.isLocalTargetCurrent(target)) {
                this.notifications.error(error instanceof Error ? error.message : String(error))
            }
        }
    }

    async refreshLocal (): Promise<void> {
        const listing = this.localListing
        if (listing && this.canShowLocalPane) {
            await this.navigateLocal(listing.path, listing.identity)
        }
    }

    async selectLocal (item: LocalFileEntry): Promise<void> {
        if (!this.localListing?.entries.includes(item)) return
        if (item.isDirectory) {
            await this.navigateLocal(item.fullPath, item.identity)
        } else {
            this.localSelected = item
            this.uploadName = item.name
        }
    }

    async selectRemote (item: SFTPFile): Promise<void> {
        if (!this.showLocalPane || !this.canShowLocalPane || item.isDirectory) {
            await this.open(item)
            return
        }
        this.remoteSelected = !item.isSymlink && this.fileList?.includes(item) ? item : null
        this.downloadName = this.remoteSelected?.name ?? ''
    }

    get canUploadLocal (): boolean {
        return this.canShowLocalPane && this.showLocalPane && !this.localTransferBusy &&
            !!this.localSelected && !this.localSelected.isDirectory && !!this.localListing?.entries.includes(this.localSelected) && !!this.uploadName
    }

    get canDownloadLocal (): boolean {
        return this.canShowLocalPane && this.showLocalPane && !this.localTransferBusy &&
            !!this.localListing && !!this.remoteSelected && !this.remoteSelected.isDirectory && !this.remoteSelected.isSymlink && !!this.fileList?.includes(this.remoteSelected) && !!this.downloadName
    }

    async uploadSelectedLocal (): Promise<void> {
        const target = this.captureTarget()
        const item = this.localSelected
        const directoryIdentity = this.localListing?.identity
        const name = this.uploadName
        if (!target || !item || directoryIdentity === undefined || !this.canUploadLocal) return
        if (!name || name === '.' || name === '..' || /[/\\\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(name)) {
            this.notifications.error('Choose a single remote filename')
            return
        }
        const remotePath = path.join(target.directory, name)
        let transfer: FileUpload|undefined
        this.localTransferBusy = true
        try {
            const choice = await this.platform.showMessageBox({
                type: 'warning',
                message: 'Upload file without overwriting?',
                detail: `${item.fullPath}\n→ ${target.session.profile.options.host}:${remotePath}`,
                buttons: ['Cancel', 'Upload'],
                defaultId: 0,
                cancelId: 0,
            })
            if (choice.response !== 1 || !this.isLocalTargetCurrent(target)) return
            transfer = await this.platform.startLocalFileUpload(item.fullPath, item.identity, directoryIdentity)
            if (!this.isLocalTargetCurrent(target)) { if (!transfer.isCancelled()) transfer.cancel(); return }
            await target.sftp.upload(remotePath, transfer, false)
            await this.refreshTarget(target)
        } catch (error) {
            this.notifications.error((transfer?.getStatus() || (error instanceof Error ? error.message : String(error))) + `\nRemote destination: ${target.session.profile.options.host}:${remotePath}`)
        } finally {
            this.localTransferBusy = false
        }
    }

    async downloadSelectedRemote (): Promise<void> {
        const target = this.captureTarget()
        const item = this.remoteSelected
        const directory = this.localListing?.path
        const directoryIdentity = this.localListing?.identity
        const name = this.downloadName
        if (!target || !item || !directory || directoryIdentity === undefined || !this.canDownloadLocal) return
        let destinationCreated = false
        this.localTransferBusy = true
        try {
            const choice = await this.platform.showMessageBox({
                type: 'warning',
                message: 'Download file without overwriting?',
                detail: `${target.session.profile.options.host}:${item.fullPath}\n→ ${directory} / ${name}`,
                buttons: ['Cancel', 'Download'],
                defaultId: 0,
                cancelId: 0,
            })
            if (choice.response !== 1 || !this.isLocalTargetCurrent(target)) return
            const transfer = await this.platform.startLocalFileDownload(directory, name, item.mode, item.size, directoryIdentity)
            destinationCreated = true
            if (!this.isLocalTargetCurrent(target)) {
                if (!transfer.isCancelled()) transfer.cancel()
                this.notifications.notice(`Download cancelled. Check the possible incomplete file: ${directory} / ${name}`)
                return
            }
            await target.sftp.download(item.fullPath, transfer)
            if (this.localListing?.path === directory && this.isLocalTargetCurrent(target)) await this.navigateLocal(directory)
        } catch (error) {
            this.notifications.error((error instanceof Error ? error.message : String(error)) + `\nLocal destination: ${directory} / ${name}` + (destinationCreated ? '\nCheck for a possibly incomplete file before using it.' : ''))
        } finally {
            this.localTransferBusy = false
        }
    }

    getFileType (fileExtension: string): string {
        const codeExtensions = ['js', 'ts', 'py', 'java', 'cpp', 'h', 'cs', 'html', 'css', 'rb', 'php', 'swift', 'go', 'kt', 'sh', 'json', 'cc', 'c', 'xml']
        const imageExtensions = ['jpg', 'jpeg', 'png', 'gif', 'bmp']
        const pdfExtensions = ['pdf']
        const archiveExtensions = ['zip', 'rar', 'tar', 'gz']
        const wordExtensions = ['doc', 'docx']
        const videoExtensions = ['mp4', 'avi', 'mkv', 'mov']
        const powerpointExtensions = ['ppt', 'pptx']
        const textExtensions = ['txt', 'log']
        const audioExtensions = ['mp3', 'wav', 'flac']
        const excelExtensions = ['xls', 'xlsx']

        const lowerCaseExtension = fileExtension.toLowerCase()

        if (codeExtensions.includes(lowerCaseExtension)) {
            return 'code'
        } else if (imageExtensions.includes(lowerCaseExtension)) {
            return 'image'
        } else if (pdfExtensions.includes(lowerCaseExtension)) {
            return 'pdf'
        } else if (archiveExtensions.includes(lowerCaseExtension)) {
            return 'archive'
        } else if (wordExtensions.includes(lowerCaseExtension)) {
            return 'word'
        } else if (videoExtensions.includes(lowerCaseExtension)) {
            return 'video'
        } else if (powerpointExtensions.includes(lowerCaseExtension)) {
            return 'powerpoint'
        } else if (textExtensions.includes(lowerCaseExtension)) {
            return 'text'
        } else if (audioExtensions.includes(lowerCaseExtension)) {
            return 'audio'
        } else if (excelExtensions.includes(lowerCaseExtension)) {
            return 'excel'
        } else {
            return 'unknown'
        }
    }

    getIcon (item: SFTPFile): string {
        if (item.isDirectory) {
            return 'fas fa-folder text-info'
        }
        if (item.isSymlink) {
            return 'fas fa-link text-warning'
        }
        const fileMatch = /\.([^.]+)$/.exec(item.name)
        const extension = fileMatch ? fileMatch[1] : null
        if (extension !== null) {
            const fileType = this.getFileType(extension)

            switch (fileType) {
                case 'unknown':
                    return 'fas fa-file'
                default:
                    return `fa-solid fa-file-${fileType} `
            }
        }
        return 'fas fa-file'
    }

    goUp (): void {
        this.navigate(path.dirname(this.path))
    }

    async open (item: SFTPFile): Promise<void> {
        if (item.isDirectory) {
            await this.navigate(item.fullPath)
        } else if (item.isSymlink) {
            const target = path.resolve(this.path, await this.sftp.readlink(item.fullPath))
            const stat = await this.sftp.stat(target)
            if (stat.isDirectory) {
                await this.navigate(item.fullPath)
            } else {
                await this.download(item.fullPath, stat.mode, stat.size)
            }
        } else {
            await this.download(item.fullPath, item.mode, item.size)
        }
    }

    async downloadItem (item: SFTPFile): Promise<void> {
        if (item.isDirectory) {
            await this.downloadFolder(item)
            return
        }

        if (item.isSymlink) {
            const target = path.resolve(this.path, await this.sftp.readlink(item.fullPath))
            const stat = await this.sftp.stat(target)
            if (stat.isDirectory) {
                await this.downloadFolder(item)
                return
            }
            await this.download(item.fullPath, stat.mode, stat.size)
            return
        }

        await this.download(item.fullPath, item.mode, item.size)
    }

    async openCreateDirectoryModal (): Promise<void> {
        const target = this.captureTarget()
        if (!target) return
        const modal = this.ngbModal.open(SFTPCreateDirectoryModalComponent)
        const directoryName = await modal.result.catch(() => null)
        if (directoryName?.trim() && this.isCurrentTarget(target)) {
            const destination = path.join(target.directory, directoryName)
            try {
                await target.sftp.mkdir(destination)
                this.notifications.notice('The directory was created successfully')
                if (this.isCurrentTarget(target) && this.path === target.directory) {
                    await this.navigate(destination)
                }
            } catch {
                this.notifications.error('The directory could not be created')
            }
        }
    }

    async upload (): Promise<void> {
        const target = this.captureTarget()
        if (!target) return
        const transfers = await this.platform.startUpload({ multiple: true })
        await Promise.all(transfers.map(t => this.uploadOne(t, target)))
    }

    async uploadFolder (): Promise<void> {
        const target = this.captureTarget()
        if (!target) return
        const transfer = await this.platform.startUploadDirectory()
        await this.uploadOneFolder(transfer, '', target)
    }

    async uploadOneFolder (transfer: DirectoryUpload, accumPath = '', target = this.captureTarget()): Promise<void> {
        if (!target || !this.isCurrentTarget(target)) {
            this.cancelFolder(transfer)
            return
        }

        // An admitted batch keeps its original SFTP connection/directory. A
        // navigation after one file completes must not redirect later files.
        const attempted = new Set<FileUpload>()
        const uploadContents = async (folder: DirectoryUpload, relative: string): Promise<void> => {
            for (const child of folder.getChildrens()) {
                if (child instanceof DirectoryUpload) {
                    const directory = path.join(relative, child.getName())
                    try {
                        await target.sftp.mkdir(path.join(target.directory, directory))
                    } catch {
                        // Preserve the existing duplicate-directory handling.
                    }
                    await uploadContents(child, directory)
                } else {
                    attempted.add(child)
                    await target.sftp.upload(path.join(target.directory, relative, child.getName()), child)
                }
            }
        }
        try {
            await uploadContents(transfer, accumPath)
            await this.refreshTarget(target)
        } catch (error) {
            // The desktop picker already opened these files. Do not leave
            // the never-attempted members open if an earlier upload fails.
            this.cancelFolder(transfer, attempted)
            throw error
        }
    }

    async uploadOne (transfer: FileUpload, target = this.captureTarget()): Promise<void> {
        if (!target || !this.isCurrentTarget(target)) {
            if (!transfer.isCancelled()) transfer.cancel()
            return
        }
        await target.sftp.upload(path.join(target.directory, transfer.getName()), transfer)
        await this.refreshTarget(target)
    }

    async download (itemPath: string, mode: number, size: number): Promise<void> {
        const target = this.captureTarget()
        if (!target) return
        const transfer = await this.platform.startDownload(path.basename(itemPath), mode, size)
        if (!transfer) return
        if (!this.isCurrentTarget(target)) {
            if (!transfer.isCancelled()) transfer.cancel()
            return
        }
        await target.sftp.download(itemPath, transfer)
    }

    async downloadFolder (folder: SFTPFile): Promise<void> {
        const target = this.captureTarget()
        if (!target) return
        try {
            const transfer = await this.platform.startDownloadDirectory(folder.name, 0)
            if (!transfer) {
                return
            }

            if (!this.isCurrentTarget(target)) {
                if (!transfer.isCancelled()) transfer.cancel()
                return
            }
            // Start background size calculation and download simultaneously
            const sizeCalculationPromise = this.calculateFolderSizeAndUpdate(target.sftp, folder, transfer)
            const downloadPromise = this.downloadFolderRecursive(target.sftp, folder, transfer, '')

            try {
                await Promise.all([sizeCalculationPromise, downloadPromise])
                transfer.setStatus('')
                transfer.setCompleted(true)
            } catch (error) {
                if (!transfer.isCancelled()) transfer.cancel()
                throw error
            } finally {
                if (!transfer.isCancelled()) transfer.close()
            }
        } catch (error) {
            this.notifications.error(`Failed to download folder: ${error.message}`)
            throw error
        }
    }

    private async calculateFolderSizeAndUpdate (sftp: SFTPSession, folder: SFTPFile, transfer: DirectoryDownload) {
        let totalSize = 0
        const items = await sftp.readdir(folder.fullPath)
        for (const item of items) {
            if (item.isDirectory) {
                totalSize += await this.calculateFolderSizeAndUpdate(sftp, item, transfer)
            } else {
                totalSize += item.size
            }
            transfer.setTotalSize(totalSize)
        }
        return totalSize
    }

    private async downloadFolderRecursive (sftp: SFTPSession, folder: SFTPFile, transfer: DirectoryDownload, relativePath: string): Promise<void> {
        const items = await sftp.readdir(folder.fullPath)

        for (const item of items) {
            if (transfer.isCancelled()) {
                throw new Error('Download cancelled')
            }

            const itemRelativePath = relativePath ? `${relativePath}/${item.name}` : item.name

            transfer.setStatus(itemRelativePath)
            if (item.isDirectory) {
                await transfer.createDirectory(itemRelativePath)
                await this.downloadFolderRecursive(sftp, item, transfer, itemRelativePath)
            } else {
                const fileDownload = await transfer.createFile(itemRelativePath, item.mode, item.size)
                await sftp.download(item.fullPath, fileDownload)
            }
        }
    }

    getModeString (item: SFTPFile): string {
        const s = 'SGdrwxrwxrwx'
        const e = '   ---------'
        const c = [
            0o4000, 0o2000, C.S_IFDIR,
            C.S_IRUSR, C.S_IWUSR, C.S_IXUSR,
            C.S_IRGRP, C.S_IWGRP, C.S_IXGRP,
            C.S_IROTH, C.S_IWOTH, C.S_IXOTH,
        ]
        let result = ''
        for (let i = 0; i < c.length; i++) {
            result += item.mode & c[i] ? s[i] : e[i]
        }
        return result
    }

    async buildContextMenu (item: SFTPFile): Promise<MenuItemOptions[]> {
        return this.commands.buildContextMenu([{ sftpItem: item, sftpPanel: this }], CommandLocation.SFTPItemMenu)
    }

    async showContextMenu (item: SFTPFile, event: MouseEvent): Promise<void> {
        event.preventDefault()
        this.platform.popupContextMenu(await this.buildContextMenu(item), event)
    }

    get shouldShowCWDTip (): boolean {
        return !window.localStorage.sshCWDTipDismissed
    }

    dismissCWDTip (): void {
        window.localStorage.sshCWDTipDismissed = 'true'
    }

    // Only the focused SFTP surface owns these shortcuts. Never register a
    // global hotkey: the same keys must remain normal input in the terminal.
    private paneShortcut (event: KeyboardEvent): string|null {
        const target = event.target
        if (!(target instanceof Element) || target.closest('input, textarea, select, [contenteditable]') ||
            event.isComposing || event.ctrlKey || event.metaKey || event.shiftKey) return null
        const key = event.key
        if (event.altKey) {
            if (key.toLowerCase() === 'd') return 'address'
            if (key === 'ArrowLeft') return 'back'
            if (key === 'ArrowRight') return 'forward'
            // Alt+Enter belongs to the file pane, never to the terminal's
            // workspace layout. No property/mutation action is introduced here.
            if (key === 'Enter') return 'reserved'
            return null
        }
        if (key === 'F5') return 'refresh'
        if (key === 'Backspace') return 'up'
        if (key === 'Home') return 'first'
        if (key === 'End') return 'last'
        return null
    }

    private stopPaneKey (event: KeyboardEvent): void {
        event.preventDefault()
        event.stopPropagation()
    }

    onPaneKeyDown (event: KeyboardEvent): void {
        const action = this.paneShortcut(event)
        const host = event.currentTarget
        const target = event.target
        if (!action || !(host instanceof HTMLElement) || !(target instanceof Element) || !host.contains(target)) return
        this.stopPaneKey(event)
        if (event.repeat || action === 'reserved' || !this.captureTarget()) return
        const local = !!target.closest('.local-pane')
        const focusList = () => host.querySelector<HTMLElement>(local ? '.local-pane' : '.body')?.focus({ preventScroll: true })
        if (action === 'address') {
            if (local) {
                const input = host.querySelector<HTMLInputElement>('.local-pane input[aria-label="Local directory"]')
                input?.focus()
                input?.select()
            } else {
                const active = host.ownerDocument.activeElement
                this.editPath()
                setTimeout(() => {
                    // Angular creates the address input after the key event. Do
                    // not steal focus if another pane/tab was selected meanwhile.
                    if (this.destroyed || !host.isConnected || host.ownerDocument.activeElement !== active) return
                    const input = host.querySelector<HTMLInputElement>('.header input[type="text"]')
                    input?.focus()
                    input?.select()
                })
            }
        } else if (action === 'first' || action === 'last') {
            const rows = Array.from(host.querySelectorAll<HTMLElement>(local ? '.local-list button:not(:disabled)' : '.body .list-group-item[tabindex="0"]'))
                .filter(row => row.getClientRects().length > 0)
            const row = action === 'first' ? rows[0] : rows[rows.length - 1]
            row?.focus({ preventScroll: true })
            row?.scrollIntoView({ block: 'nearest' })
        } else if (local) {
            if (action === 'refresh' && this.localListing) {
                focusList()
                void this.refreshLocal()
            } else if (action === 'up' && this.localListing?.parent) {
                const parent = this.localListing.parent
                focusList()
                void this.navigateLocal(parent)
            }
            // Local listing has no history. Alt+Left/Right cannot fall through
            // into global terminal/window navigation.
        } else if (this.fileList !== null) {
            if (action === 'refresh') {
                focusList()
                void this.refreshRemote()
            } else if (action === 'back' && this.canGoBack) {
                focusList()
                void this.goBack()
            } else if (action === 'forward' && this.canGoForward) {
                focusList()
                void this.goForward()
            } else if (action === 'up' && this.path !== '/') {
                focusList()
                this.goUp()
            }
        }
    }

    onPaneKeyUp (event: KeyboardEvent): void {
        if (this.paneShortcut(event)) this.stopPaneKey(event)
    }

    onRemoteRowKeyDown (event: KeyboardEvent, item: SFTPFile): void {
        if (event.key !== 'Enter' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return
        this.stopPaneKey(event)
        if (event.repeat || !this.captureTarget() || !this.filteredFileList.includes(item)) return
        if (item.isDirectory) {
            (event.currentTarget as HTMLElement)?.closest<HTMLElement>('.body')?.focus({ preventScroll: true })
            void this.navigate(item.fullPath)
        } else if (this.showLocalPane && this.canShowLocalPane) {
            // Selecting a regular file must not silently start a download.
            void this.selectRemote(item)
        }
    }

    onLocalRowKeyDown (event: KeyboardEvent, item: LocalFileEntry): void {
        if (!item.isDirectory || event.key !== 'Enter' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return
        // Native buttons would synthesize a click on Enter. Handle this once
        // and keep focus on the stable pane while the directory rows change.
        this.stopPaneKey(event)
        if (event.repeat || !this.captureTarget() || !this.localListing?.entries.includes(item)) return
        (event.currentTarget as HTMLElement)?.closest<HTMLElement>('.local-pane')?.focus({ preventScroll: true })
        void this.selectLocal(item)
    }

    editPath (): void {
        this.editingPath = this.path
    }

    confirmPath (event?: KeyboardEvent): void {
        if (this.editingPath === null) return
        const directory = this.editingPath
        this.finishPathEditing(event)
        void this.navigate(directory)
    }

    finishPathEditing (event?: KeyboardEvent): void {
        this.editingPath = null
        if (event) {
            this.stopPaneKey(event)
            const target = event.target as HTMLElement
            target?.closest('sftp-panel')?.querySelector<HTMLElement>('.body')?.focus({ preventScroll: true })
        }
    }

    close (): void {
        if (this.destroyed) return
        this.invalidate()
        this.closed.emit()
    }

    clearFilter (): void {
        this.showFilter = false
        this.filterText = ''
        this.updateFilteredList()
    }

    onFilterChange (): void {
        this.updateFilteredList()
    }

    private updateFilteredList (): void {
        if (!this.fileList) {
            this.filteredFileList = []
            return
        }

        if (!this.showFilter || this.filterText.trim() === '') {
            this.filteredFileList = this.fileList
            return
        }

        this.filteredFileList = this.fileList.filter(item =>
            item.name.toLowerCase().includes(this.filterText.toLowerCase()),
        )
    }
}
