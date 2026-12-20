import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const GITHUB_RAW_BASE =
  'https://raw.githubusercontent.com/trivelacomunica-cloud/cifras-filadelfia/main';
const EXTRA_ARTISTS = [
  { name: 'Corinhos Evangélicos', path: 'corinhos-evangelicos' },
  { name: 'Ednaldo do Rio', path: 'ednaldo-do-rio' },
];
const MAX_CACHED_SONGS = 600;
const FETCH_TIMEOUT_MS = 10000;
const DATA_DIR = path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const SESSION_COOKIE = 'cf_admin_session';

const HERO_GALLERY = [
  {
    id: 'culto-especial',
    label: 'Culto Especial · Palco e Adoração',
    url: '/images/culto-especial.jpg',
  },
  {
    id: 'culto-semana',
    label: 'Culto da Semana · Violão',
    url: '/images/culto-semana.jpg',
  },
  {
    id: 'culto-domingo',
    label: 'Culto de Domingo · Congregação',
    url: '/images/culto-domingo.jpg',
  },
  {
    id: 'teclado',
    label: 'Teclado & Piano',
    url: '/images/teclado.jpg',
  },
  {
    id: 'bateria',
    label: 'Bateria & Palco',
    url: '/images/bateria.jpg',
  },
  {
    id: 'biblia',
    label: 'Bíblia & Palavra',
    url: '/images/biblia.jpg',
  },
];

const DEFAULT_EVENTS = [
  {
    id: 'culto-especial',
    name: 'Culto especial',
    slug: 'culto-especial',
    type: 'especial',
    description: 'Vigílias, conferências, Culto da Virada e celebrações especiais.',
    heroImage: '/images/culto-especial.jpg',
    eventDate: '',
    songs: [],
    isCore: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'culto-da-semana',
    name: 'Culto da semana',
    slug: 'culto-da-semana',
    type: 'semana',
    description: 'Encontro semanal de louvor, oração e Palavra.',
    heroImage: '/images/culto-semana.jpg',
    eventDate: '',
    songs: [],
    isCore: true,
    createdAt: '2026-01-01T00:01:00.000Z',
  },
  {
    id: 'culto-de-domingo',
    name: 'Culto de domingo',
    slug: 'culto-de-domingo',
    type: 'domingo',
    description: 'Celebração congregacional de domingo.',
    heroImage: '/images/culto-domingo.jpg',
    eventDate: '',
    songs: [],
    isCore: true,
    createdAt: '2026-01-01T00:02:00.000Z',
  },
];

function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function slugify(value) {
  const clean = normalizeText(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return clean || `item-${Date.now()}`;
}

function getInitial(name) {
  const norm = normalizeText(name).trim();
  const match = norm.match(/[a-z]/);
  return match ? match[0].toUpperCase() : '#';
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripAdPlaceholders(html) {
  return String(html || '').replace(
    /<div[^>]*id=["']pub-cc-cifra["'][^>]*><\/div>/gi,
    ''
  );
}

function stripTags(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ');
}

const CHORD_TOKEN_RE = /^[A-G][#b]?(?:maj|min|dim|aug|sus|add|M|m)?(?:[0-9]+(?:[+#b°ºM\-/][0-9+#b°º\-]*)*(?:\([0-9+#b°º\-mM/a-z]+\))?|\([0-9+#b°º\-mM/a-z]+\))?(?:[+#°º])?(?:\/(?:[A-G][#b]?|[0-9]+[+#b\-]?))?$/;

function stripZeroWidth(text) {
  return String(text || '').replace(/[\u200B-\u200D\uFEFF]/g, '');
}

function splitTokenAffixes(tok) {
  let core = String(tok || '');
  let leading = '';
  let trailing = '';
  while (core && /^[([{,;:]/.test(core)) {
    const ch = core[0];
    if (ch === '(' && core.includes(')')) break;
    leading += ch;
    core = core.slice(1);
  }
  while (core && /[)\]},;:.]$/.test(core)) {
    const ch = core[core.length - 1];
    if (ch === ')' && core.includes('(')) break;
    trailing = ch + trailing;
    core = core.slice(0, -1);
  }
  return { leading, core, trailing };
}

function isChordToken(tok) {
  const { core } = splitTokenAffixes(tok);
  if (!core) return false;
  return CHORD_TOKEN_RE.test(core);
}

function isChordLine(line) {
  const trimmed = stripZeroWidth(line).trim();
  if (!trimmed) return false;
  if (/^[EBGDAE]\|[-0-9hpb/\\~x]+/.test(trimmed)) return false;
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (!tokens.length) return false;
  const chordCount = tokens.filter((t) => isChordToken(t)).length;
  return chordCount > 0 && chordCount / tokens.length >= 0.55;
}

function plainTextChartToHtml(text) {
  const raw = stripZeroWidth(text).replace(/\r\n/g, '\n');
  if (/<pre[\s>]/i.test(raw)) {
    return stripAdPlaceholders(raw);
  }
  const lines = raw.split('\n');
  const htmlLines = lines.map((line) => {
    if (!isChordLine(line)) {
      return escapeHtml(line);
    }
    return line.replace(/([^\s]+)/g, (tok) => {
      const { leading, core, trailing } = splitTokenAffixes(tok);
      if (core && CHORD_TOKEN_RE.test(core)) {
        return `${escapeHtml(leading)}<b>${escapeHtml(core)}</b>${escapeHtml(trailing)}`;
      }
      return escapeHtml(tok);
    });
  });
  return `<pre>${htmlLines.join('\n')}</pre>`;
}

function htmlToPlainText(html) {
  const preMatch = String(html || '').replace(/<\/div>/gi, '\n').replace(/<br\s*\/?>/gi, '\n');
  return preMatch
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .trim();
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPassword(password, salt, expectedHash) {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function loadStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const defaults = {
    admin: null,
    events: DEFAULT_EVENTS,
    customArtists: [],
    artistRenames: {},
    artistMerges: {},
    customSongs: {},
    suggestions: [],
    views: {},
    recentAdded: [],
  };

  if (!fs.existsSync(STORE_PATH)) {
    fs.writeFileSync(STORE_PATH, JSON.stringify(defaults, null, 2), 'utf8');
    return defaults;
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    return {
      admin: parsed.admin || null,
      events: Array.isArray(parsed.events) && parsed.events.length ? parsed.events : DEFAULT_EVENTS,
      customArtists: Array.isArray(parsed.customArtists) ? parsed.customArtists : [],
      artistRenames: parsed.artistRenames && typeof parsed.artistRenames === 'object' ? parsed.artistRenames : {},
      artistMerges: parsed.artistMerges && typeof parsed.artistMerges === 'object' ? parsed.artistMerges : {},
      customSongs: parsed.customSongs && typeof parsed.customSongs === 'object' ? parsed.customSongs : {},
      suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions : [],
      views: parsed.views && typeof parsed.views === 'object' ? parsed.views : {},
      recentAdded: Array.isArray(parsed.recentAdded) ? parsed.recentAdded : [],
    };
  } catch {
    return defaults;
  }
}

const store = loadStore();

let saveTimer = null;
function saveStoreImmediate() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, STORE_PATH);
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      saveStoreImmediate();
    } catch (err) {
      console.error('Failed to persist store:', err);
    }
  }, 150);
}

