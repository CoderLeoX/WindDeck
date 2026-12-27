import assert from 'node:assert/strict'
import test from 'node:test'
import { dispatchSerialReceiveChunk, encodeTextPayload, MAX_SERIAL_PAYLOAD_BYTES, parseHexPayload, queueSerialPayload, SerialPayloadQueueGate, SerialRxHexCapture, SerialRxHexDump } from '../src/serialPayload.ts'

test('hex payload accepts ASCII whitespace and preserves binary bytes', () => {
    const result = parseHexPayload('00 ff 80 41\tA0b1\r\nC2')
    assert.equal(result.ok, true)
    if (result.ok) {
        assert.deepEqual([...result.payload], [0x00, 0xFF, 0x80, 0x41, 0xA0, 0xB1, 0xC2])
    }
})

test('hex payload rejects empty, odd nibbles, prefixes and non-ASCII whitespace', () => {
    assert.match(parseHexPayload(' \t\r\n').ok ? '' : parseHexPayload(' \t\r\n').error, /at least one byte/)
    assert.match(parseHexPayload('0A 1').ok ? '' : parseHexPayload('0A 1').error, /complete byte pairs/)
    assert.match(parseHexPayload('0x41').ok ? '' : parseHexPayload('0x41').error, /hexadecimal digits/)
    assert.equal(parseHexPayload('41\u00a042').ok, false)
})

test('hex payload enforces the 4096-byte limit including the exact boundary', () => {
    const exact = parseHexPayload('00 '.repeat(MAX_SERIAL_PAYLOAD_BYTES))
    assert.equal(exact.ok, true)
    if (exact.ok) assert.equal(exact.payload.length, MAX_SERIAL_PAYLOAD_BYTES)
    const tooLarge = parseHexPayload('00 '.repeat(MAX_SERIAL_PAYLOAD_BYTES + 1))
    assert.equal(tooLarge.ok, false)
    if (!tooLarge.ok) assert.match(tooLarge.error, /limited to 4096 bytes/)
})

test('text encoding uses UTF-8 and exact None, CR, LF and CRLF suffixes', () => {
    const expected: Record<string, number[]> = {
        none: [0x41, 0x54],
        cr: [0x41, 0x54, 0x0D],
        lf: [0x41, 0x54, 0x0A],
        crlf: [0x41, 0x54, 0x0D, 0x0A],
    }
    for (const ending of ['none', 'cr', 'lf', 'crlf'] as const) {
        const result = encodeTextPayload('AT', ending)
        assert.equal(result.ok, true)
        if (result.ok) assert.deepEqual([...result.payload], expected[ending])
    }
    const unicode = encodeTextPayload('温度?', 'none')
    assert.equal(unicode.ok, true)
    if (unicode.ok) assert.deepEqual(unicode.payload, Buffer.from('温度?', 'utf8'))
})

test('text payload rejects empty and counts UTF-8 bytes plus line ending', () => {
    assert.equal(encodeTextPayload('', 'cr').ok, false)
    assert.equal(encodeTextPayload('x'.repeat(MAX_SERIAL_PAYLOAD_BYTES - 2), 'crlf').ok, true)
    assert.equal(encodeTextPayload('温'.repeat(1365) + '?', 'none').ok, true)
    const over = encodeTextPayload('x'.repeat(MAX_SERIAL_PAYLOAD_BYTES), 'crlf')
    assert.equal(over.ok, false)
    if (!over.ok) assert.match(over.error, /4096 UTF-8 bytes/)
    const multibyte = encodeTextPayload('温'.repeat(1366), 'none')
    assert.equal(multibyte.ok, false)
})

test('RX hex dump is stable, printable-safe and keeps offsets across chunks', () => {
    const dump = new SerialRxHexDump()
    const first = dump.append(Buffer.from([0x00, 0x41, 0x7F, 0xFF]))
    assert.ok(first.startsWith('00000000  00 41 7F FF'))
    assert.equal(first.indexOf('|'), 59)
    assert.ok(first.endsWith('| .A.. |'))
    assert.equal(dump.nextOffset, 4)
    const second = dump.append(Buffer.from([0x42, 0x43]))
    assert.ok(second.startsWith('00000004  42 43'))
    assert.equal(second.indexOf('|'), 59)
    assert.ok(second.endsWith('| BC |'))
    assert.equal(dump.nextOffset, 6)
})

