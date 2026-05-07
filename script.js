/* =============================================
   EKANS SNAKE GAME — SCRIPT.JS
   
   Architecture:
   ┌─────────────────────────────────────────┐
   │  GameState   — single source of truth   │
   │  InputHandler — keyboard / UI events    │
   │  Renderer    — all canvas drawing       │
   │  GameLogic   — movement, collisions     │
   │  GameLoop    — requestAnimationFrame    │
   │  ScreenManager — show/hide screens      │
   └─────────────────────────────────────────┘
============================================= */

'use strict';

/* ==============================================
   SECTION 1: CONFIGURATION
   All game constants in one place — easy to tune
============================================== */
const CONFIG = {
  // Grid dimensions (must match CSS --grid-cols/rows)
  GRID_COLS: 25,
  GRID_ROWS: 20,
  CELL_SIZE: 24,       // pixels per grid cell

  // Speed in ms per tick — lower = faster
  SPEED_EASY:   120,
  SPEED_NORMAL: 80,
  SPEED_HARD:   50,

  // How many points before speed increases
  SCORE_PER_LEVEL: 5,

  // Speed reduction per level (ms) — makes it faster each level
  SPEED_INCREMENT: 8,

  // Minimum speed cap (ms) — fastest Ekans can go
  SPEED_MIN: 30,

  // Points per berry
  POINTS_PER_BERRY: 10,

  // Starting Ekans length (number of segments)
  INITIAL_LENGTH: 4,

  // Colors (mirror CSS custom properties for canvas use)
  COLOR: {
    BG:             '#1a1a2e',
    GRID_LINE:      '#1e2a4a',
    EKANS_HEAD:     '#8b5cf6',
    EKANS_BODY:     '#7c3aed',
    EKANS_EYE:      '#fbbf24',
    EKANS_TONGUE:   '#ef4444',
    EKANS_OUTLINE:  '#4c1d95',
    BERRY:          '#ef4444',
    BERRY_SHINE:    '#fca5a5',
    BERRY_LEAF:     '#22c55e',
    BERRY_STEM:     '#15803d',
    SCORE_TEXT:     '#fbbf24',
    LEVEL_UP_TEXT:  '#a78bfa',
  }
};

/* ==============================================
   SECTION 2: GAME STATE
   Central state — only GameLogic mutates this
============================================== */
const GameState = {
  // Core gameplay state
  score:         0,
  highScore:     0,
  level:         1,
  berriesEaten:  0,
  isRunning:     false,
  isPaused:      false,
  isGameOver:    false,

  // Current speed (ms per tick) — set by difficulty
  tickInterval:  CONFIG.SPEED_NORMAL,

  // Ekans body — array of {x, y} grid positions
  // Index 0 = head, last = tail
  snake: [],

  // Current movement direction
  direction: { x: 1, y: 0 },

  // Next direction (queued from input, applied next tick)
  nextDirection: { x: 1, y: 0 },

  // Berry position on the grid
  berry: { x: 0, y: 0 },

  // Animation helpers
  eatAnimTimer:   0,   // countdown for eat flash effect
  levelUpTimer:   0,   // countdown for level-up text display
  deathAnimDone:  false,

  // Reset to fresh game state (keeps high score)
  reset(startSpeed) {
    this.score        = 0;
    this.level        = 1;
    this.berriesEaten = 0;
    this.isRunning    = false;
    this.isPaused     = false;
    this.isGameOver   = false;
    this.tickInterval = startSpeed || CONFIG.SPEED_NORMAL;
    this.direction    = { x: 1, y: 0 };
    this.nextDirection = { x: 1, y: 0 };
    this.eatAnimTimer  = 0;
    this.levelUpTimer  = 0;
    this.deathAnimDone = false;

    // Build initial snake at center-left of grid
    this.snake = [];
    const startX = Math.floor(CONFIG.GRID_COLS / 4);
    const startY = Math.floor(CONFIG.GRID_ROWS / 2);
    for (let i = 0; i < CONFIG.INITIAL_LENGTH; i++) {
      this.snake.push({ x: startX - i, y: startY });
    }
  }
};

