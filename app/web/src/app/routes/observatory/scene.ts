import {
  DestroyRef,
  Directive,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core'
import type { Pick, SceneHandle } from '@observatory/scene'
import { tuiInjectElement } from '@taiga-ui/cdk'
import { TUI_REDUCED_MOTION } from '@taiga-ui/core'
import { interval, take, takeWhile } from 'rxjs'

import { FeedService } from '../../services/feed.service'

@Directive({
  selector: 'canvas[appScene]',
  host: {
    '[class._ready]': '!!handle()',
  },
  exportAs: 'scene',
})
export class Scene {
  private readonly feed = inject(FeedService).feed
  private readonly canvas = tuiInjectElement<HTMLCanvasElement>()
  private readonly reducedMotion = inject(TUI_REDUCED_MOTION)
  private readonly destroyRef = inject(DestroyRef)

  /** Undefined leaves the scene as it is, until what comes next is known. */
  public readonly focused = input<Pick | null | undefined>(null, {
    alias: 'focus',
  })
  public readonly pointed = input<Pick | null>(null, { alias: 'hover' })
  public readonly hovered = output<Pick | null>()
  public readonly picked = output<Exclude<Pick, { kind: 'blocks' }> | null>()
  public readonly failed = signal(false)
  public readonly handle = signal<SceneHandle | null>(null)
  public readonly orbiting = signal(false)

  protected readonly sync = [
    effect(() => this.handle()?.hover(this.pointed())),
    effect(onCleanup => {
      const handle = this.handle()
      const pick = this.focused()
      if (!handle || pick === undefined) return
      if (pick) {
        this.away = true
        // The scene loads in parts, so a thing it cannot find may be on its way.
        const search = handle.focus(pick)
          ? null
          : interval(500)
              .pipe(
                take(30),
                takeWhile(() => !handle.focus(pick)),
              )
              .subscribe()
        onCleanup(() => search?.unsubscribe())
        return
      }
      if (this.away) handle.focus(null)
      this.away = false
    }),
  ]

  /** Whether the camera still has to be sent back by `focus(null)`. */
  private away = false

  constructor() {
    void this.start()
  }

  /** Returns the camera to the whole picture, which drops whatever is in focus. */
  public home() {
    this.away = false
    this.handle()?.home()
  }

  public toggleOrbit() {
    this.handle()?.setOrbit(!this.orbiting())
  }

  private async start() {
    try {
      if (
        !this.canvas.ownerDocument.createElement('canvas').getContext('webgl2')
      )
        return this.failed.set(true)
      const { createScene } = await import('@observatory/scene')
      if (this.destroyRef.destroyed) return
      const handle = createScene(this.canvas, this.feed, {
        reducedMotion: this.reducedMotion,
      })
      this.destroyRef.onDestroy(() => handle.dispose())
      handle.onPick(pick => {
        if (pick?.kind !== 'blocks') this.picked.emit(pick)
      })
      handle.onHover(pick => this.hovered.emit(pick))
      handle.onOrbit(on => this.orbiting.set(on))
      this.handle.set(handle)
    } catch (e) {
      console.warn('The scene is unavailable', e)
      this.failed.set(true)
    }
  }
}
