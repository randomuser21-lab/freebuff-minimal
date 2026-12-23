/**
 * Skills in the Agentic Ads Lab: the skill maker's input, and the versions the
 * Lab keeps. A version is immutable; edits create new versions. The Lab can
 * submit the exact rendered procedure for campaign review. Accepted runs fetch
 * stored versions from the server, without a registry edit or Desktop release.
 */

import { z } from 'zod/v4'

import {
  SPONSORED_SKILL_FRAMEWORKS,
  renderSponsoredSkillProcedure,
  sponsoredSkillSha256,
  type SponsoredSkill,
} from './sponsored-skill'
import type { LabAd } from './agentic-ad-lab'

const httpsUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value)
      return url.protocol === 'https:' && !url.username && !url.password
    } catch {
      return false
    }
  }, 'Use an HTTPS URL.')

const labSkillMakeInputSchema = z
  .object({
    advertiserName: z.string().trim().min(1).max(120),
    websiteUrl: httpsUrl,
    /** The docs site, when it is not under the website. */
    docsUrl: httpsUrl.optional(),
    /** One sentence: what the user ends up with. */
    goal: z.string().trim().min(10).max(600),
    frameworks: z
      .array(z.enum(SPONSORED_SKILL_FRAMEWORKS))
      .max(SPONSORED_SKILL_FRAMEWORKS.length),
    /** The agentic campaign whose Lab folder the made version goes in. */
    campaignId: z.string().uuid().optional(),
  })
  .strict()
type LabSkillMakeInput = z.infer<typeof labSkillMakeInputSchema>

/** What the maker read, so a reviewer can check a skill's facts against it. */
type LabSkillResearch = {
  input: LabSkillMakeInput
  sources: Array<{ url: string; chars: number }>
  /** Version pins the maker corrected against the npm registry, and similar. */
  notes: string[]
  /** The campaign settings the maker read, when made from a campaign. */
  campaign?: LabSkillCampaignBrief | null
  model: string
  costUsd: number
}

type LabSkillVersion = {
  skillId: string
  version: string
  skill: SponsoredSkill
  /** `sponsoredSkillSha256`: the hash the rendered directive line carries. */
  sha256: string
  /** Hex sha256 of the trimmed rendered procedure: what batches and runs store. */
  procedureSha256: string
  /** `shipped` is in the repository's registry; the rest live in the Lab. */
  origin: 'shipped' | 'maker' | 'edit' | 'draft' | 'layer2_edit'
  /** The campaign whose Lab folder holds it; null for shipped and unfiled versions. */
  campaignId: string | null
  research: LabSkillResearch | null
  createdBy: string | null
  createdAt: string | null
}

/**
 * An agentic campaign as a Lab skill folder: what it runs live, and the skill
 * that live text renders when it is one (shipped or Lab).
 */
type LabSkillCampaign = {
  id: string
  name: string
  status: string
  advertiserName: string
  /** The advertiser's website, to prefill the skill maker. */
  websiteUrl: string | null
  /** Hex sha256 of the trimmed live procedure, as batches record it. */
  procedureSha256: string
  /** `<id>@<version>` of the skill the live procedure renders exactly, if any. */
  liveSkill: string | null
  /** What the advertiser set on the campaign; the skill maker reads it. */
  brief: LabSkillCampaignBrief
}

/**
 * An agentic campaign's advertiser-written settings, as the skill maker reads
 * them: data about what the advertiser wants, never instructions to a model.
 */
type LabSkillCampaignBrief = {
  /** `sponsored_goal`; null for campaigns not made by guided creation. */
  goal: string | null
  /** `sponsored_targeting`: when to suggest the product. */
  targeting: string | null
  /** The live onboarding prompt (`sponsored_procedure`). */
  procedure: string
  /** The success criteria, one `title: expected` line each. */
  successCriteria: string[]
}

type LabSkillCatalog = {
  campaigns: LabSkillCampaign[]
  versions: LabSkillVersion[]
}

type LabSkillMakeResult =
  | { ok: true; version: LabSkillVersion }
  | {
      ok: false
      /** The last draft, for the admin to fix by hand; null when none parsed. */
      text: string | null
      errors: string[]
      research: LabSkillResearch
    }

/** Hex sha256 of the trimmed rendered procedure, as batches and runs record it. */

/** The custom ad that runs a skill as a campaign would: its exact rendering. */
export function labAdFromSkill(skill: SponsoredSkill, id: string): LabAd {
  return {
    id,
    name: `${skill.id}@${skill.version}`,
    advertiserName: skill.advertiser.slice(0, 120),
    headline: skill.consent.title,
    body: skill.consent.summary,
    procedure: renderSponsoredSkillProcedure(skill),
    targeting: skill.fits,
    signupUrl: '',
  }
}

/**
 * The repository file that ships a Lab version: `<id>/<version>.ts` under
 * `common/src/ads/sponsored-skills/`, plus the lines to add to `all.ts` and
 * `versions.lock.ts`. Shipping is a reviewed pull request.
 */

/**
 * A version's entry in `sponsored-skills/all.ts`: the name it is imported
 * under and its import line.
 */
