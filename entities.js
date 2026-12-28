console.log("streetbound-entities-visual-upgrade");
// ============================================================================
// CHARACTER ART HELPERS (drawing only: no state the game logic reads)
// Every sbAdd* appends one clockwise sub-path, so a whole silhouette can be
// filled once as a union (used for the daytime shadow darkening).
// ============================================================================
const SB_TAU = Math.PI * 2;

function sbAddCircle(ctx, x, y, r) {
  ctx.moveTo(x + r, y);
  ctx.arc(x, y, r, 0, SB_TAU);
}
function sbAddOval(ctx, x, y, rx, ry, rot = 0) {
  ctx.moveTo(x + Math.cos(rot) * rx, y + Math.sin(rot) * rx);
  ctx.ellipse(x, y, rx, ry, rot, 0, SB_TAU);
}
function sbAddCapsule(ctx, x0, y0, x1, y1, r) {
  const a = Math.atan2(y1 - y0, x1 - x0);
  ctx.moveTo(x0 + Math.cos(a + Math.PI / 2) * r, y0 + Math.sin(a + Math.PI / 2) * r);
  ctx.arc(x0, y0, r, a + Math.PI / 2, a + Math.PI * 1.5);
  ctx.arc(x1, y1, r, a - Math.PI / 2, a + Math.PI / 2);
  ctx.closePath();
}
// Shoulders seen from above: broad at the sides, a little flatter at the back.
function sbAddTorso(ctx, s) {
  const a = s * 0.39, f = s * 0.29, b = s * 0.30;
  ctx.moveTo(-a, 0);
  ctx.bezierCurveTo(-a, -f, -s * 0.16, -s * 0.19, 0, -s * 0.19);
  ctx.bezierCurveTo(s * 0.16, -s * 0.19, a, -f, a, 0);
  ctx.bezierCurveTo(a, b, -a, b, -a, 0);
  ctx.closePath();
}
function sbFill(ctx, style, build) {
  ctx.fillStyle = style;
  ctx.beginPath();
  build();
  ctx.fill();
}

const SB_TROUSERS = ["#2c3a55", "#3a3a40", "#5b4a39", "#1f2a36", "#4d5966", "#6b6252"];
const SB_SHOES = ["#1c1c1e", "#3b2a1e", "#e8e6e1", "#4a4d52"];
const SB_BAGS = ["#37474f", "#6d4c41", "#2e5339", "#7a2e2e"];

// Cosmetic variation, chosen once per character.
function sbLook(p) {
  if (p._sbLook) return p._sbLook;
  const fixed = p.isPolice || p.formalWear || p instanceof Player;
  const pick = (n) => Math.floor(Math.random() * n);
  return (p._sbLook = {
    trousers: p.isPolice ? "#14213a" : p instanceof Player ? "#2c3a55" : p.formalWear ? "#202228" : SB_TROUSERS[pick(SB_TROUSERS.length)],
    shoes: fixed ? "#1c1c1e" : SB_SHOES[pick(SB_SHOES.length)],
    hair: fixed ? 0 : pick(5),            // 0 short, 1 long, 2 cap, 3 buzz, 4 bun
    top: fixed ? 0 : pick(4),             // 0 tee, 1 open jacket, 2 striped, 3 hoodie
    bag: !fixed && Math.random() < 0.18 ? SB_BAGS[pick(SB_BAGS.length)] : null,
    cap: SB_BAGS[pick(SB_BAGS.length)],
  });
}

// 0 = standing, 1 = walking. Measured from the drawn position only.
function sbGait(p) {
  let g = p._sbGait;
  if (!g) g = p._sbGait = { x: p.x, y: p.y, m: 0 };
  const moving = Math.abs(p.x - g.x) + Math.abs(p.y - g.y) > 0.04 ? 1 : 0;
  g.m += (moving - g.m) * 0.25;
  g.x = p.x;
  g.y = p.y;
  return g.m;
}

// --- 1. ENHANCE PEDESTRIAN BASE CLASS WITH SPEECH BUBBLES ---
class Pedestrian {
  constructor(x, y, size, shirtColor, hairColor, skinColor) {
    this.x = x;
    this.y = y;
    this.size = size || 20;
    this.angle = 0;
    this.speed = 0;
    this.shirtColor = shirtColor;
    this.hairColor = hairColor;
    this.skinColor = skinColor;
    this.walkTimer = Math.random() * 100;

    // Speech Bubble Properties
    this.speechText = null;
    this.speechTimer = 0;
  }

  say(text, duration = 120) {
    this.speechText = text;
    this.speechTimer = duration;
  }

  updateSpeech(dt) {
    if (this.speechTimer > 0) {
      this.speechTimer -= dt;
      if (this.speechTimer <= 0) {
        this.speechText = null;
      }
    }
  }

  drawSpeechBubble(ctx) {
    if (!this.speechText) return;

    ctx.save();

    // Counter-rotate by both NPC angle and camera angle to keep bubble upright and parallel to the screen
    let cameraAngle = (typeof camera !== "undefined" && camera.angle) ? camera.angle : 0;
    let bubbleAngle = -this.angle + cameraAngle;

    ctx.rotate(bubbleAngle);

    // draw bubble...
    ctx.font = "bold 11px Arial";
    const padding = 6;
    const textWidth = ctx.measureText(this.speechText).width;
    const bubbleWidth = textWidth + padding * 2;
    const bubbleHeight = 18;
    const bx = -bubbleWidth / 2;
    const by = -this.size - 18;

    // Speech Bubble Body
    ctx.fillStyle = "rgba(255, 255, 255, 0.95)";
    ctx.strokeStyle = "#222222";
    ctx.lineWidth = 1.5;

    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(bx, by, bubbleWidth, bubbleHeight, 5);
    } else {
      ctx.rect(bx, by, bubbleWidth, bubbleHeight);
    }
    ctx.fill();
    ctx.stroke();

    // Triangle Tail
    ctx.beginPath();
    ctx.moveTo(-3, by + bubbleHeight);
    ctx.lineTo(3, by + bubbleHeight);
    ctx.lineTo(0, by + bubbleHeight + 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Bubble Text
    ctx.fillStyle = "#111111";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(this.speechText, 0, by + bubbleHeight / 2);

    ctx.restore();
  }

  // Lying-flat pose shared by injured NPCs and (story intro) the Player.
  // Draws around the current origin; callers translate to the body first.
  drawInjuredBody(ctx) {
    ctx.rotate(Math.PI / 2);

    const s = this.size;
    const look = sbLook(this);
    const headX = -s * 0.04;
    const headY = -s * 0.42;

    // [x0, y0, x1, y1, radius] in units of s
    const legs = [
      [-0.12, 0.25, -0.22, 0.50, 0.085], [-0.22, 0.50, -0.18, 0.70, 0.07],
      [0.12, 0.25, 0.16, 0.52, 0.085], [0.16, 0.52, 0.22, 0.73, 0.07],
    ];
    const upperArms = [[-0.22, -0.18, -0.38, -0.28, 0.075], [0.22, -0.18, 0.35, -0.05, 0.075]];
    const foreArms = [[-0.38, -0.28, -0.42, -0.42, 0.06], [0.35, -0.05, 0.32, 0.18, 0.06]];
    const caps = (list) => list.forEach((c) => sbAddCapsule(ctx, c[0] * s, c[1] * s, c[2] * s, c[3] * s, c[4] * s));
    const shoes = () => {
      sbAddOval(ctx, -s * 0.18, s * 0.75, s * 0.075, s * 0.11, 0.1);
      sbAddOval(ctx, s * 0.24, s * 0.78, s * 0.075, s * 0.11, -0.2);
    };
    const torso = () => sbAddOval(ctx, 0, 0, s * 0.26, s * 0.33);

    sbFill(ctx, look.trousers, () => caps(legs));
    sbFill(ctx, look.shoes, shoes);
    sbFill(ctx, this.shirtColor, () => caps(upperArms));
    sbFill(ctx, this.skinColor, () => caps(foreArms));
    sbFill(ctx, this.shirtColor, torso);
    ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Creases, waistband and collar
    ctx.strokeStyle = "rgba(0, 0, 0, 0.25)";
    ctx.beginPath();
    ctx.moveTo(-s * 0.19, s * 0.22);
    ctx.lineTo(s * 0.19, s * 0.22);
    ctx.moveTo(0, -s * 0.24);
    ctx.lineTo(s * 0.03, s * 0.20);
    ctx.moveTo(-s * 0.18, -s * 0.02);
    ctx.lineTo(-s * 0.07, s * 0.05);
    ctx.stroke();

    sbFill(ctx, this.skinColor, () => sbAddCircle(ctx, headX, headY, s * 0.17));
    sbFill(ctx, this.hairColor, () => {
      ctx.arc(headX, headY - s * 0.035, s * 0.165, Math.PI * 0.82, Math.PI * 2.18);
    });
    // Closed eyes
    ctx.strokeStyle = "rgba(40, 20, 10, 0.8)";
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(headX - s * 0.09, headY + s * 0.06);
    ctx.lineTo(headX - s * 0.04, headY + s * 0.075);
    ctx.moveTo(headX + s * 0.04, headY + s * 0.075);
    ctx.lineTo(headX + s * 0.09, headY + s * 0.06);
    ctx.stroke();

    // Daytime shadow lighting for the lying body (same shapes as above).
    if (window.ShadowLighting) {
      const sh = ShadowLighting.pedestrian(this, this.x, this.y);
      if (sh > 0.01) {
        sbFill(ctx, ShadowLighting.style(sh), () => {
          caps(legs); shoes(); caps(upperArms); caps(foreArms); torso();
          sbAddCircle(ctx, headX, headY, s * 0.17);
        });
      }
    }
  }

  drawBaseBody(ctx, swingOffset, isFiring = false, punchProgress = 0) {
    const s = this.size;
    const look = sbLook(this);
    const walk = sbGait(this);
    const swing = swingOffset * walk;

    // Optional scripted hand pose (police briefing officials). Positions are in
    // units of this.size; when unset the normal walking arms are used.
    const handPose = this.briefingPose;

    let leftArmX = -s * 0.42;
    let leftArmY = -s * 0.1 + swing;
    if (handPose && handPose.l) {
      leftArmX = handPose.l.x * s;
      leftArmY = handPose.l.y * s;
    }

    let rightArmX;
    let rightArmY;
    if (isFiring) {
      rightArmX = s * 0.28;
      rightArmY = -s * 0.48;
    } else if (punchProgress > 0) {
      // Punch animation: 0 = normal position, 1 = fully extended
      rightArmX = s * (0.42 - 0.14 * punchProgress);
      rightArmY = -s * 0.1 - s * 0.50 * punchProgress;
    } else {
      rightArmX = s * 0.42;
      rightArmY = -s * 0.1 - swing;
    }
    if (handPose && handPose.r) {
      rightArmX = handPose.r.x * s;
      rightArmY = handPose.r.y * s;
    }

    // Feet step opposite to the hand on the same side.
    const stride = Math.max(-s * 0.32, Math.min(s * 0.32, swing * 1.7));
    const footLX = -s * 0.15, footLY = -s * 0.05 - stride;
    const footRX = s * 0.15, footRY = -s * 0.05 + stride;
    const twist = (swing / s) * 0.45;     // shoulders counter-rotate a little

    // Shoulder points follow the twist
    const shX = Math.cos(twist) * s * 0.30, shY = Math.sin(twist) * s * 0.30;
    const elLX = (-shX + leftArmX) / 2 - s * 0.02, elLY = (-shY + leftArmY) / 2 + s * 0.02;
    const elRX = (shX + rightArmX) / 2 + s * 0.02, elRY = (shY + rightArmY) / 2 + s * 0.02;

    const legs = () => {
      sbAddCapsule(ctx, footLX, s * 0.02, footLX, footLY, s * 0.085);
      sbAddCapsule(ctx, footRX, s * 0.02, footRX, footRY, s * 0.085);
    };
    const shoes = () => {
      sbAddOval(ctx, footLX, footLY - s * 0.06, s * 0.085, s * 0.125);
      sbAddOval(ctx, footRX, footRY - s * 0.06, s * 0.085, s * 0.125);
    };
    const upperArms = () => {
      sbAddCapsule(ctx, -shX, -shY, elLX, elLY, s * 0.095);
      sbAddCapsule(ctx, shX, shY, elRX, elRY, s * 0.095);
    };
    const foreArms = () => {
      sbAddCapsule(ctx, elLX, elLY, leftArmX, leftArmY, s * 0.07);
      sbAddCapsule(ctx, elRX, elRY, rightArmX, rightArmY, s * 0.07);
    };
    const hands = () => {
      sbAddCircle(ctx, leftArmX, leftArmY, s * 0.1);
      sbAddCircle(ctx, rightArmX, rightArmY, s * 0.1);
    };
    const longSleeves = this.isPolice || this.formalWear || look.top === 1 || look.top === 3;

    // 1. Legs and shoes
    sbFill(ctx, look.trousers, legs);
    sbFill(ctx, look.shoes, shoes);

    // 2. Arms: sleeve, forearm, hand
    sbFill(ctx, longSleeves ? this.shirtColor : this.skinColor, foreArms);
    sbFill(ctx, this.shirtColor, upperArms);
    sbFill(ctx, "rgba(0, 0, 0, 0.16)", upperArms);
    sbFill(ctx, this.skinColor, hands);

    // 3. Torso
    ctx.save();
    ctx.rotate(twist);
    sbFill(ctx, this.shirtColor, () => sbAddTorso(ctx, s));
    ctx.strokeStyle = "rgba(0, 0, 0, 0.5)";
    ctx.lineWidth = 0.8;
    ctx.stroke();
    // Light across the shoulders, darker back
    sbFill(ctx, "rgba(255, 255, 255, 0.16)", () => {
      sbAddOval(ctx, -s * 0.23, -s * 0.03, s * 0.09, s * 0.065, -0.3);
      sbAddOval(ctx, s * 0.23, -s * 0.03, s * 0.09, s * 0.065, 0.3);
    });
    sbFill(ctx, "rgba(0, 0, 0, 0.14)", () => sbAddOval(ctx, 0, s * 0.13, s * 0.24, s * 0.07));

    if (this.isPolice) {
      // Epaulettes, radio and belt
      ctx.fillStyle = "#d9b44a";
      ctx.fillRect(-s * 0.34, -s * 0.03, s * 0.1, s * 0.06);
      ctx.fillRect(s * 0.24, -s * 0.03, s * 0.1, s * 0.06);
      ctx.fillStyle = "#05070c";
      ctx.fillRect(-s * 0.20, -s * 0.15, s * 0.08, s * 0.08);
      ctx.fillRect(-s * 0.24, s * 0.15, s * 0.48, s * 0.055);
    } else if (!this.formalWear) {
      if (look.top === 1) {               // open jacket over a light shirt
        ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
        ctx.fillRect(-s * 0.055, -s * 0.19, s * 0.11, s * 0.40);
      } else if (look.top === 2) {        // shoulder stripes
        ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
        ctx.lineWidth = s * 0.045;
        ctx.beginPath();
        ctx.moveTo(-s * 0.29, -s * 0.09);
        ctx.lineTo(-s * 0.29, s * 0.14);
        ctx.moveTo(s * 0.29, -s * 0.09);
        ctx.lineTo(s * 0.29, s * 0.14);
        ctx.stroke();
      } else if (look.top === 3) {        // hood lying on the back
        sbFill(ctx, "rgba(0, 0, 0, 0.28)", () => sbAddOval(ctx, 0, s * 0.17, s * 0.15, s * 0.09));
      }
      if (look.bag) {
        sbFill(ctx, look.bag, () => sbAddOval(ctx, 0, s * 0.22, s * 0.17, s * 0.11));
        ctx.strokeStyle = look.bag;
        ctx.lineWidth = s * 0.06;
        ctx.beginPath();
        ctx.moveTo(-s * 0.2, -s * 0.13);
        ctx.lineTo(-s * 0.13, s * 0.18);
        ctx.moveTo(s * 0.2, -s * 0.13);
        ctx.lineTo(s * 0.13, s * 0.18);
        ctx.stroke();
      }
    }

    // Formal wear (police briefing officials): jacket piping, white shirt
    // collar behind the neck, lapels and a pocket square in an accent colour.
    if (this.formalWear) {
      // Lapels
      ctx.fillStyle = "rgba(0, 0, 0, 0.32)";
      ctx.beginPath();
      ctx.moveTo(-s * 0.30, -s * 0.02);
      ctx.lineTo(-s * 0.14, s * 0.04);
      ctx.lineTo(-s * 0.22, s * 0.18);
      ctx.closePath();
      ctx.moveTo(s * 0.30, -s * 0.02);
      ctx.lineTo(s * 0.22, s * 0.18);
      ctx.lineTo(s * 0.14, s * 0.04);
      ctx.closePath();
      ctx.fill();

      // White shirt collar visible behind the neck
      ctx.strokeStyle = "#f2f2ef";
      ctx.lineWidth = Math.max(1.5, s * 0.06);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.23, Math.PI * 0.18, Math.PI * 0.82);
      ctx.stroke();

      // Pocket square
      ctx.fillStyle = this.formalWear.accent || "#d6ad55";
      ctx.fillRect(s * 0.21, -s * 0.10, s * 0.08, s * 0.08);
    }
    ctx.restore();

    // 4. Head (scripted head turn rotates the whole head)
    const headTurn = this.briefingHeadTurn || 0;
    if (headTurn) {
      ctx.save();
      ctx.rotate(headTurn);
    }
    const r = s * 0.19;
    if (look.hair === 1 && !this.isPolice) {
      sbFill(ctx, this.hairColor, () => sbAddOval(ctx, 0, s * 0.10, s * 0.20, s * 0.20));
    }
    sbFill(ctx, this.skinColor, () => {
      sbAddOval(ctx, -r, s * 0.02, s * 0.03, s * 0.045);    // ears
      sbAddOval(ctx, r, s * 0.02, s * 0.03, s * 0.045);
      sbAddCircle(ctx, 0, -s * 0.185, s * 0.035);         // nose tip
      sbAddCircle(ctx, 0, 0, r);
    });

    if (this.isPolice) {
      sbFill(ctx, "#05070d", () => sbAddOval(ctx, 0, -s * 0.15, s * 0.14, s * 0.085));   // peak
      sbFill(ctx, "#132a52", () => sbAddCircle(ctx, 0, s * 0.025, s * 0.19));            // crown
      ctx.strokeStyle = "#05070d";
      ctx.lineWidth = s * 0.05;
      ctx.stroke();
      sbFill(ctx, "#e5c25a", () => sbAddCircle(ctx, 0, -s * 0.10, s * 0.045));           // badge
    } else if (look.hair === 2) {
      sbFill(ctx, look.cap, () => sbAddOval(ctx, 0, -s * 0.13, s * 0.13, s * 0.065));   // bill
      sbFill(ctx, look.cap, () => sbAddCircle(ctx, 0, s * 0.035, s * 0.175));
      sbFill(ctx, "rgba(255, 255, 255, 0.25)", () => sbAddCircle(ctx, 0, s * 0.01, s * 0.04));
    } else {
      // Hair sits back from the face so the forehead shows the facing.
      sbFill(ctx, this.hairColor, () => {
        if (look.hair === 3) {
          ctx.globalAlpha *= 0.75;
          sbAddCircle(ctx, 0, s * 0.025, s * 0.165);
        } else {
          sbAddOval(ctx, 0, s * 0.03, s * 0.18, s * 0.165);
          if (look.hair === 4) sbAddCircle(ctx, 0, s * 0.21, s * 0.075);
        }
      });
      if (look.hair === 3) ctx.globalAlpha /= 0.75;
      // Strand highlights
      ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.arc(0, s * 0.04, s * 0.12, Math.PI * 1.1, Math.PI * 1.55);
      ctx.stroke();
    }
    if (headTurn) ctx.restore();

