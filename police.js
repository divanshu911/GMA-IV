console.log("police: timers in frames");
// ============================================================
// HIT & RUN / CRIME CASE SYSTEM
// ============================================================

// --- POLICE BULLET SYSTEM INITIALIZATION ---
const policeBullets = [];
const POLICE_BULLET_SPEED = 7.5;
const POLICE_BULLET_LIFETIME = 55;
const POLICE_BULLET_RADIUS = 3;
const POLICE_OFFICER_FIRE_COOLDOWN = 28;
const POLICE_OFFICER_SHOOT_RANGE = 300;
const POLICE_OFFICER_MIN_CAR_SPEED = 0.35;
const POLICE_BULLET_SOUND_URL = "https://raw.githubusercontent.com/divanshu911/My-game-assets/main/freecompress-gunshot.mp3";

let policeBulletSound = null;

const HIT_RUN_ESCAPE_DISTANCE = 450;

let pendingHitRunIncidents = [];

let playerHitRunCases = parseInt(
    localStorage.getItem("gma_hit_run_cases") || "0",
    10
);

let playerCarStealCases = parseInt(
    localStorage.getItem("gma_car_steal_cases") || "0",
    10
);

// ASSAULT IS A SEPARATE CRIME TYPE.
let playerAssaultCases = parseInt(
    localStorage.getItem("gma_assault_cases") || "0",
    10
);

let playerTheftCases = Number(localStorage.getItem("gma_theft_cases") || 0);

function saveCrimeCaseCounts() {
    localStorage.setItem("gma_theft_cases", String(playerTheftCases));
    localStorage.setItem(
        "gma_hit_run_cases",
        String(playerHitRunCases)
    );

    localStorage.setItem(
        "gma_car_steal_cases",
        String(playerCarStealCases)
    );

    localStorage.setItem(
        "gma_assault_cases",
        String(playerAssaultCases)
    );
}

function hasActiveCrimeCases() {
    const hasStolenCarCrime =
        typeof cars !== "undefined" &&
        Array.isArray(cars) &&
        cars.some(car => car && car.isStolen);

    const hasCarStealCrime =
        playerCarStealCases > 0;

    const hasHitRunCrime =
        playerHitRunCases > 0;

    const hasAssaultCrime =
        playerAssaultCases > 0;

    return (
        hasStolenCarCrime ||
        hasCarStealCrime ||
        hasHitRunCrime ||
        hasAssaultCrime ||
        playerTheftCases > 0
    );
}

/* ============================================================
   WANTED SCORE
   Crime score is rebuilt from existing saved crime counters.
   Chase points and the total score are runtime-only.
   ============================================================ */

const CRIME_WANTED_SCORE_CAP = 60;

let crimeWantedScore = 0;
let chaseWantedScore = 0;
let wantedScore = 0;
let chaseScoreTimer = 0;

// Keep the total between 0 and 100.
function refreshWantedScore() {
    wantedScore = Math.max(
        0,
        Math.min(100, crimeWantedScore + chaseWantedScore)
    );

    return wantedScore;
}

// Add crime points with diminishing returns.
// The current TOTAL score affects the gain, but only the
// crime component is subject to the crime-only ceiling.

function addWantedCrimeScore(baseScore) {
    const currentScore = refreshWantedScore();

    // Crimes stop adding points once the TOTAL score reaches 60.
    if (currentScore >= 60) {
        return;
    }

    const gain = Math.max(
        0,
        baseScore * (1 - currentScore / 100)
    );

    crimeWantedScore = Math.min(
        CRIME_WANTED_SCORE_CAP,
        crimeWantedScore + gain
    );

    refreshWantedScore();
}
// Reconstruct crime score from existing persisted counters.
// The counters do not record the chronological order of crimes,
// so use a consistent order when rebuilding.
function rebuildCrimeWantedScore() {
    crimeWantedScore = 0;
    chaseWantedScore = 0;
    wantedScore = 0;
    chaseScoreTimer = 0;

    const savedCrimeTypes = [
        { count: Math.max(0, playerHitRunCases || 0), base: 15 },
        { count: Math.max(0, playerCarStealCases || 0), base: 10 },
        { count: Math.max(0, playerAssaultCases || 0), base: 5 },
        { count: Math.max(0, playerTheftCases || 0), base: 8 }
    ];

    for (const crime of savedCrimeTypes) {
        for (
            let i = 0;
            i < crime.count &&
            crimeWantedScore < CRIME_WANTED_SCORE_CAP;
            i++
        ) {
            const gain =
                crime.base * (1 - crimeWantedScore / 100);

            crimeWantedScore = Math.min(
                CRIME_WANTED_SCORE_CAP,
                crimeWantedScore + gain
            );
        }
    }

    refreshWantedScore();
}

// Clear both components after arrest and release.
function clearWantedScore() {
    crimeWantedScore = 0;
    chaseWantedScore = 0;
    wantedScore = 0;
    chaseScoreTimer = 0;
}

// Initialise from the saved crime counters on game startup.
rebuildCrimeWantedScore();

// ------------------------------------------------------------
// ASSAULT CRIME
// Generic combat never calls this directly.
// Witness/reporting logic decides when an assault becomes a crime.
// ------------------------------------------------------------
function registerAssaultCrime(target = null) {
    if (!player) return false;

    // One punched NPC can only create one assault case.
    if (
        target &&
        target.assaultCrimeRegistered
    ) {
        return false;
    }

    if (target) {
        target.assaultCrimeRegistered = true;
    }

    playerAssaultCases++;
    addWantedCrimeScore(4);
    saveCrimeCaseCounts();

    player.wanted = true;

    localStorage.setItem(
        "gma_player_wanted",
        "true"
    );

    if (
        typeof taxiManager !== "undefined" &&
        taxiManager.setMessage
    ) {
        taxiManager.setMessage(
            "Assault reported to police!",
            180
        );
    }

    return true;
}

function clearWantedIfNoCrimeCases() {
    if (!player || player.beingChased || hasActiveCrimeCases()) {
        return false;
    }

    if (player.wanted) {
        player.wanted = false;
        localStorage.setItem("gma_player_wanted", "false");
    }

    return true;
}

function registerHitRunIncident(type, x, y, entityId = null) {
    // Prevent the same victim/car from being registered twice.
    const alreadyRegistered = pendingHitRunIncidents.some(
        incident =>
            incident.entityId !== null &&
            entityId !== null &&
            incident.entityId === entityId
    );

    if (alreadyRegistered) return;

    pendingHitRunIncidents.push({
        type,
        x,
        y,
        entityId,
        reported: false,
        leash: HIT_RUN_ESCAPE_DISTANCE
    });

    // Anyone who saw it shortens how far you can go before it counts as fleeing.
    const seen = sbWitnesses(x, y);
    if (seen.police || seen.civilians.length) {
        pendingHitRunIncidents[pendingHitRunIncidents.length - 1].leash = seen.police ? 180 : 280;
        const who = seen.police && seen.police.say ? seen.police : seen.civilians[0];
        if (who) who.say(seen.police ? "Stop! Call an ambulance!" : "Call an ambulance!", 180);
        if (typeof taxiManager !== "undefined") {
            taxiManager.setMessage("You were seen. Call an ambulance and stay close!", 240);
        }
    }

    // Persist the pending incident locations.
    localStorage.setItem(
        "gma_pending_hit_run_incidents",
        JSON.stringify(
            pendingHitRunIncidents.map(incident => ({
                type: incident.type,
                x: incident.x,
                y: incident.y,
                entityId: incident.entityId,
                reported: incident.reported, leash: incident.leash
            }))
        )
    );
}

function savePendingHitRunIncidents() {
    localStorage.setItem(
        "gma_pending_hit_run_incidents",
        JSON.stringify(
            pendingHitRunIncidents.map(incident => ({
                type: incident.type,
                x: incident.x,
                y: incident.y,
                entityId: incident.entityId,
                reported: incident.reported, leash: incident.leash
            }))
        )
    );
}

function resolveNearbyHitRunIncidents() {
    let resolvedAny = false;

    pendingHitRunIncidents = pendingHitRunIncidents.filter(incident => {
        const distance = Math.hypot(
            player.x - incident.x,
            player.y - incident.y
        );

        if (distance <= HIT_RUN_ESCAPE_DISTANCE) {
            incident.reported = true;
            resolvedAny = true;
            return false;
        }

        return true;
    });

    savePendingHitRunIncidents();

    // The ambulance takes the injured away.
    const hurt = npcs.filter(n => n && n.isInjured &&
        Math.hypot(player.x - n.x, player.y - n.y) <= HIT_RUN_ESCAPE_DISTANCE);
    if (hurt.length) resolvedAny = true;
    setTimeout(() => {
        hurt.forEach(n => {
            const i = npcs.indexOf(n);
            if (i >= 0) npcs.splice(i, 1);
        });
        if (hurt.length) if (typeof taxiManager !== "undefined") taxiManager.setMessage("Ambulance took the injured away.", 180);
    }, 6000);

    if (resolvedAny && typeof taxiManager !== 'undefined') {
        taxiManager.setMessage(
            "Ambulance is on the way.",
            180
        );
    }

    return resolvedAny;
}

function sbWitnesses(x, y) {
    const near = (e, r) => Math.hypot(e.x - x, e.y - y) <= r;
    const police =
        npcs.find(n => n && n.isPolice && !n.isInjured && !n.isPassenger && near(n, 220)) ||
        cars.find(c => c && c.isPolice && c.hasDriver && !c.exploded && c !== playerCar && near(c, 220));
    const civilians = npcs.filter(n => n && !n.isPolice && !n.isInjured && !n.isPassenger && near(n, 180));
    return { police, civilians };
}

function sbChargeTheft(message) {
    playerTheftCases++;
    addWantedCrimeScore(8);
    saveCrimeCaseCounts();
    player.wanted = true;
    localStorage.setItem("gma_player_wanted", "true");
    if (typeof taxiManager !== "undefined") taxiManager.setMessage(message, 200);
}

function sbWalletTaken(wallet) {
    const owner = npcs.find(n => n && n.id === wallet.ownerNpcId);
    if (owner) owner.walletTaken = true;
    const seen = sbWitnesses(wallet.x, wallet.y);
    if (!seen.police && !seen.civilians.length) return;
    if (owner) owner.theftCharged = true;
    if (seen.police) {
        sbChargeTheft("Police saw you take that wallet!");
    } else {
        seen.civilians[0].say("Thief! I'm calling police!", 180);
        if (typeof taxiManager !== "undefined") taxiManager.setMessage("Someone saw you take the wallet!", 180);
        setTimeout(() => sbChargeTheft("A witness reported the theft!"), 4000);
    }
}

function updateHitRunIncidents() {
    if (!player || pendingHitRunIncidents.length === 0) return;
    if (isInsideHouse || isInsideDealership) return;

    for (let i = pendingHitRunIncidents.length - 1; i >= 0; i--) {
        const incident = pendingHitRunIncidents[i];

        const distance = Math.hypot(
            player.x - incident.x,
            player.y - incident.y
        );

        // Once the player reaches 450 units, the opportunity to
        // report the accident is gone permanently.
        if (distance >= (incident.leash || HIT_RUN_ESCAPE_DISTANCE)) {
            pendingHitRunIncidents.splice(i, 1);

            playerHitRunCases++;
            addWantedCrimeScore(10);
            
            saveCrimeCaseCounts();

            player.wanted = true;
            localStorage.setItem(
                "gma_player_wanted",
                "true"
            );

            if (typeof taxiManager !== 'undefined') {
                taxiManager.setMessage(
                    "HIT & RUN! You left the scene.",
                    240
                );
            }
        }
    }

    savePendingHitRunIncidents();
}

// Load pending incidents from the previous session.
try {
    const savedIncidents = localStorage.getItem(
        "gma_pending_hit_run_incidents"
    );

    if (savedIncidents) {
        const parsedIncidents = JSON.parse(savedIncidents);

        if (Array.isArray(parsedIncidents)) {
            pendingHitRunIncidents = parsedIncidents.filter(
                incident =>
                    incident &&
                    Number.isFinite(Number(incident.x)) &&
                    Number.isFinite(Number(incident.y))
            );
        }
    }
} catch (error) {
    console.warn(
        "Could not load pending hit-run incidents.",
        error
    );
}

// The siren button is canvas-drawn (canvasButtons.js) and is laid out directly
// above the exit-vehicle button there, so no manual positioning is needed.
function repositionSirenButton() { }

// --- SIREN BUTTON (canvas-rendered, registered in canvasButtons.js) ---
let sirenBtn = CanvasUI.get('sirenBtn');

// Siren Button Tap Handler: OFF -> WAIL -> YELP -> OFF
sirenBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (!playerCar || !playerCar.isPolice) return;

    let nextState = (playerCar.sirenState + 1) % 3;
    playerCar.setSirenState(nextState);

    updateSirenButtonLabel();
});

function updateSirenButtonLabel() {
    // Hide button if not in a car or if the current car is NOT a police car
    if (!playerCar || !playerCar.isPolice) {
        sirenBtn.style.display = 'none';
        return;
    }

    // Show button when inside a police car
    sirenBtn.style.display = 'flex';

    if (playerCar.sirenState === 1) {
        sirenBtn.innerText = '🚨 SIREN: WAIL';
        sirenBtn.accent = '#e74c3c';
    } else if (playerCar.sirenState === 2) {
        sirenBtn.innerText = '🚨 SIREN: YELP';
        sirenBtn.accent = '#3498db';
    } else {
        sirenBtn.innerText = '🚨 SIREN: OFF';
        sirenBtn.accent = null;
    }
}
let beingchased = false;
let isPlayerSurrendered = false;

// Surrender button (canvas-rendered, registered in canvasButtons.js)
const surrenderBtn = CanvasUI.get('surrenderBtn');

/* Arrest cinematic effect — separate from the station black fade. */
const ARREST_SOUND_URL = "https://raw.githubusercontent.com/divanshu911/My-game-assets/main/Arrest80.mp3";

let arrestCinematicOverlay = null;
let arrestCinematicSound = null;

function playArrestCinematicEffect() {
    // Create the overlay only once; never reuse the station fade.
    if (!arrestCinematicOverlay) {
        const overlay = document.createElement("div");
        overlay.id = "arrestCinematicOverlay";

        Object.assign(overlay.style, {
            position: "fixed",
            inset: "0",
            width: "100vw",
            height: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
            zIndex: "99998",
            opacity: "0",
            backgroundColor: "rgba(80, 165, 255, 0.65)",
            transition:
                "opacity 0.65s ease"
        });

        const label = document.createElement("div");
        label.textContent = "ARRESTED";

        Object.assign(label.style, {
            color: "#ffffff",
            fontFamily: "Arial, sans-serif",
            fontSize: "clamp(32px, 9vw, 66px)",
            fontWeight: "800",
            letterSpacing: "0.12em",
            textAlign: "center",
            textShadow:
                "0 3px 0 #254e7d, 0 0 18px rgba(0, 20, 60, 0.65)",
            transform: "scale(0.88)",
            transition: "transform 0.65s ease"
        });

        overlay.appendChild(label);
        document.body.appendChild(overlay);
        arrestCinematicOverlay = overlay;
    }

    const overlay = arrestCinematicOverlay;
    const label = overlay.firstElementChild;

    // Reset styles so the effect always starts cleanly.
    overlay.style.transition = "none";
    overlay.style.opacity = "0";
    overlay.style.backgroundColor = "rgba(80, 165, 255, 0.42)";
    label.style.transition = "none";
    label.style.transform = "scale(0.88)";

    // Start slow motion in the main game loop.
    window.streetBoundTimeScale = 0.30;

    // Sound URL can be filled in later with a raw audio URL.
    // Play the arrest sting using the configured raw audio URL.
if (ARREST_SOUND_URL) {
        try {
            if (!arrestCinematicSound) {
                arrestCinematicSound = new Audio(ARREST_SOUND_URL);
                arrestCinematicSound.volume = 1.0;
            }

            arrestCinematicSound.currentTime = 0;
            arrestCinematicSound.play().catch(() => {});
        } catch (error) {
            // Audio must never interrupt the arrest sequence.
        }
    }

    // Establish the initial styles before transitioning.
    void overlay.offsetWidth;

    overlay.style.transition =
        "opacity 0.65s ease, background-color 0.65s ease";
    label.style.transition = "transform 0.65s ease";

    overlay.style.opacity = "1";
    label.style.transform = "scale(1)";

    
    // Fade out at 3.9 seconds; finish at approximately 3.9 seconds.
    setTimeout(() => {
        if (!arrestCinematicOverlay) return;

        overlay.style.opacity = "0";
        label.style.transform = "scale(1.04)";
    }, 3900);

    setTimeout(() => {
        window.streetBoundTimeScale = 1;
    }, 3900);
}

function executeArrestProcess() {
    if (player.isBeingArrested) return;

    player.isBeingArrested = true;
    sbResetAssaults();
  playArrestCinematicEffect();
    player.isArrestPassenger = false;
    player.ispassenger = false;
    player.arrestTransportCar = null;
    player.beingChased = false;

    // Cancel pending reinforcement timers / scheduled spawns.
    if (typeof policeResponseCancelReinforcements === "function") {
        policeResponseCancelReinforcements();
    }

    // Stop player input immediately.
    player.speed = 0;

    // Hide all interaction controls immediately.
    if (typeof exitBtn !== 'undefined' && exitBtn) {
        exitBtn.style.display = 'none';
    }

    if (typeof jackBtn !== 'undefined' && jackBtn) {
        jackBtn.style.display = 'none';
    }

    if (typeof surrenderBtn !== 'undefined' && surrenderBtn) {
        surrenderBtn.style.display = 'none';
    }

    // If player was driving, force them out immediately.
    if (playerCar) {
        if (playerCar.humAudio) {
            playerCar.humAudio.pause();
            playerCar.humAudio = null;
        }

        const arrestedCar = playerCar;
        arrestedCar.speed = 0;
        arrestedCar.isParked = true;
        arrestedCar.hasDriver = false;

        const sideAngle = arrestedCar.angle - Math.PI / 2;

        player.x =
            arrestedCar.x +
            Math.cos(sideAngle) * 35;

        player.y =
            arrestedCar.y +
            Math.sin(sideAngle) * 35;

        player.angle = arrestedCar.angle;

        playerCar = null;
    }

    // Capture police cars that were ACTUALLY chasing at the instant of arrest.
    arrestEscortCars = cars.filter(c =>
        c &&
        c.isPolice &&
        (c.policeState === "CHASE" || c.policeState === "WARNING") &&
        c !== playerCar &&
        !c.exploded &&
        c.health > 0
    );
    arrestEscortCars.forEach((escort, index) => {
        escort.policeState = "ARREST_ESCORT";
        escort.isParked = false;
        escort.hasDriver = true;
        escort.arrestEscortIndex = index;
        escort.arrestEscortPath = null;
        escort.arrestEscortRepathTimer = 0;

        if (typeof escort.playSiren === 'function') {
            escort.playSiren(2);
        } else {
            escort.sirenState = 2;
        }
    });

    // The arresting police car is a NEW vehicle.
    arrestTransportCar = null;
    arrestTransportState = "SPAWNING";
    arrestTransportPath = null;
    arrestTransportRepathTimer = 0;
    arrestTransitionStarted = false;

    player.wanted = true;
    localStorage.setItem("gma_player_wanted", "true");

    if (typeof taxiManager !== 'undefined' && taxiManager.setMessage) {
        taxiManager.setMessage("Police are taking you in...", 180);
    }

    spawnArrestTransportCar();
}

