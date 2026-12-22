// Motor de cifras, transposição e diagramas SVG (Violão & Piano)

export const NOTES_SHARP = [
  'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B',
];
export const NOTES_FLAT = [
  'C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B',
];
export const NOTE_INDEX = {
  C: 0, 'B#': 0, 'C#': 1, Db: 1,
  D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4,
  F: 5, 'E#': 5, 'F#': 6, Gb: 6,
  G: 7, 'G#': 8, Ab: 8, A: 9,
  'A#': 10, Bb: 10, B: 11, Cb: 11,
};

export const KEY_OPTIONS_MAJOR = [
  'C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B',
];
export const KEY_OPTIONS_MINOR = [
  'Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm',
];
const FLAT_KEYS = new Set([
  'F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb',
  'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm',
]);

export const CHORD_REGEX =
  /^[A-G][#b]?(?:maj|min|dim|aug|sus|add|M|m)?(?:[0-9]+(?:[+#b°ºM\-/][0-9+#b°º\-]*)*(?:\([0-9+#b°º\-mM/a-z]+\))?|\([0-9+#b°º\-mM/a-z]+\))?(?:[+#°º])?(?:\/(?:[A-G][#b]?|[0-9]+[+#b\-]?))?$/;

const SINGLE_CHORD_PARSE_RE =
  /^([A-G][#b]?)((?:maj|min|dim|aug|sus|add|M|m)?(?:[0-9+#b°º\-M/()a-z]*))?$/;

export function parseKeyName(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^([A-G][#b]?)(m(?!aj)|min)?/i);
  if (!m) return null;
  const rawRoot = m[1][0].toUpperCase() + (m[1].slice(1) || '');
  const rootIdx = NOTE_INDEX[rawRoot];
  if (rootIdx === undefined) return null;
  const isMinor = Boolean(m[2]);
  return {
    root: rawRoot,
    rootIdx,
    isMinor,
    display: `${rawRoot}${isMinor ? 'm' : ''}`,
  };
}

export function shouldPreferFlat(keyName) {
  const parsed = parseKeyName(keyName);
  if (!parsed) return false;
  if (FLAT_KEYS.has(parsed.display)) return true;
  if (parsed.root.includes('b')) return true;
  return false;
}

export function shortestTranspose(fromIdx, toIdx) {
  const diff = ((toIdx - fromIdx) % 12 + 12) % 12;
  return diff > 6 ? diff - 12 : diff;
}

export function transposeNote(note, semitones, preferFlat = null) {
  if (!semitones) return note;
  const idx = NOTE_INDEX[note];
  if (idx === undefined) return note;
  const next = (idx + (semitones % 12) + 12) % 12;
  const useFlat = preferFlat === null ? note.includes('b') : Boolean(preferFlat);
  return useFlat ? NOTES_FLAT[next] : NOTES_SHARP[next];
}

function splitOuterAffixes(tok) {
  let core = String(tok || '');
  let leading = '';
  let trailing = '';
  while (core && /^[([{,;:]/.test(core)) {
    const ch = core[0];
    if (ch === '(' && core.includes(')')) break;
    leading += ch;
    core = core.slice(1);
  }
  while (core && /[)\]},;:.´]$/.test(core)) {
    const ch = core[core.length - 1];
    if (ch === ')' && core.includes('(')) break;
    trailing = ch + trailing;
    core = core.slice(0, -1);
  }
  return { leading, core, trailing };
}

function transposeSingleChord(token, semitones, preferFlat = null) {
  const { leading, core, trailing } = splitOuterAffixes(token);
  if (!core) return token;

  // Check for trailing slash bass note (e.g. Dm/C, Bm7(9)/A, Ab°/Bb)
  // while leaving numeric slash alterations (e.g. E7(9)/5b, Bm7/5-) intact
  let mainPart = core;
  let bassNote = null;
  const slashBass = core.match(/^(.*)\/([A-G][#b]?)$/);
  if (slashBass) {
    mainPart = slashBass[1];
    bassNote = slashBass[2];
  }

  const m = mainPart.match(SINGLE_CHORD_PARSE_RE);
  if (!m) return token;
  const [, root, suffix = ''] = m;
  // Guard against plain capitalized words (e.g. "Am" is valid chord, "Amor"/"Solo" are not)
  const validSuffix =
    !suffix ||
    /^(?:maj|min|dim|aug|sus|add|M|m)?(?:[0-9+#b°º\-M/]*(?:\([0-9+#b°º\-mM/a-z]+\))?)*[0-9+#b°º\-M/]*$/.test(
      suffix
    );
  if (!validSuffix) return token;

  const newRoot = transposeNote(root, semitones, preferFlat);
  const newBass = bassNote ? `/${transposeNote(bassNote, semitones, preferFlat)}` : '';
  return `${leading}${newRoot}${suffix}${newBass}${trailing}`;
}

export function transposeChordText(text, semitones, preferFlat = null) {
  if (!semitones) return text;
  const str = String(text || '');
  return str.replace(/\S+/g, (tok) => transposeSingleChord(tok, semitones, preferFlat));
}

// Normaliza um acorde para consulta no dicionário
function normalizeChordSymbol(raw) {
  return String(raw || '')
    .trim()
    .replace(/[()[\],:;]/g, '')
    .replace(/7M/g, 'maj7')
    .replace(/7\+/g, 'maj7')
    .replace(/º/g, 'dim');
}

// Dicionário local de violão: [E, A, D, G, B, e] (-1 = x, 0 = solta, N = casa)
const GUITAR_SHAPES = {
  // Maiores
  C: [-1, 3, 2, 0, 1, 0],
  'C#': [-1, 4, 6, 6, 6, 4],
  Db: [-1, 4, 6, 6, 6, 4],
  D: [-1, -1, 0, 2, 3, 2],
  'D#': [-1, 6, 8, 8, 8, 6],
  Eb: [-1, 6, 8, 8, 8, 6],
  E: [0, 2, 2, 1, 0, 0],
  F: [1, 3, 3, 2, 1, 1],
  'F#': [2, 4, 4, 3, 2, 2],
  Gb: [2, 4, 4, 3, 2, 2],
  G: [3, 2, 0, 0, 0, 3],
  'G#': [4, 6, 6, 5, 4, 4],
  Ab: [4, 6, 6, 5, 4, 4],
  A: [-1, 0, 2, 2, 2, 0],
  'A#': [-1, 1, 3, 3, 3, 1],
  Bb: [-1, 1, 3, 3, 3, 1],
  B: [-1, 2, 4, 4, 4, 2],
  // Menores
  Cm: [-1, 3, 5, 5, 4, 3],
  'C#m': [-1, 4, 6, 6, 5, 4],
  Dbm: [-1, 4, 6, 6, 5, 4],
  Dm: [-1, -1, 0, 2, 3, 1],
  'D#m': [-1, 6, 8, 8, 7, 6],
  Ebm: [-1, 6, 8, 8, 7, 6],
  Em: [0, 2, 2, 0, 0, 0],
  Fm: [1, 3, 3, 1, 1, 1],
  'F#m': [2, 4, 4, 2, 2, 2],
  Gbm: [2, 4, 4, 2, 2, 2],
  Gm: [3, 5, 5, 3, 3, 3],
  'G#m': [4, 6, 6, 4, 4, 4],
  Abm: [4, 6, 6, 4, 4, 4],
  Am: [-1, 0, 2, 2, 1, 0],
  'A#m': [-1, 1, 3, 3, 2, 1],
  Bbm: [-1, 1, 3, 3, 2, 1],
  Bm: [-1, 2, 4, 4, 3, 2],
  // Com sétima (7)
  C7: [-1, 3, 2, 3, 1, 0],
  D7: [-1, -1, 0, 2, 1, 2],
  E7: [0, 2, 0, 1, 0, 0],
  F7: [1, 3, 1, 2, 1, 1],
  G7: [3, 2, 0, 0, 0, 1],
  A7: [-1, 0, 2, 0, 2, 0],
  B7: [-1, 2, 1, 2, 0, 2],
  // Maj7
  Cmaj7: [-1, 3, 2, 0, 0, 0],
  Dmaj7: [-1, -1, 0, 2, 2, 2],
  Emaj7: [0, 2, 1, 1, 0, 0],
  Fmaj7: [-1, -1, 3, 2, 1, 0],
  Gmaj7: [3, 2, 0, 0, 0, 2],
  Amaj7: [-1, 0, 2, 1, 2, 0],
  Bmaj7: [-1, 2, 4, 3, 4, 2],
  // m7
  Cm7: [-1, 3, 5, 3, 4, 3],
  'C#m7': [-1, 4, 6, 4, 5, 4],
  Dm7: [-1, -1, 0, 2, 1, 1],
  Em7: [0, 2, 0, 0, 0, 0],
  Fm7: [1, 3, 1, 1, 1, 1],
  'F#m7': [2, 4, 2, 2, 2, 2],
  Gm7: [3, 5, 3, 3, 3, 3],
  Am7: [-1, 0, 2, 0, 1, 0],
  Bm7: [-1, 2, 4, 2, 3, 2],
  // sus / add9 / 9
  C9: [-1, 3, 2, 0, 3, 0],
  Cadd9: [-1, 3, 2, 0, 3, 0],
  D9: [-1, -1, 0, 2, 3, 0],
  Dsus4: [-1, -1, 0, 2, 3, 3],
  Dsus2: [-1, -1, 0, 2, 3, 0],
  E9: [0, 2, 2, 1, 0, 2],
  Esus4: [0, 2, 2, 2, 0, 0],
  F9: [1, 3, 3, 0, 1, 1],
  G9: [3, 0, 0, 0, 0, 3],
  Gsus4: [3, 2, 0, 0, 1, 3],
  A9: [-1, 0, 2, 2, 0, 0],
  Aadd9: [-1, 0, 2, 2, 0, 0],
  Asus4: [-1, 0, 2, 2, 3, 0],
  Asus2: [-1, 0, 2, 2, 0, 0],
  Bsus4: [-1, 2, 4, 4, 5, 2],
  // Inversões comuns no gospel
  'C/E': [0, 3, 2, 0, 1, 0],
  'D/F#': [2, 0, 0, 2, 3, 2],
  'G/B': [-1, 2, 0, 0, 3, 3],
  'A/C#': [-1, 4, 2, 2, 2, 0],
  'E/G#': [4, 2, 2, 1, 0, 0],
  'D/E': [0, -1, 0, 2, 3, 2],
  'G/A': [-1, 0, 0, 0, 0, 3],
  'F/G': [3, -1, 3, 2, 1, 1],
};

// Gera shape móvel para acordes menores/maiores/m7 não listados
function getGuitarShape(chordSymbol) {
  const norm = normalizeChordSymbol(chordSymbol);
  if (GUITAR_SHAPES[norm]) return GUITAR_SHAPES[norm];

  // Se tiver baixo (ex: D7/F#), tenta o acorde base
  const base = norm.split('/')[0];
  if (GUITAR_SHAPES[base]) return GUITAR_SHAPES[base];

  // Simplifica extensões comuns (ex: G9 -> G, Bm7(b5) -> Bm7)
  const simple = base.replace(/\([^)]*\)/g, '').replace(/(9|11|13|add9|b5|#5|\+)/g, '');
  if (GUITAR_SHAPES[simple]) return GUITAR_SHAPES[simple];

  const m = simple.match(/^([A-G][#b]?)(m7|maj7|m|7)?$/);
  if (m) {
    const [, root, qual] = m;
    if (GUITAR_SHAPES[root + (qual || '')]) return GUITAR_SHAPES[root + (qual || '')];
    if (qual === 'm' || qual === 'm7') return GUITAR_SHAPES[`${root}m`] || null;
    if (GUITAR_SHAPES[root]) return GUITAR_SHAPES[root];
  }
  return null;
}

// Calcula notas de um acorde para teclado (0..23)
function getPianoNotes(chordSymbol) {
  const norm = normalizeChordSymbol(chordSymbol);
  const [basePart, bassPart] = norm.split('/');
  const m = basePart.match(/^([A-G][#b]?)(.*)$/);
  if (!m) return null;
  const [, root, qualRaw] = m;
  const rootIdx = NOTE_INDEX[root];
  if (rootIdx === undefined) return null;
  const qual = qualRaw.replace(/\([^)]*\)/g, '');

  let intervals = [0, 4, 7];
  if (/^m(?!aj)/.test(qual) || /^min/.test(qual)) intervals = [0, 3, 7];
  else if (/^dim/.test(qual)) intervals = [0, 3, 6];
  else if (/^aug/.test(qual)) intervals = [0, 4, 8];
  else if (/^sus2/.test(qual)) intervals = [0, 2, 7];
  else if (/^sus4|^sus/.test(qual)) intervals = [0, 5, 7];

  if (/maj7/.test(qual)) intervals.push(11);
  else if (/7/.test(qual)) intervals.push(10);
  if (/9/.test(qual)) intervals.push(14);

  const notes = intervals.map((i) => (rootIdx + i) % 24);
  if (bassPart && NOTE_INDEX[bassPart] !== undefined) {
    const bass = NOTE_INDEX[bassPart];
    return { bass, keys: [...new Set([bass, ...notes.map((n) => (n < bass ? n + 12 : n))])] };
  }
  return { bass: rootIdx, keys: [...new Set(notes)] };
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

export function renderGuitarDiagramSvg(chordSymbol) {
  const frets = getGuitarShape(chordSymbol);
  if (!frets) return null;

  const positive = frets.filter((f) => f > 0);
  const minFret = positive.length ? Math.min(...positive) : 1;
  const maxFret = positive.length ? Math.max(...positive) : 1;
  const baseFret = maxFret > 4 ? minFret : 1;

  const width = 200;
  const height = 220;
  const left = 34;
  const top = 36;
  const stringGap = 26;
  const fretGap = 32;
  const numFrets = 5;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    class: 'chord-diagram-svg',
    role: 'img',
    'aria-label': `Diagrama de violão para ${chordSymbol}`,
  });

  // Traste / pestana inicial
  if (baseFret === 1) {
    svg.appendChild(
      svgEl('rect', {
        x: left,
        y: top - 4,
        width: stringGap * 5,
        height: 5,
        rx: 2,
        fill: 'currentColor',
      })
    );
  } else {
    const label = svgEl('text', {
      x: 10,
      y: top + fretGap * 0.65,
      fill: '#fb923c',
      'font-size': 13,
      'font-weight': 700,
      'font-family': 'JetBrains Mono, monospace',
    });
    label.textContent = `${baseFret}ª`;
    svg.appendChild(label);
  }

  // Linhas de trastes
  for (let i = 0; i <= numFrets; i++) {
    svg.appendChild(
      svgEl('line', {
        x1: left,
        y1: top + i * fretGap,
        x2: left + stringGap * 5,
        y2: top + i * fretGap,
        stroke: 'currentColor',
        'stroke-opacity': 0.28,
        'stroke-width': 1.2,
      })
    );
  }

  // Cordas
  for (let s = 0; s < 6; s++) {
    svg.appendChild(
      svgEl('line', {
        x1: left + s * stringGap,
        y1: top,
        x2: left + s * stringGap,
        y2: top + fretGap * numFrets,
        stroke: 'currentColor',
        'stroke-opacity': 0.45,
        'stroke-width': 1.2 + (5 - s) * 0.14,
      })
    );
  }

  // Marcadores X, O e bolinhas
  for (let s = 0; s < 6; s++) {
    const fret = frets[s];
    const x = left + s * stringGap;
    if (fret === -1) {
      const t = svgEl('text', {
        x,
        y: top - 14,
        'text-anchor': 'middle',
        fill: '#a3a3a3',
        'font-size': 13,
        'font-weight': 700,
      });
      t.textContent = '×';
      svg.appendChild(t);
    } else if (fret === 0) {
      svg.appendChild(
        svgEl('circle', {
          cx: x,
          cy: top - 18,
          r: 5,
          fill: 'none',
          stroke: '#10b981',
          'stroke-width': 2,
        })
      );
    } else {
      const rel = fret - baseFret + 1;
      const y = top + (rel - 0.5) * fretGap;
      svg.appendChild(
        svgEl('circle', {
          cx: x,
          cy: y,
          r: 9,
          fill: '#f59e0b',
        })
      );
    }
  }

  // Nomes das cordas
  const names = ['E', 'A', 'D', 'G', 'B', 'e'];
  for (let s = 0; s < 6; s++) {
    const t = svgEl('text', {
      x: left + s * stringGap,
      y: top + fretGap * numFrets + 18,
      'text-anchor': 'middle',
      fill: '#a3a3a3',
      'font-size': 11,
      'font-family': 'JetBrains Mono, monospace',
    });
    t.textContent = names[s];
    svg.appendChild(t);
  }

  return svg;
}

export function renderPianoDiagramSvg(chordSymbol) {
  const data = getPianoNotes(chordSymbol);
  if (!data) return null;

  const whiteOffsets = [0, 2, 4, 5, 7, 9, 11];
  const blackOffsets = [
    { offset: 1, pos: 0 },
    { offset: 3, pos: 1 },
    { offset: 6, pos: 3 },
    { offset: 8, pos: 4 },
    { offset: 10, pos: 5 },
  ];

  const keyW = 24;
  const keyH = 110;
  const totalWhites = 14;
  const width = totalWhites * keyW + 4;
  const height = keyH + 22;
  const activeSet = new Set(data.keys.map((k) => k % 24));

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    class: 'chord-diagram-svg',
    role: 'img',
    'aria-label': `Diagrama de piano para ${chordSymbol}`,
  });

  // Teclas brancas (2 oitavas)
  for (let oct = 0; oct < 2; oct++) {
    whiteOffsets.forEach((off, i) => {
      const note = oct * 12 + off;
      const x = 2 + (oct * 7 + i) * keyW;
      const active = activeSet.has(note);
      svg.appendChild(
        svgEl('rect', {
          x,
          y: 2,
          width: keyW - 1,
          height: keyH,
          rx: 4,
          fill: active ? '#f59e0b' : '#f5f5f4',
          stroke: '#262626',
          'stroke-width': 1,
        })
      );
      if (active) {
        svg.appendChild(
          svgEl('circle', {
            cx: x + (keyW - 1) / 2,
            cy: keyH - 14,
            r: 5,
            fill: '#0a0a0a',
          })
        );
      }
    });
  }

  // Teclas pretas
  for (let oct = 0; oct < 2; oct++) {
    blackOffsets.forEach(({ offset, pos }) => {
      const note = oct * 12 + offset;
      const x = 2 + (oct * 7 + pos + 1) * keyW - 8;
      const active = activeSet.has(note);
      svg.appendChild(
        svgEl('rect', {
          x,
          y: 2,
          width: 16,
          height: 68,
          rx: 3,
          fill: active ? '#fb923c' : '#171717',
          stroke: '#0a0a0a',
          'stroke-width': 1,
        })
      );
    });
  }

  const label = svgEl('text', {
    x: width / 2,
    y: height - 4,
    'text-anchor': 'middle',
    fill: '#a3a3a3',
    'font-size': 11,
    'font-family': 'JetBrains Mono, monospace',
  });
  label.textContent = data.keys.map((k) => NOTES_SHARP[k % 12]).join(' · ');
  svg.appendChild(label);

  return svg;
}

// Sanitiza HTML das cifras e transforma cada acorde em botão clicável para o diagrama
export function buildInteractiveChordTree(rawHtml, semitones, onChordClick, hideChords = false, preferFlat = null) {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(rawHtml || '', 'text/html');
  const allowed = new Set(['PRE', 'DIV', 'SPAN', 'B']);
  const fragment = document.createDocumentFragment();

  function wrapChordsInNode(text, isChordContext) {
    if (!isChordContext) {
      return document.createTextNode(text);
    }
    if (hideChords) {
      return document.createTextNode('');
    }
    const transposed = transposeChordText(text, semitones, preferFlat);
    const cleaned = transposed.trim();
    const span = document.createElement('span');
    span.className = 'chord-token';
    span.setAttribute('role', 'button');
    span.setAttribute('tabindex', '0');
    span.textContent = transposed;
    if (cleaned && onChordClick) {
      span.addEventListener('click', (e) => {
        e.stopPropagation();
        onChordClick(cleaned);
      });
    }
    return span;
  }

  function cloneSafe(node, inChord) {
    if (node.nodeType === Node.TEXT_NODE) {
      return wrapChordsInNode(node.textContent || '', inChord);
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return null;

    const tag = node.tagName.toUpperCase();
    if (hideChords && tag === 'SPAN' && node.classList?.contains('tablatura')) {
      return null;
    }
    if (!allowed.has(tag)) {
      const wrap = document.createDocumentFragment();
      for (const child of node.childNodes) {
        const safe = cloneSafe(child, inChord);
        if (safe) wrap.appendChild(safe);
      }
      return wrap;
    }

    const el = document.createElement(tag.toLowerCase());
    if (tag === 'SPAN' && node.classList?.contains('tablatura')) {
      el.className = 'tablatura';
    }
    const nextInChord = inChord || tag === 'B';
    for (const child of node.childNodes) {
      const safe = cloneSafe(child, nextInChord);
      if (safe) el.appendChild(safe);
    }
    return el;
  }

  for (const child of parsed.body.childNodes) {
    const safe = cloneSafe(child, false);
    if (safe) fragment.appendChild(safe);
  }

  // Remove empty chord-only lines in lyrics-only mode
  if (hideChords) {
    const temp = document.createElement('div');
    temp.appendChild(fragment);
    temp.querySelectorAll('pre').forEach((pre) => {
      const lines = pre.textContent.replace(/\r\n/g, '\n').split('\n');
      const cleaned = [];
      let prevBlank = false;
      for (const line of lines) {
        const isBlank = !line.trim();
        if (isBlank && prevBlank) continue;
        cleaned.push(line);
        prevBlank = isBlank;
      }
      pre.textContent = cleaned.join('\n').trim();
    });
    const out = document.createDocumentFragment();
    while (temp.firstChild) out.appendChild(temp.firstChild);
    return out;
  }

  return fragment;
}