    // 5. Daytime shadow lighting: darken exactly the shapes drawn above.
    // The Player is anchored at (x + size/2, y + size/2); NPCs and drivers at (x, y).
    if (window.ShadowLighting) {
      const half = (this instanceof Player) ? this.size / 2 : 0;
      const sh = ShadowLighting.pedestrian(this, this.x + half, this.y + half);
      if (sh > 0.01) {
        sbFill(ctx, ShadowLighting.style(sh), () => {
          legs(); shoes(); foreArms(); upperArms(); hands();
          sbAddTorso(ctx, s);
          sbAddCircle(ctx, 0, 0, s * 0.19);
          sbAddCircle(ctx, 0, -s * 0.185, s * 0.035);
        });
      }
    }
  }
}

class Player extends Pedestrian {
  constructor(x, y) {
    super(x, y, 20, "#e67e22", "#2d3436", "#ffdbac");
    this.maxSpeed = 3;
    this.punchTimer = 0;
this.punchCooldown = 0;
    // --- POLICE WANTED STATE ---
    let savedWanted = localStorage.getItem("gma_player_wanted");
    this.wanted = savedWanted === "true";
    this.beingChased = false;
    // General passenger state: true when an AI controls the vehicle carrying
    // the player. This is intentionally independent from police arrest state.
    this.ispassenger = false;

    // --- LOAD SAVED DATA ---
    let savedMoney = localStorage.getItem("gma_player_money");
    this.money = savedMoney !== null ? parseInt(savedMoney) : 200; 

    let savedHunger = localStorage.getItem("gma_player_hunger");
    this.hunger = savedHunger !== null ? parseFloat(savedHunger) : 100.0;

    let savedHealth = localStorage.getItem("gma_player_health");
    this.health = savedHealth !== null ? parseFloat(savedHealth) : 100.0;
    this.maxHealth = 100.0;

    // --- INITIALIZE COMPLETED TAXI MISSIONS ---
    let savedTaxiMissions = localStorage.getItem("gma_taxi_missions_completed");
    this.taxiMissionsCompleted = savedTaxiMissions !== null ? parseInt(savedTaxiMissions) : 0;

    // --- HEALTH STATUS FLAGS ---
    this.isInvulnerable = false;
    this.invulnerabilityTimer = 0;

    // --- EVICTION FLAGS ---
    this.rentDebtActive = false;
    this.isEvicted = false;
  }

  // moveAngle (optional): direction of travel, independent of facing.
  // When given, facing (this.angle) is left alone. speedScale (optional)
  // scales walking speed (e.g. back-pedalling). Omitted = original behaviour.
  update(dt, isMoving, targetAngle, moveAngle, speedScale) {
        if (this.punchTimer > 0) {
      this.punchTimer -= dt;
      if (this.punchTimer < 0) this.punchTimer = 0;
    }

    if (this.punchCooldown > 0) {
      this.punchCooldown -= dt;
      if (this.punchCooldown < 0) this.punchCooldown = 0;
    }
    this.speed = 0;
    // Trapped inside a wall: walk out to the nearest safe spot (important.js).
    if (isMoving && sbRecoverPlayerFromWall(this, dt)) return;
    const hasMoveAngle = typeof moveAngle === 'number';
    if (isMoving) {
      if (!hasMoveAngle) this.angle = targetAngle;

      let hungerModifier = 1.0;
      if (this.hunger <= 0) {
        hungerModifier = 0.4;
      } else if (this.hunger < 20) {
        hungerModifier = 0.4 + (this.hunger / 20) * 0.6;
      }

      this.speed = this.maxSpeed * hungerModifier * (speedScale || 1);   
      this.walkTimer += this.speed * dt * 0.12; 
    }

    const travelAngle = (isMoving && hasMoveAngle) ? moveAngle : this.angle;
    let nextX = this.x + Math.cos(travelAngle - Math.PI / 2) * (this.speed * dt);
    let nextY = this.y + Math.sin(travelAngle - Math.PI / 2) * (this.speed * dt);

    // Sub-stepped, footprint-checked, wall-sliding move (important.js).
    sbMovePlayerOnFoot(this, nextX - this.x, nextY - this.y);
  }

  draw(ctx, cameraAngle) {
    // Lying-down pose (story intro). Reuses the NPC injured-body drawing.
    if (this.isLyingDown) {
      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(-cameraAngle);
      this.drawInjuredBody(ctx);
      ctx.restore();

      if (this.speechText) {
        ctx.save();
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(this.angle - cameraAngle);
        this.drawSpeechBubble(ctx);
        ctx.restore();
      }
      return;
    }

    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(this.angle - cameraAngle); 

    // Blink effect when invulnerable
    if (this.isInvulnerable && Math.floor(Date.now() / 100) % 2 === 0) {
        ctx.globalAlpha = 0.4;
    }

    let swingOffset = Math.sin(this.walkTimer) * (this.size * 0.18);

let punchProgress = 0;

if (this.punchTimer > 0) {
    const punchDuration = 12;
    const elapsed = punchDuration - this.punchTimer;

    // Fast extension, slower return.
    if (elapsed < 4) {
        punchProgress = elapsed / 4;
    } else {
        punchProgress = Math.max(
            0,
            1 - ((elapsed - 4) / 8)
        );
    }
}

this.drawBaseBody(
    ctx,
    swingOffset,
    false,
    punchProgress
);

    this.drawSpeechBubble(ctx);

ctx.restore();
  }
}

// --- UPDATE NPC CLASS FOR OFF-ROAD RECOVERY ---
// ============================================================
// NPC REACTION A*
// Generic pedestrian combat / flee navigation.
// Uses the existing 32px world grid.
// ============================================================

const NPC_REACTION_GRID_SIZE = 32;
const NPC_FIGHT_DISTANCE = 285;
const NPC_FIGHT_ATTACK_DISTANCE = 30;
const NPC_FLEE_DISTANCE = 260;

function npcReactionWorldToGrid(x, y) {
    return {
        x: Math.floor(x / NPC_REACTION_GRID_SIZE),
        y: Math.floor(y / NPC_REACTION_GRID_SIZE)
    };
}

function npcReactionGridToWorld(x, y) {
    return {
        x: x * NPC_REACTION_GRID_SIZE +
            NPC_REACTION_GRID_SIZE * 0.5,
        y: y * NPC_REACTION_GRID_SIZE +
            NPC_REACTION_GRID_SIZE * 0.5
    };
}

function npcReactionIsWalkable(
    x,
    y,
    allowGrass
) {
    if (
        typeof isRoadblockBlocking === "function" &&
        isRoadblockBlocking(x, y)
    ) {
        return false;
    }

    if (allowGrass) {
        return (
            typeof isGrassOrRoad === "function" &&
            isGrassOrRoad(x, y)
        );
    }

    return (
        typeof isRoadColor === "function" &&
        isRoadColor(x, y)
    );
}

function findNPCReactionPath(
    startX,
    startY,
    targetX,
    targetY,
    allowGrass
) {
    if (
        typeof mapWidth === "undefined" ||
        typeof mapHeight === "undefined" ||
        mapWidth <= 0 ||
        mapHeight <= 0
    ) {
        return [];
    }

    const start = npcReactionWorldToGrid(
        startX,
        startY
    );

    const goal = npcReactionWorldToGrid(
        targetX,
        targetY
    );

    const gridWidth = Math.ceil(
        mapWidth / NPC_REACTION_GRID_SIZE
    );

    const gridHeight = Math.ceil(
        mapHeight / NPC_REACTION_GRID_SIZE
    );

    if (
        start.x < 0 ||
        start.y < 0 ||
        start.x >= gridWidth ||
        start.y >= gridHeight
    ) {
        return [];
    }

    // If the target itself is blocked, find the closest
    // walkable cell around it.
    let actualGoal = {
        x: goal.x,
        y: goal.y
    };

    if (
        actualGoal.x < 0 ||
        actualGoal.y < 0 ||
        actualGoal.x >= gridWidth ||
        actualGoal.y >= gridHeight ||
        !npcReactionIsWalkable(
            npcReactionGridToWorld(
                actualGoal.x,
                actualGoal.y
            ).x,
            npcReactionGridToWorld(
                actualGoal.x,
                actualGoal.y
            ).y,
            allowGrass
        )
    ) {
        let foundGoal = null;

        for (let radius = 1; radius <= 6; radius++) {
            for (let dy = -radius; dy <= radius; dy++) {
                for (let dx = -radius; dx <= radius; dx++) {
                    if (
                        Math.abs(dx) !== radius &&
                        Math.abs(dy) !== radius
                    ) {
                        continue;
                    }

                    const gx = goal.x + dx;
                    const gy = goal.y + dy;

                    if (
                        gx < 0 ||
                        gy < 0 ||
                        gx >= gridWidth ||
                        gy >= gridHeight
                    ) {
                        continue;
                    }

                    const world =
                        npcReactionGridToWorld(gx, gy);

                    if (
                        npcReactionIsWalkable(
                            world.x,
                            world.y,
                            allowGrass
                        )
                    ) {
                        foundGoal = {
                            x: gx,
                            y: gy
                        };
                        break;
                    }
                }

                if (foundGoal) break;
            }

            if (foundGoal) break;
        }

        if (!foundGoal) return [];

        actualGoal = foundGoal;
    }

    const startWorld =
        npcReactionGridToWorld(start.x, start.y);

    if (
        !npcReactionIsWalkable(
            startWorld.x,
            startWorld.y,
            allowGrass
        )
    ) {
        // Find a nearby valid starting cell.
        let foundStart = null;

        for (let radius = 1; radius <= 4; radius++) {
            for (let dy = -radius; dy <= radius; dy++) {
                for (let dx = -radius; dx <= radius; dx++) {
                    const gx = start.x + dx;
                    const gy = start.y + dy;

                    if (
                        gx < 0 ||
                        gy < 0 ||
                        gx >= gridWidth ||
                        gy >= gridHeight
                    ) {
                        continue;
                    }

                    const world =
                        npcReactionGridToWorld(gx, gy);

                    if (
                        npcReactionIsWalkable(
                            world.x,
                            world.y,
                            allowGrass
                        )
                    ) {
                        foundStart = {
                            x: gx,
                            y: gy
                        };
                        break;
                    }
                }

                if (foundStart) break;
            }

            if (foundStart) break;
        }

        if (!foundStart) return [];

        start.x = foundStart.x;
        start.y = foundStart.y;
    }

    const key = (x, y) => `${x},${y}`;

    const open = [];
    const openKeys = new Set();
    const closed = new Set();
    const cameFrom = new Map();
    const gScore = new Map();

    const heuristic = (x, y) => {
        return Math.hypot(
            actualGoal.x - x,
            actualGoal.y - y
        );
    };

    const startKey = key(start.x, start.y);

    open.push({
        x: start.x,
        y: start.y,
        g: 0,
        f: heuristic(start.x, start.y)
    });

    openKeys.add(startKey);
    gScore.set(startKey, 0);

    // Eight-direction A*.
    const directions = [
        { x: 1, y: 0, cost: 1 },
        { x: -1, y: 0, cost: 1 },
        { x: 0, y: 1, cost: 1 },
        { x: 0, y: -1, cost: 1 },
        { x: 1, y: 1, cost: 1.414 },
        { x: -1, y: 1, cost: 1.414 },
        { x: 1, y: -1, cost: 1.414 },
        { x: -1, y: -1, cost: 1.414 }
    ];

    let iterations = 0;
    const maxIterations = 5000;

    while (
        open.length > 0 &&
        iterations < maxIterations
    ) {
        iterations++;

        // Lowest F score.
        let bestIndex = 0;

        for (let i = 1; i < open.length; i++) {
            if (
                open[i].f <
                open[bestIndex].f
            ) {
                bestIndex = i;
            }
        }

        const current =
            open.splice(bestIndex, 1)[0];

        const currentKey =
            key(current.x, current.y);

        openKeys.delete(currentKey);

        if (
            current.x === actualGoal.x &&
            current.y === actualGoal.y
        ) {
            const path = [];
            let traceKey = currentKey;

            while (traceKey) {
                const parts =
                    traceKey.split(",");

                const px =
                    Number(parts[0]);

                const py =
                    Number(parts[1]);

                const world =
                    npcReactionGridToWorld(
                        px,
                        py
                    );

                path.push(world);

                traceKey =
                    cameFrom.get(traceKey);
            }

            path.reverse();

            // Do not make the NPC walk to its own
            // current cell as its first waypoint.
            if (path.length > 1) {
                path.shift();
            }

            return path;
        }

        closed.add(currentKey);

        for (
            let i = 0;
            i < directions.length;
            i++
        ) {
            const dir = directions[i];

            const nx =
                current.x + dir.x;

            const ny =
                current.y + dir.y;

            if (
                nx < 0 ||
                ny < 0 ||
                nx >= gridWidth ||
                ny >= gridHeight
            ) {
                continue;
            }

            const neighborWorld =
                npcReactionGridToWorld(
                    nx,
                    ny
                );

            if (
                !npcReactionIsWalkable(
                    neighborWorld.x,
                    neighborWorld.y,
                    allowGrass
                )
            ) {
                continue;
            }

            // Prevent diagonal corner cutting.
            if (
                Math.abs(dir.x) === 1 &&
                Math.abs(dir.y) === 1
            ) {
                const sideA =
                    npcReactionGridToWorld(
                        current.x + dir.x,
                        current.y
                    );

                const sideB =
                    npcReactionGridToWorld(
                        current.x,
                        current.y + dir.y
                    );

                if (
                    !npcReactionIsWalkable(
                        sideA.x,
                        sideA.y,
                        allowGrass
                    ) ||
                    !npcReactionIsWalkable(
                        sideB.x,
                        sideB.y,
                        allowGrass
                    )
                ) {
                    continue;
                }
            }

            const neighborKey =
                key(nx, ny);

            if (closed.has(neighborKey)) {
                continue;
            }

            const tentativeG =
                current.g + dir.cost;

            const oldG =
                gScore.has(neighborKey)
                    ? gScore.get(neighborKey)
                    : Infinity;

            if (tentativeG >= oldG) {
                continue;
            }

            cameFrom.set(
                neighborKey,
                currentKey
            );

            gScore.set(
                neighborKey,
                tentativeG
            );

            const f =
                tentativeG +
                heuristic(nx, ny);

            if (
                !openKeys.has(neighborKey)
            ) {
                open.push({
                    x: nx,
                    y: ny,
                    g: tentativeG,
                    f
                });

                openKeys.add(neighborKey);
            }
        }
    }

    return [];
}
// ============================================================
// NPC STUCK / SPINNING FIX - helpers
// A "healthy" road point is a ROAD pixel with road all around it.
// The collision map has thousands of tiny isolated ROAD slivers
// (white lot outlines, repaired specks, tree/building edges).
// An NPC that ends up on one of those has no valid heading left.
// ============================================================
function npcIsHealthyRoad(x, y, radius = 12) {
    if (typeof isRoadColor !== "function") return false;
    if (!isRoadColor(x, y)) return false;

    for (let k = 0; k < 8; k++) {
        const a = k * (Math.PI / 4);
        if (!isRoadColor(x + Math.cos(a) * radius, y + Math.sin(a) * radius)) {
            return false;
        }
    }
    return true;
}

// Spiral outward (pixel space) for the nearest healthy road point.
function npcFindHealthyRoadNear(x, y, maxRadius = 640) {
    for (let r = 16; r <= maxRadius; r += 16) {
        const steps = Math.max(8, Math.floor((r * Math.PI * 2) / 16));
        const offset = Math.random() * Math.PI * 2;
        for (let i = 0; i < steps; i++) {
            const a = offset + (i / steps) * Math.PI * 2;
            const px = x + Math.cos(a) * r;
            const py = y + Math.sin(a) * r;
            if (npcIsHealthyRoad(px, py, 12)) return { x: px, y: py };
        }
    }
    return null;
}

