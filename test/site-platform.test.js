// The website's guess at the visitor's computer, which picks the first download button.
import test from 'node:test'
import assert from 'node:assert/strict'
import { detectPlatform, macChip } from '../site/src/platform.ts'

const UA = {
  safariMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  edgeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  firefoxUbuntu: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  chromeOS: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  iPhone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
}

test('the user agent names the computer', () => {
  assert.equal(detectPlatform(UA.safariMac), 'mac')
  assert.equal(detectPlatform(UA.edgeWin), 'win')
  assert.equal(detectPlatform(UA.firefoxUbuntu), 'linux')
  assert.equal(detectPlatform(UA.chromeOS), 'linux')
})

test("Chromium's platform hint wins over the user agent", () => {
  assert.equal(detectPlatform(UA.safariMac, 'Windows'), 'win')
  assert.equal(detectPlatform(UA.edgeWin, 'macOS'), 'mac')
  assert.equal(detectPlatform('', 'Linux'), 'linux')
  assert.equal(detectPlatform('', 'Chrome OS'), 'linux')
})

test('phones, and anything unknown, get the Mac download first', () => {
  assert.equal(detectPlatform(UA.iPhone), 'mac')
  assert.equal(detectPlatform(UA.android), 'mac')
  assert.equal(detectPlatform(UA.android, 'Android'), 'mac')
  assert.equal(detectPlatform(''), 'mac')
  assert.equal(detectPlatform('', ''), 'mac')
})

test('the Mac chip: only an x86 hint means Intel', () => {
  assert.equal(macChip('x86'), 'x64')
  assert.equal(macChip('arm'), 'arm64')
  assert.equal(macChip(''), 'arm64')
  assert.equal(macChip(undefined), 'arm64')
})
