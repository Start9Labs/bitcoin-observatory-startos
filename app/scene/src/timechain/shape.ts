import { EPOCH_BLOCKS } from '../api'
import { CHAIN_PITCH, CHAIN_RADIUS } from '../contract'

/** A block stands this far outside its turn per ten minutes since the block before it. */
export const INTERVAL_UNITS = 0.45
/** The band the interval displacement spans: from `-INTERVAL_UNITS` out to 80 minutes. */
export const INTERVAL_REACH = INTERVAL_UNITS * 9

/**
 * Follows the square of the logarithm of difficulty: a thread at difficulty 1, the nominal radius
 * near 10^11, and capped inside the sky's inner edge. A turn also stands proud, or sinks, by the
 * change that opened its epoch.
 */
export const epochRadius = (difficulty: number, before: number) =>
  Math.min(
    15,
    1.3 +
      (CHAIN_RADIUS - 1.3) * (Math.log10(Math.max(1, difficulty)) / 11) ** 2 +
      3 * Math.min(0.25, Math.max(-0.25, Math.log10(difficulty / before))),
  )

/** Seconds between blocks as the vertex attribute holds it. */
export const intervalCode = (seconds: number) =>
  Math.round((Math.min(9, Math.max(0, seconds / 600 + 1)) / 9) * 65535)

export const intervalOffset = (code: number) => (code / 65535) * INTERVAL_REACH - INTERVAL_UNITS

export const heightY = (height: number, head: number) =>
  ((height - head) / EPOCH_BLOCKS) * CHAIN_PITCH

export const heightAngle = (height: number) =>
  ((height % EPOCH_BLOCKS) / EPOCH_BLOCKS) * 2 * Math.PI

/** The width a block is drawn at up close: its share of the space on a turn of this radius. */
export const blockWidth = (radius: number) => 0.024 * Math.sqrt(radius)