class NPC extends Pedestrian {
  constructor(id, x, y, shirt, hair, skin, isPolice = false) {
    let shirtColor = isPolice ? "#0b1d3a" : shirt;
    super(x, y, 20, shirtColor, hair, skin);
    this.id = id;
    this.angle = Math.random() * Math.PI * 2;
    this.speed = 0.3 + Math.random() * 0.4;
    this.changeDirTimer = Math.random() * 120;
    this.isPassenger = false;
    this.isPolice = isPolice;
    // Hit & run injury state
this.isInjured = false;
        this.punchCount = 0;
    this.punchesToInjure = 2 + Math.floor(Math.random() * 4);

    // Conversation & Reaction properties
    this.inConversation = false;
    this.conversationCooldown = Math.random() * 200;
    this.fleeTimer = 0;
this.fleeAngle = 0;

// ============================================================
// GENERIC NPC COMBAT REACTION
// Police are excluded completely.
// ============================================================
this.canFightBack =
    !this.isPolice &&
    Math.random() < 0.25;

this.isFightingBack = false;
this.fightTimer = 0;
this.fightPath = [];
this.fightPathIndex = 0;
this.fightRepathTimer = 0;

this.punchTimer = 0;
this.attackCooldown = 0;

// Flee A* state.
// Used for both explosions and player punches.
this.fleePath = [];
this.fleePathIndex = 0;
this.fleePathRepathTimer = 0;

// Off-road recovery pathfinding properties
this.recoveryPath = null;
this.recoveryPathIndex = 0;

// Stuck / spinning fix state
this.roadTrapped = false;      // standing on a ROAD sliver with no way out
this.recoveryStallTimer = 0;
this.recoveryStalls = 0;
this.recoveryLastX = 0;
this.recoveryLastY = 0;
this.wanderCheckTimer = 0;
this.wanderCheckX = 0;
this.wanderCheckY = 0;
this.wanderBlockedTimer = 0;
  }
update(dt) {
if (this.isPassenger && !this.isTaxiWaiting) return;
    // ------------------------------------------------------------
    // Injured pedestrians stay exactly where they were hit.
    // ------------------------------------------------------------
    if (this.isInjured) {
        this.speed = 0;
        this.isFightingBack = false;
        this.fightTimer = 0;
        this.fleeTimer = 0;
        this.punchTimer = 0;
        this.attackCooldown = 0;

        this.speechText = null;
        this.speechTimer = 0;
        this.inConversation = false;
        return;
    }
    // Taxi customer waits completely still.
// Injury handling above must run first so injured customers
// behave like ordinary injured pedestrians.
if (this.isTaxiWaiting) {
    this.speed = 0;
    this.inConversation = false;
    this.speechText = null;
    this.speechTimer = 0;
    this.isFightingBack = false;
    this.fightTimer = 0;
    this.fleeTimer = 0;
    this.punchTimer = 0;
    this.attackCooldown = 0;
    return;
}

    // ------------------------------------------------------------
    // POLICE EXCLUSION
    // Never allow the generic civilian combat system to
    // interfere with police AI.
    // ------------------------------------------------------------
    if (this.isPolice) {
        if (
            this.policeState &&
            this.policeState !== "PATROL"
        ) {
            this.updateSpeech(dt);
            return;
        }
    }

    this.updateSpeech(dt);

    if (this.conversationCooldown > 0) {
        this.conversationCooldown -= dt;
    }

    if (this.punchTimer > 0) {
        this.punchTimer -= dt;

        if (this.punchTimer < 0) {
            this.punchTimer = 0;
        }
    }

    if (this.attackCooldown > 0) {
        this.attackCooldown -= dt;

        if (this.attackCooldown < 0) {
            this.attackCooldown = 0;
        }
    }

    // ============================================================
    // FIGHT BACK
    // Chase player up to 285 px.
    // Road + grass are allowed.
    // ============================================================
    if (
        this.isFightingBack &&
        !this.isPolice &&
        !this.isInjured
    ) {
        this.fightTimer -= dt;

        if (!player) {
            this.isFightingBack = false;
            this.fightPath = [];
            this.fightPathIndex = 0;
            return;
        }

        const targetX = player.x;
        const targetY = player.y;

        const dx = targetX - this.x;
        const dy = targetY - this.y;
        const distance = Math.hypot(dx, dy);

        // If the player gets too far away, the NPC gives up.
        if (
            distance > NPC_FIGHT_DISTANCE ||
            this.fightTimer <= 0
        ) {
            this.isFightingBack = false;
            this.fightTimer = 0;
            this.fightPath = [];
            this.fightPathIndex = 0;
            this.fightRepathTimer = 0;
            this.conversationCooldown = 180;
            this.changeDirTimer = 90;
            return;
        }

        // --------------------------------------------------------
        // If the player is still in a car and the NPC gets close
        // enough, eject the player.
        // --------------------------------------------------------
        if (
            playerCar &&
            Math.hypot(
                playerCar.x - this.x,
                playerCar.y - this.y
            ) <= 42
        ) {
            const car = playerCar;

            if (car.humAudio) {
                car.humAudio.pause();
                car.humAudio = null;
            }

            car.speed = 0;
            car.isParked = true;
            car.hasDriver = false;
            car.recentlyJackedTimer = 90;

            const sideAngle =
                car.angle - Math.PI / 2;

            const ejectX =
                car.x +
                Math.cos(sideAngle) * 35;

            const ejectY =
                car.y +
                Math.sin(sideAngle) * 35;

            if (
                typeof isWalkableColor === "function" &&
                isWalkableColor(
                    ejectX,
                    ejectY,
                    player.size
                )
            ) {
                player.x = ejectX;
                player.y = ejectY;
            } else {
                // Was an unchecked car.x + 30 (could land inside a wall).
                const safeSpot = sbFindSafePlayerPosition(ejectX, ejectY, {
                    anchorX: car.x, anchorY: car.y
                });
                player.x = safeSpot.x;
                player.y = safeSpot.y;
            }

            player.angle = car.angle;

            playerCar = null;

            const exitButton =
                typeof exitBtn !== "undefined"
                    ? exitBtn
                    : null;

            if (exitButton) {
                exitButton.style.display = "none";
            }

            this.fightPath = [];
            this.fightPathIndex = 0;
            this.fightRepathTimer = 0;
        }

        // --------------------------------------------------------
        // Recalculate A* periodically because the player moves.
        // --------------------------------------------------------
        this.fightRepathTimer -= dt;

        if (
            this.fightRepathTimer <= 0 ||
            !this.fightPath ||
            this.fightPathIndex >=
                this.fightPath.length
        ) {
            this.fightPath =
                findNPCReactionPath(
                    this.x,
                    this.y,
                    targetX,
                    targetY,
                    true
                );

            this.fightPathIndex = 0;

            // Repath roughly twice per second.
            this.fightRepathTimer = 30;
        }

        // --------------------------------------------------------
        // Follow the A* path.
        // --------------------------------------------------------
        if (
            this.fightPath &&
            this.fightPathIndex <
                this.fightPath.length
        ) {
            const waypoint =
                this.fightPath[
                    this.fightPathIndex
                ];

            const wx = waypoint.x - this.x;
            const wy = waypoint.y - this.y;
            const waypointDistance =
                Math.hypot(wx, wy);

            if (waypointDistance < 8) {
                this.fightPathIndex++;
            } else {
                this.angle =
                    Math.atan2(wy, wx) +
                    Math.PI / 2;

                const fightSpeed =
                    Math.max(
                        1.25,
                        this.speed * 2.4
                    );

                const moveDistance =
                    fightSpeed * dt;

                const nextX =
                    this.x +
                    Math.cos(
                        this.angle - Math.PI / 2
                    ) *
                    moveDistance;

                const nextY =
                    this.y +
                    Math.sin(
                        this.angle - Math.PI / 2
                    ) *
                    moveDistance;

                if (
                    typeof isGrassOrRoad ===
                        "function" &&
                    isGrassOrRoad(
                        nextX,
                        nextY
                    )
                ) {
                    this.x = nextX;
                    this.y = nextY;
                }

                this.walkTimer +=
                    fightSpeed *
                    dt *
                    0.3;
            }
        }

        // --------------------------------------------------------
        // Attack when close enough.
        // --------------------------------------------------------
        const attackDx =
            player.x - this.x;

        const attackDy =
            player.y - this.y;

        const attackDistance =
            Math.hypot(
                attackDx,
                attackDy
            );

        if (
            attackDistance <=
                NPC_FIGHT_ATTACK_DISTANCE &&
            this.attackCooldown <= 0
        ) {
            this.angle =
                Math.atan2(
                    attackDy,
                    attackDx
                ) + Math.PI / 2;

            this.punchTimer = 12;
            this.attackCooldown = 55;

            if (
                !player.isInvulnerable &&
                typeof damagePlayer ===
                    "function"
            ) {
                damagePlayer(5);

                player.isInvulnerable = true;
                player.invulnerabilityTimer = 30;
            }

            if (
                typeof npcHitPool !==
                    "undefined"
            ) {
                playSpatialSound(
                    npcHitPool,
                    player.x,
                    player.y,
                    0.8
                );
            }
        }

        return;
    }

    // ============================================================
    // FLEE
    // Used by explosions AND frightened NPCs after being punched.
    // A* is ROAD ONLY.
    // ============================================================
    if (
        this.fleeTimer > 0 &&
        !this.isPolice &&
        !this.isFightingBack
    ) {
        this.fleeTimer -= dt;

        if (this.fleeTimer <= 0) {
            this.fleeTimer = 0;
            this.fleePath = [];
            this.fleePathIndex = 0;
            this.fleePathRepathTimer = 0;
            return;
        }

        this.fleePathRepathTimer -= dt;

        // Create a point in the original flee direction.
        const fleeDirection =
            this.fleeAngle -
            Math.PI / 2;

        const targetDistance =
            NPC_FLEE_DISTANCE +
            Math.random() * 90;

        const targetX =
            this.x +
            Math.cos(fleeDirection) *
            targetDistance;

        const targetY =
            this.y +
            Math.sin(fleeDirection) *
            targetDistance;

        if (
            this.fleePathRepathTimer <= 0 ||
            !this.fleePath ||
            this.fleePathIndex >=
                this.fleePath.length
        ) {
            this.fleePath =
                findNPCReactionPath(
                    this.x,
                    this.y,
                    targetX,
                    targetY,
                    false
                );

            this.fleePathIndex = 0;
            this.fleePathRepathTimer = 45;
        }

        if (
            this.fleePath &&
            this.fleePathIndex <
                this.fleePath.length
        ) {
            const waypoint =
                this.fleePath[
                    this.fleePathIndex
                ];

            const dx =
                waypoint.x - this.x;

            const dy =
                waypoint.y - this.y;

            const distance =
                Math.hypot(dx, dy);

            if (distance < 8) {
                this.fleePathIndex++;
            } else {
                this.angle =
                    Math.atan2(dy, dx) +
                    Math.PI / 2;

                const runSpeed =
                    Math.max(
                        1.0,
                        this.speed * 2.5
                    );

                const moveDistance =
                    runSpeed * dt;

                const nextX =
                    this.x +
                    Math.cos(
                        this.angle - Math.PI / 2
                    ) *
                    moveDistance;

                const nextY =
                    this.y +
                    Math.sin(
                        this.angle - Math.PI / 2
                    ) *
                    moveDistance;
// Final safety check:
// Fleeing NPCs MUST remain on roads.
// Try the full movement first, then recover
// with axis-separated movement if the diagonal
// step clips the road edge.
let moved = false;

if (
    typeof isRoadColor === "function" &&
    isRoadColor(nextX, nextY)
) {
    this.x = nextX;
    this.y = nextY;
    moved = true;
}

// If the combined movement is blocked,
// try horizontal movement only.
if (
    !moved &&
    typeof isRoadColor === "function" &&
    isRoadColor(nextX, this.y)
) {
    this.x = nextX;
    moved = true;
}

// If horizontal movement is also blocked,
// try vertical movement only.
if (
    !moved &&
    typeof isRoadColor === "function" &&
    isRoadColor(this.x, nextY)
) {
    this.y = nextY;
    moved = true;
}

this.walkTimer +=
    runSpeed *
    dt *
    0.3;
            }
        }

        return;
    }

    // ============================================================
    // EXISTING OFF-ROAD RECOVERY
    // ============================================================
    // A tiny isolated ROAD sliver does not count as "on the road":
    // roadTrapped keeps the NPC in recovery until it reaches real road.
    if (
        this.roadTrapped &&
        npcIsHealthyRoad(this.x, this.y, 12)
    ) {
        this.roadTrapped = false;
        this.recoveryStalls = 0;
    }

    const currentlyOnRoad =
        !this.roadTrapped &&
        typeof isRoadColor === "function" &&
        isRoadColor(
            this.x,
            this.y
        );

    if (!currentlyOnRoad) {
        if (
            typeof navigationSystem !==
                "undefined" &&
            !navigationSystem.ready
        ) {
            navigationSystem.buildGrid();
        }

        if (
            !this.recoveryPath ||
            this.recoveryPathIndex >=
                this.recoveryPath.length
        ) {
            if (
                typeof navigationSystem !==
                    "undefined" &&
                navigationSystem.ready
            ) {
                const currentGrid =
                    navigationSystem.worldToGrid(
                        this.x,
                        this.y
                    );

                let targetRoadCell = null;

                for (
                    let radius = 1;
                    radius < 25;
                    radius++
                ) {
                    for (
                        let dy = -radius;
                        dy <= radius;
                        dy++
                    ) {
                        for (
                            let dx = -radius;
                            dx <= radius;
                            dx++
                        ) {
                            if (
                                Math.abs(dx) !== radius &&
                                Math.abs(dy) !== radius
                            ) {
                                continue;
                            }

                            let testWorld =
                                navigationSystem.gridToWorld(
                                    currentGrid.x + dx,
                                    currentGrid.y + dy
                                );

                            if (
                                npcIsHealthyRoad(
                                    testWorld.x,
                                    testWorld.y,
                                    12
                                )
                            ) {
                                targetRoadCell =
                                    testWorld;
                                break;
                            }
                        }

                        if (targetRoadCell) break;
                    }

                    if (targetRoadCell) break;
                }

                if (!targetRoadCell) {
                    targetRoadCell =
                        npcFindHealthyRoadNear(
                            this.x,
                            this.y
                        );
                }

                if (targetRoadCell) {
                    this.recoveryPath =
                        navigationSystem.findPath(
                            this.x,
                            this.y,
                            targetRoadCell.x,
                            targetRoadCell.y
                        );

                    this.recoveryPathIndex = 0;
                }
            }
        }

        // ----------------------------------------------------
        // Recovery watchdog: if the NPC makes no progress
        // (blocked waypoint line, no path, ...) re-plan, and
        // finally hop it to the nearest healthy road.
        // ----------------------------------------------------
        this.recoveryStallTimer += dt;

        if (this.recoveryStallTimer >= 60) {
            const moved = Math.hypot(
                this.x - this.recoveryLastX,
                this.y - this.recoveryLastY
            );

            this.recoveryStallTimer = 0;
            this.recoveryLastX = this.x;
            this.recoveryLastY = this.y;

            if (moved < 6) {
                this.recoveryStalls++;
                this.recoveryPath = null;
                this.recoveryPathIndex = 0;

                if (this.recoveryStalls >= 3) {
                    const safe =
                        npcFindHealthyRoadNear(
                            this.x,
                            this.y
                        );

                    if (safe) {
                        const hop = Math.hypot(
                            safe.x - this.x,
                            safe.y - this.y
                        );

                        const visible =
                            typeof isEntityOnScreen === "function" &&
                            isEntityOnScreen(this, 150);

                        // Off-screen: always safe to relocate.
                        // On-screen: only a short, unobtrusive hop.
                        if (!visible || hop <= 70) {
                            this.x = safe.x;
                            this.y = safe.y;
                            this.roadTrapped = false;
                            this.recoveryStalls = 0;
                            this.changeDirTimer = 0;
                            return;
                        }
                    }
                }
            }
        }

        if (
            this.recoveryPath &&
            this.recoveryPathIndex <
                this.recoveryPath.length
        ) {
            let wp =
                this.recoveryPath[
                    this.recoveryPathIndex
                ];

            let dx =
                wp.x - this.x;

            let dy =
                wp.y - this.y;

            let dist =
                Math.hypot(dx, dy);

            if (dist < 8) {
                this.recoveryPathIndex++;
            } else {
                this.angle =
                    Math.atan2(dy, dx) +
                    Math.PI / 2;

                let moveDist =
                    this.speed * dt;

                let nextX =
                    this.x +
                    Math.cos(
                        this.angle -
                            Math.PI / 2
                    ) *
                    moveDist;

                let nextY =
                    this.y +
                    Math.sin(
                        this.angle -
                            Math.PI / 2
                    ) *
                    moveDist;

                // NPC x/y is the body CENTRE, so test the centre
                // pixel (isWalkableColor samples +size/2 down-right,
                // which is the player's top-left convention and left
                // NPCs frozen against walls / even inside them).
                // Axis-separated fallback lets the NPC slide past
                // corners instead of freezing against them.
                if (isGrassOrRoad(nextX, nextY)) {
                    this.x = nextX;
                    this.y = nextY;
                } else if (isGrassOrRoad(nextX, this.y)) {
                    this.x = nextX;
                } else if (isGrassOrRoad(this.x, nextY)) {
                    this.y = nextY;
                }

                this.walkTimer +=
                    this.speed *
                    dt *
                    0.25;
            }

            return;
        }
    } else {
        this.recoveryPath = null;
        this.recoveryPathIndex = 0;
        this.recoveryStallTimer = 0;
        this.recoveryStalls = 0;
        this.recoveryLastX = this.x;
        this.recoveryLastY = this.y;
    }

    // ------------------------------------------------------------
    // Normal conversation / pedestrian movement.
    // ------------------------------------------------------------
    if (this.inConversation) return;

    this.changeDirTimer -= dt;

    if (this.changeDirTimer <= 0) {
        this.angle =
            Math.random() *
            Math.PI *
            2;

        this.changeDirTimer =
            150 +
            Math.random() *
                200;
    }

    // Trap watchdog: an NPC that barely moves for ~2.5 s while it
    // should be walking is stuck on a ROAD sliver / pocket. Send it
    // through recovery to a healthy road point.
    this.wanderCheckTimer += dt;

    if (this.wanderCheckTimer >= 150) {
        const travelled = Math.hypot(
            this.x - this.wanderCheckX,
            this.y - this.wanderCheckY
        );

        this.wanderCheckTimer = 0;
        this.wanderCheckX = this.x;
        this.wanderCheckY = this.y;

        if (travelled < 12 && this.speed > 0) {
            this.roadTrapped = true;
            this.recoveryPath = null;
            this.recoveryPathIndex = 0;
            this.recoveryStallTimer = 0;
            this.recoveryLastX = this.x;
            this.recoveryLastY = this.y;
            return;
        }
    }

    let nextX =
        this.x +
        Math.cos(
            this.angle -
                Math.PI / 2
        ) *
        (this.speed * dt);

    let nextY =
        this.y +
        Math.sin(
            this.angle -
                Math.PI / 2
        ) *
        (this.speed * dt);

    if (
        isRoadColor(
            nextX,
            nextY
        )
    ) {
        this.x = nextX;
        this.y = nextY;

        this.walkTimer +=
            this.speed *
            dt *
            0.25;
        this.wanderBlockedTimer = 0;
    } else {
        // Blocked. The old code re-rolled a random angle on EVERY
        // blocked frame, which looks like endless spinning when no
        // heading is free. Pick a heading that really has road
        // ahead; if none exists keep the current angle (no spin)
        // and let the trap watchdog above relocate the NPC.
        let found = false;
        const startAngle = Math.random() * Math.PI * 2;

        for (let k = 0; k < 12; k++) {
            const a = startAngle + k * (Math.PI / 6);
            const probeX = this.x + Math.cos(a - Math.PI / 2) * 4;
            const probeY = this.y + Math.sin(a - Math.PI / 2) * 4;

            if (isRoadColor(probeX, probeY)) {
                this.angle = a;
                found = true;
                break;
            }
        }

        this.changeDirTimer = found ? 40 : 10;
        this.wanderBlockedTimer += dt;
    }
}
                  
        
  draw(ctx) {
    if (this.isPassenger && !this.isTaxiWaiting) return;
    ctx.save();
    ctx.translate(this.x, this.y);

    // Injured pedestrian lying flat on the ground.
if (this.isInjured) {
    this.drawInjuredBody(ctx);
    ctx.restore();
    return;
}

    ctx.rotate(this.angle);

    // Scripted lean (police briefing): moves the whole upper body forward.
    if (this.briefingLean) {
      ctx.translate(0, -this.briefingLean * this.size);
    }

   let swingOffset =
    Math.sin(this.walkTimer) *
    (this.size * 0.18);

let punchProgress = 0;

if (
    this.punchTimer > 0 &&
    !this.isPolice
) {
    const punchDuration = 12;
    const elapsed =
        punchDuration -
        this.punchTimer;

    if (elapsed < 4) {
        punchProgress =
            elapsed / 4;
    } else {
        punchProgress =
            Math.max(
                0,
                1 -
                ((elapsed - 4) / 8)
            );
    }
}

const isFiring =
    (this.isPolice || this.cutsceneArmed) &&
    this.policeFiringTimer > 0 &&
    !this.isInjured;

this.drawBaseBody(
    ctx,
    swingOffset,
    isFiring,
    punchProgress
); 

// Draw the gun from the existing arm.
if (isFiring) {
    const s = this.size;

    // Pistol: slide, grip and a lit top edge
    ctx.fillStyle = "#17181b";
    ctx.fillRect(s * 0.23, -s * 0.80, s * 0.10, s * 0.32);
    ctx.fillRect(s * 0.23, -s * 0.54, s * 0.15, s * 0.09);
    ctx.fillStyle = "#8a9099";
    ctx.fillRect(s * 0.265, -s * 0.78, s * 0.03, s * 0.24);

    // Small muzzle flash.
    if (this.policeFiringTimer > 5) {
        ctx.fillStyle = "rgba(255, 220, 80, 0.9)";
        ctx.beginPath();
        ctx.arc(
            s * 0.28,
            -s * 0.84,
            s * 0.08,
            0,
            Math.PI * 2
        );
        ctx.fill();
    }
}

    // topLayerSpeech: a scripted scene (e.g. the city montage) draws this NPC's
    // bubble itself in a top layer, so it is skipped here.
    if (!this.topLayerSpeech) {
        this.drawSpeechBubble(ctx);
    }
ctx.restore();

  }
}


