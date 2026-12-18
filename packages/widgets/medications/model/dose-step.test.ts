import { describe, expect, it } from 'vitest'

import { stepDose } from './dose-step'

describe('stepDose', () => {
  it('steps whole units from one up and quarters below one', () => {
    expect(stepDose(2, 1)).toBe(3)
    expect(stepDose(2, -1)).toBe(1)
    expect(stepDose(1, -1)).toBe(0.75)
    expect(stepDose(0.5, 1)).toBe(0.75)
    expect(stepDose(0.75, 1)).toBe(1)
  })

  it('stays inside the course range', () => {
    expect(stepDose(0.25, -1)).toBe(0.25)
    expect(stepDose(100, 1)).toBe(100)
  })
})
