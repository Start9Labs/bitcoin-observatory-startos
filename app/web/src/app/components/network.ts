import { Component, computed, input } from '@angular/core'
import { type Network, NETWORKS } from '@observatory/scene/api'
import { NETWORK_COLORS } from '@observatory/scene/contract'
import { tuiDirectiveBinding } from '@taiga-ui/cdk'
import { TuiStatus } from '@taiga-ui/kit'

export const networkColor = (network: Network) =>
  NETWORK_COLORS[NETWORKS.indexOf(network)]

@Component({
  selector: '[appNetwork]',
  template: '{{ names[network()] }}<ng-content />',
  hostDirectives: [TuiStatus],
})
export class NetworkLabel {
  protected readonly names = {
    ipv4: 'IPv4',
    ipv6: 'IPv6',
    onion: 'Tor',
    i2p: 'I2P',
    cjdns: 'CJDNS',
  }

  public readonly network = input.required<Network>({ alias: 'appNetwork' })

  protected readonly status = tuiDirectiveBinding(
    TuiStatus,
    'tuiStatus',
    computed(() => networkColor(this.network())),
  )
}
