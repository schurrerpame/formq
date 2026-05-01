// ============================================================
// FORMQ — multiplayer.js
// Gestión de salas y tiempo real con Supabase Realtime
// ============================================================

const Multiplayer = (() => {

  let _room       = null;   // datos de la sala actual
  let _playerId   = null;   // UUID del jugador en room_players
  let _playerName = null;
  let _channel    = null;   // canal Realtime activo
  let _isHost     = false;

  // ── CALLBACKS ────────────────────────────────────────────
  const _cb = {
    onPlayersUpdate: null,  // (players[]) => void
    onGameStart:     null,  // (room) => void
    onError:         null,  // (msg) => void
  };

  function on(event, fn) {
    if (event in _cb) _cb[event] = fn;
  }

  function _emit(event, ...args) {
    if (_cb[event]) _cb[event](...args);
  }

  // ── CREAR SALA ───────────────────────────────────────────
  async function createRoom(playerName, difficulty) {
    try {
      const room = await DB.createRoom(playerName, difficulty);
      _room       = room;
      _playerName = playerName;
      _isHost     = true;

      // El host también se une como jugador
      const player = await DB.joinRoom(room.id, playerName);
      _playerId = player.id;

      // Suscribirse a cambios en tiempo real
      _subscribe(room.id);

      return room;
    } catch (err) {
      _emit('onError', err.message);
      return null;
    }
  }

  // ── UNIRSE A SALA ────────────────────────────────────────
  async function joinRoom(roomCode, playerName) {
    try {
      const codeCheck = Security.validateRoomCode(roomCode);
      if (!codeCheck.valid) throw new Error(codeCheck.error);

      const room = await DB.getRoom(codeCheck.value);
      if (!room) throw new Error('Sala no encontrada.');
      if (room.started) throw new Error('El juego ya comenzó.');

      _room       = room;
      _playerName = playerName;
      _isHost     = false;

      const player = await DB.joinRoom(room.id, playerName);
      _playerId = player.id;

      _subscribe(room.id);

      return room;
    } catch (err) {
      _emit('onError', err.message);
      return null;
    }
  }

  // ── INICIAR JUEGO (solo host) ────────────────────────────
  async function startGame() {
    if (!_isHost || !_room) return;
    try {
      await DB.startRoom(_room.id);
      // El evento llega por Realtime a todos los jugadores
    } catch (err) {
      _emit('onError', err.message);
    }
  }

  // ── ENVIAR RESULTADO ─────────────────────────────────────
  async function submitResult(score, elapsedMs) {
    if (!_playerId) return;
    try {
      await DB.submitRoomScore(_playerId, score);
      // Actualizar leaderboard global también
      if (_playerName) {
        await DB.submitScore(_playerName, score, _room?.difficulty || 'normal', elapsedMs)
          .catch(() => {}); // no bloquea si falla
      }
    } catch (err) {
      _emit('onError', err.message);
    }
  }

  // ── OBTENER JUGADORES ────────────────────────────────────
  async function getPlayers() {
    if (!_room) return [];
    return DB.getRoomPlayers(_room.id);
  }

  // ── SUSCRIPCIÓN REALTIME ─────────────────────────────────
  function _subscribe(roomId) {
    // Limpiar canal anterior si existe
    if (_channel) DB.unsubscribe(_channel);

    _channel = DB.subscribeToRoom(
      roomId,
      // onPlayersChange
      async () => {
        const players = await getPlayers();
        _emit('onPlayersUpdate', players);
      },
      // onRoomStart
      (room) => {
        _room = room;
        _emit('onGameStart', room);
      }
    );
  }

  // ── LIMPIAR AL SALIR ─────────────────────────────────────
  function leave() {
    if (_channel) DB.unsubscribe(_channel);
    _room       = null;
    _playerId   = null;
    _playerName = null;
    _channel    = null;
    _isHost     = false;
  }

  // ── GETTERS ──────────────────────────────────────────────
  function getRoom()     { return _room }
  function isHost()      { return _isHost }
  function getPlayerId() { return _playerId }

  return Object.freeze({
    on,
    createRoom,
    joinRoom,
    startGame,
    submitResult,
    getPlayers,
    leave,
    getRoom,
    isHost,
    getPlayerId,
  });

})();
