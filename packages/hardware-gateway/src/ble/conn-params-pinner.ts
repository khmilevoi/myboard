import { execFile } from 'node:child_process'

import type { BleAddress } from '@shared/hardware/models'

import { DEFAULT_MGMT_HELPER } from '../config'
import { BleOperationError, TransportUnavailableError } from '../errors'
import type { ConnectionParams } from './transport'

// BlueZ has no D-Bus API for LE connection parameters, and Node cannot open AF_BLUETOOTH sockets,
// so pinning runs native/mgmt-conn-params.c: one MGMT Load Connection Parameters on the HCI control
// channel. It needs CAP_NET_ADMIN and the host network namespace (the gateway container runs with
// --net=host --cap-add NET_ADMIN).

export type ConnParamsPinner = (args: {
  adapterIndex: number
  address: BleAddress
  addressType: 'public' | 'random'
  params: ConnectionParams
}) => Promise<void | TransportUnavailableError | BleOperationError>

const HELPER_TIMEOUT_MS = 10_000

export function makeMgmtHelperPinner(helperPath: string = DEFAULT_MGMT_HELPER): ConnParamsPinner {
  return ({ adapterIndex, address, addressType, params }) =>
    new Promise((resolve) => {
      const args = [
        String(adapterIndex),
        address,
        addressType,
        String(params.minInterval),
        String(params.maxInterval),
        String(params.latency),
        String(params.supervisionTimeout),
      ]
      execFile(helperPath, args, { timeout: HELPER_TIMEOUT_MS }, (error, _stdout, stderr) => {
        if (!error) return resolve()
        const detail = String(stderr).trim() || error.message
        const code = (error as { code?: unknown }).code
        if (code === 'ENOENT' || code === 'EACCES') {
          return resolve(
            new TransportUnavailableError({ reason: `${helperPath} is missing`, cause: error }),
          )
        }
        // Exit 2: the socket or the command was refused, almost always a missing CAP_NET_ADMIN.
        if (code === 2) {
          return resolve(
            new TransportUnavailableError({
              reason: `MGMT socket refused (needs CAP_NET_ADMIN and host network): ${detail}`,
              cause: error,
            }),
          )
        }
        resolve(new BleOperationError({ operation: `pin connection parameters: ${detail}` }))
      })
    })
}
