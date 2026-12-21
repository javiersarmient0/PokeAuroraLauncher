const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs-extra')
const os = require('os')
const path = require('path')

const { REMOTE_DISTRO_URLS, MIRROR_DISTRO_URL, publishedAt, pullFirstValid, readBundledDistribution } = require('../app/assets/js/distrofetch')

const identity = data => data

test('remote urls are own domain first, GitHub mirror second', () => {
    assert.deepEqual(REMOTE_DISTRO_URLS, [
        'https://launcher.pokeaurora.com/distribution.json',
        'https://github.com/Rey112-spec/PokeAuroraDistribucion/releases/latest/download/distribution.json'
    ])
    assert.equal(REMOTE_DISTRO_URLS[1], MIRROR_DISTRO_URL)
})

test('publishedAt reads the stamp and treats missing or bad stamps as 0', () => {
    assert.equal(publishedAt({ pokeauroraPublished: '2026-12-17T10:17:00Z' }), Date.parse('2026-12-17T10:17:00Z'))
    assert.equal(publishedAt({}), 0)
    assert.equal(publishedAt({ pokeauroraPublished: 'ayer' }), 0)
    assert.equal(publishedAt(null), 0)
})

const known = Date.parse('2026-12-17T00:00:00Z')

test('the first url is trusted even without a stamp', async () => {
    const result = await pullFirstValid(['main', 'mirror'], async url => ({ data: { from: url } }), identity, known)
    assert.equal(result.url, 'main')
})

test('skips an older backup distribution and tries the next url', async () => {
    const data = { b: { pokeauroraPublished: '2026-11-20T00:00:00Z' }, c: { pokeauroraPublished: '2026-12-19T00:00:00Z' } }
    const result = await pullFirstValid(['main', 'b', 'c'], async url => { if(url === 'main') throw new Error('blocked'); return { data: data[url] } }, identity, known)
    assert.equal(result.url, 'c')
    assert.deepEqual(result.stale, ['b'])
})

test('an unstamped backup is stale once a stamped copy is known', async () => {
    const result = await pullFirstValid(['main', 'b'], async url => ({ data: url === 'main' ? null : { old: true } }), identity, known)
    assert.deepEqual(result, { data: null, url: null, stale: ['b'] })
})

test('a backup with the same stamp as the known one is accepted', async () => {
    const result = await pullFirstValid(['main', 'b'], async url => ({ data: url === 'main' ? null : { pokeauroraPublished: '2026-12-17T00:00:00Z' } }), identity, known)
    assert.equal(result.url, 'b')
})

test('uses first url when valid', async () => {
    const seen = []
    const result = await pullFirstValid(['a', 'b'], async url => { seen.push(url); return { data: { from: url } } }, identity)
    assert.deepEqual(result, { data: { from: 'a' }, url: 'a', stale: [] })
    assert.deepEqual(seen, ['a'])
})

test('skips url returning null data', async () => {
    const result = await pullFirstValid(['a', 'b'], async url => ({ data: url === 'a' ? null : { from: url } }), identity)
    assert.deepEqual(result, { data: { from: 'b' }, url: 'b', stale: [] })
})

test('skips url that throws', async () => {
    const result = await pullFirstValid(['a', 'b'], async url => { if(url === 'a') throw new Error('net'); return { data: { from: url } } }, identity)
    assert.equal(result.url, 'b')
})

test('skips url whose data fails sanitize', async () => {
    const sanitize = data => { if(data.from === 'a') throw new Error('bad'); return { ...data, ok: true } }
    const result = await pullFirstValid(['a', 'b'], async url => ({ data: { from: url } }), sanitize)
    assert.deepEqual(result, { data: { from: 'b', ok: true }, url: 'b', stale: [] })
})

test('returns null when all fail', async () => {
    const result = await pullFirstValid(['a', 'b'], async () => ({ data: null }), identity)
    assert.deepEqual(result, { data: null, url: null, stale: [] })
})

test('readBundledDistribution returns sanitized object', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-bundle-'))
    await fs.outputJson(path.join(dir, 'assets', 'distribution.fallback.json'), { servers: [{ id: 's', address: 'x' }] })
    const result = readBundledDistribution(dir, data => ({ ...data, sanitized: true }))
    assert.equal(result.sanitized, true)
    await fs.remove(dir)
})

test('readBundledDistribution returns null for missing dir or bad data', async () => {
    assert.equal(readBundledDistribution(path.join(os.tmpdir(), 'pa-no-such-dir'), identity), null)
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-bundle-'))
    await fs.outputJson(path.join(dir, 'assets', 'distribution.fallback.json'), { servers: [] })
    assert.equal(readBundledDistribution(dir, () => { throw new Error('bad') }), null)
    await fs.remove(dir)
})
