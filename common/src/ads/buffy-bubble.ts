/**
 * Buffy chat's sponsored message bubble: an advertiser's reviewed creative
 * drawn as one of Buffy's own message bubbles, after a finished reply the
 * user started (never after a turn Buffy began on its own).
 *
 * Three looks, each its own placement so advertisers buy and report them
 * apart. The Buffy thread asks for all three in ONE request and the server
 * fills and records at most one of them, the best-ranked fill, so one drawn
 * bubble is one served ad.
 */

const BUFFY_BUBBLE_FORMATS = ['text', 'image', 'carousel'] as const
type BuffyBubbleFormat = (typeof BUFFY_BUBBLE_FORMATS)[number]

/** The Desktop source id of each look (surface `cli_chat`). */

/** The id the web workspace's Buffy thread requests (surface `freebuff_web_chat`). */
export const BUFFY_BUBBLE_WEB_PLACEMENTS = {
  text: 'Desktop-Buffy-Bubble:web',
  image: 'Desktop-Buffy-Bubble-Image:web',
  carousel: 'Desktop-Buffy-Bubble-Carousel:web',
} as const satisfies Record<BuffyBubbleFormat, string>

/** The order the thread asks in: the richest look that fills wins a tie. */

/** A carousel holds this many cards, inclusive. */

/** A card title is one short line under its picture. */

/** One carousel card as served to the client. */
type BuffyBubbleServedCard = {
  /** 0-based, unique within the ad, in display order. */
  position: number
  title: string
  /** The destination shown and opened. */
  url: string
  /** A first-party click capability that also carries `position`. */
  clickUrl: string
  imageUrl: string
}

/** The bubble fields a served ad carries beyond the usual inline ones. */
type BuffyBubbleServedFields = {
  sponsorName: string
  /** Image look: the creative's hero image. */
  heroImageUrl?: string
  /** Carousel look: 2 to 5 cards, ordered by `position`. */
  cards?: BuffyBubbleServedCard[]
}

/** The per-day ad session for Buffy's one endless thread, in Pacific time,
 *  so frequency caps and opportunity ids reset daily instead of lasting the
 *  account's lifetime. */
