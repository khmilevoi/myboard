import type { HardwareModel } from '@shared/hardware/models'

import type { HardwareInfo } from '../ble/transport'
import type { HardwareDriver } from './driver'

export type DriverRegistry = {
  recognize(info: HardwareInfo): HardwareModel | null
  get(model: HardwareModel): HardwareDriver | null
}

export function makeDriverRegistry(drivers: HardwareDriver[]): DriverRegistry {
  return {
    recognize: (info) => drivers.find((d) => d.recognize(info))?.model ?? null,
    get: (model) => drivers.find((d) => d.model === model) ?? null,
  }
}
