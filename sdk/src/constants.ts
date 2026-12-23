import { env, IS_DEV, IS_TEST, IS_PROD } from '@codebuff/common/env'

import { getRuntimeAppUrlFromEnv } from './env'

export { IS_DEV, IS_TEST, IS_PROD }

export const CODEBUFF_BINARY = 'codebuff'

/**
 * API requests must go to the canonical `www` host: `codebuff.com` answers with
 * a 301 to `www.codebuff.com`, and `fetch` strips the `Authorization` header
 * on a cross-origin redirect, turning every bearer-authenticated call into a
 * 401. Normalize the apex here so a stale or overridden URL cannot reintroduce
 * that redirect.
 */
export function normalizeWebsiteUrl(value: string): string {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && url.hostname === 'codebuff.com') {
      url.hostname = 'www.codebuff.com'
    }
    return url.toString().replace(/\/$/, '')
  } catch {
    return value.replace(/\/$/, '')
  }
}

/** URL baked in at bundle time (CLI / local dev shell). */
const bundledWebsiteUrl = normalizeWebsiteUrl(env.NEXT_PUBLIC_CODEBUFF_APP_URL)

/**
 * Resolve the Codebuff backend base URL at call time. Remote hosts that bundle
 * the SDK (Convex Node actions, Next server routes) must not rely on the
 * bundle-time value: esbuild can inline a dev-machine localhost URL that the
 * remote runtime cannot reach. Deployment env wins when present.
 */
export function getWebsiteUrl(): string {
  return normalizeWebsiteUrl(getRuntimeAppUrlFromEnv() ?? bundledWebsiteUrl)
}

/** @deprecated Prefer {@link getWebsiteUrl} for runtime resolution. */
export const WEBSITE_URL = bundledWebsiteUrl
