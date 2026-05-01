// ============================================================
// FORMQ — security.js
// Sanitización, validación y rate limiting del lado cliente
// ============================================================

const Security = (() => {

  // ── RATE LIMITING ────────────────────────────────────────
  const _timestamps = {};

  function rateLimit(key, cooldownMs) {
    const now = Date.now();
    if (_timestamps[key] && (now - _timestamps[key]) < cooldownMs) {
      return false; // bloqueado
    }
    _timestamps[key] = now;
    return true; // permitido
  }

  // ── SANITIZACIÓN DE STRINGS ──────────────────────────────
  function sanitizeString(str) {
    if (typeof str !== 'string') return '';

    return str
      .trim()
      // Elimina tags HTML
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      // Elimina comillas que podrían romper atributos
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#x27;')
      // Elimina backticks
      .replace(/`/g, '&#x60;')
      // Elimina caracteres de control
      .replace(/[\x00-\x1F\x7F]/g, '');
  }

  // ── VALIDACIÓN DE NOMBRE ─────────────────────────────────
  function validateName(name) {
    const clean = sanitizeString(name);
    const { MIN_NAME_LENGTH, MAX_NAME_LENGTH } = FORMQ_CONFIG.GAME;

    if (clean.length < MIN_NAME_LENGTH) {
      return { valid: false, error: 'El nombre es demasiado corto.' };
    }
    if (clean.length > MAX_NAME_LENGTH) {
      return { valid: false, error: `Máximo ${MAX_NAME_LENGTH} caracteres.` };
    }
    // Solo letras, números, espacios y guiones
    if (!/^[\w\s\-áéíóúñüÁÉÍÓÚÑÜ]+$/.test(clean)) {
      return { valid: false, error: 'Solo letras, números y guiones.' };
    }

    return { valid: true, value: clean };
  }

  // ── VALIDACIÓN DE SCORE ──────────────────────────────────
  function validateScore(score) {
    const n = parseInt(score, 10);
    if (isNaN(n)) return { valid: false, error: 'Score inválido.' };
    if (n < 0 || n > FORMQ_CONFIG.GAME.MAX_SCORE) {
      return { valid: false, error: 'Score fuera de rango.' };
    }
    return { valid: true, value: n };
  }

  // ── VALIDACIÓN DE DIFICULTAD ─────────────────────────────
  function validateDifficulty(diff) {
    if (!FORMQ_CONFIG.GAME.DIFFICULTIES.includes(diff)) {
      return { valid: false, error: 'Dificultad inválida.' };
    }
    return { valid: true, value: diff };
  }

  // ── VALIDACIÓN DE CÓDIGO DE SALA ─────────────────────────
  function validateRoomCode(code) {
    const clean = sanitizeString(code).toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(clean)) {
      return { valid: false, error: 'Código de sala inválido.' };
    }
    return { valid: true, value: clean };
  }

  // ── GENERADOR DE CÓDIGO DE SALA SEGURO ───────────────────
  function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const arr = new Uint8Array(FORMQ_CONFIG.GAME.ROOM_CODE_LENGTH);
    crypto.getRandomValues(arr); // usa WebCrypto — más seguro que Math.random
    return Array.from(arr).map(b => chars[b % chars.length]).join('');
  }

  // ── GENERADOR DE SEED SEGURO ─────────────────────────────
  function generateSeed() {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0];
  }

  // ── ANTI-TRAMPA: valida tiempo mínimo de juego ───────────
  // Un score de nivel N requiere al menos N * velocidad_mínima ms
  function validateGameTiming(score, difficulty, elapsedMs) {
    const [flashMs, pauseMs] = FORMQ_CONFIG.GAME.SPEED[difficulty];
    const minTimePerLevel = flashMs + pauseMs;
    // Cada nivel requiere ver la secuencia completa
    // Para llegar a score N hay que pasar N rondas
    const minExpectedMs = Array.from({length: score}, (_, i) => (i + 1) * minTimePerLevel)
      .reduce((a, b) => a + b, 0);

    return elapsedMs >= minExpectedMs * 0.7; // 30% de margen por latencia
  }

  // API pública
  return Object.freeze({
    rateLimit,
    sanitizeString,
    validateName,
    validateScore,
    validateDifficulty,
    validateRoomCode,
    generateRoomCode,
    generateSeed,
    validateGameTiming,
  });

})();