test('RX hex dump wraps at 16 bytes and reset restarts the offset', () => {
    const dump = new SerialRxHexDump()
    const data = Buffer.from(Array.from({ length: 17 }, (_, index) => index))
    const lines = dump.append(data).split('\n')
    assert.equal(lines.length, 2)
    assert.match(lines[0], /^00000000  00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F/)
    assert.match(lines[1], /^00000010  10/)
    assert.equal(dump.nextOffset, 17)
    dump.reset()
    assert.match(dump.append(Buffer.from([0x41])), /^00000000/)
})

test('RX hex capture is bounded, preserves cumulative offsets and resets for a new session', () => {
    const capture = new SerialRxHexCapture()
    const bytes = Buffer.alloc((SerialRxHexCapture.MAX_ROWS + 3) * SerialRxHexDump.BYTES_PER_ROW, 0x41)
    capture.append(bytes)
    const lines = capture.text.split('\n')
    assert.equal(lines.length, SerialRxHexCapture.MAX_ROWS)
    assert.match(lines[0], /^00000030/)
    assert.equal(capture.nextOffset, bytes.length)
    capture.reset()
    assert.equal(capture.text, '')
    assert.equal(capture.nextOffset, 0)
    capture.append(Buffer.from([0x42]))
    assert.match(capture.text, /^00000000/)
})

test('optional RX capture receives a copy while terminal output keeps the original chunk', () => {
    const original = Buffer.from([0x00, 0xFF, 0x41])
    let captured: Buffer|undefined
    let terminal: Buffer|undefined
    dispatchSerialReceiveChunk(original, true, copy => { captured = copy }, data => { terminal = data })
    assert.notEqual(captured, original)
    assert.deepEqual(captured, original)
    assert.equal(terminal, original)
    assert.ok(captured)
    captured[0] = 0x7F
    assert.deepEqual(terminal, Buffer.from([0x00, 0xFF, 0x41]))

    captured = undefined
    dispatchSerialReceiveChunk(original, false, copy => { captured = copy }, data => { terminal = data })
    assert.equal(captured, undefined)
    assert.equal(terminal, original)
})

test('serial queue distinguishes closed from accepted-with-backpressure and thrown rejection', () => {
    const payload = Buffer.from([0x00, 0xFF])
    let writes = 0
    const closed = queueSerialPayload(false, payload, () => { writes++; return true })
    assert.deepEqual(closed, { accepted: false, reason: 'closed' })
    assert.equal(writes, 0)

    const backpressured = queueSerialPayload(true, payload, data => {
        writes++
        assert.equal(data, payload)
        return false
    })
    assert.deepEqual(backpressured, { accepted: true, backpressured: true })
    const rejected = queueSerialPayload(true, payload, () => { throw new Error('stream closed') })
    assert.equal(rejected.accepted, false)
    if (!rejected.accepted) {
        assert.equal(rejected.reason, 'rejected')
        assert.match(String(rejected.error), /stream closed/)
    }
    assert.equal(writes, 1)
})

test('workbench queue accepts once under backpressure, blocks repeats, then reopens on drain or close', () => {
    const payload = Buffer.from([0x41])
    const gate = new SerialPayloadQueueGate()
    let writes = 0
    const first = gate.queue(true, payload, () => { writes++; return false })
    assert.deepEqual(first, { accepted: true, backpressured: true })

    const repeated = gate.queue(true, payload, () => { writes++; return true })
    assert.deepEqual(repeated, { accepted: false, reason: 'backpressure' })
    assert.equal(writes, 1, 'a blocked retry does not enqueue the payload again')

    gate.onDrain()
    const afterDrain = gate.queue(true, payload, () => { writes++; return true })
    assert.deepEqual(afterDrain, { accepted: true, backpressured: false })
    assert.equal(writes, 2)

    gate.queue(true, payload, () => { writes++; return false })
    gate.onClose()
    assert.deepEqual(gate.queue(false, payload, () => { writes++; return true }),
        { accepted: false, reason: 'closed' })
    const afterReconnect = gate.queue(true, payload, () => { writes++; return true })
    assert.deepEqual(afterReconnect, { accepted: true, backpressured: false })
    assert.equal(writes, 4)
})
