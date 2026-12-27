import {
  computed,
  DestroyRef,
  inject,
  InjectionToken,
  Service,
} from '@angular/core'
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop'
import type { Snapshot } from '@observatory/scene/api'
import { connectFeed } from '@observatory/scene/feed'
import { interval, map, Observable, startWith } from 'rxjs'

import { AuthService } from './auth.service'

/** Unix seconds, ticking. */
export const NOW = new InjectionToken('NOW', {
  factory: () =>
    toSignal(
      interval(1000).pipe(
        startWith(0),
        map(() => Math.floor(Date.now() / 1000)),
      ),
      { requireSync: true },
    ),
})

/** Provided by the observatory page, so one feed lives from login to logout. */
@Service({ autoProvided: false })
export class FeedService {
  private readonly auth = inject(AuthService)
  private readonly now = inject(NOW)

  readonly feed = connectFeed()

  readonly state = toSignal(
    new Observable<Snapshot>(subscriber =>
      this.feed.onState(state => subscriber.next(state)),
    ).pipe(takeUntilDestroyed()),
  )

  private readonly connected = toSignal(
    new Observable<boolean>(subscriber =>
      this.feed.onConnection(connected => subscriber.next(connected)),
    ).pipe(takeUntilDestroyed()),
    { initialValue: false },
  )

  readonly node = computed(() => this.state()?.node)
  readonly chain = computed(() => this.state()?.chain)
  readonly mempool = computed(() => this.state()?.mempool)
  readonly network = computed(() => this.state()?.network)
  readonly traffic = computed(() => this.state()?.traffic)
  readonly peers = computed(() => this.state()?.peers ?? [])
  readonly blocks = computed(() => this.state()?.blocks ?? [])
  readonly indexer = computed(() => this.state()?.indexer)
  readonly history = computed(() => this.state()?.history)

  /** While syncing, the age of the tip; otherwise the time since the last block arrived. */
  readonly sinceBlock = computed(
    (chain = this.chain(), block = this.blocks()[0]) =>
      chain
        ? this.now() -
          (!chain.initialBlockDownload && block?.receivedAtMs
            ? block.receivedAtMs / 1000
            : chain.time)
        : null,
  )

  readonly link = computed(() => {
    const state = this.state()
    if (!state) return 'connecting'
    if (state.status !== 'ok') return state.status
    return this.connected() ? 'ok' : 'lost'
  })

  constructor() {
    this.feed.onUnauthorized(() => this.auth.expire())
    inject(DestroyRef).onDestroy(() => this.feed.close())
  }
}
