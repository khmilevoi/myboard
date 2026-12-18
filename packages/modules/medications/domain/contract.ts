import { defineModuleContract } from '@shared/modules/contracts'

import { medicationsActionSchemas } from './actions'

/**
 * Everything lives in the account scope (`m:medications:a:<accountId>:`): each board account keeps
 * its own course. `shared` is declared only because a module cron needs it; nothing is stored there.
 */
export const medicationsContract = defineModuleContract({
  scopes: ['shared', 'account'],
  actions: medicationsActionSchemas,
})