// ============================================================
// ARREST TRANSPORT SYSTEM
// ============================================================

const ARREST_STATION_X = 3692;
const ARREST_STATION_Y = 421;

let arrestTransportCar = null;
let arrestEscortCars = [];
let arrestTransportState = "NONE";
let arrestTransportPath = null;
let arrestTransportRepathTimer = 0;
let arrestTransitionStarted = false;
let arrestFadeOverlay = null;

function getArrestFadeOverlay() {
    if (arrestFadeOverlay) return arrestFadeOverlay;

    arrestFadeOverlay = document.createElement("div");
    arrestFadeOverlay.id = "arrestFadeOverlay";

    arrestFadeOverlay.style.position = "fixed";
    arrestFadeOverlay.style.left = "0";
    arrestFadeOverlay.style.top = "0";
    arrestFadeOverlay.style.width = "100vw";
    arrestFadeOverlay.style.height = "100vh";
    arrestFadeOverlay.style.background = "#000";
    arrestFadeOverlay.style.opacity = "0";
    arrestFadeOverlay.style.pointerEvents = "none";
    arrestFadeOverlay.style.zIndex = "99999";
    arrestFadeOverlay.style.transition = "opacity 0.45s ease";

    document.body.appendChild(arrestFadeOverlay);

    return arrestFadeOverlay;
}

function getArrestSpawnPosition() {
    const SPAWN_DISTANCE = 500;

    const angles = [
        0,
        Math.PI * 0.25,
        Math.PI * 0.5,
        Math.PI * 0.75,
        Math.PI,
        Math.PI * 1.25,
        Math.PI * 1.5,
        Math.PI * 1.75
    ];

    for (const angle of angles) {
        const x = player.x + Math.cos(angle) * SPAWN_DISTANCE;
        const y = player.y + Math.sin(angle) * SPAWN_DISTANCE;

        if (
            x > 30 &&
            y > 30 &&
            x < mapWidth - 30 &&
            y < mapHeight - 30 &&
            isAICarWalkable(x, y)
        ) {
            return { x, y };
        }
    }

    for (let i = 0; i < 80; i++) {
        const angle = Math.random() * Math.PI * 2;
        const distance =
            SPAWN_DISTANCE - 40 + Math.random() * 80;

        const x = player.x + Math.cos(angle) * distance;
        const y = player.y + Math.sin(angle) * distance;

        if (
            x > 30 &&
            y > 30 &&
            x < mapWidth - 30 &&
            y < mapHeight - 30 &&
            isAICarWalkable(x, y)
        ) {
            return { x, y };
        }
    }

    return getRandomStrictRoadPosition();
}        

function spawnArrestTransportCar() {
    const spawn = getArrestSpawnPosition();

    const id =
        Date.now() +
        700000 +
        Math.floor(Math.random() * 10000);

    const policeCar =
        new Car(
            id,
            spawn.x,
            spawn.y,
            "#111111",
            true
        );

    policeCar.isPolice = true;
    policeCar.ownerType = "police";
    policeCar.type = "Commuter, Sedan";

    policeCar.width = 16;
    policeCar.length = 28;
    policeCar.baseSpeed = 3.2;
    policeCar.speed = 3.2;

    policeCar.isParked = false;
    policeCar.hasDriver = true;
    policeCar.policeState = "ARREST_TRANSPORT";
    policeCar.isArrestTransport = true;

    policeCar.angle =
        Math.atan2(
            player.y - policeCar.y,
            player.x - policeCar.x
        ) + Math.PI / 2;

    policeCar.arrestTransportRepathTimer = 0;
    policeCar.arrestTransportPath = null;

    if (typeof policeCar.playSiren === 'function') {
        policeCar.playSiren(2);
    } else {
        policeCar.sirenState = 2;
    }

    cars.push(policeCar);

    arrestTransportCar = policeCar;
    arrestTransportState = "APPROACHING";
}

function getPoliceObstacleAvoidance(car, moveAngle, cars) {
    if (!car) {
        return {
            angle: moveAngle,
            blocked: false
        };
    }

    const forwardX = Math.cos(moveAngle);
    const forwardY = Math.sin(moveAngle);

    const rightX = -forwardY;
    const rightY = forwardX;

    const sensorLength = Math.max(
        45,
        (car.sensorLength || 35) + 20
    );

    const sideOffset = 22;
    const sampleDistances = [
        sensorLength * 0.45,
        sensorLength * 0.70,
        sensorLength
    ];

    function isBlockedByCollisionPixel(x, y) {
        if (
            typeof collisionData === "undefined" ||
            !collisionData ||
            typeof collisionMapImage === "undefined" ||
            !collisionMapImage.width ||
            !collisionMapImage.height
        ) {
            return false;
        }

        const px = Math.floor(x);
        const py = Math.floor(y);

        if (
            px < 0 ||
            py < 0 ||
            px >= collisionMapImage.width ||
            py >= collisionMapImage.height
        ) {
            return true;
        }

        const index =
            (py * collisionMapImage.width + px) * 4;

        const r = collisionData[index];
        const g = collisionData[index + 1];
        const b = collisionData[index + 2];

        const yellow =
            r >= 220 &&
            g >= 175 &&
            b <= 85 &&
            r - b >= 135 &&
            g - b >= 90;

        const blue =
            b >= 120 &&
            b > r * 1.15 &&
            b > g * 1.05;

        return yellow || blue;
    }

    function isBlockedByCar(x, y) {
        if (!Array.isArray(cars)) return false;

        for (const otherCar of cars) {
            if (
                !otherCar ||
                otherCar === car ||
                otherCar.exploded
            ) {
                continue;
            }

            const distance = Math.hypot(
                otherCar.x - x,
                otherCar.y - y
            );

            if (distance < 28) {
                return true;
            }
        }

        return false;
    }

    function checkDirection(side) {
        let blockedCount = 0;

        for (const distance of sampleDistances) {
            const centerX =
                car.x +
                forwardX * distance;

            const centerY =
                car.y +
                forwardY * distance;

            const sideX =
                centerX +
                rightX * side * sideOffset;

            const sideY =
                centerY +
                rightY * side * sideOffset;

            if (
                isBlockedByCollisionPixel(
                    centerX,
                    centerY
                )
            ) {
                blockedCount += 2;
            }

            if (
                isBlockedByCollisionPixel(
                    sideX,
                    sideY
                )
            ) {
                blockedCount += 1;
            }

            if (
                isBlockedByCar(
                    sideX,
                    sideY
                )
            ) {
                blockedCount += 2;
            }
        }

        return blockedCount;
    }

    const centerBlocked =
        isBlockedByCollisionPixel(
            car.x + forwardX * 35,
            car.y + forwardY * 35
        ) ||
        isBlockedByCar(
            car.x + forwardX * 35,
            car.y + forwardY * 35
        );

    if (!centerBlocked) {
        return {
            angle: moveAngle,
            blocked: false
        };
    }

    const leftScore = checkDirection(-1);
    const rightScore = checkDirection(1);

    const turnAmount = Math.PI * 0.55;

    if (leftScore < rightScore) {
        return {
            angle: moveAngle - turnAmount,
            blocked: true
        };
    }

    if (rightScore < leftScore) {
        return {
            angle: moveAngle + turnAmount,
            blocked: true
        };
    }

    return {
        angle: moveAngle + Math.PI * 0.35,
        blocked: true
    };
}

function moveArrestPoliceCar(
    car,
    targetX,
    targetY,
    dt,
    speed
) {
    if (!car) return;

    if (car.arrestTransportRepathTimer === undefined) {
        car.arrestTransportRepathTimer = 0;
    }

    if (car.arrestTransportPathIndex === undefined) {
        car.arrestTransportPathIndex = 1;
    }

    // Cached staging sensors.
    // These do not need to be recalculated every frame.
    if (car.arrestObstacleProbeTimer === undefined) {
        car.arrestObstacleProbeTimer = 0;
    }

    if (car.arrestPathBlockedByCar === undefined) {
        car.arrestPathBlockedByCar = false;
    }

    if (car.arrestTerrainProbeTimer === undefined) {
        car.arrestTerrainProbeTimer = 0;
    }

    if (car.arrestEdgePushX === undefined) {
        car.arrestEdgePushX = 0;
        car.arrestEdgePushY = 0;
    }
    car.arrestTransportRepathTimer -= dt;

    const checkSensorDist = (car.sensorLength || 35) + 10;
    const forwardAngle = car.angle - Math.PI / 2;

    car.arrestObstacleProbeTimer -= dt;

if (car.arrestObstacleProbeTimer <= 0) {
    const frontCheckX =
        car.x +
        Math.cos(forwardAngle) * checkSensorDist;

    const frontCheckY =
        car.y +
        Math.sin(forwardAngle) * checkSensorDist;

    let pathBlockedByCar = false;
    let avoidX = 0;
    let avoidY = 0;

    const BLOCK_DISTANCE_SQ = 400; // 20 * 20
    const AVOIDANCE_RADIUS = 43;
    const AVOIDANCE_RADIUS_SQ = AVOIDANCE_RADIUS * AVOIDANCE_RADIUS;

    if (typeof cars !== 'undefined') {
        for (let i = 0; i < cars.length; i++) {
            const otherCar = cars[i];

            if (
                !otherCar ||
                otherCar === car ||
                otherCar === playerCar ||
                otherCar.exploded
            ) {
                continue;
            }

            // Check whether another car blocks the transport's path.
            const blockDx = otherCar.x - frontCheckX;
            const blockDy = otherCar.y - frontCheckY;

            if (blockDx * blockDx + blockDy * blockDy < BLOCK_DISTANCE_SQ) {
                pathBlockedByCar = true;
            }

            // Cache separation from nearby police cars.
            if (otherCar.isPolice) {
                const dx = otherCar.x - car.x;
                const dy = otherCar.y - car.y;
                const distanceSq = dx * dx + dy * dy;

                if (
                    distanceSq < AVOIDANCE_RADIUS_SQ &&
                    distanceSq > 0.0001
                ) {
                    const distance = Math.sqrt(distanceSq);
                    const strength =
                        (AVOIDANCE_RADIUS - distance) / AVOIDANCE_RADIUS;

                    avoidX -= (dx / distance) * strength;
                    avoidY -= (dy / distance) * strength;
                }
            }
        }
    }

    car.arrestPathBlockedByCar = pathBlockedByCar;
    car.arrestAvoidX = avoidX;
    car.arrestAvoidY = avoidY;

    // Recheck roughly 8 times per second.
    car.arrestObstacleProbeTimer = 7.2;
}


    const pathBlockedByCar =
        car.arrestPathBlockedByCar;

 
    // Recalculate only when the cooldown expires.
    // Failed searches are also cached, preventing A* from running every frame.
    if (car.arrestTransportRepathTimer <= 0) {
        const newPath = navigationSystem.findPath(
            car.x,
            car.y,
            targetX,
            targetY,
            true
        );

        if (newPath && newPath.length > 1) {
            car.arrestTransportPath = newPath;

            let closestIndex = 1;
            let closestDistanceSq = Infinity;

            for (let i = 1; i < newPath.length; i++) {
                const waypoint = newPath[i];
                if (!waypoint) continue;

                const dx = waypoint.x - car.x;
                const dy = waypoint.y - car.y;
                const distanceSq = dx * dx + dy * dy;

                if (distanceSq < closestDistanceSq) {
                    closestDistanceSq = distanceSq;
                    closestIndex = i;
                }
            }

            car.arrestTransportPathIndex = closestIndex;
        } else {
            // Remember that the previous search failed.
            car.arrestTransportPath = null;
            car.arrestTransportPathIndex = 1;
        }

        // 20 frames; a failed search waits 60.
        car.arrestTransportRepathTimer = newPath ? 20 : 60;
    }
    const path = car.arrestTransportPath;
    let moveAngle = Math.atan2(
        targetY - car.y,
        targetX - car.x
    );

    if (path && path.length > 1 && car.arrestTransportPathIndex < path.length) {
        let waypoint = path[car.arrestTransportPathIndex];

        if (waypoint) {
            const waypointDistance = Math.hypot(
                waypoint.x - car.x,
                waypoint.y - car.y
            );

            if (waypointDistance < 18) {
                car.arrestTransportPathIndex++;
                waypoint = path[car.arrestTransportPathIndex];
            }

            if (waypoint) {
                moveAngle = Math.atan2(
                    waypoint.y - car.y,
                    waypoint.x - car.x
                );
            }
        }
    }

    const avoidX = car.arrestAvoidX || 0;
const avoidY = car.arrestAvoidY || 0;
    

    if (avoidX !== 0 || avoidY !== 0) {
        const avoidAngle = Math.atan2(avoidY, avoidX);
        const separationStrength = Math.min(0.35, Math.hypot(avoidX, avoidY) * 0.35);

        const chaseX = Math.cos(moveAngle);
        const chaseY = Math.sin(moveAngle);
        const avoidDirX = Math.cos(avoidAngle);
        const avoidDirY = Math.sin(avoidAngle);

        const finalX = chaseX * (1 - separationStrength) + avoidDirX * separationStrength;
        const finalY = chaseY * (1 - separationStrength) + avoidDirY * separationStrength;

        if (Math.hypot(finalX, finalY) > 0.001) {
            moveAngle = Math.atan2(finalY, finalX);
        }
    }
    // --- SMALL NON-ROAD AVOIDANCE ---
    if (
        typeof collisionData !== "undefined" &&
        collisionData &&
        typeof mapWidth !== "undefined" &&
        mapWidth > 0 &&
        typeof getTerrainType === "function"
    ) {
        const terrainAt = (x, y) => {
            const px = Math.floor(x);
            const py = Math.floor(y);

            if (
                px < 0 ||
                py < 0 ||
                px >= mapWidth ||
                py >= mapHeight
            ) {
                return "BLOCKED";
            }

            const i = (py * mapWidth + px) * 4;

            return getTerrainType(
                collisionData[i],
                collisionData[i + 1],
                collisionData[i + 2]
            );
        };

        car.arrestTerrainProbeTimer -= dt;

        if (car.arrestTerrainProbeTimer <= 0) {
            const pathWaypoint =
                car.arrestTransportPath &&
                car.arrestTransportPath[car.arrestTransportPathIndex];

            // Check grass status only when refreshing the edge probe.
            const routeOnGrass =
                terrainAt(car.x, car.y) === "GRASS" ||
                (
                    pathWaypoint &&
                    terrainAt(pathWaypoint.x, pathWaypoint.y) === "GRASS"
                );

            const edgeRadius = 15;
            const edgeSamples = 8;

            let edgePushX = 0;
            let edgePushY = 0;

            for (let i = 0; i < edgeSamples; i++) {
                const a = (i / edgeSamples) * Math.PI * 2;
                const dirX = Math.cos(a);
                const dirY = Math.sin(a);

                const terrain = terrainAt(
                    car.x + dirX * edgeRadius,
                    car.y + dirY * edgeRadius
                );

                const isBad =
                    terrain === "BLOCKED" ||
                    (terrain === "GRASS" && !routeOnGrass);

                if (isBad) {
                    edgePushX -= dirX;
                    edgePushY -= dirY;
                }
            }

            car.arrestEdgePushX = edgePushX;
            car.arrestEdgePushY = edgePushY;

            car.arrestTerrainProbeTimer = 7.2;
        }

        const edgePushX = car.arrestEdgePushX;
        const edgePushY = car.arrestEdgePushY;

        const edgePushLen = Math.sqrt(
            edgePushX * edgePushX +
            edgePushY * edgePushY
        );

        if (edgePushLen > 0.001) {
            const edgeStrength = Math.min(0.3, edgePushLen * 0.1);

            const fx =
                Math.cos(moveAngle) * (1 - edgeStrength) +
                (edgePushX / edgePushLen) * edgeStrength;

            const fy =
                Math.sin(moveAngle) * (1 - edgeStrength) +
                (edgePushY / edgePushLen) * edgeStrength;

            if (Math.sqrt(fx * fx + fy * fy) > 0.001) {
                moveAngle = Math.atan2(fy, fx);
            }
        }
    }
                      

    const localAvoidance = getPoliceObstacleAvoidance(
        car,
        moveAngle,
        cars
    );

    if (localAvoidance.blocked) {
        car.speed = 0;
        return;
    }

    smoothlyTurnAIMovement(car, moveAngle, dt, true);
    car.speed = speed;

    const nextX = car.x + Math.cos(moveAngle) * speed * dt;
    const nextY = car.y + Math.sin(moveAngle) * speed * dt;

    if (isGrassOrRoad(nextX, nextY)) {
        car.x = nextX;
        car.y = nextY;
    } else {
        const xWalkable = isGrassOrRoad(nextX, car.y);
        const yWalkable = isGrassOrRoad(car.x, nextY);

        if (xWalkable && yWalkable) {
            const xDist = Math.hypot(targetX - nextX, targetY - car.y);
            const yDist = Math.hypot(targetX - car.x, targetY - nextY);
            if (xDist <= yDist) car.x = nextX;
            else car.y = nextY;
        } else if (xWalkable) {
            car.x = nextX;
        } else if (yWalkable) {
            car.y = nextY;
        } else {
            car.speed = 0;
        }
    }
}

