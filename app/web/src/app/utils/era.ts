import { ERA_COLORS } from '@observatory/scene/contract'

export const eraColor = (era: number) =>
  ERA_COLORS[Math.min(era, ERA_COLORS.length - 1)]

/** New satoshis per block. */
export const eraSubsidy = (era: number) => Math.floor(5e9 / 2 ** era)
