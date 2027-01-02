import { Component } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap'
import { composeQuickBarSequence, EditableQuickCommand, EditableQuickCommandGroup, parseEditableQuickCommandGroups, parseQuickBarGroupTransfer, quickCommandPayload, quickCommandPreview, QUICKBAR_GROUP_TRANSFER_LIMIT, serializeQuickBarGroupTransfer } from '../quickCommands'

@Component({
    templateUrl: './quickBarEditorModal.component.pug',
})
export class QuickBarEditorModalComponent {
    groups: EditableQuickCommandGroup[] = []
    exportText = ''
    importText = ''
    importVisible = false
    transferError = ''
    readonly transferLimit = QUICKBAR_GROUP_TRANSFER_LIMIT

    exportGroup (group: EditableQuickCommandGroup): void {
        if (!this.groups.includes(group)) { return }
        this.exportText = serializeQuickBarGroupTransfer(group) ?? ''
        this.transferError = this.exportText ? '' : 'This group cannot be exported. Check the names and command text.'
    }

    importGroup (): void {
        const group = parseQuickBarGroupTransfer(this.importText)
        const name = (value: string) => value.trim().toLowerCase()
        if (!group) {
            this.transferError = 'Invalid QuickBar group JSON. Expected WindDeck group format version 1.'
        } else if (this.groups.length >= 32 || this.groups.some(item => name(item.title) === name(group.title))) {
            this.transferError = 'Group limit reached or group name already exists. No group was imported.'
        } else {
            this.groups.push(group)
            this.importText = ''
            this.importVisible = false
            this.transferError = ''
        }
    }

    constructor (public modalInstance: NgbActiveModal) { }

    addGroup (): void {
        if (this.groups.length < 32) {
            this.groups.push({ title: '', commands: [] })
        }
    }

    addCommand (group: EditableQuickCommandGroup): void {
        if (group.commands.length < 64) {
            group.commands.push({ title: '', text: '', appendCR: false })
        }
    }

    canCreateSequence (group: EditableQuickCommandGroup): boolean {
        return this.groups.includes(group) && composeQuickBarSequence(group) !== null
    }

    createSequence (group: EditableQuickCommandGroup): void {
        if (!this.groups.includes(group)) { return }
        const draft = composeQuickBarSequence(group)
        if (draft) group.commands.push(draft)
    }

    removeGroup (index: number): void {
        this.groups.splice(index, 1)
    }

    removeCommand (group: EditableQuickCommandGroup, index: number): void {
        group.commands.splice(index, 1)
    }

    private move<T> (items: T[], index: number, direction: -1|1): void {
        const next = index + direction
        if (Number.isInteger(index) && index >= 0 && index < items.length && next >= 0 && next < items.length) {
            const item = items[index]
            items[index] = items[next]
            items[next] = item
        }
    }

    moveGroup (index: number, direction: -1|1): void {
        this.move(this.groups, index, direction)
    }

    moveCommand (group: EditableQuickCommandGroup, index: number, direction: -1|1): void {
        if (this.groups.includes(group)) { this.move(group.commands, index, direction) }
    }

    preview (command: EditableQuickCommand): string|null {
        const item = { ...command, group: '', escaped: command.escaped ? true as const : undefined }
        return quickCommandPayload(item) === null ? null : quickCommandPreview(item)
    }

    get valid (): boolean {
        return parseEditableQuickCommandGroups(this.groups) !== null
    }

    save (): void {
        const result = parseEditableQuickCommandGroups(this.groups)
        if (result) { this.modalInstance.close(result) }
    }
}
