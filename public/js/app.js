import {
  buildInteractiveChordTree,
  KEY_OPTIONS_MAJOR,
  KEY_OPTIONS_MINOR,
  parseKeyName,
  renderGuitarDiagramSvg,
  renderPianoDiagramSvg,
  shouldPreferFlat,
  shortestTranspose,
  transposeChordText,
  transposeNote,
} from './chords.js';

const STORAGE_KEYS = {
  theme: 'cf_theme',
  fontSize: 'cf_font_size',
  viewMode: 'cf_view_mode',
  roleMode: 'cf_role_mode',
  scrollSpeed: 'cf_scroll_speed',
  scrollDelay: 'cf_scroll_delay',
  favorites: 'cf_favorites',
  lastSong: 'cf_last_song',
};

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ#'.split('');

const state = {
  theme: localStorage.getItem(STORAGE_KEYS.theme) || 'dark',
  fontSize: Number(localStorage.getItem(STORAGE_KEYS.fontSize)) || 14,
  viewMode: localStorage.getItem(STORAGE_KEYS.viewMode) || 'padrao',
  roleMode: localStorage.getItem(STORAGE_KEYS.roleMode) || 'instrumentista',
  scrollSpeed: Math.min(6, Math.max(1, Number(localStorage.getItem(STORAGE_KEYS.scrollSpeed)) || 3)),
  scrollDelay: [0, 3, 5].includes(Number(localStorage.getItem(STORAGE_KEYS.scrollDelay)))
    ? Number(localStorage.getItem(STORAGE_KEYS.scrollDelay))
    : 3,
  favorites: safeJsonParse(localStorage.getItem(STORAGE_KEYS.favorites), []),
  lastSong: safeJsonParse(localStorage.getItem(STORAGE_KEYS.lastSong), null),
  artists: [],
  loadedArtists: 0,
  totalSongs: 0,
  events: [],
  gallery: [],
  highlights: { recent: [], top: [] },
  selectedLetter: 'A',
  searchQuery: '',
  searchMode: 'all',
  currentSong: null,
  currentContext: null, // { type: 'artist'|'event', title, slug, songs: [...] }
  transpose: 0,
  hideChords: false,
  chromeHidden: false,
  autoScrolling: false,
  scrollPanelOpen: false,
  keyPickerOpen: false,
  scrollCountdown: 0,
  deferredInstallPrompt: null,
  isInstalled: false,
  isIOS: /iphone|ipad|ipod/i.test(navigator.userAgent),
  admin: { configured: true, authenticated: false, email: null, pendingSuggestions: 0 },
};

const rootEl = document.getElementById('root');
let scrollRaf = null;
let countdownTimer = null;
let scrollSyncCleanup = null;
let lastScrollTs = 0;
let scrollRemainder = 0;
let toastTimer = null;
let searchDebounce = null;
let refreshTimer = null;
let revealObserver = null;
let verseTimer = null;
let verseIndex = 0;

const WORSHIP_VERSES = [
  {
    text: 'Entrai por suas portas com ações de graças e nos seus átrios, com hinos de louvor.',
    ref: 'Salmos 100:4',
  },
  {
    text: 'Cantai ao Senhor um cântico novo, cantai ao Senhor, todas as terras.',
    ref: 'Salmos 96:1',
  },
  {
    text: 'Tudo quanto tem fôlego louve ao Senhor. Louvai ao Senhor!',
    ref: 'Salmos 150:6',
  },
  {
    text: 'Deus é Espírito, e importa que os que o adoram o adorem em espírito e em verdade.',
    ref: 'João 4:24',
  },
  {
    text: 'Louvai ao Senhor, porque é bom cantar louvores ao nosso Deus; porque é agradável e decoroso.',
    ref: 'Salmos 147:1',
  },
  {
    text: 'Exaltai ao Senhor nosso Deus e adorai-o no seu santo monte, porque o Senhor nosso Deus é santo.',
    ref: 'Salmos 99:9',
  },
  {
    text: 'Porque dele, e por meio dele, e para ele são todas as coisas. A ele, pois, a glória eternamente.',
    ref: 'Romanos 11:36',
  },
  {
    text: 'Falando entre vós em salmos, e hinos, e cânticos espirituais, cantando e salmodiando ao Senhor no vosso coração.',
    ref: 'Efésios 5:19',
  },
];

function safeJsonParse(str, fallback) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

function savePrefs() {
  localStorage.setItem(STORAGE_KEYS.theme, state.theme);
  localStorage.setItem(STORAGE_KEYS.fontSize, String(state.fontSize));
  localStorage.setItem(STORAGE_KEYS.viewMode, state.viewMode);
  localStorage.setItem(STORAGE_KEYS.roleMode, state.roleMode);
  localStorage.setItem(STORAGE_KEYS.scrollSpeed, String(state.scrollSpeed));
  localStorage.setItem(STORAGE_KEYS.scrollDelay, String(state.scrollDelay));
  localStorage.setItem(STORAGE_KEYS.favorites, JSON.stringify(state.favorites));
  if (state.lastSong) {
    localStorage.setItem(STORAGE_KEYS.lastSong, JSON.stringify(state.lastSong));
  }
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', state.theme === 'dark' ? '#0a0a0a' : '#f6f6f4');
  }
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'className') node.className = v;
    else if (k === 'textContent') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k === 'style' && typeof v === 'object') {
      Object.assign(node.style, v);
    } else if (k === 'dataset' && typeof v === 'object') {
      Object.assign(node.dataset, v);
    } else {
      node.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(
      typeof child === 'string' || typeof child === 'number'
        ? document.createTextNode(String(child))
        : child
    );
  }
  return node;
}

function showToast(message) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const toast = el('div', { className: 'toast', role: 'status', textContent: message });
  document.body.appendChild(toast);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.remove(), 2600);
}

function isFavorite(artistPath, songPath) {
  return state.favorites.some(
    (f) => f.artistPath === artistPath && f.songPath === songPath
  );
}

function toggleFavorite(song) {
  const ap = song.artistPath;
  const sp = song.songPath || song.path;
  if (isFavorite(ap, sp)) {
    state.favorites = state.favorites.filter(
      (f) => !(f.artistPath === ap && f.songPath === sp)
    );
    showToast('Removida das favoritas');
  } else {
    state.favorites.unshift({
      artistPath: ap,
      songPath: sp,
      name: song.name,
      artist: song.artist,
      defaultTone: song.defaultTone || '',
    });
    showToast('Adicionada às favoritas');
  }
  savePrefs();
}

function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function buildHighlightedSnippet(snippet, query) {
  const frag = document.createDocumentFragment();
  const qNorm = normalizeText(query).trim();
  if (!qNorm || !snippet) {
    frag.appendChild(document.createTextNode(snippet || ''));
    return frag;
  }
  const sNorm = normalizeText(snippet);
  const idx = sNorm.indexOf(qNorm);
  if (idx < 0) {
    frag.appendChild(document.createTextNode(snippet));
    return frag;
  }
  frag.appendChild(document.createTextNode(snippet.slice(0, idx)));
  frag.appendChild(el('mark', { className: 'hl', textContent: snippet.slice(idx, idx + query.length) }));
  frag.appendChild(document.createTextNode(snippet.slice(idx + query.length)));
  return frag;
}

