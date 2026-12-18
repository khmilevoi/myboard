import { defineModule } from 'widget-runtime/define-module'

import { medicationsContract } from './domain/contract'

export default defineModule({
  ...medicationsContract,
  loadModel: () => import('./model').then((m) => m.makeMedicationsModel),
})
