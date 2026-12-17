import { wrap } from '@reatom/core'
import { Lock, Plus, X } from 'lucide-react'
import { reatomMemo } from 'widget-sdk/reatom/reatom-memo'
import { Button } from 'widget-sdk/ui/button'
import { Input } from 'widget-sdk/ui/input'
import { Popover, PopoverArrow, PopoverContent, PopoverTrigger } from 'widget-sdk/ui/popover'

import { WIDGET_ICONS, type WidgetIconName } from '@/widget-registry/model/registry'

import {
  catalogQuery,
  closeAddWidgetMenu,
  filteredWidgetTypes,
  groupedWidgetTypes,
  isAddWidgetMenuOpen,
  openAddWidgetMenu,
} from '../model/add-widget-menu-model'
import { addInstance } from '../model/board-model'

import styles from './AddWidgetMenu.module.css'

export const AddWidgetMenu = reatomMemo(() => {
  const open = isAddWidgetMenuOpen()
  const query = catalogQuery()
  const types = filteredWidgetTypes()
  const groups = groupedWidgetTypes()

  return (
    <Popover
      open={open}
      onOpenChange={wrap((next: boolean) => (next ? openAddWidgetMenu() : closeAddWidgetMenu()))}
    >
      <PopoverTrigger asChild>
        <Button className={styles.trigger} aria-label="Добавить виджет">
          <Plus size={16} strokeWidth={2.4} aria-hidden />
          <span className={styles.triggerLabel}>Добавить виджет</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={10}
        className={styles.panel}
        onOpenAutoFocus={wrap((event: Event) => event.preventDefault())}
      >
        <div className={styles.head}>
          <span className={styles.headTitle}>Каталог виджетов</span>
          <button
            type="button"
            className={styles.close}
            aria-label="Закрыть"
            onClick={wrap(() => closeAddWidgetMenu())}
          >
            <X size={16} aria-hidden />
          </button>
        </div>

        <search className={styles.search}>
          <Input
            value={query}
            placeholder="Поиск виджетов"
            onChange={wrap((event) => catalogQuery.set(event.target.value))}
          />
        </search>

        <div className={styles.count}>Доступные · {types.length}</div>

        <div className={styles.list}>
          {groups.map((group) => (
            <section
              key={group.id}
              className={styles.group}
              aria-labelledby={`catalog-group-${group.id}`}
            >
              <h3 id={`catalog-group-${group.id}`} className={styles.groupTitle}>
                {group.title}
              </h3>
              <ul className={styles.groupList}>
                {group.types.map((type) => {
                  const Icon = WIDGET_ICONS[type.icon as WidgetIconName] ?? Plus
                  return (
                    <li key={type.id} className={styles.row}>
                      <span className={styles.tile}>
                        <Icon size={18} strokeWidth={2} aria-hidden />
                      </span>
                      <span className={styles.meta}>
                        <span className={styles.title}>{type.title}</span>
                        <span className={styles.desc}>{type.description}</span>
                      </span>
                      <button
                        type="button"
                        className={styles.add}
                        aria-label={`Добавить: ${type.title}`}
                        onClick={wrap(() => {
                          const result = addInstance(type.id)
                          if (result instanceof Error) {
                            console.warn('Add widget failed:', result.message)
                            return
                          }
                          closeAddWidgetMenu()
                        })}
                      >
                        <Plus size={16} strokeWidth={2.4} aria-hidden />
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>

        <div className={styles.footer}>
          <Lock size={13} aria-hidden />
          Каждый виджет работает изолированно
        </div>
        <PopoverArrow className={styles.arrow} />
      </PopoverContent>
    </Popover>
  )
}, 'AddWidgetMenu')