function createAvatar(artist, size = 48) {
  const makeFallback = () => {
    const parts = String(artist.name || '?').trim().split(/\s+/);
    const initials = (
      parts.length >= 2 ? parts[0][0] + parts[1][0] : String(artist.name || '?').slice(0, 2)
    ).toUpperCase();
    return el('span', {
      className: 'artist-avatar-fallback',
      style: { width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.34)}px` },
      textContent: initials,
    });
  };
  if (!artist.hasPicture) return makeFallback();
  const img = el('img', {
    className: 'artist-avatar',
    src: `/api/artists/${encodeURIComponent(artist.path)}/picture`,
    alt: artist.name,
    loading: 'lazy',
    style: { width: `${size}px`, height: `${size}px` },
    referrerpolicy: 'no-referrer',
  });
  img.addEventListener('error', () => img.replaceWith(makeFallback()));
  return img;
}

function initRevealObserver() {
  if (revealObserver) revealObserver.disconnect();
  revealObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          revealObserver.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.08 }
  );
  document.querySelectorAll('.reveal').forEach((node) => revealObserver.observe(node));
}

function createDockIcon(name, size = 16) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');

  const add = (tag, attrs) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    svg.appendChild(node);
  };

  if (name === 'play') {
    add('path', { d: 'M8 5.5v13l10.5-6.5L8 5.5z', fill: 'currentColor' });
  } else if (name === 'pause') {
    add('rect', { x: '6.5', y: '5', width: '4.2', height: '14', rx: '1.2', fill: 'currentColor' });
    add('rect', { x: '13.3', y: '5', width: '4.2', height: '14', rx: '1.2', fill: 'currentColor' });
  } else if (name === 'chevron-left') {
    add('path', {
      d: 'M14.5 6.5L9 12l5.5 5.5',
      stroke: 'currentColor',
      'stroke-width': '2.2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    });
  } else if (name === 'chevron-right') {
    add('path', {
      d: 'M9.5 6.5L15 12l-5.5 5.5',
      stroke: 'currentColor',
      'stroke-width': '2.2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    });
  } else if (name === 'to-top') {
    add('path', {
      d: 'M6 5h12M12 19V9m0 0l-4.5 4.5M12 9l4.5 4.5',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    });
  } else if (name === 'search') {
    add('circle', {
      cx: '11',
      cy: '11',
      r: '6.5',
      stroke: 'currentColor',
      'stroke-width': '2',
    });
    add('path', {
      d: 'M16 16l4.2 4.2',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linecap': 'round',
    });
  } else if (name === 'menu') {
    add('path', {
      d: 'M4 7h16M4 12h16M4 17h16',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linecap': 'round',
    });
  }
  return svg;
}

function navigate(path, opts = {}) {
  stopAutoScroll();
  state.scrollPanelOpen = false;
  state.keyPickerOpen = false;
  if (verseTimer) {
    clearInterval(verseTimer);
    verseTimer = null;
  }
  if (scrollSyncCleanup) {
    scrollSyncCleanup();
    scrollSyncCleanup = null;
  }
  if (opts.replace) {
    window.history.replaceState(null, '', path);
  } else if (window.location.pathname + window.location.search !== path) {
    window.history.pushState(null, '', path);
  }
  route();
}

function syncAutoScrollButtons() {
  const dockBtn = document.getElementById('autoScrollBtn');
  const panelBtn = document.getElementById('autoScrollPanelBtn');
  const isCounting = state.scrollCountdown > 0;
  const isActive = state.autoScrolling;

  [dockBtn, panelBtn].forEach((btn) => {
    if (!btn) return;
    btn.classList.toggle('active', isActive || isCounting);
    btn.setAttribute(
      'aria-label',
      isActive || isCounting ? 'Pausar rolagem automática' : 'Iniciar rolagem automática'
    );
    if (isCounting) {
      btn.textContent = `${state.scrollCountdown}s`;
    } else {
      btn.replaceChildren(createDockIcon(isActive ? 'pause' : 'play', 16));
    }
  });
}

function stopAutoScroll() {
  state.autoScrolling = false;
  state.scrollCountdown = 0;
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
  if (scrollRaf) {
    cancelAnimationFrame(scrollRaf);
    scrollRaf = null;
  }
  syncAutoScrollButtons();
}

function beginScrollLoop() {
  if (state.autoScrolling) return;
  state.autoScrolling = true;
  state.scrollCountdown = 0;
  syncAutoScrollButtons();
  lastScrollTs = performance.now();
  scrollRemainder = 0;

  const tick = (now) => {
    if (!state.autoScrolling) return;
    const dt = (now - lastScrollTs) / 1000;
    lastScrollTs = now;
    const pxPerSec = 10 + state.scrollSpeed * 11;
    scrollRemainder += pxPerSec * dt;
    const step = Math.floor(scrollRemainder);
    if (step > 0) {
      scrollRemainder -= step;
      window.scrollBy(0, step);
    }
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    if (maxScroll > 0 && window.scrollY >= maxScroll - 2) {
      stopAutoScroll();
      state.chromeHidden = false;
      syncChromeVisibility();
      return;
    }
    scrollRaf = requestAnimationFrame(tick);
  };
  scrollRaf = requestAnimationFrame(tick);
}

function startAutoScroll(withDelay = false) {
  if (state.autoScrolling || state.scrollCountdown > 0) return;
  if (withDelay && state.scrollDelay > 0) {
    state.scrollCountdown = state.scrollDelay;
    syncAutoScrollButtons();
    countdownTimer = setInterval(() => {
      state.scrollCountdown -= 1;
      if (state.scrollCountdown <= 0) {
        clearInterval(countdownTimer);
        countdownTimer = null;
        beginScrollLoop();
      } else {
        syncAutoScrollButtons();
      }
    }, 1000);
    return;
  }
  beginScrollLoop();
}

function syncChromeVisibility() {
  const hidden = state.chromeHidden;
  document.getElementById('songHeader')?.classList.toggle('chrome-hidden', hidden);
  document.getElementById('songDockStack')?.classList.toggle('chrome-hidden', hidden);
  const panel = document.getElementById('autoScrollPanel');
  if (panel) panel.hidden = !state.scrollPanelOpen;
  const keyPanel = document.getElementById('keyPickerPanel');
  if (keyPanel) keyPanel.hidden = !state.keyPickerOpen;
}

// --- Shared Header & Site Drawer ---
function openSiteMenuDrawer() {
  const backdrop = el('div', { className: 'drawer-backdrop' });
  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  const makeLink = (label, meta, onClick) =>
    el(
      'button',
      {
        type: 'button',
        className: 'site-drawer-link',
        onclick: () => {
          close();
          onClick();
        },
      },
      [
        el('span', { textContent: label }),
        meta ? el('span', { className: 'site-drawer-badge', textContent: meta }) : null,
      ]
    );

  const statCard = (value, label) =>
    el('div', { className: 'site-drawer-stat' }, [
      el('strong', { textContent: String(value) }),
      el('span', { textContent: label }),
    ]);

  const panel = el('aside', { className: 'drawer-panel site-drawer', 'aria-label': 'Menu do site' }, [
    el('div', { className: 'modal-header' }, [
      el('div', {}, [
        el('h2', { className: 'modal-title', style: { marginBottom: '2px' }, textContent: 'Cifra Fácil' }),
        el('p', { className: 'site-drawer-sub', textContent: 'Culto Filadélfia · Ministério de Louvor' }),
      ]),
      el('button', { type: 'button', className: 'icon-btn', 'aria-label': 'Fechar menu', textContent: '✕', onclick: close }),
    ]),
    el('div', { className: 'site-drawer-section' }, [
      el('span', { className: 'font-mono-label site-drawer-label', textContent: 'Dados do site' }),
      el('div', { className: 'site-drawer-stats' }, [
        statCard(state.totalSongs || 0, 'Cifras'),
        statCard(state.artists.length || 0, 'Cantores'),
        statCard(state.events.length || 0, 'Eventos'),
        statCard(state.favorites.length || 0, 'Favoritas'),
      ]),
    ]),
    el('nav', { className: 'site-drawer-nav', 'aria-label': 'Navegação principal' }, [
      el('span', { className: 'font-mono-label site-drawer-label', textContent: 'Atalhos' }),
      makeLink('Início', null, () => {
        state.searchQuery = '';
        navigate('/');
      }),
      makeLink('Favoritas', state.favorites.length ? String(state.favorites.length) : null, () => navigate('/favoritas')),
      makeLink('Sugerir nova cifra', null, () => navigate('/sugerir')),
      makeLink('Como funciona', null, () => openHowItWorksModal()),
      !state.isInstalled ? makeLink('Instalar App', 'PWA', () => handleInstallApp()) : null,
      makeLink('Admin', null, () => navigate('/admin')),
      makeLink(state.theme === 'dark' ? 'Mudar para tema claro' : 'Mudar para tema escuro', state.theme === 'dark' ? '☀' : '☾', () => {
        state.theme = state.theme === 'dark' ? 'light' : 'dark';
        applyTheme();
        savePrefs();
        route();
      }),
    ]),
    el('div', { className: 'site-drawer-foot' }, [
      el('span', { textContent: 'Cifra Fácil · Repertório e palco offline' }),
    ]),
  ]);

  backdrop.appendChild(panel);
  document.body.appendChild(backdrop);
}

function buildTopBar() {
  return el('header', { className: 'top-bar' }, [
    el('div', { className: 'top-bar-inner' }, [
      el('div', { className: 'top-left' }, [
        el(
          'button',
          {
            type: 'button',
            className: 'icon-btn menu-hamburger-btn',
            title: 'Menu e dados do site',
            'aria-label': 'Abrir menu e dados do site',
            onclick: openSiteMenuDrawer,
          },
          [createDockIcon('menu', 18)]
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'brand-btn',
            onclick: () => {
              state.searchQuery = '';
              navigate('/');
            },
          },
          [el('span', { className: 'brand-text', textContent: 'Cifra Fácil' })]
        ),
      ]),
      el('div', { className: 'top-actions' }, [
        el('button', {
          type: 'button',
          className: 'icon-btn',
          title: 'Favoritas',
          'aria-label': 'Favoritas',
          textContent: `★ ${state.favorites.length || ''}`.trim(),
          onclick: () => navigate('/favoritas'),
        }),
        el('button', {
          type: 'button',
          className: 'icon-btn',
          title: state.theme === 'dark' ? 'Tema claro' : 'Tema escuro',
          'aria-label': state.theme === 'dark' ? 'Mudar para tema claro' : 'Mudar para tema escuro',
          textContent: state.theme === 'dark' ? '☀' : '☾',
          onclick: () => {
            state.theme = state.theme === 'dark' ? 'light' : 'dark';
            applyTheme();
            savePrefs();
            route();
          },
        }),
      ]),
    ]),
  ]);
}

function buildSectionDivider(label) {
  return el('div', { className: 'section-divider' }, [
    el('span', { className: 'sync-dot', 'aria-hidden': 'true' }),
    el('span', { className: 'sync-pill', textContent: label }),
    el('span', { className: 'section-divider-line' }),
  ]);
}

function buildFooter() {
  return el('footer', { className: 'app-footer' }, [
    el('div', { className: 'footer-inner' }, [
      el('div', { className: 'footer-links' }, [
        el('button', {
          type: 'button',
          className: 'btn-ghost',
          textContent: 'Como funciona',
          onclick: openHowItWorksModal,
        }),
        el('button', {
          type: 'button',
          className: 'btn-ghost',
          textContent: 'Admin',
          onclick: () => navigate('/admin'),
        }),
        !state.isInstalled
          ? el('button', {
              type: 'button',
              className: 'btn-primary',
              textContent: 'Instalar App',
              onclick: handleInstallApp,
            })
          : null,
      ]),
      el('span', {
        className: 'footer-copy',
        textContent: 'Cifras · Culto Filadélfia · v5',
      }),
    ]),
  ]);
}

function handleInstallApp() {
  if (state.deferredInstallPrompt) {
    state.deferredInstallPrompt.prompt();
    state.deferredInstallPrompt.userChoice
      .then((choice) => {
        if (choice.outcome === 'accepted') {
          state.isInstalled = true;
          state.deferredInstallPrompt = null;
          showToast('App instalado!');
          route();
        }
      })
      .catch(() => {});
    return;
  }
  if (state.isIOS) {
    openSimpleModal(
      'Instalar no iPhone / iPad',
      el('div', { style: { fontSize: '14px', lineHeight: '1.6', color: 'var(--text-body)' } }, [
        el('p', { textContent: 'No Safari:' }),
        el('p', {}, ['1. Toque no botão ', el('strong', { textContent: 'Compartilhar' }), ' na barra do navegador.']),
        el('p', {}, ['2. Role para baixo e toque em ', el('strong', { textContent: 'Adicionar à Tela de Início' }), '.']),
      ])
    );
    return;
  }
  openSimpleModal(
    'Instalar App',
    el('p', {
      style: { fontSize: '14px', lineHeight: '1.6', color: 'var(--text-body)' },
      textContent:
        'Use o menu do navegador e selecione "Instalar aplicativo" ou "Adicionar à tela inicial" para abrir em tela cheia como um app.',
    })
  );
}

function openSimpleModal(title, bodyNode) {
  const backdrop = el('div', { className: 'backdrop' });
  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  const card = el('div', { className: 'modal-card' }, [
    el('div', { className: 'modal-header' }, [
      el('h2', { className: 'modal-title', textContent: title }),
      el('button', { type: 'button', className: 'icon-btn', textContent: '✕', onclick: close }),
    ]),
    bodyNode,
  ]);
  backdrop.appendChild(card);
  document.body.appendChild(backdrop);
  return { close, card };
}

function openHowItWorksModal() {
  openSimpleModal(
    'Como funciona · Versão 5',
    el('div', { style: { fontSize: '14px', lineHeight: '1.65', color: 'var(--text-body)' } }, [
      el('p', {
        textContent:
          'O Cifras · Culto Filadélfia reúne o repertório completo de louvor com leitura focada no celular e uso rápido no culto.',
      }),
      el('h3', { className: 'font-display', style: { margin: '14px 0 6px', fontSize: '16px' }, textContent: 'Recursos' }),
      el('ul', { style: { paddingLeft: '18px', margin: '0' } }, [
        el('li', { textContent: 'Busca inteligente com filtro Tudo, Título ou Letra (destaca o trecho encontrado).' }),
        el('li', { textContent: 'Continuar de onde parou: lembra última música, tom, modo e posição.' }),
        el('li', { textContent: 'Eventos da igreja (Culto especial, Culto da semana, Culto de domingo) com hero próprio, link compartilhável e reordenação por arrastar.' }),
        el('li', { textContent: 'Diagrama de acordes interativo (Violão e Piano) ao tocar em qualquer nota.' }),
        el('li', { textContent: 'Modo Cantor / Instrumentista, Padrão / Pocket, ocultar cifra, rolagem automática, passador por swipe e tema Claro/Escuro.' }),
        el('li', { textContent: 'PWA instalável com cache offline, Favoritas e formulário para Sugerir nova cifra.' }),
      ]),
      el('h3', { className: 'font-display', style: { margin: '14px 0 6px', fontSize: '16px' }, textContent: 'Novidades v5' }),
      el('ul', { style: { paddingLeft: '18px', margin: '0' } }, [
        el('li', { textContent: 'Identidade visual escura refinada com acentos âmbar, tipografia editorial e fotos de culto.' }),
        el('li', { textContent: 'Índice alfabético em dois carrosséis (A–Z e artistas da letra).' }),
        el('li', { textContent: 'Ranking real Top Cifras e seção Últimas adicionadas.' }),
        el('li', { textContent: 'Painel Admin protegido para editar cifras, aprovar sugestões, importar TXT/HTML, gerenciar eventos e mesclar músicos.' }),
      ]),
    ])
  );
}

// --- Chord Diagram Popover ---
function openChordDiagramModal(chordSymbol) {
  let mode = 'guitar';
  const holder = el('div', { className: 'chord-diagram-box' });

  const renderDiagram = () => {
    holder.replaceChildren();
    const svg =
      mode === 'guitar'
        ? renderGuitarDiagramSvg(chordSymbol)
        : renderPianoDiagramSvg(chordSymbol);
    if (svg) {
      holder.appendChild(svg);
    } else {
      holder.appendChild(
        el('div', {
          className: 'empty-state',
          style: { width: '100%' },
          textContent: `Diagrama de ${mode === 'guitar' ? 'violão' : 'piano'} ainda não disponível para "${chordSymbol}".`,
        })
      );
    }
  };

  const guitarTab = el('button', {
    type: 'button',
    className: 'filter-tab active',
    textContent: 'Violão',
    onclick: () => {
      mode = 'guitar';
      guitarTab.classList.add('active');
      pianoTab.classList.remove('active');
      renderDiagram();
    },
  });
  const pianoTab = el('button', {
    type: 'button',
    className: 'filter-tab',
    textContent: 'Piano',
    onclick: () => {
      mode = 'piano';
      pianoTab.classList.add('active');
      guitarTab.classList.remove('active');
      renderDiagram();
    },
  });

  renderDiagram();
  openSimpleModal(
    `Acorde ${chordSymbol}`,
    el('div', {}, [
      el('div', { className: 'search-filters', style: { marginTop: 0, justifyContent: 'center' } }, [
        guitarTab,
        pianoTab,
      ]),
      holder,
    ])
  );
}

// --- Song Row Helper ---
function createSongRow(song, options = {}) {
  const ap = song.artistPath;
  const sp = song.songPath || song.path;
  const fav = isFavorite(ap, sp);

  const favBtn = el('button', {
    type: 'button',
    className: `fav-btn ${fav ? 'active' : ''}`,
    title: fav ? 'Remover dos favoritos' : 'Favoritar',
    textContent: fav ? '★' : '☆',
    onclick: (e) => {
      e.stopPropagation();
      toggleFavorite(song);
      const nowFav = isFavorite(ap, sp);
      favBtn.classList.toggle('active', nowFav);
      favBtn.textContent = nowFav ? '★' : '☆';
    },
  });

  const rowChildren = [];
  if (options.rank !== undefined) {
    rowChildren.push(el('span', { className: 'rank-num', textContent: `#${options.rank}` }));
  }

  const mainBtn = el(
    'button',
    {
      type: 'button',
      className: 'song-row-btn',
      onclick: () => {
        if (options.onOpen) {
          options.onOpen(song);
        } else {
          state.currentContext = options.context || null;
          navigate(`/artista/${encodeURIComponent(ap)}/${encodeURIComponent(sp)}`);
        }
      },
    },
    [
      el('div', { style: { minWidth: 0, flex: 1 } }, [
        el('span', { className: 'song-row-title', textContent: song.name }),
        options.showArtist !== false
          ? el('span', {
              className: 'song-row-sub',
              textContent:
                options.views !== undefined
                  ? `${song.artist} · ${options.views} aberturas`
                  : song.artist,
            })
          : null,
        song.snippet
          ? el('span', { className: 'song-row-snippet' }, [
              buildHighlightedSnippet(song.snippet, state.searchQuery),
            ])
          : null,
      ]),
      song.defaultTone
        ? el('span', { className: 'tone-chip', textContent: song.defaultTone })
        : null,
    ]
  );

  rowChildren.push(mainBtn, favBtn);
  return el('div', { className: 'song-row' }, rowChildren);
}

// --- Modal: Create Event ---
function openCreateEventModal(onCreated) {
  let selectedHero = (state.gallery[0] && state.gallery[0].url) || '/images/culto-especial.jpg';
  const nameInput = el('input', { className: 'input', placeholder: 'Ex.: Culto da Virada' });
  const descInput = el('input', { className: 'input', placeholder: 'Descrição breve (opcional)' });
  const dateInput = el('input', { className: 'input', type: 'date' });
  const galleryWrap = el('div', { className: 'gallery-grid' });

  for (const imgItem of state.gallery) {
    const item = el(
      'button',
      {
        type: 'button',
        className: `gallery-item ${imgItem.url === selectedHero ? 'selected' : ''}`,
        title: imgItem.label,
        onclick: () => {
          selectedHero = imgItem.url;
          galleryWrap.querySelectorAll('.gallery-item').forEach((n) => n.classList.remove('selected'));
          item.classList.add('selected');
        },
      },
      [el('img', { src: imgItem.url, alt: imgItem.label, referrerpolicy: 'no-referrer' })]
    );
    galleryWrap.appendChild(item);
  }

  const submitBtn = el('button', {
    type: 'button',
    className: 'btn-primary',
    style: { width: '100%' },
    textContent: 'Criar evento',
    onclick: async () => {
      const name = nameInput.value.trim();
      if (!name) return showToast('Informe o nome do evento');
      const res = await fetch('/api/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          description: descInput.value.trim(),
          eventDate: dateInput.value,
          heroImage: selectedHero,
          type: 'personalizado',
        }),
      });
      const data = await res.json();
      if (!res.ok) return showToast(data.error || 'Erro ao criar evento');
      await refreshEvents();
      modal.close();
      if (onCreated) {
        onCreated(data.event);
        openEventShareModal(data.event, true);
      } else {
        await navigate(`/evento/${encodeURIComponent(data.event.slug)}`);
        openEventShareModal(data.event, true);
      }
    },
  });

  const modal = openSimpleModal(
    'Novo evento',
    el('div', {}, [
      el('div', { className: 'field' }, [el('label', { textContent: 'Nome do evento' }), nameInput]),
      el('div', { className: 'field' }, [el('label', { textContent: 'Descrição' }), descInput]),
      el('div', { className: 'field' }, [el('label', { textContent: 'Data (opcional)' }), dateInput]),
      el('div', { className: 'field' }, [el('label', { textContent: 'Imagem do hero' }), galleryWrap]),
      submitBtn,
    ])
  );
}