function startArrestTransition() {
    if (arrestTransitionStarted) return;

    arrestTransitionStarted = true;
    arrestTransportState = "TRANSITION";

    const overlay = getArrestFadeOverlay();
    overlay.style.opacity = "1";

    setTimeout(() => {
        if (arrestTransportCar) {
            if (typeof arrestTransportCar.stopSiren === 'function') {
                arrestTransportCar.stopSiren();
            }

            if (arrestTransportCar.humAudio) {
                arrestTransportCar.humAudio.pause();
                arrestTransportCar.humAudio = null;
            }

            const index = cars.indexOf(arrestTransportCar);

            if (index > -1) {
                cars.splice(index, 1);
            }
        }

        arrestTransportCar = null;

        arrestEscortCars.forEach(escort => {
            if (!escort) return;

            if (typeof escort.stopSiren === 'function') {
                escort.stopSiren();
            }

            if (escort.humAudio) {
                escort.humAudio.pause();
                escort.humAudio = null;
            }
            if (escort.fireAudio) {
    escort.fireAudio.pause();
    escort.fireAudio.currentTime = 0;
    escort.fireAudio = null;
            }

            const index = cars.indexOf(escort);

            if (index > -1) {
                cars.splice(index, 1);
            }
        });

        arrestEscortCars = [];

        cars = cars.filter(car => {
            if (!car || !car.isStolen) {
                return true;
            }

            if (typeof car.stopSiren === 'function') {
                car.stopSiren();
            }

            if (car.humAudio) {
                car.humAudio.pause();
                car.humAudio = null;
            }

            return false;
        });

        localStorage.removeItem("stolen_cars");
        localStorage.removeItem("stolen car");

        player.wanted = false;
        player.beingChased = false;

        localStorage.setItem(
            "gma_player_wanted",
            "false"
        );

        player.x = ARREST_STATION_X;
        player.y = ARREST_STATION_Y;
        player.speed = 0;
        clearWantedScore();

        // Remove additional patrols / reinforcements created by the
        // wanted-level response system (ordinary city police are untouched).
        if (typeof clearPoliceResponseUnits === "function") {
            clearPoliceResponseUnits();
        }

        setTimeout(() => {
            overlay.style.opacity = "0";

            setTimeout(() => {
                player.isBeingArrested = false;
                player.isArrestPassenger = false;
                player.ispassenger = false;
                camera.passengerFollowAngle = null;  
                player.arrestTransportCar = null; 
                arrestTransportState = "NONE";                       
                arrestTransitionStarted = false;                 
                arrestTransportPath = null;
                arrestTransportRepathTimer = 0;

                if (typeof surrenderBtn !== 'undefined' && surrenderBtn) {
                    surrenderBtn.style.display = 'none';
                }

                if (typeof exitBtn !== 'undefined' && exitBtn) {
                    exitBtn.style.display = 'none';
                }

                if (typeof jackBtn !== 'undefined' && jackBtn) {
                    jackBtn.style.display = 'none';
                }

                if (typeof taxiManager !== 'undefined' && taxiManager.setMessage) {
                    const hitRunCharges = playerHitRunCases;
                    const carStealCharges = playerCarStealCases;
                    const assaultCharges = playerAssaultCases;

                    taxiManager.setMessage(
                        `Charged with ${hitRunCharges} hit-run, ${carStealCharges} car steal ${assaultCharges} assault, ${playerTheftCases} theft cases.`,
                        300
                    );

                    playerHitRunCases = 0;
                    playerCarStealCases = 0;
                    playerAssaultCases = 0;
                    playerTheftCases = 0;

                    saveCrimeCaseCounts();               
                    pendingHitRunIncidents = [];
                    savePendingHitRunIncidents();
                }
            }, 450);

        }, 2000);

    }, 450);
}

function updateArrestTransport(dt) {
    if (!player.isBeingArrested) return false;

    player.speed = 0;

    if (arrestTransportCar) {
        if (arrestTransportCar.stuckX === undefined) {
            arrestTransportCar.stuckX = arrestTransportCar.x;
            arrestTransportCar.stuckY = arrestTransportCar.y;
            arrestTransportCar.stuckTimer = 0;
        }

        const transportMoved = Math.hypot(
            arrestTransportCar.x - arrestTransportCar.stuckX,
            arrestTransportCar.y - arrestTransportCar.stuckY
        );

        if (transportMoved > 1) {
            arrestTransportCar.stuckX = arrestTransportCar.x;
            arrestTransportCar.stuckY = arrestTransportCar.y;
            arrestTransportCar.stuckTimer = 0;
        } else {
            arrestTransportCar.stuckTimer += dt;
        }


        if (arrestTransportCar.stuckTimer >= 300) {
            const transport = arrestTransportCar;

            const playerDistance = Math.hypot(
                player.x - transport.x,
                player.y - transport.y
            );

            // Recover nearby players into the arrest transport instead
            // of repeatedly respawning the transport car.
            if (
                playerDistance <= 250 &&
                !player.isArrestPassenger &&
                !arrestTransitionStarted
            ) {
                arrestTransitionStarted = true;
                arrestTransportState = "RECOVERY_TRANSITION";

                transport.speed = 0;
                transport.velocityX = 0;
                transport.velocityY = 0;

                const overlay = getArrestFadeOverlay();
                overlay.style.opacity = "1";

                setTimeout(() => {
                    // The transport may have been removed meanwhile.
                    if (
                        arrestTransportCar !== transport ||
                        !cars.includes(transport) ||
                        !player.isBeingArrested
                    ) {
                        overlay.style.opacity = "0";
                        arrestTransitionStarted = false;
                        return;
                    }

                    // Attach the player using the normal arrest-passenger state.
                    player.x = transport.x;
                    player.y = transport.y;
                    player.angle = transport.angle;
                    player.speed = 0;

                    player.isArrestPassenger = true;
                    player.ispassenger = true;
                    player.arrestTransportCar = transport;

                    transport.hasArrestPassenger = true;
                    transport.arrestTransportPath = null;
                    transport.arrestTransportRepathTimer = 0;

                    transport.stuckX = transport.x;
                    transport.stuckY = transport.y;
                    transport.stuckTimer = 0;

                    arrestTransportState = "CARRYING";

                    // Keep the screen black briefly, then resume the journey.
                    setTimeout(() => {
                        overlay.style.opacity = "0";

                        setTimeout(() => {
                            arrestTransitionStarted = false;
                        }, 450);
                    }, 250);

                    console.log(
                        "Arrest transport recovery: player placed inside transport."
                    );
                }, 450);

            } else {
                // Preserve the existing fallback when the player is too far
                // away, or is already riding in the transport.
                const safeRoadPosition = getRandomStrictRoadPosition();

                transport.x = safeRoadPosition.x;
                transport.y = safeRoadPosition.y;

                transport.speed = 0;
                transport.velocityX = 0;
                transport.velocityY = 0;

                transport.stuckX = transport.x;
                transport.stuckY = transport.y;
                transport.stuckTimer = 0;

                transport.arrestTransportPath = null;
                transport.arrestTransportRepathTimer = 0;

                if (player.isArrestPassenger) {
                    player.x = transport.x;
                    player.y = transport.y;
                    player.angle = transport.angle;
                }

                console.log(
                    "Arrest transport stuck for 5 seconds — respawned on road."
                );
            }
        }
    }

    if (typeof exitBtn !== 'undefined' && exitBtn) {
        exitBtn.style.display = 'none';
    }

    if (typeof jackBtn !== 'undefined' && jackBtn) {
        jackBtn.style.display = 'none';
    }

    if (typeof surrenderBtn !== 'undefined' && surrenderBtn) {
        surrenderBtn.style.display = 'none';
    }

    if (
        arrestTransportState === "APPROACHING" &&
        arrestTransportCar
    ) {
        const distance = Math.hypot(
            player.x - arrestTransportCar.x,
            player.y - arrestTransportCar.y
        );

        if (distance <= 71) {
            arrestTransportState = "CARRYING";

            player.isArrestPassenger = true;
            player.ispassenger = true;
            player.arrestTransportCar = arrestTransportCar;

            arrestTransportCar.speed = 0;
            arrestTransportCar.hasArrestPassenger = true;       

            arrestTransportCar.arrestTransportPath = null;
            arrestTransportCar.arrestTransportRepathTimer = 0;

        } else {
            moveArrestPoliceCar(
                arrestTransportCar,
                player.x,
                player.y,
                dt,
                3.2
            );
        }
    }

    if (
        arrestTransportState === "CARRYING" &&
        arrestTransportCar
    ) {
        player.x = arrestTransportCar.x;
        player.y = arrestTransportCar.y;
        player.angle = arrestTransportCar.angle;
        player.speed = 0;

        const stationDistance = Math.hypot(
            ARREST_STATION_X - arrestTransportCar.x,
            ARREST_STATION_Y - arrestTransportCar.y
        );

        if (stationDistance <= 55) {
            arrestTransportCar.x = ARREST_STATION_X;
            arrestTransportCar.y = ARREST_STATION_Y;
            arrestTransportCar.speed = 0;

            player.x = ARREST_STATION_X;
            player.y = ARREST_STATION_Y;

            startArrestTransition();
        } else {
            moveArrestPoliceCar(
                arrestTransportCar,
                ARREST_STATION_X,
                ARREST_STATION_Y,
                dt,
                3.2
            );

            player.x = arrestTransportCar.x;
            player.y = arrestTransportCar.y;
            player.angle = arrestTransportCar.angle;
        }
    }

    if (
        arrestTransportCar &&
        arrestTransportState !== "TRANSITION"
    ) {
        arrestEscortCars.forEach((escort, index) => {
            if (!player.isArrestPassenger) {
                escort.speed = 0;
                escort.velocityX = 0;
                escort.velocityY = 0;
                return;
            }

            if (!escort) return;
            if (!cars.includes(escort)) return;

            const forwardAngle = arrestTransportCar.angle - Math.PI / 2;

            const side = index % 2 === 0 ? -1 : 1;
            const row = Math.floor(index / 2);

            const targetX =
                arrestTransportCar.x -
                Math.cos(forwardAngle) * (65 + row * 45) +
                Math.cos(forwardAngle + Math.PI / 2) * side * 45;

            const targetY =
                arrestTransportCar.y -
                Math.sin(forwardAngle) * (65 + row * 45) +
                Math.sin(forwardAngle + Math.PI / 2) * side * 45;
// Stagger escort route calculations to avoid all escorts
// running A* on the same frame.
if (escort.arrestTransportRepathTimer === undefined) {
    escort.arrestTransportRepathTimer = (index + 1) * 7;
}
            moveArrestPoliceCar(
                escort,
                targetX,
                targetY,
                dt,
                3.2
            );

            if (typeof escort.playSiren === 'function') {
                escort.playSiren(2);
            } else {
                escort.sirenState = 2;
            }
        });
    }

    return true;
}    

surrenderBtn.addEventListener('click', () => {
    if (player.isBeingArrested) return;

    isPlayerSurrendered = true;
    executeArrestProcess();
});

function isPlayerNearPoliceUnit(maxDistance = 120, specificUnit = null) {
    if (!player) return false;

    const distanceTo = unit =>
        Math.hypot(player.x - unit.x, player.y - unit.y);

    if (specificUnit) {
        return (
            specificUnit.isPolice &&
            specificUnit.policeState === "CHASE" &&
            !specificUnit.exploded &&
            (specificUnit.health === undefined || specificUnit.health > 0) &&
            !specificUnit.isInjured &&
            distanceTo(specificUnit) <= maxDistance
        );
    }

    const eligible = unit =>
        unit &&
        unit.isPolice &&
        unit !== playerCar &&
        (unit.policeState === "CHASE" ||
         unit.policeState === "WARNING") &&
        !unit.exploded &&
        (unit.health === undefined || unit.health > 0) &&
        !unit.isInjured &&
        distanceTo(unit) <= maxDistance;

    return cars.some(eligible) || npcs.some(eligible);
}

function updateSurrenderButtonVisibility() {
    if (!surrenderBtn) return;

    const shouldShow =
        !!player &&
        !!player.wanted &&
        !player.isBeingArrested &&
        !isPlayerSurrendered &&
        isPlayerNearPoliceUnit(120);

    surrenderBtn.style.display = shouldShow ? 'block' : 'none';
}

// --- STAGE 4A: POLICE RECOGNITION, WARNING & ARREST SYSTEM ---

function playPoliceBulletSound() {
    if (!POLICE_BULLET_SOUND_URL) return;

    if (!policeBulletSound) {
        policeBulletSound = new Audio(POLICE_BULLET_SOUND_URL);
        policeBulletSound.volume = 0.70;
    }

    policeBulletSound.currentTime = 0;
    policeBulletSound.play().catch(() => {});
}

function fireOfficerBullet(officer, targetCar) {
    if (!officer || !targetCar) return;

    const dx = targetCar.x - officer.x;
    const dy = targetCar.y - officer.y;
    const distance = Math.hypot(dx, dy);

    if (distance <= 0 || distance > POLICE_OFFICER_SHOOT_RANGE) return;

    const angle = Math.atan2(dy, dx);

    policeBullets.push({
        x: officer.x,
        y: officer.y,
        vx: Math.cos(angle) * POLICE_BULLET_SPEED,
        vy: Math.sin(angle) * POLICE_BULLET_SPEED,
        life: POLICE_BULLET_LIFETIME,
        owner: officer,
        targetCar: targetCar
    });

    officer.policeFiringTimer = 10;
    playPoliceBulletSound();   
}

function updatePoliceBullets(dt) {
    for (let i = policeBullets.length - 1; i >= 0; i--) {
        const bullet = policeBullets[i];

        if (!bullet || !bullet.targetCar) {
            policeBullets.splice(i, 1);
            continue;
        }

        const car = bullet.targetCar;

        if (
            car.exploded ||
            car.health <= 0 ||
            playerCar !== car
        ) {
            policeBullets.splice(i, 1);
            continue;
        }

        bullet.x += bullet.vx * dt;
        bullet.y += bullet.vy * dt;
        bullet.life -= dt;

        const hitDistance = Math.hypot(
            bullet.x - car.x,
            bullet.y - car.y
        );

        const hitRadius = Math.max(
            16,
            (car.width || 18) * 0.75,
            (car.length || 28) * 0.22
        );

        if (hitDistance <= hitRadius) {
            if (!car.tirePunctured) {
                car.tirePunctured = true;
                taxiManager.setMessage("Car's tyre is punctured!", 240);

                if (Math.abs(car.speed) > car.baseSpeed * 1.15) {
                    car.speed = Math.sign(car.speed) * car.baseSpeed * 1.15;
                }
            }

            policeBullets.splice(i, 1);
            continue;
        }

        if (bullet.life <= 0) {
            policeBullets.splice(i, 1);
        }
    }
}

function drawPoliceBullets(ctx) {
    if (!policeBullets.length) return;

    ctx.save();

    policeBullets.forEach(bullet => {
        const bulletAngle = Math.atan2(
            bullet.vy,
            bullet.vx
        );

        ctx.save();
        ctx.translate(bullet.x, bullet.y);
        ctx.rotate(bulletAngle);

        ctx.shadowColor = "#ffd84a";
        ctx.shadowBlur = 6;
        ctx.fillStyle = "#ffd84a";

        ctx.fillRect(-6, -1.5, 12, 3);  
        ctx.restore();
    });

    ctx.restore();
}                                                             

function smoothlyTurnAIMovement(unit, moveAngle, dt, isCar) {
    const targetAngle = moveAngle + Math.PI / 2;

    const baseTurnSpeed = isCar
        ? Math.max(unit.turnSpeed || 0.05, 0.085)
        : 0.12;

    let angleDiff = targetAngle - unit.angle;

    while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
    while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;

    const turnAmount = Math.abs(angleDiff);

    const directionScale = 0.5 + (turnAmount / Math.PI) * 1.5;
    const turnSpeed = baseTurnSpeed * directionScale;
    const maxTurn = turnSpeed * dt;

    unit.angle += Math.sign(angleDiff) * Math.min(turnAmount, maxTurn);
}

let policeRepathStagger = 0;

