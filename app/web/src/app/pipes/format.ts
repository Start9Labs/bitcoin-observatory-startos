import { Pipe, PipeTransform } from '@angular/core'

const SI = ['', 'k', 'M', 'G', 'T', 'P', 'E', 'Z', 'Y']

/** A value with an SI prefix: `904.2 G`. */
@Pipe({ name: 'si' })
export class SiPipe implements PipeTransform {
  transform(value: number, unit = '', digits = 3) {
    const rounded = Number(value.toPrecision(digits))
    const step = Math.min(
      Math.max(0, Math.floor(Math.log10(Math.max(1, rounded)) / 3)),
      SI.length - 1,
    )
    const scaled = (step ? rounded : value) / 1000 ** step
    const fraction = step
      ? Math.max(0, digits - Math.floor(Math.log10(scaled)) - 1)
      : 0
    return `${scaled.toFixed(fraction)} ${SI[step]}${unit}`.trimEnd()
  }
}

const UNITS = [
  ['y', 31_536_000],
  ['d', 86_400],
  ['h', 3600],
  ['m', 60],
  ['s', 1],
] as const

/** Seconds as their two largest units: `4d 3h`. */
@Pipe({ name: 'duration' })
export class DurationPipe implements PipeTransform {
  transform(seconds: number, parts = 2) {
    const total = Math.max(0, Math.floor(seconds))
    const first = UNITS.findIndex(([, size]) => total >= size)
    return first < 0
      ? '0s'
      : UNITS.slice(first, first + parts)
          .map(([unit, size], i) => {
            const count = Math.floor(
              (i ? total % UNITS[first + i - 1][1] : total) / size,
            )
            return `${i && unit !== 'd' ? String(count).padStart(2, '0') : count}${unit}`
          })
          .join(' ')
  }
}

/** The ends of a long address, port kept. */
@Pipe({ name: 'shorten' })
export class ShortenPipe implements PipeTransform {
  transform(address: string, max = 28) {
    return address.length > max
      ? `${address.slice(0, Math.floor(max / 2) - 1)}…${address.slice(-Math.ceil(max / 2))}`
      : address
  }
}

/**
 * A fee rate to three significant digits: `0.17`, `12.4`, `1,250`. Bitcoin's block statistics are
 * `whole`: cut down to an integer, so a 0 there is any rate under 1.
 */
@Pipe({ name: 'feeRate' })
export class FeeRatePipe implements PipeTransform {
  transform(rate: number, whole = false) {
    if (whole && !rate) return '<1'
    return rate.toLocaleString('en-US', {
      maximumFractionDigits: Math.min(
        8,
        Math.max(0, 2 - Math.floor(Math.log10(rate || 1))),
      ),
    })
  }
}

/** Satoshis as bitcoin: `3.125 BTC`. */
@Pipe({ name: 'btc' })
export class BtcPipe implements PipeTransform {
  transform(sats: number) {
    return `${(sats / 1e8).toLocaleString('en-US', { maximumFractionDigits: sats < 1e11 ? 8 : 2 })} BTC`
  }
}