// In-memory admin sessions (token -> { email, expiresAt })
const adminSessions = new Map();
const loginAttempts = new Map();

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}

function getAdminSession(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const session = adminSessions.get(token);
  if (!session) return null;
  if (session.expiresAt < Date.now()) {
    adminSessions.delete(token);
    return null;
  }
  return session;
}

function isHttpsRequest(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return Boolean(req.secure || proto === 'https');
}

function createAdminSession(req, res, email) {
  const token = crypto.randomBytes(32).toString('hex');
  const maxAgeMs = 1000 * 60 * 60 * 24 * 7;
  adminSessions.set(token, { email, expiresAt: Date.now() + maxAgeMs });
  const secureAttrs = isHttpsRequest(req) ? '; Secure; SameSite=None; Partitioned' : '; SameSite=Lax';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly${secureAttrs}; Max-Age=${Math.floor(
      maxAgeMs / 1000
    )}`
  );
}

function clearAdminSession(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE];
  if (token) adminSessions.delete(token);
  const secureAttrs = isHttpsRequest(req) ? '; Secure; SameSite=None; Partitioned' : '; SameSite=Lax';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=; Path=/; HttpOnly${secureAttrs}; Max-Age=0`
  );
}

function isTrustedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    return Boolean(expectedHost && originHost === expectedHost);
  } catch {
    return false;
  }
}

function requireAdmin(req, res, next) {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !isTrustedOrigin(req)) {
    return res.status(403).json({ error: 'Origem da requisição não permitida.' });
  }
  const session = getAdminSession(req);
  if (!session) {
    return res.status(401).json({ error: 'Acesso restrito. Faça login como administrador.' });
  }
  req.admin = session;
  return next();
}

function isAdminConfigured() {
  return Boolean(process.env.ADMIN_PASSWORD || (store.admin && store.admin.hash && store.admin.salt));
}

async function fetchWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'cifras-filadelfia-app' },
    });
  } finally {
    clearTimeout(timer);
  }
}

function parseSongsList(rawSongs, artistEntry) {
  const songs = [];
  const songMap = new Map();
  const seen = new Set();

  if (Array.isArray(rawSongs)) {
    for (const song of rawSongs) {
      if (!song || typeof song.path !== 'string' || typeof song.name !== 'string') {
        continue;
      }
      const songSlug = song.path.trim();
      if (!songSlug || songSlug.includes('/') || songSlug.includes('..') || seen.has(songSlug)) {
        continue;
      }
      seen.add(songSlug);
      const localSongsDir = path.resolve(__dirname, artistEntry.path, 'songs');
      const candidateFile = path.resolve(localSongsDir, `${songSlug}.html`);
      const hasLocalFile =
        candidateFile.startsWith(localSongsDir + path.sep) &&
        fs.existsSync(candidateFile);

      const override = store.customSongs[`${artistEntry.path}/${songSlug}`];
      const name = override ? override.name : song.name;
      const defaultTone = override ? override.defaultTone : song['default-tone'] || '';

      const item = {
        name,
        path: songSlug,
        defaultTone,
        artist: artistEntry.name,
        artistPath: artistEntry.path,
        searchKey: normalizeText(`${name} ${artistEntry.name}`),
      };

      songs.push({
        name: item.name,
        path: item.path,
        defaultTone: item.defaultTone,
        artist: item.artist,
        artistPath: item.artistPath,
      });
      songMap.set(songSlug, {
        ...item,
        filePath: hasLocalFile ? candidateFile : null,
      });
    }
  }

  // Merge custom songs belonging to this artist
  for (const [key, custom] of Object.entries(store.customSongs)) {
    if (!custom || custom.artistPath !== artistEntry.path) continue;
    if (seen.has(custom.path)) continue;
    seen.add(custom.path);
    const item = {
      name: custom.name,
      path: custom.path,
      defaultTone: custom.defaultTone || '',
      artist: artistEntry.name,
      artistPath: artistEntry.path,
      searchKey: normalizeText(`${custom.name} ${artistEntry.name}`),
    };
    songs.push({
      name: item.name,
      path: item.path,
      defaultTone: item.defaultTone,
      artist: item.artist,
      artistPath: item.artistPath,
    });
    songMap.set(custom.path, {
      ...item,
      filePath: null,
      isCustom: true,
    });
  }

  songs.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  return { songs, songMap };
}