// --- 3. CONVERSATION MANAGER & TOPICS ---
const activeConversations = [];
const MAX_CONVERSATIONS = 5; // Keeps active conversations between 4 to 6

const sampleDialogues = [
  ["Hey, how's it going?", "Not bad! Just walking around."],
  ["Did you hear that noise earlier?", "Yeah, driver was insane!"],
  ["Nice weather today, isn't it?", "Totally agree, pretty nice."],
  ["Where are you heading?", "Just grabbing some food."],
  ["Watch out for crazy cars!", "Tell me about it..."]
];

class Conversation {
  constructor(npc1, npc2) {
    this.npc1 = npc1;
    this.npc2 = npc2;
    // 5 to 10 seconds duration (300 to 600 frames)
    this.duration = 300 + Math.random() * 300;
    this.timer = this.duration;
    this.dialogue = sampleDialogues[Math.floor(Math.random() * sampleDialogues.length)];
    this.speakerIdx = 0;
    this.switchTimer = 0;

    this.npc1.inConversation = true;
    this.npc2.inConversation = true;
    npc1.lastConversationPartner = npc2.id;
    npc2.lastConversationPartner = npc1.id;

    // Rotate NPCs to face each other
    let dx = npc2.x - npc1.x;
    let dy = npc2.y - npc1.y;
    let angleTo2 = Math.atan2(dy, dx) + Math.PI / 2;
    npc1.angle = angleTo2;
    npc2.angle = angleTo2 + Math.PI;
  }

  update(dt) {
    this.timer -= dt;
    this.switchTimer += dt;

    // Alternate dialogue bubbles every ~2.5 seconds
    if (this.switchTimer >= 125) {
      this.switchTimer = 0;
      if (this.speakerIdx === 0) {
        this.npc1.say(this.dialogue[0], 120);
        this.npc2.speechText = null;
        this.speakerIdx = 1;
      } else {
        this.npc2.say(this.dialogue[1], 120);
        this.npc1.speechText = null;
        this.speakerIdx = 0;
      }
    }

    if (this.timer <= 0) {
      this.end();
      return false;
    }
    return true;
  }

  end() {
    this.npc1.inConversation = false;
    this.npc2.inConversation = false;
    this.npc1.speechText = null;
    this.npc2.speechText = null;
    this.npc1.conversationCooldown = 300;
    this.npc2.conversationCooldown = 300;
  }
}

function updateNPCConversations(dt) {
  // Update current conversations
  for (let i = activeConversations.length - 1; i >= 0; i--) {
    if (!activeConversations[i].update(dt)) {
      activeConversations.splice(i, 1);
    }
  }

  // Create new conversations if under the limit
  if (activeConversations.length < MAX_CONVERSATIONS) {
    for (let i = 0; i < npcs.length; i++) {
      if (activeConversations.length >= MAX_CONVERSATIONS) break;
      let npc1 = npcs[i];
      if (npc1.inConversation || npc1.conversationCooldown > 0 || npc1.fleeTimer > 0) continue;

      for (let j = i + 1; j < npcs.length; j++) {
        let npc2 = npcs[j];
        if (npc2.inConversation || npc2.conversationCooldown > 0 || npc2.fleeTimer > 0) continue;

        let dx = npc2.x - npc1.x;
        let dy = npc2.y - npc1.y;
        if (dx * dx + dy * dy < 1225) { // Within ~35px proximity
          if (Math.random() < 0.35) {
            activeConversations.push(new Conversation(npc1, npc2));
            break;
          } else {
            npc1.conversationCooldown = 120;
            npc2.conversationCooldown = 120;
          }
        }
      }
    }
  }
}

class AngryDriver extends Pedestrian {
  constructor(x, y, targetCarColor, targetCarAngle, isPolice = false, targetCar = null) {
    let officerShirt = "#0b1d3a"; 
    let shirt = isPolice ? officerShirt : targetCarColor;

    super(x, y, 20, shirt, "#2d3436", "#ffdbac");
    this.speed = 1.3;
    this.angle = targetCarAngle;
    this.reactionDelay = 150;
    this.isPolice = isPolice;
    this.targetCar = targetCar;

    // A* Navigation Tracking
    this.path = [];
    this.pathIndex = 0;
    this.repathTimer = 0;
    this.stuckTimer = 0;
    this.escapeTimer = 0;
    this.escapeAngle = 0;
  }

  // Check collision against nearby cars and other pedestrians
  isBlockedByEntity(checkX, checkY, npcs = [], cars = [], targetEntity = null) {
    // Avoid active cars
    for (let i = 0; i < cars.length; i++) {
      let car = cars[i];
      if (car.exploded) continue;
      if (car === this.targetCar || car === playerCar) continue;
      let dx = checkX - car.x;
      let dy = checkY - car.y;
      if (Math.hypot(dx, dy) < (car.length || 30) * 0.45) {
        return true;
      }
    }

    // Avoid other pedestrians (excluding self and target player)
    for (let i = 0; i < npcs.length; i++) {
      let npc = npcs[i];
      if (npc === this || npc === targetEntity) continue;
      let dx = checkX - npc.x;
      let dy = checkY - npc.y;
      if (Math.hypot(dx, dy) < 18) {
        return true;
      }
    }

    return false;
  }

  update(dt, targetEntity, onCatchPlayer, npcs = [], cars = []) {
    if (this.reactionDelay > 0) {
      this.reactionDelay -= 1 * dt;
      return true;
    }

    let dx = targetEntity.x - this.x;
    let dy = targetEntity.y - this.y;
    let dist = Math.sqrt(dx * dx + dy * dy);

    if (dist > 330) return false; // Player escaped out of range
    if (dist < 30) {
      onCatchPlayer(this);
      return false; // Player caught
    }

    // Ensure A* grid is available when possible.
// A* is only a navigation aid; the driver must still be able
// to chase directly if the grid/path is temporarily unavailable.
if (!navigationSystem.ready) {
    navigationSystem.buildGrid();
}

    // Periodically recalculate path to chasing target
    this.repathTimer -= dt;
    if (this.repathTimer <= 0 || !this.path || this.pathIndex >= this.path.length) {
      this.repathTimer = 20; // Recalculate route every 20 frames
      if (navigationSystem.ready) {
        let foundPath = navigationSystem.findPath(this.x, this.y, targetEntity.x, targetEntity.y);
        if (foundPath && foundPath.length > 0) {
          this.path = foundPath;
          this.pathIndex = foundPath.length > 1 ? 1 : 0; 
        }
      }
    }

    // Target current path waypoint when A* has a valid route.
// Otherwise chase the player directly.
let targetX = targetEntity.x;
let targetY = targetEntity.y;

if (this.path && this.pathIndex < this.path.length) {
    let wp = this.path[this.pathIndex];

    // Ignore invalid/stale waypoints.
    if (
        wp &&
        Number.isFinite(wp.x) &&
        Number.isFinite(wp.y)
    ) {
        let wpDx = wp.x - this.x;
        let wpDy = wp.y - this.y;

        if (Math.hypot(wpDx, wpDy) < 16) {
            this.pathIndex++;

            if (this.pathIndex < this.path.length) {
                wp = this.path[this.pathIndex];
            }
        }

        if (
            wp &&
            Number.isFinite(wp.x) &&
            Number.isFinite(wp.y)
        ) {
            targetX = wp.x;
            targetY = wp.y;
        }
    }
}

    const moveAngle = Math.atan2(targetY - this.y, targetX - this.x);
    // Use a short perpendicular escape when the driver has been making
    // collision-limited progress on the same road spot.
    let stepAngle = moveAngle;
    if (this.escapeTimer > 0) {
      stepAngle = this.escapeAngle;
      this.escapeTimer = Math.max(0, this.escapeTimer - dt);
    }

    let nextNx = this.x + Math.cos(stepAngle) * (this.speed * dt);
    let nextNy = this.y + Math.sin(stepAngle) * (this.speed * dt);
    const previousX = this.x;
    const previousY = this.y;

    const canMoveTo = (x, y) =>
    isAngryDriverWalkable(x, y, this.size) &&
    !this.isBlockedByEntity(x, y, npcs, cars, targetEntity);
    let moved = false;
    // Prefer the full diagonal step, then try axis-aligned sliding along a wall.
    if (canMoveTo(nextNx, nextNy)) {
      this.x = nextNx;
      this.y = nextNy;
      moved = true;
    } else {
      const xOnlyValid = canMoveTo(nextNx, this.y);
      const yOnlyValid = canMoveTo(this.x, nextNy);

      if (xOnlyValid && yOnlyValid) {
        const xProgress = Math.abs(targetX - nextNx) + Math.abs(targetY - this.y);
        const yProgress = Math.abs(targetX - this.x) + Math.abs(targetY - nextNy);
        if (xProgress <= yProgress) {
          this.x = nextNx;
        } else {
          this.y = nextNy;
        }
        moved = true;
      } else if (xOnlyValid) {
        this.x = nextNx;
        moved = true;
      } else if (yOnlyValid) {
        this.y = nextNy;
        moved = true;
      }
    }

    // Local obstacle steering bypass if direct step is blocked
    if (!moved) {
      for (let offset of [0.55, -0.55, 1.05, -1.05, 1.57, -1.57, 2.2, -2.2, Math.PI]) {
        let altAngle = stepAngle + offset;
        let altX = this.x + Math.cos(altAngle) * (this.speed * dt);
        let altY = this.y + Math.sin(altAngle) * (this.speed * dt);
        if (canMoveTo(altX, altY)) {
          this.x = altX;
          this.y = altY;
          moved = true;
          break;
        }
      }
    }

    const actualDx = this.x - previousX;
    const actualDy = this.y - previousY;
    const actualDistance = Math.hypot(actualDx, actualDy);
    const expectedDistance = Math.max(0.001, this.speed * dt);

    // A valid axis step can still be only a tiny collision correction.
    // Measure real displacement so these frames also count as stuck.
    if (actualDistance < expectedDistance * 0.2) {
      this.stuckTimer += dt;
    } else {
      this.stuckTimer = Math.max(0, this.stuckTimer - dt * 0.5);
    }

    if (this.stuckTimer >= 18) {
      this.stuckTimer = 0;
      this.path = [];
      this.pathIndex = 0;
      this.repathTimer = 0;

      // Move sideways relative to the blocked chase direction. This gets
      // the driver out of a dynamic road obstruction before replanning.
      const turnDirection = Math.random() < 0.5 ? -1 : 1;
      this.escapeAngle = moveAngle + turnDirection * Math.PI / 2;
      this.escapeTimer = 24;
    } else if (!moved) {
      // Fully blocked frames should also trigger an immediate replan.
      this.path = [];
      this.pathIndex = 0;
      this.repathTimer = 0;
    }

    // FIX: Only increment walkTimer when moving, and ensure they always face their target
    if (actualDistance > 0.001) {
      this.angle = Math.atan2(actualDy, actualDx) + Math.PI / 2;
      this.walkTimer += 0.2 * dt;
    } else {
      // If stuck, keep visual tracking on the target
      this.angle = moveAngle + Math.PI / 2; 
    }

    return true;
  }

    draw(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.angle);

    // FIX: Tie the animation to walkTimer instead of Date.now()
    let runOffset = this.reactionDelay > 0 ? 0 : Math.sin(this.walkTimer) * (this.size * 0.25);
    this.drawBaseBody(ctx, runOffset);

    this.drawSpeechBubble(ctx);
    ctx.restore();
    }
}



// ============================================================================
// VEHICLE ART (drawing only)
// Bodies are rendered once into small cached sprites, then stamped each frame.
// Nose is -y. Everything stays inside width x length (mirrors stick out ~1px).
// y values below are fractions of half-length, x values of half-width.
// ============================================================================
const SB_CAR_SCALE = 5;   // sprite pixels per world unit
const SB_CAR_PAD = 4;
const sbCarSprites = new Map();
const sbCarShapes = new Map();

const SB_CAR_SPECS = {
  "Commuter, Sedan":  { nose: 0.72, tail: 0.80, nr: 4, tr: 3, ws: [-0.40, -0.14, 0.82, 0.70], rear: [0.30, 0.52, 0.70, 0.80], wheels: [-0.60, 0.60] },
  "Ranger, SUV":      { nose: 0.86, tail: 0.92, nr: 3, tr: 2.5, ws: [-0.46, -0.24, 0.86, 0.76], rear: [0.70, 0.86, 0.76, 0.82], wheels: [-0.63, 0.62] },
  "Sprint, Hatchback":{ nose: 0.70, tail: 0.86, nr: 4, tr: 3, ws: [-0.42, -0.12, 0.82, 0.70], rear: [0.56, 0.82, 0.70, 0.76], wheels: [-0.60, 0.60] },
  "Falcon, Sports":   { nose: 0.50, tail: 0.92, nr: 5, tr: 2.5, ws: [-0.24, 0.06, 0.76, 0.56], rear: [0.30, 0.50, 0.56, 0.62], wheels: [-0.58, 0.60] },
  "Porter, Van":      { nose: 0.80, tail: 0.95, nr: 4, tr: 1.5, ws: [-0.78, -0.55, 0.86, 0.80], rear: null, wheels: [-0.66, 0.66] },
  "Hauler, Truck":    { nose: 0.92, tail: 0.92, nr: 2.5, tr: 1, ws: [-0.92, -0.76, 0.84, 0.82], rear: null, wheels: [-0.73, 0.48, 0.74] },
};

function sbRoundPoly(path, pts) {
  const n = pts.length;
  path.moveTo((pts[n - 1][0] + pts[0][0]) / 2, (pts[n - 1][1] + pts[0][1]) / 2);
  for (let i = 0; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    path.arcTo(p[0], p[1], q[0], q[1], p[2] || 0);
  }
  path.closePath();
}

function sbCarShape(car) {
  let g = sbCarShapes.get(car.type);
  if (g) return g;
  const sp = SB_CAR_SPECS[car.type] || SB_CAR_SPECS["Commuter, Sedan"];
  const hw = car.width / 2, hl = car.length / 2, bw = hw - 0.8;
  const X = (f) => f * bw, Y = (f) => f * hl;
  const body = new Path2D(), glass = new Path2D(), silhouette = new Path2D();
  const quad = (p, y0, y1, w0, w1) => sbRoundPoly(p, [[-X(w0), Y(y0), 1], [X(w0), Y(y0), 1], [X(w1), Y(y1), 1], [-X(w1), Y(y1), 1]]);

  if (car.type === "Hauler, Truck") {
    sbRoundPoly(body, [[-X(sp.nose), -hl, sp.nr], [X(sp.nose), -hl, sp.nr], [bw, Y(-0.86), 2], [bw, Y(-0.53), 1], [-bw, Y(-0.53), 1], [-bw, Y(-0.86), 2]]);
    sbRoundPoly(body, [[-bw, Y(-0.47), 1], [bw, Y(-0.47), 1], [bw, hl, 1], [-bw, hl, 1]]);
  } else {
    const sports = car.type === "Falcon, Sports";
    sbRoundPoly(body, [
      [-X(sp.nose), -hl, sp.nr], [X(sp.nose), -hl, sp.nr],
      [bw, Y(-0.66), 5], [sports ? X(0.86) : bw, Y(0.02), 6], [bw, Y(0.62), 5],
      [X(sp.tail), hl, sp.tr], [-X(sp.tail), hl, sp.tr],
      [-bw, Y(0.62), 5], [sports ? -X(0.86) : -bw, Y(0.02), 6], [-bw, Y(-0.66), 5],
    ]);
  }
  quad(glass, sp.ws[0], sp.ws[1], sp.ws[2], sp.ws[3]);
  if (sp.rear) quad(glass, sp.rear[0], sp.rear[1], sp.rear[2], sp.rear[3]);

  const wheels = [];
  const wl = Math.min(8, car.length * 0.19);
  for (const f of sp.wheels) for (const side of [-1, 1]) wheels.push([side < 0 ? -hw : hw - 2.6, Y(f) - wl / 2, 2.6, wl]);
  silhouette.addPath(body);
  for (const w of wheels) silhouette.rect(w[0], w[1], w[2], w[3]);

  const lampW = Math.max(2.6, bw * 0.34);
  g = { sp, hw, hl, bw, X, Y, body, glass, silhouette, wheels,
        tail: { x: X(sp.tail) - lampW - 0.5, w: lampW, y: hl - 2, h: 1.7 } };
  sbCarShapes.set(car.type, g);
  return g;
}