function updateSinglePoliceChase(unit, dt, player, cars, npcs) {
    const isCar = unit.length !== undefined;

    if (!isCar && unit.isInjured) {
        unit.speed = 0;
        unit.policeState = "PATROL";
        unit.policeFiringTimer = 0;
        return;
    }
    if (!isCar && unit.policeFiringTimer > 0) {
        unit.policeFiringTimer -= dt;
    }

    if (isCar) {
        if (unit.repathTimer === undefined) {
            // Spread first searches over 20 frames so units do not run A* together.
            unit.repathTimer = (policeRepathStagger++ * 7) % 20;
        }

        if (unit.policeChaseTimerState === undefined) {
            unit.policeChaseTimerState = "CHASING";
            unit.policeStopTimer = 0;
            unit.policeStartTimer = 0;
            unit.policeCoastAngle = unit.angle - Math.PI / 2;
            unit.policeCoastSpeed = 3.2;
        }
    }

    if (isCar && (unit.health <= 0 || unit.exploded)) {
        unit.speed = 0;

        if (typeof unit.stopSiren === 'function') {
            unit.stopSiren();
        } else {
            unit.sirenState = 0;
        }
        unit.policeState = "PATROL";
        unit.isParked = true;
        return;
    }

    if (isCar) {
        unit.isParked = false;
        if (typeof unit.playSiren === 'function') {
            unit.playSiren(2);
        } else {
            unit.sirenState = 2;
        }
    }

    // An officer you attacked fights back hand to hand.
    if (!isCar && !playerCar && unit.hostile) {
        unit.meleeCooldown = (unit.meleeCooldown || 0) - dt;
        if (unit.punchTimer > 0) unit.punchTimer -= dt;
        if (Math.hypot(player.x - unit.x, player.y - unit.y) <= 40) {
            unit.speed = 0;
            unit.angle = Math.atan2(player.y - unit.y, player.x - unit.x) + Math.PI / 2;
            if (unit.meleeCooldown <= 0) {
                unit.meleeCooldown = 50;
                unit.punchTimer = 12;
                if (!player.isInvulnerable) damagePlayer(7);
            }
            return;
        }
    }

    if (!isCar && playerCar) {
        const playerCarSpeed = Math.abs(playerCar.speed);
        if (playerCarSpeed > POLICE_OFFICER_MIN_CAR_SPEED) {
            unit.speed = 0;
            const dx = playerCar.x - unit.x;
            const dy = playerCar.y - unit.y;
            const carDistance = Math.hypot(dx, dy);

            if (carDistance > 0) {
                unit.angle = Math.atan2(dy, dx) + Math.PI / 2;
            }

            if (unit.policeFireCooldown === undefined) unit.policeFireCooldown = 0;
            unit.policeFireCooldown -= dt;

            if (carDistance <= POLICE_OFFICER_SHOOT_RANGE && unit.policeFireCooldown <= 0) {
                fireOfficerBullet(unit, playerCar);
                unit.policeFireCooldown = POLICE_OFFICER_FIRE_COOLDOWN;
            }
            return;
        }
    }
 if (isCar) {
        const playerIsMoving = Math.abs(player.speed || 0) > 0.05;
        const policeCarIsNearPlayer = isPlayerNearPoliceUnit(120, unit);

        if (!playerIsMoving && policeCarIsNearPlayer) {

            if (unit.policeChaseTimerState === "CHASING") {
                unit.policeChaseTimerState = "STOPPING";
                unit.policeStopTimer = 0.6 * 60;
                unit.policeCoastAngle = unit.angle - Math.PI / 2;
                unit.policeCoastSpeed =
                    Math.abs(unit.speed) > 0.05
                        ? Math.abs(unit.speed)
                        : 3.2;
            }

            if (unit.policeChaseTimerState === "STARTING") {
                unit.policeChaseTimerState = "STARTING_PAUSED";
                unit.speed = 0;
                return;
            }

            if (unit.policeChaseTimerState === "STARTING_PAUSED") {
                unit.speed = 0;
                return;
            }

            if (unit.policeChaseTimerState === "STOPPING") {
                unit.policeStopTimer -= dt;

                const coastSpeed = unit.policeCoastSpeed;
                const coastAngle = unit.policeCoastAngle;
                // Don't let fake inertia force the car into an obstacle.
                const coastAvoidance = getPoliceObstacleAvoidance(
                    unit,
                    coastAngle,
                    cars
                );

                if (coastAvoidance.blocked) {
                    // Cancel the fixed-angle coast and resume normal
                    // pursuit steering immediately.
                    unit.policeStopTimer = 0;
                    unit.policeChaseTimerState = "CHASING";
                } else {

                unit.speed = coastSpeed;
                unit.angle = coastAngle + Math.PI / 2;

                const nextX = unit.x + Math.cos(coastAngle) * coastSpeed * dt;
                const nextY = unit.y + Math.sin(coastAngle) * coastSpeed * dt;

                if (isGrassOrRoad(nextX, nextY)) {
                    unit.x = nextX;
                    unit.y = nextY;
                } else {
                    const xWalkable = isGrassOrRoad(nextX, unit.y);
                    const yWalkable = isGrassOrRoad(unit.x, nextY);

                    if (xWalkable && yWalkable) {
                        unit.x = nextX;
                        unit.y = nextY;
                    } else if (xWalkable) {
                        unit.x = nextX;
                    } else if (yWalkable) {
                        unit.y = nextY;
                    }
                }

                if (unit.policeStopTimer <= 0) {
                    unit.policeStopTimer = 0;
                    unit.speed = 0;
                    unit.policeChaseTimerState = "STOPPED";
                }

                }        return;
            }

            if (unit.policeChaseTimerState === "STOPPED") {
                unit.speed = 0;
                return;
            }
        } else {
            if (unit.policeChaseTimerState === "STOPPING") {
                unit.policeStopTimer = 0;
                unit.policeStartTimer = 0.5 * 60;
                unit.policeChaseTimerState = "STARTING";
                unit.speed = 0;
                return;
            }

            if (unit.policeChaseTimerState === "STOPPED") {
                unit.policeStartTimer = 0.5 * 60;
                unit.policeChaseTimerState = "STARTING";
                unit.speed = 0;
                return;
            }

            if (unit.policeChaseTimerState === "STARTING_PAUSED") {
                unit.policeChaseTimerState = "STARTING";
            }

            if (unit.policeChaseTimerState === "STARTING") {
                unit.speed = 0;
                unit.policeStartTimer -= dt;

                if (unit.policeStartTimer > 0) {
                    return;
                }

                unit.policeStartTimer = 0;
                unit.policeChaseTimerState = "CHASING";
            }
        }
    }

    const chaseTarget =
        playerCar && !playerCar.exploded
            ? playerCar
            : player;

    const chaseDistance = Math.hypot(
        chaseTarget.x - unit.x,
        chaseTarget.y - unit.y
    );

    if (chaseDistance > 35) {
        if (unit.repathTimer === undefined) {
            unit.repathTimer = 0;
        }

        unit.repathTimer -= dt;

        if (unit.repathTimer <= 0) {
            unit.policePath = navigationSystem.findPath(
                unit.x,
                unit.y,
                chaseTarget.x,
                chaseTarget.y
            );

            // 20 frames; a failed search waits 60.
                unit.repathTimer = unit.policePath ? 20 : 60;
        }
    }

    const path = unit.policePath;
    let moveAngle = unit.angle;

    if (path && path.length > 1) {
        const nextWaypoint = path[1];
        moveAngle = Math.atan2(nextWaypoint.y - unit.y, nextWaypoint.x - unit.x);
    } else {
        moveAngle = Math.atan2(
            chaseTarget.y - unit.y,
            chaseTarget.x - unit.x
        ); 
    }

 let avoidX = 0;
    let avoidY = 0;
    const avoidanceRadius = isCar ? 55 : 42;

    cars.forEach(otherCar => {
        if (otherCar !== unit && otherCar !== playerCar && otherCar.isPolice) {
            const dx = otherCar.x - unit.x;
            const dy = otherCar.y - unit.y;
            const d = Math.hypot(dx, dy);

            if (d < avoidanceRadius && d > 0.01) {
                const strength = (avoidanceRadius - d) / avoidanceRadius;
                avoidX -= (dx / d) * strength;
                avoidY -= (dy / d) * strength;
            }
        }
    });

    npcs.forEach(npc => {
        if (npc !== unit && npc.isPolice) {
            const dx = npc.x - unit.x;
            const dy = npc.y - unit.y;
            const d = Math.hypot(dx, dy);

            if (d < avoidanceRadius && d > 0.01) {
                const strength = (avoidanceRadius - d) / avoidanceRadius;
                avoidX -= (dx / d) * strength;
                avoidY -= (dy / d) * strength;
            }
        }
    });

    if (avoidX !== 0 || avoidY !== 0) {
        const avoidAngle = Math.atan2(avoidY, avoidX);
        const separationStrength = Math.min(0.35, Math.hypot(avoidX, avoidY) * 0.35);

        const chaseX = Math.cos(moveAngle);
        const chaseY = Math.sin(moveAngle);
        const avoidDirX = Math.cos(avoidAngle);
        const avoidDirY = Math.sin(avoidAngle);

        const finalX = chaseX * (1 - separationStrength) + avoidDirX * separationStrength;
        const finalY = chaseY * (1 - separationStrength) + avoidDirY * separationStrength;

        if (Math.hypot(finalX, finalY) > 0.001) {
            moveAngle = Math.atan2(finalY, finalX);
        }
    }

    // Pass unit to local avoidance check and stop unit if blocked
    const localAvoidance = getPoliceObstacleAvoidance(
        unit,
        moveAngle,
        cars
    );

    // Use the escape angle returned by obstacle avoidance.
    // Don't freeze directly in front of an obstruction.
    moveAngle = localAvoidance.angle;
    smoothlyTurnAIMovement(unit, moveAngle, dt, isCar);

    if (isCar) {
        const policeChaseSpeed = 3.2;
        unit.speed = policeChaseSpeed;
        const nextX = unit.x + Math.cos(moveAngle) * policeChaseSpeed * dt;
        const nextY = unit.y + Math.sin(moveAngle) * policeChaseSpeed * dt; 

        if (isGrassOrRoad(nextX, nextY)) {
            unit.x = nextX;
            unit.y = nextY;
        } else {
            const xWalkable = isGrassOrRoad(nextX, unit.y);
            const yWalkable = isGrassOrRoad(unit.x, nextY);
            if (xWalkable && yWalkable) {
                const xDist = Math.hypot(player.x - nextX, player.y - unit.y);
                const yDist = Math.hypot(player.x - unit.x, player.y - nextY);
                if (xDist <= yDist) unit.x = nextX;
                else unit.y = nextY;
            } else if (xWalkable) unit.x = nextX;
            else if (yWalkable) unit.y = nextY;
        }
    } else {
        const chaseSpeed = 1.6;
        const oldX = unit.x;
        const oldY = unit.y;
        const nextX = unit.x + Math.cos(moveAngle) * chaseSpeed * dt;
        const nextY = unit.y + Math.sin(moveAngle) * chaseSpeed * dt;

        if (isGrassOrRoad(nextX, nextY)) {
            unit.x = nextX;
            unit.y = nextY;
        } else {
            const xWalkable = isGrassOrRoad(nextX, unit.y);
            const yWalkable = isGrassOrRoad(unit.x, nextY);
            if (xWalkable && yWalkable) {
                const xDist = Math.hypot(player.x - nextX, player.y - unit.y);
                const yDist = Math.hypot(player.x - unit.x, player.y - nextY);
                if (xDist <= yDist) unit.x = nextX;
                else unit.y = nextY;
            } else if (xWalkable) unit.x = nextX;
            else if (yWalkable) unit.y = nextY;
        }

        const movedDistance = Math.hypot(unit.x - oldX, unit.y - oldY);
        if (movedDistance > 0.001) {
            unit.walkTimer = (unit.walkTimer || 0) + chaseSpeed * dt * 0.12;
            unit.speed = chaseSpeed;
        } else {
            unit.speed = 0;
        }
    }
}
// Hard limits so a replacement responder can never be spawned in a loop.
const POLICE_ROADBLOCK_FALLBACK_MAX = 3;        // replacements per escape
const POLICE_ROADBLOCK_FALLBACK_MIN_GAP_MS = 4000;

// Stand a responder down without spawning anything in its place.
function releaseRoadblockResponder(patrol) {
    const S = policeResponseState;

    if (
        patrol &&
        Array.isArray(cars) &&
        cars.includes(patrol) &&
        patrol.policeState === "RESPONDING"
    ) {
        patrol.policeState = "PATROL";
        patrol.speed = 0;
        patrol.isParked = false;
        patrol.roadblockResponseTimer = 0;

        if (typeof patrol.stopSiren === "function") {
            patrol.stopSiren();
        } else {
            patrol.sirenState = 0;
        }
    }

    S.roadblockResponder = null;
    S.roadblockFallbackCount = 0;
    S.roadblockFallbackAt = 0;
}

function dispatchRoadblockFallback() {
    if (typeof player === "undefined" || !player) {
        return null;
    }

    const S = policeResponseState;

    // Nobody is looking for the player any more: nothing to reinforce.
    if (!player.wanted && !player.beingChased) {
        return null;
    }

    // Never during an arrest / release sequence.
    if (player.isBeingArrested || player.isArrestPassenger) {
        return null;
    }

    // Rate limit + attempt cap: this function must never fire every frame.
    const now = Date.now();
    if (
        (S.roadblockFallbackCount | 0) >= POLICE_ROADBLOCK_FALLBACK_MAX ||
        now - (S.roadblockFallbackAt || 0) < POLICE_ROADBLOCK_FALLBACK_MIN_GAP_MS
    ) {
        return null;
    }
    S.roadblockFallbackCount = (S.roadblockFallbackCount | 0) + 1;
    S.roadblockFallbackAt = now;

    const spawnPos = findPoliceResponseSpawnPoint(
        true,
        POLICE_REINFORCE_MIN_DISTANCE,
        true,
        POLICE_SPAWN_CANDIDATES,
        true
    );

    if (!spawnPos) {
        policeResponseState.reinforceTimer =
            POLICE_REINFORCE_RETRY;
        return null;
    }

    const reinforcement = spawnPoliceReinforcementCar(spawnPos);

    if (!reinforcement) {
        policeResponseState.reinforceTimer =
            POLICE_REINFORCE_RETRY;
        return null;
    }

    reinforcement.angle = Math.atan2(
        player.y - reinforcement.y,
        player.x - reinforcement.x
    ) + Math.PI / 2;

    // It must approach first; it is not yet an active chaser.
    reinforcement.policeState = "RESPONDING";
    reinforcement.isParked = false;
    reinforcement.hasDriver = true;
    reinforcement.roadblockResponseTimer = 720;
    
    reinforcement.roadblockResponseRepathTimer = 0;

    policeResponseState.roadblockResponder = reinforcement;
    policeResponseState.reinforceFails = 0;
    policeResponseState.reinforceWasAtCap = false;
    policeResponseState.reinforceCooldown = 0;
    policeResponseState.reinforceTimer = 720;

    if (
        typeof taxiManager !== "undefined" &&
        taxiManager.setMessage
    ) {
        taxiManager.setMessage(
            "Police reinforcements dispatched!",
            180
        );
    }

    return reinforcement;
}
    function updateRoadblockPatrolResponse(dt, player, cars) {
    const S = policeResponseState;
    const patrol = S.roadblockResponder;

    if (!patrol) return;

    // The player is neither wanted nor chased (wanted expired, crime cases
    // cleared, ...). Release the responder; NEVER replace it. The generic
    // "clear police when not wanted" pass resets RESPONDING cars to PATROL
    // every frame, which used to look like an invalid responder and caused a
    // new reinforcement to be spawned every single frame.
    if (!player.wanted && !player.beingChased) {
        releaseRoadblockResponder(patrol);
        return;
    }

    // If the chase ends, release the patrol instead of spawning
    // an unnecessary reinforcement.
    // A roadblock response is dispatched BEFORE the chase starts.
// Keep the responder moving until it reaches the player.
if (player.isBeingArrested || player.isArrestPassenger) {
    if (patrol.policeState === "RESPONDING") {
        patrol.policeState = "PATROL";
        patrol.speed = 0;
        patrol.isParked = false;

        if (typeof patrol.stopSiren === "function") {
            patrol.stopSiren();
        } else {
            patrol.sirenState = 0;
        }
    }

    S.roadblockResponder = null;
    return;                   
    }

    // A destroyed, stolen, removed, or driverless responder cannot fulfil
    // the request. Fall back to a new car (rate-limited, see the function).
    if (
        !cars.includes(patrol) ||
        !patrol.isPolice ||
        patrol.isRoadblockUnit ||
        patrol.isStolen ||
        patrol.exploded ||
        patrol.health <= 0 ||
        !patrol.hasDriver
    ) {
        S.roadblockResponder = null;
        dispatchRoadblockFallback();
        return;
    }

    // The responder is fine but some other system changed its state
    // (reset to PATROL, taken over by the chase code, ...). Just let go of
    // it; spawning a replacement here is what made the loop possible.
    if (patrol.policeState !== "RESPONDING") {
        S.roadblockResponder = null;
        return;
    }

    const distance = Math.hypot(
        player.x - patrol.x,
        player.y - patrol.y
    );

    if (distance <= 240) {
    patrol.policeState = "CHASE";
    patrol.isParked = false;

    player.beingChased = true;
    S.chaseActive = true;

    patrol.roadblockResponseTimer = 0;
    patrol.roadblockResponseRepathTimer = 0;

    S.roadblockResponder = null;
    S.roadblockFallbackCount = 0;
    S.roadblockFallbackAt = 0;
    S.reinforceTimer = POLICE_REINFORCE_FIRST_DELAY;
    S.reinforceCooldown = 0;
    S.reinforceFails = 0;
    S.reinforceWasAtCap = false;
    return;
    }

    patrol.roadblockResponseTimer -= dt;

    if (patrol.roadblockResponseTimer <= 0) {
        // The patrol failed to arrive within 12 seconds.
        patrol.policeState = "PATROL";
        patrol.speed = 0;
        patrol.isParked = false;

        if (typeof patrol.stopSiren === "function") {
            patrol.stopSiren();
        } else {
            patrol.sirenState = 0;
        }

        S.roadblockResponder = null;
        dispatchRoadblockFallback();
        return;
    }

    // Follow the player's LIVE coordinates using the existing
    // navigation/path-following helper.
    // Recalculate the route periodically as the player moves.
    patrol.roadblockResponseRepathTimer -= dt;

    if (patrol.roadblockResponseRepathTimer <= 0) {
        patrol.roadblockResponseRepathTimer = 30;

        patrol.arrestTransportPath = null;
        patrol.arrestTransportRepathTimer = 0;
    }

    moveArrestPoliceCar(
        patrol,
        player.x,
        player.y,
        dt,
        3.2
    );
}

const POLICE_STATIONARY_ARREST_RADIUS = 150;
const POLICE_STATIONARY_ARREST_TIME = 270; // 4.5 seconds at 60 FPS
const POLICE_STATIONARY_DISPLACEMENT = 100;  // Meaningful movement in pixels

let policeStationaryArrest = {
    x: null,
    y: null,
    timer: 0
};

