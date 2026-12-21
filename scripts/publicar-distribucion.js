// Prepara una publicación de la distribución del launcher con su espejo en GitHub.
//
// Uso: node scripts/publicar-distribucion.js <distribution.json | URL> [--subir-espejo]
//
// Siempre:
//   1. Pone la marca de publicación (pokeauroraPublished). El launcher 1.1.3 rechaza cualquier
//      distribución más vieja que la que ya tiene, así una copia vieja no le borra mods actuales.
//   2. Escribe dist-distribucion/distribution.json (para el bucket pokeaurora-launcher) y
//      app/assets/distribution.fallback.json (copia del instalador), con la misma marca.
//   3. Escribe dist-espejo/distribution.json: la misma distribución con todas las descargas
//      apuntando a la release «archivos» del repo espejo, y dist-espejo/archivos.json con la lista.
//
// Con --subir-espejo (necesita gh con acceso al repo espejo):
//   4. Sube a la release «archivos» los archivos que todavía no estén (nombre = MD5 + extensión;
//      se bajan del origen actual y se verifican MD5 y tamaño).
//   5. Crea la release dist-<fecha> con dist-espejo/distribution.json y la marca como Latest.
//      Va al final: el espejo nunca anuncia una distribución con archivos que faltan.
//
// El R2 se sube aparte, DESPUÉS del espejo, con el comando que imprime el script.

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const { MIRROR_REPO, PUBLISHED_FIELD } = require('../app/assets/js/distrofetch')
const { sanitizeDistribution } = require('../app/assets/js/distributionsanitizer')

const FILES_TAG = 'archivos'
const UPLOAD_BATCH = 20

function mirrorFilesBase(repo = MIRROR_REPO){
    return `https://github.com/${repo}/releases/download/${FILES_TAG}/`
}

function stampDistribution(raw, now){
    const out = JSON.parse(JSON.stringify(raw))
    out[PUBLISHED_FIELD] = now.toISOString()
    return out
}

function* walkArtifacts(modules){
    for(const module of modules || []){
        if(module?.artifact != null){
            yield module.artifact
        }
        yield* walkArtifacts(module?.subModules)
    }
}

function assetNameFor(artifact){
    const md5 = String(artifact.MD5).toLowerCase()
    const base = decodeURIComponent(new URL(artifact.url).pathname.split('/').pop() || '')
    const ext = path.extname(base).toLowerCase()
    return `${md5}${/^\.[a-z0-9]{1,8}$/.test(ext) ? ext : '.bin'}`
}

/**
 * Copia de la distribución con cada descarga apuntando al espejo, más la lista de archivos a subir
 * (sin repetir: dos módulos con el mismo contenido comparten archivo).
 */
function dropEmptyModules(modules){
    if(!Array.isArray(modules)) return modules
    return modules
        .filter(module => !(module?.artifact != null && Number(module.artifact.size) === 0))
        .map(module => module?.subModules ? { ...module, subModules: dropEmptyModules(module.subModules) } : module)
}

function buildMirror(distribution, repo = MIRROR_REPO){
    const mirror = JSON.parse(JSON.stringify(distribution))
    // GitHub no acepta adjuntos de 0 bytes: los archivos vacíos (logs de BBS) quedan fuera del espejo.
    for(const server of mirror.servers || []){
        server.modules = dropEmptyModules(server.modules)
    }
    const files = new Map()
    for(const server of mirror.servers || []){
        for(const artifact of walkArtifacts(server.modules)){
            const name = assetNameFor(artifact)
            const previous = files.get(name)
            if(previous != null && previous.size !== artifact.size){
                throw new Error(`Mismo MD5 con tamaños distintos: ${name}`)
            }
            if(previous == null){
                files.set(name, { name, url: artifact.url, md5: String(artifact.MD5).toLowerCase(), size: artifact.size })
            }
            artifact.url = mirrorFilesBase(repo) + name
        }
    }
    return { mirror, files: [...files.values()] }
}

function releaseTag(now){
    return 'dist-' + now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
}

async function load(source){
    if(/^https?:\/\//.test(source)){
        const res = await fetch(`${source}${source.includes('?') ? '&' : '?'}_=${Date.now()}`)
        if(!res.ok) throw new Error(`HTTP ${res.status} al bajar ${source}`)
        return await res.json()
    }
    return JSON.parse(fs.readFileSync(source, 'utf8'))
}

function gh(args, options = {}){
    return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...options })
}

function md5Of(file){
    return crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex')
}