function sbBuildCarSprite(car, state) {
  const g = sbCarShape(car);
  const { sp, hw, hl, bw, X, Y } = g;
  const S = SB_CAR_SCALE;
  const cv = document.createElement("canvas");
  cv.width = Math.ceil((car.width + SB_CAR_PAD * 2) * S);
  cv.height = Math.ceil((car.length + SB_CAR_PAD * 2) * S);
  const c = cv.getContext("2d");
  c.scale(S, S);
  c.translate(hw + SB_CAR_PAD, hl + SB_CAR_PAD);

  const wreck = state === 2;
  const paint = wreck ? "#3a3a3a" : car.color;
  const type = car.type, police = car.isPolice;
  const truck = type === "Hauler, Truck", van = type === "Porter, Van";
  const suv = type === "Ranger, SUV", hatch = type === "Sprint, Hatchback";
  const sports = type === "Falcon, Sports", sedan = !truck && !van && !suv && !hatch && !sports;

  let seed = car.width * 977 + car.length * 131;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rect = (x, y, w, h, fill) => { c.fillStyle = fill; c.fillRect(x, y, w, h); };
  const line = (x0, y0, x1, y1, style, width = 0.45) => {
    c.strokeStyle = style; c.lineWidth = width;
    c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
  };
  const poly = (pts, fill, edge) => {
    const p = new Path2D();
    sbRoundPoly(p, pts);
    c.fillStyle = fill; c.fill(p);
    if (edge) { c.strokeStyle = edge; c.lineWidth = 0.45; c.stroke(p); }
  };
  const panel = (x, y, w, h, fill, r = 1.2, edge) => poly([[x, y, r], [x + w, y, r], [x + w, y + h, r], [x, y + h, r]], fill, edge);

  // Tyres
  for (const w of g.wheels) {
    panel(w[0], w[1], w[2], w[3], "#101113", 0.9);
    for (let y = w[1] + 1; y < w[1] + w[3] - 0.5; y += 1.3) line(w[0], y, w[0] + w[2], y, "#34363a", 0.35);
  }
  if (truck) rect(-bw * 0.45, Y(-0.56), bw * 0.9, hl * 0.12, "#1b1c1f");   // chassis / coupling

  // Painted shell
  c.fillStyle = paint;
  c.fill(g.body);
  c.save();
  c.clip(g.body);
  const side = c.createLinearGradient(-bw, 0, bw, 0);
  side.addColorStop(0, "rgba(0,0,0,0.42)");
  side.addColorStop(0.18, "rgba(0,0,0,0.06)");
  side.addColorStop(0.38, "rgba(255,255,255,0.20)");
  side.addColorStop(0.62, "rgba(255,255,255,0.05)");
  side.addColorStop(0.82, "rgba(0,0,0,0.08)");
  side.addColorStop(1, "rgba(0,0,0,0.42)");
  c.fillStyle = side;
  c.fillRect(-hw, -hl, car.width, car.length);
  // Paint flake and road grime
  for (let i = 0, n = car.width * car.length * 1.1; i < n; i++) {
    const y = (rnd() * 2 - 1) * hl;
    rect((rnd() * 2 - 1) * bw, y, 0.45, 0.45, rnd() < 0.5 ? "rgba(255,255,255,0.13)" : "rgba(0,0,0,0.13)");
  }
  rect(-bw, hl - 2.6, bw * 2, 2.6, "rgba(60,45,30,0.14)");
  c.restore();
  c.strokeStyle = "rgba(0,0,0,0.75)";
  c.lineWidth = 0.6;
  c.stroke(g.body);

  // Bumpers
  rect(-X(sp.nose) + 1.5, -hl + 0.25, (X(sp.nose) - 1.5) * 2, 1, "rgba(0,0,0,0.45)");
  rect(-X(sp.tail) + 1, hl - 0.9, (X(sp.tail) - 1) * 2, 0.7, "rgba(0,0,0,0.5)");

  const seam = "rgba(0,0,0,0.38)", lit = "rgba(255,255,255,0.22)";
  const ws = sp.ws;

  // Mirrors
  const my = Y(ws[0]) + 1;
  for (const d of [-1, 1]) {
    poly([[d * (bw - 0.4), my, 0.3], [d * (hw + 1.1), my + 0.6, 0.7], [d * (hw + 1.1), my + 2.1, 0.7], [d * (bw - 0.4), my + 1.6, 0.3]], paint, "rgba(0,0,0,0.7)");
  }

  // Cabin surround: pillars + side windows
  const cabinEnd = sp.rear ? sp.rear[1] : van ? -0.30 : -0.55;
  if (!truck) {
    const rw = sp.rear ? sp.rear[3] : ws[3];
    poly([[-X(ws[2]) - 0.5, Y(ws[0]) + 0.8, 1.5], [-X(ws[3]) + 0.3, Y(ws[1]), 1], [X(ws[3]) - 0.3, Y(ws[1]), 1], [X(ws[2]) + 0.5, Y(ws[0]) + 0.8, 1.5],
          [X(rw) + 0.6, Y(cabinEnd) - 0.4, 1.5], [-X(rw) - 0.6, Y(cabinEnd) - 0.4, 1.5]], wreck ? "#151515" : "#152029");
  }

  // Glass
  const glassGrad = c.createLinearGradient(-bw, Y(ws[0]), bw, Y(ws[1]));
  glassGrad.addColorStop(0, wreck ? "#141414" : "#5d7f96");
  glassGrad.addColorStop(0.5, wreck ? "#1c1c1c" : "#1f3242");
  glassGrad.addColorStop(1, wreck ? "#101010" : "#0f1a24");
  c.fillStyle = glassGrad;
  c.fill(g.glass);
  c.strokeStyle = "rgba(0,0,0,0.8)";
  c.lineWidth = 0.55;
  c.stroke(g.glass);

  // Windscreen wipers
  line(-X(ws[2]) * 0.65, Y(ws[0]) - 0.6, -X(ws[2]) * 0.05, Y(ws[0]) - 1.7, "#05070a", 0.45);
  line(X(ws[2]) * 0.15, Y(ws[0]) - 0.6, X(ws[2]) * 0.7, Y(ws[0]) - 1.7, "#05070a", 0.45);

  // Roof
  const roofBox = (y0, y1, w, fill) => {
    panel(-X(w), Y(y0), X(w) * 2, Y(y1) - Y(y0), fill || paint, 2, "rgba(0,0,0,0.6)");
    if (!fill) panel(-X(w) * 0.55, Y(y0) + 1, X(w) * 0.7, Y(y1) - Y(y0) - 2, "rgba(255,255,255,0.15)", 1.5);
  };

  // Bonnet creases (not on the truck / van noses)
  if (!truck && !van) {
    for (const d of [-1, 1]) {
      line(d * X(sp.nose) * 0.55, -hl + 2, d * X(ws[2]) * 0.72, Y(ws[0]) - 1.2, seam);
      line(d * X(sp.nose) * 0.55 - d * 0.5, -hl + 2, d * X(ws[2]) * 0.72 - d * 0.5, Y(ws[0]) - 1.2, lit, 0.35);
    }
  }

  if (sedan) {
    roofBox(ws[1], sp.rear[0], 0.74);
    line(-bw * 0.72, Y(0.62), bw * 0.72, Y(0.62), seam);                  // boot lid
    line(-bw * 0.72, Y(0.62) + 0.45, bw * 0.72, Y(0.62) + 0.45, lit, 0.35);
    rect(-0.4, Y(0.40), 0.8, 2.2, "#0c0d0f");                             // aerial fin
  } else if (hatch) {
    roofBox(ws[1], sp.rear[0], 0.74);
    panel(-bw * 0.5, Y(0.50), bw, 1.3, "#111316", 0.5);                   // roof spoiler
    line(-bw * 0.1, Y(0.80), bw * 0.45, Y(0.62), "#05070a");              // rear wiper
  } else if (suv) {
    roofBox(ws[1], sp.rear[0], 0.80);
    for (const d of [-1, 1]) {
      panel(d * X(0.66) - 0.6, Y(-0.18), 1.2, Y(0.62) - Y(-0.18), "#17181b", 0.6);
      rect(d * X(0.66) - 0.2, Y(-0.14), 0.4, Y(0.58) - Y(-0.14), "#8d939b");
      rect(d < 0 ? -bw : bw - 0.9, Y(-0.30), 0.9, hl * 1.0, "#14161a");   // running boards
    }
    if (!police) {
      panel(-bw * 0.42, Y(-0.02), bw * 0.84, hl * 0.30, "rgba(8,14,22,0.88)", 1.2, "#6f7781");  // sunroof
    }
  } else if (sports) {
    // Racing stripes, small cockpit roof, engine louvres, wing
    for (const d of [-1, 1]) rect(d * bw * 0.2 - 0.7, -hl + 1, 1.4, Y(ws[0]) - (-hl + 1) - 1, "rgba(255,255,255,0.75)");
    roofBox(ws[1], sp.rear[0], 0.58);
    for (const d of [-1, 1]) {
      rect(d * bw * 0.2 - 0.7, Y(ws[1]), 1.4, Y(sp.rear[0]) - Y(ws[1]), "rgba(255,255,255,0.75)");
      poly([[d * bw * 0.92, Y(0.16), 0.3], [d * bw * 0.68, Y(0.36), 0.3], [d * bw * 0.92, Y(0.44), 0.3]], "#0d0e10");   // side intakes
      poly([[d * X(sp.nose) * 0.95, -hl + 1.4, 0.4], [d * X(sp.nose) * 0.45, -hl + 1.2, 0.4], [d * X(sp.nose) * 0.62, -hl + 2.8, 0.4]], "#0d0e10");
    }
    for (let i = 0; i < 3; i++) rect(-bw * 0.45, Y(0.55) + i * 1.3, bw * 0.9, 0.55, "#0d0e10");
    for (const d of [-1, 1]) rect(d * bw * 0.55 - 0.45, hl - 4.6, 0.9, 2, "#0d0e10");
    panel(-hw, hl - 4.3, car.width, 1.9, "#14161a", 0.8);
    rect(-hw + 1, hl - 4.1, car.width - 2, 0.45, "rgba(255,255,255,0.3)");
  } else if (van) {
    roofBox(ws[1], 0.96, 0.90);
    for (let i = -2; i <= 2; i++) {                                       // roof ribs
      rect(i * bw * 0.3 - 0.5, Y(-0.34), 0.55, hl * 1.20, "rgba(0,0,0,0.20)");
      rect(i * bw * 0.3 + 0.05, Y(-0.34), 0.4, hl * 1.20, lit);
    }
    panel(-bw * 0.35, Y(-0.50), bw * 0.7, 3, "#c9cdd2", 0.8, "rgba(0,0,0,0.55)");   // vent
    line(0, Y(0.90), 0, hl - 0.4, seam, 0.6);                             // rear doors
    for (let i = 0; i < 3; i++) rect(-bw * 0.35, -hl + 2 + i * 0.9, bw * 0.7, 0.4, "#0d0e10");
  } else if (truck) {
    roofBox(ws[1], -0.56, 0.86);
    panel(-bw * 0.6, Y(-0.66), bw * 1.2, hl * 0.09, paint, 1.5, "rgba(0,0,0,0.6)");  // air deflector
    for (const d of [-1, 1]) rect(d * bw * 0.6 - 0.5, Y(ws[1]) + 0.5, 1, 1, "#ffb12b");
    for (let i = 0; i < 4; i++) rect(-bw * 0.4, -hl + 0.8 + i * 0.6, bw * 0.8, 0.25, "#c8ccd1");
    // Cargo box
    const y0 = Y(-0.47) + 0.9, y1 = hl - 2.4;
    panel(-bw + 0.9, y0, (bw - 0.9) * 2, y1 - y0, wreck ? "#2b2b2b" : "rgba(235,238,240,0.82)", 1, "rgba(0,0,0,0.55)");
    for (let y = y0 + 3; y < y1 - 1; y += 3.4) {
      line(-bw + 1.3, y, bw - 1.3, y, "rgba(0,0,0,0.22)", 0.55);
      line(-bw + 1.3, y + 0.6, bw - 1.3, y + 0.6, "rgba(255,255,255,0.5)", 0.4);
    }
    for (let i = 0; i < 90; i++) rect((rnd() * 2 - 1) * (bw - 1.4), y0 + rnd() * (y1 - y0 - 0.6), 0.5, 0.5, "rgba(70,60,50,0.22)");
    for (const d of [-1, 1]) rect(d * (bw - 0.9) - 0.4, y0 + 1, 0.8, y1 - y0 - 2, paint);
  }

  // Door seams and handles
  if (!truck && !sports) {
    for (const d of [-1, 1]) {
      for (const f of van ? [-0.55, -0.28] : [-0.14, 0.22]) {
        line(d * bw, Y(f), d * (bw - 1.7), Y(f), seam);
        rect(d * (bw - 1) - 0.3, Y(f) + 0.9, 0.6, 1.5, "#d5d9de");
      }
    }
  }

  // Police livery: white doors and roof, push bar, lettering
  if (police && !wreck) {
    for (const d of [-1, 1]) rect(d < 0 ? -bw + 0.3 : bw - 2.6, Y(-0.22), 2.3, hl * 0.60, "#eef1f4");
    roofBox(ws[1], sp.rear[0], suv ? 0.78 : 0.72, "#eef1f4");
    rect(-bw * 0.55, -hl, bw * 1.1, 0.8, "#9aa0a8");
    for (const d of [-1, 1]) rect(d * bw * 0.35 - 0.4, -hl, 0.8, 2, "#9aa0a8");
    c.fillStyle = "#14161b";
    c.font = "bold 3px Arial";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText("POLICE", 0, suv ? Y(0.42) : Y(0.74), bw * 1.3);
  }

  // Lamps (unlit lenses; the lit ones are drawn above the night layer)
  for (const d of [-1, 1]) {
    panel(d * (hw * 2 / 3) - 1.7, -hl + 0.5, 3.4, 1.7, wreck ? "#222" : "#fff6cf", 0.7, "rgba(0,0,0,0.7)");
    const t = g.tail;
    panel(d < 0 ? -t.x - t.w : t.x, t.y, t.w, t.h, wreck ? "#222" : "#9e151b", 0.6, "rgba(0,0,0,0.7)");
  }
  panel(-2.2, hl - 1.7, 4.4, 1.2, wreck ? "#333" : "#e9e6d8", 0.3);       // number plate

  // Damage
  if (state === 1) {
    for (const [x, y, r] of [[bw * 0.45, -hl * 0.55, 3], [-bw * 0.65, 2, 2.2]]) {
      c.fillStyle = "rgba(0,0,0,0.42)";
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
      for (let i = 0; i < 5; i++) line(x, y, x + (rnd() - 0.5) * r * 3, y + (rnd() - 0.5) * r * 3, i % 2 ? "rgba(225,225,225,0.55)" : "rgba(0,0,0,0.6)", 0.35);
    }
    for (let i = 0; i < 6; i++) line(0, Y(ws[0]) - 2, (rnd() - 0.5) * bw * 1.4, Y(ws[1]) + rnd() * 2, "rgba(220,240,255,0.55)", 0.25);
  } else if (wreck) {
    c.save();
    c.clip(g.body);
    for (let i = 0; i < 40; i++) {
      c.fillStyle = i % 5 ? "rgba(0,0,0,0.35)" : "rgba(150,80,35,0.35)";
      c.beginPath(); c.arc((rnd() * 2 - 1) * bw, (rnd() * 2 - 1) * hl, 0.6 + rnd() * 2.8, 0, Math.PI * 2); c.fill();
    }
    c.restore();
  }
  return cv;
}

function sbCarSprite(car, state) {
  const key = car.type + "|" + car.color + "|" + (car.isPolice ? 1 : 0) + "|" + state;
  let cv = sbCarSprites.get(key);
  if (!cv) {
    if (sbCarSprites.size > 120) sbCarSprites.clear();
    cv = sbBuildCarSprite(car, state);
    sbCarSprites.set(key, cv);
  }
  return cv;
}

// Sky reflections that slide over the paint and glass as the car moves or turns.
function sbDrawCarReflections(ctx, car) {
  const g = sbCarShape(car);
  const span = car.length * 1.8;
  const travel = car.x * 0.55 + car.y * 0.4 + car.angle * 9;
  const y = (((travel % span) + span) % span) - span / 2;
  const band = (offset, thick, alpha) => {
    ctx.fillStyle = "rgba(225,242,255," + alpha + ")";
    ctx.beginPath();
    ctx.moveTo(-g.hw, offset);
    ctx.lineTo(g.hw, offset - car.width * 0.7);
    ctx.lineTo(g.hw, offset - car.width * 0.7 + thick);
    ctx.lineTo(-g.hw, offset + thick);
    ctx.fill();
  };
  ctx.save();
  ctx.clip(g.body);
  band(y, car.length * 0.12, 0.13);
  band(y + car.length * 0.19, car.length * 0.035, 0.18);
  ctx.clip(g.glass);                 // glass catches more light than paint
  band(y, car.length * 0.12, 0.30);
  band(y + car.length * 0.19, car.length * 0.035, 0.42);
  ctx.restore();
}

// Soft round glow, built once per colour.
const sbGlowSprites = {};
function sbGlow(rgb) {
  let cv = sbGlowSprites[rgb];
  if (cv) return cv;
  cv = document.createElement("canvas");
  cv.width = cv.height = 64;
  const c = cv.getContext("2d");
  const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(" + rgb + ",0.85)");
  gr.addColorStop(0.35, "rgba(" + rgb + ",0.35)");
  gr.addColorStop(1, "rgba(" + rgb + ",0)");
  c.fillStyle = gr;
  c.fillRect(0, 0, 64, 64);
  return (sbGlowSprites[rgb] = cv);
}

// Tail, brake and reverse lamps. Called from drawLights, so they sit on top of
// the night overlay. Braking / reversing is read from the car, never written.
function sbDrawTailLights(ctx, car) {
  if (car.exploded || car.isParked) return;
  const driven = typeof playerCar !== "undefined" && playerCar === car;
  if (!driven && car.hasDriver === false) return;

  const now = performance.now();
  let st = car._sbTail;
  if (!st) st = car._sbTail = { speed: car.speed, x: car.x, y: car.y, until: 0 };
  const mag = Math.abs(car.speed || 0);
  if (mag < Math.abs(st.speed || 0) - 0.012) st.until = now + 220;
  const still = mag < 0.05 && Math.abs(car.x - st.x) + Math.abs(car.y - st.y) < 0.05;
  st.speed = car.speed; st.x = car.x; st.y = car.y;

  const braking = still || now < st.until;
  const reversing = car.speed < -0.05 || (driven && car.moveDir === -1 && mag > 0.05);
  const night = typeof ambientBrightness !== "undefined" && ambientBrightness < 0.75;
  if (!night && !braking && !reversing) return;

  const g = sbCarShape(car), t = g.tail;
  for (const d of [-1, 1]) {
    const x = d < 0 ? -t.x - t.w : t.x;
    const cx = x + t.w / 2, cy = t.y + t.h / 2;
    if (braking || night) {
      const r = braking ? 8 : 5;
      ctx.drawImage(sbGlow("255,35,25"), cx - r, cy - r + 1, r * 2, r * 2);
      ctx.fillStyle = braking ? "#ff2a1f" : "#d3141b";
      ctx.fillRect(x, t.y, t.w, t.h);
      if (braking) {
        ctx.fillStyle = "#ffd0c4";
        ctx.fillRect(x + 0.5, t.y + 0.4, t.w - 1, t.h - 0.8);
      }
    }
    if (reversing) {
      const rx = d < 0 ? x + t.w - 1.3 : x;
      ctx.drawImage(sbGlow("230,240,255"), rx - 3.5, cy - 3.5 + 1, 8, 8);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(rx, t.y, 1.3, t.h);
    }
  }
  if (braking) {                       // high-mounted centre brake light
    const sp = g.sp;
    const y = sp.rear ? g.Y(sp.rear[0]) - 0.9 : g.hl - 3;
    ctx.fillStyle = "#ff2a1f";
    ctx.fillRect(-1.8, y, 3.6, 0.8);
  }
}

// ============================================================================
// VEHICLE OFF-ROAD RECOVERY HELPERS (road-only recovery, no teleporting)
// getTerrainType() is left untouched. These helpers add a stricter, recovery-only
// view of the same collisionData so trees, buildings, rivers and the map edge
// can never be driven through while a vehicle is recovering.
// ============================================================================
const SB_REC_CELL = 8;                 // recovery path grid size in px
const SB_REC_REVERSE_FRAMES = 120;     // 2 seconds at 60 fps (dt is in 60 fps frames)
const SB_REC_SPEED_SCALE = 0.5;        // recovery speed = 50% of normal
const SB_REC_TURN_SCALE = 0.5;         // recovery turn rate = 50% of normal
const SB_REC_FOOTPRINT = 0.5;          // footprint = the car as drawn (half its length/width either side of centre)

