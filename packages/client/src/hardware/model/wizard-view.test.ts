import { describe, expect, it } from 'vitest'

import { makeGateway, makeHardware, makeSnapshot } from './testing'
import { attachOptions } from './wizard-view'

describe('attachOptions', () => {
  it("titles each slot by the scale's initials or the bound name, the slot number after", () => {
    const snapshot = makeSnapshot(
      [makeGateway()],
      [
        makeHardware({
          profiles: [
            { index: 3, binding: 'none' },
            { index: 1, binding: 'none', initials: 'AB' },
            { index: 2, binding: 'other', initials: 'CD', accountName: 'Олег' },
          ],
        }),
      ],
    )
    expect(attachOptions('h1', snapshot)).toEqual([
      {
        index: 1,
        selectable: true,
        title: 'AB',
        detail: 'профиль 1 · не привязан на этой борде',
      },
      {
        index: 2,
        selectable: false,
        title: 'Олег',
        detail: 'CD · профиль 2 · привязан к другому аккаунту',
      },
      { index: 3, selectable: true, title: 'Профиль 3', detail: 'не привязан на этой борде' },
    ])
  })
})
