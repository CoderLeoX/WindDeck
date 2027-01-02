export interface FloatingSidebarPoint { x: number; y: number }
export interface FloatingSidebarFrame { width: number; height: number; panelWidth: number; panelHeight: number }

export const floatingSidebarMargin = 8

/** Stored coordinates are untrusted, local, and CSS-clamped to the current viewport. */
export function parseFloatingSidebarPoint (raw?: string): FloatingSidebarPoint {
    try {
        const value = JSON.parse(raw ?? '')
        if (typeof value?.x === 'number' && typeof value?.y === 'number' &&
            Number.isFinite(value.x) && Number.isFinite(value.y)) {
            return { x: Math.max(0, Math.min(100000, value.x)), y: Math.max(0, Math.min(100000, value.y)) }
        }
    } catch { /* Default on missing/invalid preference. */ }
    return { x: 24, y: 24 }
}

export function clampFloatingSidebarPoint (point: FloatingSidebarPoint, frame: FloatingSidebarFrame): FloatingSidebarPoint {
    const margin = floatingSidebarMargin
    const maximumX = Math.max(margin, frame.width - frame.panelWidth - margin)
    const maximumY = Math.max(margin, frame.height - frame.panelHeight - margin)
    return {
        x: Math.max(margin, Math.min(maximumX, Math.round(point.x))),
        y: Math.max(margin, Math.min(maximumY, Math.round(point.y))),
    }
}