// Raw classification of one pixel: 0 = hard (building, river, tree, black outline,
// outside the map), 1 = road, 2 = road-edge line, 3 = open grass.
function sbRecRaw(px, py) {
  if (px < 0 || px >= mapWidth || py < 0 || py >= mapHeight) return 0;
  const i = (py * mapWidth + px) * 4;
  const r = collisionData[i], g = collisionData[i + 1], b = collisionData[i + 2];
  const t = getTerrainType(r, g, b);

  if (t === "ROAD") return 1;
  if (t === "TRANSITION") return 2;
  if (t === "GRASS") {
    // getTerrainType() also calls olive-coloured patches "GRASS". On
    // collisionmap7777.png plain lawn is rgb(50,120,50) and the olive patches
    // are about rgb(78,122,39), so only r >= 64 is treated as solid.
    return r >= 64 ? 0 : 3;
  }
  return 0; // BLOCKED: buildings, river, black outlines
}

// Ground under a point, as seen by a recovering vehicle:
// 0 = solid (building, river, tree, outside map), 1 = road, 2 = road-edge line
// or thin outline, 3 = open grass. Buildings, trees and the river are large
// masses, but the map also has 1-4 px outlines (curb lines) that are not
// obstacles. A hard pixel therefore only counts as solid when it is also hard
// 2 px to the left, right, above and below; thinner lines are treated as edge.
function sbRecGround(x, y) {
  if (!collisionData || mapWidth === 0) return 0;
  const px = Math.floor(x);
  const py = Math.floor(y);
  if (px < 0 || px >= mapWidth || py < 0 || py >= mapHeight) return 0;

  const g = sbRecRaw(px, py);
  if (g !== 0) return g;
  if (sbRecRaw(px - 2, py) === 0 && sbRecRaw(px + 2, py) === 0 &&
      sbRecRaw(px, py - 2) === 0 && sbRecRaw(px, py + 2) === 0) return 0;
  return 2;
}

// How many of the 9 footprint sample points (4 corners, 4 edge midpoints, centre)
// of a car at (x, y) facing `angle` (sprite angle) are on blocked ground.
function sbRecBlockedCount(x, y, car, angle) {
  const heading = angle - Math.PI / 2;
  const fx = Math.cos(heading), fy = Math.sin(heading);
  const sx = -fy, sy = fx;
  const hl = Math.max(5, (car.length || 28) * SB_REC_FOOTPRINT);
  const hw = Math.max(5, (car.width || 16) * SB_REC_FOOTPRINT);
  let n = 0;
  for (let f = -1; f <= 1; f++) {
    for (let s = -1; s <= 1; s++) {
      if (sbRecGround(x + fx * hl * f + sx * hw * s, y + fy * hl * f + sy * hw * s) === 0) n++;
    }
  }
  return n;
}

// Nearest non-blocked point within maxR (used only to creep out of an obstacle).
function sbRecNearestOpen(x, y, maxR) {
  for (let r = 4; r <= maxR; r += 4) {
    const steps = Math.max(8, Math.floor((r * Math.PI * 2) / 6));
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
      if (sbRecGround(px, py) !== 0) return { x: px, y: py };
    }
  }
  return null;
}

// Breadth-first search over a SB_REC_CELL grid. A cell is passable only if its
// centre AND eight points on a circle of radius `clr` around it are not blocked.
// With clr = the car's half-diagonal the whole footprint fits at any heading, so
// the path keeps a margin from buildings, trees and the river. Returns waypoints
// (world px) from the car to the nearest ROAD cell, or null if none is reachable
// inside `radius`. Blocked cells are never entered and diagonals never cut a
// blocked corner.
function sbRecFindPath(car, radius, clr) {
  const cs = SB_REC_CELL;
  const R = Math.ceil(radius / cs);
  const W = 2 * R + 1;
  const ox = Math.floor(car.x / cs) - R;
  const oy = Math.floor(car.y / cs) - R;
  const dg = clr * 0.7071;

  const memo = new Int8Array(W * W);        // 0 unknown, 1 passable, 2 blocked
  const passable = (cx, cy) => {
    const lx = cx - ox, ly = cy - oy;
    if (lx < 0 || ly < 0 || lx >= W || ly >= W) return false;
    const k = ly * W + lx;
    if (memo[k]) return memo[k] === 1;
    const wx = cx * cs + cs / 2, wy = cy * cs + cs / 2;
    const ok =
      sbRecGround(wx, wy) !== 0 &&
      sbRecGround(wx - clr, wy) !== 0 && sbRecGround(wx + clr, wy) !== 0 &&
      sbRecGround(wx, wy - clr) !== 0 && sbRecGround(wx, wy + clr) !== 0 &&
      sbRecGround(wx - dg, wy - dg) !== 0 && sbRecGround(wx + dg, wy - dg) !== 0 &&
      sbRecGround(wx - dg, wy + dg) !== 0 && sbRecGround(wx + dg, wy + dg) !== 0;
    memo[k] = ok ? 1 : 2;
    return ok;
  };

  const sx = Math.floor(car.x / cs), sy = Math.floor(car.y / cs);
  const prev = new Int32Array(W * W).fill(-2);
  const queue = new Int32Array(W * W);
  let qh = 0, qt = 0;
  const sk = (sy - oy) * W + (sx - ox);
  prev[sk] = -1;
  queue[qt++] = sk;

  const DX = [1, -1, 0, 0, 1, 1, -1, -1];
  const DY = [0, 0, 1, -1, 1, -1, 1, -1];
  let goal = -1;

  while (qh < qt) {
    const k = queue[qh++];
    const cx = (k % W) + ox, cy = ((k / W) | 0) + oy;

    // Goal: a road cell (never the start cell itself, which is off-road).
    if (k !== sk && sbRecGround(cx * cs + cs / 2, cy * cs + cs / 2) === 1) { goal = k; break; }

    for (let d = 0; d < 8; d++) {
      const nx = cx + DX[d], ny = cy + DY[d];
      const lx = nx - ox, ly = ny - oy;
      if (lx < 0 || ly < 0 || lx >= W || ly >= W) continue;
      const nk = ly * W + lx;
      if (prev[nk] !== -2) continue;
      if (!passable(nx, ny)) continue;
      if (d >= 4 && (!passable(cx + DX[d], cy) || !passable(cx, cy + DY[d]))) continue; // no corner cutting
      prev[nk] = k;
      queue[qt++] = nk;
    }
  }
  if (goal < 0) return null;

  const path = [];
  for (let k = goal; k !== -1; k = prev[k]) {
    path.push({ x: ((k % W) + ox) * cs + cs / 2, y: (((k / W) | 0) + oy) * cs + cs / 2 });
  }
  path.reverse();
  path.shift(); // drop the start cell (the car is already there)
  return path.length ? path : null;
}

// === IMPROVED DYNAMIC CAR CLASS WITH OBSTACLE AVOIDANCE & DECOUPLED PLAYER CONTROLS ===
class Car {
  constructor(id, x, y, color, isPolice = false, type = null) {
    this.id = id;
    this.x = x;
    this.y = y;
    this.isPolice = isPolice;
    this.color = isPolice ? "#111111" : color; // Black body for police cars
    this.isTaxi = false;
    this.ownerType = isPolice ? "police" : "civilian";
    // --- POLICE SIREN SYSTEM PROPERTIES ---
    this.sirenState = 0; 
    this.sirenAudio = null;
    this.sirenBoostTimer = 0; // Duration left for temporary speed boost
    this.sirenCooldownTimer = 1800 + Math.random() * 2400; // ~30 to 70s until random AI siren


    // --- 1. DETERMINE VEHICLE TYPE ---
    // --- 1. DETERMINE VEHICLE TYPE ---
if (this.isPolice) {
  // Police can use sedans or SUVs.
  this.type = type === "Ranger, SUV"
    ? "Ranger, SUV"
    : "Commuter, Sedan";
} else if (type) {
  this.type = type;
} else {
      const roll = Math.random();
      if (roll < 0.25) {
        this.type = "Commuter, Sedan";
      } else if (roll < 0.45) {
        this.type = "Ranger, SUV";
      } else if (roll < 0.65) {
        this.type = "Sprint, Hatchback";
      } else if (roll < 0.80) {
        this.type = "Porter, Van";
      } else if (roll < 0.92) {
        this.type = "Hauler, Truck";
      } else {
        this.type = "Falcon, Sports";
      }
    }

    // --- 2. CONFIGURE DYNAMIC STATS & SIZES ---
    if (this.type === "Hauler, Truck") {
      this.width = 23;
      this.length = 56;
      this.baseSpeed = 0.9 + Math.random() * 0.4;
      this.turnSpeed = 0.022;
      this.sensorLength = 55;
    } else if (this.type === "Porter, Van") {
      this.width = 21;
      this.length = 44;
      this.baseSpeed = 1.0 + Math.random() * 0.4;
      this.turnSpeed = 0.028;
      this.sensorLength = 45;
    } 
else if (this.type === "Ranger, SUV") {
    this.width = 20;
    this.length = 36;
    this.baseSpeed = 1.1 + Math.random() * 0.4;
    this.turnSpeed = 0.035;
    this.sensorLength = 40;
}
else if (this.type === "Sprint, Hatchback") {
      this.width = 15;
      this.length = 25;
      this.baseSpeed = 1.0 + Math.random() * 0.3;
      this.turnSpeed = 0.055;
      this.sensorLength = 35;
    } else if (this.type === "Falcon, Sports") {
      this.width = 15;
      this.length = 26;
      this.baseSpeed = 2.0 + Math.random() * 0.7;
      this.turnSpeed = 0.08;
      this.sensorLength = 35;
    } else {
      this.type = "Commuter, Sedan";
      this.width = 16;
      this.length = 28;
      this.baseSpeed = 1.2 + Math.random() * 0.5;
      this.turnSpeed = 0.05;
      this.sensorLength = 35;
    }

    // --- Vehicle Health System ---
    this.health = 250;
    this.maxHealth = 250;
    this.exploded = false;
    this.damageParticles = [];
    // Punctured-tyre spark animation.
this.punctureSparks = [];
this.punctureSparkTimer = 0;
this.punctureSparkSide =
    Math.random() < 0.5 ? -1 : 1;

    if (this.type === "Hauler, Truck") { this.weightMultiplier = 4.0; }
    else if (this.type === "Porter, Van") { this.weightMultiplier = 2.6; }
    else if (this.type === "Ranger, SUV") { this.weightMultiplier = 2.5; }
    else if (this.type === "Commuter, Sedan") { this.weightMultiplier = 1.5; }
    else if (this.type === "Falcon, Sports") { this.weightMultiplier = 1.2; }
    else { this.weightMultiplier = 1.0; }

    this.speed = this.baseSpeed;
    this.angle = Math.random() * Math.PI * 2;

    this.lastX = x;
    this.lastY = y;
    this.stuckTimer = 0;
    this.recentlyJackedTimer = 0;
    this.isParked = false;
    this.hasDriver = true;
  }

  checkRayWalkable(originX, originY, angleOffset, distance) {
    let checkAngle = this.angle + angleOffset - Math.PI / 2;
    let midX = originX + Math.cos(checkAngle) * (distance * 0.5);
    let midY = originY + Math.sin(checkAngle) * (distance * 0.5);
    let farX = originX + Math.cos(checkAngle) * distance;
    let farY = originY + Math.sin(checkAngle) * distance;

    return isAICarWalkable(midX, midY) && isAICarWalkable(farX, farY);
  }

  setSirenState(state) {
    this.sirenState = state;

    if (this.sirenAudio) {
      this.sirenAudio.pause();
      this.sirenAudio.currentTime = 0;
      this.sirenAudio = null;
    }

    let url = null;
    if (this.sirenState === 1) url = sirenWailUrl;
    else if (this.sirenState === 2) url = sirenYelpUrl;

      if (url) {
    this.sirenAudio = new Audio(url);
    this.sirenAudio.loop = true;
    this.sirenAudio.volume = 0.5; // Set volume higher than 0 so it's audible!
    this.sirenAudio.play().catch(() => {});
      }
  }

  stopSiren() {
    this.setSirenState(0);
    this.sirenBoostTimer = 0;
  }
  // Moves an off-map vehicle to the nearest healthy road point, facing along
  // the road, with its driving state reset to normal.
  sbRespawnOnNearestRoad(cars) {
    // Start the search from the closest point inside the map.
    const startX = Math.min(Math.max(this.x, 0), mapWidth - 1);
    const startY = Math.min(Math.max(this.y, 0), mapHeight - 1);

    let spot = null;
    for (let attempt = 0; attempt < 5 && !spot; attempt++) {
      const cand = npcFindHealthyRoadNear(startX, startY);
      if (!cand) break;

      // Don't drop the car on top of another vehicle.
      let clear = true;
      if (cars && cars.length) {
        for (let i = 0; i < cars.length; i++) {
          const o = cars[i];
          if (!o || o === this || o.exploded) continue;
          const ox = o.x - cand.x;
          const oy = o.y - cand.y;
          if (ox * ox + oy * oy < 45 * 45) { clear = false; break; }
        }
      }
      if (clear) spot = cand;
    }

    if (!spot) spot = getRandomRoadPosition();

    // Face along the road: pick the direction with the longest unbroken road.
    let bestDir = 0;
    let bestRun = -1;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      let run = 0;
      for (let d = 8; d <= 120; d += 8) {
        if (!isRoadColor(spot.x + Math.cos(a) * d, spot.y + Math.sin(a) * d)) break;
        run = d;
      }
      if (run > bestRun) { bestRun = run; bestDir = a; }
    }

    this.x = spot.x;
    this.y = spot.y;
    this.angle = bestDir + Math.PI / 2; // sprite angle = heading + 90deg