// --- Modal: Event Created / Share Warning Popup ---
function openEventShareModal(ev, isNew = false) {
  const shareUrl = `${window.location.origin}/evento/${encodeURIComponent(ev.slug)}`;
  const urlInput = el('input', {
    className: 'input',
    value: shareUrl,
    readonly: true,
    'aria-label': 'Link do evento',
  });
  urlInput.addEventListener('click', () => urlInput.select());

  const copyBtn = el('button', {
    type: 'button',
    className: 'btn-primary',
    textContent: 'Copiar link',
    onclick: async () => {
      try {
        await navigator.clipboard.writeText(shareUrl);
        showToast('Link do evento copiado!');
      } catch {
        urlInput.select();
        showToast('Selecione e copie o link acima');
      }
    },
  });

  const shareBtn = typeof navigator.share === 'function'
    ? el('button', {
        type: 'button',
        className: 'btn-ghost',
        textContent: 'Compartilhar',
        onclick: async () => {
          try {
            await navigator.share({
              title: ev.name,
              text: `Repertório do evento: ${ev.name}`,
              url: shareUrl,
            });
          } catch {}
        },
      })
    : null;

  const doneBtn = el('button', {
    type: 'button',
    className: 'btn-ghost',
    textContent: isNew ? 'Adicionar músicas' : 'Fechar',
    onclick: () => modal.close(),
  });

  const modal = openSimpleModal(
    isNew ? 'Evento criado · Salve o link' : 'Compartilhar link do evento',
    el('div', { className: 'event-share-body' }, [
      el('div', { className: 'event-warning-box', role: 'note' }, [
        el('strong', { textContent: 'Atenção: ' }),
        el('span', {
          textContent:
            'Ao finalizar a criação do evento com as músicas, compartilhe e salve o link do evento. Não há garantias de que ele ficará salvo depois de algumas horas.',
        }),
      ]),
      el('div', { className: 'field' }, [
        el('label', { textContent: `Link · ${ev.name}` }),
        urlInput,
      ]),
      el('div', { className: 'event-modal-actions' }, [copyBtn, shareBtn, doneBtn]),
    ])
  );
}

// --- Modal: Edit Custom Event ---
function openEditEventModal(ev, onSaved) {
  let selectedHero = ev.heroImage || (state.gallery[0] && state.gallery[0].url) || '/images/culto-especial.jpg';
  const nameInput = el('input', { className: 'input', value: ev.name || '', placeholder: 'Nome do evento' });
  const descInput = el('input', { className: 'input', value: ev.description || '', placeholder: 'Descrição breve (opcional)' });
  const dateInput = el('input', { className: 'input', type: 'date', value: ev.eventDate || '' });
  const galleryWrap = el('div', { className: 'gallery-grid' });

  for (const imgItem of state.gallery) {
    const item = el(
      'button',
      {
        type: 'button',
        className: `gallery-item ${imgItem.url === selectedHero ? 'selected' : ''}`,
        title: imgItem.label,
        onclick: () => {
          selectedHero = imgItem.url;
          galleryWrap.querySelectorAll('.gallery-item').forEach((n) => n.classList.remove('selected'));
          item.classList.add('selected');
        },
      },
      [el('img', { src: imgItem.url, alt: imgItem.label, referrerpolicy: 'no-referrer' })]
    );
    galleryWrap.appendChild(item);
  }

  const saveBtn = el('button', {
    type: 'button',
    className: 'btn-primary',
    style: { width: '100%' },
    textContent: 'Salvar alterações',
    onclick: async () => {
      const name = nameInput.value.trim();
      if (!name) return showToast('Informe o nome do evento');
      const res = await fetch(`/api/events/${encodeURIComponent(ev.slug)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          description: descInput.value.trim(),
          eventDate: dateInput.value,
          heroImage: selectedHero,
        }),
      });
      const data = await res.json();
      if (!res.ok) return showToast(data.error || 'Erro ao atualizar evento');
      await refreshEvents();
      modal.close();
      showToast('Evento atualizado!');
      if (onSaved) onSaved(data.event);
    },
  });

  const modal = openSimpleModal(
    'Editar evento',
    el('div', {}, [
      el('div', { className: 'field' }, [el('label', { textContent: 'Nome do evento' }), nameInput]),
      el('div', { className: 'field' }, [el('label', { textContent: 'Descrição' }), descInput]),
      el('div', { className: 'field' }, [el('label', { textContent: 'Data (opcional)' }), dateInput]),
      el('div', { className: 'field' }, [el('label', { textContent: 'Imagem do hero' }), galleryWrap]),
      saveBtn,
    ])
  );
}

// --- Modal: Delete Custom Event Confirmation ---
function openDeleteEventModal(ev, onDeleted) {
  const cancelBtn = el('button', {
    type: 'button',
    className: 'btn-ghost',
    textContent: 'Cancelar',
    onclick: () => modal.close(),
  });
  const confirmBtn = el('button', {
    type: 'button',
    className: 'btn-danger',
    textContent: 'Apagar evento',
    onclick: async () => {
      const res = await fetch(`/api/events/${encodeURIComponent(ev.slug)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return showToast(data.error || 'Não foi possível apagar');
      await refreshEvents();
      modal.close();
      showToast('Evento apagado');
      if (onDeleted) onDeleted();
    },
  });

  const modal = openSimpleModal(
    'Apagar evento',
    el('div', { className: 'event-share-body' }, [
      el('p', {
        style: { margin: '0', fontSize: '14px', lineHeight: '1.55', color: 'var(--text-body)' },
        textContent: `Tem certeza de que deseja apagar o evento "${ev.name}" e a lista de músicas vinculada a ele? Essa ação não pode ser desfeita.`,
      }),
      el('div', { className: 'event-modal-actions' }, [confirmBtn, cancelBtn]),
    ])
  );
}

// --- Modal: Add Song to Event (from Song Header or Event Page) ---
function openAddToEventModal(song) {
  const list = el('div', { className: 'songs-card-list' });
  for (const ev of state.events) {
    list.appendChild(
      el('div', { className: 'song-row' }, [
        el(
          'button',
          {
            type: 'button',
            className: 'song-row-btn',
            onclick: async () => {
              const res = await fetch(`/api/events/${encodeURIComponent(ev.slug)}/songs`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  artistPath: song.artistPath,
                  songPath: song.path || song.songPath,
                  name: song.name,
                  artist: song.artist,
                  defaultTone: song.defaultTone,
                }),
              });
              if (res.ok) {
                await refreshEvents();
                modal.close();
                showToast(`Adicionada em "${ev.name}"`);
              } else {
                showToast('Não foi possível adicionar');
              }
            },
          },
          [
            el('div', {}, [
              el('span', { className: 'song-row-title', textContent: ev.name }),
              el('span', {
                className: 'song-row-sub',
                textContent: `${ev.songCount} música(s)`,
              }),
            ]),
            el('span', { className: 'tone-chip', textContent: '+ Adicionar' }),
          ]
        ),
      ])
    );
  }
  const modal = openSimpleModal('Adicionar a um evento', list);
}