/* ==============================================
   SECTION 3: SCREEN MANAGER
   Controls which screen (menu/game/gameover) is shown
============================================== */
const ScreenManager = {
  screens: {},

  init() {
    this.screens.menu     = document.getElementById('screen-menu');
    this.screens.game     = document.getElementById('screen-game');
    this.screens.gameover = document.getElementById('screen-gameover');
  },

  show(name) {
    // Hide all screens, then show the requested one
    Object.values(this.screens).forEach(s => s.classList.remove('active'));
    if (this.screens[name]) {
      this.screens[name].classList.add('active');
    }
  }
};

/* ==============================================
   SECTION 4: INPUT HANDLER
   Decoupled from game logic — just records intent
============================================== */
const InputHandler = {
  init() {
    document.addEventListener('keydown', this.onKeyDown.bind(this));
  },

  onKeyDown(event) {
    // Prevent page scrolling on arrow keys during gameplay
    if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' '].includes(event.key)) {
      event.preventDefault();
    }

    // Pause toggle (P key or Escape)
    if ((event.key === 'p' || event.key === 'P' || event.key === 'Escape') && GameState.isRunning) {
      GameLoop.togglePause();
      return;
    }

    // Don't process movement if game isn't active
    if (!GameState.isRunning || GameState.isPaused || GameState.isGameOver) {
      return;
    }

    // Map key presses to direction vectors
    // Cannot reverse into yourself (opposite direction blocked)
    const directionMap = {
      'ArrowUp':    { x: 0,  y: -1 },
      'ArrowDown':  { x: 0,  y:  1 },
      'ArrowLeft':  { x: -1, y:  0 },
      'ArrowRight': { x: 1,  y:  0 },
      'w': { x: 0,  y: -1 },
      's': { x: 0,  y:  1 },
      'a': { x: -1, y:  0 },
      'd': { x: 1,  y:  0 },
      'W': { x: 0,  y: -1 },
      'S': { x: 0,  y:  1 },
      'A': { x: -1, y:  0 },
      'D': { x: 1,  y:  0 },
    };

    const newDir = directionMap[event.key];
    if (!newDir) {
      return;
    }

    // Block 180-degree reversal (can't go directly backwards)
    const current = GameState.direction;
    const isOpposite = (newDir.x === -current.x && newDir.y === -current.y);
    if (!isOpposite) {
      GameState.nextDirection = newDir;
    }
  }
};