function loadCatalog() {
  const artistsFile = path.join(__dirname, 'artists.json');
  const rawArtists = JSON.parse(fs.readFileSync(artistsFile, 'utf8'));

  const seenPaths = new Set();
  const combined = [];

  const noAuthor = { name: 'Sem autor', path: 'sem-autor' };

  for (const entry of [...rawArtists, ...EXTRA_ARTISTS, ...store.customArtists, noAuthor]) {
    if (!entry || typeof entry.path !== 'string' || typeof entry.name !== 'string') {
      continue;
    }
    const slug = entry.path.trim();
    if (!slug || slug.includes('/') || slug.includes('..') || seenPaths.has(slug)) {
      continue;
    }
    if (store.artistMerges[slug]) continue;
    seenPaths.add(slug);
    const renamed = store.artistRenames[slug];
    combined.push({ name: renamed || entry.name, path: slug });
  }

  const artists = [];
  const artistMap = new Map();

  for (const entry of combined) {
    const artistDir = path.resolve(__dirname, entry.path);
    const isSafeLocalDir = artistDir.startsWith(__dirname + path.sep);
    const localIndexPath = isSafeLocalDir ? path.join(artistDir, 'index.json') : null;
    const localPicturePath = isSafeLocalDir ? path.join(artistDir, 'picture.jpg') : null;
    const hasLocalIndex = Boolean(localIndexPath && fs.existsSync(localIndexPath));
    const hasLocalPicture = Boolean(localPicturePath && fs.existsSync(localPicturePath));
    const isVirtual =
      entry.path === 'sem-autor' ||
      store.customArtists.some((a) => a.path === entry.path);

    let songs = null;
    let songMap = null;
    let songCount = null;

    if (hasLocalIndex) {
      try {
        const rawSongs = JSON.parse(fs.readFileSync(localIndexPath, 'utf8'));
        const parsed = parseSongsList(rawSongs, entry);
        songs = parsed.songs;
        songMap = parsed.songMap;
        songCount = parsed.songs.length;
      } catch {
        songs = null;
      }
    } else if (isVirtual) {
      const parsed = parseSongsList([], entry);
      songs = parsed.songs;
      songMap = parsed.songMap;
      songCount = parsed.songs.length;
    }

    const record = {
      name: entry.name,
      path: entry.path,
      initial: getInitial(entry.name),
      searchName: normalizeText(entry.name),
      isLocal: hasLocalIndex,
      isVirtual,
      hasPicture: !isVirtual,
      picturePath: hasLocalPicture ? localPicturePath : null,
      pictureMissing: isVirtual,
      songs,
      songMap,
      songCount,
      loadingPromise: null,
    };

    artists.push(record);
    artistMap.set(entry.path, record);
  }

  artists.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  return { artists, artistMap };
}

let catalog = loadCatalog();
const songHtmlCache = new Map();
const lyricsTextCache = new Map();
const pictureCache = new Map();

function resolveArtistSlug(slug) {
  let cur = slug;
  const seen = new Set();
  while (store.artistMerges[cur] && !seen.has(cur)) {
    seen.add(cur);
    cur = store.artistMerges[cur];
  }
  return cur;
}

function serializeArtist(artist) {
  return {
    name: artist.name,
    path: artist.path,
    initial: artist.initial,
    songCount: artist.songCount,
    hasPicture: !artist.pictureMissing && artist.hasPicture,
    isLocal: artist.isLocal,
  };
}

function cacheSongHtml(key, html) {
  if (songHtmlCache.has(key)) {
    songHtmlCache.delete(key);
  } else if (songHtmlCache.size >= MAX_CACHED_SONGS) {
    const oldestKey = songHtmlCache.keys().next().value;
    songHtmlCache.delete(oldestKey);
  }
  songHtmlCache.set(key, html);
  lyricsTextCache.set(key, stripTags(html));
}

async function ensureArtistSongs(artist) {
  if (artist.songs && artist.songMap) return artist;
  if (artist.loadingPromise) return artist.loadingPromise;

  artist.loadingPromise = (async () => {
    const url = `${GITHUB_RAW_BASE}/${encodeURIComponent(artist.path)}/index.json`;
    const res = await fetchWithTimeout(url);
    if (!res.ok) {
      throw new Error(`GitHub returned ${res.status} for ${artist.path}/index.json`);
    }
    const rawSongs = await res.json();
    const parsed = parseSongsList(rawSongs, artist);
    artist.songs = parsed.songs;
    artist.songMap = parsed.songMap;
    artist.songCount = parsed.songs.length;
    return artist;
  })();

  try {
    return await artist.loadingPromise;
  } finally {
    artist.loadingPromise = null;
  }
}

async function readSongHtml(artist, song) {
  const key = `${artist.path}/${song.path}`;
  const custom = store.customSongs[key];
  if (custom && typeof custom.html === 'string') {
    const html = stripAdPlaceholders(custom.html);
    cacheSongHtml(key, html);
    return html;
  }

  let html = songHtmlCache.get(key);
  if (html) return html;

  if (song.filePath) {
    try {
      html = stripAdPlaceholders(fs.readFileSync(song.filePath, 'utf8'));
      cacheSongHtml(key, html);
      return html;
    } catch {
      html = null;
    }
  }

  const url = `${GITHUB_RAW_BASE}/${encodeURIComponent(artist.path)}/songs/${encodeURIComponent(
    song.path
  )}.html`;
  const upstream = await fetchWithTimeout(url);
  if (!upstream.ok) return null;
  html = stripAdPlaceholders(await upstream.text());
  cacheSongHtml(key, html);
  return html;
}

let indexWarmupRunning = false;
async function warmRemoteIndexes() {
  if (indexWarmupRunning) return;
  indexWarmupRunning = true;

  const pending = catalog.artists.filter((a) => !a.songs);
  const concurrency = 6;
  let cursor = 0;

  async function worker() {
    while (cursor < pending.length) {
      const idx = cursor++;
      const artist = pending[idx];
      try {
        await ensureArtistSongs(artist);
      } catch {
        // Retry lazily on demand
      }
    }
  }

  try {
    await Promise.all(
      Array.from({ length: Math.min(concurrency, pending.length) }, () => worker())
    );
  } finally {
    indexWarmupRunning = false;
  }
}

function getCatalogStats() {
  let loadedArtists = 0;
  let totalSongs = 0;
  for (const artist of catalog.artists) {
    if (artist.songs) {
      loadedArtists++;
      totalSongs += artist.songs.length;
    }
  }
  return {
    totalArtists: catalog.artists.length,
    loadedArtists,
    totalSongs,
  };
}

function hydrateEvent(event) {
  const songs = (event.songs || []).map((entry) => {
    const artistSlug = resolveArtistSlug(entry.artistPath);
    const artist = catalog.artistMap.get(artistSlug);
    const songMeta = artist && artist.songMap ? artist.songMap.get(entry.songPath) : null;
    return {
      artistPath: artistSlug,
      songPath: entry.songPath,
      name: (songMeta && songMeta.name) || entry.name || entry.songPath,
      artist: (artist && artist.name) || entry.artist || artistSlug,
      defaultTone: (songMeta && songMeta.defaultTone) || entry.defaultTone || '',
    };
  });
  return {
    id: event.id,
    name: event.name,
    slug: event.slug,
    type: event.type || 'personalizado',
    description: event.description || '',
    heroImage: event.heroImage || '/images/culto-especial.jpg',
    eventDate: event.eventDate || '',
    isCore: Boolean(event.isCore),
    songCount: songs.length,
    songs,
    createdAt: event.createdAt,
  };
}

