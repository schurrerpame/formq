// ============================================================
// FORMQ — game.js
// Lógica pura del juego TRACE
// Sin referencias al DOM — solo estado y callbacks
// ============================================================

const Game = (() => {

  // ── SÍMBOLOS SVG ─────────────────────────────────────────
  const SYMBOLS = Object.freeze([
    { id: 0, name: 'circle',   svg: `<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="13"/></svg>` },
    { id: 1, name: 'square',   svg: `<svg viewBox="0 0 40 40"><rect x="7" y="7" width="26" height="26"/></svg>` },
    { id: 2, name: 'triangle', svg: `<svg viewBox="0 0 40 40"><polygon points="20,5 36,34 4,34"/></svg>` },
    { id: 3, name: 'diamond',  svg: `<svg viewBox="0 0 40 40"><polygon points="20,4 36,20 20,36 4,20"/></svg>` },
    { id: 4, name: 'cross',    svg: `<svg viewBox="0 0 40 40"><rect x="16" y="5" width="8" height="30"/><rect x="5" y="16" width="30" height="8"/></svg>` },
    { id: 5, name: 'ring',     svg: `<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="12" fill="none" stroke="currentColor" stroke-width="3.5"/></svg>` },
  ]);

  // ── ESTADO ───────────────────────────────────────────────
  let _state = null;

  function _defaultState() {
    return {
      phase:       'idle',      // idle | watching | input | result
      sequence:    [],
      playerInput: [],
      level:       0,
      score:       0,
      bestScore:   _loadBest(),
      difficulty:  'normal',
      startedAt:   null,        // timestamp de inicio de partida
      elapsedMs:   0,           // ms totales jugados
      seed:        null,        // null = aleatorio, número = multijugador
      rng:         null,        // función generadora seeded
    };
  }

  // ── PERSISTENCIA LOCAL DEL RÉCORD ────────────────────────
  function _loadBest() {
    try {
      const v = parseInt(localStorage.getItem('formq_best') || '0', 10);
      return isNaN(v) ? 0 : Math.min(v, FORMQ_CONFIG.GAME.MAX_SCORE);
    } catch { return 0; }
  }

  function _saveBest(score) {
    try { localStorage.setItem('formq_best', String(score)); } catch {}
  }

  // ── RNG SEEDED (para multijugador) ───────────────────────
  function _makeRng(seed) {
    let s = seed >>> 0;
    return () => {
      s = Math.imul(1664525, s) + 1013904223 >>> 0;
      return s / 0xFFFFFFFF;
    };
  }

  function _nextSymbol() {
    const rng = _state.rng || Math.random;
    return Math.floor(rng() * FORMQ_CONFIG.GAME.SYMBOLS_COUNT);
  }

  // ── CALLBACKS (se asignan desde la UI) ───────────────────
  const _cb = {
    onPhaseChange:    null,  // (phase) => void
    onSequenceStep:   null,  // (symbolId, stepIndex) => void
    onSequenceEnd:    null,  // () => void
    onInputCorrect:   null,  // (symbolId, progress) => void
    onInputWrong:     null,  // (symbolId) => void
    onLevelComplete:  null,  // (level) => void
    onGameOver:       null,  // (score, elapsedMs) => void
    onBestUpdated:    null,  // (newBest) => void
  };

  function on(event, fn) {
    if (event in _cb) _cb[event] = fn;
  }

  function _emit(event, ...args) {
    if (_cb[event]) _cb[event](...args);
  }

  // ── INICIAR PARTIDA ──────────────────────────────────────
  function start(difficulty = 'normal', seed = null) {
    const diffCheck = Security.validateDifficulty(difficulty);
    if (!diffCheck.valid) return;

    _state = _defaultState();
    _state.difficulty = difficulty;
    _state.startedAt  = Date.now();

    if (seed !== null) {
      _state.seed = seed;
      _state.rng  = _makeRng(seed);
    }

    _nextRound();
  }

  // ── SIGUIENTE RONDA ──────────────────────────────────────
  function _nextRound() {
    _state.level++;
    _state.playerInput = [];
    _state.sequence.push(_nextSymbol());
    _state.phase = 'watching';
    _emit('onPhaseChange', 'watching');
    _scheduleSequence();
  }

  // ── MOSTRAR SECUENCIA ────────────────────────────────────
  function _scheduleSequence() {
    const [flashMs, pauseMs] = FORMQ_CONFIG.GAME.SPEED[_state.difficulty];
    let i = 0;

    function step() {
      if (_state.phase !== 'watching') return;

      if (i >= _state.sequence.length) {
        // Secuencia completa — habilitar input
        _state.phase = 'input';
        _emit('onPhaseChange', 'input');
        _emit('onSequenceEnd');
        return;
      }

      _emit('onSequenceStep', _state.sequence[i], i);
      i++;
      setTimeout(step, flashMs + pauseMs);
    }

    setTimeout(step, 600); // pausa inicial
  }

  // ── INPUT DEL JUGADOR ────────────────────────────────────
  function input(symbolId) {
    if (_state?.phase !== 'input') return;
    if (symbolId < 0 || symbolId >= FORMQ_CONFIG.GAME.SYMBOLS_COUNT) return;

    const expected = _state.sequence[_state.playerInput.length];
    _state.playerInput.push(symbolId);

    if (symbolId === expected) {
      // Correcto
      const progress = {
        done:  _state.playerInput.length,
        total: _state.sequence.length,
      };
      _emit('onInputCorrect', symbolId, progress);

      if (_state.playerInput.length === _state.sequence.length) {
        // Ronda superada
        _state.score = _state.level;
        if (_state.score > _state.bestScore) {
          _state.bestScore = _state.score;
          _saveBest(_state.score);
          _emit('onBestUpdated', _state.score);
        }
        _state.phase = 'watching';
        _emit('onLevelComplete', _state.level);
        setTimeout(() => _nextRound(), 900);
      }
    } else {
      // Incorrecto — game over
      _state.phase = 'result';
      _state.elapsedMs = Date.now() - _state.startedAt;
      _emit('onInputWrong', symbolId);
      setTimeout(() => {
        _emit('onPhaseChange', 'result');
        _emit('onGameOver', _state.score, _state.elapsedMs);
      }, 800);
    }
  }

  // ── GETTERS ──────────────────────────────────────────────
  function getState()     { return { ..._state } }
  function getSymbols()   { return SYMBOLS }
  function getSymbol(id)  { return SYMBOLS[id] }
  function isWatching()   { return _state?.phase === 'watching' }
  function isInput()      { return _state?.phase === 'input' }

  // API pública
  return Object.freeze({
    start,
    input,
    on,
    getState,
    getSymbols,
    getSymbol,
    isWatching,
    isInput,
    SYMBOLS,
  });

})();
