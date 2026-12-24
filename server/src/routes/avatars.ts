import { Hono } from 'hono'
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'

const avatars = new Hono()

const CONFIG_DIR = join(homedir(), '.tenshu')
const CONFIG_FILE = join(CONFIG_DIR, 'avatars.json')

// Built server and Docker serve dist; Vite development serves public.
const CHARACTERS_DIR = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'client',
  basename(dirname(import.meta.dirname)) === 'dist' ? 'dist' : 'public',
  'assets',
  'characters',
)
const CUSTOM_DIR = join(CONFIG_DIR, 'custom-avatars')
// Older dev uploads lived in client/public; retain their existing URLs.
const LEGACY_PUBLIC_DIR = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'client',
  'public',
  'assets',
  'characters',
  'custom',
)
const customDirectories = [
  ...new Set([CUSTOM_DIR, join(CHARACTERS_DIR, 'custom'), LEGACY_PUBLIC_DIR]),
]
const imageTypes = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
} as const
function imageType(filename: string): string | undefined {
  const ext = filename.split('.').pop()?.toLowerCase()
  return ext && Object.hasOwn(imageTypes, ext)
    ? imageTypes[ext as keyof typeof imageTypes]
    : undefined
}

// Keep the existing asset URL valid while storing uploads outside the build.
export const customAvatarImages = new Hono()
customAvatarImages.get('/:filename', async (c) => {
  const filename = c.req.param('filename')
  const contentType = imageType(filename)
  if (
    !contentType ||
    !/^[a-zA-Z0-9_.-]+$/.test(filename) ||
    filename.startsWith('.')
  ) {
    return c.notFound()
  }
  for (const dir of customDirectories) {
    try {
      const bytes = await readFile(join(dir, filename))
      return c.body(new Uint8Array(bytes), 200, {
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
      })
    } catch {
      // Try the next location; old configurations can point to pre-build files.
    }
  }
  return c.notFound()
})

async function loadAvatarConfig(): Promise<Record<string, string>> {
  try {
    const data = await readFile(CONFIG_FILE, 'utf-8')
    return JSON.parse(data)
  } catch {
    return {}
  }
}

async function saveAvatarConfig(config: Record<string, string>): Promise<void> {
  await mkdir(CONFIG_DIR, { recursive: true })
  await writeFile(CONFIG_FILE, JSON.stringify(config, null, 2))
}

// GET / — return current avatar config + available character images
avatars.get('/', async (c) => {
  const config = await loadAvatarConfig()
  return c.json(config)
})

// GET /available — list all available character images
avatars.get('/available', async (c) => {
  try {
    const files = await readdir(CHARACTERS_DIR)
    const images = files
      .filter((f) => imageType(f))
      .map((f) => `/assets/characters/${f}`)

    const customImages = new Set<string>()
    for (const dir of customDirectories) {
      try {
        const customFiles = await readdir(dir)
        for (const file of customFiles) {
          if (
            imageType(file) &&
            /^[a-zA-Z0-9_.-]+$/.test(file) &&
            !file.startsWith('.')
          ) {
            customImages.add(`/assets/characters/custom/${file}`)
          }
        }
      } catch {
        // Custom directories may not exist until first upload.
      }
    }
    images.push(...customImages)

    return c.json(images)
  } catch (e) {
    return c.json({ error: (e as Error).message }, 500)
  }
})

// PUT /:agentId — set avatar for an agent
avatars.put('/:agentId', async (c) => {
  const agentId = c.req.param('agentId')
  const body = await c.req.json<{ image: string }>()

  if (!body.image) {
    return c.json({ error: 'image is required' }, 400)
  }

  const config = await loadAvatarConfig()
  config[agentId] = body.image
  await saveAvatarConfig(config)

  return c.json({ ok: true, agentId, image: body.image })
})

// POST /:agentId/upload — upload a custom avatar image
avatars.post('/:agentId/upload', async (c) => {
  const agentId = c.req.param('agentId')
  const body = await c.req.parseBody()
  const file = body['file']

  if (!file || typeof file === 'string') {
    return c.json({ error: 'file is required' }, 400)
  }

  const ext = file.name.split('.').pop()?.toLowerCase() || ''
  if (!imageType(file.name)) {
    return c.json({ error: 'PNG, JPEG, or WebP image required' }, 400)
  }
  await mkdir(CUSTOM_DIR, { recursive: true })

  const safeAgentId = agentId.replace(/[^a-zA-Z0-9_-]/g, '_')
  const filename = `${safeAgentId}_${randomUUID()}.${ext}`
  const filePath = join(CUSTOM_DIR, filename)

  const buffer = Buffer.from(await file.arrayBuffer())
  await writeFile(filePath, buffer)

  const imagePath = `/assets/characters/custom/${filename}`

  // Also update the config
  const config = await loadAvatarConfig()
  config[agentId] = imagePath
  await saveAvatarConfig(config)

  return c.json({ ok: true, agentId, image: imagePath })
})

export default avatars
