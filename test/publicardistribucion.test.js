const test = require('node:test')
const assert = require('node:assert/strict')

const { assetNameFor, buildMirror, releaseTag, stampDistribution } = require('../scripts/publicar-distribucion')
const { sanitizeDistribution } = require('../app/assets/js/distributionsanitizer')

const md5a = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const md5b = 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'

function sample(){
    return {
        version: '1.0.0',
        servers: [{
            id: 'PokeAurora-1.21.1',
            address: 'mc.pokeaurora.com:25568',
            modules: [
                { id: 'a:a:1@jar', name: 'A', type: 'FabricMod', artifact: { size: 3, MD5: md5a, url: 'https://launcher.pokeaurora.com/servers/x/A-1.jar' } },
                { id: 'b:b:1@jar', name: 'B', type: 'FabricMod', artifact: { size: 5, MD5: md5b, url: 'https://pub-16d8232ded904a1bbed89826fb24c57e.r2.dev/servers/x/B.jar' },
                    subModules: [
                        { id: 'bbs/musica/navidad ❄️.wav', name: 'm', type: 'File', artifact: { size: 7, MD5: 'cccccccccccccccccccccccccccccccc', url: 'https://launcher.pokeaurora.com/servers/x/files/bbs/navidad%20%E2%9D%84%EF%B8%8F.wav', path: 'config/bbs/navidad ❄️.wav' } }
                    ] },
                { id: 'a2:a2:1@jar', name: 'A copia', type: 'FabricMod', artifact: { size: 3, MD5: md5a, url: 'https://launcher.pokeaurora.com/servers/x/A-copia.jar' } }
            ]
        }]
    }
}

test('stamp is an ISO date and does not touch the input', () => {
    const input = sample()
    const out = stampDistribution(input, new Date('2026-12-19T20:00:00Z'))
    assert.equal(out.pokeauroraPublished, '2026-12-19T20:00:00.000Z')
    assert.equal(input.pokeauroraPublished, undefined)
})

test('asset names are the lowercase MD5 plus the extension', () => {
    assert.equal(assetNameFor({ MD5: md5b, url: 'https://x/B.JAR' }), 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.jar')
    assert.equal(assetNameFor({ MD5: md5a, url: 'https://x/sin-extension' }), `${md5a}.bin`)
})

test('mirror points every artifact to the archivos release, dedupes by MD5 and keeps paths', () => {
    const { mirror, files } = buildMirror(sample(), 'Rey112-spec/PokeAuroraDistribucion')
    const base = 'https://github.com/Rey112-spec/PokeAuroraDistribucion/releases/download/archivos/'
    const modules = mirror.servers[0].modules
    assert.equal(modules[0].artifact.url, `${base}${md5a}.jar`)
    assert.equal(modules[2].artifact.url, `${base}${md5a}.jar`)
    assert.equal(modules[1].subModules[0].artifact.url, `${base}cccccccccccccccccccccccccccccccc.wav`)
    assert.equal(modules[1].subModules[0].artifact.path, 'config/bbs/navidad ❄️.wav')
    assert.equal(files.length, 3)
    assert.equal(files.find(file => file.md5 === md5a).url, 'https://launcher.pokeaurora.com/servers/x/A-1.jar')
    sanitizeDistribution(mirror)
})

test('mirror refuses the same MD5 with different sizes', () => {
    const input = sample()
    input.servers[0].modules[2].artifact.size = 4
    assert.throws(() => buildMirror(input), /Mismo MD5/)
})

test('release tag is sortable and has no colons', () => {
    assert.equal(releaseTag(new Date('2026-12-19T20:05:09Z')), 'dist-20261219-200509')
})

test('mirror leaves out empty files, which GitHub does not accept as release assets', () => {
    const input = sample()
    input.servers[0].modules.push({ id: 'bbs/vacio.log', name: 'log', type: 'File', artifact: { size: 0, MD5: 'd41d8cd98f00b204e9800998ecf8427e', url: 'https://launcher.pokeaurora.com/servers/x/files/vacio.log', path: 'config/bbs/vacio.log' } })
    const { mirror, files } = buildMirror(input, 'Rey112-spec/PokeAuroraDistribucion')
    assert.equal(files.some(file => file.size === 0), false)
    assert.equal(mirror.servers[0].modules.some(module => module.id === 'bbs/vacio.log'), false)
    assert.equal(input.servers[0].modules.some(module => module.id === 'bbs/vacio.log'), true)
})
