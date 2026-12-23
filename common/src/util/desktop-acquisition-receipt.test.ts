import { expect, test } from 'bun:test'
import {
  DESKTOP_RECEIPT_PLATFORMS,
  DESKTOP_INSTALLER_CODE_ALPHABET,
  desktopInstallerCodeName,
  extractDesktopAcquisitionReceipt,
  extractDesktopInstallerCode,
  isDesktopInstallerCode,
  parseDesktopAcquisitionReceipt,
} from './desktop-acquisition-receipt'

const ID = '9ba081d8-8090-489e-a445-5a604cd144af'
const ISSUED = Math.floor(Date.parse('2026-10-18T20:00:00Z') / 1_000)
const token = (platform = 'linux') =>
  `v1.${ID}.${ISSUED.toString(36)}.${platform}.${'a'.repeat(43)}`

test('the public syntax parser accepts each release key without pretending to verify its HMAC', () => {
  for (const platform of DESKTOP_RECEIPT_PLATFORMS) {
    expect(parseDesktopAcquisitionReceipt(token(platform))).toEqual({
      acquisition_id: ID,
      issued_at: ISSUED,
      platform,
      token: token(platform),
    })
  }
})

test('receipt syntax rejects identity strings, noncanonical timestamps and trailing data', () => {
  for (const malformed of [
    undefined,
    {},
    'person@example.com',
    token('unsupported'),
    `${token()}\n`,
    `${token()} `,
    token().replace(ID, '00000000-0000-0000-0000-000000000000'),
    token().replace(ISSUED.toString(36), `0${ISSUED.toString(36)}`),
    token().slice(0, -1),
    `${token()}=`,
    token().replace('v1.', 'v0.'),
  ]) {
    expect(parseDesktopAcquisitionReceipt(malformed)).toBeNull()
  }
})

test('filename receipts survive browser collision suffixes across Linux installer formats', () => {
  for (const extension of ['AppImage', 'deb']) {
    for (const collision of ['', ' (1)', ' (42)']) {
      const basename = `Freebuff Installer--fb_${token()}${collision}.${extension}`
      expect(
        extractDesktopAcquisitionReceipt(`/downloads/${basename}`),
      ).toEqual(parseDesktopAcquisitionReceipt(token()))
    }
  }
  expect(extractDesktopAcquisitionReceipt('Freebuff Installer.AppImage')).toBeNull()
  expect(
    extractDesktopAcquisitionReceipt(`Freebuff--fb_${token()}.AppImage.untrusted`),
  ).toBeNull()
})

test('short installer codes name each filename-only installer and parse back', () => {
  expect(
    desktopInstallerCodeName('Freebuff-1.2.3-linux-x86_64.AppImage', 'k7m2qx'),
  ).toBe('Freebuff-k7m2qx.AppImage')
  expect(
    desktopInstallerCodeName('Freebuff-1.2.3-linux-amd64.deb', 'k7m2qx'),
  ).toBe('Freebuff-k7m2qx.deb')
  expect(
    desktopInstallerCodeName('Freebuff-1.2.3-win-x64.exe', 'k7m2qx'),
  ).toBeNull()
  expect(
    desktopInstallerCodeName('Freebuff-1.2.3-linux-x86_64.AppImage', 'k7m2q1'),
  ).toBeNull()
  for (const name of [
    '/tmp/Freebuff-k7m2qx.AppImage',
    'Freebuff-k7m2qx (12).AppImage',
    '/tmp/Freebuff-k7m2qx.deb',
  ])
    expect(extractDesktopInstallerCode(name)).toBe('k7m2qx')
  for (const name of [
    'Freebuff-k7m2qx.AppImage.untrusted',
    'Freebuff-k7m2qx copy.AppImage',
    'Freebuff-K7M2QX.AppImage',
    'Freebuff-k7m2qxx.AppImage',
    'Freebuff-1.2.3-linux-x64.AppImage',
  ])
    expect(extractDesktopInstallerCode(name)).toBeNull()
  // Every alphabet symbol is a valid code character, and nothing else is.
  expect(DESKTOP_INSTALLER_CODE_ALPHABET).toHaveLength(32)
  expect(
    isDesktopInstallerCode(DESKTOP_INSTALLER_CODE_ALPHABET.slice(0, 6)),
  ).toBe(true)
  for (const ambiguous of ['0', '1', 'l', 'o'])
    expect(isDesktopInstallerCode(`abcde${ambiguous}`)).toBe(false)
})
