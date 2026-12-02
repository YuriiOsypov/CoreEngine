import { describe, expect, it } from 'vitest'
import {
  clearBookingPractitionerLocks,
  withBookingPractitionerLock,
} from './bookingLock.js'

describe('withBookingPractitionerLock', () => {
  it('serializes work for the same practitioner without dropping the second call', async () => {
    clearBookingPractitionerLocks()
    const order: string[] = []
    const first = withBookingPractitionerLock('p1', async () => {
      order.push('a-start')
      await new Promise((r) => setTimeout(r, 30))
      order.push('a-end')
      return 'a'
    })
    const second = withBookingPractitionerLock('p1', async () => {
      order.push('b-start')
      order.push('b-end')
      return 'b'
    })
    await expect(Promise.all([first, second])).resolves.toEqual(['a', 'b'])
    expect(order).toEqual(['a-start', 'a-end', 'b-start', 'b-end'])
  })

  it('allows concurrent work for different practitioners', async () => {
    clearBookingPractitionerLocks()
    let bothRunning = false
    let aRunning = false
    const a = withBookingPractitionerLock('p-a', async () => {
      aRunning = true
      await new Promise((r) => setTimeout(r, 40))
      aRunning = false
      return 'a'
    })
    const b = withBookingPractitionerLock('p-b', async () => {
      await new Promise((r) => setTimeout(r, 5))
      bothRunning = aRunning
      return 'b'
    })
    await expect(Promise.all([a, b])).resolves.toEqual(['a', 'b'])
    expect(bothRunning).toBe(true)
  })
})
