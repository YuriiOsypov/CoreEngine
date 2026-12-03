import { describe, expect, it } from 'vitest'
import { relatedPickerLabel } from './recordDisplay'

describe('relatedPickerLabel', () => {
  it('uses display template when tokens are populated', () => {
    expect(
      relatedPickerLabel(
        {
          id: '9d8f8fe6-387a-46f4-b0cc-0f8bab046d00',
          first_name: 'Ada',
          last_name: 'Lovelace',
          name: '0001',
        },
        {
          template: '{{first_name}} {{last_name}}',
          displayField: 'first_name',
        },
      ),
    ).toBe('Ada Lovelace')
  })

  it('strips leftover punctuation when a template token is empty', () => {
    expect(
      relatedPickerLabel(
        {
          id: '9d8f8fe6-387a-46f4-b0cc-0f8bab046d00',
          first_name: 'Yuri',
          last_name: '.',
        },
        {
          template: '{{last_name}} {{first_name}}',
          displayField: 'first_name',
        },
      ),
    ).toBe('Yuri')
  })

  it('falls back to system name when template tokens are empty', () => {
    expect(
      relatedPickerLabel(
        {
          id: '9d8f8fe6-387a-46f4-b0cc-0f8bab046d00',
          first_name: '',
          last_name: null,
          name: 'Jane Doe',
          email: 'jane@example.com',
        },
        {
          template: '{{last_name}} {{first_name}}',
          displayField: 'first_name',
        },
      ),
    ).toBe('Jane Doe')
  })

  it('skips auto-number system name and uses email instead', () => {
    const id = '9d8f8fe6-387a-46f4-b0cc-0f8bab046d00'
    expect(
      relatedPickerLabel(
        {
          id,
          first_name: '',
          last_name: '',
          name: '0002',
          email: 'osipov.yuri@gmail.com',
        },
        {
          template: '{{last_name}} {{first_name}}',
          displayField: 'first_name',
        },
      ),
    ).toBe('osipov.yuri@gmail.com')
  })

  it('does not echo the raw id when only email is available', () => {
    const id = '9d8f8fe6-387a-46f4-b0cc-0f8bab046d00'
    expect(
      relatedPickerLabel(
        { id, email: 'jane@example.com' },
        {
          template: '{{last_name}} {{first_name}}',
          displayField: 'first_name',
        },
      ),
    ).toBe('jane@example.com')
  })
})