// --- VIEW 1: HOME ---
function renderHome() {
  rootEl.replaceChildren();
  rootEl.appendChild(buildTopBar());

  const shell = el('main', { className: 'page-shell' });

  // 1. Minimalist Hero Card with embedded Search
  const searchResultsBox = el('div', { id: 'searchResultsBox', className: 'hero-search-results' });
  const searchInput = el('input', {
    className: 'hero-search-input',
    type: 'search',
    placeholder: 'Digite título, cantor ou verso...',
    value: state.searchQuery,
    autocomplete: 'off',
    'aria-label': 'Buscar cifra ou trecho da letra',
  });

  const makeFilterTab = (mode, fullLabel, shortLabel) =>
    el(
      'button',
      {
        type: 'button',
        className: `hero-search-tab hero-search-tab-${mode} ${state.searchMode === mode ? 'active' : ''}`,
        onclick: (e) => {
          state.searchMode = mode;
          e.currentTarget
            .closest('.hero-search-tabs')
            ?.querySelectorAll('.hero-search-tab')
            .forEach((b) => b.classList.remove('active'));
          e.currentTarget.classList.add('active');
          if (state.searchQuery.trim()) runHomeSearch(searchResultsBox);
        },
      },
      [
        el('span', { className: 'label-full', textContent: fullLabel }),
        el('span', { className: 'label-short', textContent: shortLabel }),
      ]
    );

  const runSearchHandler = () => {
    state.searchQuery = searchInput.value;
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      if (!state.searchQuery.trim()) {
        searchResultsBox.replaceChildren();
      } else {
        runHomeSearch(searchResultsBox);
      }
    }, 180);
  };
  searchInput.addEventListener('input', runSearchHandler);

  const totalSongsCount = state.totalSongs || 0;
  const artistsCount = state.artists.length || 0;
  const eventsCount = state.events.length || 0;

  shell.appendChild(
    el('section', { className: 'hero-shell reveal visible' }, [
      el('img', {
        className: 'hero-bg-img',
        src: '/images/biblia.jpg',
        alt: 'Altar de louvor com Bíblia aberta',
        decoding: 'async',
      }),
      el('div', { className: 'hero-spotlight', 'aria-hidden': 'true' }),
      el('div', { className: 'hero-scrim', 'aria-hidden': 'true' }),
      el('div', { className: 'hero-inner' }, [
        el('div', { className: 'hero-kicker' }, [
          el('span', { className: 'hero-kicker-line', 'aria-hidden': 'true' }),
          el('span', { textContent: 'Ministério de Louvor' }),
        ]),
        el('h1', { className: 'hero-title' }, [
          el('span', { className: 'hero-title-main', textContent: 'App Cifras' }),
          el('span', { className: 'hero-title-sub', textContent: 'Culto Filadélfia' }),
        ]),
        el('p', {
          className: 'hero-subtitle',
          textContent:
            'Repertório dos cultos, transposição instantânea e modo palco offline para instrumentistas e cantores no altar.',
        }),
        el('div', { className: 'hero-stats' }, [
          el('span', { className: 'hero-stat-item' }, [
            el('strong', { textContent: String(totalSongsCount) }),
            ' cifras no acervo',
          ]),
          el('span', { className: 'hero-stat-dot', 'aria-hidden': 'true', textContent: '·' }),
          el('span', { className: 'hero-stat-item' }, [
            el('strong', { textContent: String(artistsCount) }),
            ' cantores e ministérios',
          ]),
          el('span', { className: 'hero-stat-dot', 'aria-hidden': 'true', textContent: '·' }),
          el('span', { className: 'hero-stat-item' }, [
            el('strong', { textContent: String(eventsCount) }),
            eventsCount === 1 ? ' culto ativo' : ' cultos ativos',
          ]),
        ]),
        el('div', { className: 'hero-search-card' }, [
          el('div', { className: 'hero-search-label', textContent: 'Buscar cifra ou trecho da letra' }),
          el('div', { className: 'hero-search-tabs', role: 'tablist', 'aria-label': 'Filtro de busca' }, [
            makeFilterTab('all', 'Tudo', 'Tudo'),
            makeFilterTab('title', 'Título da música', 'Título'),
            makeFilterTab('lyrics', 'Texto da música', 'Letra'),
          ]),
          el('div', { className: 'hero-search-input-wrap' }, [
            el('span', { className: 'hero-search-icon', 'aria-hidden': 'true' }, [createDockIcon('search', 17)]),
            searchInput,
          ]),
          searchResultsBox,
        ]),
      ]),
    ])
  );

  // 1b. Worship & Praise Bible Verse Transition Banner
  if (verseTimer) {
    clearInterval(verseTimer);
    verseTimer = null;
  }
  const verseTextEl = el('blockquote', {
    className: 'verse-quote',
    textContent: `“${WORSHIP_VERSES[verseIndex].text}”`,
  });
  const verseRefEl = el('cite', {
    className: 'verse-ref',
    textContent: WORSHIP_VERSES[verseIndex].ref,
  });
  const verseContentEl = el('div', { className: 'verse-content' }, [verseTextEl, verseRefEl]);
  const verseDots = WORSHIP_VERSES.map((v, i) =>
    el('button', {
      type: 'button',
      className: `verse-dot ${i === verseIndex ? 'active' : ''}`,
      'aria-label': `Ver versículo ${v.ref}`,
      onclick: () => goToVerse(i, true),
    })
  );

  let verseAnimating = false;
  const applyVerse = (nextIdx) => {
    if (verseAnimating || nextIdx === verseIndex) return;
    verseAnimating = true;
    verseContentEl.classList.add('fading');
    setTimeout(() => {
      verseIndex = (nextIdx + WORSHIP_VERSES.length) % WORSHIP_VERSES.length;
      verseTextEl.textContent = `“${WORSHIP_VERSES[verseIndex].text}”`;
      verseRefEl.textContent = WORSHIP_VERSES[verseIndex].ref;
      verseDots.forEach((dot, i) => dot.classList.toggle('active', i === verseIndex));
      verseContentEl.classList.remove('fading');
      verseAnimating = false;
    }, 320);
  };

  let versePaused = false;
  const startVerseRotation = () => {
    if (verseTimer) clearInterval(verseTimer);
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    verseTimer = setInterval(() => {
      if (!versePaused && document.body.contains(verseContentEl)) {
        applyVerse((verseIndex + 1) % WORSHIP_VERSES.length);
      }
    }, 6500);
  };

  const goToVerse = (idx, restart = false) => {
    applyVerse(idx);
    if (restart) startVerseRotation();
  };

  const verseBanner = el(
    'section',
    {
      className: 'verse-banner reveal visible',
      'aria-label': 'Versículos de adoração e louvor',
      onmouseenter: () => { versePaused = true; },
      onmouseleave: () => { versePaused = false; },
    },
    [
      el('div', { className: 'verse-top' }, [
        el('span', { className: 'verse-kicker', textContent: 'Palavra para o altar' }),
        el('div', { className: 'verse-arrows' }, [
          el(
            'button',
            {
              type: 'button',
              className: 'verse-arrow-btn',
              'aria-label': 'Versículo anterior',
              onclick: () => goToVerse(verseIndex - 1, true),
            },
            [createDockIcon('chevron-left', 14)]
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'verse-arrow-btn',
              'aria-label': 'Próximo versículo',
              onclick: () => goToVerse(verseIndex + 1, true),
            },
            [createDockIcon('chevron-right', 14)]
          ),
        ]),
      ]),
      verseContentEl,
      el('div', { className: 'verse-dots', role: 'tablist', 'aria-label': 'Selecionar versículo' }, verseDots),
    ]
  );

  shell.appendChild(verseBanner);
  startVerseRotation();

  // 2. Continuar de onde parou
  if (state.lastSong && state.lastSong.artistPath && state.lastSong.songPath) {
    const ls = state.lastSong;
    const toneDisplay = ls.defaultTone
      ? transposeChordText(ls.defaultTone, ls.transpose || 0)
      : ls.transpose
      ? `${ls.transpose > 0 ? '+' : ''}${ls.transpose}`
      : 'Orig';

    shell.appendChild(
      el('section', { className: 'section-block reveal' }, [
        el(
          'button',
          {
            type: 'button',
            className: 'continue-card',
            onclick: () => {
              state.currentContext = ls.context || null;
              navigate(
                `/artista/${encodeURIComponent(ls.artistPath)}/${encodeURIComponent(ls.songPath)}?resume=1`
              );
            },
          },
          [
            el('div', { style: { minWidth: 0 } }, [
              el('span', { className: 'font-mono-label', style: { color: 'var(--accent)' }, textContent: 'Continuar de onde parou' }),
              el('h2', { className: 'continue-title', textContent: ls.name }),
              el('p', {
                className: 'continue-meta',
                textContent: `${ls.artist} · Modo ${ls.viewMode === 'pocket' ? 'Pocket' : 'Padrão'}`,
              }),
            ]),
            el('span', { className: 'tone-chip', textContent: `Tom ${toneDisplay}` }),
          ]
        ),
      ])
    );
  }

  // 3. Eventos da igreja
  const eventsGrid = el('div', { className: 'events-grid' });
  for (const ev of state.events) {
    eventsGrid.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'event-card',
          onclick: () => navigate(`/evento/${encodeURIComponent(ev.slug)}`),
        },
        [
          el('img', { src: ev.heroImage, alt: ev.name, referrerpolicy: 'no-referrer' }),
          el('div', { className: 'event-card-scrim' }),
          el('div', { className: 'event-card-body' }, [
            el('span', {
              className: 'font-mono-label event-card-kicker',
              textContent: ev.eventDate ? ev.eventDate : ev.isCore ? 'Evento principal' : 'Evento',
            }),
            el('h3', { className: 'event-card-title', textContent: ev.name }),
            el('p', {
              className: 'event-card-meta',
              textContent:
                ev.songCount === 1 ? '1 música no repertório' : `${ev.songCount} músicas no repertório`,
            }),
          ]),
        ]
      )
    );
  }

  shell.appendChild(
    el('section', { className: 'section-block reveal' }, [
      buildSectionDivider('Repertórios · Culto'),
      el('div', { className: 'section-heading-row' }, [
        el('div', {}, [
          el('h2', { className: 'section-title', textContent: 'Eventos da igreja' }),
          el('p', { className: 'section-sub', textContent: 'Monte a ordem das músicas e compartilhe o link com a equipe.' }),
        ]),
        el('button', {
          type: 'button',
          className: 'btn-ghost',
          textContent: '+ Adicionar evento',
          onclick: () => openCreateEventModal(),
        }),
      ]),
      eventsGrid,
    ])
  );

  // 4. Índice alfabético — dois carrosséis
  const byLetter = new Map();
  for (const a of state.artists) {
    const l = a.initial || '#';
    if (!byLetter.has(l)) byLetter.set(l, []);
    byLetter.get(l).push(a);
  }
  if (!byLetter.has(state.selectedLetter)) {
    const first = ALPHABET.find((l) => byLetter.has(l));
    if (first) state.selectedLetter = first;
  }

  const lettersRow = el('div', { className: 'letters-carousel' });
  const artistsRow = el('div', { className: 'artists-carousel' });

  const renderArtistsRow = () => {
    artistsRow.replaceChildren();
    const list = byLetter.get(state.selectedLetter) || [];
    for (const artist of list) {
      artistsRow.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'artist-chip-card',
            onclick: () => navigate(`/artista/${encodeURIComponent(artist.path)}`),
          },
          [
            createAvatar(artist, 48),
            el('div', { className: 'artist-info' }, [
              el('p', { className: 'artist-name', textContent: artist.name }),
              el('p', {
                className: 'artist-meta',
                textContent:
                  artist.songCount === null || artist.songCount === undefined
                    ? 'Carregar cifras'
                    : artist.songCount === 1
                    ? '1 cifra'
                    : `${artist.songCount} cifras`,
              }),
            ]),
          ]
        )
      );
    }
  };

  for (const letter of ALPHABET) {
    const hasItems = byLetter.has(letter);
    lettersRow.appendChild(
      el('button', {
        type: 'button',
        className: `letter-btn ${hasItems ? '' : 'empty'} ${state.selectedLetter === letter ? 'active' : ''}`,
        disabled: !hasItems,
        textContent: letter,
        onclick: () => {
          if (!hasItems) return;
          state.selectedLetter = letter;
          lettersRow.querySelectorAll('.letter-btn').forEach((b) => b.classList.remove('active'));
          lettersRow.querySelector(`button[data-letter="${letter}"]`)?.classList.add('active');
          renderArtistsRow();
        },
        dataset: { letter },
      })
    );
  }
  renderArtistsRow();

  shell.appendChild(
    el('section', { className: 'section-block reveal' }, [
      buildSectionDivider('Índice · A–Z'),
      el('div', { className: 'section-heading-row' }, [
        el('h2', { className: 'section-title', textContent: 'Cantores e artistas' }),
        el('span', {
          className: 'section-sub',
          textContent: `${state.artists.length} artistas · ${state.totalSongs.toLocaleString('pt-BR')} cifras`,
        }),
      ]),
      lettersRow,
      artistsRow,
    ])
  );

  // 5. Acervo completo + Sugerir nova cifra
  const fullCatalogList = el('div', { className: 'songs-card-list' });
  const visibleArtists = state.artists.slice(0, 12);
  for (const artist of visibleArtists) {
    fullCatalogList.appendChild(
      el('div', { className: 'song-row' }, [
        el(
          'button',
          {
            type: 'button',
            className: 'song-row-btn',
            onclick: () => navigate(`/artista/${encodeURIComponent(artist.path)}`),
          },
          [
            el('div', {}, [
              el('span', { className: 'song-row-title', textContent: artist.name }),
              el('span', {
                className: 'song-row-sub',
                textContent:
                  artist.songCount === null || artist.songCount === undefined
                    ? 'No acervo do GitHub'
                    : `${artist.songCount} cifras`,
              }),
            ]),
            el('span', { style: { color: 'var(--text-faint)' }, textContent: '→' }),
          ]
        ),
      ])
    );
  }

  let catalogExpanded = false;
  const expandBtn = el('button', {
    type: 'button',
    className: 'btn-ghost',
    textContent: `Ver todos (${state.artists.length})`,
    onclick: () => {
      catalogExpanded = !catalogExpanded;
      fullCatalogList.replaceChildren();
      const target = catalogExpanded ? state.artists : state.artists.slice(0, 12);
      for (const artist of target) {
        fullCatalogList.appendChild(
          el('div', { className: 'song-row' }, [
            el(
              'button',
              {
                type: 'button',
                className: 'song-row-btn',
                onclick: () => navigate(`/artista/${encodeURIComponent(artist.path)}`),
              },
              [
                el('div', {}, [
                  el('span', { className: 'song-row-title', textContent: artist.name }),
                  el('span', {
                    className: 'song-row-sub',
                    textContent:
                      artist.songCount === null || artist.songCount === undefined
                        ? 'No acervo do GitHub'
                        : `${artist.songCount} cifras`,
                  }),
                ]),
                el('span', { style: { color: 'var(--text-faint)' }, textContent: '→' }),
              ]
            ),
          ])
        );
      }
      expandBtn.textContent = catalogExpanded ? 'Mostrar menos' : `Ver todos (${state.artists.length})`;
    },
  });

  shell.appendChild(
    el('section', { className: 'section-block reveal' }, [
      buildSectionDivider('Acervo · Completo'),
      el('div', { className: 'section-heading-row' }, [
        el('h2', { className: 'section-title', textContent: 'Acervo completo' }),
        el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, [
          el('button', {
            type: 'button',
            className: 'btn-ghost',
            textContent: `Favoritas (${state.favorites.length})`,
            onclick: () => navigate('/favoritas'),
          }),
          el('button', {
            type: 'button',
            className: 'btn-primary',
            textContent: '+ Sugerir nova cifra',
            onclick: () => navigate('/sugerir'),
          }),
        ]),
      ]),
      fullCatalogList,
      el('div', { style: { marginTop: '12px', textAlign: 'center' } }, [expandBtn]),
    ])
  );

  // 6. Atualizações recentes: Últimas adicionadas + Top Cifras
  const recentCard = el('div', { className: 'songs-card-list' });
  if (state.highlights.recent.length) {
    for (const s of state.highlights.recent.slice(0, 6)) {
      recentCard.appendChild(createSongRow(s));
    }
  } else {
    recentCard.appendChild(el('div', { className: 'empty-state', textContent: 'Nenhuma cifra recente ainda.' }));
  }

  const topCard = el('div', { className: 'songs-card-list' });
  if (state.highlights.top.length) {
    state.highlights.top.slice(0, 6).forEach((s, idx) => {
      topCard.appendChild(createSongRow(s, { rank: idx + 1, views: s.views }));
    });
  } else {
    topCard.appendChild(
      el('div', {
        className: 'empty-state',
        textContent: 'Abra cifras para construir o ranking Top Cifras.',
      })
    );
  }

  shell.appendChild(
    el('section', { className: 'section-block reveal' }, [
      buildSectionDivider('Sync · Log'),
      el('div', { className: 'highlights-grid' }, [
        el('div', {}, [
          el('h3', { className: 'section-title', style: { fontSize: '20px', marginBottom: '10px' }, textContent: 'Últimas adicionadas' }),
          recentCard,
        ]),
        el('div', {}, [
          el('h3', { className: 'section-title', style: { fontSize: '20px', marginBottom: '10px' }, textContent: 'Top Cifras' }),
          topCard,
        ]),
      ]),
    ])
  );

  rootEl.appendChild(shell);
  rootEl.appendChild(buildFooter());
  if (state.searchQuery.trim()) runHomeSearch(searchResultsBox);
  initRevealObserver();
}

async function runHomeSearch(container) {
  const q = state.searchQuery.trim();
  if (!q) return container.replaceChildren();
  container.replaceChildren(
    el('p', { className: 'section-sub', textContent: 'Buscando...' })
  );
  const res = await fetch(
    `/api/search?q=${encodeURIComponent(q)}&mode=${encodeURIComponent(state.searchMode)}`
  );
  if (!res.ok) return;
  const data = await res.json();
  container.replaceChildren();

  if (!data.artists.length && !data.results.length) {
    container.appendChild(
      el('div', {
        className: 'empty-state',
        textContent: 'Nenhum resultado encontrado para esta busca.',
      })
    );
    return;
  }

  if (data.artists.length) {
    const row = el('div', { className: 'artists-carousel' });
    for (const a of data.artists) {
      row.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'artist-chip-card',
            onclick: () => navigate(`/artista/${encodeURIComponent(a.path)}`),
          },
          [
            createAvatar(a, 40),
            el('div', { className: 'artist-info' }, [
              el('p', { className: 'artist-name', textContent: a.name }),
              el('p', {
                className: 'artist-meta',
                textContent: a.songCount !== null ? `${a.songCount} cifras` : 'Abrir',
              }),
            ]),
          ]
        )
      );
    }
    container.appendChild(row);
  }

  if (data.results.length) {
    const list = el('div', { className: 'songs-card-list', style: { marginTop: '8px' } });
    for (const song of data.results.slice(0, 30)) {
      list.appendChild(createSongRow(song));
    }
    container.appendChild(list);
  }
}

// --- VIEW 2: ARTIST PAGE ---
async function renderArtistPage(slug) {
  rootEl.replaceChildren(buildTopBar());
  const shell = el('main', { className: 'page-shell' });
  shell.appendChild(el('div', { className: 'empty-state', style: { marginTop: '20px' }, textContent: 'Carregando cifras...' }));
  rootEl.appendChild(shell);

  const res = await fetch(`/api/artists/${encodeURIComponent(slug)}/songs`);
  shell.replaceChildren();
  if (!res.ok) {
    shell.appendChild(el('div', { className: 'empty-state', style: { marginTop: '20px' }, textContent: 'Artista não encontrado.' }));
    return;
  }
  const data = await res.json();
  const context = {
    type: 'artist',
    title: data.artist.name,
    slug: data.artist.path,
    songs: data.songs.map((s) => ({ ...s, songPath: s.path })),
  };

  shell.appendChild(
    el('div', { style: { marginTop: '18px' } }, [
      el('button', { type: 'button', className: 'btn-ghost', textContent: '← Início', onclick: () => navigate('/') }),
    ])
  );

  shell.appendChild(
    el('div', {
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: '16px',
        padding: '20px',
        marginTop: '14px',
        borderRadius: '24px',
        background: 'var(--surface)',
        border: '1px solid var(--border)',
      },
    }, [
      createAvatar(data.artist, 68),
      el('div', {}, [
        el('h1', { className: 'section-title', textContent: data.artist.name }),
        el('p', { className: 'section-sub', textContent: `${data.songs.length} cifras disponíveis` }),
      ]),
    ])
  );

  const list = el('div', { className: 'songs-card-list', style: { marginTop: '16px' } });
  for (const song of data.songs) {
    list.appendChild(createSongRow(song, { showArtist: false, context }));
  }
  shell.appendChild(list);
  rootEl.appendChild(buildFooter());
}