    // Normal driving state.
    this.speed = this.baseSpeed;
    this.reverseTimer = 0;
    this.stuckTimer = 0;
    this.turnDirection = Math.random() < 0.5 ? 1 : -1;
    this.lastX = this.x;
    this.lastY = this.y;
    this._sbOffMapSince = 0;
    this._aiLodAccumulatedDt = 0;
    this._aiLodFrameCounter = 0;
  }

  // Is moving this car to (nx, ny) facing `angle` acceptable while recovering?
  // Accepts a clear footprint, or a move that does not make an existing overlap worse.
  sbRecStepOk(nx, ny, angle) {
    const newBlocked = sbRecBlockedCount(nx, ny, this, angle);
    if (newBlocked === 0) return true;
    const curBlocked = sbRecBlockedCount(this.x, this.y, this, this.angle);
    return curBlocked > 0 && newBlocked <= curBlocked && sbRecGround(nx, ny) !== 0;
  }

  // Move one step at signed `spd`, trying each steering delta in turn and taking the
  // first one whose footprint is acceptable. Returns true if the car moved.
  sbRecTryMove(spd, deltas, dt) {
    for (let i = 0; i < deltas.length; i++) {
      const na = this.angle + deltas[i];
      const fa = na - Math.PI / 2;
      const nx = this.x + Math.cos(fa) * spd * dt;
      const ny = this.y + Math.sin(fa) * spd * dt;
      if (this.sbRecStepOk(nx, ny, na)) { this.angle = na; this.x = nx; this.y = ny; return true; }
    }
    return false;
  }

  // Road-only recovery. Returns true if it handled this frame (the caller must
  // return), false if the car is only briefly on a road-edge line and normal
  // driving should carry on. Phase 1: reverse slowly (2 s max). Phase 2: BFS
  // path to the nearest road tile through non-blocked ground only.
  sbRunRecovery(dt) {
    let rec = this._sbRec;
    const ground = sbRecGround(this.x, this.y);

    if (!rec) {
      // Lane markings / road-edge lines read as "not road" for a few frames.
      // Ignore those so cars crossing a line don't start a recovery.
      this._sbRecEdgeTime = (this._sbRecEdgeTime || 0) + dt;
      if (ground === 2 && this._sbRecEdgeTime < 20) return false;
      rec = this._sbRec = {
        phase: 'REVERSE', t: 0, path: null, idx: 0,
        cool: 0, backoff: 0, fails: 0, px: this.x, py: this.y, pt: 0
      };
    }

    const base = this.baseSpeed;
    const wrap = (a) => { while (a < -Math.PI) a += Math.PI * 2; while (a > Math.PI) a -= Math.PI * 2; return a; };
    rec.t += dt;

    // Already inside an obstacle (should not happen any more): drive out slowly
    // by the shortest way to open ground. No teleport, no hiding.
    if (ground === 0) {
      const o = sbRecNearestOpen(this.x, this.y, 64);
      if (o) {
        const diff = wrap(Math.atan2(o.y - this.y, o.x - this.x) + Math.PI / 2 - this.angle);
        this.angle += Math.sign(diff) * Math.min(Math.abs(diff), this.turnSpeed * SB_REC_TURN_SCALE * dt);
        this.speed = base * 0.25;
        const fa0 = this.angle - Math.PI / 2;
        this.x += Math.cos(fa0) * this.speed * dt;
        this.y += Math.sin(fa0) * this.speed * dt;
        return true;
      }
    }

    // PHASE 1: reverse straight back (the way it came), slowly, collision-checked.
    if (rec.phase === 'REVERSE') {
      if (rec.t >= SB_REC_REVERSE_FRAMES) {
        rec.phase = 'PATH';
      } else {
        this.speed = -base * 0.25;
        if (this.sbRecTryMove(this.speed, [0], dt)) return true;   // straight back, the way it came
        rec.phase = 'PATH';   // reverse is blocked, so it is not working
        this.speed = 0;
      }
    }

    // PHASE 2: short checked back-off before a re-plan (never through a blocked tile).
    if (rec.backoff > 0) {
      rec.backoff -= dt;
      this.speed = -base * 0.25;
      const t = this.turnSpeed * SB_REC_TURN_SCALE * dt;
      const dir = rec.fails % 2 ? 1 : -1;              // alternate the steering lock
      if (!this.sbRecTryMove(this.speed, [0, dir * t, -dir * t], dt)) rec.backoff = 0;
      if (rec.backoff <= 0) { rec.path = null; this.speed = 0; }
      return true;
    }

    // PHASE 2: (re)plan on road-only BFS, widening the search if needed.
    if (!rec.path || rec.idx >= rec.path.length) {
      if (rec.cool > 0) { rec.cool -= dt; this.speed = 0; return true; }
      rec.path = null;
      // Widest margin first (half-diagonal of the car), tighter only if no wide path exists.
      const hl = Math.max(5, (this.length || 28) * SB_REC_FOOTPRINT), hw = Math.max(5, (this.width || 16) * SB_REC_FOOTPRINT);
      const clearances = [Math.hypot(hl, hw) + 1, hw + 2, 3];
      const radii = [320, 640, 1200];
      for (let c = 0; c < clearances.length && !rec.path; c++) {
        for (let i = 0; i < radii.length && !rec.path; i++) rec.path = sbRecFindPath(this, radii[i], clearances[c]);
      }
      rec.idx = 0;
      if (!rec.path) {            // nothing reachable yet: wait, nudge back, try again
        rec.fails++;
        rec.cool = 30;
        rec.backoff = 20;
        this.speed = 0;
        return true;
      }
    }

    // Follow the path: slow, wide turns, aim a little ahead of the next waypoint.
    const path = rec.path;
    while (rec.idx < path.length - 1 && Math.hypot(path[rec.idx].x - this.x, path[rec.idx].y - this.y) < 12) rec.idx++;
    let li = rec.idx;
    while (li < path.length - 1 && Math.hypot(path[li].x - this.x, path[li].y - this.y) < 28) li++;
    const tgt = path[li];

    const diff = wrap(Math.atan2(tgt.y - this.y, tgt.x - this.x) + Math.PI / 2 - this.angle);
    const maxTurn = this.turnSpeed * SB_REC_TURN_SCALE * dt;
    const turn = Math.sign(diff) * Math.min(Math.abs(diff), maxTurn);

    const targetSpeed = base * SB_REC_SPEED_SCALE * Math.max(0.3, 1 - Math.abs(diff) / 1.2);
    if (this.speed < targetSpeed) this.speed = Math.min(targetSpeed, this.speed + 0.03 * dt);
    else this.speed = Math.max(targetSpeed, this.speed - 0.06 * dt);
    if (this.speed < 0) this.speed = 0;

    // Preferred: turn toward the waypoint. Otherwise straight, otherwise the other way.
    // Every option is footprint-checked, so none can enter a blocked tile.
    if (!this.sbRecTryMove(this.speed, [turn, 0, -Math.sign(diff || 1) * maxTurn], dt)) {
      // Every option would touch a blocked tile: stop, back off, recalculate.
      this.speed = 0;
      rec.backoff = 25;
      rec.fails++;
    }

    // Progress watchdog: no real movement for 3 s means re-plan.
    rec.pt += dt;
    if (rec.pt > 180) {
      if (Math.hypot(this.x - rec.px, this.y - rec.py) < 12) { rec.backoff = 30; rec.path = null; rec.fails++; }
      rec.px = this.x; rec.py = this.y; rec.pt = 0;
    }
    return true;
  }

  updateAI(dt, player, npcs, cars) {
    // --- DECOUPLE PLAYER & EMPTY CARS FROM AI CONTROL ---
if (this.isParked || this.health <= 0 || this.exploded || !this.hasDriver) return;

// Active police units are controlled exclusively by updatePoliceStage4A().
if (
    this.isPolice &&
    this.policeState &&
    this.policeState !== "PATROL"
) {
    return;
}

if (typeof playerCar !== 'undefined' && playerCar && this.id === playerCar.id) return;
    // --- AI POLICE RANDOM YELP & SPEED BOOST ---
    if (this.isPolice && (!playerCar || playerCar.id !== this.id)) {
      if (this.sirenBoostTimer > 0) {
        this.sirenBoostTimer -= dt;
        if (this.sirenBoostTimer <= 0) {
          this.stopSiren();
          this.sirenCooldownTimer = 1800 + Math.random() * 2400; // Reset cooldown
        }
      } else {
        this.sirenCooldownTimer -= dt;
        if (this.sirenCooldownTimer <= 0) {
          this.sirenBoostTimer = 3600 + Math.random() * 3600; // 60 to 120 seconds
          this.setSirenState(2); // Yelp sound
        }
      }
    }

    // Apply speed modifier when boosted
    const boostMultiplier = (this.sirenBoostTimer > 0) ? 1.6 : 1.0;
    const currentBaseSpeed = this.baseSpeed * boostMultiplier;

    // --- INITIALIZE AI STATE VARIABLES ---
    if (this.stuckTimer === undefined) this.stuckTimer = 0;
    if (this.reverseTimer === undefined) this.reverseTimer = 0;
    if (this.turnDirection === undefined) this.turnDirection = 1;
    if (this.lastX === undefined) this.lastX = this.x;
    if (this.lastY === undefined) this.lastY = this.y;

    const forwardAngle = this.angle - Math.PI / 2;

    // --- OFF-MAP SAFETY CHECK (staggered, off-road vehicles only) ---
    // Runs once every 15 frames per vehicle, offset by vehicle id so the
    // cars never all check on the same frame. Vehicles that are on a road
    // skip this completely. Bounds are 4 plain comparisons, no distance math.
    {
      const sbFrameCount = window.frameCount || 0;
      const sbVehicleIndex = Number.isFinite(this.id) ? this.id : 0;

      if (
        (sbFrameCount + sbVehicleIndex) % 15 === 0 &&
        !this.isTaxi &&
        typeof isRoadColor === 'function' &&
        mapWidth > 0 &&
        !isRoadColor(this.x, this.y)
      ) {
        // Also covers a recovering car wedged against the map border, where
        // part of its footprint is outside the map and it cannot steer out.
        const sbEdge = this._sbRec ? 40 : 0;
        if (this.x < sbEdge || this.x > mapWidth - sbEdge ||
            this.y < sbEdge || this.y > mapHeight - sbEdge) {
          // Respawn right away if the player can't see it; if it is on screen,
          // give it up to 3 seconds to come back before it is respawned.
          const sbNow = performance.now();
          if (!this._sbOffMapSince) this._sbOffMapSince = sbNow;

          const sbVisible =
            typeof isEntityOnScreen === 'function' && isEntityOnScreen(this, 150);

          if (!sbVisible || sbNow - this._sbOffMapSince > 3000) {
            this.sbRespawnOnNearestRoad(cars);
            return;
          }
        } else {
          this._sbOffMapSince = 0;
        }
      }
    }

    // --- REVERSING STATE (STUCK ESCAPE MANEUVER) ---
    if (this.reverseTimer > 0) {
        this.reverseTimer -= dt;

        this.speed = -this.baseSpeed * 0.4;
        const sbNewAngle = this.angle + 0.035 * this.turnDirection * dt;

        // Reversing used to move with no terrain check at all, which drove cars
        // into buildings, trees and the river. Only move onto ground that is
        // not blocked; otherwise end the reverse instead of cutting through.
        const sbRevX = this.x + Math.cos(forwardAngle) * (this.speed * dt);
        const sbRevY = this.y + Math.sin(forwardAngle) * (this.speed * dt);
        if (this.sbRecStepOk(sbRevX, sbRevY, sbNewAngle)) {
            this.angle = sbNewAngle;
            this.x = sbRevX;
            this.y = sbRevY;
        } else {
            this.reverseTimer = 0;
        }

        this.lastX = this.x;
        this.lastY = this.y;

        if (this.reverseTimer <= 0) {
            this.reverseTimer = 0;
            this.stuckTimer = 0;
            this.speed = 0;
        }
        return;
    }

    // --- OFF-ROAD VEHICLE RECOVERY MANEUVER ---
    // Road-only recovery (see sbRunRecovery): reverse slowly for up to 2 s, then
    // follow a BFS path over non-blocked ground to the nearest road tile. Never
    // enters building / tree / river tiles, never teleports. Normal driving
    // resumes the moment the car's centre is on a road tile again.
    const currentlyOnRoad = typeof isRoadColor === 'function' && isRoadColor(this.x, this.y);

    if (currentlyOnRoad) {
      if (this._sbRec) {
        this._sbRec = null;                         // exit recovery mode
        if (this.speed < 0) this.speed = 0;
      }
      this._sbRecEdgeTime = 0;
    } else if (typeof sbRecFindPath === 'function' && this.sbRunRecovery(dt)) {
      return;
    }

    // --- DYNAMIC OBSTACLE DETECTION (PLAYER, NPCS, CARS) ---
    let obstacleInFront = false;
    let avoidLeft = false;
    let avoidRight = false;
    const detectDist = (this.sensorLength || 40) + Math.max(0, this.speed * 12);

    
    // Cache the forward vector once per vehicle update.
    const forwardX = Math.cos(forwardAngle);
    const forwardY = Math.sin(forwardAngle);
    const coneSlope = Math.tan(0.7);

    const checkObstacle = (obsX, obsY, obsRadius) => {
        const dx = obsX - this.x;
        const dy = obsY - this.y;
        const range = detectDist + obsRadius;

        // Fast rejection: outside the sensor's bounding square.
        if (Math.abs(dx) >= range || Math.abs(dy) >= range) {
            return;
        }

        // Avoid square roots for distance comparisons.
        const distSquared = dx * dx + dy * dy;

        if (distSquared <= 0 || distSquared >= range * range) {
            return;
        }

        // Check the forward detection cone without atan2()
        // or angle-normalization loops.
        const forwardDot = dx * forwardX + dy * forwardY;

        if (forwardDot <= 0) return;

        const cross = forwardX * dy - forwardY * dx;

        if (Math.abs(cross) < coneSlope * forwardDot) {
            obstacleInFront = true;

            if (cross < 0) {
                avoidRight = true;
            } else {
                avoidLeft = true;
            }
        }
    };

    if (typeof player !== 'undefined' && player && (!playerCar || playerCar.id !== this.id)) {
        checkObstacle(player.x, player.y, 16);
    }

   
    // NPC avoidance is only needed for vehicles currently visible to the player.
    // Keep the original behavior if the viewport helper is unavailable.
    const shouldCheckNpcObstacles =
        typeof isEntityOnScreen !== 'function' || isEntityOnScreen(this);

    if (shouldCheckNpcObstacles && npcs && npcs.length) {
        for (let i = 0; i < npcs.length; i++) {
            let npc = npcs[i];
            if (!npc.isPassenger) {
                checkObstacle(npc.x, npc.y, 14);
            }
        }
    } 

    if (cars && cars.length) {
        for (let i = 0; i < cars.length; i++) {
            let other = cars[i];
            if (other.id !== this.id && !other.exploded) {
                checkObstacle(other.x, other.y, (other.length || 30) * 0.5);
            }
        }
    }

    // Intact police roadblock barricades — civilians slow/steer away.
    if (
        typeof roadblockState !== "undefined" &&
        roadblockState.barricades &&
        roadblockState.barricades.length
    ) {
        for (let bi = 0; bi < roadblockState.barricades.length; bi++) {
            const barr = roadblockState.barricades[bi];
            if (!barr.intact) continue;
            checkObstacle(barr.x, barr.y, Math.max(barr.length, barr.thickness) * 0.55);
        }
    }

    // --- ROAD SENSORS ---
    const probeDist = 35;
    const frontX = this.x + Math.cos(forwardAngle) * probeDist;
    const frontY = this.y + Math.sin(forwardAngle) * probeDist;

    const leftX = this.x + Math.cos(forwardAngle - 0.4) * probeDist;
    const leftY = this.y + Math.sin(forwardAngle - 0.4) * probeDist;

    const rightX = this.x + Math.cos(forwardAngle + 0.4) * probeDist;
    const rightY = this.y + Math.sin(forwardAngle + 0.4) * probeDist;

    const frontRoad = typeof isRoadColor === 'function' ? isRoadColor(frontX, frontY) : true;
    const leftRoad  = typeof isRoadColor === 'function' ? isRoadColor(leftX, leftY)   : true;
    const rightRoad = typeof isRoadColor === 'function' ? isRoadColor(rightX, rightY)  : true;

    // --- STEERING & SPEED CONTROL ---
    if (obstacleInFront) {
        this.speed = Math.max(0, this.speed - 0.08 * dt);

        if (avoidRight && rightRoad) {
            this.angle += 0.035 * dt;
        } else if (avoidLeft && leftRoad) {
            this.angle -= 0.035 * dt;
        }
    } else if (!frontRoad || !leftRoad || !rightRoad) {
        if (!leftRoad && rightRoad) {
            this.angle += 0.04 * dt;
        } else if (!rightRoad && leftRoad) {
            this.angle -= 0.04 * dt;
        } else {
            this.angle += 0.04 * this.turnDirection * dt;
        }
        this.speed = Math.max(0.4, this.speed * 0.95);
    } else {
        if (this.speed < this.baseSpeed) {
            this.speed += 0.04 * dt;
        }
    }

    // --- POSITION & STUCK CALCULATION ---
    let nextX = this.x + Math.cos(forwardAngle) * (this.speed * dt);
    let nextY = this.y + Math.sin(forwardAngle) * (this.speed * dt);

    let distMoved = Math.hypot(nextX - this.lastX, nextY - this.lastY);

    if (distMoved < 0.12 && (this.speed > 0.1 || obstacleInFront)) {
        this.stuckTimer += 1 * dt;
    } else {
        this.stuckTimer = Math.max(0, this.stuckTimer - 0.5 * dt);
    }

    this.lastX = this.x;
    this.lastY = this.y;

    this.x = nextX;
    this.y = nextY;

    if (this.stuckTimer > 50) {
        this.reverseTimer = 45;
        this.stuckTimer = 0;
        this.turnDirection = Math.random() < 0.5 ? 1 : -1;
    }
  }

  draw(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.angle);

    // Body, glass, wheels and details (cached sprite). Dents below 60% health.
    const sbState = this.exploded ? 2 : this.health < this.maxHealth * 0.6 ? 1 : 0;
    ctx.drawImage(
      sbCarSprite(this, sbState),
      -this.width / 2 - SB_CAR_PAD,
      -this.length / 2 - SB_CAR_PAD,
      this.width + SB_CAR_PAD * 2,
      this.length + SB_CAR_PAD * 2
    );

    if (!this.exploded && sbQualityOn("vehicleEffects")) sbDrawCarReflections(ctx, this);

    // Daytime shadow lighting: darken the vehicle only (smoke / sparks below stay as they are).
    if (window.ShadowLighting) {
      const sh = ShadowLighting.car(this);
      if (sh > 0.01) {
        ctx.fillStyle = ShadowLighting.style(sh);
        ctx.fill(sbCarShape(this).silhouette);
      }
    }

    // Damage smoke visuals (Settings > Quality > Vehicle effects; sbDs = 60 Hz frames per draw)
const sbFxOn = sbQualityOn("vehicleEffects");
const sbDs = window.sbDrawStep || 1;
if (sbFxOn && this.health < 60 && !this.exploded) {
  if (!this.damageParticles) this.damageParticles = [];

  if (Math.random() < 0.15 * sbDs) {
    this.damageParticles.push({
      x: (Math.random() - 0.5) * 8,
      y: -this.length / 3,
      life: 1.0
    });
  }

  for (let i = this.damageParticles.length - 1; i >= 0; i--) {
    let p = this.damageParticles[i];

    p.life -= 0.03 * sbDs;
    p.y -= 0.5 * sbDs;
    p.x += (Math.random() - 0.5) * 1.5 * sbDs;

    if (p.life <= 0) {
      this.damageParticles.splice(i, 1);
      continue;
    }

    ctx.fillStyle =
      `rgba(80, 80, 80, ${p.life})`;

    ctx.beginPath();
    ctx.arc(
      p.x,
      p.y,
      6,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }
}
    // Punctured tyre sparks while the car is moving.
if (
    sbFxOn &&
    this.tirePunctured &&
    !this.exploded &&
    Math.abs(this.speed) > 0.35
) {
    this.punctureSparkTimer -= 1 * sbDs;

    if (this.punctureSparkTimer <= 0) {
        this.punctureSparkTimer =
            18 + Math.random() * 28;

        const wheelX =
            this.punctureSparkSide *
            (this.width * 0.42);

        const wheelY =
            this.length * 0.30;

        this.punctureSparks.push({
            x: wheelX,
            y: wheelY,
            vx: (Math.random() - 0.5) * 1.4,
            vy: 0.5 + Math.random() * 1.2,
            life: 1
        });
    }

    for (
        let i = this.punctureSparks.length - 1;
        i >= 0;
        i--
    ) {
        const spark = this.punctureSparks[i];

        spark.x += spark.vx * sbDs;
        spark.y += spark.vy * sbDs;
        spark.vy += 0.05 * sbDs;
        spark.life -= 0.12 * sbDs;

        if (spark.life <= 0) {
            this.punctureSparks.splice(i, 1);
            continue;
        }

        ctx.strokeStyle =
            `rgba(255, 190, 40, ${spark.life})`;

        ctx.lineWidth = 1.2;
        ctx.beginPath();

        ctx.moveTo(
            spark.x,
            spark.y
        );

        ctx.lineTo(
            spark.x - spark.vx * 3,
            spark.y - spark.vy * 3
        );

        ctx.stroke();
    }
}    ctx.restore();
  }  
  drawLights(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.angle);
    // Explosion fire — drawn here so it appears above the night overlay.
