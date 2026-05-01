// ============================================================
// FORMQ — db.js
// Todas las llamadas a Supabase centralizadas aquí
// Nunca llamar a Supabase directamente desde game.js
// ============================================================

const DB = (() => {

  let _supabase = null;

  // ── INIT ─────────────────────────────────────────────────
  function init() {
    if (_supabase) return _supabase;
    _supabase = supabase.createClient(
      FORMQ_CONFIG.SUPABASE_URL,
      FORMQ_CONFIG.SUPABASE_ANON
    );
    return _supabase;
  }

  function client() {
    return _supabase || init();
  }

  // ── SCORES ───────────────────────────────────────────────

  async function submitScore(playerName, score, difficulty, elapsedMs) {
    // Validaciones antes de tocar la DB
    const nameCheck = Security.validateName(playerName);
    if (!nameCheck.valid) throw new Error(nameCheck.error);

    const scoreCheck = Security.validateScore(score);
    if (!scoreCheck.valid) throw new Error(scoreCheck.error);

    const diffCheck = Security.validateDifficulty(difficulty);
    if (!diffCheck.valid) throw new Error(diffCheck.error);

    // Anti-trampa: timing mínimo
    if (!Security.validateGameTiming(score, difficulty, elapsedMs)) {
      console.warn('FORMQ: timing inválido, score descartado.');
      return null;
    }

    // Rate limiting — no más de 1 submit cada 3s
    if (!Security.rateLimit('score_submit', FORMQ_CONFIG.RATE.SCORE_SUBMIT_COOLDOWN_MS)) {
      throw new Error('Demasiados envíos. Espera un momento.');
    }

    const { data, error } = await client()
      .from('scores')
      .insert({
        player_name: nameCheck.value,
        score:       scoreCheck.value,
        difficulty:  diffCheck.value,
      })
      .select()
      .single();

    if (error) throw new Error('Error al guardar puntuación.');
    return data;
  }

  async function getLeaderboard(difficulty = 'normal', limit = 20) {
    const diffCheck = Security.validateDifficulty(difficulty);
    if (!diffCheck.valid) throw new Error(diffCheck.error);

    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);

    // Leaderboard diario
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const { data, error } = await client()
      .from('scores')
      .select('player_name, score, created_at')
      .eq('difficulty', difficulty)
      .gte('created_at', today.toISOString())
      .order('score', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(safeLimit);

    if (error) throw new Error('Error al cargar leaderboard.');
    return data || [];
  }

  async function getGlobalBest(difficulty = 'normal') {
    const diffCheck = Security.validateDifficulty(difficulty);
    if (!diffCheck.valid) return null;

    const { data, error } = await client()
      .from('scores')
      .select('player_name, score')
      .eq('difficulty', difficulty)
      .order('score', { ascending: false })
      .limit(1)
      .single();

    if (error) return null;
    return data;
  }

  // ── ROOMS ────────────────────────────────────────────────

  async function createRoom(hostName, difficulty) {
    const nameCheck = Security.validateName(hostName);
    if (!nameCheck.valid) throw new Error(nameCheck.error);

    const diffCheck = Security.validateDifficulty(difficulty);
    if (!diffCheck.valid) throw new Error(diffCheck.error);

    // Rate limiting — no crear salas muy rápido
    if (!Security.rateLimit('room_create', FORMQ_CONFIG.RATE.ROOM_CREATE_COOLDOWN_MS)) {
      throw new Error('Espera antes de crear otra sala.');
    }

    const roomId = Security.generateRoomCode();
    const seed   = Security.generateSeed();

    const { data, error } = await client()
      .from('rooms')
      .insert({
        id:         roomId,
        seed:       seed,
        difficulty: diffCheck.value,
        host_name:  nameCheck.value,
        started:    false,
      })
      .select()
      .single();

    if (error) throw new Error('Error al crear la sala.');
    return data;
  }

  async function getRoom(roomCode) {
    const codeCheck = Security.validateRoomCode(roomCode);
    if (!codeCheck.valid) throw new Error(codeCheck.error);

    const { data, error } = await client()
      .from('rooms')
      .select('*')
      .eq('id', codeCheck.value)
      .single();

    if (error) throw new Error('Sala no encontrada.');
    return data;
  }

  async function startRoom(roomCode) {
    const codeCheck = Security.validateRoomCode(roomCode);
    if (!codeCheck.valid) throw new Error(codeCheck.error);

    const { error } = await client()
      .from('rooms')
      .update({ started: true })
      .eq('id', codeCheck.value);

    if (error) throw new Error('Error al iniciar la sala.');
  }

  // ── ROOM PLAYERS ─────────────────────────────────────────

  async function joinRoom(roomCode, playerName) {
    const codeCheck = Security.validateRoomCode(roomCode);
    if (!codeCheck.valid) throw new Error(codeCheck.error);

    const nameCheck = Security.validateName(playerName);
    if (!nameCheck.valid) throw new Error(nameCheck.error);

    const { data, error } = await client()
      .from('room_players')
      .insert({
        room_id:     codeCheck.value,
        player_name: nameCheck.value,
        score:       null,
        finished:    false,
      })
      .select()
      .single();

    if (error) throw new Error('Error al unirse a la sala.');
    return data;
  }

  async function getRoomPlayers(roomCode) {
    const codeCheck = Security.validateRoomCode(roomCode);
    if (!codeCheck.valid) return [];

    const { data, error } = await client()
      .from('room_players')
      .select('id, player_name, score, finished, joined_at')
      .eq('room_id', codeCheck.value)
      .order('joined_at', { ascending: true });

    if (error) return [];
    return data || [];
  }

  async function submitRoomScore(playerId, score) {
    const scoreCheck = Security.validateScore(score);
    if (!scoreCheck.valid) throw new Error(scoreCheck.error);

    // playerId es UUID — validar formato básico
    if (!/^[0-9a-f-]{36}$/.test(playerId)) {
      throw new Error('ID de jugador inválido.');
    }

    const { error } = await client()
      .from('room_players')
      .update({ score: scoreCheck.value, finished: true })
      .eq('id', playerId);

    if (error) throw new Error('Error al guardar resultado.');
  }

  // ── REALTIME SUBSCRIPTIONS ───────────────────────────────

  function subscribeToRoom(roomCode, onPlayersChange, onRoomStart) {
    const codeCheck = Security.validateRoomCode(roomCode);
    if (!codeCheck.valid) return null;

    const channel = client()
      .channel(`room:${codeCheck.value}`)
      .on('postgres_changes', {
        event:  '*',
        schema: 'public',
        table:  'room_players',
        filter: `room_id=eq.${codeCheck.value}`,
      }, () => onPlayersChange && onPlayersChange())
      .on('postgres_changes', {
        event:  'UPDATE',
        schema: 'public',
        table:  'rooms',
        filter: `id=eq.${codeCheck.value}`,
      }, (payload) => {
        if (payload.new?.started && onRoomStart) onRoomStart(payload.new);
      })
      .subscribe();

    return channel;
  }

  function unsubscribe(channel) {
    if (channel) client().removeChannel(channel);
  }

  // API pública
  return Object.freeze({
    init,
    submitScore,
    getLeaderboard,
    getGlobalBest,
    createRoom,
    getRoom,
    startRoom,
    joinRoom,
    getRoomPlayers,
    submitRoomScore,
    subscribeToRoom,
    unsubscribe,
  });

})();