// --- VIEW 3: EVENT PAGE ---
async function renderEventPage(slug) {
  rootEl.replaceChildren(buildTopBar());
  const shell = el('main', { className: 'page-shell' });
  shell.appendChild(el('div', { className: 'empty-state', style: { marginTop: '20px' }, textContent: 'Carregando evento...' }));
  rootEl.appendChild(shell);

  const res = await fetch(`/api/events/${encodeURIComponent(slug)}`);
  shell.replaceChildren();
  if (!res.ok) {
    shell.appendChild(el('div', { className: 'empty-state', style: { marginTop: '20px' }, textContent: 'Evento não encontrado.' }));
    return;
  }
  const { event: ev } = await res.json();

  shell.appendChild(
    el('div', { style: { marginTop: '16px' } }, [
      el('button', { type: 'button', className: 'btn-ghost', textContent: '← Início', onclick: () => navigate('/') }),
    ])
  );

  shell.appendChild(
    el('section', { className: 'event-hero' }, [
      el('img', { src: ev.heroImage, alt: ev.name, referrerpolicy: 'no-referrer' }),
      el('div', { className: 'event-hero-scrim' }),
      el('div', { className: 'event-hero-content' }, [
        el('span', {
          className: 'font-mono-label',
          style: { color: '#fbbf24' },
          textContent: ev.eventDate ? ev.eventDate : `${ev.songCount} música(s)`,
        }),
        el('h1', { className: 'event-hero-title', textContent: ev.name }),
        ev.description ? el('p', { className: 'event-hero-desc', textContent: ev.description }) : null,
      ]),
    ])
  );

  const openSearchAddSong = () => {
    const input = el('input', { className: 'input', placeholder: 'Buscar música para adicionar...' });
    const box = el('div', { className: 'songs-card-list', style: { marginTop: '12px' } });
    let timer = null;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const q = input.value.trim();
        if (!q) return box.replaceChildren();
        const r = await fetch(`/api/search?q=${encodeURIComponent(q)}&mode=title`);
        const d = await r.json();
        box.replaceChildren();
        for (const s of d.results.slice(0, 20)) {
          box.appendChild(
            el('div', { className: 'song-row' }, [
              el(
                'button',
                {
                  type: 'button',
                  className: 'song-row-btn',
                  onclick: async () => {
                    const addRes = await fetch(`/api/events/${encodeURIComponent(ev.slug)}/songs`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        artistPath: s.artistPath,
                        songPath: s.path,
                        name: s.name,
                        artist: s.artist,
                        defaultTone: s.defaultTone,
                      }),
                    });
                    if (addRes.ok) {
                      await refreshEvents();
                      showToast(`"${s.name}" adicionada!`);
                      modal.close();
                      renderEventPage(ev.slug);
                    }
                  },
                },
                [
                  el('div', {}, [
                    el('span', { className: 'song-row-title', textContent: s.name }),
                    el('span', { className: 'song-row-sub', textContent: s.artist }),
                  ]),
                  el('span', { className: 'tone-chip', textContent: s.defaultTone || '+' }),
                ]
              ),
            ])
          );
        }
      }, 180);
    });
    const modal = openSimpleModal('Adicionar música ao evento', el('div', {}, [input, box]));
    setTimeout(() => input.focus(), 60);
  };

  shell.appendChild(
    el('div', { className: 'event-actions' }, [
      el('button', { type: 'button', className: 'btn-primary', textContent: '+ Adicionar música', onclick: openSearchAddSong }),
      el('button', {
        type: 'button',
        className: 'btn-ghost',
        textContent: 'Compartilhar link',
        onclick: () => openEventShareModal(ev, false),
      }),
      !ev.isCore
        ? el('button', {
            type: 'button',
            className: 'btn-ghost',
            textContent: 'Editar evento',
            onclick: () => openEditEventModal(ev, () => renderEventPage(ev.slug)),
          })
        : null,
      !ev.isCore
        ? el('button', {
            type: 'button',
            className: 'btn-danger',
            textContent: 'Apagar evento',
            onclick: () => openDeleteEventModal(ev, () => navigate('/')),
          })
        : null,
    ])
  );

  const listWrap = el('div', { className: 'songs-card-list', style: { marginTop: '18px' } });
  const eventSongs = [...ev.songs];
  const persistOrder = async () => {
    await fetch(`/api/events/${encodeURIComponent(ev.slug)}/songs/reorder`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        songs: eventSongs.map((s) => ({ artistPath: s.artistPath, songPath: s.songPath })),
      }),
    });
    await refreshEvents();
    showToast('Ordem salva');
  };

  let dragIndex = null;
  const renderEventSongs = () => {
    listWrap.replaceChildren();
    if (!eventSongs.length) {
      listWrap.appendChild(
        el('div', {
          className: 'empty-state',
          textContent: 'Nenhuma música neste evento ainda. Toque em "+ Adicionar música".',
        })
      );
      return;
    }

    const context = {
      type: 'event',
      title: ev.name,
      slug: ev.slug,
      songs: eventSongs.map((s) => ({ ...s, path: s.songPath })),
    };

    eventSongs.forEach((song, index) => {
      const row = el('div', { className: 'song-row', draggable: true });
      const handle = el('span', { className: 'drag-handle', title: 'Arrastar para reordenar', textContent: '☰' });

      row.addEventListener('dragstart', () => {
        dragIndex = index;
        row.classList.add('dragging');
      });
      row.addEventListener('dragend', () => {
        row.classList.remove('dragging');
        listWrap.querySelectorAll('.drag-over').forEach((n) => n.classList.remove('drag-over'));
      });
      row.addEventListener('dragover', (e) => {
        e.preventDefault();
        row.classList.add('drag-over');
      });
      row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
      row.addEventListener('drop', async (e) => {
        e.preventDefault();
        row.classList.remove('drag-over');
        if (dragIndex === null || dragIndex === index) return;
        const [moved] = eventSongs.splice(dragIndex, 1);
        eventSongs.splice(index, 0, moved);
        dragIndex = null;
        renderEventSongs();
        await persistOrder();
      });

      const moveBtnUp = index > 0
        ? el('button', {
            type: 'button',
            className: 'fav-btn',
            title: 'Mover para cima',
            textContent: '↑',
            onclick: async () => {
              const [m] = eventSongs.splice(index, 1);
              eventSongs.splice(index - 1, 0, m);
              renderEventSongs();
              await persistOrder();
            },
          })
        : null;

      const removeBtn = el('button', {
        type: 'button',
        className: 'fav-btn',
        title: 'Remover do evento',
        textContent: '✕',
        onclick: async () => {
          await fetch(`/api/events/${encodeURIComponent(ev.slug)}/songs`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ artistPath: song.artistPath, songPath: song.songPath }),
          });
          eventSongs.splice(index, 1);
          await refreshEvents();
          renderEventSongs();
          showToast('Música removida');
        },
      });

      const openBtn = el(
        'button',
        {
          type: 'button',
          className: 'song-row-btn',
          onclick: () => {
            state.currentContext = context;
            navigate(
              `/evento/${encodeURIComponent(ev.slug)}/${encodeURIComponent(song.artistPath)}/${encodeURIComponent(song.songPath)}`
            );
          },
        },
        [
          el('div', { style: { minWidth: 0 } }, [
            el('span', { className: 'song-row-title', textContent: `${index + 1}. ${song.name}` }),
            el('span', { className: 'song-row-sub', textContent: song.artist }),
          ]),
          song.defaultTone ? el('span', { className: 'tone-chip', textContent: song.defaultTone }) : null,
        ]
      );

      row.append(handle, openBtn, ...(moveBtnUp ? [moveBtnUp] : []), removeBtn);
      listWrap.appendChild(row);
    });
  };

  renderEventSongs();
  shell.appendChild(listWrap);
  rootEl.appendChild(buildFooter());
}

// --- VIEW 4: FAVORITES ---
function renderFavoritesPage() {
  rootEl.replaceChildren(buildTopBar());
  const shell = el('main', { className: 'page-shell' });
  shell.appendChild(
    el('div', { style: { marginTop: '18px' } }, [
      el('button', { type: 'button', className: 'btn-ghost', textContent: '← Início', onclick: () => navigate('/') }),
    ])
  );
  shell.appendChild(el('h1', { className: 'section-title', style: { marginTop: '14px' }, textContent: 'Favoritas' }));
  const list = el('div', { className: 'songs-card-list', style: { marginTop: '14px' } });
  if (!state.favorites.length) {
    list.appendChild(
      el('div', {
        className: 'empty-state',
        textContent: 'Nenhuma cifra favoritada ainda. Toque na estrela em qualquer música.',
      })
    );
  } else {
    const context = {
      type: 'favorites',
      title: 'Favoritas',
      slug: 'favoritas',
      songs: state.favorites.map((f) => ({ ...f, path: f.songPath })),
    };
    for (const f of state.favorites) {
      list.appendChild(createSongRow(f, { context }));
    }
  }
  shell.appendChild(list);
  rootEl.appendChild(buildFooter());
}