function updatePoliceStationaryArrest(dt, player, cars, npcs) {
    const reset = () => {
        policeStationaryArrest.x = null;
        policeStationaryArrest.y = null;
        policeStationaryArrest.timer = 0;
    };

        if (
        !player ||
        !player.wanted ||
        player.isBeingArrested ||
        player.isArrestPassenger
    ) {
        reset();
        return false;
        }

    // A living police officer or police car must remain within 150 px.
    const validPoliceUnit = unit => {
    if (
        !unit ||
        !unit.isPolice ||
        unit === playerCar ||
        unit.isStolen ||
        unit.exploded ||
        (unit.health !== undefined && unit.health <= 0) ||
        unit.isInjured ||
        unit.isPassenger ||
        unit.isArrestPassenger
    ) {
        return false;
    }

    // Only explicitly recognized police states qualify.
    // Entities with a missing or unrelated state are rejected.
    const validStates = [
        "PATROL",
        "WARNING",
        "CHASE",
        "ARRESTING",
        "RESPONDING"
    ];

    if (!validStates.includes(unit.policeState)) {
        return false;
    }

    // A police car must have a driver.
    if (
        unit.length !== undefined &&
        unit.hasDriver !== true
    ) {
        return false;
    }

    // Exclude angry drivers explicitly, if one ever enters these arrays.
    if (
        typeof AngryDriver !== "undefined" &&
        unit instanceof AngryDriver
    ) {
        return false;
    }

    return true;
};
    const arrestRadiusSq =
    POLICE_STATIONARY_ARREST_RADIUS *
    POLICE_STATIONARY_ARREST_RADIUS;

const isNearbyValidPolice = unit => {
    if (!validPoliceUnit(unit)) return false;

    const dx = player.x - unit.x;
    const dy = player.y - unit.y;

    return dx * dx + dy * dy <= arrestRadiusSq;
};
    const nearbyPolice =
    cars.some(isNearbyValidPolice) ||
    npcs.some(isNearbyValidPolice);

    if (!nearbyPolice) {
        reset();
        return false;
    }

    const state = policeStationaryArrest;

    if (state.x === null || state.y === null) {
        state.x = player.x;
        state.y = player.y;
        state.timer = 0;
        return false;
    }

    const displacement = Math.hypot(
        player.x - state.x,
        player.y - state.y
    );

    if (displacement >= POLICE_STATIONARY_DISPLACEMENT) {
        // Player moved meaningfully: begin a fresh 5-second window.
        state.x = player.x;
        state.y = player.y;
        state.timer = 0;
        return false;
    }

    state.timer += Math.max(0, dt || 0);

    if (state.timer < POLICE_STATIONARY_ARREST_TIME) {
        return false;
    }

    reset();


    executeArrestProcess();
    return true;
}
// --- STAGE 4A: REVISED POLICE RECOGNITION, WARNING, ARREST & CHASE SYSTEM ---
function updatePoliceStage4A(dt, player, cars, npcs) {
    if (!player) return;
    if (player.beingChased === undefined) player.beingChased = false;

    cars.forEach(c => {
        if (
            c &&
            c.isPolice &&
            (c.health <= 0 || c.exploded) &&
            (c.policeState === "WARNING" || c.policeState === "CHASE" || c.policeState === "ARRESTING")
        ) {
            c.speed = 0;
            c.isParked = true;
            c.policeState = "PATROL";

            if (typeof c.stopSiren === 'function') {
                c.stopSiren();
            } else {
                c.sirenState = 0;
            }

            c.warningTimer = 0;
            c.graceTimer = 0;
            c.arrestStage = 0;
            c.arrestTimer = 0;
        }
    });

    updateSurrenderButtonVisibility();

    if (player.isBeingArrested) {
        updateArrestTransport(dt);
        return;
    }
    
    // Automatically arrest a stationary player near valid police.
    if (
        updatePoliceStationaryArrest(
            dt,
            player,
            cars,
            npcs
        )
    ) {
        return;
    }
    updateRoadblockPatrolResponse(dt, player, cars);

    // Add session-only points for surviving an active chase.
    if (player.beingChased) {
        chaseScoreTimer += Math.max(0, dt || 0);

        // dt is measured in approximately 1/60-second frame units.
        while (chaseScoreTimer >= 60) {
            chaseScoreTimer -= 60;

            chaseWantedScore = Math.min(
                100,
                chaseWantedScore + 0.25
            );

            refreshWantedScore();
        }
    }
    // --- POLICE CHASE ESCAPE ---
    if (player.beingChased) {
        const POLICE_ESCAPE_DISTANCE = 450;

        const nearbyChasingCar = cars.some(c =>
            c &&
            c.isPolice &&
            c !== playerCar &&
            !c.exploded &&
            c.health > 0 &&
            c.policeState === "CHASE" &&
            Math.hypot(player.x - c.x, player.y - c.y) <= POLICE_ESCAPE_DISTANCE
        );

        const nearbyChasingOfficer = npcs.some(n =>
            n &&
            n.isPolice &&
            n.policeState === "CHASE" &&
            Math.hypot(player.x - n.x, player.y - n.y) <= POLICE_ESCAPE_DISTANCE
        );

        if (!nearbyChasingCar && !nearbyChasingOfficer) {
    // Successful escape bonus; not saved to localStorage.
    chaseWantedScore = Math.min(
        100,
        chaseWantedScore + 5
    );

    refreshWantedScore();

    player.beingChased = false;
            player.wanted = true;

            if (typeof taxiManager !== 'undefined' && taxiManager.setMessage) {
                taxiManager.setMessage("You escaped! they are searching for you", 240);
            }

            cars.forEach(c => {
                if (c && c.isPolice && c.policeState === "CHASE") {
                    if (typeof c.stopSiren === 'function') {
                        c.stopSiren();
                    } else {
                        c.sirenState = 0;
                    }

                    c.policeState = "PATROL";
                    c.isParked = false;
                    c.warningTimer = 0;
                    c.graceTimer = 0;
                    c.arrestStage = 0;
                    c.arrestTimer = 0;
                }
            });

            npcs.forEach(n => {
                if (n && n.isPolice && n.policeState === "CHASE") {
                    n.policeState = "PATROL";
                    n.speed = 0.3 + Math.random() * 0.4;
                }
            });

            if (surrenderBtn) {
                surrenderBtn.style.display = 'none';
            }

            return;
        }
    }

    // 1. CLEAR ALL POLICE UNITS WHEN NOT WANTED
    if (!player.wanted && !player.beingChased) {
        cars.forEach(c => {
            if (
                c.isPolice &&
                c.policeState &&
                c.policeState !== "PATROL" &&
                c.policeState !== "ASSAULT_RESPONSE" &&
                c.policeState !== "ASSAULT_RESPONSE_PARKED"
            ) {
                if (typeof c.stopSiren === 'function') c.stopSiren();
                else c.sirenState = 0;
                c.isParked = false;
                c.policeState = "PATROL";
                c.warningTimer = 0;
                c.graceTimer = 0;
                c.arrestStage = 0;
                c.arrestTimer = 0;
                c.saidStepOut = false;
                c.saidArrested = false;
            }
        });

        npcs.forEach(n => {
            if (
                n.isPolice &&
                n.policeState &&
                n.policeState !== "PATROL" &&
                n.policeState !== "ASSAULT_WITNESS"
            ) {    
                n.speed = 0.3 + Math.random() * 0.4;
                n.policeState = "PATROL";
                n.saidStepOut = false;
                n.saidArrested = false;
            }
        });

        player.beingChased = false;
        isPlayerSurrendered = false;

        if (surrenderBtn) surrenderBtn.style.display = 'none';
        return;
    }

    // Find any police unit currently in WARNING or ARRESTING mode
    let warningOrArrestingUnit = cars.find(c => c.isPolice && c !== playerCar && c.hasDriver && (c.policeState === "WARNING" || c.policeState === "ARRESTING")) ||
                                 npcs.find(n => n.isPolice && (n.policeState === "WARNING" || n.policeState === "ARRESTING"));

    // 2. DETECT WANTED PLAYER (Spotting unit)
    if (player.wanted && !player.beingChased && !warningOrArrestingUnit) {
        let closestUnit = null;
        let minDistance = 110;

        cars.forEach(c => {
            if (
                c.isPolice &&
                c !== playerCar &&
                c.hasDriver &&
                !c.isStolen &&
                !c.exploded &&
                c.health > 0 &&   
                (!c.policeState || c.policeState === "PATROL")
            ) {
                let dist = Math.hypot(player.x - c.x, player.y - c.y);
                if (dist < minDistance) {
                    minDistance = dist;
                    closestUnit = c;
                }
            }
        });

        npcs.forEach(npc => {
            if (
                npc.isPolice &&
                !npc.isInjured &&
                (!npc.policeState || npc.policeState === "PATROL")
            ) {
                let dist = Math.hypot(player.x - npc.x, player.y - npc.y);    
                if (dist < minDistance) {
                    minDistance = dist;
                    closestUnit = npc;
                }
            }
        });

        if (closestUnit) {
            warningOrArrestingUnit = closestUnit;
            warningOrArrestingUnit.policeState = "WARNING";
  if (warningOrArrestingUnit.isRoadblockUnit) {
    warningOrArrestingUnit.roadblockEscapeAwarded = false;
  }          warningOrArrestingUnit.warningTimer = 480;
            warningOrArrestingUnit.saidStepOut = false;
            warningOrArrestingUnit.saidArrested = false;

            if (warningOrArrestingUnit.length !== undefined) {
                warningOrArrestingUnit.speed = 0;
                warningOrArrestingUnit.isParked = true;
                if (typeof warningOrArrestingUnit.playSiren === 'function') warningOrArrestingUnit.playSiren(1);
                else warningOrArrestingUnit.sirenState = 1;
            } else {
                warningOrArrestingUnit.speed = 0;
            }

            if (typeof taxiManager !== 'undefined' && taxiManager.setMessage) {
                taxiManager.setMessage("Police wants to stop you!", 180);
            }
        }
    }

    // 3. WARNING & ARREST SEQUENCE
    if (warningOrArrestingUnit) {
        const isCar = warningOrArrestingUnit.length !== undefined;
        let officerNPC = !isCar ? warningOrArrestingUnit : (
            warningOrArrestingUnit.associatedOfficer ||
            npcs.find(n => n.isPolice && Math.hypot(n.x - warningOrArrestingUnit.x, n.y - warningOrArrestingUnit.y) < 200)
        );

        if (warningOrArrestingUnit.policeState === "WARNING") {
            updateSurrenderButtonVisibility();
            warningOrArrestingUnit.warningTimer -= dt;
            warningOrArrestingUnit.speed = 0;

            if (!warningOrArrestingUnit.graceTimer) warningOrArrestingUnit.graceTimer = 60;
            if (warningOrArrestingUnit.graceTimer > 0) warningOrArrestingUnit.graceTimer -= dt;

            if (officerNPC && typeof officerNPC.say === 'function') {
                if (playerCar) {
                    if (!warningOrArrestingUnit.saidStepOut) {
                        officerNPC.say("Step out!", 140);
                        warningOrArrestingUnit.saidStepOut = true;
                    } else if (warningOrArrestingUnit.warningTimer <= 340 && !warningOrArrestingUnit.saidArrested) {
                        officerNPC.say("You are arrested!", 180);
                        warningOrArrestingUnit.saidArrested = true;
                    }
                } else if (!warningOrArrestingUnit.saidArrested) {
                    officerNPC.say("You are arrested!", 180);
                    warningOrArrestingUnit.saidArrested = true;
                }
            }

            if (isPlayerSurrendered) {
                isPlayerSurrendered = false;
                warningOrArrestingUnit.policeState = "ARRESTING";
                warningOrArrestingUnit.arrestStage = 0;
                warningOrArrestingUnit.arrestTimer = 30;
                if (surrenderBtn) surrenderBtn.style.display = 'none';
            
            } else if (warningOrArrestingUnit.graceTimer <= 0 &&
                (
                    Math.hypot(
                        player.x - warningOrArrestingUnit.x,
                        player.y - warningOrArrestingUnit.y
                    ) > 250 ||
                    (playerCar
                        ? Math.abs(playerCar.speed || 0)
                        : Math.abs(player.speed || 0)) > 2.5 ||
                    warningOrArrestingUnit.warningTimer <= 0
                )) {

                // ROADBLOCK UNITS ONLY WARN THE PLAYER.
                // They never initiate a chase or change player.beingChased.
                
if (warningOrArrestingUnit.isRoadblockUnit) {
    const actuallyEscaped =
        Math.hypot(
            player.x - warningOrArrestingUnit.x,
            player.y - warningOrArrestingUnit.y
        ) > 250 ||
        (playerCar
            ? Math.abs(playerCar.speed || 0)
            : Math.abs(player.speed || 0)) > 2.5;
if (
    actuallyEscaped &&
    !warningOrArrestingUnit.roadblockEscapeAwarded
) {
    // Handle this escape encounter once. Roadblock escapes do not
    // award wanted points or activate the chase by themselves.
    warningOrArrestingUnit.roadblockEscapeAwarded = true;

    if (!player.beingChased) {
        let nearestPatrol = null;
        let nearestDistance = 1100;
        const MAX_PATROL_DISTANCE = 1100;
    

    // Search ALL police cars, including ordinary city police.
    for (let i = 0; i < cars.length; i++) {
        const patrol = cars[i];

        if (
            !patrol ||
            patrol === playerCar ||
            !patrol.isPolice ||
            patrol.isRoadblockUnit ||
            patrol.isStolen ||
            patrol.exploded ||
            patrol.health <= 0 ||
            patrol.isInjured ||
            !patrol.hasDriver ||
            patrol.isPassenger ||
            patrol.hasArrestPassenger ||
            (
                patrol.policeState &&
                patrol.policeState !== "PATROL"
            )
        ) {
            continue;
        }

        const distance = Math.hypot(
            player.x - patrol.x,
            player.y - patrol.y
        );

        if (distance < nearestDistance) {
            nearestDistance = distance;
            nearestPatrol = patrol;
        }
    }

    // The responder is approaching; the chase has not started yet.
policeResponseState.roadblockFallbackCount = 0;
policeResponseState.roadblockFallbackAt = 0;
policeResponseState.chaseActive = false;
policeResponseState.reinforceFails = 0;
policeResponseState.reinforceWasAtCap = false;
policeResponseState.reinforceCooldown = 0;

    if (nearestPatrol) {
        // Reserve this unit so the normal scheduler won't dispatch
        // a duplicate while it is approaching the player.
        nearestPatrol.policeState = "RESPONDING";
        nearestPatrol.isParked = false;
        nearestPatrol.roadblockResponseTimer = 720;
        nearestPatrol.roadblockResponseRepathTimer = 0;

        policeResponseState.roadblockResponder = nearestPatrol;
        policeResponseState.reinforceTimer = 720;

        if (typeof nearestPatrol.playSiren === "function") {
            nearestPatrol.playSiren(2);
        } else {
            nearestPatrol.sirenState = 2;
        }

        if (
            typeof taxiManager !== "undefined" &&
            taxiManager.setMessage
        ) {
            taxiManager.setMessage(
                "Nearby patrol responding!",
                180
            );
        }
    } else {
        // No eligible patrol within 1,100 pixels: spawn immediately.
        policeResponseState.roadblockResponder = null;
        policeResponseState.reinforceTimer = 0;

        dispatchRoadblockFallback();
    }
}
    }

    // Release the warning slot so other police can respond.
    warningOrArrestingUnit.policeState = "PATROL";
    warningOrArrestingUnit.warningTimer = 0;
    warningOrArrestingUnit.graceTimer = 0;
    warningOrArrestingUnit.arrestStage = 0;
    warningOrArrestingUnit.arrestTimer = 0;
    warningOrArrestingUnit.saidStepOut = false;
    warningOrArrestingUnit.saidArrested = false;

    // The roadblock vehicle stays parked at its position.
    warningOrArrestingUnit.speed = 0;
    warningOrArrestingUnit.isParked = true;

    if (typeof warningOrArrestingUnit.stopSiren === "function") {
        warningOrArrestingUnit.stopSiren();
    } else {
        warningOrArrestingUnit.sirenState = 0;
    }

    // Prevent this same roadblock from immediately warning again.
    warningOrArrestingUnit.roadblockWarningResolved = true;
    warningOrArrestingUnit.roadblockEscapeAwarded = false;
} else {
    // Preserve normal police behavior.
    player.beingChased = true;
    warningOrArrestingUnit.policeState = "CHASE";

    if (
        typeof taxiManager !== "undefined" &&
        taxiManager.setMessage
    ) {
        taxiManager.setMessage("You are being chased!", 180);
    }
}
            }
            } else if (warningOrArrestingUnit.policeState === "ARRESTING") {
            if (surrenderBtn) {
                surrenderBtn.style.display = 'none';
            }

            warningOrArrestingUnit.speed = 0;
            return;
        }                
    }

    // 4. JOIN CHASE MECHANIC FOR NEARBY UNITS
    if (player.beingChased) {
        updateSurrenderButtonVisibility();
        // Caps follow the current wantedScore tier and are recalculated every
        // frame. Only units actively chasing count (roadblock units never do).
        const chaseCaps = getPoliceChaseCaps();
        let activeChasingCars = countActivePoliceChasers(cars);
        let activeChasingOfficers = countActivePoliceChasers(npcs);

        if (activeChasingCars < chaseCaps.cars) {
            cars.forEach(c => {
                if (
                    activeChasingCars < chaseCaps.cars &&
                    c.isPolice &&
                    c !== playerCar &&
                    c.hasDriver &&
                    !c.isStolen &&
                    !c.exploded &&
                    c.health > 0 &&
                    !c.isRoadblockUnit &&
                    (!c.policeState || c.policeState === "PATROL")
                ) {
                    if (Math.hypot(player.x - c.x, player.y - c.y) <= 240) {
                        c.policeState = "CHASE";
                        c.isParked = false;
                        activeChasingCars++;
                        if (typeof taxiManager !== 'undefined' && taxiManager.setMessage) {
                            taxiManager.setMessage("A police car joined the chase!", 180);
                        }
                    }
                }
            });
        }

        if (activeChasingOfficers < chaseCaps.officers) {
            npcs.forEach(n => {
                if (
                    activeChasingOfficers < chaseCaps.officers &&
                    n.isPolice &&
                    !n.isInjured &&
                    (!n.policeState || n.policeState === "PATROL")
                ) {  
                    if (Math.hypot(player.x - n.x, player.y - n.y) <= 240) {
                        n.policeState = "CHASE";
                        activeChasingOfficers++;
                        if (typeof taxiManager !== 'undefined' && taxiManager.setMessage) {
                            taxiManager.setMessage("A police unit joined the chase!", 180);
                        }
                    }
                }
            });
        }

        // 5. UPDATE MOVEMENT & BEHAVIOR FOR ALL ACTIVE CHASING UNITS
        cars.forEach(c => {
            if (c.isPolice && c.policeState === "CHASE") {
                updateSinglePoliceChase(c, dt, player, cars, npcs);
            }
        });

        npcs.forEach(n => {
            if (n.isPolice && n.policeState === "CHASE") {
                updateSinglePoliceChase(n, dt, player, cars, npcs);
            }
        });
    }
}
// ============================================================
// POLICE ROADBLOCK SYSTEM (StreetBound)
// Include / load after police.js (wanted score + police AI).
// ============================================================
// Activates cumulatively with wanted score. Parked police cars
// + physical barricades. Geometry is detected from the collision
// map; placement is deferred until the player is far enough away.
// ============================================================

