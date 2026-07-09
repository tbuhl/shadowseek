/**
 * Every gameplay constant lives here. Tune the game from this one file.
 * Distances are in world pixels, times in seconds, speeds in px/s.
 */
export const CONFIG = {
  // ---- Arena -------------------------------------------------------------
  ARENA_W: 1280,
  ARENA_H: 800,

  // ---- Simulation --------------------------------------------------------
  TICK_HZ: 30,           // server simulation + broadcast rate
  INPUT_SEND_HZ: 20,     // client -> server input rate

  // ---- Room --------------------------------------------------------------
  MIN_PLAYERS: 2,
  MAX_PLAYERS: 8,
  COUNTDOWN_SECONDS: 3,
  ROUND_SECONDS: 120,

  // ---- Bodies & movement --------------------------------------------------
  PLAYER_RADIUS: 14,
  SHADOW_SPEED: 185,
  SEEKER_SPEED: 212,
  /** Below this speed a shadow counts as "standing still". */
  STILL_SPEED: 15,

  // ---- Seeker: flashlight & senses ----------------------------------------
  FLASHLIGHT_RANGE: 340,
  FLASHLIGHT_HALF_ANGLE: 0.42, // radians (~24° each side)
  /** The seeker always senses things this close, cone or not (needs line of sight). */
  NEAR_SIGHT_RADIUS: 72,

  // ---- Seeker: tagging -----------------------------------------------------
  TAG_RANGE: 54,
  TAG_COOLDOWN: 0.6,
  /** A shadow must be at least this visible to be tagged (unless point-blank). */
  TAG_MIN_VISIBILITY: 0.16,
  /** Point-blank distance at which visibility no longer protects a shadow. */
  TAG_POINT_BLANK: 32,
  /** Popping a decoy briefly slows the seeker — decoys buy real time. */
  DECOY_POP_SLOW_TIME: 0.7,
  DECOY_POP_SLOW_MULT: 0.45,

  // ---- Seeker: pulse scan ---------------------------------------------------
  PULSE_COOLDOWN: 9,
  PULSE_RADIUS: 330,
  PULSE_PING_TTL: 1.6,
  /** Pings are jittered so the scan hints at movement, never exact position. */
  PULSE_JITTER: 46,
  /** Only entities moving faster than this show up on the scan. */
  PULSE_MIN_SPEED: 40,

  // ---- Shadows: decoys -------------------------------------------------------
  DECOY_COOLDOWN: 10,
  DECOY_LIFETIME: 9,
  DECOY_DRIFT_SPEED: 26,
  /** Chance a fresh decoy drifts instead of standing still. */
  DECOY_DRIFT_CHANCE: 0.5,

  // ---- Shadows: movement traces ----------------------------------------------
  TRACE_MIN_SPEED: 120,
  TRACE_INTERVAL: 0.12,
  TRACE_TTL: 0.9,
  TRACE_MAX: 140,

  // ---- Visibility model --------------------------------------------------------
  /** Base visibility standing in open darkness. */
  AMBIENT_VIS: 0.3,
  /** Base visibility standing inside a moving shadow zone. */
  ZONE_AMBIENT_VIS: 0.06,
  /** Extra visibility from moving at full speed (open / inside a zone). */
  MOVE_VIS_BONUS: 0.45,
  ZONE_MOVE_VIS_BONUS: 0.32,
  /** Visibility while standing in a static light (scaled by flicker intensity). */
  LIGHT_VIS: 0.85,
  /** Shadow zones soak up flashlight — beam strength is multiplied by this inside. */
  ZONE_FLASH_DAMPEN: 0.55,
  /** Shadows below this visibility are not even sent to the seeker's client. */
  SEND_VIS_THRESHOLD: 0.05,
} as const;

export type GameConfig = typeof CONFIG;