// --- VIEW 5: SONG PAGE (100% Mobile Focused) ---
async function renderSongPage(artistSlug, songSlug, eventSlug = null) {
  rootEl.replaceChildren(el('div', { className: 'empty-state', style: { margin: '40px 16px' }, textContent: 'Carregando cifra...' }));

  // Load event context if navigated directly to /evento/:e/:a/:s
  if (eventSlug && (!state.currentContext || state.currentContext.slug !== eventSlug)) {
    const evRes = await fetch(`/api/events/${encodeURIComponent(eventSlug)}`);
    if (evRes.ok) {
      const { event: ev } = await evRes.json();
      state.currentContext = {
        type: 'event',
        title: ev.name,
        slug: ev.slug,
        songs: ev.songs.map((s) => ({ ...s, path: s.songPath })),
      };
    }
  } else if (!eventSlug && (!state.currentContext || state.currentContext.type === 'artist' && state.currentContext.slug !== artistSlug)) {
    fetch(`/api/artists/${encodeURIComponent(artistSlug)}/songs`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) {
          state.currentContext = {
            type: 'artist',
            title: d.artist.name,
            slug: d.artist.path,
            songs: d.songs.map((s) => ({ ...s, songPath: s.path })),
          };
        }
      })
      .catch(() => {});
  }

  const res = await fetch(
    `/api/artists/${encodeURIComponent(artistSlug)}/songs/${encodeURIComponent(songSlug)}`
  );
  if (!res.ok) {
    rootEl.replaceChildren(
      buildTopBar(),
      el('div', { className: 'page-shell' }, [
        el('div', { className: 'empty-state', style: { marginTop: '24px' }, textContent: 'Cifra não encontrada.' }),
      ])
    );
    return;
  }

  const song = await res.json();
  const isResume = new URLSearchParams(window.location.search).get('resume') === '1';
  state.currentSong = song;
  state.chromeHidden = false;
  state.transpose =
    isResume &&
    state.lastSong &&
    state.lastSong.artistPath === song.artistPath &&
    state.lastSong.songPath === song.path
      ? state.lastSong.transpose || 0
      : 0;

  // Register view for Top Cifras
  fetch('/api/songs/view', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artistPath: song.artistPath, songPath: song.path }),
  }).catch(() => {});

  const persistLastSong = () => {
    state.lastSong = {
      artistPath: song.artistPath,
      songPath: song.path,
      name: song.name,
      artist: song.artist,
      defaultTone: song.defaultTone,
      transpose: state.transpose,
      viewMode: state.viewMode,
      scrollY: window.scrollY,
      context: state.currentContext,
    };
    savePrefs();
  };
  persistLastSong();

  const sheetEl = el('div', { id: 'chordSheet', className: 'chord-sheet' });
  const canvasEl = el(
    'main',
    {
      className: `song-canvas mode-${state.roleMode} ${state.viewMode === 'pocket' ? 'view-pocket' : ''} ${state.hideChords ? 'chords-hidden' : ''}`,
      onclick: (e) => {
        if (e.target.closest('.chord-token')) return;
        if (state.autoScrolling || state.scrollCountdown > 0) {
          stopAutoScroll();
          state.chromeHidden = false;
        } else if (state.keyPickerOpen) {
          state.keyPickerOpen = false;
        } else if (state.scrollPanelOpen) {
          state.scrollPanelOpen = false;
        } else {
          state.chromeHidden = !state.chromeHidden;
        }
        syncChromeVisibility();
      },
    },
    [sheetEl]
  );

  // Horizontal swipe to change song
  let touchStartX = 0;
  let touchStartY = 0;
  canvasEl.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) {
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    }
  }, { passive: true });
  canvasEl.addEventListener('touchend', (e) => {
    if (e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    if (Math.abs(dx) > 90 && Math.abs(dy) < 55) {
      stepSong(dx < 0 ? 1 : -1);
    }
  }, { passive: true });

  // Detect base key from song metadata or fallback to first chord in HTML
  const detectFallbackKey = () => {
    const m = String(song.html || '').match(/<b[^>]*>\s*([A-G][#b]?(?:m(?!aj))?)/);
    return m ? parseKeyName(m[1]) : null;
  };
  const baseKeyInfo = parseKeyName(song.defaultTone) || detectFallbackKey() || parseKeyName('C');
  const hasKnownKey = Boolean(parseKeyName(song.defaultTone) || detectFallbackKey());
  const keyOptions = baseKeyInfo.isMinor ? KEY_OPTIONS_MINOR : KEY_OPTIONS_MAJOR;

  const getActiveKeyName = () => {
    const targetIdx = ((baseKeyInfo.rootIdx + state.transpose) % 12 + 12) % 12;
    return keyOptions[targetIdx] || `${transposeNote(baseKeyInfo.root, state.transpose)}${baseKeyInfo.isMinor ? 'm' : ''}`;
  };

  const toneBtn = el('button', {
    type: 'button',
    className: 'dock-tone',
    title: 'Escolher tom',
    'aria-label': 'Escolher tom',
    'aria-expanded': 'false',
    onclick: () => {
      state.keyPickerOpen = !state.keyPickerOpen;
      if (state.keyPickerOpen && state.scrollPanelOpen) {
        state.scrollPanelOpen = false;
      }
      syncKeyPickerState();
      syncChromeVisibility();
    },
  });

  const keyResetBtn = el('button', {
    type: 'button',
    className: 'key-picker-reset',
    textContent: hasKnownKey ? `Original (${baseKeyInfo.display})` : 'Original',
    onclick: () => {
      state.transpose = 0;
      state.keyPickerOpen = false;
      refreshSheet();
      syncChromeVisibility();
    },
  });

  const keyButtons = keyOptions.map((keyName, idx) => {
    const btn = el('button', {
      type: 'button',
      className: 'key-picker-btn',
      textContent: keyName,
      onclick: () => {
        state.transpose = shortestTranspose(baseKeyInfo.rootIdx, idx);
        state.keyPickerOpen = false;
        refreshSheet();
        syncChromeVisibility();
      },
    });
    return { keyName, idx, btn };
  });

  const keyPickerPanel = el(
    'section',
    {
      id: 'keyPickerPanel',
      className: 'key-picker-panel',
      'aria-label': 'Escolher tom',
      hidden: !state.keyPickerOpen,
    },
    [
      el('div', { className: 'key-picker-header' }, [
        el('span', { className: 'key-picker-title', textContent: 'Escolher tom' }),
        el('div', { className: 'key-picker-actions' }, [
          keyResetBtn,
          el('button', {
            type: 'button',
            className: 'key-picker-close',
            'aria-label': 'Fechar seletor de tom',
            textContent: '×',
            onclick: () => {
              state.keyPickerOpen = false;
              syncKeyPickerState();
              syncChromeVisibility();
            },
          }),
        ]),
      ]),
      el(
        'div',
        { className: 'key-picker-grid' },
        keyButtons.map((k) => k.btn)
      ),
    ]
  );

  const syncKeyPickerState = () => {
    const activeIdx = ((baseKeyInfo.rootIdx + state.transpose) % 12 + 12) % 12;
    const isOrig = ((state.transpose % 12) + 12) % 12 === 0;
    toneBtn.setAttribute('aria-expanded', state.keyPickerOpen ? 'true' : 'false');
    toneBtn.classList.toggle('is-open', state.keyPickerOpen);
    toneBtn.classList.toggle('is-transposed', !isOrig);
    keyResetBtn.classList.toggle('is-active', isOrig);
    for (const item of keyButtons) {
      item.btn.classList.toggle('is-active', item.idx === activeIdx);
      item.btn.classList.toggle('is-original', item.idx === baseKeyInfo.rootIdx);
    }
  };

  const refreshSheet = () => {
    const activeKeyName = getActiveKeyName();
    const isOrig = ((state.transpose % 12) + 12) % 12 === 0;
    const preferFlat = isOrig ? null : shouldPreferFlat(activeKeyName);
    sheetEl.style.fontSize = `${state.fontSize}px`;
    sheetEl.replaceChildren(
      buildInteractiveChordTree(
        song.html,
        state.transpose,
        (chord) => openChordDiagramModal(chord),
        state.hideChords,
        preferFlat
      )
    );
    const label = hasKnownKey
      ? isOrig
        ? baseKeyInfo.display
        : activeKeyName
      : isOrig
      ? 'Orig'
      : `${state.transpose > 0 ? '+' : ''}${state.transpose}`;
    toneBtn.textContent = label;
    canvasEl.className = `song-canvas mode-${state.roleMode} ${
      state.viewMode === 'pocket' ? 'view-pocket' : ''
    } ${state.hideChords ? 'chords-hidden' : ''}`;
    syncKeyPickerState();
    persistLastSong();
  };

  const stepSong = (delta) => {
    const ctx = state.currentContext;
    if (!ctx || !ctx.songs || !ctx.songs.length) {
      return showToast('Abra a partir de um artista ou evento');
    }
    const idx = ctx.songs.findIndex(
      (s) => s.artistPath === song.artistPath && (s.songPath || s.path) === song.path
    );
    if (idx < 0) return;
    const nextIdx = (idx + delta + ctx.songs.length) % ctx.songs.length;
    const target = ctx.songs[nextIdx];
    const tp = target.songPath || target.path;
    if (ctx.type === 'event') {
      navigate(`/evento/${encodeURIComponent(ctx.slug)}/${encodeURIComponent(target.artistPath)}/${encodeURIComponent(tp)}`);
    } else {
      navigate(`/artista/${encodeURIComponent(target.artistPath)}/${encodeURIComponent(tp)}`);
    }
  };

  const openRepertoireDrawer = () => {
    const backdrop = el('div', { className: 'drawer-backdrop' });
    const close = () => backdrop.remove();
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    const ctx = state.currentContext;
    const list = el('div', { className: 'songs-card-list', style: { marginTop: '12px' } });
    if (ctx && ctx.songs && ctx.songs.length) {
      ctx.songs.forEach((s, i) => {
        const sp = s.songPath || s.path;
        const active = s.artistPath === song.artistPath && sp === song.path;
        list.appendChild(
          el('div', {
            className: 'song-row',
            style: active ? { background: 'var(--accent-soft)' } : {},
          }, [
            el('button', {
              type: 'button',
              className: 'song-row-btn',
              onclick: () => {
                close();
                if (ctx.type === 'event') {
                  navigate(`/evento/${encodeURIComponent(ctx.slug)}/${encodeURIComponent(s.artistPath)}/${encodeURIComponent(sp)}`);
                } else {
                  navigate(`/artista/${encodeURIComponent(s.artistPath)}/${encodeURIComponent(sp)}`);
                }
              },
            }, [
              el('span', {
                className: 'song-row-title',
                style: active ? { color: 'var(--accent)' } : {},
                textContent: ctx.type === 'event' ? `${i + 1}. ${s.name}` : s.name,
              }),
              s.defaultTone ? el('span', { className: 'tone-chip', textContent: s.defaultTone }) : null,
            ]),
          ])
        );
      });
    } else {
      list.appendChild(el('div', { className: 'empty-state', textContent: 'Carregando repertório...' }));
    }

    backdrop.appendChild(
      el('aside', { className: 'drawer-panel' }, [
        el('div', { className: 'modal-header' }, [
          el('h2', {
            className: 'modal-title',
            textContent: ctx ? ctx.title : song.artist,
          }),
          el('button', { type: 'button', className: 'icon-btn', textContent: '✕', onclick: close }),
        ]),
        el('button', {
          type: 'button',
          className: 'btn-ghost',
          style: { width: '100%', marginBottom: '8px' },
          textContent: `★ Favoritas (${state.favorites.length})`,
          onclick: () => {
            close();
            navigate('/favoritas');
          },
        }),
        list,
      ])
    );
    document.body.appendChild(backdrop);
  };

  const openTitleMenu = () => {
    const fav = isFavorite(song.artistPath, song.path);
    const modal = openSimpleModal(
      song.name,
      el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, [
        el('p', { className: 'section-sub', style: { marginBottom: '6px' }, textContent: song.artist }),
        el('button', {
          type: 'button',
          className: 'btn-primary',
          textContent: '+ Adicionar a um evento',
          onclick: () => {
            modal.close();
            openAddToEventModal(song);
          },
        }),
        el('button', {
          type: 'button',
          className: 'btn-ghost',
          textContent: state.hideChords ? 'Mostrar cifra (notas + letra)' : 'Ocultar cifra (somente letra)',
          onclick: () => {
            state.hideChords = !state.hideChords;
            refreshSheet();
            modal.close();
          },
        }),
        el('button', {
          type: 'button',
          className: 'btn-ghost',
          textContent: fav ? '★ Remover das favoritas' : '☆ Favoritar música',
          onclick: () => {
            toggleFavorite(song);
            modal.close();
          },
        }),
        el('button', {
          type: 'button',
          className: 'btn-ghost',
          textContent: state.theme === 'dark' ? '☀ Mudar para tema claro' : '☾ Mudar para tema escuro',
          onclick: () => {
            state.theme = state.theme === 'dark' ? 'light' : 'dark';
            applyTheme();
            savePrefs();
            modal.close();
          },
        }),
      ])
    );
  };

  const header = el('header', { id: 'songHeader', className: 'song-header-bar' }, [
    el('button', {
      type: 'button',
      className: 'icon-btn',
      title: 'Repertório',
      textContent: '☰',
      onclick: openRepertoireDrawer,
    }),
    el('button', {
      type: 'button',
      className: 'song-header-center',
      onclick: openTitleMenu,
    }, [
      el('span', { className: 'song-header-title', textContent: song.name }),
      el('span', { className: 'song-header-author', textContent: `${song.artist} ▾` }),
    ]),
    el('button', {
      type: 'button',
      className: 'icon-btn',
      title: 'Início',
      textContent: '⌂',
      onclick: () => navigate('/'),
    }),
  ]);

  const roleLabel = () => (state.roleMode === 'cantor' ? 'Cantor' : 'Instr.');
  const viewLabel = () => (state.viewMode === 'pocket' ? 'Pocket' : 'Padrão');

  const roleBtn = el('button', {
    type: 'button',
    className: `dock-pill-btn ${state.roleMode === 'cantor' ? 'active' : ''}`,
    title: 'Alternar modo Cantor / Instrumentista',
    textContent: roleLabel(),
    onclick: () => {
      state.roleMode = state.roleMode === 'cantor' ? 'instrumentista' : 'cantor';
      roleBtn.textContent = roleLabel();
      roleBtn.classList.toggle('active', state.roleMode === 'cantor');
      savePrefs();
      refreshSheet();
      showToast(state.roleMode === 'cantor' ? 'Modo Cantor' : 'Modo Instrumentista');
    },
  });

  const viewBtn = el('button', {
    type: 'button',
    className: `dock-pill-btn ${state.viewMode === 'pocket' ? 'active' : ''}`,
    title: 'Alternar Padrão / Pocket',
    textContent: viewLabel(),
    onclick: () => {
      state.viewMode = state.viewMode === 'pocket' ? 'padrao' : 'pocket';
      viewBtn.textContent = viewLabel();
      viewBtn.classList.toggle('active', state.viewMode === 'pocket');
      savePrefs();
      refreshSheet();
    },
  });

  const speedLabel = el('span', {
    className: 'autoscroll-speed-label',
    textContent: `Velocidade ${state.scrollSpeed}`,
  });

  const delayBtn = el('button', {
    type: 'button',
    className: 'autoscroll-sq-btn delay-btn',
    title: 'Contagem regressiva antes de rolar',
    textContent: `${state.scrollDelay}s`,
    onclick: () => {
      const steps = [0, 3, 5];
      const next = steps[(steps.indexOf(state.scrollDelay) + 1) % steps.length];
      state.scrollDelay = next;
      delayBtn.textContent = `${next}s`;
      savePrefs();
      showToast(next === 0 ? 'Início imediato' : `Atraso de ${next}s`);
    },
  });

  const slider = el('input', {
    type: 'range',
    min: '0',
    max: '1000',
    value: '0',
    className: 'autoscroll-slider',
    'aria-label': 'Posição da rolagem da cifra',
  });

  const updateSliderFromScroll = () => {
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, window.scrollY / maxScroll)) : 0;
    const pct = (ratio * 100).toFixed(2);
    slider.value = String(Math.round(ratio * 1000));
    slider.style.setProperty('--progress', `${pct}%`);
  };

  slider.addEventListener('input', () => {
    const ratio = Number(slider.value) / 1000;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    slider.style.setProperty('--progress', `${(ratio * 100).toFixed(2)}%`);
    window.scrollTo(0, maxScroll * ratio);
  });

  const toggleScrollPlayback = (withDelay = true) => {
    if (state.autoScrolling || state.scrollCountdown > 0) {
      stopAutoScroll();
    } else {
      startAutoScroll(withDelay);
    }
  };

  const autoScrollPanelBtn = el(
    'button',
    {
      id: 'autoScrollPanelBtn',
      type: 'button',
      className: 'autoscroll-play-btn',
      'aria-label': 'Iniciar rolagem automática',
      onclick: () => toggleScrollPlayback(true),
    },
    [createDockIcon('play', 16)]
  );

  const autoScrollPanel = el(
    'section',
    {
      id: 'autoScrollPanel',
      className: 'autoscroll-panel',
      'aria-label': 'Controles de rolagem automática',
      hidden: !state.scrollPanelOpen,
    },
    [
      el('div', { className: 'autoscroll-row' }, [
        autoScrollPanelBtn,
        el('button', {
          type: 'button',
          className: 'autoscroll-sq-btn',
          'aria-label': 'Diminuir velocidade',
          textContent: '−',
          onclick: () => {
            state.scrollSpeed = Math.max(1, state.scrollSpeed - 1);
            speedLabel.textContent = `Velocidade ${state.scrollSpeed}`;
            savePrefs();
          },
        }),
        speedLabel,
        el('button', {
          type: 'button',
          className: 'autoscroll-sq-btn',
          'aria-label': 'Aumentar velocidade',
          textContent: '+',
          onclick: () => {
            state.scrollSpeed = Math.min(6, state.scrollSpeed + 1);
            speedLabel.textContent = `Velocidade ${state.scrollSpeed}`;
            savePrefs();
          },
        }),
        delayBtn,
        el(
          'button',
          {
            type: 'button',
            className: 'autoscroll-sq-btn',
            title: 'Voltar ao topo',
            'aria-label': 'Voltar ao topo',
            onclick: () => {
              stopAutoScroll();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            },
          },
          [createDockIcon('to-top', 17)]
        ),
      ]),
      el('div', { className: 'autoscroll-slider-wrap' }, [slider]),
    ]
  );

  const autoScrollBtn = el(
    'button',
    {
      id: 'autoScrollBtn',
      type: 'button',
      className: 'dock-play-btn',
      title: 'Rolagem automática',
      'aria-label': 'Rolagem automática',
      onclick: () => {
        if (!state.scrollPanelOpen) {
          state.keyPickerOpen = false;
          state.scrollPanelOpen = true;
          autoScrollPanel.hidden = false;
          syncKeyPickerState();
          syncChromeVisibility();
          updateSliderFromScroll();
          startAutoScroll(true);
        } else if (state.autoScrolling || state.scrollCountdown > 0) {
          stopAutoScroll();
        } else {
          state.scrollPanelOpen = false;
          autoScrollPanel.hidden = true;
        }
      },
    },
    [createDockIcon('play', 16)]
  );

  const dock = el('nav', { id: 'songDock', className: 'song-dock', 'aria-label': 'Controles da cifra' }, [
    el('div', { className: 'dock-key-pill' }, [
      el('button', {
        type: 'button',
        className: 'dock-key-btn',
        'aria-label': 'Descer meio tom',
        textContent: '−',
        onclick: () => { state.transpose -= 1; refreshSheet(); },
      }),
      toneBtn,
      el('button', {
        type: 'button',
        className: 'dock-key-btn',
        'aria-label': 'Subir meio tom',
        textContent: '+',
        onclick: () => { state.transpose += 1; refreshSheet(); },
      }),
    ]),
    el('div', { className: 'dock-group' }, [
      el('button', {
        type: 'button',
        className: 'dock-btn',
        'aria-label': 'Diminuir letra',
        textContent: 'A−',
        onclick: () => { state.fontSize = Math.max(10, state.fontSize - 1); savePrefs(); refreshSheet(); updateSliderFromScroll(); },
      }),
      el('button', {
        type: 'button',
        className: 'dock-btn',
        'aria-label': 'Aumentar letra',
        textContent: 'A+',
        onclick: () => { state.fontSize = Math.min(26, state.fontSize + 1); savePrefs(); refreshSheet(); updateSliderFromScroll(); },
      }),
    ]),
    viewBtn,
    autoScrollBtn,
    el('div', { className: 'dock-group' }, [
      el('button', {
        type: 'button',
        className: 'dock-nav-btn',
        title: 'Anterior',
        'aria-label': 'Música anterior',
        onclick: () => stepSong(-1),
      }, [createDockIcon('chevron-left', 16)]),
      el('button', {
        type: 'button',
        className: 'dock-nav-btn',
        title: 'Próxima',
        'aria-label': 'Próxima música',
        onclick: () => stepSong(1),
      }, [createDockIcon('chevron-right', 16)]),
    ]),
    roleBtn,
  ]);

  const dockStack = el('div', { id: 'songDockStack', className: 'song-dock-stack' }, [
    keyPickerPanel,
    autoScrollPanel,
    dock,
  ]);

  rootEl.replaceChildren(el('div', { className: 'song-page' }, [header, canvasEl, dockStack]));
  refreshSheet();
  syncAutoScrollButtons();
  updateSliderFromScroll();

  if (scrollSyncCleanup) scrollSyncCleanup();
  const onScrollSync = () => updateSliderFromScroll();
  window.addEventListener('scroll', onScrollSync, { passive: true });
  window.addEventListener('resize', onScrollSync, { passive: true });
  scrollSyncCleanup = () => {
    window.removeEventListener('scroll', onScrollSync);
    window.removeEventListener('resize', onScrollSync);
  };

  if (isResume && state.lastSong && state.lastSong.scrollY) {
    setTimeout(() => {
      window.scrollTo(0, state.lastSong.scrollY);
      updateSliderFromScroll();
    }, 60);
  }
}

