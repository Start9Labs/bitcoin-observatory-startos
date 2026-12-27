import { Component } from '@angular/core'
import { RouterOutlet } from '@angular/router'
import { BITCOIN_COLOR } from '@observatory/scene/contract'
import { TuiRoot } from '@taiga-ui/core'

@Component({
  selector: 'app-root',
  template: '<tui-root><router-outlet /></tui-root>',
  styles: `
    :host {
      --tui-background-accent-1-hover: color-mix(
        in srgb,
        var(--tui-background-accent-1) 85%,
        white
      );
      --tui-background-accent-1-pressed: color-mix(
        in srgb,
        var(--tui-background-accent-1) 85%,
        black
      );
      --tui-text-action: var(--tui-background-accent-1);
      --tui-text-action-hover: var(--tui-background-accent-1-hover);
      --tui-text-primary-on-accent-1: var(--tui-background-base);
    }

    :host,
    tui-root {
      display: block;
      block-size: 100%;
    }
  `,
  host: { '[style.--tui-background-accent-1]': 'accent' },
  imports: [RouterOutlet, TuiRoot],
})
export class App {
  protected readonly accent = BITCOIN_COLOR
}
