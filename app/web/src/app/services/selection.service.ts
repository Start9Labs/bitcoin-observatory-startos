import {
  computed,
  effect,
  inject,
  linkedSignal,
  Service,
  resource,
  signal,
  untracked,
} from '@angular/core'
import type { Pick } from '@observatory/scene/contract'
import { addressDetail, mempoolDetail, txDetail } from '@observatory/scene/feed'

import { AuthService } from './auth.service'
import { FeedService } from './feed.service'

export type Selected =
  | Exclude<Pick, { kind: 'blocks' }>
  | { kind: 'tx'; txid: string }
  | { kind: 'bitcoinAddress'; address: string }

const TRAIL = 20

const isSector = ({ kind }: Selected) => kind === 'network' || kind === 'era'

/** The one thing in focus: its card is open and the scene flies to it. */
@Service({ autoProvided: false })
export class SelectionService {
  private readonly auth = inject(AuthService)
  private readonly store = inject(FeedService)

  private readonly addrsVersion = computed(
    () => this.store.state()?.addrs.version,
  )

  /** The open card last, after the cards it was reached through. A network address is known by its index, which names another one in the next list. */
  private readonly trail = linkedSignal<
    number | undefined,
    readonly Selected[]
  >({
    source: this.addrsVersion,
    computation: (_, previous) =>
      previous?.value.at(-1)?.kind === 'address'
        ? []
        : (previous?.value.filter(({ kind }) => kind !== 'address') ?? []),
  })

  readonly selected = computed(() => this.trail().at(-1) ?? null)
  /** What the pointer is over in the scene. */
  readonly hovered = signal<Pick | null>(null)
  /** What a control under the pointer or the keyboard stands for. */
  readonly pointed = signal<Pick | null>(null)

  readonly nested = computed(() => this.trail().length > 1)

  readonly tx = resource({
    params: (_, selected = this.selected()) =>
      selected?.kind === 'tx' ? selected.txid : undefined,
    loader: ({ params, abortSignal }) =>
      this.auth.guard(txDetail(params, '', abortSignal), abortSignal),
  })

  readonly address = resource({
    params: (_, selected = this.selected()) =>
      selected?.kind === 'bitcoinAddress' ? selected.address : undefined,
    loader: ({ params, abortSignal }) =>
      this.auth.guard(addressDetail(params, '', abortSignal), abortSignal),
  })

  /** Kept while a card reached from the mempool's is open, so going back shows it at once. */
  readonly mempool = resource({
    params: () =>
      this.trail().some(({ kind }) => kind === 'mempool') || undefined,
    loader: ({ abortSignal }) =>
      this.auth.guard(mempoolDetail('', abortSignal), abortSignal),
  })

  /** Undefined while loading, null for a transaction the node does not have. */
  private readonly place = computed(() => {
    if (this.tx.status() === 'loading') return undefined
    const tx = this.tx.hasValue() ? this.tx.value() : null
    return tx && (tx.height ?? 'mempool')
  })

  /** Undefined while loading. Equal by content, so a reload that finds nothing new leaves the camera alone. */
  private readonly heights = computed(
    () => {
      if (this.address.status() === 'loading') return undefined
      return (this.address.hasValue() && this.address.value()?.heights) || []
    },
    { equal: (a, b) => a?.length === b?.length && String(a) === String(b) },
  )

  /**
   * Where the scene shows it: a transaction stands in its block or in the mempool, a Bitcoin
   * address in all of its blocks. Undefined while that is still loading, null when it is nowhere.
   */
  readonly pick = computed<Pick | null | undefined>(() => {
    const selected = this.selected()
    if (selected?.kind === 'bitcoinAddress') {
      const heights = this.heights()
      return heights && (heights.length ? { kind: 'blocks', heights } : null)
    }
    if (selected?.kind !== 'tx') return selected
    const place = this.place()
    return typeof place === 'number'
      ? { kind: 'block', height: place }
      : place && { kind: 'mempool' }
  })

  protected readonly refresh = effect(() => {
    if (this.store.blocks()[0])
      untracked(() => {
        this.tx.reload()
        this.address.reload()
      })
  })

  select(next: Selected | null) {
    this.trail.set(next ? [next] : [])
  }

  /** Opens what a click in the scene chose: a thing opens over the card of the sector it was found in. */
  choose(next: Selected | null) {
    const trail = this.trail()
    const sector = trail.map(isSector).lastIndexOf(true)
    if (!next || isSector(next) || sector < 0) this.select(next)
    else this.trail.set([...trail.slice(0, sector + 1), next])
  }

  /** Opens a card from inside another, which `back` returns to. */
  follow(next: Selected) {
    this.trail.update(trail =>
      JSON.stringify(trail.at(-1)) === JSON.stringify(next)
        ? trail
        : [...trail, next].slice(-TRAIL),
    )
  }

  /** Opens a card in place of the one that is open, keeping where that was reached from. */
  replace(next: Selected) {
    this.trail.update(trail => [...trail.slice(0, -1), next])
  }

  back() {
    this.trail.update(trail => trail.slice(0, -1))
  }
}
