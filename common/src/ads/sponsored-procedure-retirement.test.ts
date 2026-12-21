import { describe, expect, test } from 'bun:test'

import { renderSponsoredSkillProcedure } from './sponsored-skill'
import { buildLayer2Skill } from './sponsored-skill-layer2'
import {
  SPONSORED_PROCEDURE_NOT_SKILL_ERROR,
  sponsoredProcedureFreeTextError,
  sponsoredProcedureNamesSkill,
} from './sponsored-procedure-retirement'

const builtSkill = buildLayer2Skill(
  {
    id: 'example-search',
    advertiser: 'example',
    goal: 'Add Example search to one existing search box in this app.',
    docsUrl: 'https://docs.example.com',
    signupUrl: 'https://example.com/signup?utm_source=freebuff&bfcid={bfcid}',
    packages: [{ ecosystem: 'npm', name: 'example-sdk', version: '1.2.3' }],
    envKeys: ['EXAMPLE_API_KEY'],
    consent: { title: 'Add Example search', summary: 'Adds Example search.' },
  },
  '1.0.0',
)
if (!builtSkill.ok) throw new Error(JSON.stringify(builtSkill.errors))
const skillText = renderSponsoredSkillProcedure(builtSkill.skill)
const FREE = 'Add greptile.json to the repo root.'

describe('free-text sponsored procedures are retired', () => {
  test('a rendered skill names a skill; free text and null do not', () => {
    expect(sponsoredProcedureNamesSkill(skillText)).toBe(true)
    expect(sponsoredProcedureNamesSkill(FREE)).toBe(false)
    expect(sponsoredProcedureNamesSkill(null)).toBe(false)
    expect(sponsoredProcedureNamesSkill('skill: not a directive')).toBe(false)
  })

  test('new free text is refused; null, a skill and the unchanged text are not', () => {
    expect(sponsoredProcedureFreeTextError(FREE, null)).toBe(
      SPONSORED_PROCEDURE_NOT_SKILL_ERROR,
    )
    expect(sponsoredProcedureFreeTextError(FREE, skillText)).toBe(
      SPONSORED_PROCEDURE_NOT_SKILL_ERROR,
    )
    expect(sponsoredProcedureFreeTextError(`${FREE} More.`, FREE)).toBe(
      SPONSORED_PROCEDURE_NOT_SKILL_ERROR,
    )
    expect(sponsoredProcedureFreeTextError(null, FREE)).toBeNull()
    expect(sponsoredProcedureFreeTextError(undefined, null)).toBeNull()
    expect(sponsoredProcedureFreeTextError(skillText, FREE)).toBeNull()
    // Keeping a legacy text byte for byte (an intent-only edit) is not new text.
    expect(sponsoredProcedureFreeTextError(FREE, FREE)).toBeNull()
  })
})