/* ==============================================
   SECTION 5: GAME LOGIC
   All game rules — movement, collisions, scoring
============================================== */
const GameLogic = {

  // Place a berry at a random empty grid cell
  spawnBerry() {
    let pos;
    let attempts = 0;

    do {
      pos = {
        x: Math.floor(Math.random() * CONFIG.GRID_COLS),
        y: Math.floor(Math.random() * CONFIG.GRID_ROWS)
      };
      attempts++;
    } while (this.isOnSnake(pos) && attempts < 200);

    GameState.berry = pos;
  },

  // Check if a position overlaps any snake segment
  isOnSnake(pos) {
    return GameState.snake.some(seg => seg.x === pos.x && seg.y === pos.y);
  },

  // Called each game tick — advances snake one step
  tick() {
    // Apply queued direction
    GameState.direction = { ...GameState.nextDirection };

    const head = GameState.snake[0];
    const newHead = {
      x: head.x + GameState.direction.x,
      y: head.y + GameState.direction.y
    };

    // --- WALL COLLISION ---
    if (
      newHead.x < 0 ||
      newHead.x >= CONFIG.GRID_COLS ||
      newHead.y < 0 ||
      newHead.y >= CONFIG.GRID_ROWS
    ) {
      this.triggerGameOver();
      return;
    }

    // --- SELF COLLISION ---
    // Check all segments except the very last one
    // (the tail will move before being a valid collision spot)
    const bodyToCheck = GameState.snake.slice(0, GameState.snake.length - 1);
    const hitSelf = bodyToCheck.some(seg => seg.x === newHead.x && seg.y === newHead.y);
    if (hitSelf) {
      this.triggerGameOver();
      return;
    }

    // --- BERRY EATEN ---
    const berry = GameState.berry;
    const ateberry = (newHead.x === berry.x && newHead.y === berry.y);

    // Move snake: add new head
    GameState.snake.unshift(newHead);

    if (ateberry) {
      // Grow: don't remove tail (snake gets longer by 1)
      GameState.score        += CONFIG.POINTS_PER_BERRY;
      GameState.berriesEaten += 1;
      GameState.eatAnimTimer  = 8;   // frames of eat flash

      // Check for level up
      const newLevel = Math.floor(GameState.score / (CONFIG.SCORE_PER_LEVEL * CONFIG.POINTS_PER_BERRY)) + 1;
      if (newLevel > GameState.level) {
        GameState.level       = newLevel;
        GameState.levelUpTimer = 60;  // frames to show level-up message

        // Increase speed — make it faster each level
        const newSpeed = GameState.tickInterval - CONFIG.SPEED_INCREMENT;
        GameState.tickInterval = Math.max(newSpeed, CONFIG.SPEED_MIN);
      }

      // Update high score
      if (GameState.score > GameState.highScore) {
        GameState.highScore = GameState.score;
      }

      // Spawn a new berry
      this.spawnBerry();

      // Trigger HUD animation
      Renderer.animateScore();

    } else {
      // No berry: remove tail to maintain length (standard movement)
      GameState.snake.pop();
    }
  },

  triggerGameOver() {
    GameState.isRunning  = false;
    GameState.isGameOver = true;
    SoundManager.play('death');

    // Short delay before showing game over screen
    // so the player can see the collision
    setTimeout(() => {
      UIManager.showGameOver();
    }, 600);
  }
};