const ROADBLOCK_SAFE_DISTANCE = 550;
const ROADBLOCK_MIN_ROAD_WIDTH = 28;
const ROADBLOCK_MAX_SEARCH = 90;
const ROADBLOCK_THRESHOLDS = [23, 35, 45, 55, 65];

const ROADBLOCK_CANDIDATES = [
    { id: "A", x: 3285, y: 1140 },
    { id: "B", x: 2792, y: 1883 },
    { id: "C", x: 843,  y: 1272 },
    { id: "D", x: 2469, y: 484  },
    { id: "E", x: 2537, y: 1246 }
];

const roadblockLocations = {};

const roadblockState = {
    activeIds: [],
    pendingIds: [],
    selectedOrder: [],
    selectionSeeded: false,
    barricades: [],
    cars: [],
    nextBarricadeId: 1,
    nextCarIdBase: 810000
};

function roadblockResetSelection() {
    roadblockState.activeIds = [];
    roadblockState.pendingIds = [];
    roadblockState.selectedOrder = [];
    roadblockState.selectionSeeded = false;
    for (const id of Object.keys(roadblockLocations)) {
        const loc = roadblockLocations[id];
        loc.active = false;
        loc.pending = false;
        loc.spawned = false;
        loc.geometry = null;
        loc.invalid = loc.invalid || false;
    }
}

function roadblockInitLocations() {
    for (const c of ROADBLOCK_CANDIDATES) {
        if (!roadblockLocations[c.id]) {
            roadblockLocations[c.id] = {
                id: c.id,
                x: c.x,
                y: c.y,
                active: false,
                pending: false,
                spawned: false,
                geometry: null,
                invalid: false,
                invalidReason: null
            };
        }
    }
}

function roadblockIsRoadSurface(x, y) {
    if (
        !collisionData ||
        typeof mapWidth !== "number" ||
        typeof mapHeight !== "number" ||
        mapWidth <= 0 ||
        mapHeight <= 0
    ) {
        return false;
    }

    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px < 0 || py < 0 || px >= mapWidth || py >= mapHeight) {
        return false;
    }

    const index = (py * mapWidth + px) * 4;
    const terrain = getTerrainType(
        collisionData[index],
        collisionData[index + 1],
        collisionData[index + 2]
    );

    // Road edges and antialiased asphalt are classified as TRANSITION by the
    // map parser. Excluding them reduces the apparent road to isolated pixels.
    return terrain === "ROAD" || terrain === "TRANSITION";
}

function roadblockSampleRoadPoint(cx, cy, radius) {
    const isCoreRoad = typeof isRoadColor === "function"
        ? isRoadColor
        : roadblockIsRoadSurface;

    if (isCoreRoad(cx, cy)) {
        return { x: cx, y: cy };
    }

    let best = null;
    let bestDist = Infinity;
    const step = 6;

    for (let r = step; r <= radius; r += step) {
        const samples = Math.max(8, Math.floor((Math.PI * 2 * r) / step));
        for (let i = 0; i < samples; i++) {
            const a = (i / samples) * Math.PI * 2;
            const x = cx + Math.cos(a) * r;
            const y = cy + Math.sin(a) * r;
            if (isCoreRoad(x, y)) {
                const d = Math.hypot(x - cx, y - cy);
                if (d < bestDist) {
                    bestDist = d;
                    best = { x, y };
                }
            }
        }
        if (best && bestDist <= r) break;
    }
    return best;
}

function roadblockMeasureWidth(px, py, nx, ny) {
    let left = 0;
    let right = 0;
    const max = 80;
    for (let d = 2; d <= max; d += 2) {
        if (roadblockIsRoadSurface(px - nx * d, py - ny * d)) {
            left = d;
        } else break;
    }
    for (let d = 2; d <= max; d += 2) {
        if (roadblockIsRoadSurface(px + nx * d, py + ny * d)) {
            right = d;
        } else break;
    }
    return { left, right, width: left + right };
}

function roadblockEstimateDirection(px, py) {
    const R = 36;
    let sumX = 0, sumY = 0, sumXX = 0, sumYY = 0, sumXY = 0, n = 0;
    const step = 4;

    for (let dy = -R; dy <= R; dy += step) {
        for (let dx = -R; dx <= R; dx += step) {
            if (dx * dx + dy * dy > R * R) continue;
            if (roadblockIsRoadSurface(px + dx, py + dy)) {
                sumX += dx;
                sumY += dy;
                sumXX += dx * dx;
                sumYY += dy * dy;
                sumXY += dx * dy;
                n++;
            }
        }
    }

    if (n < 8) return null;

    const meanX = sumX / n;
    const meanY = sumY / n;
    const covXX = sumXX / n - meanX * meanX;
    const covYY = sumYY / n - meanY * meanY;
    const covXY = sumXY / n - meanX * meanY;

    const trace = covXX + covYY;
    const det = covXX * covYY - covXY * covXY;
    const disc = Math.sqrt(Math.max(0, trace * trace / 4 - det));
    const eig = trace / 2 + disc;

    let vx, vy;
    if (Math.abs(covXY) > 1e-6) {
        vx = eig - covYY;
        vy = covXY;
    } else if (covXX >= covYY) {
        vx = 1;
        vy = 0;
    } else {
        vx = 0;
        vy = 1;
    }

    const len = Math.hypot(vx, vy) || 1;
    vx /= len;
    vy /= len;

    return { tx: vx, ty: vy, nx: -vy, ny: vx };
}

function roadblockAnalyzeGeometry(loc) {
    if (loc.geometry) return loc.geometry;
    if (loc.invalid) return null;

    if (
        typeof collisionData === "undefined" ||
        !collisionData ||
        typeof mapWidth === "undefined" ||
        mapWidth <= 0
    ) {
        return null;
    }

    const center = roadblockSampleRoadPoint(loc.x, loc.y, ROADBLOCK_MAX_SEARCH);
    if (!center) {
        loc.invalid = true;
        loc.invalidReason = "no road near candidate";
        console.log("[ROADBLOCK] Rejected " + loc.id + ": " + loc.invalidReason);
        return null;
    }

    const dir = roadblockEstimateDirection(center.x, center.y);
    if (!dir) {
        loc.invalid = true;
        loc.invalidReason = "could not estimate road direction";
        console.log("[ROADBLOCK] Rejected " + loc.id + ": " + loc.invalidReason);
        return null;
    }

    const measure = roadblockMeasureWidth(center.x, center.y, dir.nx, dir.ny);
    if (measure.width < ROADBLOCK_MIN_ROAD_WIDTH) {
        loc.invalid = true;
        loc.invalidReason = "road too narrow (" + measure.width.toFixed(0) + "px)";
        console.log("[ROADBLOCK] Rejected " + loc.id + ": " + loc.invalidReason);
        return null;
    }

    const midOffset = (measure.right - measure.left) * 0.5;
    const cx = center.x + dir.nx * midOffset;
    const cy = center.y + dir.ny * midOffset;

    if (!roadblockIsRoadSurface(cx, cy)) {
        loc.invalid = true;
        loc.invalidReason = "centerline not on road";
        console.log("[ROADBLOCK] Rejected " + loc.id + ": " + loc.invalidReason);
        return null;
    }

    loc.geometry = {
        cx,
        cy,
        tx: dir.tx,
        ty: dir.ty,
        nx: dir.nx,
        ny: dir.ny,
        halfWidth: measure.width * 0.5,
        width: measure.width
    };
    return loc.geometry;
}


function roadblockCreateBarricade(x, y, angle, length, thickness) {
    const finalLength = length || 22;
    const finalThickness = thickness || 10;

    return {
        id: roadblockState.nextBarricadeId++,
        x,
        y,
        angle,
        length: finalLength,
        thickness: finalThickness,
        cosAngle: Math.cos(angle),
        sinAngle: Math.sin(angle),
        broadRadius: Math.hypot(finalLength * 0.5, finalThickness * 0.5),
        intact: true,
        locationId: null
    };
}

function roadblockPointInBarricade(px, py, b) {
    if (!b || !b.intact) return false;

    const dx = px - b.x;
    const dy = py - b.y;
    const broadRadius = (b.broadRadius || Math.hypot(
        b.length * 0.5,
        b.thickness * 0.5
    )) + 2;

    // Cheap rejection before rotated-rectangle calculations.
    if (dx * dx + dy * dy > broadRadius * broadRadius) return false;

    const cos = Number.isFinite(b.cosAngle) ? b.cosAngle : Math.cos(b.angle);
    const sin = Number.isFinite(b.sinAngle) ? b.sinAngle : Math.sin(b.angle);

    const localX = dx * cos + dy * sin;
    const localY = -dx * sin + dy * cos;

    return (
        Math.abs(localX) <= b.length * 0.5 + 2 &&
        Math.abs(localY) <= b.thickness * 0.5 + 2
    );
}

function roadblockBlocksPoint(px, py) {
    for (let i = 0; i < roadblockState.barricades.length; i++) {
        const b = roadblockState.barricades[i];
        if (b.intact && roadblockPointInBarricade(px, py, b)) {
            return true;
        }
    }
    return false;
}

function roadblockCircleHitsBarricade(cx, cy, radius, b) {
    if (!b || !b.intact) return false;

    const dx = cx - b.x;
    const dy = cy - b.y;
    const broadRadius =
        (b.broadRadius || Math.hypot(
            b.length * 0.5,
            b.thickness * 0.5
        )) + radius;

    // Most vehicles can be rejected without rotating their coordinates.
    if (dx * dx + dy * dy > broadRadius * broadRadius) return false;

    const cos = Number.isFinite(b.cosAngle) ? b.cosAngle : Math.cos(b.angle);
    const sin = Number.isFinite(b.sinAngle) ? b.sinAngle : Math.sin(b.angle);
    const localX = dx * cos + dy * sin;
    const localY = -dx * sin + dy * cos;

    const closestX = Math.max(
        -b.length * 0.5,
        Math.min(b.length * 0.5, localX)
    );
    const closestY = Math.max(
        -b.thickness * 0.5,
        Math.min(b.thickness * 0.5, localY)
    );

    const ex = localX - closestX;
    const ey = localY - closestY;

    return ex * ex + ey * ey <= radius * radius;
}

function roadblockDestroyBarricade(b) {
    if (!b || !b.intact) return;
    b.intact = false;

    if (typeof spawnExplosionDebris === "function") {
        spawnExplosionDebris(b.x, b.y, 8);
    }
    if (typeof playSpatialSound === "function" && typeof carCrashPool !== "undefined") {
        playSpatialSound(carCrashPool, b.x, b.y, 0.55, 350);
    }
}


function roadblockCanVehicleBreak(car) {
    if (!car || car.exploded || car.health <= 0) return false;

    // Player car: barricades break only at high speed.
    if (typeof playerCar !== "undefined" && playerCar && car === playerCar) {
        return Math.abs(car.speed || 0) >= 2.3;
    }

    // Keep existing behavior for race opponents and chasing police.
    if (car.isRaceOpponent) return true;
    if (car.isPolice && car.policeState === "CHASE") return true;

    return false;
}


function roadblockHandleVehicleCollision(car) {
    if (!car || car.exploded || car.health <= 0) return;
    if (car.isRoadblockUnit) return;

    const radius = Math.max(car.width || 16, car.length || 28) * 0.35;
    const barricades = roadblockState.barricades;

    for (let i = 0; i < barricades.length; i++) {
        const b = barricades[i];
        if (!b.intact) continue;

        // Broad-phase rejection: skip barricades too far from this vehicle.
        const dx = car.x - b.x;
        const dy = car.y - b.y;
        const reach = (b.broadRadius || Math.hypot(
            b.length * 0.5,
            b.thickness * 0.5
        )) + radius;

        if (dx * dx + dy * dy > reach * reach) continue;

        if (!roadblockCircleHitsBarricade(car.x, car.y, radius, b)) {
            continue;
        }

        if (roadblockCanVehicleBreak(car)) {
            roadblockDestroyBarricade(b);
        } else {
            const d = Math.hypot(dx, dy) || 1;
            car.x += (dx / d) * 2;
            car.y += (dy / d) * 2;
            car.speed = Math.min(car.speed, 0.4);
        }
    }
}   

// Parks the roadblock's police car (first spawn and wreck replacement).
function roadblockSpawnCar(loc, geo) {
    const roadHeading = Math.atan2(geo.ty, geo.tx);
    const carAngle = roadHeading + Math.PI / 2;
    const halfW = geo.halfWidth;

    const carCount = 1;
    const carBack = 28;

    for (let i = 0; i < carCount; i++) {
        const side = carCount === 1 ? 0 : (i === 0 ? -0.35 : 0.35);
        let cx = geo.cx - geo.tx * carBack + geo.nx * halfW * side;
        let cy = geo.cy - geo.ty * carBack + geo.ny * halfW * side;

        if (typeof isAICarWalkable === "function" && !isAICarWalkable(cx, cy)) {
            cx = geo.cx - geo.tx * carBack;
            cy = geo.cy - geo.ty * carBack;
            if (typeof isAICarWalkable === "function" && !isAICarWalkable(cx, cy)) {
                continue;
            }
        }

        const id =
            Date.now() +
            roadblockState.nextCarIdBase +
            Math.floor(Math.random() * 900) +
            i;

        const policeCar = new Car(id, cx, cy, "#111111", true);
        policeCar.isPolice = true;
        policeCar.ownerType = "police";
        policeCar.type = "Commuter, Sedan";
        policeCar.width = 16;
        policeCar.length = 28;
        policeCar.baseSpeed = 3.2;
        policeCar.speed = 0;
        policeCar.isParked = true;
        policeCar.hasDriver = true;
        policeCar.angle = carAngle;
        policeCar.policeState = "PATROL";
        policeCar.isRoadblockUnit = true;
        policeCar.roadblockEscapeAwarded = false;
        policeCar.roadblockLocationId = loc.id;
        policeCar.updateAI = function () {};

        if (typeof policeCar.setSirenState === "function") {
            policeCar.setSirenState(0);
        } else {
            policeCar.sirenState = 0;
        }

        cars.push(policeCar);
        roadblockState.cars.push(policeCar);
    }
}

// Swaps a destroyed roadblock car for a new one. Returns false while the
// parking spot is still in view, so the new car never pops in on screen.
function roadblockReplaceCar(wreck) {
    const i = roadblockState.cars.indexOf(wreck);
    if (i < 0) return true;

    const loc = roadblockLocations[wreck.roadblockLocationId];
    const geo = loc && loc.geometry;

    if (geo && isEntityOnScreen({ x: geo.cx, y: geo.cy }, 350)) return false;

    roadblockState.cars.splice(i, 1);
    if (geo) roadblockSpawnCar(loc, geo);
    return true;
}

function roadblockSpawnAt(loc) {
    const geo = roadblockAnalyzeGeometry(loc);
    if (!geo) return false;

    if (typeof Car !== "function" || typeof cars === "undefined") {
        return false;
    }

    const barricadeAngle = Math.atan2(geo.ny, geo.nx);

    const halfW = geo.halfWidth;
    const segmentLen = 20;
    const count = Math.max(1, Math.min(3, Math.ceil((halfW * 2) / (segmentLen + 4))));
    const totalSpan = count * segmentLen + (count - 1) * 4;
    const startOffset = -totalSpan * 0.5 + segmentLen * 0.5;

    for (let i = 0; i < count; i++) {
        const along = startOffset + i * (segmentLen + 4);
        const bx = geo.cx + geo.nx * along;
        const by = geo.cy + geo.ny * along;

        if (!roadblockIsRoadSurface(bx, by)) {
            continue;
        }

        const b = roadblockCreateBarricade(bx, by, barricadeAngle, segmentLen, 10);
        b.locationId = loc.id;
        roadblockState.barricades.push(b);
    }

    roadblockSpawnCar(loc, geo);

    loc.spawned = true;
    loc.active = true;
    loc.pending = false;

    console.log(
        "[ROADBLOCK] Activated " +
            loc.id +
            " at (" +
            geo.cx.toFixed(0) +
            "," +
            geo.cy.toFixed(0) +
            ") width=" +
            geo.width.toFixed(0)
    );
    return true;
}

function roadblockPlayerDistanceTo(loc) {
    if (typeof player === "undefined" || !player) return Infinity;
    const geo = loc.geometry;
    const x = geo ? geo.cx : loc.x;
    const y = geo ? geo.cy : loc.y;
    return Math.hypot(player.x - x, player.y - y);
}

function roadblockDesiredCount() {
    if (typeof wantedScore === "undefined") return 0;
    const score = wantedScore;
    let count = 0;
    for (let i = 0; i < ROADBLOCK_THRESHOLDS.length; i++) {
        if (score >= ROADBLOCK_THRESHOLDS[i]) count = i + 1;
    }
    return count;
}

function roadblockEnsureSelection() {
    if (roadblockState.selectionSeeded) return;

    roadblockInitLocations();

    const ids = ROADBLOCK_CANDIDATES.map(c => c.id);
    for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const t = ids[i];
        ids[i] = ids[j];
        ids[j] = t;
    }

    const valid = [];
    for (const id of ids) {
        const loc = roadblockLocations[id];
        if (roadblockAnalyzeGeometry(loc)) {
            valid.push(id);
        }
    }

    roadblockState.selectedOrder = valid;
    roadblockState.selectionSeeded = true;
}