// --- VIEW 6: SUGERIR NOVA CIFRA ---
function renderSuggestPage() {
  rootEl.replaceChildren(buildTopBar());
  const shell = el('main', { className: 'page-shell' });
  shell.appendChild(
    el('div', { style: { marginTop: '18px' } }, [
      el('button', { type: 'button', className: 'btn-ghost', textContent: '← Início', onclick: () => navigate('/') }),
    ])
  );
  shell.appendChild(el('h1', { className: 'section-title', style: { marginTop: '14px' }, textContent: 'Sugerir nova cifra' }));
  shell.appendChild(el('p', { className: 'section-sub', textContent: 'Sua sugestão será enviada para aprovação no painel Admin.' }));

  const titleIn = el('input', { className: 'input', placeholder: 'Ex.: Grande é o Senhor' });
  const keyIn = el('input', { className: 'input', placeholder: 'Ex.: G, Am, C#m' });
  const newArtistIn = el('input', { className: 'input', placeholder: 'Nome do novo músico' });
  const newArtistWrap = el('div', { className: 'field', style: { display: 'none' } }, [
    el('label', { textContent: 'Novo músico' }),
    newArtistIn,
  ]);
  const artistSel = el('select', { className: 'select' }, [
    el('option', { value: 'sem-autor', textContent: 'Sem autor' }),
    el('option', { value: '__new__', textContent: '+ Adicionar novo músico' }),
    ...state.artists
      .filter((a) => a.path !== 'sem-autor')
      .map((a) => el('option', { value: a.path, textContent: a.name })),
  ]);
  artistSel.addEventListener('change', () => {
    newArtistWrap.style.display = artistSel.value === '__new__' ? 'flex' : 'none';
  });

  const chartIn = el('textarea', { className: 'textarea', placeholder: 'Cole aqui a letra com acordes...' });
  const statusBox = el('div', { style: { marginTop: '12px' } });

  const formCard = el('div', { className: 'form-card' }, [
    el('div', { className: 'field' }, [el('label', { textContent: 'Nome da música *' }), titleIn]),
    el('div', { className: 'field' }, [el('label', { textContent: 'Autor / Músico' }), artistSel]),
    newArtistWrap,
    el('div', { className: 'field' }, [el('label', { textContent: 'Tom' }), keyIn]),
    el('div', { className: 'field' }, [el('label', { textContent: 'Cifra *' }), chartIn]),
    el('button', {
      type: 'button',
      className: 'btn-primary',
      style: { width: '100%' },
      textContent: 'Enviar para aprovação',
      onclick: async () => {
        const res = await fetch('/api/suggestions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: titleIn.value.trim(),
            artistPath: artistSel.value,
            newArtistName: newArtistIn.value.trim(),
            key: keyIn.value.trim(),
            chart: chartIn.value,
          }),
        });
        const data = await res.json();
        if (!res.ok) return showToast(data.error || 'Erro ao enviar');
        titleIn.value = '';
        keyIn.value = '';
        newArtistIn.value = '';
        chartIn.value = '';
        statusBox.replaceChildren(
          el('div', {
            className: 'empty-state',
            style: { borderColor: 'rgba(16,185,129,0.4)', color: 'var(--emerald)' },
            textContent: data.message,
          })
        );
        showToast('Sugestão enviada!');
      },
    }),
    statusBox,
  ]);

  shell.appendChild(formCard);
  rootEl.appendChild(shell);
  rootEl.appendChild(buildFooter());
}

