/* Offline RC7 capture continuity contract. No device access, no TCP/UDP,
 * no automatic login, and no TX path. IPC transports a synthetic producer's
 * immutable bytes into the actual WindDeck recording controller. */
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripTypeScriptTypes } from 'node:module'

const paths = ['dailySessionLog.ts', 'serialRecording.ts', 'captureHealth.ts']
const pathHere = process.env.WD_CAPTURE_TEST_FLAT === '1' ? './' : '../tabby-terminal/src/recording/'
const source = await Promise.all(paths.map(p => readFile(new URL(pathHere + p, import.meta.url), 'utf8')))
const sha = b => createHash('sha256').update(b).digest('hex')
const toURI = s => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64')
const compile = s => stripTypeScriptTypes(s, { mode: 'transform' })
const writerURI = toURI(compile(source[0]))
const { DailySessionLog } = await import(writerURI)
const { SerialRecordingController } = await import(toURI(compile(source[1]).replace("'./dailySessionLog'", JSON.stringify(writerURI))))
const { CaptureHealth } = await import(toURI(compile(source[2])))
const script = fileURLToPath(import.meta.url)
const frameSize = 128
const frame = n => {
    const b = Buffer.alloc(frameSize)
    b.writeUInt32LE(n)
    for (let i = 4; i < b.length; ++i) { b[i] = (n * 17 + i * 29) & 255 }
    return b
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const until = async (predicate, description, ms = 8000) => {
    const deadline = performance.now() + ms
    while (!predicate()) {
        assert(performance.now() < deadline, 'Timed out: ' + description)
        await delay(10)
    }
}
const argc = process.argv[2]
if (argc === 'producer') {
    // This process lives independently of either capture process.
    let seq = 0, paused = true, tx = 0
    process.on('message', m => {
        if (m.kind === 'pause' || m.kind === 'resume') {
            paused = m.kind === 'pause'
            process.send({ kind: m.kind, id: m.id })
        } else if (m.kind === 'tx') {
            ++tx
        } else if (m.kind === 'finish') {
            process.send({ kind: 'tx-count', tx, seq }, () => process.exit(0))
        }
    })
    process.send({ kind: 'ready' })
    setInterval(() => {
        if (!paused) { process.send({ kind: 'rx', seq, data: frame(seq) }); ++seq }
    }, 25)
} else if (argc === 'collector') {
    const directory = process.argv[3]
    const generation = process.argv[4]
    // This collector has a deliberately fixed synthetic RX date. Pin only
    // writer's injected clock to it so zero-RX initial creation and subsequent
    // samples share a date even when host tests run after midnight.
    const captureAt = () => new Date(2026, 11, 29, 12, 0, 0)
    const controller = new SerialRecordingController(undefined,(opt,notify)=>new DailySessionLog(opt,notify,{now:captureAt}))
    assert(controller.start({ directory, filenamePattern: '{profile}-{date}', timestampText: true }, 'Synthetic', 'IN-MEMORY'))
    let accepted = 0, inFlight = false, closing = false
    const publish = async () => {
        if (inFlight || closing) { return }
        inFlight = true
        const bound = accepted * frameSize
        try {
            const state = await controller.flush()
            assert.equal(state.state, 'recording')
            assert(state.writtenRawBytes >= bound)
            assert.equal(state.uncertainRawBytes, 0)
            // Conservative: a concurrent append/flush might certify more bytes,
            // but only the boundary snapshotted before this flush is advertised.
            process.send({ kind: 'heartbeat', generation, rawOffset: bound })
        } finally {
            inFlight = false
        }
    }
    process.on('message', async m => {
        if (m.kind === 'rx') {
            assert(Buffer.isBuffer(m.data))
            assert(m.data.equals(frame(m.seq)))
            assert(controller.append(m.data, false, captureAt()))
            ++accepted
        } else if (m.kind === 'finish') {
            closing = true
            clearInterval(timer)
            const state = await controller.stop()
            assert.equal(state.state, 'closed')
            assert.equal(state.writtenRawBytes, accepted * frameSize)
            process.send({ kind: 'closed', generation, rawOffset: state.writtenRawBytes }, () => process.exit(0))
        }
    })
    const timer = setInterval(() => { void publish() }, 40)
    process.send({ kind: 'ready', generation })
} else {
    const dir = await mkdtemp(join(tmpdir(), 'wd-rc7-capture-health-'))
    const childOptions = { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], serialization: 'advanced', env: process.env }
    const children = []
    // Allow CI scheduling jitter without modifying CaptureHealth semantics.
    // The production watcher defaults to 30 seconds; a 3 second contract test
    // still detects a stopped collector promptly and independently.
    const heartbeatDeadlineMs = 3000
    const observer = new CaptureHealth(heartbeatDeadlineMs)
    const start = performance.now()
    const now = () => performance.now() - start
    const sent = [], delivered = new Map(), unexpected = [], stale = [], heartbeatMetrics = new Map()
    let collector, producerReady = false, txCount, producerAck, collectorReady, closed, pausedAck = false
    const producer = fork(script, ['producer'], childOptions)
    children.push(producer)
    producer.on('message', m => {
        if (m.kind === 'ready') { producerReady = true }
        else if (m.kind === 'pause' || m.kind === 'resume') { producerAck = m.id; pausedAck = m.kind === 'pause' }
        else if (m.kind === 'rx') {
            assert.equal(m.seq, sent.length)
            assert(m.data.equals(frame(m.seq)))
            sent.push(m.seq)
            if (collector?.ready && collector.child.connected) {
                delivered.get(collector.generation).push(m.seq)
                collector.child.send(m, error => { if (error && collector?.child.connected) unexpected.push(String(error)) })
            }
        } else if (m.kind === 'tx-count') { txCount = m }
        else { unexpected.push(m.kind) }
    })
    const poller = setInterval(() => observer.poll(now()), 20)
    const open = async generation => {
        collectorReady = false
        const child = fork(script, ['collector', dir, generation], childOptions)
        children.push(child)
        delivered.set(generation, [])
        const current = { child, generation, ready: false }
        collector = current
        child.on('message', m => {
            if (m.kind === 'ready') {
                assert.equal(m.generation, generation)
                const admittedAt = now()
                observer.start(generation, admittedAt)
                heartbeatMetrics.set(generation, { count: 0, last: admittedAt, maxGapMs: 0 })
                current.startSnapshot = observer.snapshot()
                current.ready = true
                collectorReady = true
            } else if (m.kind === 'heartbeat') {
                const at = now()
                if (!observer.heartbeat(m.generation, at, m.rawOffset)) stale.push(m)
                else {
                    const metric = heartbeatMetrics.get(m.generation)
                    assert(metric)
                    metric.count++
                    metric.maxGapMs = Math.max(metric.maxGapMs, at - metric.last)
                    metric.last = at
                }
            } else if (m.kind === 'closed') { closed = m }
            else {
                unexpected.push(m.kind)
                // Test would fail even before this count, but explicitly preserve
                // a TX sink so a future implementation cannot claim silent RX.
                if (m.kind === 'tx') producer.send(m)
            }
        })
        await until(() => collectorReady, generation + ' ready')
        return child
    }
    const getFiles = async () => (await readdir(dir)).filter(n => n.endsWith('.raw')).sort()
    const bytes = async files => Buffer.concat(await Promise.all(files.map(n => readFile(join(dir, n)))))
    const checkBytes = (b, seqs, partial = false) => {
        if (!partial) { assert.equal(b.length % frameSize, 0) }
        const expected = Buffer.concat(seqs.map(frame))
        assert(b.length <= expected.length && b.equals(expected.subarray(0, b.length)))
        const actual = Array.from({ length: Math.floor(b.length / frameSize) }, (_, i) => b.readUInt32LE(i * frameSize))
        assert.deepEqual(actual, seqs.slice(0, actual.length))
        return actual
    }
    const sendProducer = async (kind, id) => {
        producer.send({ kind, id })
        await until(() => producerAck === id, 'producer ' + kind)
    }
    let result
    try {
        await until(() => producerReady, 'producer ready')
        const old = await open('before-stop')
        await sendProducer('resume', 1)
        await until(() => sent.length >= 20 && observer.snapshot().exposures[0].through.rawOffset >= 16 * frameSize, 'first durable data')
        await sendProducer('pause', 2)
        assert.equal(pausedAck, true)
        const countAtIdle = sent.length
        const exp0 = observer.snapshot().exposureMs
        const idleHeartbeatsBefore = heartbeatMetrics.get('before-stop').count
        // Demand at least two full heartbeat deadlines of confirmed idle
        // exposure, not a fixed timer that can overrun on a busy CI host.
        await until(() => {
            const s = observer.snapshot()
            assert.equal(s.healthy, true, 'collector heartbeat expired while producer idle')
            return s.exposureMs - exp0 >= 2 * heartbeatDeadlineMs
        }, 'confirmed no-RX idle exposure', 4 * heartbeatDeadlineMs)
        const idle = observer.snapshot()
        assert.equal(sent.length, countAtIdle)
        assert.equal(idle.healthy, true)
        assert.equal(idle.gaps.length, 0)
        assert(idle.exposureMs - exp0 >= 2 * heartbeatDeadlineMs)
        const idleHeartbeats = heartbeatMetrics.get('before-stop').count - idleHeartbeatsBefore
        assert(idleHeartbeats > 0)
        await sendProducer('resume', 3)
        await until(() => sent.length >= countAtIdle + 10, 'producer resumed')
        // Keep the producer running. Remove only collector admission and kill
        // its process. Ignore the OS exit event to exercise heartbeat timeout.
        collector.ready = false
        const liveBeforeKill = observer.snapshot()
        assert.equal(liveBeforeKill.healthy, true)
        assert.equal(liveBeforeKill.gaps.length, 0)
        const beforeKill = liveBeforeKill.exposures[0].through
        const killAt = now(), killSeq = sent.length
        const exit = once(old, 'exit')
        old.kill('SIGKILL')
        await exit
        collector = undefined
        await until(() => !observer.snapshot().healthy, 'independent heartbeat timeout')
        let failed = observer.snapshot()
        assert.equal(failed.gaps.length, 1)
        assert.equal(failed.gaps[0].reason, 'heartbeat-timeout')
        assert(failed.gaps[0].detectedAtMs >= killAt)
        assert(failed.gaps[0].detectedAtMs - failed.gaps[0].lastConfirmed.atMs >= heartbeatDeadlineMs)
        assert.equal(failed.gaps[0].restart, undefined)
        assert(failed.gaps[0].lastConfirmed.rawOffset >= beforeKill.rawOffset)
        // Missing RX is proven by SYNTHETIC producer sequence; the observer
        // alone does not and cannot infer missing bytes from serial silence.
        await until(() => sent.length >= killSeq + 24, 'producer progressed after collector stop')
        const oldNames = await getFiles(), beforeData = await bytes(oldNames)
        const beforeSeqs = checkBytes(beforeData, delivered.get('before-stop'), true)
        assert(beforeData.length >= failed.gaps[0].lastConfirmed.rawOffset)
        const oldHashes = Object.fromEntries(await Promise.all(oldNames.map(async n => [n, sha(await readFile(join(dir, n)))])))
        const oldExposure = failed.exposureMs
        const next = await open('after-stop')
        const startSnapshot = collector.startSnapshot
        const restart = startSnapshot.gaps[0].restart
        assert.equal(restart.generation, 'after-stop')
        assert.equal(restart.rawOffset, 0)
        assert(restart.atMs > failed.gaps[0].detectedAtMs)
        assert(Math.abs(startSnapshot.exposureMs - oldExposure) < 1e-6) // missing interval never credited
        assert.equal(observer.heartbeat('before-stop', now(), beforeData.length), false)
        await until(() => delivered.get('after-stop').length >= 20, 'post-restart data')
        await sendProducer('pause', 4)
        await until(() => observer.snapshot().exposures.at(-1).through.rawOffset === delivered.get('after-stop').length * frameSize, 'restart durable checkpoint')
        const finalLive = observer.snapshot()
        const previousThrough = finalLive.exposures[0].through
        const resumedFrom = finalLive.exposures[1].from
        const excluded = resumedFrom.atMs - previousThrough.atMs
        assert(excluded >= heartbeatDeadlineMs)
        const entire = finalLive.exposures[1].through.atMs - finalLive.exposures[0].from.atMs
        assert(Math.abs(entire - excluded - finalLive.exposureMs) < 1e-6)
        collector.ready = false
        const exit2 = once(next, 'exit')
        next.send({ kind: 'finish' })
        await exit2
        assert.equal(closed.generation, 'after-stop')
        const freshNames = (await getFiles()).filter(n => !oldNames.includes(n))
        assert.equal(freshNames.length, 1)
        assert.equal(oldNames.length, 1)
        const afterData = await bytes(freshNames)
        const afterSeqs = checkBytes(afterData, delivered.get('after-stop'))
        assert.equal(afterSeqs.length, delivered.get('after-stop').length)
        assert(afterSeqs[0] > beforeSeqs.at(-1) + 1)
        const missingProducerSequences = afterSeqs[0] - beforeSeqs.at(-1) - 1
        for (const name of oldNames) { assert.equal(sha(await readFile(join(dir, name))), oldHashes[name]) }
        const e3 = once(producer, 'exit')
        producer.send({ kind: 'finish' })
        await e3
        assert.equal(txCount.tx, 0)
        assert.deepEqual(unexpected, [])
        // Pure API abuse cases: a stale heartbeat never reopens a gap, offset
        // regression is rejected, and no resume can bypass a fresh generation.
        // Keep the original 400ms exact transition contract deterministic,
        // independent of Windows CI child-process scheduling jitter.
        const boundary = new CaptureHealth(400)
        boundary.start('deadline-400', 0)
        assert.equal(boundary.heartbeat('deadline-400', 40, 0), true)
        assert.equal(boundary.poll(439), true)
        assert.equal(boundary.poll(440), false)
        assert.equal(boundary.snapshot().gaps[0].detectedAtMs - boundary.snapshot().gaps[0].lastConfirmed.atMs, 400)
        assert.equal(boundary.heartbeat('deadline-400', 441, 0), false)
        const unit = new CaptureHealth(10)
        unit.start('g1', 0)
        assert(unit.heartbeat('g1', 5, 8))
        assert.throws(() => unit.heartbeat('g1', 6, 7), /offset/i)
        assert.equal(unit.poll(16), false)
        assert.equal(unit.heartbeat('g1', 17, 8), false)
        assert.throws(() => unit.start('g1', 18), /fresh/)
        unit.start('g2', 19)
        assert.equal(unit.heartbeat('g1', 20, 8), false)
        assert(unit.heartbeat('g2', 20, 0))
        assert(unit.stop('g2', 21, 'collector-exit'))
        assert.equal(unit.snapshot().gaps.length, 2)
        assert.equal(unit.snapshot().exposureMs, 6)
        assert.throws(() => unit.poll(1), /monotonic/)
        result = {
            status: 'PASS', syntheticOnly: true, physicalCOM: false, productWiring: false,
            sourceSHA256: Object.fromEntries(paths.map((p, i) => [p, sha(source[i])])),
            heartbeatDeadlineMs, strict400Boundary: true,
            actualHeartbeatWitness: Object.fromEntries([...heartbeatMetrics].map(([g,m]) => [g,{count:m.count,maxGapMs:m.maxGapMs}])),
            idleControl: { durationMs: Math.round(idle.exposureMs - exp0), heartbeatCount: idleHeartbeats, noRX: true, noGap: true },
            stop: { generation: 'before-stop', wallMs: Math.round(killAt), producerSequenceAtKill: killSeq, detectedAtMs: Math.round(failed.gaps[0].detectedAtMs), lastDurableRawOffset: failed.gaps[0].lastConfirmed.rawOffset, recoveredRawBytes: beforeData.length, unconfirmedTailBytes: beforeData.length - failed.gaps[0].lastConfirmed.rawOffset, partialFinalFrameBytes: beforeData.length % frameSize, confirmedTailPreserved: true, rawSHA256: sha(beforeData) },
            restart: { generation: restart.generation, localRawOffset: 0, rawBytes: afterData.length, rawSHA256: sha(afterData), missingProducerSequences, firstSeq: afterSeqs[0], previousLastSeq: beforeSeqs.at(-1), oldRawSHAUnchanged: true, unexpectedTX: 0 },
            measuredExposureMs: Math.round(finalLive.exposureMs), excludedGapMs: Math.round(excluded), gapLedger: finalLive.gaps, staleHeartbeatCount: stale.length,
        }
        console.log(JSON.stringify(result, null, 2))
    } finally {
        clearInterval(poller)
        for (const child of children) {
            if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL') }
        }
        await rm(dir, { recursive: true, force: true })
    }
}
