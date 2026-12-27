import { DatePipe, DecimalPipe } from '@angular/common'
import {
  Component,
  computed,
  debounced,
  ElementRef,
  inject,
  linkedSignal,
  resource,
  signal,
  viewChild,
} from '@angular/core'
import { FormsModule } from '@angular/forms'
import type { SearchResponse, SearchResult } from '@observatory/scene/api'
import { search } from '@observatory/scene/feed'
import {
  TUI_BREAKPOINT,
  TuiDataList,
  TuiDropdown,
  TuiInput,
  TuiLoader,
  TuiTitle,
} from '@taiga-ui/core'

import { NetworkLabel } from '../../components/network'
import { BtcPipe, ShortenPipe } from '../../pipes/format'
import { AuthService } from '../../services/auth.service'
import { SelectionService } from '../../services/selection.service'
import { isTyping } from '../../utils/typing'

@Component({
  selector: 'app-search',
  template: `
    <tui-textfield
      iconStart="@tui.search"
      tuiTextfieldSize="s"
      [open]="open() && !!wanted()"
      (openChange)="open.set($event)"
    >
      <input
        #field
        aria-label="Search"
        autocomplete="off"
        [placeholder]="
          breakpoint() === 'mobile'
            ? 'Search'
            : 'Block, transaction, address or peer'
        "
        spellcheck="false"
        title="Search (/)"
        tuiInput
        [(ngModel)]="query"
        (focus)="open.set(true); field.select()"
        (keydown.enter.prevent)="first()"
        (keydown.escape)="close()"
        (ngModelChange)="open.set(true)"
      />
      <ng-container *tuiDropdown>
        @if (groups().length) {
          <tui-data-list size="m">
            @for (group of groups(); track group.kind) {
              <tui-opt-group [label]="group.label">
                @for (result of group.results; track $index) {
                  <button tuiOption type="button" (click)="choose(result)">
                    <span tuiTitle>
                      @switch (result.kind) {
                        @case ('block') {
                          <span class="g-mono">
                            {{ result.height | number }}
                          </span>
                          <span tuiSubtitle class="g-secondary">
                            {{ result.time * 1000 | date: 'd MMM y, HH:mm' }},
                            {{ result.txCount | number }} tx,
                            {{ result.hash.slice(-8) }}
                          </span>
                        }
                        @case ('tx') {
                          <span class="g-mono">
                            {{
                              result.txid
                                | shorten: (breakpoint() === 'mobile' ? 18 : 28)
                            }}
                          </span>
                          <span tuiSubtitle class="g-secondary">
                            @if (result.height === null) {
                              In the mempool
                            } @else {
                              Block {{ result.height | number }},
                              {{ result.confirmations | number }} confirmations
                            }
                          </span>
                        }
                        @case ('bitcoinAddress') {
                          <span class="g-mono">
                            {{
                              result.address
                                | shorten: (breakpoint() === 'mobile' ? 18 : 28)
                            }}
                          </span>
                          <span tuiSubtitle class="g-secondary">
                            {{ result.balance | btc }},
                            {{ result.txCount | number }}
                            {{
                              result.txCount === 1
                                ? 'transaction'
                                : 'transactions'
                            }}
                          </span>
                        }
                        @case ('peer') {
                          <span class="g-mono">
                            {{
                              result.addr
                                | shorten: (breakpoint() === 'mobile' ? 18 : 32)
                            }}
                          </span>
                          <span tuiSubtitle class="g-secondary">
                            <span [appNetwork]="result.network"></span>
                            {{ result.subver }}
                          </span>
                        }
                        @case ('address') {
                          <span class="g-mono">
                            {{
                              result.address
                                | shorten: (breakpoint() === 'mobile' ? 18 : 32)
                            }}
                          </span>
                          <span tuiSubtitle class="g-secondary">
                            <span [appNetwork]="result.network"></span>
                            {{ result.port ? 'Port ' + result.port : '' }}
                          </span>
                        }
                      }
                    </span>
                  </button>
                }
              </tui-opt-group>
            }
          </tui-data-list>
        } @else {
          <p class="g-secondary">
            @if (found.error()) {
              Search is not answering
            } @else if (shown(); as response) {
              {{ response.note || 'Nothing found' }}
            } @else if (searchable(query())) {
              <tui-loader size="s" />
            } @else {
              Type at least three characters
            }
          </p>
        }
      </ng-container>
    </tui-textfield>
  `,
  styles: `
    :host {
      display: block;
      inline-size: 19rem;
    }

    p {
      margin: 0;
      padding: 0.75rem 1rem;
      font: var(--tui-typography-body-s);
    }
  `,
  host: { '(document:keydown)': 'shortcut($event)' },
  imports: [
    BtcPipe,
    DatePipe,
    DecimalPipe,
    FormsModule,
    NetworkLabel,
    ShortenPipe,
    TuiDataList,
    TuiDropdown,
    TuiInput,
    TuiLoader,
    TuiTitle,
  ],
})
export class Search {
  private readonly auth = inject(AuthService)
  private readonly selection = inject(SelectionService)
  private readonly field =
    viewChild.required<ElementRef<HTMLInputElement>>('field')

  protected readonly breakpoint = inject(TUI_BREAKPOINT)
  protected readonly open = signal(false)
  protected readonly query = signal('')
  protected readonly wanted = computed(() => this.query().trim())
  protected readonly settled = debounced(this.wanted, 250)

  protected readonly found = resource({
    params: () =>
      this.searchable(this.settled.value()) ? this.settled.value() : undefined,
    loader: ({ params, abortSignal }) => this.search(params, abortSignal),
  })

  /** The last answer stays up while the next one loads. */
  protected readonly shown = linkedSignal<
    SearchResponse | undefined,
    SearchResponse | undefined
  >({
    source: () => (this.found.hasValue() ? this.found.value() : undefined),
    computation: (response, previous) =>
      response ?? (this.found.isLoading() ? previous?.value : undefined),
  })

  protected readonly groups = computed(
    (results = this.shown()?.results ?? []) =>
      [...new Set(results.map(({ kind }) => kind))].map(kind => ({
        kind,
        label: {
          block: 'Blocks',
          tx: 'Transactions',
          peer: 'Connected peers',
          address: 'Network addresses',
          bitcoinAddress: 'Bitcoin addresses',
        }[kind],
        results: results.filter(result => result.kind === kind),
      })),
  )

  protected searchable(query: string) {
    return /^\d+$|.{3}/.test(query)
  }

  protected async first() {
    const query = this.wanted()
    if (!this.searchable(query)) return
    const response =
      this.settled.value() === query && this.found.hasValue()
        ? this.found.value()
        : await this.search(query).catch(() => null)
    if (response?.results[0] && query === this.wanted())
      this.choose(response.results[0])
  }

  protected choose(result: SearchResult) {
    this.close()
    this.selection.select(result)
  }

  protected close() {
    this.open.set(false)
    this.query.set('')
    this.field().nativeElement.blur()
  }

  protected shortcut(event: KeyboardEvent) {
    if (event.key !== '/' || isTyping(event)) return
    event.preventDefault()
    this.field().nativeElement.focus()
  }

  private search(query: string, signal?: AbortSignal) {
    return this.auth.guard(search(query, '', signal), signal)
  }
}