// --- VIEW 7: ADMIN PANEL ---
async function renderAdminPage() {
  rootEl.replaceChildren(buildTopBar());
  const shell = el('main', { className: 'page-shell' });
  shell.appendChild(
    el('div', { style: { marginTop: '18px' } }, [
      el('button', { type: 'button', className: 'btn-ghost', textContent: '← Início', onclick: () => navigate('/') }),
    ])
  );

  const stRes = await fetch('/api/admin/status');
  state.admin = await stRes.json();

  if (!state.admin.authenticated) {
    const emailIn = el('input', { className: 'input', type: 'email', placeholder: 'admin@igreja.com', autocomplete: 'username' });
    const passIn = el('input', { className: 'input', type: 'password', placeholder: 'Senha', autocomplete: 'current-password' });
    const errBox = el('p', { className: 'section-sub', style: { color: 'var(--danger)', marginTop: '10px' } });

    const submitLogin = async () => {
      errBox.textContent = '';
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: emailIn.value.trim(), password: passIn.value }),
      });
      const data = await res.json();
      if (!res.ok) {
        errBox.textContent = data.error || 'Falha no login.';
        return;
      }
      showToast('Login realizado!');
      renderAdminPage();
    };

    const form = el(
      'form',
      {
        className: 'form-card',
        style: { maxWidth: '420px', margin: '28px auto 0' },
        onsubmit: (e) => {
          e.preventDefault();
          submitLogin();
        },
      },
      [
        el('span', { className: 'font-mono-label', style: { color: 'var(--accent)' }, textContent: 'Área restrita' }),
        el('h1', { className: 'section-title', style: { margin: '6px 0 6px' }, textContent: 'Login Admin' }),
        el('p', {
          className: 'section-sub',
          style: { marginBottom: '16px' },
          textContent: 'Entre com suas credenciais para gerenciar cifras, sugestões, eventos e músicos.',
        }),
        el('div', { className: 'field' }, [el('label', { textContent: 'E-mail' }), emailIn]),
        el('div', { className: 'field' }, [el('label', { textContent: 'Senha' }), passIn]),
        el('button', {
          type: 'submit',
          className: 'btn-primary',
          style: { width: '100%' },
          textContent: 'Entrar',
        }),
        !state.admin.configured
          ? el('p', {
              className: 'section-sub',
              style: { marginTop: '12px' },
              textContent: 'O acesso administrativo é habilitado pelas credenciais configuradas no servidor (ADMIN_EMAIL e ADMIN_PASSWORD).',
            })
          : null,
        errBox,
      ].filter(Boolean)
    );

    shell.appendChild(form);
    rootEl.appendChild(shell);
    return;
  }

  // Authenticated Admin Dashboard
  let activeTab = 'songs';
  const body = el('div');

  const tabs = [
    ['songs', 'Editar cifras'],
    ['suggestions', `Sugestões (${state.admin.pendingSuggestions})`],
    ['import', 'Importar TXT/HTML'],
    ['events', 'Eventos'],
    ['artists', 'Músicos'],
  ];

  const tabsRow = el('div', { className: 'tabs-row' });
  const paintTabs = () => {
    tabsRow.replaceChildren();
    for (const [id, label] of tabs) {
      tabsRow.appendChild(
        el('button', {
          type: 'button',
          className: `filter-tab ${activeTab === id ? 'active' : ''}`,
          textContent: label,
          onclick: () => {
            activeTab = id;
            paintTabs();
            paintBody();
          },
        })
      );
    }
  };

  const paintBody = async () => {
    body.replaceChildren();
    if (activeTab === 'songs') {
      const searchIn = el('input', { className: 'input', placeholder: 'Buscar cifra existente para editar...' });
      const searchBox = el('div', { className: 'songs-card-list', style: { marginTop: '8px' } });
      const titleIn = el('input', { className: 'input', placeholder: 'Nome da música' });
      const keyIn = el('input', { className: 'input', placeholder: 'Tom' });
      const artistSel = el('select', { className: 'select' }, [
        el('option', { value: 'sem-autor', textContent: 'Sem autor' }),
        el('option', { value: '__new__', textContent: '+ Novo músico' }),
        ...state.artists.filter((a) => a.path !== 'sem-autor').map((a) => el('option', { value: a.path, textContent: a.name })),
      ]);
      const newArtistIn = el('input', { className: 'input', placeholder: 'Nome do novo músico' });
      const newArtistWrap = el('div', { className: 'field', style: { display: 'none' } }, [el('label', { textContent: 'Novo músico' }), newArtistIn]);
      artistSel.addEventListener('change', () => {
        newArtistWrap.style.display = artistSel.value === '__new__' ? 'flex' : 'none';
      });
      const chartIn = el('textarea', { className: 'textarea', placeholder: 'Letra e acordes...' });
      const previewBox = el('div', { className: 'chord-sheet', style: { padding: '14px', background: 'var(--bg-elev)', borderRadius: '14px', border: '1px solid var(--border)', marginTop: '12px' } });
      chartIn.addEventListener('input', () => {
        previewBox.replaceChildren(el('pre', { textContent: chartIn.value }));
      });

      searchIn.addEventListener('input', () => {
        clearTimeout(searchDebounce);
        searchDebounce = setTimeout(async () => {
          const q = searchIn.value.trim();
          if (!q) return searchBox.replaceChildren();
          const r = await fetch(`/api/search?q=${encodeURIComponent(q)}&mode=title`);
          const d = await r.json();
          searchBox.replaceChildren();
          for (const s of d.results.slice(0, 10)) {
            searchBox.appendChild(
              el('div', { className: 'song-row' }, [
                el('button', {
                  type: 'button',
                  className: 'song-row-btn',
                  onclick: async () => {
                    const pr = await fetch(`/api/admin/songs/plain?artistPath=${encodeURIComponent(s.artistPath)}&songPath=${encodeURIComponent(s.path)}`);
                    if (!pr.ok) return showToast('Erro ao carregar');
                    const pd = await pr.json();
                    titleIn.value = pd.title;
                    artistSel.value = pd.artistPath;
                    keyIn.value = pd.key;
                    chartIn.value = pd.chart;
                    previewBox.replaceChildren(el('pre', { textContent: pd.chart }));
                    searchBox.replaceChildren();
                  },
                }, [el('span', { className: 'song-row-title', textContent: `${s.name} — ${s.artist}` })]),
              ])
            );
          }
        }, 180);
      });

      body.appendChild(
        el('div', { className: 'form-card' }, [
          el('div', { className: 'field' }, [el('label', { textContent: 'Carregar cifra existente' }), searchIn, searchBox]),
          el('div', { className: 'field' }, [el('label', { textContent: 'Nome da música' }), titleIn]),
          el('div', { className: 'field' }, [el('label', { textContent: 'Músico' }), artistSel]),
          newArtistWrap,
          el('div', { className: 'field' }, [el('label', { textContent: 'Tom' }), keyIn]),
          el('div', { className: 'field' }, [el('label', { textContent: 'Cifra' }), chartIn]),
          el('button', {
            type: 'button',
            className: 'btn-primary',
            textContent: 'Salvar / Publicar cifra',
            onclick: async () => {
              const res = await fetch('/api/admin/songs', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  title: titleIn.value.trim(),
                  artistPath: artistSel.value,
                  artistName: newArtistIn.value.trim(),
                  key: keyIn.value.trim(),
                  chart: chartIn.value,
                }),
              });
              const data = await res.json();
              if (!res.ok) return showToast(data.error || 'Erro ao salvar');
              await refreshCatalog();
              showToast('Cifra publicada!');
            },
          }),
          el('div', { className: 'font-mono-label', style: { marginTop: '16px', color: 'var(--text-muted)' }, textContent: 'Pré-visualização' }),
          previewBox,
        ])
      );
    } else if (activeTab === 'suggestions') {
      const res = await fetch('/api/admin/suggestions');
      const { suggestions } = await res.json();
      const pending = suggestions.filter((s) => s.status === 'pending');
      if (!pending.length) {
        body.appendChild(el('div', { className: 'empty-state', textContent: 'Nenhuma sugestão pendente.' }));
        return;
      }
      for (const s of pending) {
        const tIn = el('input', { className: 'input', value: s.title });
        const kIn = el('input', { className: 'input', value: s.key || '' });
        const aIn = el('input', { className: 'input', value: s.newArtistName || s.artistPath || 'sem-autor' });
        const cIn = el('textarea', { className: 'textarea', value: s.chart });
        body.appendChild(
          el('div', { className: 'form-card' }, [
            el('div', { className: 'field' }, [el('label', { textContent: 'Título' }), tIn]),
            el('div', { className: 'field' }, [el('label', { textContent: 'Artista / Novo músico' }), aIn]),
            el('div', { className: 'field' }, [el('label', { textContent: 'Tom' }), kIn]),
            el('div', { className: 'field' }, [el('label', { textContent: 'Cifra' }), cIn]),
            el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, [
              el('button', {
                type: 'button',
                className: 'btn-primary',
                textContent: 'Aceitar e publicar',
                onclick: async () => {
                  const isKnown = state.artists.some((a) => a.path === aIn.value.trim());
                  const ar = await fetch(`/api/admin/suggestions/${encodeURIComponent(s.id)}/approve`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      title: tIn.value.trim(),
                      artistPath: isKnown ? aIn.value.trim() : '__new__',
                      artistName: isKnown ? '' : aIn.value.trim(),
                      key: kIn.value.trim(),
                      chart: cIn.value,
                    }),
                  });
                  if (ar.ok) {
                    showToast('Sugestão publicada!');
                    await refreshCatalog();
                    renderAdminPage();
                  }
                },
              }),
              el('button', {
                type: 'button',
                className: 'btn-danger',
                textContent: 'Rejeitar',
                onclick: async () => {
                  await fetch(`/api/admin/suggestions/${encodeURIComponent(s.id)}/reject`, { method: 'POST' });
                  showToast('Sugestão rejeitada');
                  renderAdminPage();
                },
              }),
            ]),
          ])
        );
      }
    } else if (activeTab === 'import') {
      const fileIn = el('input', { type: 'file', className: 'input', multiple: true, accept: '.txt,.html' });
      const artistSel = el('select', { className: 'select' }, [
        el('option', { value: '', textContent: 'Detectar pelo nome do arquivo (Artista - Música)' }),
        ...state.artists.map((a) => el('option', { value: a.path, textContent: a.name })),
      ]);
      const reportBox = el('div', { style: { marginTop: '12px' } });
      body.appendChild(
        el('div', { className: 'form-card' }, [
          el('p', {
            style: { margin: '0 0 12px', fontSize: '13px', lineHeight: '1.5', color: 'var(--text-muted)' },
            textContent:
              'Você pode subir vários arquivos .txt de uma vez. O app detecta o artista pelo nome do arquivo (Artista - Música.txt) ou pelas primeiras linhas do texto (Artista:, Cantor:, Autor:, Banda:, Tom:). Se não houver artista, a cifra entra em "Sem autor".',
          }),
          el('div', { className: 'field' }, [el('label', { textContent: 'Arquivos TXT / HTML' }), fileIn]),
          el('div', { className: 'field' }, [el('label', { textContent: 'Artista padrão (opcional)' }), artistSel]),
          el('button', {
            type: 'button',
            className: 'btn-primary',
            textContent: 'Importar arquivos',
            onclick: async () => {
              const files = [...(fileIn.files || [])];
              if (!files.length) return showToast('Selecione ao menos um arquivo');
              const payload = [];
              for (const f of files) {
                payload.push({ name: f.name, content: await f.text() });
              }
              const res = await fetch('/api/admin/import', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ files: payload, artistPath: artistSel.value }),
              });
              const d = await res.json();
              const summary = el('div', { className: 'empty-state', style: { textAlign: 'left' } }, [
                el('strong', { textContent: `Importados: ${d.imported?.length || 0} · Erros: ${d.errors?.length || 0}` }),
                ...(d.imported || []).slice(0, 12).map((item) =>
                  el('div', {
                    style: { fontSize: '12px', marginTop: '4px', color: 'var(--text-muted)' },
                    textContent: `✓ ${item.title} — ${item.artist}`,
                  })
                ),
                ...(d.errors || []).slice(0, 8).map((item) =>
                  el('div', {
                    style: { fontSize: '12px', marginTop: '4px', color: 'var(--danger)' },
                    textContent: `✕ ${item.file}: ${item.error}`,
                  })
                ),
              ]);
              reportBox.replaceChildren(summary);
              await refreshCatalog();
              showToast('Importação concluída');
            },
          }),
          reportBox,
        ])
      );
    } else if (activeTab === 'events') {
      body.appendChild(
        el('div', { style: { marginBottom: '12px' } }, [
          el('button', {
            type: 'button',
            className: 'btn-primary',
            textContent: '+ Criar evento',
            onclick: () => openCreateEventModal(() => paintBody()),
          }),
        ])
      );
      for (const ev of state.events) {
        const nIn = el('input', { className: 'input', value: ev.name });
        const dIn = el('input', { className: 'input', value: ev.description || '' });
        let hero = ev.heroImage;
        const gWrap = el('div', { className: 'gallery-grid' });
        for (const gi of state.gallery) {
          const btn = el('button', {
            type: 'button',
            className: `gallery-item ${gi.url === hero ? 'selected' : ''}`,
            onclick: () => {
              hero = gi.url;
              gWrap.querySelectorAll('.gallery-item').forEach((n) => n.classList.remove('selected'));
              btn.classList.add('selected');
            },
          }, [el('img', { src: gi.url, alt: gi.label })]);
          gWrap.appendChild(btn);
        }
        body.appendChild(
          el('div', { className: 'form-card' }, [
            el('div', { className: 'field' }, [el('label', { textContent: 'Nome' }), nIn]),
            el('div', { className: 'field' }, [el('label', { textContent: 'Descrição' }), dIn]),
            el('div', { className: 'field' }, [el('label', { textContent: 'Imagem do hero' }), gWrap]),
            el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, [
              el('button', {
                type: 'button',
                className: 'btn-primary',
                textContent: 'Salvar',
                onclick: async () => {
                  await fetch(`/api/admin/events/${encodeURIComponent(ev.slug)}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: nIn.value.trim(), description: dIn.value.trim(), heroImage: hero }),
                  });
                  await refreshEvents();
                  showToast('Evento atualizado');
                },
              }),
              el('button', {
                type: 'button',
                className: 'btn-ghost',
                textContent: 'Abrir repertório',
                onclick: () => navigate(`/evento/${encodeURIComponent(ev.slug)}`),
              }),
              !ev.isCore
                ? el('button', {
                    type: 'button',
                    className: 'btn-danger',
                    textContent: 'Excluir',
                    onclick: async () => {
                      await fetch(`/api/admin/events/${encodeURIComponent(ev.slug)}`, { method: 'DELETE' });
                      await refreshEvents();
                      paintBody();
                      showToast('Evento excluído');
                    },
                  })
                : null,
            ]),
          ])
        );
      }
    } else if (activeTab === 'artists') {
      const aSel = el('select', { className: 'select' }, state.artists.map((a) => el('option', { value: a.path, textContent: a.name })));
      const renameIn = el('input', { className: 'input', placeholder: 'Novo nome do músico' });
      const srcSel = el('select', { className: 'select' }, state.artists.map((a) => el('option', { value: a.path, textContent: a.name })));
      const dstSel = el('select', { className: 'select' }, state.artists.map((a) => el('option', { value: a.path, textContent: a.name })));
      body.appendChild(
        el('div', { className: 'form-card' }, [
          el('h3', { className: 'modal-title', textContent: 'Renomear músico' }),
          el('div', { className: 'field' }, [el('label', { textContent: 'Músico' }), aSel]),
          el('div', { className: 'field' }, [el('label', { textContent: 'Novo nome' }), renameIn]),
          el('button', {
            type: 'button',
            className: 'btn-primary',
            textContent: 'Salvar nome',
            onclick: async () => {
              const res = await fetch(`/api/admin/artists/${encodeURIComponent(aSel.value)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: renameIn.value.trim() }),
              });
              if (res.ok) {
                await refreshCatalog();
                showToast('Nome atualizado');
                paintBody();
              }
            },
          }),
          el('h3', { className: 'modal-title', style: { marginTop: '24px' }, textContent: 'Mesclar duplicados' }),
          el('div', { className: 'field' }, [el('label', { textContent: 'Músico de origem (será mesclado)' }), srcSel]),
          el('div', { className: 'field' }, [el('label', { textContent: 'Músico de destino (mantido)' }), dstSel]),
          el('button', {
            type: 'button',
            className: 'btn-danger',
            textContent: 'Mesclar músicos',
            onclick: async () => {
              const res = await fetch('/api/admin/artists/merge', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sourcePath: srcSel.value, targetPath: dstSel.value }),
              });
              const d = await res.json();
              if (!res.ok) return showToast(d.error || 'Erro ao mesclar');
              await refreshCatalog();
              showToast('Músicos mesclados');
              paintBody();
            },
          }),
        ])
      );
    }
  };

  shell.appendChild(
    el('div', { className: 'section-heading-row', style: { marginTop: '14px' } }, [
      el('div', {}, [
        el('h1', { className: 'section-title', textContent: 'Painel Admin' }),
        el('p', { className: 'section-sub', textContent: state.admin.email }),
      ]),
      el('button', {
        type: 'button',
        className: 'btn-ghost',
        textContent: 'Sair',
        onclick: async () => {
          await fetch('/api/admin/logout', { method: 'POST' });
          showToast('Sessão encerrada');
          renderAdminPage();
        },
      }),
    ])
  );
  shell.appendChild(tabsRow);
  shell.appendChild(body);
  rootEl.appendChild(shell);
  paintTabs();
  paintBody();
}

// --- Data Loaders ---
async function refreshEvents() {
  const res = await fetch('/api/events');
  if (res.ok) {
    const data = await res.json();
    state.events = data.events || [];
  }
}

async function refreshHighlights() {
  const res = await fetch('/api/highlights');
  if (res.ok) {
    state.highlights = await res.json();
  }
}

async function refreshCatalog(rerenderIfHome = false) {
  const res = await fetch('/api/artists');
  if (!res.ok) return;
  const data = await res.json();
  state.artists = data.artists || [];
  state.totalSongs = data.totalSongs || 0;
  state.loadedArtists = data.loadedArtists ?? state.artists.length;

  if (rerenderIfHome && window.location.pathname === '/' && !state.searchQuery.trim()) {
    renderHome();
  }
  clearTimeout(refreshTimer);
  if (state.loadedArtists < state.artists.length) {
    refreshTimer = setTimeout(() => refreshCatalog(true).catch(() => {}), 2500);
  }
}

// --- Router ---
async function route() {
  stopAutoScroll();
  // Support legacy hash URLs
  if (window.location.hash.startsWith('#/')) {
    const target = window.location.hash.slice(1);
    window.history.replaceState(null, '', target);
  }
  const parts = window.location.pathname.split('/').filter(Boolean).map(decodeURIComponent);

  if (parts.length === 0) {
    await refreshHighlights().catch(() => {});
    renderHome();
    return;
  }
  if (parts[0] === 'admin') {
    await renderAdminPage();
    return;
  }
  if (parts[0] === 'sugerir') {
    renderSuggestPage();
    return;
  }
  if (parts[0] === 'favoritas') {
    renderFavoritesPage();
    return;
  }
  if (parts[0] === 'evento' && parts.length === 2) {
    await renderEventPage(parts[1]);
    return;
  }
  if (parts[0] === 'evento' && parts.length >= 4) {
    await renderSongPage(parts[2], parts[3], parts[1]);
    return;
  }
  if (parts[0] === 'artista' && parts.length === 2) {
    await renderArtistPage(parts[1]);
    return;
  }
  if (parts[0] === 'artista' && parts.length >= 3) {
    await renderSongPage(parts[1], parts[2], null);
    return;
  }
  renderHome();
}

// --- App-like Zoom Lock & PWA Wiring ---
function setupAppBehaviors() {
  applyTheme();
  state.isInstalled =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;

  // Block pinch zoom & double-tap zoom
  document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
  document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });
  let lastTap = 0;
  let tapStartX = 0;
  let tapStartY = 0;
  let tapMoved = false;
  document.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches && e.touches.length === 1) {
        tapStartX = e.touches[0].clientX;
        tapStartY = e.touches[0].clientY;
        tapMoved = false;
      }
    },
    { passive: true }
  );
  document.addEventListener(
    'touchmove',
    (e) => {
      if (!e.touches) return;
      if (e.touches.length > 1) {
        e.preventDefault();
        return;
      }
      if (
        Math.abs(e.touches[0].clientX - tapStartX) > 10 ||
        Math.abs(e.touches[0].clientY - tapStartY) > 10
      ) {
        tapMoved = true;
      }
    },
    { passive: false }
  );
  document.addEventListener(
    'touchend',
    (e) => {
      if (tapMoved) return;
      if (e.target.closest('button, a, input, textarea, select, .chord-token')) return;
      const now = Date.now();
      if (now - lastTap <= 260) {
        e.preventDefault();
      }
      lastTap = now;
    },
    { passive: false }
  );

  // PWA install prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
  });
  window.addEventListener('appinstalled', () => {
    state.isInstalled = true;
    state.deferredInstallPrompt = null;
    showToast('App instalado!');
  });

  // Service worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // Offline indicator
  const syncOffline = () => {
    document.querySelectorAll('.offline-banner').forEach((n) => n.remove());
    if (!navigator.onLine) {
      document.body.appendChild(
        el('div', { className: 'offline-banner', textContent: 'Modo offline · Usando cache salvo' })
      );
    }
  };
  window.addEventListener('online', syncOffline);
  window.addEventListener('offline', syncOffline);
  syncOffline();

  window.addEventListener('popstate', () => route());
}

async function init() {
  setupAppBehaviors();
  try {
    const [, , galRes] = await Promise.all([
      refreshCatalog(false),
      refreshEvents(),
      fetch('/api/gallery'),
      refreshHighlights(),
    ]);
    if (galRes.ok) {
      const gd = await galRes.json();
      state.gallery = gd.gallery || [];
    }
    await route();
  } catch {
    rootEl.replaceChildren(
      el('div', {
        className: 'empty-state',
        style: { margin: '40px 16px' },
        textContent: 'Não foi possível carregar o acervo de cifras.',
      })
    );
  }
}

init();
