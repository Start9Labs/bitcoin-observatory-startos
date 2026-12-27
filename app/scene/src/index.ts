import type { Pick } from './contract'
import { createCore } from './core/core'
import type { Feed } from './feed'
import { createSkyLayer } from './sky'
import { createTimechainLayer } from './timechain'

export * from './api'
export * from './contract'
export * from './feed'

export interface SceneHandle {
  /** Returns the camera to the whole picture and drops whatever is in focus. */
  home(): void
  /**
   * Runs with what a click chose, or null for empty space. A click chooses the
   * sector under the pointer; inside the sector in focus, or the sector of the
   * thing in focus, it chooses the thing under the pointer. The node and the
   * mempool are chosen at once.
   */
  onPick(listener: (pick: Pick | null) => void): () => void
  /** Runs with what a click at the pointer would choose, on every change; null for nothing. */
  onHover(listener: (pick: Pick | null) => void): () => void
  /** Lights a thing as if the pointer were over it, for a control outside the scene that stands for it; null ends that. */
  hover(pick: Pick | null): void
  /** Flies the camera to a thing and marks it. Null clears the mark and returns the camera to where it was before anything was in focus. False when the thing cannot be found. */
  focus(pick: Pick | null): boolean
  /** Starts or stops the slow turn of the camera. */
  setOrbit(on: boolean): void
  /** Runs with whether the camera is turning by itself, now and on every change. */
  onOrbit(listener: (on: boolean) => void): () => void
  dispose(): void
}

/** Draws the scene on `canvas`, which the caller sizes with CSS, from `feed`. */
export function createScene(
  canvas: HTMLCanvasElement,
  feed: Feed,
  options: { reducedMotion?: boolean } = {},
): SceneHandle {
  return createCore(canvas, feed, [createSkyLayer(), createTimechainLayer()], {
    reducedMotion: options.reducedMotion ?? false,
  })
}