// (Settings > Quality > Vehicle effects; sbDs = 60 Hz frames per draw)
const sbFxOnL = sbQualityOn("vehicleEffects");
const sbDsL = window.sbDrawStep || 1;
if (sbFxOnL && this.exploded) {
  if (!this.damageParticles) {
    this.damageParticles = [];
  }

  if (Math.random() < 0.4 * sbDsL) {
    this.damageParticles.push({
      x: (Math.random() - 0.5) * 8,
      y: -this.length / 3,
      life: 1.0
    });
  }

  for (let i = this.damageParticles.length - 1; i >= 0; i--) {
    const p = this.damageParticles[i];

    p.life -= 0.03 * sbDsL;
    p.y -= 0.5 * sbDsL;
    p.x += (Math.random() - 0.5) * 1.5 * sbDsL;

    if (p.life <= 0) {
      this.damageParticles.splice(i, 1);
      continue;
    }

    ctx.fillStyle =
      `rgba(255, ${Math.floor(p.life * 150)}, 0, ${p.life})`;

    ctx.beginPath();
    ctx.arc(
      p.x,
      p.y,
      4,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }
}

    // --- POLICE SIREN ANIMATION & GLOW EFFECT ---
    if (this.isPolice) {
        const isFlashing = this.sirenState > 0 && !this.exploded;
        const flashSpeed = this.sirenState === 2 ? 80 : 160;
        const flashPhase = Math.floor(Date.now() / flashSpeed) % 2 === 0;
        const bulbAlpha = 0.95;
        const glowAlpha = 0.70;
        const glowRadius = 45;

        // Lightbar bulbs
        let leftColor = `rgba(255, 30, 30, ${bulbAlpha})`;
        let rightColor = `rgba(30, 100, 255, ${bulbAlpha})`;

        if (isFlashing) {
            leftColor = flashPhase
                ? `rgba(255, 30, 30, ${bulbAlpha})`
                : `rgba(30, 100, 255, ${bulbAlpha})`;

            rightColor = flashPhase
                ? `rgba(30, 100, 255, ${bulbAlpha})`
                : `rgba(255, 30, 30, ${bulbAlpha})`;
        }

        // Lightbar: housing, two lenses, centre speaker
        ctx.fillStyle = "#101216";
        ctx.fillRect(-this.width / 2 + 1.2, -2.6, this.width - 2.4, 5.2);
        ctx.fillStyle = this.exploded ? "#333333" : leftColor;
        ctx.fillRect(-this.width / 2 + 2, -2, this.width / 2 - 3, 4);
        ctx.fillStyle = this.exploded ? "#333333" : rightColor;
        ctx.fillRect(1, -2, this.width / 2 - 3, 4);
        ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
        ctx.fillRect(-this.width / 2 + 2.6, -1.5, this.width / 2 - 4.2, 0.9);
        ctx.fillRect(1.6, -1.5, this.width / 2 - 4.2, 0.9);

        // Radial glow
        if (isFlashing &&
    typeof isEntityOnScreen === 'function' &&
    isEntityOnScreen(this)) {
            ctx.save();

            const leftGlowColor = flashPhase
                ? `rgba(255, 0, 0, ${glowAlpha})`
                : `rgba(0, 100, 255, ${glowAlpha})`;

            const rightGlowColor = flashPhase
                ? `rgba(0, 100, 255, ${glowAlpha})`
                : `rgba(255, 0, 0, ${glowAlpha})`;

            const leftGlow = ctx.createRadialGradient(
                -this.width / 4, 0, 2,
                -this.width / 4, 0, glowRadius
            );

            leftGlow.addColorStop(0, leftGlowColor);
            leftGlow.addColorStop(1, "rgba(0, 0, 0, 0)");

            ctx.fillStyle = leftGlow;
            ctx.beginPath();
            ctx.arc(
                -this.width / 4,
                0,
                glowRadius,
                0,
                Math.PI * 2
            );
            ctx.fill();

            const rightGlow = ctx.createRadialGradient(
                this.width / 4, 0, 2,
                this.width / 4, 0, glowRadius
            );

            rightGlow.addColorStop(0, rightGlowColor);
            rightGlow.addColorStop(1, "rgba(0, 0, 0, 0)");

            ctx.fillStyle = rightGlow;
            ctx.beginPath();
            ctx.arc(
                this.width / 4,
                0,
                glowRadius,
                0,
                Math.PI * 2
            );
            ctx.fill();

            ctx.restore();
        }
    }

    // Headlights
    if (typeof ambientBrightness !== 'undefined' && ambientBrightness < 0.75 && !this.isParked && !this.exploded) {
      ctx.save();

      const headlightLength = 180;
      const beamSpread = this.width * 1.8;

      let beamGradient = ctx.createLinearGradient(
        0,
        -this.length / 2,
        0,
        -this.length / 2 - headlightLength
      );

      beamGradient.addColorStop(0, 'rgba(255, 255, 220, 0.85)');
      beamGradient.addColorStop(0.3, 'rgba(255, 255, 190, 0.45)');
      beamGradient.addColorStop(1, 'rgba(255, 255, 180, 0)');

      ctx.fillStyle = beamGradient;

      // Cones are clipped by the ray fan (OBJLIGHT) so light stops at the first
      // car / NPC / player / building each ray meets. No obstruction -> same
      // triangles as before.
      const olFans =
        (this._olHead && this._olFrame === OBJLIGHT.frame) ? this._olHead : null;

      if (olFans && (olFans.left.shortened || olFans.right.shortened)) {
        const cosA = Math.cos(this.angle), sinA = Math.sin(this.angle);
        const ay = -this.length / 2;

        ctx.beginPath();
        olTraceFan(ctx, olFans.left, this.x, this.y, cosA, sinA, -this.width / 3, ay);
        ctx.fill();

        ctx.beginPath();
        olTraceFan(ctx, olFans.right, this.x, this.y, cosA, sinA, this.width / 3, ay);
        ctx.fill();
      } else {
        // Left Headlight Cone
        ctx.beginPath();
        ctx.moveTo(-this.width / 3, -this.length / 2);
        ctx.lineTo(
          -this.width / 3 - beamSpread,
          -this.length / 2 - headlightLength
        );
        ctx.lineTo(
          this.width * 0.1,
          -this.length / 2 - headlightLength
        );
        ctx.closePath();
        ctx.fill();

        // Right Headlight Cone
        ctx.beginPath();
        ctx.moveTo(this.width / 3, -this.length / 2);
        ctx.lineTo(
          -this.width * 0.1,
          -this.length / 2 - headlightLength
        );
        ctx.lineTo(
          this.width / 3 + beamSpread,
          -this.length / 2 - headlightLength
        );
        ctx.closePath();
        ctx.fill();
      }

      // Focal point bulb glow
      ctx.fillStyle = "rgba(255, 255, 255, 0.95)";
      ctx.beginPath();
      ctx.arc(-this.width / 3, -this.length / 2, 2.5, 0, Math.PI * 2);
      ctx.arc(this.width / 3, -this.length / 2, 2.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    sbDrawTailLights(ctx, this);

    ctx.restore();
  }
}

//---NPC & CAR INITIALIZATION ---
let player = new Player(3058, 970);

let savedX = localStorage.getItem("gma_player_x");
let savedY = localStorage.getItem("gma_player_y");

if (savedX !== null && savedY !== null) {
    player.x = parseFloat(savedX);
    player.y = parseFloat(savedY);
}
let npcs = [];
let cars = [];

function initSpawns() {
  if (npcs.length > 0 || cars.length > 0) return;

  // Settings > Quality > NPC / car count. Read only here, when the world is first populated
  // (game start / load), so changing it mid-game never removes or adds anything on the spot;
  // it takes effect on the next load. LOW spawns about 40% fewer of each.
  const SB_LOW_COUNT = window.SBQuality && window.SBQuality.npcCarCount === "low";
  const NUM_NPCS = SB_LOW_COUNT ? 16 : 28;
  const NUM_CARS = SB_LOW_COUNT ? 18 : 30;

  const shirtColors = ["#3498db", "#e74c3c", "#2ecc71", "#f1c40f", "#9b59b6", "#e67e22", "#1abc9c", "#e84393"];
  const hairColors = ["#2d3436", "#4a3728", "#d35400", "#f39c12"];
  const skinColors = ["#ffdbac", "#f1c27d", "#e0ac69", "#c68642", "#8d5524"];
  const carColors = ["#e74c3c", "#3498db", "#2ecc71", "#f1c40f", "#9b59b6", "#ecf0f1", "#34495e"];

  // 1. Spawn NPCs
  for (let i = 0; i < NUM_NPCS; i++) {
    let pos = getRandomRoadPosition();
    let isPolice = Math.random() < 0.15; 

    npcs.push(new NPC(
      i, pos.x, pos.y,
      shirtColors[Math.floor(Math.random() * shirtColors.length)],
      hairColors[Math.floor(Math.random() * hairColors.length)],
      skinColors[Math.floor(Math.random() * skinColors.length)],
      isPolice
    ));
  }

  // 2. Load saved stolen cars (support current plural and legacy singular keys)
  let savedStolenCars = localStorage.getItem("stolen_cars");
  let savedStolenCar = localStorage.getItem("stolen car");
  try {
    let carDataList = savedStolenCars ? JSON.parse(savedStolenCars) : [];
    if (!Array.isArray(carDataList)) carDataList = [carDataList];
    if (carDataList.length === 0 && savedStolenCar) {
      carDataList = [JSON.parse(savedStolenCar)];
    }

    carDataList.forEach((carData, index) => {
      if (!carData || carData.x === undefined || carData.y === undefined) return;
      let stolenCar = new Car(
        carData.id ?? (8888 + index),
        carData.x,
        carData.y,
        carData.color || "#34495e",
        Boolean(carData.isPolice),
        carData.type || null
      );
      stolenCar.angle = carData.angle || 0;
stolenCar.isStolen = true;
stolenCar.hasDriver = false;
stolenCar.isParked = true;

// Restore the car's damage state from the previous session.
if (typeof carData.health === "number") {
    stolenCar.health = carData.health;
}

stolenCar.exploded = Boolean(carData.exploded);

// A destroyed stolen car must remain completely stationary.
if (stolenCar.health <= 0 || stolenCar.exploded) {
    stolenCar.health = 0;
    stolenCar.speed = 0;
    stolenCar.isParked = true;
    stolenCar.hasDriver = false;
}

cars.push(stolenCar);
    });
  } catch (e) {
    console.error("Failed to parse saved stolen car data:", e);
  }

  // 3. Spawn AI Cars
  for (let i = 0; i < NUM_CARS; i++) {
    let pos = getRandomRoadPosition();
      let isPolice = Math.random() < 0.17;
      let color = carColors[Math.floor(Math.random() * carColors.length)];

      // SUVs make up 35% of spawned police cars.
      let policeVehicleType =
        isPolice && Math.random() < 0.35
          ? "Ranger, SUV"
          : null;

      cars.push(
        new Car(i + 100, pos.x, pos.y, color, isPolice, policeVehicleType)
      );
  }
}


function tryInitSpawns() {
  if (
    !mapImage.complete ||
    mapWidth <= 0 ||
    !window.collisionData ||
    window.collisionData.length === 0
  ) {
    return;
  }

  initSpawns();
}

tryInitSpawns();

mapImage.addEventListener('load', tryInitSpawns);


// --- SPATIAL SOUND HELPER ---
function playSpatialSound(audioPool, eventX, eventY, maxVolume = 1.0, maxDistance = 400) {
    if (typeof player === 'undefined' || !player) {
        audioPool.play(maxVolume);
        return;
    }
    const dx = eventX - player.x;
    const dy = eventY - player.y;
    const distance = Math.sqrt(dx * dx + dy * dy);

    if (distance > maxDistance) return;

    const volume = maxVolume * (1 - distance / maxDistance);
    if (volume > 0.01) {
        audioPool.play(volume);
    }
}

function getSurfaceType(worldX, worldY) {
    if (typeof isInsideHouse !== 'undefined' && isInsideHouse) return 'road'; 
    if (typeof isInsideDealership !== 'undefined' && isInsideDealership) return 'road';
    if (typeof isStrictRoadColor === 'function' && isStrictRoadColor(worldX, worldY)) {
        return 'road';
    }
    if (typeof isRoadColor === 'function' && isRoadColor(worldX, worldY)) {
        return 'road';
    }
    return 'grass';
}

function handleFootstepSound(character, isPlayer, dt) {
    if (typeof gameActive !== 'undefined' && !gameActive) return;

    let isMoving = false;
    if (isPlayer) {
        isMoving = player.speed > 0.1;
    } else {
        isMoving = (character.speed && character.speed > 0.1 && !character.isPassenger);
    }

    if (!isMoving) return;
    if (isPlayer && playerCar) return;

    if (character.footstepTimer === undefined) {
        character.footstepTimer = 0;
    }

    character.footstepTimer += dt;
    const speed = Math.max(character.speed || 0, 0.1);

    const MIN_INTERVAL = 8;    // Fastest
    const MAX_INTERVAL = 30;  // Slowest
    const MAX_SPEED = 8;

    const strideInterval =
        MAX_INTERVAL -
        (Math.min(speed, MAX_SPEED) / MAX_SPEED) *
        (MAX_INTERVAL - MIN_INTERVAL);

    if (character.footstepTimer >= strideInterval) {
        character.footstepTimer = 0;
        let volume = 1.0; 

        if (!isPlayer) {
            if (typeof player !== 'undefined') {
                let dx = character.x - player.x;
                let dy = character.y - player.y;
                let distance = Math.sqrt(dx * dx + dy * dy);

                if (distance > 350) return; 
                volume = 0.65 * (1 - distance / 350); 
            } else {
                volume = 0.42;
            }
        }

        const surface = getSurfaceType(character.x, character.y);
        if (surface === 'road') {
            roadAudioPool.play(volume);
        } else {
            grassAudioPool.play(volume);
        }
    }
}
// --- EXHAUST SMOKE HELPER ---
function emitExhaustSmoke(car) {
    if (!sbQualityOn("vehicleEffects")) return;      // Settings > Quality > Vehicle effects
    if (!car || car.isParked || car.health <= 0 || car.exploded) return;

    // Position smoke at the rear bumper
    const backOffset = car.length / 2;
    const exhaustX = car.x - Math.cos(car.angle - Math.PI / 2) * backOffset;
    const exhaustY = car.y - Math.sin(car.angle - Math.PI / 2) * backOffset;

    // Darker smoke when accelerating; lighter smoke when idle or driving at top speed
    const isTopSpeed = Math.abs(car.speed) >= (car.baseSpeed * 2.5);
    const isDarkSmoke = car.isAccelerating && !isTopSpeed;

    exhaustParticles.push({
        x: exhaustX + (Math.random() - 0.5) * 4,
        y: exhaustY + (Math.random() - 0.5) * 4,
        vx: -Math.cos(car.angle - Math.PI / 2) * (car.speed * 0.2) + (Math.random() - 0.5) * 0.4,
        vy: -Math.sin(car.angle - Math.PI / 2) * (car.speed * 0.2) + (Math.random() - 0.5) * 0.4,
        size: 3 + Math.random() * 2,
        maxSize: 9 + Math.random() * 5,
        alpha: isDarkSmoke ? 0.65 : 0.25,
        colorShade: isDarkSmoke ? 40 : 210, // Dark gray vs light gray
        life: 40 + Math.random() * 20,
        maxLife: 60
    });
}

function updateExhaustParticles(dt) {
    if (!sbQualityOn("vehicleEffects")) { if (exhaustParticles.length) exhaustParticles.length = 0; return; }
    for (let i = exhaustParticles.length - 1; i >= 0; i--) {
        const p = exhaustParticles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.size += 0.15 * dt;
        p.alpha -= 0.012 * dt;
        p.life -= dt;

        if (p.life <= 0 || p.alpha <= 0) {
            exhaustParticles.splice(i, 1);
        }
    }
}

function drawExhaustParticles(ctx) {
    if (exhaustParticles.length === 0 || !sbQualityOn("vehicleEffects")) return;
    exhaustParticles.forEach(p => {
        ctx.fillStyle = `rgba(${p.colorShade}, ${p.colorShade}, ${p.colorShade}, ${Math.max(0, p.alpha)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
    });
}

// --- DEBRIS SYSTEM HELPER ---
function spawnExplosionDebris(x, y, count = 22) {
    if (!sbQualityOn("vehicleEffects")) return;      // Settings > Quality > Vehicle effects
    for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 2 + Math.random() * 6;
        debrisParticles.push({
            x: x,
            y: y,
            z: 5 + Math.random() * 10,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            vz: 3 + Math.random() * 5,
            rotation: Math.random() * Math.PI * 2,
            vRot: (Math.random() - 0.5) * 0.3,
            size: 3 + Math.random() * 4,
            color: Math.random() < 0.5 ? '#222222' : '#555555',
            life: 180 + Math.random() * 120 // ~3 to 5 seconds
        });
    }
}

function updateDebrisParticles(dt) {
    if (!sbQualityOn("vehicleEffects")) { if (debrisParticles.length) debrisParticles.length = 0; return; }
    for (let i = debrisParticles.length - 1; i >= 0; i--) {
        const p = debrisParticles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.vz -= 0.22 * dt; // Gravity
        p.rotation += p.vRot * dt;
        p.life -= dt;

        // Bounce on ground contact
        if (p.z <= 0) {
            p.z = 0;
            p.vz = -p.vz * 0.45; 
            p.vx *= 0.65;
            p.vy *= 0.65;
            p.vRot *= 0.65;
        }

        if (p.life <= 0) {
            debrisParticles.splice(i, 1);
        }
    }
}

function drawDebrisParticles(ctx) {
    if (debrisParticles.length === 0 || !sbQualityOn("vehicleEffects")) return;
    debrisParticles.forEach(p => {
        const alpha = p.life < 30 ? p.life / 30 : 1.0;

        // Shadow on the ground
        if (p.z > 0) {
            ctx.fillStyle = `rgba(0, 0, 0, ${0.3 * alpha})`;
            ctx.beginPath();
            ctx.ellipse(p.x, p.y, p.size * 0.8, p.size * 0.4, 0, 0, Math.PI * 2);
            ctx.fill();
        }

        // Flying debris piece
        ctx.save();
        ctx.translate(p.x, p.y - p.z);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = alpha;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
        ctx.restore();
    });
}

// --- TYRE MARKS HELPER ---
function addTyreMarks(car) {
    if (!car || !sbQualityOn("vehicleEffects")) return;     // Settings > Quality > Vehicle effects

    // Initialize last tracking coordinates if undefined
    if (car.tyreLastX === undefined || car.tyreLastY === undefined) {
        car.tyreLastX = car.x;
        car.tyreLastY = car.y;
        car.tyreLastAngle = car.angle;
        return;
    }

    // Measure movement distance since last frame
    const dx = car.x - car.tyreLastX;
    const dy = car.y - car.tyreLastY;
    const distSq = dx * dx + dy * dy;

    // Skip drawing if car teleported/respawned (> 50px) or is stationary (< 0.2px)
    if (distSq > 2500 || distSq < 0.04) {
        car.tyreLastX = car.x;
        car.tyreLastY = car.y;
        car.tyreLastAngle = car.angle;
        return;
    }

    const cos = Math.cos(car.angle);
    const sin = Math.sin(car.angle);
    const prevCos = Math.cos(car.tyreLastAngle !== undefined ? car.tyreLastAngle : car.angle);
    const prevSin = Math.sin(car.tyreLastAngle !== undefined ? car.tyreLastAngle : car.angle);

    const rw = car.width / 2 - 2;
    const rl = car.length / 2 - 4;

    // Calculate current rear wheel coordinates
    const lrX = car.x + (-rw * cos - rl * sin);
    const lrY = car.y + (-rw * sin + rl * cos);
    const rrX = car.x + (rw * cos - rl * sin);
    const rrY = car.y + (rw * sin + rl * cos);

    // Calculate previous rear wheel coordinates using last frame position & angle
    const prevLrX = car.tyreLastX + (-rw * prevCos - rl * prevSin);
    const prevLrY = car.tyreLastY + (-rw * prevSin + rl * prevCos);
    const prevRrX = car.tyreLastX + (rw * prevCos - rl * prevSin);
    const prevRrY = car.tyreLastY + (rw * prevSin + rl * prevCos);

    tyreMarks.push(
        { x1: prevLrX, y1: prevLrY, x2: lrX, y2: lrY, alpha: 0.5, life: 500 },
        { x1: prevRrX, y1: prevRrY, x2: rrX, y2: rrY, alpha: 0.5, life: 500 }
    );

    // Update position memory for next frame
    car.tyreLastX = car.x;
    car.tyreLastY = car.y;
    car.tyreLastAngle = car.angle;
}

function updateTyreMarks(dt) {
    if (!sbQualityOn("vehicleEffects")) { if (tyreMarks.length) tyreMarks.length = 0; return; }
    for (let i = tyreMarks.length - 1; i >= 0; i--) {
        const tm = tyreMarks[i];
        tm.life -= dt;
        if (tm.life < 100) {
            tm.alpha = (tm.life / 100) * 0.5;
        }
        if (tm.life <= 0) {
            tyreMarks.splice(i, 1);
        }
    }
}

function drawTyreMarks(ctx) {
    if (tyreMarks.length === 0 || !sbQualityOn("vehicleEffects")) return;
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#111111";
    tyreMarks.forEach(tm => {
        ctx.save();
        ctx.globalAlpha = Math.max(0, tm.alpha);
        ctx.beginPath();
        ctx.moveTo(tm.x1, tm.y1);
        ctx.lineTo(tm.x2, tm.y2);
        ctx.stroke();
        ctx.restore();
    });
}
