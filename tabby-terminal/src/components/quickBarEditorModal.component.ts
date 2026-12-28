import { Component } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap'
import { EditableQuickCommandGroup, parseEditableQuickCommandGroups } from '../quickCommands'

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

    get valid (): boolean {
        return parseEditableQuickCommandGroups(this.groups) !== null
    }

    save (): void {
        const result = parseEditableQuickCommandGroups(this.groups)
        if (result) { this.modalInstance.close(result) }
    }
}
