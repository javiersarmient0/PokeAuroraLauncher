// Descarga de la distribución con respaldos: varias URLs en orden y una copia empaquetada en el instalador.
const fs = require('fs')
const path = require('path')

// Espejo fuera de Cloudflare (releases de GitHub). En España LaLiga bloquea IP de Cloudflare durante
// los partidos y launcher.pokeaurora.com deja de responder; el espejo trae la misma distribución con
// todas las descargas apuntando a GitHub.
const MIRROR_REPO = 'Rey112-spec/PokeAuroraDistribucion'
const MIRROR_DISTRO_URL = `https://github.com/${MIRROR_REPO}/releases/latest/download/distribution.json`

const REMOTE_DISTRO_URLS = [
    'https://launcher.pokeaurora.com/distribution.json',
    MIRROR_DISTRO_URL
]

// Marca de publicación que escribe scripts/publicar-distribucion.js. Las distribuciones sin marca
// (por ejemplo la copia vieja del bucket r2.dev) cuentan como de fecha 0.
const PUBLISHED_FIELD = 'pokeauroraPublished'

function publishedAt(distribution){
    const time = Date.parse(distribution?.[PUBLISHED_FIELD])
    return Number.isFinite(time) ? time : 0
}

/**
 * Prueba cada URL en orden y devuelve la primera distribución que llega y pasa el sanitizador.
 * La primera URL (la nuestra) manda siempre. Las de respaldo se descartan si son más viejas que
 * minPublished (la que ya tiene el launcher): usarlas borraría mods actuales y bajaría versiones
 * anteriores, como pasó el 19/12 con la copia del 20/11 del bucket r2.dev.
 *
 * @param {string[]} urls
 * @param {(url: string) => Promise<{data: object|null}>} pullOne
 * @param {(data: object) => object} sanitize lanza si la distribución no es válida
 * @param {number} [minPublished=0] marca mínima aceptada (ms)
 * @returns {Promise<{data: object|null, url: string|null, stale: string[]}>}
 */
async function pullFirstValid(urls, pullOne, sanitize, minPublished = 0){
    const stale = []
    for(const [index, url] of urls.entries()){
        try {
            const response = await pullOne(url)
            if(response?.data != null){
                const data = sanitize(response.data)
                if(index > 0 && publishedAt(data) < minPublished){
                    stale.push(url)
                    continue
                }
                return { data, url, stale }
            }
        } catch {
            // Se prueba la siguiente URL.
        }
    }
    return { data: null, url: null, stale }
}

/**
 * Lee la copia de la distribución que viaja dentro del instalador (assets/distribution.fallback.json).
 *
 * @param {string} appDir carpeta app/ del launcher
 * @param {(data: object) => object} sanitize
 * @returns {object|null}
 */
function readBundledDistribution(appDir, sanitize){
    try {
        const raw = JSON.parse(fs.readFileSync(path.join(appDir, 'assets', 'distribution.fallback.json'), 'utf8'))
        return sanitize(raw)
    } catch {
        return null
    }
}

module.exports = {
    MIRROR_REPO,
    MIRROR_DISTRO_URL,
    PUBLISHED_FIELD,
    REMOTE_DISTRO_URLS,
    publishedAt,
    pullFirstValid,
    readBundledDistribution
}
