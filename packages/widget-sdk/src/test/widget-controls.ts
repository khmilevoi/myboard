import { fireEvent, screen, within } from '@testing-library/react'

type Scope = Pick<ReturnType<typeof within>, 'getByRole'>

/**
 * Opens a widget's «Ещё» (⋯) menu. Radix opens a menu on pointerdown, not on
 * click, and portals it to the body, so the menu is looked up on `screen`.
 */
export async function openWidgetMenu(scope: Scope = screen): Promise<HTMLElement> {
  fireEvent.pointerDown(scope.getByRole('button', { name: 'Ещё' }), { button: 0, ctrlKey: false })
  return screen.findByRole('menu')
}

/** Deletes a widget the way a person does: ⋯ → «Удалить с доски» → «Удалить». */
export async function deleteWidgetViaMenu(scope: Scope = screen): Promise<void> {
  const menu = await openWidgetMenu(scope)
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Удалить с доски' }))
  fireEvent.click(await within(menu).findByRole('menuitem', { name: 'Удалить' }))
}
