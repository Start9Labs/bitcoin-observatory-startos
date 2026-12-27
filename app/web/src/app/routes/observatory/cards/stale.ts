import { DecimalPipe } from '@angular/common'
import { Component, computed, inject, input } from '@angular/core'
import { TuiLink } from '@taiga-ui/core'
import { TuiList } from '@taiga-ui/layout'

import { Copy } from '../../../components/copy'
import { FeedService } from '../../../services/feed.service'
import { SelectionService } from '../../../services/selection.service'

@Component({
  selector: 'app-stale-card',
  template: `
    @if (tip(); as tip) {
      <dl compact tuiList="s">
        <dt>Height</dt>
        <dd>{{ tip.height | number }}</dd>
        <dt>Hash</dt>
        <dd [appCopy]="tip.hash"></dd>
        <dt>Branch length</dt>
        <dd>
          {{ tip.branchLen | number }}
          {{ tip.branchLen === 1 ? 'block' : 'blocks' }}
        </dd>
        @if (tip.height <= (store.chain()?.blocks ?? 0)) {
          <dt>Block that won</dt>
          <dd>
            <button
              tuiLink
              type="button"
              (click)="selection.follow({ kind: 'block', height: tip.height })"
            >
              {{ tip.height | number }}
            </button>
          </dd>
        }
      </dl>
      <p>{{ states[tip.status] || tip.status }}</p>
    } @else {
      <p>This node no longer lists this stale block</p>
    }
    <p class="g-secondary">
      A stale block lost the race: another block at its height ended up on the
      best chain. A node only knows the ones it saw itself, so others have seen
      different ones.
    </p>
  `,
  host: { class: 'g-card' },
  imports: [Copy, DecimalPipe, TuiLink, TuiList],
})
export class StaleCard {
  protected readonly store = inject(FeedService)
  protected readonly selection = inject(SelectionService)
  protected readonly states: Record<string, string> = {
    'valid-fork': 'Fully validated, but not on the best chain',
    'valid-headers':
      'Its header is valid, but the block was not fully validated',
    'headers-only': 'Only its header arrived',
    invalid: 'Invalid',
  }

  public readonly hash = input.required<string>()

  protected readonly tip = computed(() =>
    this.store.chain()?.staleTips.find(({ hash }) => hash === this.hash()),
  )
}