function roadblockTryActivatePending() {
    if (!roadblockState.pendingIds.length) return;

    const stillPending = [];
    for (const id of roadblockState.pendingIds) {
        const loc = roadblockLocations[id];
        if (!loc || loc.spawned || loc.invalid) continue;

        if (roadblockPlayerDistanceTo(loc) < ROADBLOCK_SAFE_DISTANCE) {
            stillPending.push(id);
            continue;
        }

        if (roadblockPlayerDistanceTo(loc) >= ROADBLOCK_SAFE_DISTANCE) {
            const ok = roadblockSpawnAt(loc);
            if (ok) {
                if (roadblockState.activeIds.indexOf(id) < 0) {
                    roadblockState.activeIds.push(id);
                }
            } else if (!loc.invalid) {
                stillPending.push(id);
            }
        } else {
            stillPending.push(id);
        }
    }
    roadblockState.pendingIds = stillPending;
}

function roadblockSyncToWantedScore() {
    if (
        typeof player === "undefined" ||
        !player ||
        (!player.wanted && !player.beingChased)
    ) {
        return;
    }

    if (player.isBeingArrested || player.isArrestPassenger) {
        return;
    }

    const desired = roadblockDesiredCount();
    if (desired <= 0) return;

    roadblockEnsureSelection();

    const currentlyTracked =
        roadblockState.activeIds.length + roadblockState.pendingIds.length;

    if (currentlyTracked >= desired) {
        roadblockTryActivatePending();
        return;
    }

    for (const id of roadblockState.selectedOrder) {
        if (roadblockState.activeIds.length + roadblockState.pendingIds.length >= desired) {
            break;
        }
        if (roadblockState.activeIds.indexOf(id) >= 0) continue;
        if (roadblockState.pendingIds.indexOf(id) >= 0) continue;

        const loc = roadblockLocations[id];
        if (!loc || loc.invalid || loc.spawned) continue;

        if (!roadblockAnalyzeGeometry(loc)) continue;

        loc.pending = true;
        roadblockState.pendingIds.push(id);
    }

    roadblockTryActivatePending();
}

function clearRoadblocks() {
    roadblockState.barricades = [];

    if (typeof cars !== "undefined" && Array.isArray(cars)) {
        for (const car of roadblockState.cars) {
            if (!car) continue;
            if (car.humAudio) {
                car.humAudio.pause();
                car.humAudio = null;
            }
            if (typeof car.stopSiren === "function") {
                car.stopSiren();
            } else {
                car.sirenState = 0;
            }
            const idx = cars.indexOf(car);
            if (idx >= 0) cars.splice(idx, 1);
        }
    }
    roadblockState.cars = [];

    roadblockResetSelection();
}

function updateRoadblocks(dt) {
    roadblockInitLocations();

    if (
        typeof player !== "undefined" &&
        player &&
        !player.wanted &&
        !player.beingChased &&
        !player.isBeingArrested
    ) {
        if (
            roadblockState.activeIds.length > 0 ||
            roadblockState.pendingIds.length > 0 ||
            roadblockState.barricades.length > 0 ||
            roadblockState.cars.length > 0
        ) {
            clearRoadblocks();
        }
        return;
    }

    roadblockSyncToWantedScore();

    for (const car of roadblockState.cars) {
        if (!car) continue;
        if (car.health <= 0 || car.exploded) continue;
        car.speed = 0;
        car.isParked = true;
        car.hasDriver = true;
        if (
            car.policeState !== "WARNING" &&
            car.policeState !== "ARRESTING" &&
            car.policeState !== "CHASE"
        ) {
            car.policeState = "PATROL";
        }
        if (car.policeState === "CHASE" && car.isRoadblockUnit) {
            car.policeState = "PATROL";
            car.speed = 0;
            car.isParked = true;
            if (typeof car.stopSiren === "function") car.stopSiren();
            else car.sirenState = 0;
        }
    }

    if (typeof cars !== "undefined" && Array.isArray(cars)) {
        for (let i = 0; i < cars.length; i++) {
            roadblockHandleVehicleCollision(cars[i]);
        }
    }
}

function drawRoadblocks(ctx) {
    if (!roadblockState.barricades.length) return;

    for (let i = 0; i < roadblockState.barricades.length; i++) {
        const b = roadblockState.barricades[i];
        if (!b.intact) continue;

        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.angle);

        ctx.fillStyle = "#c8c2b4";
        ctx.strokeStyle = "#3a3a3a";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") {
            ctx.roundRect(
                -b.length * 0.5,
                -b.thickness * 0.5,
                b.length,
                b.thickness,
                2
            );
        } else {
            ctx.rect(
                -b.length * 0.5,
                -b.thickness * 0.5,
                b.length,
                b.thickness
            );
        }
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = "#c0392b";
        ctx.lineWidth = 2;
        const stripeStep = 6;
        for (let s = -b.length * 0.5; s < b.length * 0.5; s += stripeStep) {
            ctx.beginPath();
            ctx.moveTo(s, -b.thickness * 0.45);
            ctx.lineTo(s + 4, b.thickness * 0.45);
            ctx.stroke();
        }

        ctx.fillStyle = "#f1c40f";
        ctx.fillRect(-b.length * 0.5 - 1, -2, 3, 4);
        ctx.fillRect(b.length * 0.5 - 2, -2, 3, 4);

        ctx.restore();
    }
}

function isRoadblockBlocking(x, y) {
    return roadblockBlocksPoint(x, y);
}

function roadblockObstacleNear(x, y, radius) {
    for (let i = 0; i < roadblockState.barricades.length; i++) {
        const b = roadblockState.barricades[i];
        if (!b.intact) continue;
        if (roadblockCircleHitsBarricade(x, y, radius, b)) return true;
    }
    return false;
}

// Hook wanted-score clear when available (police.js loads first).
(function hookClearWantedScore() {
    if (typeof clearWantedScore === "function") {
        const prev = clearWantedScore;
        clearWantedScore = function () {
            prev();
            clearRoadblocks();
        };
    }
})();

roadblockInitLocations();

// ============================================================
// WANTED-LEVEL POLICE RESPONSE
// Additional patrols + chase reinforcements + active chase caps.
// Extension of the existing system: every unit created here is a
// normal Car / NPC pushed into the shared cars / npcs arrays and
// driven by the existing AI (Car.updateAI, NPC.update and
// updateSinglePoliceChase). Nothing here steers, paths or
// simulates a vehicle itself.
//
// Unit metadata (minimal, explicit):
//   unit.isResponseUnit = true
//   unit.responseRole   = "PATROL" | "REINFORCEMENT"
// Roadblock units are never tracked or touched here.
// All timers are in the game's frame units (60 = 1 second).
// ============================================================

const POLICE_RADIO_SOUND_URL =
    "https://raw.githubusercontent.com/divanshu911/My-game-assets/main/radio.mp3";

let policeRadioCallSound = null;

function playPoliceRadioCallSound() {
    try {
        if (!policeRadioCallSound) {
            policeRadioCallSound = new Audio(POLICE_RADIO_SOUND_URL);
            policeRadioCallSound.volume = 0.8;
            policeRadioCallSound.preload = "auto";
        }

        policeRadioCallSound.pause();
        policeRadioCallSound.currentTime = 0;

        const playback = policeRadioCallSound.play();

        if (playback && typeof playback.then === "function") {
            playback.then(() => {
                console.log("[StreetBound] Police radio playback started.");
            }).catch((error) => {
                console.warn("[StreetBound] Police radio playback failed:", error);
            });
        } else {
            console.log("[StreetBound] Police radio play() triggered.");
        }
    } catch (error) {
        console.error("[StreetBound] Police radio error:", error);
    }
}
const POLICE_RESPONSE_DEBUG = false;

// cars/officers = max ACTIVELY CHASING; patrol* = [min, max] extra patrol targets.
const POLICE_RESPONSE_TIERS = [
    { max: 20,  cars: 3, officers: 2, patrolCars: [1, 2], patrolOfficers: [1, 1] },
    { max: 45,  cars: 4, officers: 2, patrolCars: [2, 3], patrolOfficers: [1, 2] },
    { max: 65,  cars: 5, officers: 3, patrolCars: [3, 4], patrolOfficers: [2, 3] },
    { max: 80,  cars: 6, officers: 3, patrolCars: [4, 5], patrolOfficers: [2, 3] },
    { max: 100, cars: 7, officers: 4, patrolCars: [5, 6], patrolOfficers: [3, 4] }
];

const POLICE_PATROL_MIN_SPAWN_DISTANCE = 500;
const POLICE_PATROL_CHECK_INTERVAL = 120;      // ~2 s between maintenance passes
const POLICE_PATROL_COOLDOWN_MIN = 180;        // ~3-5 s between patrol spawns
const POLICE_PATROL_COOLDOWN_RANGE = 120;
const POLICE_PATROL_BACKOFF = 600;             // after repeated spawn failures
const POLICE_SPAWN_CANDIDATES = 10;            // road samples per attempt
const POLICE_SPAWN_MAX_FAILS = 5;
const POLICE_RETIRE_MIN_DISTANCE = 700;        // only retire units this far away AND off-screen

const POLICE_REINFORCE_FIRST_DELAY = 360;      // ~6 s
const POLICE_REINFORCE_COOLDOWN_MIN = 300;     // ~5-7 s
const POLICE_REINFORCE_COOLDOWN_RANGE = 120;
const POLICE_REINFORCE_RETRY = 90;             // ~1.5 s after a failed spawn
const POLICE_REINFORCE_RECHECK = 60;           // ~1 s while the car cap is full
const POLICE_REINFORCE_MIN_DISTANCE = 300;

const POLICE_CAP_ENFORCE_INTERVAL = 120;
const POLICE_RESPONSE_ID_BASE = 910000;

const policeResponseState = {
    nextId: POLICE_RESPONSE_ID_BASE,

    // Tracking (each unit lives in exactly one list).
    patrolCars: [],
    patrolOfficers: [],
    reinforcements: [],

    // Patrol maintenance.
    tierIndex: -1,
    targetCars: 0,
    targetOfficers: 0,
    patrolCheckTimer: 0,
    patrolCooldown: 0,
    patrolFails: 0,

    // Reinforcement scheduling (player.beingChased is the only chase flag).
    chaseActive: false,
    reinforceTimer: 0,
    reinforceCooldown: 0,
    reinforceFails: 0,
    reinforceWasAtCap: false,

    // Roadblock-escape responder bookkeeping (see dispatchRoadblockFallback).
    roadblockResponder: null,
    roadblockFallbackCount: 0,
    roadblockFallbackAt: 0,

    capTimer: 0,
    debugInstalled: false
};

// ---------- tiers / caps ----------

// -1 = not wanted (no patrols). Otherwise 0..4.
function getPoliceTierIndex(score) {
    if (!(score > 0)) return -1;
    for (let i = 0; i < POLICE_RESPONSE_TIERS.length; i++) {
        if (score <= POLICE_RESPONSE_TIERS[i].max) return i;
    }
    return POLICE_RESPONSE_TIERS.length - 1;
}

// Active-chase caps. A score of 0 keeps the lowest tier (the previous
// behaviour was already 3 cars / 2 officers).
function getPoliceChaseCaps(score = wantedScore) {
    const tier = POLICE_RESPONSE_TIERS[Math.max(0, getPoliceTierIndex(score))];
    return { cars: tier.cars, officers: tier.officers };
}

function isPoliceUnitAlive(u) {
    return !!u && !u.exploded && !(u.health <= 0) && !u.isInjured;
}

// A unit is an ACTIVE chaser only when it is police, in the CHASE state,
// alive, and not a roadblock unit (roadblock units never stay in CHASE).
function isActivePoliceChaser(u) {
    return (
        !!u &&
        u.isPolice &&
        u.policeState === "CHASE" &&
        !u.isRoadblockUnit &&
        isPoliceUnitAlive(u) &&
        (typeof playerCar === "undefined" || u !== playerCar)
    );
}

function countActivePoliceChasers(list) {
    let n = 0;
    for (let i = 0; i < list.length; i++) {
        if (isActivePoliceChaser(list[i])) n++;
    }
    return n;
}

// ---------- spawn point search (reuses existing road helpers) ----------

function policeResponseWorldReady() {
    return (
        typeof getRandomRoadPosition === "function" &&
        typeof isRoadColor === "function" &&
        typeof isAICarWalkable === "function" &&
        typeof collisionData !== "undefined" &&
        !!collisionData &&
        typeof mapWidth === "number" &&
        mapWidth > 0
    );
}
 
function policeResponseCandidateValid(pos, forCar, minDist, requireOffscreen, occupancy) {
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return false;

    if (
        pos.x < 20 || pos.y < 20 ||
        pos.x > mapWidth - 20 || pos.y > mapHeight - 20
    ) {
        return false;
    }

    if (!isRoadColor(pos.x, pos.y)) return false;

    if (forCar) {
        const r = 14;
        if (
            !isAICarWalkable(pos.x, pos.y) ||
            !isAICarWalkable(pos.x + r, pos.y) ||
            !isAICarWalkable(pos.x - r, pos.y) ||
            !isAICarWalkable(pos.x, pos.y + r) ||
            !isAICarWalkable(pos.x, pos.y - r)
        ) {
            return false;
        }
    }

    const playerDx = player.x - pos.x;
    const playerDy = player.y - pos.y;
    if (playerDx * playerDx + playerDy * playerDy < minDist * minDist) {
        return false;
    }

    if (
        requireOffscreen &&
        typeof isEntityOnScreen === "function" &&
        isEntityOnScreen(pos, 150)
    ) {
        return false;
    }

    if (
        typeof roadblockObstacleNear === "function" &&
        roadblockObstacleNear(pos.x, pos.y, 45)
    ) {
        return false;
    }

    // Use the prebuilt position snapshot when supplied.
    const carPositions = occupancy ? occupancy.cars : cars;
    const npcPositions = occupancy ? occupancy.npcs : npcs;

    const carMinDistSq = 60 * 60;
    for (let i = 0; i < carPositions.length; i++) {
        const c = carPositions[i];
        if (!c) continue;

        const dx = c.x - pos.x;
const dy = c.y - pos.y;
        if (dx * dx + dy * dy < carMinDistSq) return false;
    }

    const npcMinDistSq = 40 * 40;
    for (let i = 0; i < npcPositions.length; i++) {
        const n = npcPositions[i];
        if (!n) continue;

        const dx = n.x - pos.x;
        const dy = n.y - pos.y;
        if (dx * dx + dy * dy < npcMinDistSq) return false;
    }

    return true;
}


function findPoliceResponseSpawnPoint(forCar, minDist, requireOffscreen, attempts, preferNearest) {
    if (!policeResponseWorldReady()) return null;

    // Snapshot positions once for this bounded search.
    const carPositions = new Array(cars.length);
    for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        carPositions[i] = c ? { x: c.x, y: c.y } : null;
    }

    const npcPositions = new Array(npcs.length);
    for (let i = 0; i < npcs.length; i++) {
        const n = npcs[i];
        npcPositions[i] = n ? { x: n.x, y: n.y } : null;
    }

    const occupancy = {
        cars: carPositions,
        npcs: npcPositions
    };

    let best = null;
    let bestDistSq = Infinity;

    for (let i = 0; i < attempts; i++) {
        const pos = getRandomRoadPosition();

        if (!policeResponseCandidateValid(
            pos,
            forCar,
            minDist,
            requireOffscreen,
            occupancy
        )) {
            continue;
        }

        if (!preferNearest) return { x: pos.x, y: pos.y };

        const dx = player.x - pos.x;
        const dy = player.y - pos.y;
        const distanceSq = dx * dx + dy * dy;

        if (distanceSq < bestDistSq) {
            bestDistSq = distanceSq;
            best = { x: pos.x, y: pos.y };
        }
    }

    return best;
}    

// ---------- unit creation (normal Car / NPC, normal arrays) ----------

function policeResponseNextId() {
    return policeResponseState.nextId++;
}

function policeResponseMakeCar(pos, role) {
    // Same sedan/SUV mix as the existing police car spawner.
    const type = Math.random() < 0.35 ? "Ranger, SUV" : null;
    const car = new Car(policeResponseNextId(), pos.x, pos.y, "#111111", true, type);

    car.isPolice = true;
    car.hasDriver = true;
    car.isParked = false;
    car.isResponseUnit = true;
    car.responseRole = role;

    cars.push(car);
    return car;
}

// Additional patrol: ordinary unaware police car (existing patrol AI).
function spawnPolicePatrolCar(pos) {
    const car = policeResponseMakeCar(pos, "PATROL");
    car.policeState = "PATROL";
    policeResponseState.patrolCars.push(car);
    return car;
}

// Reinforcement: enters the existing chase pathway immediately.
// updatePoliceStage4A() runs updateSinglePoliceChase() for every CHASE car.
function spawnPoliceReinforcementCar(pos) {
    const car = policeResponseMakeCar(pos, "REINFORCEMENT");
    car.policeState = "CHASE";
    car.angle = Math.atan2(
        player.y - pos.y,
        player.x - pos.x
    ) + Math.PI / 2;

    policeResponseState.reinforcements.push(car);

    playPoliceRadioCallSound();

    return car;
}

// Additional patrol officer: ordinary unaware police NPC (existing officer AI).
function spawnPolicePatrolOfficer(pos) {
    const shirts = ["#3498db", "#e74c3c", "#2ecc71", "#f1c40f"];
    const hairs = ["#2d3436", "#4a3728", "#d35400", "#f39c12"];
    const skins = ["#ffdbac", "#f1c27d", "#e0ac69", "#c68642", "#8d5524"];

    const officer = new NPC(
        policeResponseNextId(),
        pos.x,
        pos.y,
        shirts[Math.floor(Math.random() * shirts.length)],
        hairs[Math.floor(Math.random() * hairs.length)],
        skins[Math.floor(Math.random() * skins.length)],
        true
    );

    officer.isPolice = true;
    officer.policeState = "PATROL";
    officer.isResponseUnit = true;
    officer.responseRole = "PATROL";

    npcs.push(officer);
    policeResponseState.patrolOfficers.push(officer);
    return officer;
}

// ---------- removal / bookkeeping ----------

