import { Component } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap'
import { EditableQuickCommand, EditableQuickCommandGroup, parseEditableQuickCommandGroups, quickCommandPayload, quickCommandPreview } from '../quickCommands'

@Component({
    templateUrl: './quickBarEditorModal.component.pug',
})
export class QuickBarEditorModalComponent {
    groups: EditableQuickCommandGroup[] = []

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
