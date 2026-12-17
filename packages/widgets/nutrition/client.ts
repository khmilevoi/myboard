import { healthModule } from 'module-health'
import { defineWidgetClient } from 'widget-sdk/define-widget-client'

export const nutritionWidget = defineWidgetClient({
  title: 'Питание',
  description: 'Неделя: съедено, остаток и тренировки',
  defaultSize: { w: 4, h: 8, minW: 2, minH: 2 },
  icon: 'Utensils',
  group: 'health',
  modules: [healthModule],
  loadComponent: async () => {
    const { Nutrition } = await import('./ui/Nutrition')
    return { default: Nutrition }
  },
})

export default nutritionWidget