async function fetchVerified(file, cacheDir){
    const target = path.join(cacheDir, file.name)
    if(fs.existsSync(target) && fs.statSync(target).size === file.size && md5Of(target) === file.md5){
        return target
    }
    const res = await fetch(file.url)
    if(!res.ok) throw new Error(`HTTP ${res.status} al bajar ${file.url}`)
    const bytes = Buffer.from(await res.arrayBuffer())
    const md5 = crypto.createHash('md5').update(bytes).digest('hex')
    if(bytes.length !== file.size || md5 !== file.md5){
        throw new Error(`${file.url} no coincide con la distribución (tamaño ${bytes.length}/${file.size}, MD5 ${md5}/${file.md5})`)
    }
    fs.writeFileSync(target, bytes)
    return target
}

function existingAssets(repo){
    try {
        const out = gh(['release', 'view', FILES_TAG, '--repo', repo, '--json', 'assets'])
        return new Set(JSON.parse(out).assets.map(asset => asset.name))
    } catch {
        return null
    }
}

async function uploadMirror({ repo, files, mirrorPath, tag, cacheDir }){
    let present = existingAssets(repo)
    if(present == null){
        gh(['release', 'create', FILES_TAG, '--repo', repo, '--latest=false',
            '--title', 'Archivos del launcher',
            '--notes', 'Archivos de la distribución del launcher, por MD5. No borrar: las distribuciones publicadas apuntan acá.'])
        present = new Set()
    }
    const missing = files.filter(file => !present.has(file.name))
    console.log(`Espejo: ${files.length - missing.length} archivos ya estaban, faltan ${missing.length}.`)
    fs.mkdirSync(cacheDir, { recursive: true })
    for(let i = 0; i < missing.length; i += UPLOAD_BATCH){
        const batch = missing.slice(i, i + UPLOAD_BATCH)
        const paths = []
        for(const file of batch){
            paths.push(await fetchVerified(file, cacheDir))
        }
        gh(['release', 'upload', FILES_TAG, '--repo', repo, '--clobber', ...paths])
        console.log(`  subidos ${Math.min(i + UPLOAD_BATCH, missing.length)}/${missing.length}`)
    }
    const after = existingAssets(repo) || new Set()
    const stillMissing = files.filter(file => !after.has(file.name))
    if(stillMissing.length > 0){
        throw new Error(`Faltan ${stillMissing.length} archivos en la release ${FILES_TAG}; no se publica la distribución.`)
    }
    gh(['release', 'create', tag, mirrorPath, '--repo', repo, '--latest',
        '--title', `Distribución ${tag.slice(5)}`,
        '--notes', 'Distribución del launcher (espejo de launcher.pokeaurora.com).'])
    console.log(`Espejo publicado: release ${tag} (Latest).`)
}

async function main(){
    const args = process.argv.slice(2)
    const upload = args.includes('--subir-espejo')
    const source = args.find(arg => !arg.startsWith('--'))
    if(!source){
        console.error('Uso: node scripts/publicar-distribucion.js <distribution.json | URL> [--subir-espejo]')
        process.exit(1)
    }

    const root = path.resolve(__dirname, '..')
    const now = new Date()
    const stamped = stampDistribution(await load(source), now)
    sanitizeDistribution(stamped)
    const { mirror, files } = buildMirror(stamped)
    sanitizeDistribution(mirror)

    const text = JSON.stringify(stamped, null, 2) + '\n'
    const r2Path = path.join(root, 'dist-distribucion', 'distribution.json')
    const mirrorDir = path.join(root, 'dist-espejo')
    const mirrorPath = path.join(mirrorDir, 'distribution.json')
    fs.mkdirSync(path.dirname(r2Path), { recursive: true })
    fs.mkdirSync(mirrorDir, { recursive: true })
    fs.writeFileSync(r2Path, text)
    fs.writeFileSync(path.join(root, 'app', 'assets', 'distribution.fallback.json'), text)
    fs.writeFileSync(mirrorPath, JSON.stringify(mirror, null, 2) + '\n')
    fs.writeFileSync(path.join(mirrorDir, 'archivos.json'), JSON.stringify(files, null, 2) + '\n')

    const totalMB = Math.round(files.reduce((sum, file) => sum + file.size, 0) / 1e6)
    console.log(`Marca ${stamped[PUBLISHED_FIELD]} · ${files.length} archivos (${totalMB} MB) en el espejo.`)
    console.log(`R2:      ${r2Path}`)
    console.log(`Espejo:  ${mirrorPath}`)

    if(upload){
        await uploadMirror({ repo: MIRROR_REPO, files, mirrorPath, tag: releaseTag(now), cacheDir: path.join(mirrorDir, 'cache') })
        console.log('Ahora sube el R2 (desde staff-worker):')
        console.log(`  node node_modules/wrangler/bin/wrangler.js r2 object put pokeaurora-launcher/distribution.json --file "${r2Path}" --content-type application/json --remote`)
    } else {
        console.log('Sin --subir-espejo no se subió nada.')
    }
}

if(require.main === module){
    main().catch(error => {
        console.error(error.message || error)
        process.exit(1)
    })
}

module.exports = { assetNameFor, buildMirror, mirrorFilesBase, releaseTag, stampDistribution }