/* ==============================================
   SECTION 6: RENDERER
   All canvas drawing — completely separated from logic
============================================== */
const Renderer = {
  canvas: null,
  ctx:    null,

  // Animation tracking
  berryPulse: 0,

  init() {
    this.canvas = document.getElementById('game-canvas');
    this.ctx    = this.canvas.getContext('2d');
    this.resize();
  },

  // Set canvas size based on grid config
  resize() {
    this.canvas.width  = CONFIG.GRID_COLS * CONFIG.CELL_SIZE;
    this.canvas.height = CONFIG.GRID_ROWS * CONFIG.CELL_SIZE;
  },

  // Main draw call — called every animation frame
  draw(timestamp) {
    const ctx = this.ctx;

    // Clear canvas
    ctx.fillStyle = CONFIG.COLOR.BG;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    // Draw in order: grid → berry → snake → UI overlays
    this.drawGrid(ctx);
    this.drawBerry(ctx, timestamp);
    this.drawSnake(ctx, timestamp);
    this.drawHUDElements(ctx);
  },

  // Draw the subtle background grid
  drawGrid(ctx) {
    ctx.strokeStyle = CONFIG.COLOR.GRID_LINE;
    ctx.lineWidth   = 0.5;

    for (let x = 0; x <= CONFIG.GRID_COLS; x++) {
      ctx.beginPath();
      ctx.moveTo(x * CONFIG.CELL_SIZE, 0);
      ctx.lineTo(x * CONFIG.CELL_SIZE, CONFIG.GRID_ROWS * CONFIG.CELL_SIZE);
      ctx.stroke();
    }

    for (let y = 0; y <= CONFIG.GRID_ROWS; y++) {
      ctx.beginPath();
      ctx.moveTo(0, y * CONFIG.CELL_SIZE);
      ctx.lineTo(CONFIG.GRID_COLS * CONFIG.CELL_SIZE, y * CONFIG.CELL_SIZE);
      ctx.stroke();
    }
  },

  // Draw an Oran berry (red berry with leaf and shine)
  drawBerry(ctx, timestamp) {
    const b    = GameState.berry;
    const cs   = CONFIG.CELL_SIZE;
    const cx   = b.x * cs + cs / 2;
    const cy   = b.y * cs + cs / 2;

    // Pulse animation — gentle size variation
    const pulse  = Math.sin(timestamp / 300) * 0.06 + 1;
    const radius = (cs / 2 - 3) * pulse;

    ctx.save();
    ctx.translate(cx, cy);

    // Berry body
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fillStyle = CONFIG.COLOR.BERRY;
    ctx.fill();

    // Berry shine (top-left highlight)
    ctx.beginPath();
    ctx.arc(-radius * 0.3, -radius * 0.3, radius * 0.3, 0, Math.PI * 2);
    ctx.fillStyle = CONFIG.COLOR.BERRY_SHINE;
    ctx.globalAlpha = 0.6;
    ctx.fill();
    ctx.globalAlpha = 1;

    // Stem
    ctx.strokeStyle = CONFIG.COLOR.BERRY_STEM;
    ctx.lineWidth   = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -radius);
    ctx.lineTo(0, -radius - 4);
    ctx.stroke();

    // Leaf
    ctx.fillStyle = CONFIG.COLOR.BERRY_LEAF;
    ctx.beginPath();
    ctx.ellipse(3, -radius - 3, 4, 2, Math.PI / 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Eat flash: brief glow when berry was just eaten
    if (GameState.eatAnimTimer > 0) {
      const alpha = GameState.eatAnimTimer / 8 * 0.3;
      ctx.fillStyle = `rgba(139, 92, 246, ${alpha})`;
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      GameState.eatAnimTimer--;
    }
  },

  // Draw the full Ekans body
  drawSnake(ctx, timestamp) {
    const snake = GameState.snake;
    const cs    = CONFIG.CELL_SIZE;

    // Draw body segments (from tail to head so head renders on top)
    for (let i = snake.length - 1; i >= 0; i--) {
      const seg = snake[i];
      const x   = seg.x * cs;
      const y   = seg.y * cs;

      if (i === 0) {
        // Head — drawn last (on top), with special detail
        this.drawHead(ctx, seg, timestamp);
      } else {
        // Body segment
        this.drawBodySegment(ctx, x, y, cs, i, snake.length);
      }
    }
  },

  // Draw a single body segment (rounded square, gets slightly lighter near tail)
  drawBodySegment(ctx, x, y, cs, index, totalLength) {
    const padding = 2;
    const radius  = 4;

    // Shade: tail is slightly lighter/more transparent
    const progress   = index / totalLength;
    const brightness = Math.floor(progress * 30);  // 0 near head, 30 at tail

    ctx.fillStyle   = CONFIG.COLOR.EKANS_BODY;
    ctx.strokeStyle = CONFIG.COLOR.EKANS_OUTLINE;
    ctx.lineWidth   = 1;

    // Rounded rectangle helper
    this.roundRect(ctx, x + padding, y + padding, cs - padding * 2, cs - padding * 2, radius);
    ctx.fill();
    ctx.stroke();

    // Scale pattern — subtle diagonal lines to suggest scales
    ctx.strokeStyle = `rgba(76, 29, 149, 0.4)`;
    ctx.lineWidth   = 0.8;
    const mid = cs / 2;
    ctx.beginPath();
    ctx.moveTo(x + padding + 3, y + padding);
    ctx.lineTo(x + cs - padding, y + cs - padding - 3);
    ctx.stroke();
  },

  // Draw Ekans head with eyes, tongue, and direction indicator
  drawHead(ctx, seg, timestamp) {
    const cs      = CONFIG.CELL_SIZE;
    const x       = seg.x * cs;
    const y       = seg.y * cs;
    const padding = 1;
    const radius  = 6;
    const dir     = GameState.direction;

    ctx.save();

    // Head body (slightly larger than body segments)
    ctx.fillStyle   = CONFIG.COLOR.EKANS_HEAD;
    ctx.strokeStyle = CONFIG.COLOR.EKANS_OUTLINE;
    ctx.lineWidth   = 1.5;
    this.roundRect(ctx, x + padding, y + padding, cs - padding * 2, cs - padding * 2, radius);
    ctx.fill();
    ctx.stroke();

    // Calculate eye positions based on movement direction
    const centerX = x + cs / 2;
    const centerY = y + cs / 2;

    // Eyes sit perpendicular to the direction of movement
    // e.g., moving right → eyes are top and bottom of head
    let eye1, eye2;
    if (dir.x !== 0) {
      // Moving horizontally — eyes are above/below center
      const eyeOffset = dir.x > 0 ? 4 : -4;
      eye1 = { x: centerX + eyeOffset, y: centerY - 4 };
      eye2 = { x: centerX + eyeOffset, y: centerY + 4 };
    } else {
      // Moving vertically — eyes are left/right of center
      const eyeOffset = dir.y > 0 ? 4 : -4;
      eye1 = { x: centerX - 4, y: centerY + eyeOffset };
      eye2 = { x: centerX + 4, y: centerY + eyeOffset };
    }

    // Draw eyes
    [eye1, eye2].forEach(eye => {
      // White sclera
      ctx.beginPath();
      ctx.arc(eye.x, eye.y, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      // Pupil
      ctx.beginPath();
      ctx.arc(eye.x, eye.y, 1.2, 0, Math.PI * 2);
      ctx.fillStyle = '#1a1a2e';
      ctx.fill();
      // Eye shine
      ctx.beginPath();
      ctx.arc(eye.x + 0.6, eye.y - 0.6, 0.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    });

    // Tongue — flickers in/out using sine wave
    const tongueOut = Math.sin(timestamp / 150) > 0.3;
    if (tongueOut) {
      ctx.strokeStyle = CONFIG.COLOR.EKANS_TONGUE;
      ctx.lineWidth   = 1;
      ctx.lineCap     = 'round';

      // Tongue base — protrudes from head in direction of movement
      const tongueLength = 6;
      const tipX = centerX + dir.x * (cs / 2 + tongueLength);
      const tipY = centerY + dir.y * (cs / 2 + tongueLength);
      const baseX = centerX + dir.x * (cs / 2);
      const baseY = centerY + dir.y * (cs / 2);

      ctx.beginPath();
      ctx.moveTo(baseX, baseY);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();

      // Forked tip (two small prongs)
      const forkAngle = 0.4;
      const forkLen   = 3;
      const perpX = -dir.y;  // perpendicular to movement
      const perpY =  dir.x;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(tipX + dir.x * forkLen + perpX * forkLen * 0.6, tipY + dir.y * forkLen + perpY * forkLen * 0.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(tipX + dir.x * forkLen - perpX * forkLen * 0.6, tipY + dir.y * forkLen - perpY * forkLen * 0.6);
      ctx.stroke();
    }

    ctx.restore();

    // Death animation — flash head red on game over
    if (GameState.isGameOver) {
      const alpha = Math.sin(Date.now() / 80) * 0.5 + 0.5;
      ctx.fillStyle = `rgba(239, 68, 68, ${alpha * 0.6})`;
      this.roundRect(ctx, x + padding, y + padding, cs - padding * 2, cs - padding * 2, radius);
      ctx.fill();
    }
  },

  // Draw in-canvas UI elements (level up message)
  drawHUDElements(ctx) {
    if (GameState.levelUpTimer > 0) {
      const alpha = Math.min(1, GameState.levelUpTimer / 20);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle   = CONFIG.COLOR.LEVEL_UP_TEXT;
      ctx.font        = '10px "Press Start 2P", monospace';
      ctx.textAlign   = 'center';
      ctx.fillText(
        `LEVEL ${GameState.level}!`,
        this.canvas.width / 2,
        this.canvas.height / 2
      );
      ctx.restore();
      GameState.levelUpTimer--;
    }
  },

  // Trigger a CSS animation on the HUD score display
  animateScore() {
    const el = document.getElementById('hud-score');
    el.classList.remove('score-pop');
    // Force reflow so animation restarts
    void el.offsetWidth;
    el.classList.add('score-pop');
  },

  // Utility: draw a rounded rectangle path
  roundRect(ctx, x, y, width, height, radius) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.arcTo(x + width, y, x + width, y + radius, radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.arcTo(x + width, y + height, x + width - radius, y + height, radius);
    ctx.lineTo(x + radius, y + height);
    ctx.arcTo(x, y + height, x, y + height - radius, radius);
    ctx.lineTo(x, y + radius);
    ctx.arcTo(x, y, x + radius, y, radius);
    ctx.closePath();
  }
};

/* ==============================================
   SECTION 7: GAME LOOP
   requestAnimationFrame + tick-rate control
   
   The loop renders at ~60fps but only advances
   game logic when enough time has passed
   (determined by tickInterval = current speed)
============================================== */
const GameLoop = {
  rafId:       null,   // requestAnimationFrame ID
  lastTickTime: 0,     // timestamp of last game logic tick

  start() {
    this.lastTickTime = performance.now();
    this.rafId = requestAnimationFrame(this.frame.bind(this));
  },

  stop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  },

  // Called every animation frame (~60fps)
  frame(timestamp) {
    if (!GameState.isRunning && !GameState.isGameOver) {
      return;
    }

    // Always render (smooth animation for tongue, berry pulse, etc.)
    Renderer.draw(timestamp);

    // Only advance logic on game tick (speed-controlled)
    if (!GameState.isPaused && GameState.isRunning) {
      const elapsed = timestamp - this.lastTickTime;
      if (elapsed >= GameState.tickInterval) {
        this.lastTickTime = timestamp;
        GameLogic.tick();

        // Update HUD score and level each tick
        UIManager.updateHUD();
      }
    }

    // Keep the loop going
    this.rafId = requestAnimationFrame(this.frame.bind(this));
  },

  togglePause() {
    GameState.isPaused = !GameState.isPaused;
    const overlay = document.getElementById('overlay-pause');
    if (GameState.isPaused) {
      overlay.classList.remove('hidden');
      SoundManager.play('pause');
    } else {
      overlay.classList.add('hidden');
    }
  }
};

/* ==============================================
   SECTION 8: UI MANAGER
   Bridges game state to DOM elements
============================================== */
const UIManager = {

  // Update the HUD score/level display
  updateHUD() {
    document.getElementById('hud-score').textContent = GameState.score;
    document.getElementById('hud-level').textContent  = GameState.level;
  },

  // Show the game over screen with final stats
  showGameOver() {
    document.getElementById('final-score').textContent    = GameState.score;
    document.getElementById('final-highscore').textContent = GameState.highScore;
    document.getElementById('final-level').textContent    = GameState.level;
    document.getElementById('final-berries').textContent  = GameState.berriesEaten;
    ScreenManager.show('gameover');
  }
};

/* ==============================================
   SECTION 9: SOUND MANAGER
   Placeholder sound system — uses Web Audio API
   for simple beep tones (no external files needed)
   
   Extend this later with real sound files.
============================================== */
const SoundManager = {
  ctx: null,
  enabled: true,

  init() {
    // AudioContext created lazily on first interaction
    // (browsers block audio before user gesture)
  },

  // Create or resume AudioContext
  getCtx() {
    if (!this.ctx) {
      try {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      } catch (e) {
        this.enabled = false;
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    return this.ctx;
  },

  // Play a short synthesized tone
  playTone(frequency, duration, type = 'square', volume = 0.1) {
    if (!this.enabled) {
      return;
    }
    const ctx = this.getCtx();
    if (!ctx) {
      return;
    }

    const oscillator = ctx.createOscillator();
    const gainNode   = ctx.createGain();

    oscillator.connect(gainNode);
    gainNode.connect(ctx.destination);

    oscillator.type      = type;
    oscillator.frequency.setValueAtTime(frequency, ctx.currentTime);
    gainNode.gain.setValueAtTime(volume, ctx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);

    oscillator.start(ctx.currentTime);
    oscillator.stop(ctx.currentTime + duration);
  },

  // Named sound effects
  play(soundName) {
    switch (soundName) {
      case 'eat':
        // Happy rising tone — berry collected
        this.playTone(440, 0.05);
        setTimeout(() => this.playTone(660, 0.05), 60);
        break;

      case 'levelup':
        // Ascending arpeggio — level up fanfare
        this.playTone(440, 0.08);
        setTimeout(() => this.playTone(554, 0.08), 80);
        setTimeout(() => this.playTone(659, 0.08), 160);
        setTimeout(() => this.playTone(880, 0.15), 240);
        break;

      case 'death':
        // Descending sad tone — fainted
        this.playTone(330, 0.1, 'sawtooth');
        setTimeout(() => this.playTone(220, 0.1, 'sawtooth'), 120);
        setTimeout(() => this.playTone(110, 0.2, 'sawtooth'), 240);
        break;

      case 'pause':
        this.playTone(300, 0.05, 'sine', 0.05);
        break;

      default:
        break;
    }
  }
};

/* ==============================================
   SECTION 10: DIFFICULTY SELECTOR
   Handles the difficulty button UI on main menu
============================================== */
const DifficultySelector = {
  selectedSpeed: CONFIG.SPEED_NORMAL,

  init() {
    const buttons = document.querySelectorAll('.diff-btn');
    buttons.forEach(btn => {
      btn.addEventListener('click', () => {
        // Remove active class from all buttons
        buttons.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.selectedSpeed = parseInt(btn.dataset.speed, 10);
      });
    });
  },

  getSpeed() {
    return this.selectedSpeed;
  }
};

/* ==============================================
   SECTION 11: ENTRY POINTS
   Start / Stop / Retry game actions
============================================== */
function startGame() {
  const speed = DifficultySelector.getSpeed();
  GameState.reset(speed);
  GameState.isRunning = true;

  // Spawn the first berry
  GameLogic.spawnBerry();

  // Show the game screen
  ScreenManager.show('game');
  document.getElementById('overlay-pause').classList.add('hidden');
  UIManager.updateHUD();

  // Start the render + logic loop
  GameLoop.stop();  // stop any previous loop
  GameLoop.start();
}

function quitToMenu() {
  GameState.isRunning  = false;
  GameState.isPaused   = false;
  GameLoop.stop();
  ScreenManager.show('menu');
}

/* ==============================================
   SECTION 12: INITIALIZATION
   Wire up all buttons and start the app
============================================== */
function init() {
  // Initialize sub-systems
  ScreenManager.init();
  InputHandler.init();
  Renderer.init();
  SoundManager.init();
  DifficultySelector.init();

  // --- Main Menu Buttons ---
  document.getElementById('btn-start').addEventListener('click', () => {
    SoundManager.play('eat');
    startGame();
  });

  // --- Pause Screen Buttons ---
  document.getElementById('btn-resume').addEventListener('click', () => {
    GameLoop.togglePause();
  });

  document.getElementById('btn-quit-pause').addEventListener('click', () => {
    quitToMenu();
  });

  // --- Game Over Buttons ---
  document.getElementById('btn-retry').addEventListener('click', () => {
    startGame();
  });

  document.getElementById('btn-menu').addEventListener('click', () => {
    quitToMenu();
  });

  // Show the main menu to start
  ScreenManager.show('menu');
}

// Wait for DOM to be ready, then initialize
document.addEventListener('DOMContentLoaded', init);