function ensureCustomArtist(name) {
  const cleanName = String(name || '').trim();
  if (!cleanName) return catalog.artistMap.get('sem-autor');
  const norm = normalizeText(cleanName);
  const existing = catalog.artists.find((a) => a.searchName === norm);
  if (existing) return existing;

  let slug = slugify(cleanName);
  let suffix = 2;
  while (catalog.artistMap.has(slug)) {
    slug = `${slugify(cleanName)}-${suffix++}`;
  }
  store.customArtists.push({ name: cleanName, path: slug });
  scheduleSave();

  const record = {
    name: cleanName,
    path: slug,
    initial: getInitial(cleanName),
    searchName: norm,
    isLocal: false,
    isVirtual: true,
    hasPicture: false,
    picturePath: null,
    pictureMissing: true,
    songs: [],
    songMap: new Map(),
    songCount: 0,
    loadingPromise: null,
  };
  catalog.artists.push(record);
  catalog.artists.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  catalog.artistMap.set(slug, record);
  return record;
}

function upsertCustomSong({ title, artistPath, artistName, key, chart }) {
  const cleanTitle = String(title || '').trim();
  const cleanKey = String(key || '').trim();
  const cleanChart = String(chart || '').trim();
  if (!cleanTitle || !cleanChart) {
    throw new Error('Nome da música e cifra são obrigatórios.');
  }

  let artist =
    artistPath && artistPath !== '__new__'
      ? catalog.artistMap.get(resolveArtistSlug(artistPath))
      : null;
  if (!artist) {
    artist = artistName ? ensureCustomArtist(artistName) : catalog.artistMap.get('sem-autor');
  }

  let songSlug = slugify(cleanTitle);
  const fullKey = `${artist.path}/${songSlug}`;
  const html = plainTextChartToHtml(cleanChart);
  const now = new Date().toISOString();

  store.customSongs[fullKey] = {
    name: cleanTitle,
    path: songSlug,
    artistPath: artist.path,
    artist: artist.name,
    defaultTone: cleanKey,
    html,
    updatedAt: now,
    createdAt: (store.customSongs[fullKey] && store.customSongs[fullKey].createdAt) || now,
  };

  store.recentAdded = [
    {
      name: cleanTitle,
      path: songSlug,
      artistPath: artist.path,
      artist: artist.name,
      defaultTone: cleanKey,
      addedAt: now,
    },
    ...store.recentAdded.filter(
      (r) => !(r.artistPath === artist.path && r.path === songSlug)
    ),
  ].slice(0, 20);

  if (artist.songMap) {
    const item = {
      name: cleanTitle,
      path: songSlug,
      defaultTone: cleanKey,
      artist: artist.name,
      artistPath: artist.path,
      searchKey: normalizeText(`${cleanTitle} ${artist.name}`),
    };
    artist.songMap.set(songSlug, { ...item, filePath: null, isCustom: true });
    artist.songs = [...artist.songMap.values()]
      .map((s) => ({
        name: s.name,
        path: s.path,
        defaultTone: s.defaultTone,
        artist: s.artist,
        artistPath: s.artistPath,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    artist.songCount = artist.songs.length;
  }

  cacheSongHtml(fullKey, html);
  scheduleSave();
  return store.customSongs[fullKey];
}

function findLyricSnippet(rawText, needle) {
  const plain = rawText.replace(/\r\n/g, '\n');
  const norm = normalizeText(plain);
  const idx = norm.indexOf(needle);
  if (idx < 0) return null;
  const start = Math.max(0, idx - 32);
  const end = Math.min(plain.length, idx + needle.length + 52);
  const slice = plain.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${slice}${end < plain.length ? '…' : ''}`;
}

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// --- Public API ---

app.get('/api/gallery', (_req, res) => {
  res.json({ gallery: HERO_GALLERY });
});

app.get('/api/artists', (_req, res) => {
  const stats = getCatalogStats();
  res.json({
    artists: catalog.artists.map(serializeArtist),
    ...stats,
  });
});

app.get('/api/artists/:artist/picture', async (req, res) => {
  const artist = catalog.artistMap.get(resolveArtistSlug(req.params.artist));
  if (!artist || artist.pictureMissing || !artist.hasPicture) {
    return res.status(404).end();
  }

  if (artist.picturePath) {
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.sendFile(artist.picturePath);
  }

  const cached = pictureCache.get(artist.path);
  if (cached) {
    res.setHeader('Content-Type', cached.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(cached.buffer);
  }

  try {
    const url = `${GITHUB_RAW_BASE}/${encodeURIComponent(artist.path)}/picture.jpg`;
    const upstream = await fetchWithTimeout(url);
    if (!upstream.ok) {
      if (upstream.status === 404) artist.pictureMissing = true;
      return res.status(404).end();
    }
    const contentType = upstream.headers.get('content-type') || 'image/jpeg';
    const buffer = Buffer.from(await upstream.arrayBuffer());
    if (pictureCache.size < 140) {
      pictureCache.set(artist.path, { buffer, contentType });
    }
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(buffer);
  } catch {
    return res.status(502).end();
  }
});

app.get('/api/artists/:artist/songs', async (req, res) => {
  const artist = catalog.artistMap.get(resolveArtistSlug(req.params.artist));
  if (!artist) {
    return res.status(404).json({ error: 'Artista não encontrado.' });
  }
  try {
    await ensureArtistSongs(artist);
    return res.json({
      artist: serializeArtist(artist),
      songs: artist.songs,
    });
  } catch {
    return res
      .status(502)
      .json({ error: 'Não foi possível carregar as cifras deste artista no GitHub.' });
  }
});

app.get('/api/artists/:artist/songs/:song', async (req, res) => {
  const artist = catalog.artistMap.get(resolveArtistSlug(req.params.artist));
  if (!artist) {
    return res.status(404).json({ error: 'Artista não encontrado.' });
  }
  try {
    await ensureArtistSongs(artist);
  } catch {
    return res
      .status(502)
      .json({ error: 'Não foi possível carregar o índice do artista no GitHub.' });
  }

  const song = artist.songMap.get(req.params.song);
  if (!song) {
    return res.status(404).json({ error: 'Cifra não encontrada.' });
  }

  try {
    const html = await readSongHtml(artist, song);
    if (!html) {
      return res.status(404).json({ error: 'Arquivo da cifra não encontrado.' });
    }
    const key = `${artist.path}/${song.path}`;
    return res.json({
      name: song.name,
      path: song.path,
      defaultTone: song.defaultTone,
      artist: artist.name,
      artistPath: artist.path,
      views: store.views[key] || 0,
      html,
    });
  } catch {
    return res
      .status(502)
      .json({ error: 'Não foi possível baixar esta cifra do GitHub.' });
  }
});

app.post('/api/songs/view', (req, res) => {
  const artistPath = resolveArtistSlug(String(req.body?.artistPath || '').trim());
  const songPath = String(req.body?.songPath || '').trim();
  if (!artistPath || !songPath) {
    return res.status(400).json({ error: 'Música inválida.' });
  }
  const key = `${artistPath}/${songPath}`;
  store.views[key] = (store.views[key] || 0) + 1;
  scheduleSave();
  return res.json({ views: store.views[key] });
});

app.get('/api/highlights', (_req, res) => {
  // Recent added: custom/approved songs first, then curated local picks
  const recent = [...store.recentAdded];
  if (recent.length < 8) {
    const fallbackKeys = [
      ['alessandro-vilas-boas', 'o-fogo-nunca-dorme'],
      ['adhemar-de-campos', 'eu-navegarei'],
      ['aline-barros', 'ressuscita-me'],
      ['anderson-freire', 'raridade'],
      ['adhemar-de-campos', 'ele-exaltado'],
      ['aline-barros', 'sonda-me-usa-me'],
      ['alessandro-vilas-boas', 'quero-conhecer-jesus-o-meu-amado--o-mais-belo'],
      ['anderson-freire', 'acalma-o-meu-coracao'],
    ];
    for (const [ap, sp] of fallbackKeys) {
      if (recent.length >= 8) break;
      if (recent.some((r) => r.artistPath === ap && r.path === sp)) continue;
      const artist = catalog.artistMap.get(ap);
      const song = artist?.songMap?.get(sp);
      if (song) {
        recent.push({
          name: song.name,
          path: song.path,
          artistPath: ap,
          artist: artist.name,
          defaultTone: song.defaultTone,
        });
      }
    }
  }

  // Top ciphers ranked by real view counts
  const topEntries = Object.entries(store.views)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([fullKey, views]) => {
      const slash = fullKey.indexOf('/');
      if (slash < 0) return null;
      const ap = resolveArtistSlug(fullKey.slice(0, slash));
      const sp = fullKey.slice(slash + 1);
      const artist = catalog.artistMap.get(ap);
      const song = artist?.songMap?.get(sp);
      return {
        artistPath: ap,
        path: sp,
        name: song ? song.name : sp,
        artist: artist ? artist.name : ap,
        defaultTone: song ? song.defaultTone : '',
        views,
      };
    })
    .filter(Boolean);

  res.json({
    recent: recent.slice(0, 8),
    top: topEntries,
  });
});

app.get('/api/search', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const mode = ['all', 'title', 'lyrics'].includes(req.query.mode)
    ? req.query.mode
    : 'all';

  if (!q) {
    return res.json({ artists: [], results: [], mode, ...getCatalogStats() });
  }

  const needle = normalizeText(q);
  const matchedArtists = [];
  const results = [];
  const seenKeys = new Set();

  if (mode === 'all' || mode === 'title') {
    for (const artist of catalog.artists) {
      if (artist.searchName.includes(needle)) {
        matchedArtists.push(serializeArtist(artist));
      }
      if (!artist.songMap) continue;
      for (const song of artist.songMap.values()) {
        const key = `${artist.path}/${song.path}`;
        const matches =
          mode === 'title'
            ? normalizeText(song.name).includes(needle)
            : song.searchKey.includes(needle);
        if (matches) {
          seenKeys.add(key);
          results.push({
            name: song.name,
            path: song.path,
            defaultTone: song.defaultTone,
            artist: song.artist,
            artistPath: song.artistPath,
            matchType: 'title',
            snippet: null,
          });
          if (results.length >= 80) break;
        }
      }
      if (results.length >= 80) break;
    }
  }

  // Search lyrics across local HTML files, cached remote HTML, and custom songs
  if ((mode === 'all' || mode === 'lyrics') && results.length < 80) {
    // 1. Cached & custom lyrics
    for (const [key, text] of lyricsTextCache.entries()) {
      if (results.length >= 80) break;
      if (seenKeys.has(key)) continue;
      const snippet = findLyricSnippet(text, needle);
      if (!snippet) continue;
      const slash = key.indexOf('/');
      const ap = key.slice(0, slash);
      const sp = key.slice(slash + 1);
      const artist = catalog.artistMap.get(ap);
      const song = artist?.songMap?.get(sp);
      if (!artist || !song) continue;
      seenKeys.add(key);
      results.push({
        name: song.name,
        path: song.path,
        defaultTone: song.defaultTone,
        artist: artist.name,
        artistPath: artist.path,
        matchType: 'lyrics',
        snippet,
      });
    }

    // 2. Scan local disk files lazily for exact lyrics search
    if (results.length < 80 && needle.length >= 3) {
      let scanned = 0;
      outer: for (const artist of catalog.artists) {
        if (!artist.isLocal || !artist.songMap) continue;
        for (const song of artist.songMap.values()) {
          if (results.length >= 80 || scanned >= 800) break outer;
          const key = `${artist.path}/${song.path}`;
          if (seenKeys.has(key) || !song.filePath) continue;
          if (!lyricsTextCache.has(key)) {
            scanned++;
            try {
              const raw = fs.readFileSync(song.filePath, 'utf8');
              lyricsTextCache.set(key, stripTags(stripAdPlaceholders(raw)));
            } catch {
              continue;
            }
          }
          const text = lyricsTextCache.get(key);
          const snippet = findLyricSnippet(text, needle);
          if (snippet) {
            seenKeys.add(key);
            results.push({
              name: song.name,
              path: song.path,
              defaultTone: song.defaultTone,
              artist: artist.name,
              artistPath: artist.path,
              matchType: 'lyrics',
              snippet,
            });
          }
        }
      }
    }
  }

  return res.json({
    artists: matchedArtists.slice(0, 20),
    results,
    mode,
    ...getCatalogStats(),
  });
});

// --- Events API ---

app.get('/api/events', (_req, res) => {
  res.json({ events: store.events.map(hydrateEvent) });
});

app.get('/api/events/:slug', (req, res) => {
  const event = store.events.find((e) => e.slug === req.params.slug);
  if (!event) {
    return res.status(404).json({ error: 'Evento não encontrado.' });
  }
  return res.json({ event: hydrateEvent(event) });
});

app.post('/api/events', (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) {
    return res.status(400).json({ error: 'Informe o nome do evento.' });
  }
  let slug = slugify(name);
  let i = 2;
  while (store.events.some((e) => e.slug === slug)) {
    slug = `${slugify(name)}-${i++}`;
  }
  const heroCandidate = String(req.body?.heroImage || '').trim();
  const validHero = HERO_GALLERY.some((g) => g.url === heroCandidate)
    ? heroCandidate
    : HERO_GALLERY[0].url;

  const event = {
    id: crypto.randomUUID(),
    name,
    slug,
    type: String(req.body?.type || 'personalizado'),
    description: String(req.body?.description || '').trim(),
    heroImage: validHero,
    eventDate: String(req.body?.eventDate || '').trim(),
    songs: [],
    isCore: false,
    createdAt: new Date().toISOString(),
  };
  store.events.push(event);
  scheduleSave();
  return res.status(201).json({ event: hydrateEvent(event) });
});

app.put('/api/events/:slug', (req, res) => {
  const event = store.events.find((e) => e.slug === req.params.slug);
  if (!event) {
    return res.status(404).json({ error: 'Evento não encontrado.' });
  }
  if (event.isCore) {
    return res.status(403).json({ error: 'Os 3 eventos principais só podem ser editados no painel Admin.' });
  }

  if (typeof req.body?.name === 'string') {
    const cleanName = req.body.name.trim().slice(0, 120);
    if (!cleanName) {
      return res.status(400).json({ error: 'Informe o nome do evento.' });
    }
    event.name = cleanName;
  }
  if (typeof req.body?.description === 'string') {
    event.description = req.body.description.trim().slice(0, 400);
  }
  if (typeof req.body?.eventDate === 'string') {
    event.eventDate = req.body.eventDate.trim().slice(0, 32);
  }
  if (
    typeof req.body?.heroImage === 'string' &&
    HERO_GALLERY.some((g) => g.url === req.body.heroImage)
  ) {
    event.heroImage = req.body.heroImage;
  }
  event.updatedAt = new Date().toISOString();
  scheduleSave();
  return res.json({ event: hydrateEvent(event) });
});

app.delete('/api/events/:slug', (req, res) => {
  const idx = store.events.findIndex((e) => e.slug === req.params.slug);
  if (idx < 0) {
    return res.status(404).json({ error: 'Evento não encontrado.' });
  }
  if (store.events[idx].isCore) {
    return res.status(400).json({ error: 'Os 3 eventos principais não podem ser excluídos.' });
  }
  store.events.splice(idx, 1);
  scheduleSave();
  return res.json({ ok: true });
});

app.post('/api/events/:slug/songs', async (req, res) => {
  const event = store.events.find((e) => e.slug === req.params.slug);
  if (!event) {
    return res.status(404).json({ error: 'Evento não encontrado.' });
  }
  const artistPath = resolveArtistSlug(String(req.body?.artistPath || '').trim());
  const songPath = String(req.body?.songPath || '').trim();
  if (!artistPath || !songPath) {
    return res.status(400).json({ error: 'Selecione uma música válida.' });
  }

  const artist = catalog.artistMap.get(artistPath);
  if (artist) {
    try {
      await ensureArtistSongs(artist);
    } catch {}
  }
  const songMeta = artist?.songMap?.get(songPath);

  event.songs = Array.isArray(event.songs) ? event.songs : [];
  if (
    !event.songs.some(
      (s) => resolveArtistSlug(s.artistPath) === artistPath && s.songPath === songPath
    )
  ) {
    event.songs.push({
      artistPath,
      songPath,
      name: (songMeta && songMeta.name) || String(req.body?.name || songPath),
      artist: (artist && artist.name) || String(req.body?.artist || artistPath),
      defaultTone: (songMeta && songMeta.defaultTone) || String(req.body?.defaultTone || ''),
    });
    scheduleSave();
  }
  return res.json({ event: hydrateEvent(event) });
});

app.delete('/api/events/:slug/songs', (req, res) => {
  const event = store.events.find((e) => e.slug === req.params.slug);
  if (!event) {
    return res.status(404).json({ error: 'Evento não encontrado.' });
  }
  const artistPath = resolveArtistSlug(String(req.body?.artistPath || req.query?.artistPath || '').trim());
  const songPath = String(req.body?.songPath || req.query?.songPath || '').trim();
  event.songs = (event.songs || []).filter(
    (s) => !(resolveArtistSlug(s.artistPath) === artistPath && s.songPath === songPath)
  );
  scheduleSave();
  return res.json({ event: hydrateEvent(event) });
});

app.put('/api/events/:slug/songs/reorder', (req, res) => {
  const event = store.events.find((e) => e.slug === req.params.slug);
  if (!event) {
    return res.status(404).json({ error: 'Evento não encontrado.' });
  }
  const ordered = req.body?.songs;
  if (!Array.isArray(ordered)) {
    return res.status(400).json({ error: 'Ordem inválida.' });
  }
  const existingMap = new Map();
  for (const s of event.songs || []) {
    existingMap.set(`${resolveArtistSlug(s.artistPath)}/${s.songPath}`, s);
  }
  const next = [];
  const seen = new Set();
  for (const item of ordered) {
    const k = `${resolveArtistSlug(item.artistPath)}/${item.songPath}`;
    if (existingMap.has(k) && !seen.has(k)) {
      seen.add(k);
      next.push(existingMap.get(k));
    }
  }
  for (const [k, s] of existingMap.entries()) {
    if (!seen.has(k)) next.push(s);
  }
  event.songs = next;
  scheduleSave();
  return res.json({ event: hydrateEvent(event) });
});

// --- Suggestions API (Public insert) ---

app.post('/api/suggestions', (req, res) => {
  const title = String(req.body?.title || '').trim();
  const chart = String(req.body?.chart || '').trim();
  const key = String(req.body?.key || '').trim();
  const artistPath = String(req.body?.artistPath || '').trim();
  const newArtistName = String(req.body?.newArtistName || '').trim();

  if (!title || !chart) {
    return res.status(400).json({ error: 'Informe o nome da música e a cifra.' });
  }

  const suggestion = {
    id: crypto.randomUUID(),
    title,
    artistPath: artistPath === '__new__' ? '' : artistPath,
    newArtistName: artistPath === '__new__' ? newArtistName : '',
    key,
    chart,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
  store.suggestions.unshift(suggestion);
  scheduleSave();
  return res.status(201).json({
    ok: true,
    message: 'Sugestão enviada para aprovação do administrador.',
    suggestionId: suggestion.id,
  });
});

// --- Admin Auth & Protected Endpoints ---

app.get('/api/admin/status', (req, res) => {
  const session = getAdminSession(req);
  const pendingSuggestions = store.suggestions.filter((s) => s.status === 'pending').length;
  res.json({
    configured: isAdminConfigured(),
    authenticated: Boolean(session),
    email: session ? session.email : null,
    pendingSuggestions,
    envManaged: Boolean(process.env.ADMIN_PASSWORD),
  });
});

app.post('/api/admin/login', (req, res) => {
  if (!isTrustedOrigin(req)) {
    return res.status(403).json({ error: 'Origem da requisição não permitida.' });
  }
  const ip = req.ip || 'local';
  const entry = loginAttempts.get(ip) || { count: 0, resetAt: Date.now() + 60000 };
  if (entry.resetAt < Date.now()) {
    entry.count = 0;
    entry.resetAt = Date.now() + 60000;
  }
  if (entry.count >= 10) {
    return res.status(429).json({ error: 'Muitas tentativas. Aguarde um minuto.' });
  }
  entry.count += 1;
  loginAttempts.set(ip, entry);

  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!isAdminConfigured()) {
    return res.status(503).json({
      error: 'Acesso administrativo indisponível. Configure ADMIN_EMAIL e ADMIN_PASSWORD no servidor.',
    });
  }

  let valid = false;
  let adminEmail = email || 'admin@filadelfia';

  if (process.env.ADMIN_PASSWORD) {
    const envEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const passBuf = Buffer.from(password);
    const expectedBuf = Buffer.from(process.env.ADMIN_PASSWORD);
    const passMatch =
      passBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(passBuf, expectedBuf);
    valid = passMatch && (!envEmail || email === envEmail);
    adminEmail = envEmail || email;
  } else if (store.admin) {
    valid =
      email === store.admin.email &&
      verifyPassword(password, store.admin.salt, store.admin.hash);
    adminEmail = store.admin.email;
  }

  if (!valid) {
    return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
  }

  loginAttempts.delete(ip);
  createAdminSession(req, res, adminEmail);
  return res.json({ ok: true, email: adminEmail });
});

app.post('/api/admin/logout', (req, res) => {
  clearAdminSession(req, res);
  res.json({ ok: true });
});

app.get('/api/admin/suggestions', requireAdmin, (_req, res) => {
  res.json({ suggestions: store.suggestions });
});

app.post('/api/admin/suggestions/:id/approve', requireAdmin, (req, res) => {
  const s = store.suggestions.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: 'Sugestão não encontrada.' });

  try {
    const saved = upsertCustomSong({
      title: req.body?.title ?? s.title,
      artistPath: req.body?.artistPath ?? s.artistPath,
      artistName: req.body?.artistName ?? s.newArtistName,
      key: req.body?.key ?? s.key,
      chart: req.body?.chart ?? s.chart,
    });
    s.status = 'approved';
    s.approvedAt = new Date().toISOString();
    scheduleSave();
    return res.json({ ok: true, song: saved });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/admin/suggestions/:id/reject', requireAdmin, (req, res) => {
  const s = store.suggestions.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: 'Sugestão não encontrada.' });
  s.status = 'rejected';
  scheduleSave();
  return res.json({ ok: true });
});

app.put('/api/admin/songs', requireAdmin, (req, res) => {
  try {
    const saved = upsertCustomSong({
      title: req.body?.title,
      artistPath: req.body?.artistPath,
      artistName: req.body?.artistName,
      key: req.body?.key,
      chart: req.body?.chart,
    });
    return res.json({ ok: true, song: saved });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.get('/api/admin/songs/plain', requireAdmin, async (req, res) => {
  const artist = catalog.artistMap.get(resolveArtistSlug(String(req.query.artistPath || '')));
  if (!artist) return res.status(404).json({ error: 'Artista não encontrado.' });
  await ensureArtistSongs(artist);
  const song = artist.songMap.get(String(req.query.songPath || ''));
  if (!song) return res.status(404).json({ error: 'Cifra não encontrada.' });
  const html = await readSongHtml(artist, song);
  return res.json({
    title: song.name,
    artistPath: artist.path,
    artistName: artist.name,
    key: song.defaultTone,
    chart: htmlToPlainText(html || ''),
  });
});

function extractTxtMetadata(content, filename) {
  let title = filename || 'Sem título';
  let artistName = '';
  let key = '';

  const formatFromSlug = (s) =>
    String(s || '')
      .replace(/[_-]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());

  if (filename.includes('@')) {
    const atIdx = filename.indexOf('@');
    const partA = filename.slice(0, atIdx).trim();
    const partB = filename.slice(atIdx + 1).trim();
    if (partA && partB) {
      artistName = formatFromSlug(partA);
      title = formatFromSlug(partB);
    }
  } else if (filename.includes(' - ')) {
    const [partA, ...rest] = filename.split(' - ');
    if (partA.trim() && rest.join(' - ').trim()) {
      artistName = partA.trim();
      title = rest.join(' - ').trim();
    }
  }

  const lines = stripZeroWidth(content).split(/\r?\n/).slice(0, 8);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const artistMatch = line.match(/^(?:artista|cantor(?:a)?|autor(?:a)?|banda|artist)\s*[:\-]\s*(.+)$/i);
    if (artistMatch && !artistName) {
      artistName = artistMatch[1].trim().slice(0, 120);
      continue;
    }
    const titleMatch = line.match(/^(?:m[uú]sica|t[ií]tulo|title)\s*[:\-]\s*(.+)$/i);
    if (titleMatch) {
      title = titleMatch[1].trim().slice(0, 160);
      continue;
    }
    const keyMatch = line.match(/^(?:tom|key)\s*[:\-]\s*([A-G][#b]?m?(?:aj|min|7|9|sus|dim)?)/i);
    if (keyMatch && !key) {
      key = keyMatch[1].trim().slice(0, 16);
    }
  }

  return { title, artistName, key };
}

app.post('/api/admin/import', requireAdmin, (req, res) => {
  const files = Array.isArray(req.body?.files) ? req.body.files : [];
  const defaultArtistPath = String(req.body?.artistPath || '').trim();
  const defaultArtistName = String(req.body?.artistName || '').trim();
  const imported = [];
  const errors = [];

  for (const file of files) {
    try {
      const filename = String(file?.name || '').replace(/\.(txt|html)$/i, '').trim();
      const content = String(file?.content || '').trim();
      if (!content) throw new Error('Arquivo vazio');

      const meta = extractTxtMetadata(content, filename);
      const title = meta.title || filename || 'Sem título';
      const detectedArtist = defaultArtistPath || defaultArtistName ? defaultArtistName : meta.artistName;
      let resolvedArtistPath = defaultArtistPath;

      // Match existing artist by normalized name when detected from file
      if (!resolvedArtistPath && detectedArtist) {
        const normTarget = normalizeText(detectedArtist);
        for (const candidate of catalog.artistMap.values()) {
          if (normalizeText(candidate.name) === normTarget || candidate.path === slugify(detectedArtist)) {
            resolvedArtistPath = candidate.path;
            break;
          }
        }
      }

      const saved = upsertCustomSong({
        title,
        artistPath: resolvedArtistPath,
        artistName: resolvedArtistPath ? '' : detectedArtist,
        key: String(file?.key || meta.key || '').trim(),
        chart: content,
      });
      imported.push({ title: saved.name, artist: saved.artist, path: saved.path });
    } catch (err) {
      errors.push({ file: file?.name || 'desconhecido', error: err.message });
    }
  }
  return res.json({ imported, errors });
});

app.put('/api/admin/events/:slug', requireAdmin, (req, res) => {
  const event = store.events.find((e) => e.slug === req.params.slug);
  if (!event) return res.status(404).json({ error: 'Evento não encontrado.' });

  if (typeof req.body?.name === 'string' && req.body.name.trim()) {
    event.name = req.body.name.trim();
  }
  if (typeof req.body?.description === 'string') {
    event.description = req.body.description.trim();
  }
  if (typeof req.body?.eventDate === 'string') {
    event.eventDate = req.body.eventDate.trim();
  }
  if (
    typeof req.body?.heroImage === 'string' &&
    HERO_GALLERY.some((g) => g.url === req.body.heroImage)
  ) {
    event.heroImage = req.body.heroImage;
  }
  scheduleSave();
  return res.json({ event: hydrateEvent(event) });
});

app.delete('/api/admin/events/:slug', requireAdmin, (req, res) => {
  const idx = store.events.findIndex((e) => e.slug === req.params.slug);
  if (idx < 0) return res.status(404).json({ error: 'Evento não encontrado.' });
  if (store.events[idx].isCore) {
    return res.status(400).json({ error: 'Os 3 eventos principais não podem ser excluídos.' });
  }
  store.events.splice(idx, 1);
  scheduleSave();
  return res.json({ ok: true });
});

app.put('/api/admin/artists/:slug', requireAdmin, (req, res) => {
  const slug = resolveArtistSlug(req.params.slug);
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Informe o novo nome.' });
  const artist = catalog.artistMap.get(slug);
  if (!artist) return res.status(404).json({ error: 'Músico não encontrado.' });

  store.artistRenames[slug] = name;
  artist.name = name;
  artist.initial = getInitial(name);
  artist.searchName = normalizeText(name);
  catalog.artists.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  scheduleSave();
  return res.json({ artist: serializeArtist(artist) });
});

app.post('/api/admin/artists/merge', requireAdmin, async (req, res) => {
  const sourceSlug = resolveArtistSlug(String(req.body?.sourcePath || '').trim());
  const targetSlug = resolveArtistSlug(String(req.body?.targetPath || '').trim());
  if (!sourceSlug || !targetSlug || sourceSlug === targetSlug) {
    return res.status(400).json({ error: 'Selecione dois músicos diferentes.' });
  }
  const source = catalog.artistMap.get(sourceSlug);
  const target = catalog.artistMap.get(targetSlug);
  if (!source || !target) {
    return res.status(404).json({ error: 'Músico não encontrado.' });
  }

  try {
    await ensureArtistSongs(source);
    await ensureArtistSongs(target);
  } catch {}

  for (const s of source.songs || []) {
    const srcKey = `${sourceSlug}/${s.path}`;
    const dstKey = `${targetSlug}/${s.path}`;
    if (!target.songMap?.has(s.path)) {
      const html = await readSongHtml(source, source.songMap.get(s.path)).catch(() => null);
      if (html) {
        store.customSongs[dstKey] = {
          name: s.name,
          path: s.path,
          artistPath: targetSlug,
          artist: target.name,
          defaultTone: s.defaultTone,
          html,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      }
    }
    if (store.views[srcKey]) {
      store.views[dstKey] = (store.views[dstKey] || 0) + store.views[srcKey];
    }
  }

  for (const ev of store.events) {
    for (const s of ev.songs || []) {
      if (resolveArtistSlug(s.artistPath) === sourceSlug) {
        s.artistPath = targetSlug;
        s.artist = target.name;
      }
    }
  }

  store.artistMerges[sourceSlug] = targetSlug;
  scheduleSave();
  catalog = loadCatalog();
  void warmRemoteIndexes();
  return res.json({ ok: true, target: serializeArtist(catalog.artistMap.get(targetSlug)) });
});

// --- SPA Fallback ---
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Rota não encontrada.' });
  }
  return res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, HOST, () => {
  const stats = getCatalogStats();
  console.log(
    `Cifras · Culto Filadélfia running at http://${HOST}:${PORT} (${stats.totalArtists} artists, ${stats.loadedArtists} local, ${store.events.length} events)`
  );
  void warmRemoteIndexes();
});