function policeResponseDisposeCar(car) {
    if (!car) return;
    if (car.humAudio) {
        try { car.humAudio.pause(); } catch (e) {}
        car.humAudio = null;
    }
    if (car.fireAudio) {
    car.fireAudio.pause();
    car.fireAudio.currentTime = 0;
    car.fireAudio = null;
    }
    if (typeof car.stopSiren === "function") {
        car.stopSiren();
    } else {
        car.sirenState = 0;
    }
}

// Removes one tracked unit from the world and from all tracking lists.
function removePoliceResponseUnit(unit) {
    if (!unit || unit.isRoadblockUnit) return;

    let idx = cars.indexOf(unit);
    if (idx >= 0) {
        policeResponseDisposeCar(unit);
        cars.splice(idx, 1);
    } else {
        idx = npcs.indexOf(unit);
        if (idx >= 0) npcs.splice(idx, 1);
    }

    policeResponseUntrack(unit);
}

function policeResponseUntrack(unit) {
    const S = policeResponseState;
    for (const list of [S.patrolCars, S.patrolOfficers, S.reinforcements]) {
        const i = list.indexOf(unit);
        if (i >= 0) list.splice(i, 1);
    }
}

// Drops stale references (unit no longer in the world, or taken over by
// the player) so counts never include ghosts.
function policeResponsePrune() {
    const S = policeResponseState;

    const prune = (list, world) => {
        for (let i = list.length - 1; i >= 0; i--) {
            const u = list[i];
            if (!u || world.indexOf(u) < 0) {
                list.splice(i, 1);
                continue;
            }
            const playerOwned =
                (typeof playerCar !== "undefined" && u === playerCar) || u.isStolen;
            if (playerOwned) {
                // Player took the vehicle: it is no longer part of this system.
                u.isResponseUnit = false;
                u.responseRole = null;
                list.splice(i, 1);
            }
        }
    };

    prune(S.patrolCars, cars);
    prune(S.reinforcements, cars);
    prune(S.patrolOfficers, npcs);
}


function policeResponseIsHidden(u) {
    if (
        typeof isEntityOnScreen === "function" &&
        isEntityOnScreen(u, 150)
    ) {
        return false;
    }

    const dx = player.x - u.x;
    const dy = player.y - u.y;

    return (
        dx * dx + dy * dy >=
        POLICE_RETIRE_MIN_DISTANCE * POLICE_RETIRE_MIN_DISTANCE
    );
}

function policeResponseCountLive(list) {
    let n = 0;
    for (let i = 0; i < list.length; i++) {
        if (isPoliceUnitAlive(list[i])) n++;
    }
    return n;
}

// Quietly retire wrecks / injured officers / disengaged reinforcements of
// THIS system, only when far away and off-screen.
function policeResponseRetireStale() {
    const S = policeResponseState;
    const all = S.patrolCars.concat(S.patrolOfficers, S.reinforcements);

    for (let i = 0; i < all.length; i++) {
        const u = all[i];
        if (!u || u.isRoadblockUnit) continue;
        if (!policeResponseIsHidden(u)) continue;

        const dead = !isPoliceUnitAlive(u);
        const idleReinforcement =
    u.responseRole === "REINFORCEMENT" &&
    !player.beingChased &&
    u.policeState !== "RESPONDING" &&
    u.policeState !== "CHASE" &&
    u.policeState !== "WARNING" &&
    u.policeState !== "ARRESTING";

        if (dead || idleReinforcement) removePoliceResponseUnit(u);
    }
}

// ---------- patrol population ----------

function policeRollTarget(range) {
    return range[0] + Math.floor(Math.random() * (range[1] - range[0] + 1));
}

function updatePolicePatrols(dt) {
    const S = policeResponseState;

    if (S.patrolCooldown > 0) S.patrolCooldown = Math.max(0, S.patrolCooldown - dt);

    S.patrolCheckTimer -= dt;
    if (S.patrolCheckTimer > 0) return;
    S.patrolCheckTimer = POLICE_PATROL_CHECK_INTERVAL;

    policeResponsePrune();
    policeResponseRetireStale();

    // Re-roll the targets only when the tier changes (both directions).
    const tier = getPoliceTierIndex(wantedScore);
    if (tier !== S.tierIndex) {
        S.tierIndex = tier;
        if (tier < 0) {
            S.targetCars = 0;
            S.targetOfficers = 0;
        } else {
            S.targetCars = policeRollTarget(POLICE_RESPONSE_TIERS[tier].patrolCars);
            S.targetOfficers = policeRollTarget(POLICE_RESPONSE_TIERS[tier].patrolOfficers);
        }
    }

    const liveCars = policeResponseCountLive(S.patrolCars);
    const liveOfficers = policeResponseCountLive(S.patrolOfficers);

    // Surplus: retire a single idle, hidden, far-away patrol. Never abrupt.
    if (liveCars > S.targetCars || liveOfficers > S.targetOfficers) {
        const pool = liveCars > S.targetCars ? S.patrolCars : S.patrolOfficers;
        for (let i = 0; i < pool.length; i++) {
            const u = pool[i];
            if (
                isPoliceUnitAlive(u) &&
                (!u.policeState || u.policeState === "PATROL") &&
                policeResponseIsHidden(u)
            ) {
                removePoliceResponseUnit(u);
                break;
            }
        }
        return;
    }

    if (S.patrolCooldown > 0) return;

    const carDeficit = S.targetCars - liveCars;
    const officerDeficit = S.targetOfficers - liveOfficers;
    if (carDeficit <= 0 && officerDeficit <= 0) {
        S.patrolFails = 0;
        return;
    }

    const spawnCar =
        carDeficit > 0 && (officerDeficit <= 0 || Math.random() < 0.5);

    const pos = findPoliceResponseSpawnPoint(
        spawnCar,
        POLICE_PATROL_MIN_SPAWN_DISTANCE,
        true,
        POLICE_SPAWN_CANDIDATES,
        false
    );

    if (!pos) {
        // Skip this attempt; try again at the next pass. Back off if it keeps failing.
        S.patrolFails++;
        if (S.patrolFails >= POLICE_SPAWN_MAX_FAILS) {
            S.patrolFails = 0;
            S.patrolCooldown = POLICE_PATROL_BACKOFF;
        }
        return;
    }

    S.patrolFails = 0;
    if (spawnCar) spawnPolicePatrolCar(pos);
    else spawnPolicePatrolOfficer(pos);

    // One unit per pass, spread over time.
    S.patrolCooldown =
        POLICE_PATROL_COOLDOWN_MIN + Math.random() * POLICE_PATROL_COOLDOWN_RANGE;
}

// ---------- chase reinforcements ----------

function policeResponseCancelReinforcements() {
    const S = policeResponseState;
    S.chaseActive = false;
    S.reinforceTimer = 0;
    S.reinforceCooldown = 0;
    S.reinforceFails = 0;
    S.reinforceWasAtCap = false;
}

function policeReinforceCooldown() {
    return (
        POLICE_REINFORCE_COOLDOWN_MIN +
        Math.random() * POLICE_REINFORCE_COOLDOWN_RANGE
    );
}
function updatePoliceReinforcements(dt) {
    const S = policeResponseState;

    // player.beingChased is the single source of truth for the chase.
    if (!player.beingChased) {
        if (S.chaseActive || S.reinforceTimer || S.reinforceCooldown) {
            policeResponseCancelReinforcements();
        }
        return;
    }

    if (!S.chaseActive) {
        S.chaseActive = true;
        S.reinforceTimer = POLICE_REINFORCE_FIRST_DELAY;
        S.reinforceCooldown = 0;
        S.reinforceFails = 0;
        S.reinforceWasAtCap = false;
        return;
    }
    // The roadblock escape already has a patrol responding.
// Do not dispatch another unit while that patrol is en route.
if (S.roadblockResponder) {
    S.reinforceTimer = Math.max(
        S.reinforceTimer,
        1
    );
    return;
}

    if (S.reinforceCooldown > 0) {
        S.reinforceCooldown = Math.max(0, S.reinforceCooldown - dt);
    }

    S.reinforceTimer -= dt;
    if (S.reinforceTimer > 0) return;

    // Recompute the cap and the real active count at decision time.
    const caps = getPoliceChaseCaps();
    const active = countActivePoliceChasers(cars);

    if (active >= caps.cars) {
        S.reinforceWasAtCap = true;
        S.reinforceFails = 0;
        S.reinforceTimer = POLICE_REINFORCE_RECHECK;
        return;
    }

    // A slot opened after the cap was full: respect the normal cooldown.
    if (S.reinforceWasAtCap) {
        S.reinforceWasAtCap = false;
        S.reinforceCooldown = Math.max(S.reinforceCooldown, policeReinforceCooldown());
    }

    if (S.reinforceCooldown > 0) {
        S.reinforceTimer = Math.max(1, S.reinforceCooldown);
        return;
    }

    // At most ONE responder per reinforcement decision.
    // Prefer recruiting a nearby patrol over creating a new car.
    let nearestPatrol = null;
    let nearestDistanceSq = 1100 * 1100;

    for (let i = 0; i < cars.length; i++) {
        const car = cars[i];

        if (
            !car ||
            !car.isPolice ||
            car === playerCar ||
            car.isRoadblockUnit ||
            car.isStolen ||
            car.exploded ||
            car.isInjured ||
            car.health <= 0 ||
            !car.hasDriver ||
            car.isPassenger ||
            car.isArrestPassenger ||
            (car.policeState &&
                car.policeState !== "PATROL")
        ) {
            continue;
        }

        const dx = player.x - car.x;
        const dy = player.y - car.y;
        const distanceSq = dx * dx + dy * dy;

        if (distanceSq <= nearestDistanceSq) {
            nearestDistanceSq = distanceSq;
            nearestPatrol = car;
        }
    }


    if (nearestPatrol) {
        // Recruit this patrol. The shared responder update will
        // steer it toward the player's live position.
        S.roadblockResponder = nearestPatrol;
        playPoliceRadioCallSound();

        nearestPatrol.policeState = "RESPONDING";
        nearestPatrol.isParked = false;
        nearestPatrol.hasDriver = true;
        nearestPatrol.roadblockResponseTimer = 720;
        nearestPatrol.roadblockResponseRepathTimer = 0;

        if (typeof nearestPatrol.playSiren === "function") {
            nearestPatrol.playSiren(2);
        } else {
            nearestPatrol.sirenState = 2;
        }

        // Don't schedule another car while this patrol responds.
        S.reinforceFails = 0;
        S.reinforceTimer = 720;

        if (
            typeof taxiManager !== "undefined" &&
            taxiManager.setMessage
        ) {
            taxiManager.setMessage(
                "Nearby police unit responding!",
                180
            );
        }

        return;
    }

    // No suitable patrol nearby: use the existing spawn system.
    const pos = findPoliceResponseSpawnPoint(
        true,
        POLICE_REINFORCE_MIN_DISTANCE,
        true,
        POLICE_SPAWN_CANDIDATES,
        true
    );

    if (pos) {
        spawnPoliceReinforcementCar(pos);
        S.reinforceFails = 0;
        S.reinforceCooldown = policeReinforceCooldown();
        S.reinforceTimer = S.reinforceCooldown;
        return;
    }

    S.reinforceFails++;

    if (S.reinforceFails >= POLICE_SPAWN_MAX_FAILS) {
        S.reinforceFails = 0;
        S.reinforceCooldown = policeReinforceCooldown();
        S.reinforceTimer = S.reinforceCooldown;
    } else {
        S.reinforceTimer = POLICE_REINFORCE_RETRY;
    }
}

// ---------- cap enforcement (soft: one unit per pass, uses existing disengage) ----------

function policeDisengageUnit(unit) {
    if (unit.length !== undefined) {
        // Same steps the existing chase-escape code applies to cars.
        if (typeof unit.stopSiren === "function") unit.stopSiren();
        else unit.sirenState = 0;
        unit.policeState = "PATROL";
        unit.isParked = false;
        unit.warningTimer = 0;
        unit.graceTimer = 0;
        unit.arrestStage = 0;
        unit.arrestTimer = 0;
    } else {
        // Same steps the existing chase-escape code applies to officers.
        unit.policeState = "PATROL";
        unit.speed = 0.3 + Math.random() * 0.4;
    }
}

function policeReleaseFarthestOverCap(list, cap) {
    const chasers = [];
    for (let i = 0; i < list.length; i++) {
        if (isActivePoliceChaser(list[i])) chasers.push(list[i]);
    }
    if (chasers.length <= cap) return;

    let farthest = null;
    let farthestDist = -1;
    for (const u of chasers) {
        const d = Math.hypot(player.x - u.x, player.y - u.y);
        if (d > farthestDist) {
            farthestDist = d;
            farthest = u;
        }
    }
    if (farthest) policeDisengageUnit(farthest);
}

function enforcePoliceChaseCaps(dt) {
    const S = policeResponseState;
    S.capTimer -= dt;
    if (S.capTimer > 0) return;
    S.capTimer = POLICE_CAP_ENFORCE_INTERVAL;

    if (!player.beingChased) return;

    const caps = getPoliceChaseCaps();
    policeReleaseFarthestOverCap(cars, caps.cars);
    policeReleaseFarthestOverCap(npcs, caps.officers);
}

// ---------- arrest / release cleanup ----------

// Removes every unit created by this system (patrols + reinforcements) and
// resets all bookkeeping. Ordinary city police, roadblock units, race
// participants and other NPC/traffic are untouched.
function clearPoliceResponseUnits() {
    const S = policeResponseState;
    // Cancel any roadblock responder left over from the previous wanted state.
const pendingResponder = S.roadblockResponder;

if (
    pendingResponder &&
    Array.isArray(cars) &&
    cars.includes(pendingResponder) &&
    pendingResponder.policeState === "RESPONDING"
) {
    // If this was an ordinary city patrol, release it normally.
    pendingResponder.policeState = "PATROL";
    pendingResponder.speed = 0;
    pendingResponder.isParked = false;

    if (typeof pendingResponder.stopSiren === "function") {
        pendingResponder.stopSiren();
    } else {
        pendingResponder.sirenState = 0;
    }
}

S.roadblockResponder = null;
    S.roadblockFallbackCount = 0;
    S.roadblockFallbackAt = 0;
    policeResponseCancelReinforcements();

    const doomed = new Set(
        S.patrolCars.concat(S.patrolOfficers, S.reinforcements)
    );

    if (typeof cars !== "undefined" && Array.isArray(cars)) {
        for (let i = cars.length - 1; i >= 0; i--) {
            const c = cars[i];
            if (!c) continue;
            if (c.isRoadblockUnit) continue;
            if (c.isResponseUnit || doomed.has(c)) {
                policeResponseDisposeCar(c);
                cars.splice(i, 1);
            }
        }
    }

    if (typeof npcs !== "undefined" && Array.isArray(npcs)) {
        for (let i = npcs.length - 1; i >= 0; i--) {
            const n = npcs[i];
            if (!n) continue;
            if (n.isResponseUnit || doomed.has(n)) {
                npcs.splice(i, 1);
            }
        }
    }

    S.patrolCars.length = 0;
    S.patrolOfficers.length = 0;
    S.reinforcements.length = 0;
    S.tierIndex = -1;
    S.targetCars = 0;
    S.targetOfficers = 0;
    S.patrolCheckTimer = 0;
    S.patrolCooldown = 0;
    S.patrolFails = 0;
    S.capTimer = 0;
}

// ---------- per-frame entry point ----------

function updatePoliceResponse(dt) {
    if (
        typeof player === "undefined" || !player ||
        typeof cars === "undefined" || typeof npcs === "undefined" ||
        typeof Car !== "function" || typeof NPC !== "function"
    ) {
        return;
    }

    installPoliceResponseDebugDraw();

    // Frame-unit delta, clamped so a stalled tab can't fire a burst of timers.
    dt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 3) : 1;

    // Nothing spawns during the arrest sequence; unit cleanup happens when
    // the arrest transition completes (see startArrestTransition).
    if (player.isBeingArrested || player.isArrestPassenger) {
        policeResponseCancelReinforcements();
        return;
    }

    updatePoliceReinforcements(dt);
    updatePolicePatrols(dt);
    enforcePoliceChaseCaps(dt);
}

// ---------- debug overlay (red = patrol, blue = reinforcement) ----------

function policeResponseDrawDebugBox(ctx, unit, isCar) {
    if (!POLICE_RESPONSE_DEBUG || !unit || !unit.isResponseUnit || !unit.responseRole) return;
    if (unit.isPassenger) return;

    ctx.save();
    ctx.translate(unit.x, unit.y);
    if (isCar) ctx.rotate(unit.angle);

    ctx.fillStyle =
        unit.responseRole === "REINFORCEMENT"
            ? "rgba(0, 100, 255, 0.45)"
            : "rgba(255, 0, 0, 0.45)";

    const w = isCar ? unit.width : 20;
    const h = isCar ? unit.length : 20;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.restore();
}

// Wraps the existing draw methods once (after entities.js has loaded).
function installPoliceResponseDebugDraw() {
    const S = policeResponseState;
    if (S.debugInstalled) return;
    if (typeof Car !== "function" || typeof NPC !== "function") return;

    const carDraw = Car.prototype.draw;
    const npcDraw = NPC.prototype.draw;
    if (typeof carDraw !== "function" || typeof npcDraw !== "function") return;

    Car.prototype.draw = function (ctx) {
        const result = carDraw.apply(this, arguments);
        policeResponseDrawDebugBox(ctx, this, true);
        return result;
    };

    NPC.prototype.draw = function (ctx) {
        const result = npcDraw.apply(this, arguments);
        policeResponseDrawDebugBox(ctx, this, false);
        return result;
    };

    S.debugInstalled = true;
}

// Run the manager after the existing police update every frame.
(function hookPoliceResponseUpdate() {
    if (
        typeof updatePoliceStage4A !== "function" ||
        updatePoliceStage4A.__policeResponseHooked
    ) {
        return;
    }

    const prev = updatePoliceStage4A;
    updatePoliceStage4A = function () {
        const result = prev.apply(this, arguments);
        try {
            updatePoliceResponse(arguments[0]);
        } catch (err) {
            console.error("[POLICE RESPONSE]", err);
        }
        return result;
    };
    updatePoliceStage4A.__policeResponseHooked = true;
})();
