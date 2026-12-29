/**
 * Candidate for an EXTERNAL capture supervisor. This module never opens a port,
 * reads/writes raw data, restarts a collector, or treats RX inactivity as loss.
 * Every time is supplied by one independent monotonic observer, not the producer.
 */
export interface CaptureCheckpoint {
    generation: string
    atMs: number
    rawOffset: number
}
export interface CaptureGap {
    lastConfirmed: CaptureCheckpoint
    detectedAtMs: number
    reason: 'heartbeat-timeout' | 'collector-exit' | 'collector-stopped'
    restart?: CaptureCheckpoint
}
export interface CaptureExposure {
    from: CaptureCheckpoint
    through: CaptureCheckpoint
}
export class CaptureHealth {
    private active?: CaptureExposure
    private spans: CaptureExposure[] = []
    private discontinuities: CaptureGap[] = []
    private generations = new Set<string>()
    private lastTime = -1

    constructor (private readonly timeoutMs: number) {
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
            throw new Error('Invalid heartbeat timeout')
        }
    }

    private advance (now: number): void {
        if (!Number.isFinite(now) || now < 0 || now < this.lastTime) {
            throw new Error('Observer time must be monotonic')
        }
        this.lastTime = now
    }

    /** Explicitly admitted new generation only; no automatic reconnect. */
    start (generation: string, now: number): void {
        this.advance(now)
        if (!generation || this.active || this.generations.has(generation)) {
            throw new Error('Capture generation is not fresh')
        }
        this.generations.add(generation)
        const checkpoint = { generation, atMs: now, rawOffset: 0 }
        const gap = this.discontinuities[this.discontinuities.length - 1]
        if (gap && !gap.restart) {
            gap.restart = checkpoint
        }
        this.active = { from: checkpoint, through: checkpoint }
    }

    /** An independent poll is required even when the collector stops responding. */
    poll (now: number): boolean {
        this.advance(now)
        if (this.active && now - this.active.through.atMs >= this.timeoutMs) {
            this.breakCapture(now, 'heartbeat-timeout')
        }
        return !!this.active
    }

    /** Only confirmed durable RAW offset; not accepted or queued bytes. */
    heartbeat (generation: string, now: number, rawOffset: number): boolean {
        if (!this.poll(now) || this.active?.through.generation !== generation) {
            return false // stale or delayed heartbeat cannot close a gap
        }
        if (!Number.isSafeInteger(rawOffset) || rawOffset < this.active.through.rawOffset) {
            throw new Error('Capture offset regressed or is invalid')
        }
        this.active.through = { generation, atMs: now, rawOffset }
        return true
    }

    /** The external observer may also learn the collector exited immediately. */
    stop (generation: string, now: number, reason: 'collector-exit' | 'collector-stopped'): boolean {
        this.advance(now)
        if (this.active?.through.generation !== generation) {
            return false
        }
        this.breakCapture(now, reason)
        return true
    }

    private breakCapture (now: number, reason: CaptureGap['reason']): void {
        if (!this.active) {
            return
        }
        this.spans.push(this.active)
        // Conservative boundary: exclude the unconfirmed tail even if bytes
        // written after the last durable heartbeat survive the stop.
        this.discontinuities.push({
            lastConfirmed: this.active.through,
            detectedAtMs: now,
            reason,
        })
        this.active = undefined
    }

    snapshot (): {
        healthy: boolean
        exposureMs: number
        exposures: CaptureExposure[]
        gaps: CaptureGap[]
    } {
        const cloneCheckpoint = (c: CaptureCheckpoint) => ({ ...c })
        const exposures = [...this.spans, ...(this.active ? [this.active] : [])].map(x => ({
            from: cloneCheckpoint(x.from),
            through: cloneCheckpoint(x.through),
        }))
        return {
            healthy: !!this.active,
            exposureMs: exposures.reduce((ms, x) => ms + (x.through.atMs - x.from.atMs), 0),
            exposures,
            gaps: this.discontinuities.map(x => ({
                lastConfirmed: cloneCheckpoint(x.lastConfirmed),
                detectedAtMs: x.detectedAtMs,
                reason: x.reason,
                ...(x.restart ? { restart: cloneCheckpoint(x.restart) } : {}),
            })),
        }
    }
}

