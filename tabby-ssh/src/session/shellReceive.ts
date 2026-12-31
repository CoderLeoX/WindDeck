import type { SerialRecordingController } from 'tabby-terminal'

// Capture actual post-authentication shell bytes, before OSC/UTF-8 middleware
// or a renderer's bounded initial buffer. Never subscribe to TX or auth input.
export function receiveSSHShellData (
    data: Uint8Array,
    emit: (bytes: Buffer, receivedAt: Date) => void,
    recording?: Pick<SerialRecordingController, 'append'>,
    receivedAt = new Date(),
): void {
    const bytes = Buffer.from(data)
    recording?.append(bytes, false, receivedAt)
    emit(bytes, receivedAt)
}
