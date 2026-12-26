// ===================================================================
// Xbox Revolución · Control Center 2.8.0 · Estado atómico
// Versión modular: index.html + style.css + app.js + logo.png
// Interfaz profesional + conexión directa + protección local + recuperación ante cortes
// ===================================================================

// -------------------------------------------------------------------
// 1. CONFIGURACIÓN DE CONEXIÓN A LA NUBE (FIREBASE)
// -------------------------------------------------------------------
const firebaseConfig = {
    apiKey: "AIzaSyCRcKlstpOzVB7IrpBDjViQpGzGWjNNsWg",
    authDomain: "xboxrevolucion-fe9cd.firebaseapp.com",
    databaseURL: "https://xboxrevolucion-fe9cd-default-rtdb.firebaseio.com",
    projectId: "xboxrevolucion-fe9cd",
    storageBucket: "xboxrevolucion-fe9cd.firebasestorage.app",
    messagingSenderId: "681073353068",
    appId: "1:681073353068:web:4b0b0af8bbf0d2e667d349"
};

const APP_VERSION = "2.8.0";
const DB_PATH = "xbox_rev_db";
const CLAVE_ADMIN = "1980";

const DEFAULT_SETTINGS = Object.freeze({
    p15: 8,
    p30: 15,
    p45: 20,
    p60: 25,
    ext1: 5,
    ext2: 10,
    ext3: 15
});

// -------------------------------------------------------------------
// 2. CLAVES DEL SISTEMA ANTI-FALLOS
// -------------------------------------------------------------------
const STORAGE_KEYS = Object.freeze({
    backup: "xbox_rev_backup_v2",
    critical: "xbox_rev_critical_backup_v2",
    heartbeat: "xbox_rev_controller_heartbeat_v2",
    recoveryHandled: "xbox_rev_recovery_handled_v2",
    clientId: "xbox_rev_client_id_v2",
    instanceLock: "xbox_rev_single_instance_lock_v3",
    remoteSafety: "xbox_rev_remote_safety_v25",
    unsyncedRecovery: "xbox_rev_unsynced_recovery_v25",
    activeSessionLocks: "xbox_rev_active_session_locks_v253",
    deviceStateLocks: "xbox_rev_device_state_locks_v260"
});

const RECOVERY_THRESHOLD_MS = 30 * 1000;
const HEARTBEAT_INTERVAL_MS = 5 * 1000;
const DEVICE_PING_INTERVAL_MS = 7 * 1000;
const DEVICE_PING_TIMEOUT_MS = 2800;
const MAX_SYSTEM_EVENTS = 120;
const MAX_HISTORY_FALLBACK = 300;
const INSTANCE_LOCK_TTL_MS = 90 * 1000;
const INSTANCE_LOCK_REFRESH_MS = 3 * 1000;
const POWER_WATCHDOG_INTERVAL_MS = 20 * 1000;
const MAINTENANCE_MINUTES = 5;      // consola encendida mientras se actualizan los juegos
const MAINTENANCE_CHECK_MINUTES = 3; // pantalla encendida al "Verificar progreso"
const LIMIT_TOLERANCE_MINUTES = 5;   // tolerancia tras el límite; al terminar se cobra y libera sola
const MAX_CONTROLS = 4;             // máximo de controles por consola
const PROMO_TD_PRICE = 120;         // precio fijo de Promo Todo el Día
const PRESENCE_PATH = "xbox_rev_presence/local"; // nodo aparte: no toca xbox_rev_db
const PERMITS_PATH = "xbox_rev_presence/permits";   // códigos de permiso que crea el propietario
const COMMANDS_PATH = "xbox_rev_presence/commands"; // órdenes remotas del propietario
const COMMAND_TTL_MS = 90 * 1000;           // una orden vieja nunca enciende una consola
const RECONCILE_INTERVAL_MS = 30 * 1000;
const CLOSURE_GAP_MS = 6 * 60 * 60 * 1000;  // sin sistema 6 h o más = local cerrado
const LONG_SESSION_MS = 14 * 60 * 60 * 1000; // ninguna renta normal dura tanto
const PRESENCE_INTERVAL_MS = 20 * 1000;
const UPDATE_CHECK_INTERVAL_MS = 5 * 60 * 1000;

let serverTimeOffsetMs = 0;
let presenceTimer = null;
let presenceArmed = false;
let presenceErrorReported = false;
const presenceStartedAt = Date.now();
let skipUnloadWarning = false;
let hadLogin = false;                // ya entró alguien desde que se abrió el sistema
let previousPresence = null;         // última señal que dejó el sistema antes de abrir
let previousPresenceResolved = false;
let closureGapChecked = false;
let lastClockTickAt = Date.now();
let guardRepairTimer = null;
const handledCommands = new Set();
let permitAttempts = [];

// -------------------------------------------------------------------
// 3. ESTADO DE EJECUCIÓN
// -------------------------------------------------------------------
let database = null;
let controllerAccessVerified = true; // conexión directa: sin autorización manual por UID
let firebaseReady = false;
let firebaseListenersBound = false;
let firebaseSdkLoadingPromise = null;
let cloudConnected = false;
let currentRole = null;
let activeTab = "dashboard";
let isAdminAuthenticated = false;
let lastCloudSyncAt = null;
let lastLocalBackupAt = null;
let localBackupDegraded = false;
let saveInProgress = false;
let firstPendingAt = 0;               // inicio de la racha de cambios pendientes
let saveStartedAt = 0;                // inicio de la escritura actual a Firebase
let lastGuardRepairSaveAt = 0;
const SYNC_INDICATOR_DELAY_MS = 1500; // los guardados rápidos no cambian el indicador
const devicePingInfo = new Map();      // id -> {ok, at, ms, reason}
let lastAllOfflineWarnAt = 0;
const deviceFailStreak = new Map();   // id -> {count, firstAt}
const DEVICE_OFFLINE_FAILS = 2;       // pings fallidos seguidos antes de marcar sin conexión
let pendingSnapshot = null;
let pendingBaseSnapshot = null;
let lastDeviceMergeConflicts = [];
let pendingRecovery = null;
let localWriteSequence = 0;
let previousHeartbeat = null;
let initialCloudSnapshotResolved = false;
let cloudWriteArmed = false;
let remoteDatabaseEmpty = false;
let lastRemoteSnapshot = null;
let lastRemoteWriteId = null;
let bootBaseRemoteWriteId = null;
let pendingWasLoadedFromPreviousBoot = false;
let heartbeatTimer = null;
let actionDebounce = new Map();
let audioCtx = null;
let ownsInstanceLock = false;
let instanceLockTimer = null;
let blockedInstanceTimer = null;
let deviceHeartbeatTimer = null;
let systemClockTimer = null;
let powerWatchdogLastRun = new Map();
let powerCycleSuppressUntil = new Map();
const TAB_INSTANCE_ID = (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function")
    ? globalThis.crypto.randomUUID()
    : `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const CLIENT_ID = getOrCreateClientId();

let db = createDefaultDB();


// -------------------------------------------------------------------
// FIREBASE EN MODO ARCHIVO ÚNICO
// La interfaz arranca primero en modo local y carga el SDK en segundo plano.
// Así un corte de Internet no impide recuperar sesiones ni usar el respaldo local.
// -------------------------------------------------------------------
function loadExternalScriptOnce(src, id) {
    return new Promise((resolve, reject) => {
        if (id && document.getElementById(id)) {
            const existing = document.getElementById(id);
            if (existing.dataset.loaded === "1") return resolve();
            existing.addEventListener("load", resolve, { once: true });
            existing.addEventListener("error", reject, { once: true });
            return;
        }

        const script = document.createElement("script");
        script.src = src;
        script.async = true;
        if (id) script.id = id;
        script.addEventListener("load", () => {
            script.dataset.loaded = "1";
            resolve();
        }, { once: true });
        script.addEventListener("error", () => reject(new Error(`No se pudo cargar ${src}`)), { once: true });
        document.head.appendChild(script);
    });
}

function ensureFirebaseSdk() {
    if (window.firebase && typeof window.firebase.initializeApp === "function" && typeof window.firebase.database === "function") {
        initFirebase();
        return Promise.resolve(true);
    }

    if (firebaseSdkLoadingPromise) return firebaseSdkLoadingPromise;

    firebaseSdkLoadingPromise = (async () => {
        try {
            await loadExternalScriptOnce(
                "https://www.gstatic.com/firebasejs/8.10.1/firebase-app.js",
                "firebase-app-sdk"
            );
            await loadExternalScriptOnce(
                "https://www.gstatic.com/firebasejs/8.10.1/firebase-database.js",
                "firebase-database-sdk"
            );
            initFirebase();
            return true;
        } catch (error) {
            console.warn("Firebase SDK no disponible; se mantiene el modo local:", error);
            firebaseReady = false;
            cloudConnected = false;
            database = null;
            renderSystemHealth();
            return false;
        } finally {
            firebaseSdkLoadingPromise = null;
        }
    })();

    return firebaseSdkLoadingPromise;
}

// ===================================================================
// 4. UTILIDADES GENERALES
// ===================================================================
function createDefaultDB() {
    // No incluimos usuarios ni terminales ficticias. En una instalación nueva,
    // el sistema debe mostrar claramente que aún no recibió datos de Firebase.
    return {
        devices: [],
        employees: [],
        history: [],
        currentShift: {},
        settings: { ...DEFAULT_SETTINGS },
        systemEvents: [],
        meta: {
            schemaVersion: 4,
            appVersion: APP_VERSION,
            updatedAt: 0,
            updatedBy: "system",
            lastClientId: CLIENT_ID,
            lastWriteId: null
        }
    };
}

function isLegacyFactoryDemoState(raw) {
    if (!raw || typeof raw !== "object") return false;
    const devices = Array.isArray(raw.devices) ? raw.devices : [];
    const employees = Array.isArray(raw.employees) ? raw.employees : [];
    const history = Array.isArray(raw.history) ? raw.history : [];
    const metaUpdatedAt = Number(raw.meta?.updatedAt || 0);

    const demoEmployees = employees.length === 2
        && employees.some(e => e?.id === "1" && e?.name === "Carlos López (Cajero 1)" && String(e?.pin) === "1111")
        && employees.some(e => e?.id === "2" && e?.name === "Ana Martínez (Cajero 2)" && String(e?.pin) === "2222");

    const demoDevices = devices.length === 2
        && devices.some(d => d?.id === "xbox-1" && d?.name === "Xbox 01" && d?.ip === "192.168.1.101")
        && devices.some(d => d?.id === "pc-1" && d?.name === "PC 01" && d?.ip === "192.168.1.120");

    return demoEmployees && demoDevices && history.length === 0 && metaUpdatedAt === 0;
}


// Permiso sin cobro autorizado por el propietario. Orden de campos fijo: el estado
// se compara como texto y Firebase devuelve las claves ordenadas alfabéticamente.
function normalizeCourtesy(value) {
    if (!value || typeof value !== "object" || !value.id) return null;
    return {
        id: String(value.id),
        minutes: Number(value.minutes) || 0,
        via: value.via === "codigo" ? "codigo" : "panel",
        who: String(value.who || "Empleado")
    };
}

function normalizeSessionModeValue(value) {
    return ["free", "limited", "promo"].includes(value) ? value : null;
}

function normalizeOperationalStateValue(value) {
    return ["available", "session", "maintenance"].includes(value) ? value : null;
}

function inferOperationalState(device) {
    const explicit = normalizeOperationalStateValue(device?.operationalState);
    if (explicit) return explicit;
    // En estados legacy, una renta gana sobre mantenimiento: nunca permitimos ambos.
    if (Boolean(device?.running)) return "session";
    if (Boolean(device?.isUpdating)) return "maintenance";
    return "available";
}

function inferSessionMode(device) {
    if (inferOperationalState(device) !== "session") return null;
    const explicit = normalizeSessionModeValue(device?.sessionMode);
    if (explicit) return explicit;
    if (Boolean(device?.esPromoTD)) return "promo";
    if (Number(device?.limit) > 0) return "limited";
    return "free";
}

function makeSessionId(device) {
    const start = Number(device?.start) || Date.now();
    const base = String(device?.id || "device");
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
        return `session-${globalThis.crypto.randomUUID()}`;
    }
    return `session-${base}-${start}-${Math.random().toString(36).slice(2, 9)}`;
}

function makeMaintenanceId(device) {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
        return `maintenance-${globalThis.crypto.randomUUID()}`;
    }
    return `maintenance-${device?.id || "device"}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function makeStateEventId(device, reason = "state") {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
        return `state-${globalThis.crypto.randomUUID()}`;
    }
    return `state-${device?.id || "device"}-${reason}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function enforceSessionIdentity(device) {
    if (!device || inferOperationalState(device) !== "session") {
        if (device) {
            device.sessionMode = null;
            device.sessionId = null;
            device.esPromoTD = false;
        }
        return device;
    }

    const mode = inferSessionMode(device) || "free";
    device.sessionMode = mode;
    device.sessionId = String(device.sessionId || `legacy-${device.id}-${Number(device.start) || Date.now()}`);
    device.esPromoTD = mode === "promo";

    if (mode === "promo" || mode === "free") {
        device.limit = null;
    } else if (!(Number(device.limit) > 0)) {
        device.sessionMode = "free";
        device.limit = null;
        device.esPromoTD = false;
    }
    return device;
}

// Registro de controles extra: un valor por cada control adicional (ms facturables
// de la sesión en que se agregó). Los controles puestos al iniciar valen 0.
function normalizeExtraControlLog(device) {
    if (!device) return device;
    if (device.operationalState !== "session") {
        device.extraControlLog = [];
        return device;
    }
    const raw = device.extraControlLog;
    let log = Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : []);
    log = log.map(n => Math.max(0, Number(n) || 0));
    const needed = Math.min(MAX_CONTROLS, Math.max(1, Number(device.controls) || 1)) - 1;
    if (log.length > needed) log = log.slice(0, needed);
    while (log.length < needed) log.push(0);
    device.extraControlLog = log;
    return device;
}

function enforceOperationalState(device) {
    if (!device) return device;
    const state = inferOperationalState(device);
    device.operationalState = state;
    device.courtesy = state === "session" ? normalizeCourtesy(device.courtesy) : null;
    device.stateRevision = Math.max(0, Number(device.stateRevision) || 0);
    device.stateChangedAt = Number(device.stateChangedAt) || null;
    device.stateChangedBy = device.stateChangedBy || null;
    device.stateReason = device.stateReason || null;
    device.statePrevEventId = device.statePrevEventId || null;

    if (!device.stateEventId) {
        const legacyStamp = Number(device.start || device.updateStart || 0);
        device.stateEventId = `legacy-state-${device.id}-${state}-${legacyStamp}`;
        device.stateRevision = Math.max(1, device.stateRevision);
    }

    if (state === "session") {
        device.running = true;
        device.isUpdating = false;
        device.updateMode = null;
        device.updateStart = null;
        device.updateLimitMins = 0;
        device.maintenanceId = null;
        enforceSessionIdentity(device);
    } else if (state === "maintenance") {
        device.running = false;
        device.isUpdating = true;
        device.start = null;
        device.limit = null;
        device.esPromoTD = false;
        device.sessionMode = null;
        device.sessionId = null;
        device.controls = 1;
        device.blinkTriggered = false;
        device.forcedOff = false;
        device.forcedOffAt = null;
        device.toleranceFreeMs = 0;
        device.pausedTime = 0;
        device.maintenanceId = String(device.maintenanceId || `legacy-maintenance-${device.id}-${Number(device.updateStart) || 0}`);
        if (!device.updateMode) device.updateMode = "idle_wait";
    } else {
        device.running = false;
        device.isUpdating = false;
        device.start = null;
        device.limit = null;
        device.esPromoTD = false;
        device.sessionMode = null;
        device.sessionId = null;
        device.controls = 1;
        device.blinkTriggered = false;
        device.forcedOff = false;
        device.forcedOffAt = null;
        device.toleranceFreeMs = 0;
        device.pausedTime = 0;
        device.updateMode = null;
        device.updateStart = null;
        device.updateLimitMins = 0;
        device.maintenanceId = null;
    }
    normalizeExtraControlLog(device);
    return device;
}

function getOperationalState(device) {
    return inferOperationalState(device);
}

function getSessionMode(device) {
    return inferSessionMode(device);
}

function transitionOperationalState(device, newState, reason = "manual") {
    if (!device) return;
    enforceOperationalState(device);
    const previousEventId = device.stateEventId || null;
    device.statePrevEventId = previousEventId;
    device.stateEventId = makeStateEventId(device, reason);
    device.stateRevision = Math.max(1, Number(device.stateRevision) || 0) + 1;
    device.stateChangedAt = Date.now();
    device.stateChangedBy = currentRole || "Sistema";
    device.stateReason = reason;
    device.operationalState = normalizeOperationalStateValue(newState) || "available";

    device.courtesy = null;

    if (device.operationalState === "session") {
        device.running = true;
        device.isUpdating = false;
        device.updateMode = null;
        device.updateStart = null;
        device.updateLimitMins = 0;
        device.maintenanceId = null;
    } else if (device.operationalState === "maintenance") {
        device.running = false;
        device.isUpdating = true;
        device.start = null;
        device.limit = null;
        device.esPromoTD = false;
        device.sessionMode = null;
        device.sessionId = null;
        device.controls = 1;
        device.blinkTriggered = false;
        device.forcedOff = false;
        device.forcedOffAt = null;
        device.toleranceFreeMs = 0;
        device.pausedTime = 0;
    } else {
        device.running = false;
        device.isUpdating = false;
        device.start = null;
        device.limit = null;
        device.esPromoTD = false;
        device.sessionMode = null;
        device.sessionId = null;
        device.controls = 1;
        device.blinkTriggered = false;
        device.forcedOff = false;
        device.forcedOffAt = null;
        device.toleranceFreeMs = 0;
        device.pausedTime = 0;
        device.updateMode = null;
        device.updateStart = null;
        device.updateLimitMins = 0;
        device.maintenanceId = null;
    }
}

function touchOperationalState(device, reason = "runtime-update") {
    if (!device) return;
    enforceOperationalState(device);
    device.statePrevEventId = device.stateEventId || null;
    device.stateEventId = makeStateEventId(device, reason);
    device.stateRevision = Math.max(1, Number(device.stateRevision) || 0) + 1;
    device.stateChangedAt = Date.now();
    device.stateChangedBy = currentRole || "Sistema";
    device.stateReason = reason;
}

function sessionModeLabel(mode, limit = null) {
    if (mode === "promo") return "PROMO TODO EL DÍA";
    if (mode === "limited") return `${Number(limit) || 0} MINUTOS`;
    return "TIEMPO LIBRE";
}

const DEVICE_CONFIG_FIELDS = Object.freeze(["name", "ip", "monitorIp", "type", "timerIp"]);
const DEVICE_TELEMETRY_FIELDS = Object.freeze(["isOffline", "offlineSince"]);
const DEVICE_CRITICAL_FIELDS = Object.freeze([
    "operationalState", "stateRevision", "stateEventId", "statePrevEventId", "stateChangedAt", "stateChangedBy", "stateReason",
    "running", "start", "limit", "esPromoTD", "controls", "extraControlLog", "sessionId", "sessionMode",
    "isUpdating", "updateMode", "updateStart", "updateLimitMins", "maintenanceId",
    "blinkTriggered", "forcedOff", "forcedOffAt", "toleranceFreeMs", "pausedTime", "courtesy"
]);

function pickFields(source, fields) {
    const out = {};
    fields.forEach(field => { out[field] = source?.[field] ?? null; });
    return out;
}

function deepEqual(a, b) {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function deviceCriticalFingerprint(device) {
    return JSON.stringify(pickFields(enforceOperationalState({ ...(device || {}) }), DEVICE_CRITICAL_FIELDS));
}

function readDeviceStateLocks() {
    try {
        const raw = localStorage.getItem(STORAGE_KEYS.deviceStateLocks);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) {
        return {};
    }
}

function writeDeviceStateLocks(locks) {
    try { localStorage.setItem(STORAGE_KEYS.deviceStateLocks, JSON.stringify(locks || {})); } catch (_) {}
}

function criticalStateSnapshot(device) {
    const copy = enforceOperationalState({ ...(device || {}) });
    return pickFields(copy, DEVICE_CRITICAL_FIELDS);
}

function rememberDeviceStateLock(device) {
    if (!device?.id) return;
    enforceOperationalState(device);
    const locks = readDeviceStateLocks();
    locks[String(device.id)] = {
        deviceId: String(device.id),
        revision: Number(device.stateRevision) || 0,
        eventId: String(device.stateEventId || ""),
        fingerprint: deviceCriticalFingerprint(device),
        critical: criticalStateSnapshot(device),
        savedAt: Date.now()
    };
    writeDeviceStateLocks(locks);
}

function forgetDeviceStateLock(deviceId) {
    const locks = readDeviceStateLocks();
    delete locks[String(deviceId)];
    writeDeviceStateLocks(locks);
}

function applyLockedCriticalState(device, lock) {
    if (!device || !lock?.critical) return;
    Object.entries(lock.critical).forEach(([key, value]) => { device[key] = value; });
    enforceOperationalState(device);
}

function protectOperationalStates(remoteDB) {
    if (!remoteDB?.devices?.length) return false;
    const locks = readDeviceStateLocks();
    let repaired = false;
    let locksChanged = false;

    remoteDB.devices.forEach(remoteDev => {
        enforceOperationalState(remoteDev);
        const lock = locks[String(remoteDev.id)];
        if (!lock) {
            rememberDeviceStateLock(remoteDev);
            return;
        }

        const remoteRevision = Number(remoteDev.stateRevision) || 0;
        const lockRevision = Number(lock.revision) || 0;
        const remoteEventId = String(remoteDev.stateEventId || "");
        const remoteFingerprint = deviceCriticalFingerprint(remoteDev);

        const staleRevision = remoteRevision < lockRevision;
        const sameRevisionConflict = remoteRevision === lockRevision && (
            remoteEventId !== String(lock.eventId || "") || remoteFingerprint !== String(lock.fingerprint || "")
        );

        if (staleRevision || sameRevisionConflict) {
            applyLockedCriticalState(remoteDev, lock);
            repaired = true;
            return;
        }

        if (remoteRevision > lockRevision || remoteEventId !== String(lock.eventId || "") || remoteFingerprint !== String(lock.fingerprint || "")) {
            locks[String(remoteDev.id)] = {
                deviceId: String(remoteDev.id),
                revision: remoteRevision,
                eventId: remoteEventId,
                fingerprint: remoteFingerprint,
                critical: criticalStateSnapshot(remoteDev),
                savedAt: Date.now()
            };
            locksChanged = true;
        }
    });

    if (locksChanged) writeDeviceStateLocks(locks);
    return repaired;
}

function syncDeviceStateLocksFromDB() {
    const locks = readDeviceStateLocks();
    const activeIds = new Set();
    (db?.devices || []).forEach(dev => {
        enforceOperationalState(dev);
        activeIds.add(String(dev.id));
        locks[String(dev.id)] = {
            deviceId: String(dev.id),
            revision: Number(dev.stateRevision) || 0,
            eventId: String(dev.stateEventId || ""),
            fingerprint: deviceCriticalFingerprint(dev),
            critical: criticalStateSnapshot(dev),
            savedAt: Date.now()
        };
    });
    Object.keys(locks).forEach(id => { if (!activeIds.has(String(id))) delete locks[id]; });
    writeDeviceStateLocks(locks);
}

// Compatibilidad con llamadas de v2.5.3.
function rememberActiveSessionLock(device) { rememberDeviceStateLock(device); }
function forgetActiveSessionLock(deviceId) { forgetDeviceStateLock(deviceId); }
function moveActiveSessionLock(sourceId, targetDevice) {
    const source = db.devices.find(d => String(d.id) === String(sourceId));
    if (source) rememberDeviceStateLock(source);
    if (targetDevice) rememberDeviceStateLock(targetDevice);
}
function protectActiveSessionModes(remoteDB) { return protectOperationalStates(remoteDB); }
function syncActiveSessionLocksFromDB() { return syncDeviceStateLocksFromDB(); }

function toDeviceArray(value) {
    if (Array.isArray(value)) return value.filter(Boolean);
    if (value && typeof value === "object") return Object.values(value).filter(Boolean);
    return [];
}

function fieldsChanged(base, local, fields) {
    return fields.some(field => !deepEqual(base?.[field], local?.[field]));
}

function applyFields(target, source, fields) {
    fields.forEach(field => {
        if (Object.prototype.hasOwnProperty.call(source || {}, field)) target[field] = source[field];
        else delete target[field];
    });
}

function mergeDevicesAgainstLatest(baseDevices, localDevices, remoteValue) {
    const base = toDeviceArray(baseDevices).map(d => enforceOperationalState({ ...d }));
    const local = toDeviceArray(localDevices).map(d => enforceOperationalState({ ...d }));
    const remote = toDeviceArray(remoteValue).map(d => enforceOperationalState({ ...d }));
    const baseById = new Map(base.map(d => [String(d.id), d]));
    const localById = new Map(local.map(d => [String(d.id), d]));
    const result = [];
    const conflicts = [];

    for (const remoteDev of remote) {
        const id = String(remoteDev.id);
        const baseDev = baseById.get(id);
        const localDev = localById.get(id);

        if (!localDev && baseDev) {
            const remoteUnchanged = deviceCriticalFingerprint(remoteDev) === deviceCriticalFingerprint(baseDev);
            if (remoteUnchanged && getOperationalState(remoteDev) === "available") {
                continue; // eliminación solicitada y segura
            }
            result.push(remoteDev);
            conflicts.push(`${remoteDev.name || id}: no se eliminó porque su estado cambió o está ocupado.`);
            continue;
        }

        if (!localDev) {
            result.push(remoteDev); // terminal creada por otro cliente
            continue;
        }

        const merged = { ...remoteDev };
        if (!baseDev) {
            // Si ya apareció remotamente con el mismo ID, conservamos runtime remoto y solo configuración local.
            applyFields(merged, localDev, DEVICE_CONFIG_FIELDS);
            result.push(enforceOperationalState(merged));
            continue;
        }

        if (fieldsChanged(baseDev, localDev, DEVICE_CONFIG_FIELDS)) {
            applyFields(merged, localDev, DEVICE_CONFIG_FIELDS);
        }
        if (fieldsChanged(baseDev, localDev, DEVICE_TELEMETRY_FIELDS)) {
            applyFields(merged, localDev, DEVICE_TELEMETRY_FIELDS);
        }

        if (fieldsChanged(baseDev, localDev, DEVICE_CRITICAL_FIELDS)) {
            // La Caja es la única que cambia el estado de una renta. Su estado gana
            // siempre, salvo que Firebase tenga una revisión estrictamente mayor.
            // Es la misma regla de protectOperationalStates, para que ambas converjan.
            const remoteRev = Number(remoteDev.stateRevision) || 0;
            const localRev = Number(localDev.stateRevision) || 0;
            if (localRev >= remoteRev) {
                applyFields(merged, localDev, DEVICE_CRITICAL_FIELDS);
            } else {
                conflicts.push(`${remoteDev.name || id}: conflicto de estado; se conservó el estado más reciente de Firebase.`);
            }
        }

        result.push(enforceOperationalState(merged));
        localById.delete(id);
    }

    // Terminales realmente nuevas en local.
    for (const [id, localDev] of localById.entries()) {
        if (!baseById.has(id)) result.push(enforceOperationalState({ ...localDev }));
    }

    lastDeviceMergeConflicts = conflicts;
    return result;
}

function historyRecordKey(item) {
    if (!item) return "";
    return [item.timestamp, item.device, item.cajero, item.type, item.sessionId || "", item.durationMins ?? "", item.monto ?? ""].join("|");
}

function eventRecordKey(item) {
    if (!item) return "";
    return [item.timestamp, item.type, item.user, item.message].join("|");
}

function normalizeDB(raw) {
    const source = raw && typeof raw === "object" ? raw : createDefaultDB();
    const normalized = {
        devices: Array.isArray(source.devices) ? source.devices : [],
        employees: Array.isArray(source.employees) ? source.employees : [],
        history: Array.isArray(source.history) ? source.history : [],
        currentShift: source.currentShift && typeof source.currentShift === "object" ? source.currentShift : {},
        settings: { ...DEFAULT_SETTINGS, ...(source.settings || {}) },
        systemEvents: Array.isArray(source.systemEvents) ? source.systemEvents : [],
        meta: {
            schemaVersion: 4,
            appVersion: APP_VERSION,
            updatedAt: Number(source.meta?.updatedAt) || 0,
            updatedBy: source.meta?.updatedBy || "system",
            lastClientId: source.meta?.lastClientId || null,
            lastWriteId: source.meta?.lastWriteId || null
        }
    };

    normalized.devices = normalized.devices.map((device, index) => ({
        id: String(device?.id || `dev-${index}-${Date.now()}`),
        name: String(device?.name || `Terminal ${index + 1}`),
        ip: String(device?.ip || ""),
        monitorIp: String(device?.monitorIp || ""),
        type: device?.type === "PC" ? "PC" : "Xbox",
        running: Boolean(device?.running),
        start: Number(device?.start) || null,
        limit: Number(device?.limit) > 0 ? Number(device.limit) : null,
        esPromoTD: Boolean(device?.esPromoTD),
        controls: Math.min(4, Math.max(1, Number(device?.controls) || 1)),
        extraControlLog: Array.isArray(device?.extraControlLog) ? device.extraControlLog : (device?.extraControlLog && typeof device.extraControlLog === "object" ? Object.values(device.extraControlLog) : []),
        isUpdating: Boolean(device?.isUpdating),
        updateMode: device?.updateMode || null,
        updateStart: Number(device?.updateStart) || null,
        updateLimitMins: Number(device?.updateLimitMins) || 0,
        courtesy: normalizeCourtesy(device?.courtesy),
        blinkTriggered: Boolean(device?.blinkTriggered),
        forcedOff: Boolean(device?.forcedOff),
        forcedOffAt: Number(device?.forcedOffAt) || null,
        // Milisegundos de tolerancia ya consumidos que deben permanecer gratis
        // si posteriormente la sesión se convierte a Tiempo Libre.
        toleranceFreeMs: Math.max(0, Number(device?.toleranceFreeMs) || 0),
        pausedTime: Math.max(0, Number(device?.pausedTime) || 0),
        offlineSince: Number(device?.offlineSince) || null,
        isOffline: Boolean(device?.isOffline),
        sessionId: device?.sessionId ? String(device.sessionId) : null,
        sessionMode: normalizeSessionModeValue(device?.sessionMode),
        operationalState: normalizeOperationalStateValue(device?.operationalState),
        stateRevision: Math.max(0, Number(device?.stateRevision) || 0),
        stateEventId: device?.stateEventId ? String(device.stateEventId) : null,
        statePrevEventId: device?.statePrevEventId ? String(device.statePrevEventId) : null,
        stateChangedAt: Number(device?.stateChangedAt) || null,
        stateChangedBy: device?.stateChangedBy || null,
        stateReason: device?.stateReason || null,
        maintenanceId: device?.maintenanceId ? String(device.maintenanceId) : null
    })).map(enforceOperationalState);

    normalized.employees = normalized.employees
        .filter(emp => emp && emp.id != null && emp.name)
        .map(emp => ({
            id: String(emp.id),
            name: String(emp.name),
            pin: String(emp.pin ?? "")
        }));

    normalized.history = normalized.history.filter(Boolean);
    normalized.systemEvents = normalized.systemEvents.filter(Boolean).slice(-MAX_SYSTEM_EVENTS);

    return normalized;
}

function deepClone(value) {
    return JSON.parse(JSON.stringify(value));
}

function safeJSONParse(value) {
    try {
        return JSON.parse(value);
    } catch (_) {
        return null;
    }
}

function getOrCreateClientId() {
    try {
        const existing = localStorage.getItem(STORAGE_KEYS.clientId);
        if (existing) return existing;
        const id = `client-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        localStorage.setItem(STORAGE_KEYS.clientId, id);
        return id;
    } catch (_) {
        return `memory-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    }
}

function escapeHTML(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function formatMoney(value) {
    return `$${(Number(value) || 0).toFixed(2)}`;
}

function formatTimeAgo(timestamp) {
    if (!timestamp) return "Sin registro";
    const diff = Math.max(0, Date.now() - timestamp);
    if (diff < 10_000) return "Ahora";
    if (diff < 60_000) return `Hace ${Math.floor(diff / 1000)} s`;
    if (diff < 3_600_000) return `Hace ${Math.floor(diff / 60_000)} min`;
    return new Date(timestamp).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
}

function formatDuration(ms) {
    const totalSeconds = Math.max(0, Math.round(ms / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (hours > 0) return `${hours} h ${minutes} min`;
    if (minutes > 0) return `${minutes} min ${seconds} s`;
    return `${seconds} s`;
}

function isValidHost(value) {
    if (!value) return false;
    const host = value.trim();
    if (host === "localhost") return true;
    const ipv4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
    const hostname = /^(?=.{1,253}$)([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)*[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;
    return ipv4.test(host) || hostname.test(host);
}

function debounceAction(key, milliseconds = 650) {
    const now = Date.now();
    const last = actionDebounce.get(key) || 0;
    if (now - last < milliseconds) return false;
    actionDebounce.set(key, now);
    return true;
}

function toast(title, message = "", type = "success", timeout = 3400) {
    const container = document.getElementById("toastContainer");
    if (!container) return;

    const item = document.createElement("div");
    item.className = `toast ${type}`;
    item.innerHTML = `<div></div><div><strong>${escapeHTML(title)}</strong>${message ? `<span>${escapeHTML(message)}</span>` : ""}</div>`;
    container.appendChild(item);

    setTimeout(() => {
        item.style.opacity = "0";
        item.style.transform = "translateY(5px)";
        setTimeout(() => item.remove(), 180);
    }, timeout);
}

function initShifts() {
    if (!db.currentShift || typeof db.currentShift !== "object") db.currentShift = {};
    if (!db.currentShift["Administrador"]) {
        db.currentShift["Administrador"] = { efectivoEsperado: 0, sobrantes: 0, sesiones: 0 };
    }
    db.employees.forEach(emp => {
        if (!db.currentShift[emp.name]) {
            db.currentShift[emp.name] = { efectivoEsperado: 0, sobrantes: 0, sesiones: 0 };
        }
    });
}

function addSystemEvent(type, message, severity = "info", save = false) {
    if (!Array.isArray(db.systemEvents)) db.systemEvents = [];
    db.systemEvents.push({
        timestamp: new Date().toISOString(),
        type,
        message,
        severity,
        user: currentRole || "Sistema"
    });
    if (db.systemEvents.length > MAX_SYSTEM_EVENTS) {
        db.systemEvents = db.systemEvents.slice(-MAX_SYSTEM_EVENTS);
    }
    if (save) saveDB(`event:${type}`);
}

// ===================================================================
// 5. RESPALDO LOCAL, COLA PENDIENTE Y SINCRONIZACIÓN
// ===================================================================
function loadLocalState() {
    try {
        const record = safeJSONParse(localStorage.getItem(STORAGE_KEYS.backup));
        if (!record?.db) return false;
        if (isLegacyFactoryDemoState(record.db)) {
            localStorage.removeItem(STORAGE_KEYS.backup);
            return false;
        }

        db = normalizeDB(record.db);
        lastLocalBackupAt = Number(record.savedAt) || null;
        bootBaseRemoteWriteId = record.baseRemoteWriteId || record.db?.meta?.lastWriteId || null;
        lastRemoteWriteId = record.baseRemoteWriteId || null;

        // CRÍTICO v2.5: un pendiente de una ejecución anterior NUNCA se envía
        // automáticamente antes de leer la nube. Se conserva como recuperación,
        // porque ese comportamiento fue el que podía reemplazar una base válida.
        if (record.pending === true) {
            pendingWasLoadedFromPreviousBoot = true;
            try {
                localStorage.setItem(STORAGE_KEYS.unsyncedRecovery, JSON.stringify({
                    savedAt: Date.now(),
                    sourceSavedAt: record.savedAt || null,
                    reason: "pendiente-de-arranque-protegido",
                    baseRemoteWriteId: record.baseRemoteWriteId || null,
                    db: deepClone(record.db)
                }));
            } catch (_) { }
            pendingSnapshot = null;
        }
        return true;
    } catch (_) {
        return false;
    }
}

function compactSnapshot(snapshot) {
    return {
        ...snapshot,
        history: Array.isArray(snapshot.history) ? snapshot.history.slice(-MAX_HISTORY_FALLBACK) : [],
        systemEvents: Array.isArray(snapshot.systemEvents) ? snapshot.systemEvents.slice(-60) : []
    };
}

function persistLocalBackup(snapshot, pending = false, reason = "auto") {
    const record = {
        version: 2,
        appVersion: APP_VERSION,
        savedAt: Date.now(),
        pending,
        reason,
        clientId: CLIENT_ID,
        baseRemoteWriteId: lastRemoteWriteId || null,
        cloudConfirmed: !pending && cloudWriteArmed,
        db: deepClone(snapshot)
    };

    try {
        localStorage.setItem(STORAGE_KEYS.backup, JSON.stringify(record));
        lastLocalBackupAt = record.savedAt;
        localBackupDegraded = false;
        return true;
    } catch (error) {
        // Si el historial ya ocupa demasiado, conserva una copia compacta de emergencia.
        try {
            record.db = compactSnapshot(record.db);
            record.degraded = true;
            localStorage.setItem(STORAGE_KEYS.backup, JSON.stringify(record));
            lastLocalBackupAt = record.savedAt;
            localBackupDegraded = true;
            return true;
        } catch (_) {
            localBackupDegraded = true;
            return false;
        }
    } finally {
        renderSystemHealth();
    }
}

function createCriticalBackup(reason = "acción crítica") {
    try {
        const record = {
            version: 2,
            savedAt: Date.now(),
            reason,
            db: deepClone(db)
        };
        localStorage.setItem(STORAGE_KEYS.critical, JSON.stringify(record));
        addSystemEvent("Punto crítico", `Respaldo previo: ${reason}`, "info", false);
        return true;
    } catch (_) {
        toast("No se pudo crear el punto crítico", "El almacenamiento local no está disponible.", "warning");
        return false;
    }
}


// ===================================================================
// 5B. BLOQUEO DE INSTANCIA ÚNICA
// Evita que dos pestañas ejecuten timers, cobros y órdenes físicas a la vez.
// ===================================================================
function readInstanceLock() {
    try {
        return safeJSONParse(localStorage.getItem(STORAGE_KEYS.instanceLock));
    } catch (_) {
        return null;
    }
}

function isInstanceLockFresh(lock) {
    return Boolean(lock?.id && Number(lock?.at) && (Date.now() - Number(lock.at)) < INSTANCE_LOCK_TTL_MS);
}

function showSingleInstanceOverlay() {
    const overlay = document.getElementById("singleInstanceOverlay");
    if (overlay) overlay.classList.remove("hidden");
}

function hideSingleInstanceOverlay() {
    const overlay = document.getElementById("singleInstanceOverlay");
    if (overlay) overlay.classList.add("hidden");
}

function tryAcquireInstanceLock() {
    const current = readInstanceLock();
    if (isInstanceLockFresh(current) && current.id !== TAB_INSTANCE_ID) {
        ownsInstanceLock = false;
        showSingleInstanceOverlay();
        return false;
    }

    try {
        localStorage.setItem(STORAGE_KEYS.instanceLock, JSON.stringify({
            id: TAB_INSTANCE_ID,
            at: Date.now(),
            clientId: CLIENT_ID,
            version: APP_VERSION
        }));
        const verified = readInstanceLock();
        ownsInstanceLock = verified?.id === TAB_INSTANCE_ID;
    } catch (_) {
        // Si localStorage no está disponible, no bloqueamos el sistema por completo.
        ownsInstanceLock = true;
    }

    if (ownsInstanceLock) hideSingleInstanceOverlay();
    else showSingleInstanceOverlay();
    return ownsInstanceLock;
}

function refreshInstanceLock() {
    if (!ownsInstanceLock) return;
    const current = readInstanceLock();
    if (isInstanceLockFresh(current) && current.id !== TAB_INSTANCE_ID) {
        loseInstanceLock();
        return;
    }
    try {
        localStorage.setItem(STORAGE_KEYS.instanceLock, JSON.stringify({
            id: TAB_INSTANCE_ID,
            at: Date.now(),
            clientId: CLIENT_ID,
            version: APP_VERSION
        }));
    } catch (_) { }
}

function startInstanceLockHeartbeat() {
    clearInterval(instanceLockTimer);
    instanceLockTimer = setInterval(refreshInstanceLock, INSTANCE_LOCK_REFRESH_MS);
}

function releaseInstanceLock() {
    if (!ownsInstanceLock) return;
    try {
        const current = readInstanceLock();
        if (!current || current.id === TAB_INSTANCE_ID) {
            localStorage.removeItem(STORAGE_KEYS.instanceLock);
        }
    } catch (_) { }
    ownsInstanceLock = false;
    clearInterval(instanceLockTimer);
    instanceLockTimer = null;
}

function stopOperationalTimers() {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    clearInterval(deviceHeartbeatTimer);
    deviceHeartbeatTimer = null;
    clearInterval(systemClockTimer);
    systemClockTimer = null;
}

function loseInstanceLock() {
    clearInterval(presenceTimer);
    presenceTimer = null;
    presenceArmed = false;
    ownsInstanceLock = false;
    stopOperationalTimers();
    showSingleInstanceOverlay();
}

function retrySingleInstanceLock() {
    if (tryAcquireInstanceLock()) {
        location.reload();
        return;
    }
    toast("Sistema ya abierto", "La otra pestaña sigue teniendo el control. Ciérrala antes de continuar.", "warning");
}

function monitorBlockedInstance() {
    clearInterval(blockedInstanceTimer);
    blockedInstanceTimer = setInterval(() => {
        const lock = readInstanceLock();
        if (!isInstanceLockFresh(lock)) {
            clearInterval(blockedInstanceTimer);
            blockedInstanceTimer = null;
            location.reload();
        }
    }, 2000);
}

function ensureOperationalOwner() {
    if (ownsInstanceLock) return true;
    showSingleInstanceOverlay();
    return false;
}

function hasMeaningfulBusinessData(snapshot) {
    if (!snapshot || typeof snapshot !== "object") return false;
    const devices = Array.isArray(snapshot.devices) ? snapshot.devices.length : 0;
    const employees = Array.isArray(snapshot.employees) ? snapshot.employees.length : 0;
    const history = Array.isArray(snapshot.history) ? snapshot.history.length : 0;
    const shifts = snapshot.currentShift && typeof snapshot.currentShift === "object"
        ? Object.keys(snapshot.currentShift).length : 0;
    return devices > 0 || employees > 0 || history > 0 || shifts > 0;
}

function persistRemoteSafetyBackupLocal(snapshot, reason = "pre-write") {
    if (!snapshot || !hasMeaningfulBusinessData(snapshot)) return false;
    try {
        localStorage.setItem(STORAGE_KEYS.remoteSafety, JSON.stringify({
            version: 1,
            savedAt: Date.now(),
            reason,
            remoteWriteId: snapshot.meta?.lastWriteId || null,
            db: deepClone(snapshot)
        }));
        return true;
    } catch (_) {
        return false;
    }
}


function preserveUnsyncedSnapshot(snapshot, reason) {
    try {
        localStorage.setItem(STORAGE_KEYS.unsyncedRecovery, JSON.stringify({
            savedAt: Date.now(),
            reason,
            baseRemoteWriteId: bootBaseRemoteWriteId || lastRemoteWriteId || null,
            db: deepClone(snapshot)
        }));
    } catch (_) { }
}

function saveDB(reason = "manual") {
    if (!ensureOperationalOwner()) return false;
    initShifts();
    if (!pendingBaseSnapshot && lastRemoteSnapshot) pendingBaseSnapshot = deepClone(lastRemoteSnapshot);

    db.meta = {
        ...(db.meta || {}),
        schemaVersion: 4,
        appVersion: APP_VERSION,
        updatedAt: Date.now(),
        updatedBy: currentRole || "Sistema",
        lastClientId: CLIENT_ID,
        lastWriteId: `${CLIENT_ID}-${Date.now()}-${++localWriteSequence}`
    };

    const cleanDB = normalizeDB(deepClone(db));
    db = cleanDB;
    if (!pendingSnapshot) firstPendingAt = Date.now();
    pendingSnapshot = deepClone(cleanDB);
    persistLocalBackup(cleanDB, true, reason);
    setTimeout(renderSystemHealth, SYNC_INDICATOR_DELAY_MS + 100);
    renderSystemHealth();
    flushPendingSnapshot();
}

async function flushPendingSnapshot() {
    if (!ownsInstanceLock) return;
    if (!initialCloudSnapshotResolved || !cloudWriteArmed || remoteDatabaseEmpty) {
        renderSystemHealth();
        return;
    }
    if (!pendingSnapshot || !database || !cloudConnected || saveInProgress) {
        renderSystemHealth();
        return;
    }

    const snapshotToSend = deepClone(pendingSnapshot);
    const writeId = snapshotToSend.meta?.lastWriteId;
    const baseSnapshot = deepClone(pendingBaseSnapshot || lastRemoteSnapshot || snapshotToSend);
    pendingBaseSnapshot = deepClone(baseSnapshot);

    if (lastRemoteSnapshot && hasMeaningfulBusinessData(lastRemoteSnapshot) && !hasMeaningfulBusinessData(snapshotToSend)) {
        preserveUnsyncedSnapshot(snapshotToSend, "bloqueado-por-proteccion-base-vacia");
        pendingSnapshot = null;
        pendingBaseSnapshot = null;
        db = normalizeDB(deepClone(lastRemoteSnapshot));
        syncDeviceStateLocksFromDB();
        persistLocalBackup(db, false, "remote-protected");
        toast("Escritura bloqueada", "Se evitó reemplazar la base real por un estado vacío.", "warning", 7000);
        refreshUI();
        return;
    }

    saveInProgress = true;
    saveStartedAt = Date.now();
    renderSystemHealth();

    const remoteBeforeWrite = lastRemoteSnapshot ? deepClone(lastRemoteSnapshot) : null;
    if (remoteBeforeWrite && hasMeaningfulBusinessData(remoteBeforeWrite)) {
        persistRemoteSafetyBackupLocal(remoteBeforeWrite, `antes:${writeId || "write"}`);
    }

    try {
        // 1) DEVICES: transacción selectiva. Nunca reemplaza el array con una copia vieja.
        if (!deepEqual(baseSnapshot.devices || [], snapshotToSend.devices || [])) {
            const tx = await database.ref(`${DB_PATH}/devices`).transaction(current => {
                return mergeDevicesAgainstLatest(baseSnapshot.devices || [], snapshotToSend.devices || [], current);
            }, undefined, false);
            if (!tx.committed) throw new Error("La transacción de terminales fue cancelada.");
        } else {
            lastDeviceMergeConflicts = [];
        }

        // 2) HISTORIAL: únicamente agrega movimientos nuevos; jamás borra por una copia vieja.
        const baseHistoryKeys = new Set((baseSnapshot.history || []).map(historyRecordKey));
        const historyAdditions = (snapshotToSend.history || []).filter(item => !baseHistoryKeys.has(historyRecordKey(item)));
        if (historyAdditions.length) {
            await database.ref(`${DB_PATH}/history`).transaction(current => {
                const list = Array.isArray(current) ? current.filter(Boolean) : (current && typeof current === "object" ? Object.values(current).filter(Boolean) : []);
                const keys = new Set(list.map(historyRecordKey));
                historyAdditions.forEach(item => {
                    const key = historyRecordKey(item);
                    if (key && !keys.has(key)) { list.push(item); keys.add(key); }
                });
                return list;
            }, undefined, false);
        }

        // 3) EVENTOS: unión por identidad; conserva eventos de otros clientes.
        const baseEventKeys = new Set((baseSnapshot.systemEvents || []).map(eventRecordKey));
        const eventAdditions = (snapshotToSend.systemEvents || []).filter(item => !baseEventKeys.has(eventRecordKey(item)));
        if (eventAdditions.length) {
            await database.ref(`${DB_PATH}/systemEvents`).transaction(current => {
                let list = Array.isArray(current) ? current.filter(Boolean) : (current && typeof current === "object" ? Object.values(current).filter(Boolean) : []);
                const keys = new Set(list.map(eventRecordKey));
                eventAdditions.forEach(item => {
                    const key = eventRecordKey(item);
                    if (key && !keys.has(key)) { list.push(item); keys.add(key); }
                });
                return list.slice(-MAX_SYSTEM_EVENTS);
            }, undefined, false);
        }

        // 4) CAJA: aplica diferencias, para no borrar cobros simultáneos.
        if (!deepEqual(baseSnapshot.currentShift || {}, snapshotToSend.currentShift || {})) {
            const baseShift = baseSnapshot.currentShift || {};
            const localShift = snapshotToSend.currentShift || {};
            await database.ref(`${DB_PATH}/currentShift`).transaction(current => {
                const out = current && typeof current === "object" ? { ...current } : {};
                const names = new Set([...Object.keys(baseShift), ...Object.keys(localShift)]);
                names.forEach(name => {
                    const b = baseShift[name] || { efectivoEsperado: 0, sobrantes: 0, sesiones: 0 };
                    const l = localShift[name] || { efectivoEsperado: 0, sobrantes: 0, sesiones: 0 };
                    const r = out[name] || { efectivoEsperado: 0, sobrantes: 0, sesiones: 0 };
                    out[name] = {
                        efectivoEsperado: (Number(r.efectivoEsperado) || 0) + ((Number(l.efectivoEsperado) || 0) - (Number(b.efectivoEsperado) || 0)),
                        sobrantes: (Number(r.sobrantes) || 0) + ((Number(l.sobrantes) || 0) - (Number(b.sobrantes) || 0)),
                        sesiones: Math.max(0, (Number(r.sesiones) || 0) + ((Number(l.sesiones) || 0) - (Number(b.sesiones) || 0)))
                    };
                });
                return out;
            }, undefined, false);
            // Si un paso posterior falla y se reintenta, este cobro no se suma dos veces.
            if (pendingBaseSnapshot) pendingBaseSnapshot.currentShift = deepClone(localShift);
        }

        // 5) Configuración administrativa: solo ramas realmente modificadas.
        const patch = {};
        if (!deepEqual(baseSnapshot.employees || [], snapshotToSend.employees || [])) patch.employees = snapshotToSend.employees || [];
        if (!deepEqual(baseSnapshot.settings || {}, snapshotToSend.settings || {})) patch.settings = snapshotToSend.settings || {};
        patch.meta = snapshotToSend.meta || {};
        if (Object.keys(patch).length) await database.ref(DB_PATH).update(patch);

        // Confirmación real desde Firebase.
        const confirmedSnap = await database.ref(DB_PATH).once("value");
        const confirmedRaw = confirmedSnap.val();
        if (!confirmedRaw) throw new Error("Firebase devolvió una base vacía después de guardar.");
        const confirmedDB = normalizeDB(confirmedRaw);
        // Se conserva lo que Firebase tiene DE VERDAD. Antes se guardaba la versión ya
        // corregida con los candados locales: la Caja creía que la nube estaba al día y
        // un cobro hecho durante un guardado jamás llegaba al panel del propietario.
        const cloudTruth = deepClone(confirmedDB);
        const cloudBehind = protectOperationalStates(confirmedDB);

        lastCloudSyncAt = Date.now();
        lastRemoteSnapshot = cloudTruth;
        lastRemoteWriteId = confirmedDB.meta?.lastWriteId || writeId || null;
        bootBaseRemoteWriteId = lastRemoteWriteId;

        const hasNewerPending = Boolean(pendingSnapshot?.meta?.lastWriteId && pendingSnapshot.meta.lastWriteId !== writeId);
        if (!hasNewerPending) {
            pendingSnapshot = null;
            pendingBaseSnapshot = null;
            db = confirmedDB;
            syncDeviceStateLocksFromDB();
            persistLocalBackup(db, false, "cloud-confirmed");
        } else {
            // No perder cambios locales que llegaron mientras Firebase escribía.
            pendingBaseSnapshot = deepClone(cloudTruth);
            db = normalizeDB(deepClone(pendingSnapshot));
            persistLocalBackup(db, true, "cloud-confirmed-hay-cambios-nuevos");
        }

        if (lastDeviceMergeConflicts.length) {
            addSystemEvent("Conflicto evitado", lastDeviceMergeConflicts.join(" "), "warning", false);
            toast("Se evitó un estado viejo", lastDeviceMergeConflicts[0], "warning", 7000);
        }

        saveInProgress = false;
        renderSystemHealth();
        refreshUI();
        if (pendingSnapshot) flushPendingSnapshot();
        else if (cloudBehind) scheduleGuardRepairSave();
    } catch (error) {
        saveInProgress = false;
        preserveUnsyncedSnapshot(snapshotToSend, "firebase-write-failed");
        renderSystemHealth();
        console.warn("No se pudo sincronizar con Firebase:", error);
        toast("Sincronización pendiente", "El cambio quedó protegido localmente y no reemplazó estados remotos.", "warning", 6000);
    }
}

// Reparación con espera mínima de 30 s: si Firebase insiste en devolver un estado
// viejo no se genera un ciclo sin fin, pero la reparación nunca se descarta.
function scheduleGuardRepairSave() {
    if (guardRepairTimer) return;
    const wait = Math.max(0, 30000 - (Date.now() - lastGuardRepairSaveAt));
    guardRepairTimer = setTimeout(() => {
        guardRepairTimer = null;
        lastGuardRepairSaveAt = Date.now();
        if (cloudDevicesDiffer()) saveDB("session-mode-guard-repair");
    }, wait);
}

// ¿La nube tiene un estado distinto al que la Caja está operando?
function cloudDevicesDiffer() {
    if (!lastRemoteSnapshot || !initialCloudSnapshotResolved) return false;
    const remoteById = new Map((lastRemoteSnapshot.devices || []).map(d => [String(d.id), d]));
    return db.devices.some(dev => {
        const remote = remoteById.get(String(dev.id));
        return remote && (deviceCriticalFingerprint(remote) !== deviceCriticalFingerprint(dev)
            || Boolean(remote.isOffline) !== Boolean(dev.isOffline));
    });
}

// Red de seguridad: cada 30 s se compara la Caja con Firebase y se corrige la nube.
function reconcileCloud() {
    if (!ownsInstanceLock || !cloudConnected || saveInProgress) return;
    if (pendingSnapshot) { flushPendingSnapshot(); return; }
    if (cloudDevicesDiffer()) saveDB("reconcile");
}

function handleRemoteSnapshot(snapshot) {
    const remote = snapshot.val();
    const firstRemoteResolution = !initialCloudSnapshotResolved;
    initialCloudSnapshotResolved = true;

    if (!remote) {
        remoteDatabaseEmpty = true;
        cloudWriteArmed = false;
        // v2.5 JAMÁS crea/reemplaza automáticamente una base remota vacía.
        // La inicialización de una base nueva debe ser una acción explícita.
        if (pendingSnapshot) preserveUnsyncedSnapshot(pendingSnapshot, "nube-vacia-no-auto-inicializar");
        renderSystemHealth();
        toast("Base remota vacía", "Por seguridad no se escribió nada automáticamente en Firebase.", "warning", 7000);
        return;
    }

    remoteDatabaseEmpty = false;
    cloudWriteArmed = true;
    const normalizedRemote = normalizeDB(remote);
    const cloudTruth = deepClone(normalizedRemote); // sin corregir: es la base real para comparar
    const repairedSessionMode = protectActiveSessionModes(normalizedRemote);
    const remoteWriteId = normalizedRemote.meta?.lastWriteId || null;

    // Primera lectura siempre protege la nube. Si veníamos de un backup pendiente
    // de una versión anterior, la nube gana y ese pendiente queda guardado aparte.
    if (firstRemoteResolution) {
        if (pendingSnapshot) {
            const safeToReplay = Boolean(bootBaseRemoteWriteId && remoteWriteId && bootBaseRemoteWriteId === remoteWriteId);
            if (!safeToReplay) {
                preserveUnsyncedSnapshot(pendingSnapshot, "conflicto-arranque-remoto-gana");
                pendingSnapshot = null;
            }
        }

        lastRemoteSnapshot = cloudTruth;
        lastRemoteWriteId = remoteWriteId;
        bootBaseRemoteWriteId = remoteWriteId;

        if (!pendingSnapshot) {
            db = normalizedRemote;
            syncActiveSessionLocksFromDB();
            lastCloudSyncAt = Date.now();
            persistLocalBackup(db, false, "cloud-initial-received");
            refreshUI();
            checkClosureGap();

            if (repairedSessionMode) {
                addSystemEvent("Protección de sesión", "Se rechazó un cambio remoto del tipo de una sesión activa durante la carga inicial.", "warning", false);
                scheduleGuardRepairSave();
            }
            return;
        }

        // Solo se reenvían cambios offline si sabemos que se basaron exactamente
        // en esta misma versión remota.
        lastCloudSyncAt = Date.now();
        refreshUI();
        checkClosureGap();
        if (cloudConnected) flushPendingSnapshot();
        return;
    }

    const localPendingId = pendingSnapshot?.meta?.lastWriteId;
    if (pendingSnapshot && remoteWriteId !== localPendingId) {
        // Mientras hay un write propio en cola, no dejamos que un eco remoto anterior
        // lo pise; el guardado ya está protegido por la barrera de inicio.
        return;
    }

    lastRemoteSnapshot = cloudTruth;
    lastRemoteWriteId = remoteWriteId;
    db = normalizedRemote;
    syncActiveSessionLocksFromDB();

    if (repairedSessionMode && !pendingSnapshot) {
        addSystemEvent("Protección de sesión", "Se rechazó un cambio remoto del tipo de una sesión activa.", "warning", false);
        scheduleGuardRepairSave();
    }

    if (!pendingSnapshot) {
        lastCloudSyncAt = Date.now();
        persistLocalBackup(db, false, "cloud-received");
    }
    refreshUI();
}

function bindFirebaseListeners() {
    if (!database) {
        renderSystemHealth();
        return;
    }

    if (firebaseListenersBound) {
        renderSystemHealth();
        if (cloudConnected) flushPendingSnapshot();
        return;
    }

    firebaseListenersBound = true;

    database.ref(DB_PATH).on(
        "value",
        handleRemoteSnapshot,
        error => {
            console.warn("Error al escuchar Firebase:", error);
            firebaseListenersBound = false;
            renderSystemHealth();
        }
    );

    database.ref(COMMANDS_PATH).on("value", snapshot => {
        const commands = snapshot.val() || {};
        Object.keys(commands).forEach(id => handleOwnerCommand(id, commands[id]));
    }, error => console.warn("Órdenes del propietario no disponibles:", error));
}

function initFirebase() {
    if (!window.firebase || typeof window.firebase.initializeApp !== "function" || typeof window.firebase.database !== "function") {
        firebaseReady = false;
        cloudConnected = false;
        renderSystemHealth();
        return;
    }

    try {
        if (!window.firebase.apps?.length) {
            window.firebase.initializeApp(firebaseConfig);
        }

        database = window.firebase.database();
        firebaseReady = true;
        controllerAccessVerified = true;

        database.ref(".info/serverTimeOffset").on("value", snapshot => {
            serverTimeOffsetMs = Number(snapshot.val()) || 0;
        });

        database.ref(".info/connected").on("value", snapshot => {
            cloudConnected = snapshot.val() === true;
            renderSystemHealth();
            if (cloudConnected) {
                flushPendingSnapshot();
                // Tras cada reconexión hay que volver a registrar onDisconnect.
                presenceArmed = false;
                if (ownsInstanceLock) startPresence();
            } else {
                presenceArmed = false;
            }
        });

        // Conexión directa, igual que el sistema original: no requiere UID,
        // access/controllers ni Authentication para esta computadora local.
        bindFirebaseListeners();
    } catch (error) {
        console.warn("Firebase no pudo inicializarse:", error);
        firebaseReady = false;
        cloudConnected = false;
        database = null;
        renderSystemHealth();
    }
}

// Compatibilidad con botones/código de versiones anteriores. Ya no hay
// autorización manual que completar en esta edición.
function retryControllerAuthorization() {
    return ensureFirebaseSdk().then(() => {
        if (database) bindFirebaseListeners();
        renderSystemHealth();
    });
}
function copyControllerUid() {}
function updateControllerSetupOverlay() {
    const overlay = document.getElementById("controllerSetupOverlay");
    if (overlay) overlay.classList.add("hidden");
}

function renderSystemHealth() {
    updateControllerSetupOverlay();
    const statusDot = document.getElementById("systemStatusDot");
    const statusText = document.getElementById("systemStatusText");
    const lastSync = document.getElementById("lastSyncText");
    const loginDot = document.getElementById("loginStateDot");
    const loginText = document.getElementById("loginStateText");
    const banner = document.getElementById("connectionBanner");

    let state = "warning";
    let primary = "Modo local";
    let detail = "Cambios protegidos en este equipo";

    // Un guardado normal dura menos de 1.5 s: en ese lapso se sigue mostrando
    // "Nube conectada" para que el indicador no parpadee en cada cobro o cambio.
    const cloudOk = firebaseReady && cloudConnected && cloudWriteArmed && !remoteDatabaseEmpty;
    const sinceStart = saveInProgress ? Date.now() - saveStartedAt : 0;
    const sincePending = pendingSnapshot ? Date.now() - firstPendingAt : 0;
    const quietSave = cloudOk && pendingSnapshot && sincePending < SYNC_INDICATOR_DELAY_MS
        && (!saveInProgress || sinceStart < SYNC_INDICATOR_DELAY_MS);
    const syncedView = firebaseReady && cloudConnected && (!pendingSnapshot || quietSave);

    if (!syncedView && firebaseReady && cloudConnected && saveInProgress) {
        state = "warning";
        primary = "Sincronizando";
        detail = "Guardando cambios en la nube…";
    } else if (syncedView) {
        state = "online";
        primary = "Nube conectada";
        detail = lastCloudSyncAt ? `Sincronizado · ${formatTimeAgo(lastCloudSyncAt)}` : "Conectado a Firebase";
    } else if (firebaseReady && cloudConnected && pendingSnapshot) {
        state = "warning";
        primary = "Sincronización pendiente";
        detail = "La copia local está protegida";
    } else if (firebaseReady && !cloudConnected) {
        state = "offline";
        primary = "Nube sin conexión";
        detail = "Operando con respaldo local";
    } else {
        state = "warning";
        primary = "Modo local";
        detail = "Modo local activo · la nube se reconectará automáticamente";
    }

    [statusDot, loginDot].forEach(dot => {
        if (!dot) return;
        dot.classList.remove("online", "offline");
        if (state === "online") dot.classList.add("online");
        if (state === "offline") dot.classList.add("offline");
    });

    if (statusText) statusText.textContent = primary;
    if (lastSync) lastSync.textContent = detail;
    if (loginText) loginText.textContent = `${primary} · ${detail}`;

    if (banner) {
        if (syncedView) {
            banner.classList.add("hidden");
            banner.classList.remove("danger");
        } else {
            banner.classList.remove("hidden");
            banner.classList.toggle("danger", firebaseReady && !cloudConnected);
            banner.textContent = pendingSnapshot
                ? "Hay cambios guardados localmente pendientes de subir. El sistema continuará operando y los sincronizará al recuperar conexión."
                : "La nube no está disponible. El sistema continúa en modo local con respaldo automático.";
        }
    }

    const cloudState = document.getElementById("backupCloudState");
    const cloudDetail = document.getElementById("backupCloudDetail");
    const localState = document.getElementById("backupLocalState");
    const localText = document.getElementById("localBackupText");
    const pendingState = document.getElementById("backupPendingState");

    if (cloudState) cloudState.textContent = firebaseReady && cloudConnected ? ((saveInProgress && !quietSave) ? "Sincronizando" : "Conectada") : "Sin conexión";
    if (cloudDetail) cloudDetail.textContent = lastCloudSyncAt ? `Última: ${formatTimeAgo(lastCloudSyncAt)}` : "Firebase Realtime Database";
    if (localState) localState.textContent = localBackupDegraded ? "Copia compacta" : (lastLocalBackupAt ? "Protegido" : "Sin copia");
    if (localText) localText.textContent = lastLocalBackupAt ? `${formatTimeAgo(lastLocalBackupAt)}${localBackupDegraded ? " · historial reducido" : ""}` : "Sin copia local";
    if (pendingState) pendingState.textContent = pendingSnapshot ? "1" : "0";

    renderSystemEvents();
}

// ===================================================================
// 5B. PRESENCIA DEL LOCAL (sincronización con el panel web)
// Nodo separado de xbox_rev_db: no modifica la base de negocio.
// El servidor de Firebase marca el local como desconectado por sí solo
// (onDisconnect) si la computadora se apaga, se cierra el navegador o se
// cae Internet. Así el panel del propietario nunca muestra como "en uso"
// algo que el local ya no está supervisando.
// ===================================================================
function presenceRef() {
    return database ? database.ref(PRESENCE_PATH) : null;
}

function buildPresencePayload(extra = {}) {
    const active = (db.devices || []).filter(d => getOperationalState(d) === "session");
    return {
        online: true,
        lastSeen: window.firebase.database.ServerValue.TIMESTAMP,
        clockOffsetMs: Math.round(serverTimeOffsetMs),
        appVersion: APP_VERSION,
        clientId: CLIENT_ID,
        user: currentRole || null,
        activeSessions: active.length,
        closedAt: null,
        reason: "active",
        ...extra
    };
}

function reportPresenceError(error) {
    const message = String(error?.message || error || "error");
    if (presenceErrorReported) return;
    presenceErrorReported = true;
    console.warn("Presencia del local no disponible:", message);
    addSystemEvent("Presencia", `No se pudo publicar la presencia del local (${message}). El panel web no sabrá si el local está cerrado.`, "warning", false);
}

function armPresence() {
    const ref = presenceRef();
    if (!ref || !cloudConnected || !ownsInstanceLock) return;
    const TS = window.firebase.database.ServerValue.TIMESTAMP;
    if (!previousPresenceResolved) {
        // Antes de anunciar "abierto" se lee cuándo se perdió la última señal.
        const done = value => {
            if (previousPresenceResolved) return;
            previousPresence = value;
            previousPresenceResolved = true;
            checkClosureGap();
            armPresence();
        };
        ref.once("value").then(snap => done(snap.val())).catch(() => done(null));
        return;
    }
    ref.onDisconnect().update({ online: false, lastSeen: TS, closedAt: TS, reason: "disconnect" })
        .then(() => ref.update(buildPresencePayload({ startedAt: presenceStartedAt })))
        .then(() => { presenceArmed = true; presenceErrorReported = false; })
        .catch(reportPresenceError);
}

function pulsePresence() {
    const ref = presenceRef();
    if (!ref || !cloudConnected || !ownsInstanceLock) return;
    if (!presenceArmed) { armPresence(); return; }
    ref.update(buildPresencePayload()).catch(reportPresenceError);
}

function startPresence() {
    clearInterval(presenceTimer);
    presenceTimer = setInterval(pulsePresence, PRESENCE_INTERVAL_MS);
    armPresence();
}

function markPresenceClosed(reason) {
    const ref = presenceRef();
    if (!ref || !presenceArmed) return;
    const TS = window.firebase.database.ServerValue.TIMESTAMP;
    try {
        ref.update({ online: false, lastSeen: TS, closedAt: TS, reason });
    } catch (_) { }
    presenceArmed = false;
}

function stopPresence(reason = "stopped") {
    clearInterval(presenceTimer);
    presenceTimer = null;
    markPresenceClosed(reason);
}

function forzarSincronizacion() {
    if (!isAdminAuthenticated) return;
    if (!pendingSnapshot) {
        // Aun sin cambios pendientes, fuerza una nueva escritura consistente.
        saveDB("manual-force-sync");
    } else {
        flushPendingSnapshot();
    }
    toast("Sincronización solicitada", cloudConnected ? "Enviando datos a Firebase." : "Quedará en cola hasta recuperar conexión.", "info");
}

// ===================================================================
// 6. RECUPERACIÓN ANTE APAGÓN / CIERRE / CAÍDA DEL NAVEGADOR
// ===================================================================
function readPreviousHeartbeat() {
    try {
        return safeJSONParse(localStorage.getItem(STORAGE_KEYS.heartbeat));
    } catch (_) {
        return null;
    }
}

function writeHeartbeat(reason = "active") {
    const activeSessionIds = db.devices.filter(d => d.running).map(d => d.id);
    const payload = {
        at: Date.now(),
        reason,
        activeSessionIds,
        appVersion: APP_VERSION,
        clientId: CLIENT_ID
    };
    try {
        localStorage.setItem(STORAGE_KEYS.heartbeat, JSON.stringify(payload));
    } catch (_) { }
}

function startHeartbeat() {
    writeHeartbeat("active");
    clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => writeHeartbeat("active"), HEARTBEAT_INTERVAL_MS);
}

function isClosureGap(from, to) {
    const gap = to - from;
    if (!(gap > 0)) return false;
    const otroDia = new Date(from).toDateString() !== new Date(to).toDateString();
    return gap >= CLOSURE_GAP_MS || (otroDia && gap >= 60 * 60 * 1000);
}

// El local estuvo cerrado con rentas abiertas: el tiempo se detiene en la última
// señal del sistema. Sin esto una renta olvidada amanecía con 25 horas y su cobro.
function freezeSessionsAt(from) {
    const names = [];
    db.devices.forEach(dev => {
        if (getOperationalState(dev) !== "session" || dev.forcedOff || !dev.start) return;
        if (Number(dev.start) >= from) return;
        touchOperationalState(dev, "closure-freeze");
        dev.forcedOffAt = dev.isOffline && dev.offlineSince ? Math.min(Number(dev.offlineSince), from) : from;
        dev.forcedOff = true;
        dev.offlineSince = null;
        rememberDeviceStateLock(dev);
        sendPowerCommand(dev, "off", { notifyFailure: false, retries: 1 });
        names.push(dev.name);
    });
    if (!names.length) return;
    const hora = new Date(from).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    addSystemEvent("Cierre del local", `${names.join(", ")}: el tiempo se detuvo en la última señal del sistema (${hora}). Falta cobrar.`, "warning", false);
    saveDB("closure-freeze");
    toast("Rentas abiertas al cerrar", `${names.join(", ")}: el tiempo se detuvo el ${hora}. Cóbralas para liberarlas.`, "warning", 12000);
    render();
}

function checkClosureGap() {
    if (closureGapChecked || !initialCloudSnapshotResolved || !previousPresenceResolved) return;
    closureGapChecked = true;
    const seenHere = Number(previousHeartbeat?.at) || 0;
    const seenCloud = previousPresence?.lastSeen ? Number(previousPresence.lastSeen) - serverTimeOffsetMs : 0;
    const from = Math.max(seenHere, seenCloud);
    if (from && isClosureGap(from, Date.now())) freezeSessionsAt(from);
}

// La computadora se suspendió con el sistema abierto (no hubo recarga de página).
function checkClockJump() {
    const now = Date.now();
    const from = lastClockTickAt;
    lastClockTickAt = now;
    if (now - from < 5 * 60 * 1000) return;
    if (isClosureGap(from, now)) { freezeSessionsAt(from); return; }
    previousHeartbeat = {
        at: from, reason: "suspend", clientId: CLIENT_ID,
        activeSessionIds: db.devices.filter(d => d.running).map(d => d.id)
    };
    if (currentRole) checkForInterruptedSessionRecovery();
}

function buildRecoveryCandidate(previous) {
    if (!previous?.at || !Array.isArray(previous.activeSessionIds) || previous.activeSessionIds.length === 0) return null;

    const gapMs = Date.now() - Number(previous.at);
    if (!Number.isFinite(gapMs) || gapMs < RECOVERY_THRESHOLD_MS) return null;

    const recoveryId = `${previous.clientId || "unknown"}-${previous.at}`;
    try {
        if (localStorage.getItem(STORAGE_KEYS.recoveryHandled) === recoveryId) return null;
    } catch (_) { }

    const affectedIds = previous.activeSessionIds.filter(id => {
        const dev = db.devices.find(d => d.id === id);
        return Boolean(dev?.running && !dev.forcedOff);
    });

    if (affectedIds.length === 0) return null;

    return {
        recoveryId,
        gapMs,
        from: Number(previous.at),
        to: Date.now(),
        affectedIds,
        previousReason: previous.reason || "unknown"
    };
}

function checkForInterruptedSessionRecovery() {
    if (pendingRecovery) return;
    const candidate = buildRecoveryCandidate(previousHeartbeat);
    if (!candidate) return;
    pendingRecovery = candidate;

    const overlay = document.getElementById("recoveryModalOverlay");
    const message = document.getElementById("recoveryMessage");
    const detail = document.getElementById("recoveryDetail");
    if (!overlay || !message || !detail) return;

    const names = candidate.affectedIds
        .map(id => db.devices.find(d => d.id === id)?.name)
        .filter(Boolean);

    message.textContent = `El panel dejó de registrar actividad durante ${formatDuration(candidate.gapMs)} mientras había ${candidate.affectedIds.length} sesión(es) activa(s).`;
    detail.textContent = `Sesiones detectadas: ${names.join(", ")}. Si el local sufrió un apagón o los jugadores no pudieron usar los equipos, puedes descontar exactamente ese intervalo del tiempo cobrado.`;
    overlay.style.display = "flex";
}

function markRecoveryHandled() {
    if (!pendingRecovery) return;
    try {
        localStorage.setItem(STORAGE_KEYS.recoveryHandled, pendingRecovery.recoveryId);
    } catch (_) { }
}

function aplicarPausaRecuperacion() {
    if (!pendingRecovery) return;

    const gap = pendingRecovery.gapMs;
    let adjusted = 0;

    pendingRecovery.affectedIds.forEach(id => {
        const dev = db.devices.find(d => d.id === id);
        if (!dev?.running) return;

        // Si el terminal ya estaba oficialmente OFFLINE, su pausa ya está siendo contabilizada.
        if (dev.isOffline && dev.offlineSince) return;

        dev.pausedTime = Math.max(0, Number(dev.pausedTime) || 0) + gap;
        rememberDeviceStateLock(dev);
        adjusted += 1;
    });

    markRecoveryHandled();
    addSystemEvent(
        "Recuperación",
        `Se descontaron ${formatDuration(gap)} a ${adjusted} sesión(es) tras una interrupción del panel.`,
        "warning",
        false
    );
    saveDB("recovery-pause");

    document.getElementById("recoveryModalOverlay").style.display = "none";
    pendingRecovery = null;
    render();
    toast("Recuperación aplicada", `${adjusted} sesión(es) ajustadas sin cobrar el tiempo de interrupción.`, "success", 5000);
}

function conservarTiempoRecuperacion() {
    if (!pendingRecovery) return;
    const gap = pendingRecovery.gapMs;
    markRecoveryHandled();
    addSystemEvent(
        "Recuperación",
        `Se revisó una interrupción de ${formatDuration(gap)} y se decidió conservar los tiempos.`,
        "info",
        false
    );
    saveDB("recovery-keep-time");
    document.getElementById("recoveryModalOverlay").style.display = "none";
    pendingRecovery = null;
    toast("Tiempos conservados", "No se modificó ninguna sesión activa.", "info");
}

// ===================================================================
// 7. RESPALDOS MANUALES Y RESTAURACIÓN
// ===================================================================
function descargarRespaldo() {
    if (!isAdminAuthenticated) return;
    const payload = {
        product: "Xbox Revolución Control Center",
        appVersion: APP_VERSION,
        exportedAt: new Date().toISOString(),
        exportedBy: currentRole,
        data: deepClone(db)
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    link.download = `xbox-revolucion-backup-${stamp}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    addSystemEvent("Respaldo", "Se descargó un respaldo JSON manual.", "info", false);
    saveDB("manual-backup-export");
    toast("Respaldo creado", "El archivo JSON contiene la base actual completa.");
}

function crearPuntoRestauracion() {
    if (!isAdminAuthenticated) return;
    const ok = createCriticalBackup("punto manual de restauración");
    if (ok) {
        renderSystemHealth();
        toast("Punto de restauración creado", "Puedes volver a este estado desde Administración.");
    }
}

function validarBackupImportado(value) {
    const data = value?.data || value?.db || value;
    if (!data || typeof data !== "object") return null;
    if (!Array.isArray(data.devices) || !Array.isArray(data.employees) || !Array.isArray(data.history)) return null;
    return normalizeDB(data);
}

function restaurarRespaldoDesdeArchivo(input) {
    if (!isAdminAuthenticated || !input?.files?.[0]) return;
    const file = input.files[0];
    const reader = new FileReader();

    reader.onload = () => {
        const parsed = safeJSONParse(reader.result);
        const restored = validarBackupImportado(parsed);
        input.value = "";

        if (!restored) {
            toast("Respaldo inválido", "El archivo no contiene una base compatible.", "danger");
            return;
        }

        if (!confirm("Esto reemplazará el estado actual del sistema por el respaldo seleccionado.\n\nSe creará un punto crítico antes de continuar. ¿Restaurar ahora?")) return;

        createCriticalBackup("antes de restaurar archivo externo");
        db = restored;
        addSystemEvent("Restauración", `Se restauró el archivo ${file.name}.`, "warning", false);
        saveDB("restore-file");
        refreshUI();
        toast("Respaldo restaurado", "La información se aplicó y quedó en cola para sincronizar.", "success", 5000);
    };

    reader.onerror = () => {
        input.value = "";
        toast("No se pudo leer el archivo", "Prueba con otro respaldo JSON.", "danger");
    };

    reader.readAsText(file);
}

function restaurarUltimoPuntoCritico() {
    if (!isAdminAuthenticated) return;
    let record = null;
    try {
        record = safeJSONParse(localStorage.getItem(STORAGE_KEYS.critical));
    } catch (_) { }

    if (!record?.db) {
        toast("No hay punto crítico", "Aún no existe una copia previa de una acción crítica.", "warning");
        return;
    }

    const fecha = record.savedAt ? new Date(record.savedAt).toLocaleString() : "fecha desconocida";
    if (!confirm(`Se restaurará el último punto crítico (${fecha}).\nMotivo: ${record.reason || "N/A"}\n\n¿Continuar?`)) return;

    const restored = validarBackupImportado(record.db);
    if (!restored) {
        toast("Punto crítico dañado", "No fue posible validar la copia local.", "danger");
        return;
    }

    createCriticalBackup("estado previo a restaurar el punto crítico");
    db = restored;
    addSystemEvent("Restauración", `Se restauró el punto crítico: ${record.reason || "sin motivo"}.`, "warning", false);
    saveDB("restore-critical");
    refreshUI();
    toast("Punto crítico restaurado", "El estado anterior volvió a estar activo.", "success", 5000);
}

// ===================================================================
// 8. SONIDO Y COMANDOS DE RED CON REINTENTOS
// ===================================================================
function playBeep() {
    try {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.frequency.value = 800;
        osc.type = "sine";
        gain.gain.setValueAtTime(0.22, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.42);
        osc.start(audioCtx.currentTime);
        osc.stop(audioCtx.currentTime + 0.42);
    } catch (_) { }
}

async function requestDevice(ip, path = "/", { timeout = 3000, retries = 1 } = {}) {
    if (!ip) throw new Error("IP vacía");
    let lastError = null;

    for (let attempt = 0; attempt <= retries; attempt++) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeout);
        try {
            await fetch(`http://${ip}${path}`, {
                mode: "no-cors",
                cache: "no-store",
                signal: controller.signal
            });
            clearTimeout(timeoutId);
            return true;
        } catch (error) {
            clearTimeout(timeoutId);
            lastError = error;
            if (attempt < retries) {
                await new Promise(resolve => setTimeout(resolve, 220 + attempt * 180));
            }
        }
    }

    throw lastError || new Error("Sin respuesta");
}

function sendPowerCommand(dev, action, { notifyFailure = false, includeMonitor = true, retries = 1 } = {}) {
    if (!dev || !ensureOperationalOwner()) return;
    const path = action === "on" ? "/on" : "/off";

    requestDevice(dev.ip, path, { timeout: 3200, retries }).catch(() => {
        if (notifyFailure) toast("No se confirmó la orden", `${dev.name}: no respondió a ${action.toUpperCase()}.`, "warning");
    });

    if (includeMonitor && dev.monitorIp) {
        requestDevice(dev.monitorIp, path, { timeout: 3200, retries }).catch(() => {
            if (notifyFailure) toast("Monitor sin respuesta", `${dev.name}: el monitor vinculado no confirmó la orden.`, "warning");
        });
    }
}

// ===================================================================
// 9. CONTROL DE ACCESO
// ===================================================================
function poblarSelectLogin() {
    const select = document.getElementById("loginUserSelect");
    if (!select) return;
    const currentVal = select.value;
    select.innerHTML = `<option value="Administrador">Administrador</option>` + db.employees
        .map(emp => `<option value="${escapeHTML(emp.id)}">${escapeHTML(emp.name)}</option>`)
        .join("");
    if (currentVal && [...select.options].some(option => option.value === currentVal)) select.value = currentVal;
}

function realizarLogin() {
    const userSelect = document.getElementById("loginUserSelect");
    const pinField = document.getElementById("loginPinInput");
    const errorMsg = document.getElementById("loginError");
    if (!userSelect || !pinField || !errorMsg) return;

    const userId = userSelect.value;
    const pinInput = pinField.value.trim();
    let nombreValidado = null;
    let esAdmin = false;

    if (userId === "Administrador") {
        if (pinInput === CLAVE_ADMIN) {
            nombreValidado = "Administrador";
            esAdmin = true;
        }
    } else {
        const empleado = db.employees.find(e => e.id === userId);
        if (empleado && String(empleado.pin) === pinInput) nombreValidado = empleado.name;
    }

    if (!nombreValidado) {
        errorMsg.style.display = "block";
        pinField.select();
        return;
    }

    currentRole = nombreValidado;
    hadLogin = true;
    isAdminAuthenticated = esAdmin;
    errorMsg.style.display = "none";
    pinField.value = "";
    document.getElementById("loginOverlay").style.display = "none";
    document.getElementById("mainApp").style.display = "block";
    document.getElementById("currentUserNameDisplay").textContent = currentRole;
    document.getElementById("tabNav-admin").style.display = isAdminAuthenticated ? "inline-flex" : "none";

    switchTab("dashboard");
    render();
    updateCajaUI();
    if (isAdminAuthenticated) renderAdminTables();
    renderSystemHealth();
    setTimeout(checkForInterruptedSessionRecovery, 300);
}

function cerrarSesion() {
    document.getElementById("mainApp").style.display = "none";
    document.getElementById("loginOverlay").style.display = "flex";
    currentRole = null;
    isAdminAuthenticated = false;
    activeTab = "dashboard";
    renderSystemHealth();
}

function switchTab(tabId) {
    if (tabId === "admin" && !isAdminAuthenticated) return;
    activeTab = tabId;

    document.querySelectorAll(".tab-btn").forEach(button => button.classList.remove("active"));
    document.querySelectorAll(".tab-content").forEach(content => content.classList.remove("active"));

    document.getElementById(`tabNav-${tabId}`)?.classList.add("active");
    document.getElementById(`tab-${tabId}`)?.classList.add("active");

    if (tabId === "admin") {
        cargarPreciosUI();
        renderAdminTables();
        renderSystemHealth();
    }

    if (tabId === "caja") {
        updateCajaUI();
        poblarFiltroCajerosAdmin();
        renderHistoryTable();
    }
}

function poblarFiltroCajerosAdmin() {
    const userFilter = document.getElementById("filterHistoryUser");
    if (!userFilter) return;
    const currentSelected = userFilter.value;
    userFilter.innerHTML = `<option value="all">Todos los usuarios</option><option value="Administrador">Administrador</option>` + db.employees
        .map(emp => `<option value="${escapeHTML(emp.name)}">${escapeHTML(emp.name)}</option>`)
        .join("");
    userFilter.value = [...userFilter.options].some(option => option.value === currentSelected) ? currentSelected : "all";
    userFilter.disabled = false;
}

// ===================================================================
// 10. CÁLCULO DE TIEMPO, COBROS Y AUTO-APAGADO
// ===================================================================
// Tiempo real transcurrido (sin tope). Se usa para la tolerancia y el corte automático.
function getRawElapsedMs(dev) {
    if (!dev?.running || !dev.start) return 0;
    let currentEnd = Date.now();
    if (dev.forcedOff && dev.forcedOffAt) currentEnd = Number(dev.forcedOffAt);
    else if (dev.isOffline && dev.offlineSince) currentEnd = Number(dev.offlineSince);
    return Math.max(0, currentEnd - dev.start - (Number(dev.pausedTime) || 0));
}

// Tiempo que se muestra y se cobra: en una renta con límite el contador se detiene
// exactamente en el tiempo solicitado (nunca muestra de más).
function getElapsedMs(dev) {
    const raw = getRawElapsedMs(dev);
    if (dev?.limit && getSessionMode(dev) === "limited") return Math.min(raw, Number(dev.limit) * 60000);
    return raw;
}

function getBillableMs(dev) {
    const elapsed = getElapsedMs(dev);

    // Promo Todo el Día conserva su tarifa fija y su tiempo real.
    if (getSessionMode(dev) === "promo") return elapsed;

    // Mientras exista un límite, el importe se congela exactamente en el
    // tiempo solicitado. Toda la tolerancia es cortesía.
    if (dev.limit) {
        return Math.min(elapsed, Number(dev.limit) * 60000);
    }

    // Si el límite se quitó cuando la sesión ya estaba en tolerancia,
    // esos minutos que ya fueron cortesía no se reincorporan al cobro.
    const freeToleranceMs = Math.max(0, Number(dev.toleranceFreeMs) || 0);
    return Math.max(0, elapsed - freeToleranceMs);
}

function calcularCobroEfectivo(tipo, controles, msTranscurridos, esPromoTD, limit = null, controlLog = null) {
    if (esPromoTD) return PROMO_TD_PRICE; // tarifa fija también si la renta se pasó a PC

    // El límite solicitado controla avisos/corte, NO limita el cobro.
    // Siempre se cobra el tiempo realmente jugado hasta el cierre/corte físico.
    const mins = msTranscurridos / 60000;
    if (mins < 1) return 0.00;

    const s = { ...DEFAULT_SETTINGS, ...(db.settings || {}) };
    let total = 0;

    if (tipo === "PC") {
        total = (s.p60 / 60) * mins;
    } else {
        const horasEnteras = Math.floor(mins / 60);
        const minsRestantes = mins % 60;
        let cobroBase = horasEnteras * s.p60;

        if (minsRestantes > 0) {
            if (minsRestantes <= 15) cobroBase += (s.p15 / 15) * minsRestantes;
            else if (minsRestantes <= 30) cobroBase += s.p15 + (((s.p30 - s.p15) / 15) * (minsRestantes - 15));
            else if (minsRestantes <= 45) cobroBase += s.p30 + (((s.p45 - s.p30) / 15) * (minsRestantes - 30));
            else cobroBase += s.p45 + (((s.p60 - s.p45) / 15) * (minsRestantes - 45));
        }

        // Cada control extra se cobra por hora COMPLETADA desde que se agregó
        // (mínimo 1 hora si lleva 10+ min): 1:30 h = 1 cobro, 2:00 h = 2 cobros.
        // La tarifa de cada control sale de la tabla ext1/ext2/ext3 (diferencias).
        const tarifas = [Number(s.ext1) || 0, Number(s.ext2) || 0, Number(s.ext3) || 0];
        const nExtras = Math.min(3, Math.max(0, Number(controles) - 1));
        const log = Array.isArray(controlLog) ? controlLog : [];
        let cobroControlesExtra = 0;
        for (let i = 0; i < nExtras; i++) {
            const tarifaHora = Math.max(0, tarifas[i] - (i > 0 ? tarifas[i - 1] : 0));
            const minsConControl = Math.max(0, mins - ((Number(log[i]) || 0) / 60000));
            if (minsConControl >= 10) {
                cobroControlesExtra += tarifaHora * Math.max(1, Math.floor(minsConControl / 60));
            }
        }

        total = cobroBase + cobroControlesExtra;
    }

    return Math.max(5.00, total);
}

function getToleranceMinutes(limit) {
    return limit ? LIMIT_TOLERANCE_MINUTES : 0;
}

function pasarALibre(id) {
    if (!debounceAction(`free-${id}`)) return;
    const dev = db.devices.find(d => d.id === id);
    if (!dev || dev.courtesy) return; // un permiso conserva los minutos autorizados

    if (dev.limit) {
        const elapsed = getRawElapsedMs(dev);
        const requestedMs = Number(dev.limit) * 60000;
        const usedToleranceMs = Math.max(0, elapsed - requestedMs);

        // Si ya entró en tolerancia, ese tiempo permanece gratis incluso
        // después de convertir la sesión a Tiempo Libre.
        dev.toleranceFreeMs = (Number(dev.toleranceFreeMs) || 0) + usedToleranceMs;
    }

    touchOperationalState(dev, "session-unlimit");
    dev.sessionMode = "free";
    dev.esPromoTD = false;
    dev.limit = null;
    dev.blinkTriggered = false;
    dev.forcedOff = false;
    dev.forcedOffAt = null;
    rememberActiveSessionLock(dev);
    addSystemEvent("Sesión", `${dev.name} cambió explícitamente de tiempo limitado a TIEMPO LIBRE. La tolerancia ya consumida permanece sin costo.`, "info", false);
    saveDB("session-unlimit");
    render();
}

function manejarParpadeos(dev, mins) {
    if (getSessionMode(dev) === "promo" || !dev.limit || dev.isOffline) return;

    const tolerance = getToleranceMinutes(dev.limit);

    if (mins >= dev.limit && !dev.blinkTriggered) {
        dev.blinkTriggered = true;
        powerCycleSuppressUntil.set(dev.id, Date.now() + 4500);
        sendPowerCommand(dev, "off", { notifyFailure: false, retries: 1 });

        const blinkSessionId = dev.sessionId;
        setTimeout(() => {
            // Se busca la terminal vigente: db pudo reemplazarse por un dato de Firebase
            // y la sesión pudo cerrarse durante estos 3 s.
            const current = db.devices.find(d => d.id === dev.id);
            if (current && current.running && current.sessionId === blinkSessionId && !current.isOffline && !current.forcedOff) {
                sendPowerCommand(current, "on", { notifyFailure: false, retries: 1 });
            }
        }, 3000);

        playBeep();
        rememberDeviceStateLock(dev);
        addSystemEvent("Aviso de tiempo", `${dev.name} llegó al tiempo solicitado y ejecutó el aviso de parpadeo.`, "warning", false);
        saveDB("time-blink");
    }

    if (mins >= (dev.limit + tolerance)) {
        const acabaDeCortar = !dev.forcedOff;
        if (acabaDeCortar) {
            touchOperationalState(dev, "time-cutoff");
            dev.forcedOff = true;
            dev.forcedOffAt = Date.now();
            sendPowerCommand(dev, "off", { notifyFailure: true, retries: 1 });
            playBeep();
            rememberActiveSessionLock(dev);
            addSystemEvent("Auto-apagado", `${dev.name} agotó su tolerancia de ${tolerance} min y recibió orden de apagado.`, "warning", false);
        }
        // Si nadie la cobró, se cobra el tiempo solicitado y se libera sola. Sin cajero
        // en turno se corta la pantalla y el cobro espera al siguiente que entre.
        if (currentRole || dev.courtesy) cerrarSesionDispositivo(dev, { auto: true });
        else if (acabaDeCortar) saveDB("time-cutoff");
    }
}

function toggleSesion(id) {
    if (!debounceAction(`session-${id}`, 900)) return;
    const dev = db.devices.find(d => d.id === id);
    if (!dev) return;
    enforceOperationalState(dev);
    const opState = getOperationalState(dev);

    if (opState === "maintenance") {
        toast("Terminal en mantenimiento", "Termina o corrige el mantenimiento antes de iniciar una renta.", "warning");
        return;
    }

    if (opState === "available") {
        if (dev.isOffline) {
            toast("Terminal sin conexión", "No se puede iniciar una renta hasta recuperar comunicación.", "warning");
            return;
        }

        const minInput = document.getElementById(`input-time-${id}`)?.value;
        const parsedLimit = parseInt(minInput, 10);
        const promoSelected = Boolean(document.getElementById(`check-td-${id}`)?.checked);
        const controls = Number(document.getElementById(`select-ctrl-${id}`)?.value || 1);

        if (promoSelected && new Date().getHours() >= 20) {
            toast("Promo no disponible", "La Promo Todo el Día termina a las 8:00 PM; ya no se puede iniciar.", "warning", 5000);
            return;
        }

        transitionOperationalState(dev, "session", "session-start");
        dev.start = Date.now();
        dev.sessionId = makeSessionId(dev);
        dev.sessionMode = promoSelected ? "promo" : (Number.isFinite(parsedLimit) && parsedLimit > 0 ? "limited" : "free");
        dev.esPromoTD = dev.sessionMode === "promo";
        dev.limit = dev.sessionMode === "limited" ? parsedLimit : null;
        dev.controls = controls;
        dev.extraControlLog = Array(Math.max(0, controls - 1)).fill(0);
        dev.blinkTriggered = false;
        dev.forcedOff = false;
        dev.forcedOffAt = null;
        dev.toleranceFreeMs = 0;
        dev.pausedTime = 0;
        dev.offlineSince = null;
        dev.isOffline = false;
        rememberDeviceStateLock(dev);

        sendPowerCommand(dev, "on", { notifyFailure: true, retries: 1 });
        addSystemEvent("Sesión", `Se inició renta en ${dev.name} como ${sessionModeLabel(dev.sessionMode, dev.limit)} · sesión ${dev.sessionId}.`, "info", false);
        saveDB("session-start");
        render();
        return;
    }

    if (opState !== "session") return;
    cerrarSesionDispositivo(dev, { auto: false });
}

// Cobra y libera una terminal. Con auto=true lo dispara el sistema al agotarse la
// tolerancia; el monto siempre es el del tiempo solicitado (el contador ya está cortado).
function cerrarSesionDispositivo(dev, { auto = false } = {}) {
    if (!dev || getOperationalState(dev) !== "session") return;
    const cajero = currentRole || "Sistema";
    const ms = getRawElapsedMs(dev);
    const billableMs = getBillableMs(dev);
    const closingMode = getSessionMode(dev);
    const closingSessionId = dev.sessionId || null;
    const courtesy = normalizeCourtesy(dev.courtesy);
    const cobro = getSessionEstimate(dev);

    let tipoSesion = "Tiempo Libre";
    if (courtesy) tipoSesion = `Permiso · ${courtesy.who}`;
    else if (dev.stateReason === "closure-freeze") tipoSesion = "Cierre del local";
    else if (dev.forcedOff && closingMode === "promo") tipoSesion = "Corte 8:00 PM (Promo TD)";
    else if (auto) tipoSesion = "Auto-Cierre";
    else if (dev.forcedOff) tipoSesion = "Auto-Apagado";
    else if (closingMode === "promo") tipoSesion = "Promo TD";
    else if (closingMode === "limited") tipoSesion = "Corte Anticipado";

    const horaInicio = new Date(dev.start).toLocaleTimeString([], { timeStyle: "short" });
    const horaFin = new Date().toLocaleTimeString([], { timeStyle: "short" });
    db.history.push({
        timestamp: new Date().toISOString(),
        device: dev.name,
        deviceId: dev.id,
        cajero,
        durationMins: Math.ceil(ms / 60000),
        billableMins: courtesy ? 0 : Math.ceil(billableMs / 60000),
        toleranceFreeMins: courtesy ? 0 : Math.max(0, Math.ceil((ms - billableMs) / 60000)),
        ...(courtesy ? { permiso: courtesy } : {}),
        type: tipoSesion,
        sessionId: closingSessionId,
        sessionMode: closingMode,
        monto: cobro,
        startStr: horaInicio,
        endStr: horaFin
    });

    initShifts();
    if (!db.currentShift[cajero]) db.currentShift[cajero] = { efectivoEsperado: 0, sobrantes: 0, sesiones: 0 };
    db.currentShift[cajero].efectivoEsperado += cobro;
    if (!courtesy) db.currentShift[cajero].sesiones += 1;

    transitionOperationalState(dev, "available", auto ? "session-auto-close" : "session-close");
    rememberDeviceStateLock(dev);
    sendPowerCommand(dev, "off", { notifyFailure: true, retries: 1 });
    playBeep();
    addSystemEvent(courtesy ? "Permiso" : "Cobro", courtesy ? `${dev.name}: terminó el permiso de ${courtesy.who} (${Math.ceil(ms / 60000)} min, sin cobro).` : `${dev.name} fue ${auto ? "cobrada y liberada automáticamente" : "liberada"} por ${formatMoney(cobro)}.`, auto ? "warning" : "info", false);
    toast(courtesy ? "Permiso terminado" : (auto ? "Cierre automático" : "Sesión cobrada"), `${dev.name}: ${courtesy ? "sin cobro" : formatMoney(cobro)}`, auto ? "warning" : "success", 6000);
    saveDB("session-close");
    render();
    updateCajaUI();
}

// ===================================================================
// 11. TRANSFERENCIA DE SESIÓN
// ===================================================================
function abrirModalTransferencia(sourceId) {
    const origen = db.devices.find(d => d.id === sourceId);
    if (!origen || !origen.running) return;

    const selectDestino = document.getElementById("transferTargetSelect");
    if (!selectDestino) return;
    selectDestino.innerHTML = "";

    let equiposDisponibles = db.devices.filter(d => !d.running && !d.isUpdating && !d.isOffline && d.id !== sourceId);
    if (getSessionMode(origen) !== "promo") equiposDisponibles = equiposDisponibles.filter(d => d.type === origen.type);

    if (equiposDisponibles.length === 0) {
        const promo = getSessionMode(origen) === "promo";
        const sinRespuesta = db.devices.filter(d => !d.running && !d.isUpdating && d.isOffline && (promo || d.type === origen.type)).map(d => d.name);
        const motivo = sinRespuesta.length
            ? `Libres pero sin conexión: ${sinRespuesta.join(", ")}. Revisa su corriente y Wi-Fi.`
            : (promo ? "Todas las terminales están ocupadas o en mantenimiento." : `No hay otra ${origen.type} libre. Para cambiar entre PC y Xbox se requiere Promo Todo el Día.`);
        toast("No hay a dónde transferir", motivo, "warning", 7000);
        return;
    }

    selectDestino.innerHTML = equiposDisponibles
        .map(dev => `<option value="${escapeHTML(dev.id)}">${escapeHTML(dev.name)} · ${escapeHTML(dev.type)}</option>`)
        .join("");

    document.getElementById("transferSourceId").value = origen.id;
    document.getElementById("transferSourceLabel").textContent = `Moviendo: ${origen.name} · ${origen.type}`;
    document.getElementById("transferModalOverlay").style.display = "flex";
}

function cerrarModalTransferencia() {
    const overlay = document.getElementById("transferModalOverlay");
    if (overlay) overlay.style.display = "none";
}

function confirmarTransferencia() {
    if (!debounceAction("transfer-confirm", 1000)) return;
    const sourceId = document.getElementById("transferSourceId")?.value;
    const targetId = document.getElementById("transferTargetSelect")?.value;
    const origen = db.devices.find(d => d.id === sourceId);
    const destino = db.devices.find(d => d.id === targetId);

    if (!origen || !destino) return toast("Transferencia cancelada", "Una de las terminales ya no existe. Vuelve a intentar.", "warning");
    enforceOperationalState(origen);
    enforceOperationalState(destino);
    if (getOperationalState(origen) !== "session") return toast("Transferencia cancelada", "La terminal origen ya no tiene una renta activa.", "warning");
    if (getOperationalState(destino) !== "available" || destino.isOffline) return toast("Destino no disponible", "La terminal destino cambió de estado. Actualiza y vuelve a intentar.", "warning");

    if (origen.type !== destino.type && getSessionMode(origen) !== "promo") {
        toast("Transferencia bloqueada", "No se puede cambiar de plataforma sin Promo Todo el Día.", "danger");
        return;
    }

    if (origen.forcedOff) return toast("Transferencia bloqueada", "Esta renta ya terminó; solo falta cobrarla.", "warning");

    if (!confirm(`CONFIRMAR TRANSFERENCIA\n\n${origen.name}  →  ${destino.name}\nModo: ${sessionModeLabel(getSessionMode(origen), origen.limit)}\n\nEsto apagará ${origen.name} y encenderá ${destino.name}. ¿Continuar?`)) return;

    // Si el origen estaba sin conexión, su pausa se cierra aquí para no cobrarla.
    const pausaPendiente = origen.isOffline && origen.offlineSince ? Math.max(0, Date.now() - Number(origen.offlineSince)) : 0;
    const session = {
        start: origen.start || Date.now(),
        sessionId: origen.sessionId || makeSessionId(origen),
        sessionMode: getSessionMode(origen) || "free",
        limit: Number(origen.limit) || null,
        controls: Number(origen.controls) || 1,
        extraControlLog: Array.isArray(origen.extraControlLog) ? [...origen.extraControlLog] : [],
        pausedTime: (Number(origen.pausedTime) || 0) + pausaPendiente,
        courtesy: normalizeCourtesy(origen.courtesy),
        blinkTriggered: Boolean(origen.blinkTriggered),
        forcedOff: Boolean(origen.forcedOff),
        forcedOffAt: Number(origen.forcedOffAt) || null,
        toleranceFreeMs: Math.max(0, Number(origen.toleranceFreeMs) || 0)
    };

    transitionOperationalState(destino, "session", "session-transfer-in");
    destino.start = session.start;
    destino.sessionId = session.sessionId;
    destino.sessionMode = session.sessionMode;
    destino.limit = session.sessionMode === "limited" ? session.limit : null;
    destino.esPromoTD = session.sessionMode === "promo";
    destino.controls = session.controls;
    destino.extraControlLog = session.extraControlLog;
    destino.pausedTime = session.pausedTime;
    destino.blinkTriggered = session.blinkTriggered;
    destino.forcedOff = session.forcedOff;
    destino.forcedOffAt = session.forcedOffAt;
    destino.toleranceFreeMs = session.toleranceFreeMs;
    destino.offlineSince = null;
    destino.courtesy = session.courtesy;

    transitionOperationalState(origen, "available", "session-transfer-out");
    origen.offlineSince = null;
    rememberDeviceStateLock(origen);
    rememberDeviceStateLock(destino);

    sendPowerCommand(origen, "off", { notifyFailure: false, retries: 1 });
    sendPowerCommand(destino, "on", { notifyFailure: true, retries: 1 });

    cerrarModalTransferencia();
    playBeep();
    addSystemEvent("Transferencia", `Sesión ${session.sessionId} movida de ${origen.name} a ${destino.name}.`, "info", false);
    saveDB("session-transfer");
    render();
}

// ===================================================================
// 11B. CONTROLES EXTRA Y TIEMPO ADICIONAL (sesión en curso)
// ===================================================================
function agregarControlExtra(id) {
    if (!debounceAction(`add-control-${id}`, 700)) return;
    const dev = db.devices.find(d => d.id === id);
    if (!dev) return;
    enforceOperationalState(dev);

    if (getOperationalState(dev) !== "session") return toast("Sin renta activa", "Solo se pueden agregar controles durante una renta.", "warning");
    if (dev.type !== "Xbox") return toast("Solo Xbox", "Los controles extra aplican únicamente a consolas Xbox.", "warning");
    if (dev.forcedOff) return toast("Corte aplicado", "La terminal ya fue apagada por tiempo agotado.", "warning");

    const current = Math.min(MAX_CONTROLS, Math.max(1, Number(dev.controls) || 1));
    if (current >= MAX_CONTROLS) return toast("Límite de controles", `${dev.name} ya tiene ${MAX_CONTROLS} controles (máximo).`, "warning");

    touchOperationalState(dev, "controls-add");
    const log = Array.isArray(dev.extraControlLog) ? [...dev.extraControlLog] : [];
    while (log.length < current - 1) log.push(0);
    log.push(getBillableMs(dev));      // el cobro por hora cuenta desde este momento
    dev.extraControlLog = log;
    dev.controls = current + 1;
    rememberDeviceStateLock(dev);

    addSystemEvent("Controles", `${dev.name}: se agregó un control extra (${dev.controls}/${MAX_CONTROLS}).`, "info", false);
    saveDB("controls-add");
    render();
    toast("Control agregado", `${dev.name}: ${dev.controls} de ${MAX_CONTROLS} controles.`, "success");
}

function abrirModalAgregarTiempo(id) {
    const dev = db.devices.find(d => d.id === id);
    if (!dev || dev.courtesy) return;
    enforceOperationalState(dev);
    if (getOperationalState(dev) !== "session") return toast("Sin renta activa", "Solo se puede agregar tiempo durante una renta.", "warning");
    if (getSessionMode(dev) !== "limited") return toast("Esta renta no tiene límite", "Solo las rentas con tiempo solicitado pueden ampliarse.", "warning");
    if (dev.forcedOff) return toast("Corte aplicado", "La terminal ya fue apagada por tiempo agotado.", "warning");

    document.getElementById("addTimeDeviceId").value = dev.id;
    document.getElementById("addTimeDeviceLabel").textContent = `${dev.name} · límite actual: ${dev.limit} min`;
    document.getElementById("addTimeMinutes").value = "30";
    document.getElementById("addTimeModalOverlay").style.display = "flex";
}

function cerrarModalAgregarTiempo() {
    const overlay = document.getElementById("addTimeModalOverlay");
    if (overlay) overlay.style.display = "none";
}

function seleccionarMinutosExtra(mins) {
    const input = document.getElementById("addTimeMinutes");
    if (input) input.value = String(mins);
}

function confirmarAgregarTiempo() {
    if (!debounceAction("add-time-confirm", 800)) return;
    const id = document.getElementById("addTimeDeviceId")?.value;
    const mins = Number.parseInt(document.getElementById("addTimeMinutes")?.value || "", 10);
    const dev = db.devices.find(d => d.id === id);
    if (!dev) return;
    enforceOperationalState(dev);

    if (!Number.isFinite(mins) || mins < 1 || mins > 480) return toast("Minutos inválidos", "Escribe entre 1 y 480 minutos.", "warning");
    if (getOperationalState(dev) !== "session" || getSessionMode(dev) !== "limited") {
        cerrarModalAgregarTiempo();
        return toast("No se pudo agregar", "La renta cambió; ya no tiene un límite de tiempo.", "warning");
    }
    if (dev.forcedOff) {
        cerrarModalAgregarTiempo();
        return toast("Corte aplicado", "La terminal ya fue apagada por tiempo agotado.", "warning");
    }

    touchOperationalState(dev, "time-add");
    const previous = Number(dev.limit);
    // Si ya estaba en tolerancia, esos minutos fueron cortesía: el contador reanuda
    // exactamente donde se detuvo (en el límite anterior).
    const toleranciaUsadaMs = Math.max(0, getRawElapsedMs(dev) - previous * 60000);
    if (toleranciaUsadaMs > 0) dev.pausedTime = (Number(dev.pausedTime) || 0) + toleranciaUsadaMs;
    dev.limit = previous + mins;
    dev.blinkTriggered = false;      // volverá a avisar al llegar al nuevo límite
    rememberDeviceStateLock(dev);

    addSystemEvent("Tiempo adicional", `${dev.name}: +${mins} min (${previous} → ${dev.limit} min).`, "info", false);
    saveDB("time-add");
    cerrarModalAgregarTiempo();
    render();
    toast("Tiempo agregado", `${dev.name}: nuevo límite ${dev.limit} min.`, "success");
}

// ===================================================================
// 11C. PERMISOS SIN COBRO
// Solo el propietario los autoriza: con un código de un solo uso o encendiendo la
// consola desde su panel. Quedan en el historial con $0 y el nombre del empleado.
// ===================================================================
function startCourtesySession(dev, { id, minutes, who, via }) {
    const mins = Math.min(720, Math.max(1, Math.round(Number(minutes) || 0)));
    transitionOperationalState(dev, "session", "courtesy-start");
    dev.start = Date.now();
    dev.sessionId = makeSessionId(dev);
    dev.sessionMode = "limited";
    dev.limit = mins;
    dev.courtesy = normalizeCourtesy({ id, minutes: mins, who, via });
    dev.offlineSince = null;
    dev.isOffline = false;
    rememberDeviceStateLock(dev);
    sendPowerCommand(dev, "on", { notifyFailure: true, retries: 1 });
    addSystemEvent("Permiso", `${dev.name}: ${dev.courtesy.who} la usa ${mins} min sin cobro (${via === "codigo" ? "código" : "autorizado desde el panel"}).`, "info", false);
    saveDB("courtesy-start");
    render();
    toast("Permiso activado", `${dev.name}: ${mins} min sin cobro para ${dev.courtesy.who}.`, "success", 6000);
}

function courtesyBlockReason(dev) {
    if (!dev) return "La terminal ya no existe.";
    if (getOperationalState(dev) === "session") return `${dev.name} está en uso.`;
    if (getOperationalState(dev) === "maintenance") return `${dev.name} está en mantenimiento.`;
    if (dev.isOffline) return `${dev.name} no responde.`;
    return "";
}

function abrirModalPermiso(id) {
    const dev = db.devices.find(d => d.id === id);
    const reason = courtesyBlockReason(dev);
    if (reason) return toast("No se puede usar", reason, "warning");
    document.getElementById("permitDeviceId").value = id;
    document.getElementById("permitDeviceLabel").textContent = dev.name;
    document.getElementById("permitError").textContent = "";
    const input = document.getElementById("permitCode");
    input.value = "";
    document.getElementById("permitModalOverlay").style.display = "flex";
    input.focus();
}

function cerrarModalPermiso() {
    document.getElementById("permitModalOverlay").style.display = "none";
}

async function confirmarPermiso() {
    if (!debounceAction("permit-confirm", 900)) return;
    const errorEl = document.getElementById("permitError");
    const btn = document.getElementById("permitConfirmBtn");
    const fail = text => { errorEl.textContent = text; };
    const id = document.getElementById("permitDeviceId").value;
    const code = document.getElementById("permitCode").value.replace(/\D/g, "");
    if (code.length !== 6) return fail("Escribe los 6 números del código.");
    if (!database || !cloudConnected) return fail("Sin Internet no se puede comprobar el código.");
    const reason = courtesyBlockReason(db.devices.find(d => d.id === id));
    if (reason) return fail(reason);

    permitAttempts = permitAttempts.filter(t => Date.now() - t < 5 * 60000);
    if (permitAttempts.length >= 5) return fail("Demasiados intentos. Espera 5 minutos.");

    btn.disabled = true;
    fail("");
    try {
        const cajero = currentRole || "Sistema";
        const serverTime = Date.now() + serverTimeOffsetMs;
        const tx = await database.ref(`${PERMITS_PATH}/${code}`).transaction(current => {
            if (!current) return current;
            if (current.usedAt || serverTime > Number(current.expiresAt)) return;
            return { ...current, usedAt: serverTime, usedBy: cajero, deviceId: id };
        }, undefined, false);
        const permit = tx.snapshot?.val();
        if (!tx.committed || !permit) {
            permitAttempts.push(Date.now());
            return fail(!permit ? "Ese código no existe." : (permit.usedAt ? "Ese código ya se usó." : "Ese código ya venció."));
        }
        const dev = db.devices.find(d => d.id === id);
        const blocked = courtesyBlockReason(dev);
        if (blocked) {
            // La terminal cambió mientras se comprobaba: el código se devuelve.
            await database.ref(`${PERMITS_PATH}/${code}`).update({ usedAt: null, usedBy: null, deviceId: null });
            return fail(`${blocked} El código sigue sirviendo.`);
        }
        cerrarModalPermiso();
        startCourtesySession(dev, { id: `codigo-${code}-${permit.createdAt}`, minutes: permit.minutes, who: permit.who, via: "codigo" });
    } catch (error) {
        console.warn("No se pudo comprobar el código:", error);
        fail("No se pudo comprobar el código. Intenta de nuevo.");
    } finally {
        btn.disabled = false;
    }
}

// Órdenes del propietario. Cada una se reclama con una transacción para que se
// ejecute una sola vez, y caduca a los 90 s para no encender nada a destiempo.
async function handleOwnerCommand(id, command) {
    if (!command || command.status || handledCommands.has(id)) return;
    if (!ownsInstanceLock || !initialCloudSnapshotResolved) {
        setTimeout(() => database.ref(`${COMMANDS_PATH}/${id}`).once("value").then(s => handleOwnerCommand(id, s.val())).catch(() => {}), 2000);
        return;
    }
    handledCommands.add(id);
    const ref = database.ref(`${COMMANDS_PATH}/${id}`);
    try {
        const age = Date.now() + serverTimeOffsetMs - Number(command.createdAt);
        if (!(age < COMMAND_TTL_MS)) return await ref.update({ status: "error", message: "La orden caducó antes de llegar al local." });
        const tx = await ref.transaction(current => {
            if (!current) return current;
            if (current.status) return;
            return { ...current, status: "running" };
        }, undefined, false);
        if (!tx.committed || !tx.snapshot?.val()) return;

        const dev = db.devices.find(d => String(d.id) === String(command.deviceId));
        let error = "";
        if (command.type === "grant") {
            error = courtesyBlockReason(dev);
            if (!error) startCourtesySession(dev, { id: `panel-${id}`, minutes: command.minutes, who: command.who, via: "panel" });
        } else if (command.type === "end") {
            if (!dev?.courtesy) error = "Esa terminal ya no tiene un permiso activo.";
            else cerrarSesionDispositivo(dev);
        } else error = "Orden no reconocida. Actualiza el sistema de la Caja.";
        await ref.update(error ? { status: "error", message: error } : { status: "done" });
    } catch (error) {
        console.warn("Orden del propietario no completada:", error);
    }
}

// ===================================================================
// 12. MÓDULO DE ACTUALIZACIONES / MANTENIMIENTO
// ===================================================================
function iniciarActualizacion(id) {
    if (!debounceAction(`update-${id}`, 900)) return;
    const dev = db.devices.find(d => d.id === id);
    if (!dev) return;
    enforceOperationalState(dev);
    if (getOperationalState(dev) !== "available") {
        toast("Mantenimiento bloqueado", `${dev.name} no está disponible. Estado actual: ${getOperationalState(dev)}.`, "warning");
        return;
    }
    if (dev.isOffline) return toast("Terminal sin conexión", "No se puede iniciar mantenimiento mientras está offline.", "warning");

    if (!confirm(`PONER EN MANTENIMIENTO\n\nTerminal: ${dev.name}\nDuración inicial: ${MAINTENANCE_MINUTES} minutos\n\nVerifica físicamente que NO haya clientes jugando en esta terminal.\n\n¿Iniciar mantenimiento?`)) return;

    transitionOperationalState(dev, "maintenance", "maintenance-start");
    dev.maintenanceId = makeMaintenanceId(dev);
    dev.updateMode = "main";
    dev.updateStart = Date.now();
    dev.updateLimitMins = MAINTENANCE_MINUTES;
    rememberDeviceStateLock(dev);
    sendPowerCommand(dev, "on", { notifyFailure: true, retries: 1 });
    addSystemEvent("Mantenimiento", `Mantenimiento ${dev.maintenanceId} iniciado en ${dev.name} por ${MAINTENANCE_MINUTES} min.`, "info", false);
    saveDB("update-start");
    render();
}

function verificarProgreso(id) {
    if (!debounceAction(`check-${id}`)) return;
    const dev = db.devices.find(d => d.id === id);
    if (!dev) return;
    enforceOperationalState(dev);
    if (getOperationalState(dev) !== "maintenance") return toast("Estado cambiado", "La terminal ya no está en mantenimiento.", "warning");
    touchOperationalState(dev, "maintenance-check");
    dev.updateMode = "check";
    dev.updateStart = Date.now();
    dev.updateLimitMins = MAINTENANCE_CHECK_MINUTES;
    rememberDeviceStateLock(dev);
    sendPowerCommand(dev, "on", { notifyFailure: true, retries: 1 });
    addSystemEvent("Mantenimiento", `Verificación de ${MAINTENANCE_CHECK_MINUTES} min iniciada en ${dev.name}: pantalla encendida.`, "info", false);
    saveDB("update-check");
    render();
}

function finalizarActualizacion(id) {
    if (!debounceAction(`finish-update-${id}`)) return;
    const dev = db.devices.find(d => d.id === id);
    if (!dev) return;
    enforceOperationalState(dev);
    if (getOperationalState(dev) !== "maintenance") return;
    transitionOperationalState(dev, "available", "maintenance-finish");
    rememberDeviceStateLock(dev);
    sendPowerCommand(dev, "off", { notifyFailure: true, retries: 1 });
    addSystemEvent("Mantenimiento", `${dev.name} quedó liberada tras mantenimiento.`, "info", false);
    saveDB("update-finish");
    render();
}

function corregirEstadoDispositivo(id) {
    if (!isAdminAuthenticated) {
        toast("Solo administrador", "La corrección manual de estado requiere acceso de administrador.", "warning");
        return;
    }
    const dev = db.devices.find(d => d.id === id);
    if (!dev) return;
    enforceOperationalState(dev);

    const current = getOperationalState(dev);
    const choice = prompt(
        `CORREGIR ESTADO · ${dev.name}\n\nEstado registrado: ${current.toUpperCase()}\n\n` +
        `1 = DISPONIBLE\n2 = RENTA TIEMPO LIBRE\n3 = RENTA CON LÍMITE\n4 = PROMO TODO EL DÍA\n\n` +
        `Esta corrección NO envía órdenes de encendido/apagado.\nEscribe 1, 2, 3 o 4:`
    );
    if (!choice || !["1", "2", "3", "4"].includes(choice.trim())) return;

    const selected = choice.trim();
    let elapsedMins = 0;
    let limit = null;
    if (["2", "3", "4"].includes(selected)) {
        const suggested = dev.updateStart ? Math.max(0, Math.round((Date.now() - Number(dev.updateStart)) / 60000)) : 0;
        const value = prompt(`¿Cuántos minutos lleva realmente la renta?\nUsa 0 para comenzar a contar desde ahora.`, String(suggested));
        if (value === null) return;
        elapsedMins = Math.max(0, Number.parseInt(value, 10) || 0);
    }
    if (selected === "3") {
        const value = prompt("¿Cuál es el límite total solicitado en minutos?", "60");
        if (value === null) return;
        limit = Math.max(1, Number.parseInt(value, 10) || 60);
    }

    if (!confirm(`¿Aplicar esta corrección a ${dev.name}?\n\nNO se enviará ninguna señal eléctrica.`)) return;

    if (selected === "1") {
        transitionOperationalState(dev, "available", "manual-state-correction");
    } else {
        transitionOperationalState(dev, "session", "manual-state-correction");
        dev.start = Date.now() - (elapsedMins * 60000);
        dev.sessionId = makeSessionId(dev);
        dev.sessionMode = selected === "4" ? "promo" : (selected === "3" ? "limited" : "free");
        dev.esPromoTD = dev.sessionMode === "promo";
        dev.limit = dev.sessionMode === "limited" ? limit : null;
        dev.controls = 1;
        dev.blinkTriggered = false;
        dev.forcedOff = false;
        dev.forcedOffAt = null;
        dev.toleranceFreeMs = 0;
        dev.pausedTime = 0;
    }

    rememberDeviceStateLock(dev);
    addSystemEvent("Corrección manual", `${dev.name} fue corregida a ${getOperationalState(dev)}${getOperationalState(dev) === "session" ? ` / ${sessionModeLabel(getSessionMode(dev), dev.limit)}` : ""}. Sin señal eléctrica.`, "warning", false);
    saveDB("state-correction");
    render();
    renderAdminTables();
    toast("Estado corregido", `${dev.name}: ${getOperationalState(dev)}.`, "success", 5000);
}

// ===================================================================
// 13. ARQUEO DE CAJA
// ===================================================================
function updateCajaUI() {
    if (!db.currentShift) return;
    initShifts();

    let globalEfectivo = 0;
    let globalSobrantes = 0;
    let globalSesiones = 0;

    Object.values(db.currentShift).forEach(shift => {
        globalEfectivo += Number(shift?.efectivoEsperado) || 0;
        globalSobrantes += Number(shift?.sobrantes) || 0;
        globalSesiones += Number(shift?.sesiones) || 0;
    });

    const title = document.getElementById("cajaTitle");
    const efectivo = document.getElementById("cajaEfectivoEsperado");
    const sobrantes = document.getElementById("cajaSobrantes");
    const sesiones = document.getElementById("cajaSesionesTurno");
    if (title) title.textContent = "Corte de caja · Turno global";
    if (efectivo) efectivo.textContent = formatMoney(globalEfectivo);
    if (sobrantes) sobrantes.textContent = formatMoney(globalSobrantes);
    if (sesiones) sesiones.textContent = String(globalSesiones);
}

function registrarSobrante() {
    if (!currentRole) return;
    const montoField = document.getElementById("sobranteMonto");
    const notaField = document.getElementById("sobranteNota");
    const monto = Number.parseFloat(montoField?.value || "");
    if (!Number.isFinite(monto) || monto <= 0) {
        toast("Monto inválido", "Ingresa una cantidad mayor a cero.", "warning");
        return;
    }

    initShifts();
    if (!db.currentShift[currentRole]) db.currentShift[currentRole] = { efectivoEsperado: 0, sobrantes: 0, sesiones: 0 };
    db.currentShift[currentRole].sobrantes += monto;
    const nota = (notaField?.value || "N/A").trim() || "N/A";

    db.history.push({
        timestamp: new Date().toISOString(),
        device: "Caja",
        cajero: currentRole,
        durationMins: 0,
        type: `Sobrante (${nota})`,
        monto
    });

    if (montoField) montoField.value = "";
    if (notaField) notaField.value = "";
    addSystemEvent("Caja", `Ajuste registrado por ${formatMoney(monto)}.`, "info", false);
    saveDB("cash-adjustment");
    updateCajaUI();
    renderHistoryTable();
    toast("Ajuste registrado", formatMoney(monto));
}

function terminarTurno() {
    if (!currentRole || !db.currentShift) return;
    const runningCount = db.devices.filter(d => d.running).length;
    const warning = runningCount > 0 ? `\n\nHay ${runningCount} sesión(es) activa(s). Las sesiones NO se cerrarán, pero el conteo de caja sí se reiniciará.` : "";

    if (!confirm(`¿Terminar el turno global?\nEl conteo de TODOS los cajeros se reiniciará a $0.00.${warning}`)) return;

    createCriticalBackup("antes de terminar el turno global");
    addSystemEvent("Cierre de turno", `Turno global cerrado por ${currentRole}.`, "warning", false);

    Object.keys(db.currentShift).forEach(key => {
        db.currentShift[key] = { efectivoEsperado: 0, sobrantes: 0, sesiones: 0 };
    });

    saveDB("shift-close");
    updateCajaUI();
    cerrarSesion();
}

// ===================================================================
// 14. ADMINISTRACIÓN CRUD
// ===================================================================
function guardarDispositivo() {
    if (!isAdminAuthenticated) return;
    const id = document.getElementById("editDevId")?.value || "";
    const name = document.getElementById("devName")?.value.trim() || "";
    const ip = document.getElementById("devIP")?.value.trim() || "";
    const monitorIp = document.getElementById("devMonitorIP")?.value.trim() || "";
    const type = document.getElementById("devType")?.value === "PC" ? "PC" : "Xbox";

    if (!name || !ip) {
        toast("Faltan datos", "El nombre y la IP principal son obligatorios.", "warning");
        return;
    }
    if (!isValidHost(ip) || (monitorIp && !isValidHost(monitorIp))) {
        toast("Dirección de red inválida", "Usa una IPv4 o nombre de host válido.", "warning");
        return;
    }
    if (db.devices.some(d => d.ip === ip && d.id !== id)) {
        toast("IP duplicada", "Esa IP principal ya está asignada a otra terminal.", "warning");
        return;
    }

    if (id) {
        const dev = db.devices.find(d => d.id === id);
        if (!dev) return;
        dev.name = name;
        dev.ip = ip;
        dev.monitorIp = monitorIp;
        dev.type = type;
        addSystemEvent("Administración", `Terminal ${name} actualizada.`, "info", false);
    } else {
        db.devices.push({
            id: `dev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name,
            ip,
            monitorIp,
            type,
            running: false,
            start: null,
            limit: null,
            esPromoTD: false,
            sessionMode: null,
            sessionId: null,
            operationalState: "available",
            stateRevision: 1,
            stateEventId: `state-new-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            statePrevEventId: null,
            stateChangedAt: Date.now(),
            stateChangedBy: currentRole || "Administrador",
            stateReason: "device-created",
            maintenanceId: null,
            controls: 1,
            isUpdating: false,
            updateLimitMins: 0,
            blinkTriggered: false,
            forcedOff: false,
            forcedOffAt: null,
            pausedTime: 0,
            offlineSince: null,
            isOffline: false
        });
        addSystemEvent("Administración", `Terminal ${name} agregada.`, "info", false);
    }

    const savedDev = id ? db.devices.find(d => d.id === id) : db.devices[db.devices.length - 1];
    if (savedDev) rememberDeviceStateLock(savedDev);
    cancelarEdicionDev();
    saveDB("device-save");
    renderAdminTables();
    render();
}

function editarDispositivo(id) {
    if (!isAdminAuthenticated) return;
    const dev = db.devices.find(d => d.id === id);
    if (!dev) return;
    document.getElementById("editDevId").value = dev.id;
    document.getElementById("devName").value = dev.name;
    document.getElementById("devIP").value = dev.ip;
    document.getElementById("devMonitorIP").value = dev.monitorIp || "";
    document.getElementById("devType").value = dev.type;
    document.getElementById("btnSaveDev").textContent = "Guardar cambios";
    document.getElementById("btnCancelDev").style.display = "inline-flex";
}

function cancelarEdicionDev() {
    const ids = ["editDevId", "devName", "devIP", "devMonitorIP"];
    ids.forEach(id => { const el = document.getElementById(id); if (el) el.value = ""; });
    const btn = document.getElementById("btnSaveDev");
    const cancel = document.getElementById("btnCancelDev");
    if (btn) btn.textContent = "Agregar terminal";
    if (cancel) cancel.style.display = "none";
}

function eliminarDispositivo(id) {
    if (!isAdminAuthenticated) return;
    const dev = db.devices.find(d => d.id === id);
    if (!dev) return;
    if (dev.running || dev.isUpdating) {
        toast("Terminal ocupada", "Libera la sesión o termina el mantenimiento antes de eliminarla.", "warning");
        return;
    }
    if (!confirm(`¿Eliminar permanentemente ${dev.name}?`)) return;
    createCriticalBackup(`antes de eliminar la terminal ${dev.name}`);
    db.devices = db.devices.filter(d => d.id !== id);
    forgetDeviceStateLock(id);
    addSystemEvent("Administración", `Terminal ${dev.name} eliminada.`, "warning", false);
    saveDB("device-delete");
    renderAdminTables();
    render();
}

function guardarEmpleado() {
    if (!isAdminAuthenticated) return;
    const id = document.getElementById("editEmpId")?.value || "";
    const name = document.getElementById("empName")?.value.trim() || "";
    const pin = document.getElementById("empPin")?.value.trim() || "";

    if (!name || !pin) {
        toast("Faltan datos", "El nombre y el PIN son obligatorios.", "warning");
        return;
    }
    if (!/^\d{4,12}$/.test(pin)) {
        toast("PIN inválido", "Usa entre 4 y 12 dígitos.", "warning");
        return;
    }
    if (db.employees.some(e => e.name.toLowerCase() === name.toLowerCase() && e.id !== id)) {
        toast("Empleado duplicado", "Ya existe un usuario con ese nombre.", "warning");
        return;
    }

    if (id) {
        const emp = db.employees.find(e => e.id === id);
        if (!emp) return;
        const oldName = emp.name;
        emp.name = name;
        emp.pin = pin;
        if (oldName !== name && db.currentShift[oldName]) {
            db.currentShift[name] = db.currentShift[oldName];
            delete db.currentShift[oldName];
        }
        addSystemEvent("Administración", `Usuario ${name} actualizado.`, "info", false);
    } else {
        db.employees.push({ id: `emp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name, pin });
        db.currentShift[name] = { efectivoEsperado: 0, sobrantes: 0, sesiones: 0 };
        addSystemEvent("Administración", `Usuario ${name} agregado.`, "info", false);
    }

    cancelarEdicionEmp();
    saveDB("employee-save");
    poblarSelectLogin();
    renderAdminTables();
}

function editarEmpleado(id) {
    if (!isAdminAuthenticated) return;
    const emp = db.employees.find(e => e.id === id);
    if (!emp) return;
    document.getElementById("editEmpId").value = emp.id;
    document.getElementById("empName").value = emp.name;
    document.getElementById("empPin").value = emp.pin;
    document.getElementById("btnSaveEmp").textContent = "Guardar cambios";
    document.getElementById("btnCancelEmp").style.display = "inline-flex";
}

function cancelarEdicionEmp() {
    ["editEmpId", "empName", "empPin"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = "";
    });
    const btn = document.getElementById("btnSaveEmp");
    const cancel = document.getElementById("btnCancelEmp");
    if (btn) btn.textContent = "Agregar empleado";
    if (cancel) cancel.style.display = "none";
}

function eliminarEmpleado(id) {
    if (!isAdminAuthenticated) return;
    const emp = db.employees.find(e => e.id === id);
    if (!emp) return;
    if (!confirm(`¿Dar de baja a ${emp.name}?\nSu historial de movimientos se conservará.`)) return;

    createCriticalBackup(`antes de dar de baja a ${emp.name}`);
    db.employees = db.employees.filter(e => e.id !== id);
    // El currentShift se conserva hasta terminar el turno para no perder efectivo ya registrado.
    addSystemEvent("Administración", `Usuario ${emp.name} dado de baja.`, "warning", false);
    saveDB("employee-delete");
    poblarSelectLogin();
    renderAdminTables();
}

function guardarPrecios() {
    if (!isAdminAuthenticated) return;
    const readPrice = (id, fallback) => {
        const n = Number.parseFloat(document.getElementById(id)?.value || "");
        return Number.isFinite(n) && n >= 0 ? n : fallback;
    };

    db.settings = {
        p15: readPrice("cfg-p15", DEFAULT_SETTINGS.p15),
        p30: readPrice("cfg-p30", DEFAULT_SETTINGS.p30),
        p45: readPrice("cfg-p45", DEFAULT_SETTINGS.p45),
        p60: readPrice("cfg-p60", DEFAULT_SETTINGS.p60),
        ext1: readPrice("cfg-ext1", DEFAULT_SETTINGS.ext1),
        ext2: readPrice("cfg-ext2", DEFAULT_SETTINGS.ext2),
        ext3: readPrice("cfg-ext3", DEFAULT_SETTINGS.ext3)
    };

    addSystemEvent("Administración", "Tarifas actualizadas.", "info", false);
    saveDB("prices-save");
    toast("Precios actualizados", pendingSnapshot && !cloudConnected ? "Guardados localmente; se sincronizarán al volver la nube." : "Los cambios quedaron guardados.");
}

function cargarPreciosUI() {
    const s = { ...DEFAULT_SETTINGS, ...(db.settings || {}) };
    Object.entries({
        "cfg-p15": s.p15,
        "cfg-p30": s.p30,
        "cfg-p45": s.p45,
        "cfg-p60": s.p60,
        "cfg-ext1": s.ext1,
        "cfg-ext2": s.ext2,
        "cfg-ext3": s.ext3
    }).forEach(([id, value]) => {
        const el = document.getElementById(id);
        if (el) el.value = value;
    });
}

// ===================================================================
// 15. RENDERIZADO DE ADMINISTRACIÓN E HISTORIAL
// ===================================================================
function renderAdminTables() {
    if (!isAdminAuthenticated) return;

    const devTbody = document.getElementById("adminDevicesTableBody");
    if (devTbody) {
        devTbody.innerHTML = db.devices.length ? db.devices.map(d => `
            <tr>
                <td><strong>${escapeHTML(d.name)}</strong></td>
                <td><span class="badge ${d.type === "PC" ? "badge-pc" : "badge-xbox"}">${escapeHTML(d.type)}</span></td>
                <td>
                    <span class="ip-label">${escapeHTML(d.ip)}</span>
                    ${d.monitorIp ? `<br><span class="ip-label">Monitor: ${escapeHTML(d.monitorIp)}</span>` : ""}
                </td>
                <td class="action-cell">
                    <button class="btn btn-secondary" onclick="editarDispositivo('${escapeHTML(d.id)}')">Editar</button>
                    <button class="btn btn-warning" onclick="corregirEstadoDispositivo('${escapeHTML(d.id)}')">Corregir estado</button>
                    <button class="btn btn-danger" onclick="eliminarDispositivo('${escapeHTML(d.id)}')">Eliminar</button>
                </td>
            </tr>
        `).join("") : `<tr><td colspan="4">No hay terminales registradas.</td></tr>`;
    }

    const empTbody = document.getElementById("adminEmployeesTableBody");
    if (empTbody) {
        empTbody.innerHTML = db.employees.length ? db.employees.map(e => `
            <tr>
                <td><strong>${escapeHTML(e.name)}</strong></td>
                <td><span class="ip-label">${"•".repeat(Math.max(4, Math.min(8, String(e.pin).length)))}</span></td>
                <td class="action-cell">
                    <button class="btn btn-secondary" onclick="editarEmpleado('${escapeHTML(e.id)}')">Editar</button>
                    <button class="btn btn-danger" onclick="eliminarEmpleado('${escapeHTML(e.id)}')">Dar de baja</button>
                </td>
            </tr>
        `).join("") : `<tr><td colspan="3">No hay empleados registrados.</td></tr>`;
    }
}

function renderHistoryTable() {
    const range = document.getElementById("filterHistoryRange")?.value || "all";
    const dateInput = document.getElementById("filterHistoryDate");
    const userFilter = document.getElementById("filterHistoryUser")?.value || "all";
    const tbody = document.getElementById("historyTableBody");
    if (!tbody) return;

    let filtrados = [...(db.history || [])];
    const ahora = new Date();

    if (!isAdminAuthenticated) {
        filtrados = filtrados.filter(h => new Date(h.timestamp) >= new Date(ahora.getTime() - 7 * 24 * 60 * 60 * 1000));
    }

    if (range === "exact" && dateInput) {
        dateInput.style.display = "inline-block";
    } else if (dateInput) {
        dateInput.style.display = "none";
        dateInput.value = "";
    }

    if (range === "day") {
        filtrados = filtrados.filter(h => new Date(h.timestamp).toDateString() === ahora.toDateString());
    } else if (range === "week") {
        // Semana natural: de lunes 00:00 a domingo 23:59:59.
        const inicioSemana = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() - ((ahora.getDay() + 6) % 7));
        const finSemana = new Date(inicioSemana.getFullYear(), inicioSemana.getMonth(), inicioSemana.getDate() + 7);
        filtrados = filtrados.filter(h => {
            const fecha = new Date(h.timestamp);
            return fecha >= inicioSemana && fecha < finSemana;
        });
    } else if (range === "month") {
        filtrados = filtrados.filter(h => {
            const d = new Date(h.timestamp);
            return d.getMonth() === ahora.getMonth() && d.getFullYear() === ahora.getFullYear();
        });
    } else if (range === "exact" && dateInput?.value) {
        filtrados = filtrados.filter(h => {
            const hDate = new Date(h.timestamp);
            const localYMD = `${hDate.getFullYear()}-${String(hDate.getMonth() + 1).padStart(2, "0")}-${String(hDate.getDate()).padStart(2, "0")}`;
            return localYMD === dateInput.value;
        });
    }

    if (userFilter !== "all") filtrados = filtrados.filter(h => h.cajero === userFilter);
    filtrados.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    let inTot = 0;
    let sobTot = 0;

    if (filtrados.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:28px;">No hay movimientos para este filtro.</td></tr>`;
    } else {
        tbody.innerHTML = filtrados.map(h => {
            const montoNum = Number.parseFloat(h.monto) || 0;
            const type = String(h.type || "Movimiento");
            if (type.includes("Sobrante")) sobTot += montoNum;
            else inTot += montoNum;
            const horarioString = h.startStr ? `${h.startStr} a ${h.endStr || "—"}` : "—";
            const statusClass = type.includes("Sobrante") ? "status-update" : (type.toLowerCase().includes("sistema") ? "status-system" : "status-active");

            return `<tr>
                <td>${escapeHTML(new Date(h.timestamp).toLocaleDateString())}</td>
                <td>${escapeHTML(h.device || "—")}</td>
                <td>${escapeHTML(h.cajero || "—")}</td>
                <td>${escapeHTML(horarioString)}${h.durationMins ? `<br><small>${escapeHTML(h.durationMins)} min</small>` : ""}</td>
                <td><span class="status-badge ${statusClass}">${escapeHTML(type)}</span></td>
                <td><strong>${formatMoney(montoNum)}</strong></td>
            </tr>`;
        }).join("");
    }

    const ingresosEl = document.getElementById("adminTotalIngresos");
    const sobrantesEl = document.getElementById("adminTotalSobrantes");
    if (ingresosEl) ingresosEl.textContent = formatMoney(inTot);
    if (sobrantesEl) sobrantesEl.textContent = formatMoney(sobTot);
}

function renderSystemEvents() {
    const container = document.getElementById("systemEventsList");
    if (!container || !isAdminAuthenticated) return;
    const events = [...(db.systemEvents || [])].slice(-8).reverse();
    if (!events.length) {
        container.innerHTML = `<div class="event-item"><time>—</time><span class="event-type">Sistema</span><span class="event-message">Sin eventos de protección registrados.</span></div>`;
        return;
    }

    container.innerHTML = events.map(event => `
        <div class="event-item ${escapeHTML(event.severity || "info")}">
            <time>${escapeHTML(new Date(event.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))}</time>
            <span class="event-type">${escapeHTML(event.type || "Sistema")}</span>
            <span class="event-message">${escapeHTML(event.message || "")}</span>
        </div>
    `).join("");
}

// ===================================================================
// 16. RENDERIZADO DEL DASHBOARD
// ===================================================================

function togglePromoInput(id) {
    const promo = document.getElementById(`check-td-${id}`);
    const time = document.getElementById(`input-time-${id}`);
    if (!promo || !time) return;
    if (promo.checked) {
        time.value = "";
        time.disabled = true;
        time.placeholder = "Promo TD · sin límite por minutos";
    } else {
        time.disabled = false;
        time.placeholder = "Minutos · vacío = libre";
    }
}

function getDeviceStatus(dev) {
    const state = getOperationalState(dev);
    if (state === "session") {
        const phase = getSessionView(dev).phase;
        if (phase === "paused") return { text: "En pausa", cls: "offline" };
        if (phase === "over" && !dev.forcedOff && getRawElapsedMs(dev) > LONG_SESSION_MS) return { text: "Revisar", cls: "time-up" };
        if (phase === "over" && dev.stateReason === "closure-freeze") return { text: "Falta cobrar", cls: "time-up" };
        if (phase === "ok" && dev.courtesy) return { text: "Permiso", cls: "active" };
        if (phase === "over") return { text: "Tiempo agotado", cls: "time-up" };
        if (phase === "tolerance") return { text: "Tolerancia", cls: "time-up" };
        if (phase === "warn") return { text: "Por terminar", cls: "warn" };
        return { text: "En uso", cls: "active" };
    }
    if (dev.isOffline) return { text: "Sin conexión", cls: "offline" };
    if (state === "maintenance") return { text: dev.updateMode === "idle_wait" ? "Por revisar" : "Mantenimiento", cls: "updating" };
    return { text: "Disponible", cls: "available" };
}

function getRequestedTimeLabel(dev) {
    if (getOperationalState(dev) !== "session") return getOperationalState(dev) === "maintenance" ? "Mantenimiento" : "Sin sesión";
    if (getSessionMode(dev) === "promo") return "Promo Todo el Día";
    if (dev.limit) return dev.limit >= 60 ? `${(dev.limit / 60).toFixed(1).replace(".0", "")} h solicitadas` : `${dev.limit} min solicitados`;
    return "Tiempo libre";
}

// Total cobrado hoy por terminal (historial de hoy). Si hay una Promo Todo el Día
// en curso se suman sus $120 de inmediato; al cobrarla pasan al historial sin duplicarse.
let dayTotalsCache = { key: "", byId: new Map(), byName: new Map() };

function getDayTotals() {
    const today = new Date().toDateString();
    const history = Array.isArray(db.history) ? db.history : [];
    const last = history[history.length - 1];
    const key = `${today}|${history.length}|${last?.timestamp || ""}|${last?.monto ?? ""}`;
    if (dayTotalsCache.key === key) return dayTotalsCache;

    const byId = new Map();
    const byName = new Map();
    history.forEach(h => {
        if (!h || h.device === "Caja" || String(h.type || "").includes("Sobrante")) return;
        const fecha = new Date(h.timestamp);
        if (Number.isNaN(fecha.getTime()) || fecha.toDateString() !== today) return;
        const monto = Number.parseFloat(h.monto) || 0;
        if (h.deviceId) byId.set(h.deviceId, (byId.get(h.deviceId) || 0) + monto);
        else byName.set(h.device, (byName.get(h.device) || 0) + monto);
    });
    dayTotalsCache = { key, byId, byName };
    return dayTotalsCache;
}

function getDeviceDayTotal(dev) {
    const totals = getDayTotals();
    let total = (totals.byId.get(dev.id) || 0) + (totals.byName.get(dev.name) || 0);
    if (getOperationalState(dev) === "session" && getSessionMode(dev) === "promo") {
        total += PROMO_TD_PRICE;
    }
    return total;
}

function getSessionEstimate(dev) {
    if (dev.courtesy) return 0;
    return calcularCobroEfectivo(dev.type, dev.controls, getBillableMs(dev), getSessionMode(dev) === "promo", dev.limit, dev.extraControlLog);
}

function getDeviceTimerState(dev) {
    let tStr = "00:00:00";
    let cStr = "$0.00";

    if (getOperationalState(dev) === "session") {
        const diff = getElapsedMs(dev);
        const mins = diff / 60000;
        tStr = `${Math.floor(mins / 60).toString().padStart(2, "0")}:${Math.floor(mins % 60).toString().padStart(2, "0")}:${Math.floor((diff / 1000) % 60).toString().padStart(2, "0")}`;
        cStr = formatMoney(getSessionEstimate(dev));

        if (dev.isOffline) tStr = `PAUSA · ${tStr}`;

        if (dev.limit && getSessionMode(dev) === "limited" && mins >= dev.limit) {
            const tolerance = getToleranceMinutes(dev.limit);
            const remaining = Math.max(0, (dev.limit + tolerance) - (getRawElapsedMs(dev) / 60000));
            if (remaining <= 0 || dev.forcedOff) tStr = "TIEMPO AGOTADO";
            else if (!dev.isOffline) tStr = `TOLERANCIA ${Math.floor(remaining)}:${Math.floor((remaining * 60) % 60).toString().padStart(2, "0")}`;
        }
    } else if (getOperationalState(dev) === "maintenance") {
        if (dev.updateMode === "idle_wait") {
            tStr = "LISTO PARA REVISAR";
            cStr = "Mantenimiento";
        } else {
            const remaining = Number(dev.updateLimitMins) - ((Date.now() - Number(dev.updateStart || Date.now())) / 60000);
            if (remaining <= 0) {
                tStr = "LISTO PARA REVISAR";
                cStr = "Mantenimiento";
            } else {
                tStr = `${Math.floor(remaining).toString().padStart(2, "0")}:${Math.floor((remaining * 60) % 60).toString().padStart(2, "0")}`;
                cStr = dev.updateMode === "main" ? "Actualizando" : "Verificando";
            }
        }
    }

    return { tStr, cStr };
}

function renderDashboardSummary() {
    const active = db.devices.filter(d => d.running).length;
    const offline = db.devices.filter(d => d.isOffline).length;
    const updating = db.devices.filter(d => d.isUpdating).length;
    const available = db.devices.filter(d => !d.running && !d.isUpdating && !d.isOffline).length;
    const dayRevenue = db.devices.reduce((sum, dev) => sum + getDeviceDayTotal(dev), 0);

    const setText = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = String(value);
    };

    setText("summaryActive", active);
    setText("summaryAvailable", available);
    setText("summaryUpdating", updating);
    setText("summaryOffline", offline);
    const revenue = document.getElementById("dashboardLiveRevenue");
    if (revenue) revenue.textContent = formatMoney(dayRevenue);
}

function captureDashboardDrafts() {
    const drafts = {};
    db.devices.forEach(dev => {
        const time = document.getElementById(`input-time-${dev.id}`);
        const ctrl = document.getElementById(`select-ctrl-${dev.id}`);
        const promo = document.getElementById(`check-td-${dev.id}`);
        if (time || ctrl || promo) {
            drafts[dev.id] = {
                time: time?.value ?? "",
                ctrl: ctrl?.value ?? "1",
                promo: Boolean(promo?.checked)
            };
        }
    });
    return drafts;
}

function restoreDashboardDrafts(drafts) {
    Object.entries(drafts || {}).forEach(([id, draft]) => {
        const time = document.getElementById(`input-time-${id}`);
        const ctrl = document.getElementById(`select-ctrl-${id}`);
        const promo = document.getElementById(`check-td-${id}`);
        if (time) time.value = draft.time;
        if (ctrl) ctrl.value = draft.ctrl;
        if (promo) promo.checked = draft.promo;
        if (promo?.checked) togglePromoInput(id);
    });
}

// ===================================================================
// 16A. VISTA DE TARJETAS
// Una sola función decide qué número grande mostrar, el texto auxiliar y la
// barra de progreso, para que la tarjeta y el reloj en vivo nunca difieran.
// ===================================================================
const QUICK_MINUTES = [15, 30, 60, 90, 120];

function clockText(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const sec = total % 60;
    const pad = n => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

function hourText(ts) {
    if (!ts) return "—";
    return new Date(Number(ts)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function getSessionView(dev) {
    const state = getOperationalState(dev);
    const view = { label: "", main: "", sub: "", progress: null, phase: "idle" };

    if (state === "session") {
        const raw = getRawElapsedMs(dev);
        const mode = getSessionMode(dev);
        const paused = Math.max(0, Number(dev.pausedTime) || 0);
        const started = `Inició ${hourText(dev.start)}`;

        if (mode === "limited" && dev.limit) {
            const limitMs = Number(dev.limit) * 60000;
            const tolMs = getToleranceMinutes(dev.limit) * 60000;
            const endAt = Number(dev.start) + paused + limitMs;
            if (raw < limitMs && !dev.forcedOff) {
                const ratio = raw / limitMs;
                Object.assign(view, {
                    label: "Tiempo restante",
                    main: clockText(limitMs - raw),
                    sub: `Jugado ${clockText(raw)} · termina ${hourText(endAt)}`,
                    progress: ratio,
                    phase: (limitMs - raw) <= 5 * 60000 ? "warn" : "ok"
                });
            } else if (raw < limitMs + tolMs && !dev.forcedOff) {
                Object.assign(view, {
                    label: "Tolerancia",
                    main: clockText(limitMs + tolMs - raw),
                    sub: `Tiempo cumplido · se apaga ${hourText(endAt + tolMs)}`,
                    progress: 1,
                    phase: "tolerance"
                });
            } else {
                Object.assign(view, {
                    label: "Tiempo agotado",
                    main: clockText(Math.min(raw, limitMs)),
                    sub: "Consola apagada · pendiente de cobro",
                    progress: 1,
                    phase: "over"
                });
            }
        } else if (mode === "promo") {
            Object.assign(view, {
                label: "Tiempo jugado",
                main: clockText(raw),
                sub: dev.forcedOff ? "Corte de las 8:00 PM aplicado" : `${started} · promo hasta 8:00 PM`,
                phase: dev.forcedOff ? "over" : "ok"
            });
        } else {
            Object.assign(view, { label: "Tiempo jugado", main: clockText(raw), sub: `${started} · tiempo libre`, phase: "ok" });
        }
        if (dev.isOffline && !dev.forcedOff) {
            view.phase = "paused";
            view.sub = "En pausa: la terminal no responde";
        }
        if (dev.forcedOff && dev.stateReason === "closure-freeze") {
            Object.assign(view, { label: "Detenida al cerrar el local", main: clockText(getElapsedMs(dev)), progress: null, phase: "over",
                sub: `Contó hasta las ${hourText(dev.forcedOffAt)} · falta cobrar` });
        } else if (raw > LONG_SESSION_MS && !dev.forcedOff) {
            view.phase = "over";
            view.sub = "Más de 14 horas: revisa si quedó olvidada";
        }
        return view;
    }

    if (state === "maintenance") {
        const remaining = Number(dev.updateLimitMins) * 60000 - (Date.now() - Number(dev.updateStart || Date.now()));
        if (dev.updateMode === "idle_wait" || remaining <= 0) {
            return { label: "Mantenimiento", main: "Revisar", sub: "Consola apagada · verifica o libera", progress: null, phase: "maint" };
        }
        const total = Number(dev.updateLimitMins) * 60000 || 1;
        return {
            label: dev.updateMode === "main" ? "Actualizando" : "Verificando",
            main: clockText(remaining),
            sub: "Encendida para descargar actualizaciones",
            progress: 1 - remaining / total,
            phase: "maint"
        };
    }

    return { label: "Disponible", main: "Lista", sub: dev.isOffline ? "Sin respuesta del relevador" : "Lista para rentar", progress: null, phase: "idle" };
}

function paintLiveCard(dev) {
    const id = dev.id;
    const view = getSessionView(dev);
    const set = (key, value) => {
        const el = document.getElementById(`${key}-${id}`);
        if (el && el.textContent !== value) el.textContent = value;
    };
    set("timer", view.main);
    set("tlabel", view.label);
    set("tsub", view.sub);
    if (getOperationalState(dev) === "session") set("cost", formatMoney(getSessionEstimate(dev)));
    const bar = document.getElementById(`bar-${id}`);
    if (bar && view.progress != null) bar.style.width = `${Math.min(100, Math.max(0, view.progress * 100)).toFixed(1)}%`;
    const card = document.getElementById(`card-${id}`);
    if (card && card.dataset.phase !== view.phase) {
        card.dataset.phase = view.phase;
        return true; // cambió la fase: conviene un render completo
    }
    return false;
}

function elegirMinutos(id, mins) {
    const input = document.getElementById(`input-time-${id}`);
    const promo = document.getElementById(`check-td-${id}`);
    if (!input) return;
    if (promo?.checked) { promo.checked = false; togglePromoInput(id); }
    input.value = mins ? String(mins) : "";
    syncQuickChips(id);
}

function syncQuickChips(id) {
    const value = document.getElementById(`input-time-${id}`)?.value || "";
    const promo = Boolean(document.getElementById(`check-td-${id}`)?.checked);
    document.querySelectorAll(`[data-quick="${CSS.escape(id)}"]`).forEach(chip => {
        const v = chip.dataset.min;
        chip.classList.toggle("selected", !promo && (v === value || (v === "" && value === "")));
    });
    const startBtn = document.getElementById(`start-${id}`);
    if (startBtn) {
        const mins = parseInt(value, 10);
        startBtn.textContent = promo ? "Iniciar Promo TD" : (mins > 0 ? `Iniciar ${mins >= 60 && mins % 30 === 0 ? `${mins / 60} h`.replace(".5", "½") : `${mins} min`}` : "Iniciar tiempo libre");
    }
}

function renderCardHeader(dev, status) {
    return `
        <div class="card-header">
            <div class="device-identity">
                <div class="device-name-row">
                    <span class="badge ${dev.type === "PC" ? "badge-pc" : "badge-xbox"}">${escapeHTML(dev.type)}</span>
                    <h3 class="device-title">${escapeHTML(dev.name)}</h3>
                </div>
                <div class="device-network">
                    <span class="ip-label">${escapeHTML(dev.ip || "Sin IP")}${dev.monitorIp ? ` · monitor ${escapeHTML(dev.monitorIp)}` : ""}</span>
                </div>
            </div>
            <span class="device-status-pill ${status.cls}">${escapeHTML(status.text)}</span>
        </div>`;
}

function renderTimerBlock(dev, view, { showCost = true } = {}) {
    const id = escapeHTML(dev.id);
    const controls = Number(dev.controls) || 1;
    const chips = [];
    if (dev.type === "Xbox" && getOperationalState(dev) === "session") chips.push(`${controls} control${controls === 1 ? "" : "es"}`);
    if (getSessionMode(dev) === "promo" && getOperationalState(dev) === "session") chips.push("Promo TD");
    if (dev.courtesy) chips.push(`Permiso · ${dev.courtesy.who}`);
    if (getSessionMode(dev) === "limited") chips.push(getRequestedTimeLabel(dev));
    return `
        <div class="session-panel">
            <div class="session-label-row">
                <span class="session-label" id="tlabel-${id}">${escapeHTML(view.label)}</span>
                <span class="session-chips">${chips.map(c => `<span class="detail-chip">${escapeHTML(c)}</span>`).join("")}</span>
            </div>
            <div class="timer-display" id="timer-${id}">${escapeHTML(view.main)}</div>
            <div class="timer-sub" id="tsub-${id}">${escapeHTML(view.sub)}</div>
            ${view.progress != null ? `<div class="time-bar"><span id="bar-${id}" style="width:${Math.min(100, view.progress * 100).toFixed(1)}%"></span></div>` : ""}
            ${showCost ? `
            <div class="cost-row">
                <span class="cost-caption">${dev.courtesy ? "Sin cobro" : "Cobro estimado"}</span>
                <span class="cost-display" id="cost-${id}">${escapeHTML(formatMoney(getSessionEstimate(dev)))}</span>
            </div>` : ""}
        </div>`;
}

function render() {
    if (!currentRole) return;
    const grid = document.getElementById("devicesGrid");
    if (!grid) return;

    const drafts = captureDashboardDrafts();
    renderDashboardSummary();

    if (!db.devices.length) {
        grid.innerHTML = `<div class="empty-state">No hay terminales registradas. Agrega una desde Administración.</div>`;
        return;
    }

    grid.innerHTML = db.devices.map(dev => {
        const id = escapeHTML(dev.id);
        const state = getOperationalState(dev);
        const status = getDeviceStatus(dev);
        const view = getSessionView(dev);
        const cardClass = ["card", `state-${state}`, dev.type === "PC" ? "pc" : "", dev.isOffline ? "offline" : ""].filter(Boolean).join(" ");
        const pingInfo = devicePingInfo.get(dev.id);
        const offlineInfo = dev.isOffline
            ? `<div class="offline-note">${state === "session" ? "El tiempo está en pausa hasta que la terminal vuelva a responder." : "El relevador no responde: revisa que tenga corriente y Wi-Fi."}${pingInfo && !pingInfo.ok ? ` Último intento: ${escapeHTML(pingInfo.reason)}.` : ""}</div>`
            : "";

        let body = "";
        if (state === "available") {
            const dis = dev.isOffline ? "disabled" : "";
            body = `
                <div class="available-hero">
                    <span class="available-dot"></span>
                    <div><strong>${dev.isOffline ? "Sin conexión" : "Lista para rentar"}</strong><small>${dev.isOffline ? "No se puede iniciar hasta que responda" : "Elige el tiempo y presiona iniciar"}</small></div>
                </div>
                ${offlineInfo}
                ${dev.isOffline ? `<div class="control-group"><button class="btn btn-ghost btn-compact btn-maint" onclick="iniciarActualizacion('${id}')" disabled>Poner en mantenimiento</button></div>` : `
                <div class="control-group">
                    <div class="quick-times" role="group" aria-label="Tiempo de renta">
                        ${QUICK_MINUTES.map(m => `<button type="button" class="quick-chip" data-quick="${id}" data-min="${m}" onclick="elegirMinutos('${id}', ${m})" ${dis}>${m >= 60 ? `${m / 60} h`.replace(".5", "½") : `${m}m`}</button>`).join("")}
                        <button type="button" class="quick-chip selected" data-quick="${id}" data-min="" onclick="elegirMinutos('${id}', 0)" ${dis}>Libre</button>
                    </div>
                    <input type="number" min="1" inputmode="numeric" id="input-time-${id}" placeholder="Otro tiempo en minutos" oninput="syncQuickChips('${id}')" ${dis}>
                    <div class="row-inputs">
                        ${dev.type === "Xbox" ? `<select id="select-ctrl-${id}" aria-label="Controles" ${dis}>
                            <option value="1">1 control</option>
                            <option value="2">2 controles</option>
                            <option value="3">3 controles</option>
                            <option value="4">4 controles</option>
                        </select>` : ""}
                        <label class="toggle-row">
                            <input type="checkbox" id="check-td-${id}" onchange="togglePromoInput('${id}'); syncQuickChips('${id}')" ${dis}>
                            Promo Todo el Día
                        </label>
                    </div>
                    <button class="btn btn-primary btn-start" id="start-${id}" onclick="toggleSesion('${id}')" ${dis}>Iniciar tiempo libre</button>
                    <div class="action-row secondary-actions">
                        <button class="btn btn-ghost btn-compact" onclick="abrirModalPermiso('${id}')">Usar permiso</button>
                        <button class="btn btn-ghost btn-compact" onclick="iniciarActualizacion('${id}')">Mantenimiento</button>
                    </div>
                </div>`}`;
        } else if (state === "session") {
            const canAddTime = getSessionMode(dev) === "limited" && !dev.forcedOff && !dev.courtesy;
            const canAddControl = !dev.courtesy && Number(dev.controls || 1) < MAX_CONTROLS && !dev.forcedOff;
            body = `
                ${renderTimerBlock(dev, view)}
                ${offlineInfo}
                <div class="control-group">
                    <button class="btn btn-danger btn-charge" onclick="toggleSesion('${id}')">${dev.courtesy ? "Terminar permiso" : "Cobrar y liberar"}</button>
                    <div class="action-row">
                        <button class="btn btn-secondary" onclick="abrirModalAgregarTiempo('${id}')" ${canAddTime ? "" : "disabled"}>+ Tiempo</button>
                        ${dev.type === "Xbox" ? `<button class="btn btn-secondary" onclick="agregarControlExtra('${id}')" ${canAddControl ? "" : "disabled"}>+ Control <small>${Number(dev.controls) || 1}/${MAX_CONTROLS}</small></button>` : ""}
                    </div>
                    <div class="action-row secondary-actions">
                        <button class="btn btn-ghost btn-compact" onclick="abrirModalTransferencia('${id}')" ${dev.forcedOff ? "disabled" : ""}>Transferir</button>
                        ${dev.limit && !dev.forcedOff && !dev.courtesy ? `<button class="btn btn-ghost btn-compact" onclick="pasarALibre('${id}')">Quitar límite</button>` : ""}
                    </div>
                </div>`;
        } else {
            body = `
                ${renderTimerBlock(dev, view, { showCost: false })}
                ${offlineInfo}
                <div class="control-group">
                    <div class="action-row">
                        ${dev.updateMode === "idle_wait" ? `<button class="btn btn-warning" onclick="verificarProgreso('${id}')">Verificar (${MAINTENANCE_CHECK_MINUTES} min)</button>` : `<button class="btn btn-secondary" disabled>En proceso…</button>`}
                        <button class="btn btn-primary" onclick="finalizarActualizacion('${id}')">Liberar</button>
                    </div>
                    ${isAdminAuthenticated ? `<button class="btn btn-ghost btn-compact" onclick="corregirEstadoDispositivo('${id}')">Corregir estado</button>` : ""}
                </div>`;
        }

        return `<article class="${cardClass}" id="card-${id}" data-phase="${view.phase}">${renderCardHeader(dev, status)}${body}</article>`;
    }).join("");

    restoreDashboardDrafts(drafts);
    db.devices.forEach(dev => { if (getOperationalState(dev) === "available") syncQuickChips(dev.id); });
}


// ===================================================================
// 16B. WATCHDOG DE ENERGÍA
// Una renta activa debe mantener consola/monitor encendidos hasta su corte real.
// ===================================================================
function ensureExpectedPowerState(dev) {
    if (!ownsInstanceLock || !dev?.running || dev.isOffline || dev.forcedOff) return;
    const now = Date.now();
    if ((powerCycleSuppressUntil.get(dev.id) || 0) > now) return;
    const last = powerWatchdogLastRun.get(dev.id) || 0;
    if (now - last < POWER_WATCHDOG_INTERVAL_MS) return;
    powerWatchdogLastRun.set(dev.id, now);
    sendPowerCommand(dev, "on", { notifyFailure: false, retries: 0 });
}

// ===================================================================
// 17. RELOJES EN VIVO Y ESTADOS DE MANTENIMIENTO
// ===================================================================
function actualizarRelojesEnVivo() {
    if (!(currentRole || hadLogin) || !db.devices) return;
    let needsFullRender = false;
    let phaseChanged = false;

    db.devices.forEach(dev => {
        if (dev.isUpdating && dev.updateMode !== "idle_wait") {
            const remaining = Number(dev.updateLimitMins) - ((Date.now() - Number(dev.updateStart || Date.now())) / 60000);
            if (remaining <= 0) {
                const terminoVerificacion = dev.updateMode === "check";
                touchOperationalState(dev, "maintenance-wait");
                dev.updateMode = "idle_wait";
                rememberDeviceStateLock(dev);
                // Se acabó el tiempo encendida: la consola se apaga sola.
                sendPowerCommand(dev, "off", { notifyFailure: true, retries: 1 });
                needsFullRender = true;
                addSystemEvent("Mantenimiento", terminoVerificacion
                    ? `${dev.name} terminó la verificación y se apagó. Libérala si ya está actualizada o verifica de nuevo.`
                    : `${dev.name} terminó los ${MAINTENANCE_MINUTES} min de actualización y se apagó. Usa Verificar progreso para revisar.`, "info", false);
                return;
            }
        }
        if (dev.running || dev.isUpdating) {
            if (paintLiveCard(dev)) phaseChanged = true;
        }
    });

    renderDashboardSummary();

    if (needsFullRender) {
        saveDB("maintenance-wait");
        render();
    } else if (phaseChanged) {
        render();
    }
}

// ===================================================================
// 18. COMPROBACIÓN DE TERMINALES Y PAUSA AUTOMÁTICA OFFLINE
// ===================================================================
async function pingDevice(deviceSnapshot) {
    const id = deviceSnapshot.id;
    let ok = true;
    let reason = "";
    const startedAt = Date.now();
    try {
        await requestDevice(deviceSnapshot.ip, "/", { timeout: DEVICE_PING_TIMEOUT_MS, retries: 0 });
    } catch (error) {
        ok = false;
        // AbortError = nadie contestó a tiempo. Un fallo inmediato = el navegador o la red
        // bloquearon la petición (página en https, sin red local, IP inalcanzable).
        reason = error?.name === "AbortError" ? "sin respuesta (tiempo agotado)" : "bloqueado o sin red";
    }
    devicePingInfo.set(id, { ok, at: Date.now(), ms: Date.now() - startedAt, reason });

    // db pudo reemplazarse por datos de Firebase durante el ping: se usa la terminal vigente.
    const dev = db.devices.find(d => d.id === id);
    if (!dev) return;

    if (ok) {
        deviceFailStreak.delete(id);
        if (dev.isOffline) {
            dev.isOffline = false;
            if (dev.running && dev.offlineSince && !dev.forcedOff) {
                dev.pausedTime = (Number(dev.pausedTime) || 0) + (Date.now() - dev.offlineSince);
                dev.offlineSince = null;
                if (!dev.forcedOff) sendPowerCommand(dev, "on", { notifyFailure: false, retries: 1 });
                rememberDeviceStateLock(dev);
            }
            addSystemEvent("Conectividad", `${dev.name} recuperó conexión.`, "info", false);
            saveDB("device-online");
            render();
        }
        return;
    }

    // Un ping fallido aislado (WiFi lento) no debe pausar sesiones ni escribir en la nube.
    const streak = deviceFailStreak.get(id) || { count: 0, firstAt: Date.now() };
    streak.count += 1;
    deviceFailStreak.set(id, streak);
    if (streak.count < DEVICE_OFFLINE_FAILS || dev.isOffline) return;

    dev.isOffline = true;
    if (dev.running && !dev.forcedOff) {
        dev.offlineSince = streak.firstAt;   // la pausa cuenta desde el primer fallo
        rememberDeviceStateLock(dev);
    }
    addSystemEvent("Conectividad", `${dev.name} dejó de responder; cualquier sesión activa quedó pausada.`, "warning", false);
    saveDB("device-offline");
    render();
}

// Si TODAS las terminales fallan a la vez, casi nunca es culpa de las consolas:
// es la red de esta computadora o la forma en que se abrió la página.
function avisarSiTodasSinConexion() {
    if (!currentRole || !db.devices || db.devices.length < 3) return;
    if (!db.devices.every(d => d.isOffline)) return;
    const now = Date.now();
    if (now - lastAllOfflineWarnAt < 120000) return;
    lastAllOfflineWarnAt = now;
    const https = location.protocol === "https:";
    toast(
        "Todas las terminales sin respuesta",
        https
            ? "La página está abierta por https y el navegador bloquea las órdenes a http://IP. Ábrela desde el archivo local (file://) o por http."
            : "Revisa que esta computadora esté en la misma red que los relevadores y que tengan energía.",
        "danger",
        12000
    );
}

function startDeviceHeartbeat() {
    clearInterval(deviceHeartbeatTimer);
    deviceHeartbeatTimer = setInterval(() => {
        if (!ownsInstanceLock) return;
        if (!db.devices?.length) return;
        Promise.all(db.devices.map(dev => pingDevice(dev))).then(avisarSiTodasSinConexion);
    }, DEVICE_PING_INTERVAL_MS);
}

// ===================================================================
// 19. CICLO PRINCIPAL DE CORTE Y PROMO TD
// ===================================================================
function runSystemClock() {
    clearInterval(systemClockTimer);
    systemClockTimer = setInterval(() => {
        if (!ownsInstanceLock) return;
        const liveClock = document.getElementById("liveClock");
        if (liveClock) liveClock.textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

        checkClockJump();

        // Los cortes siguen aunque el cajero cierre su sesión; antes se detenían.
        if (db.devices && db.devices.some(d => d.running || d.isUpdating)) {
            db.devices.forEach(dev => {
                if (!dev.running || !(currentRole || hadLogin || dev.courtesy)) return;

                manejarParpadeos(dev, getRawElapsedMs(dev) / 60000);
                ensureExpectedPowerState(dev);

                if (getSessionMode(dev) === "promo" && !dev.forcedOff) {
                    // Las 8:00 PM del día en que EMPEZÓ, no del día actual.
                    const corte = new Date(Number(dev.start)).setHours(20, 0, 0, 0);
                    if (Date.now() >= corte) {
                        touchOperationalState(dev, "promo-td-cutoff");
                        dev.forcedOff = true;
                        dev.forcedOffAt = Math.max(Number(dev.start), corte);
                        dev.blinkTriggered = true;
                        sendPowerCommand(dev, "off", { notifyFailure: true, retries: 1 });
                        playBeep();
                        rememberActiveSessionLock(dev);
                        addSystemEvent("Promo TD", `${dev.name} recibió corte automático de las 8:00 PM.`, "warning", false);
                        saveDB("promo-td-cutoff");
                        render();
                    }
                }
            });
            actualizarRelojesEnVivo();
        }
    }, 1000);
}

// ===================================================================
// 20. REFRESCO GENERAL DE UI
// ===================================================================
function refreshUI() {
    initShifts();
    poblarSelectLogin();

    if (!currentRole) {
        renderSystemHealth();
        return;
    }

    render();
    updateCajaUI();
    poblarFiltroCajerosAdmin();

    if (activeTab === "caja") renderHistoryTable();
    if (isAdminAuthenticated) {
        renderAdminTables();
        if (activeTab === "admin") cargarPreciosUI();
    }
    renderSystemHealth();
}

// ===================================================================
// 21. BOOTSTRAP
// ===================================================================
function registerServiceWorker() {
    // Archivo único: no requiere Service Worker, manifest ni servidor web.
}

function bootstrap() {
    // El sistema local vuelve a funcionar como el sistema original:
    // index.html puede abrirse directamente con file:// y Firebase se inicializa
    // normalmente. No bloqueamos el arranque por el protocolo local.
    const fileOverlay = document.getElementById("fileProtocolOverlay");
    if (fileOverlay) fileOverlay.classList.add("hidden");

    if (!tryAcquireInstanceLock()) {
        monitorBlockedInstance();
        window.addEventListener("storage", event => {
            if (event.key === STORAGE_KEYS.instanceLock) {
                const lock = readInstanceLock();
                if (!isInstanceLockFresh(lock)) location.reload();
            }
        });
        return;
    }
    startInstanceLockHeartbeat();
    previousHeartbeat = readPreviousHeartbeat();
    const hadLocalBackup = loadLocalState();
    db = normalizeDB(db);
    // No sembramos candados operativos desde un backup local legacy.
    // La primera lectura real de Firebase establece la referencia inicial.
    initShifts();
    poblarSelectLogin();
    renderSystemHealth();

    if (hadLocalBackup) {
        addSystemEvent("Arranque", "Estado local recuperado al iniciar el panel.", "info", false);
    }

    ensureFirebaseSdk();
    startHeartbeat();
    startDeviceHeartbeat();
    runSystemClock();
    setInterval(reconcileCloud, RECONCILE_INTERVAL_MS);
    registerServiceWorker();

    const pinInput = document.getElementById("loginPinInput");
    if (pinInput) {
        pinInput.addEventListener("keydown", event => {
            if (event.key === "Enter") realizarLogin();
        });
    }
    document.getElementById("permitCode")?.addEventListener("keydown", event => {
        if (event.key === "Enter") confirmarPermiso();
    });

    window.addEventListener("online", () => {
        renderSystemHealth();
        ensureFirebaseSdk().then(() => {
            if (cloudConnected) flushPendingSnapshot();
        });
    });
    window.addEventListener("offline", renderSystemHealth);

    // Mantiene una marca de cierre para identificar cortes, cierres y reaperturas.
    window.addEventListener("pagehide", () => {
        writeHeartbeat("pagehide");
        stopPresence("pagehide");
        releaseInstanceLock();
    });
    window.addEventListener("beforeunload", event => {
        // Cerrar el panel con rentas abiertas es la causa principal de que el
        // propietario vea consolas "encendidas" con el local cerrado.
        const activas = ownsInstanceLock && !skipUnloadWarning
            ? (db.devices || []).filter(d => getOperationalState(d) === "session").length
            : 0;
        if (activas > 0) {
            event.preventDefault();
            event.returnValue = `Hay ${activas} renta(s) sin cobrar. Si cierras el sistema, nadie las cortará ni cobrará.`;
            return event.returnValue;
        }
        writeHeartbeat("beforeunload");
        stopPresence("beforeunload");
        releaseInstanceLock();
    });
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") {
            writeHeartbeat("hidden");
            persistLocalBackup(db, Boolean(pendingSnapshot), "visibility-hidden");
        }
    });

    window.addEventListener("storage", event => {
        if (event.key !== STORAGE_KEYS.instanceLock || !ownsInstanceLock) return;
        const lock = readInstanceLock();
        if (isInstanceLockFresh(lock) && lock.id !== TAB_INSTANCE_ID) loseInstanceLock();
    });

    setTimeout(() => {
        renderSystemHealth();
        poblarSelectLogin();
    }, 250);
}

function startApp() {
    try {
        bootstrap();
    } catch (error) {
        console.error("Error al iniciar Xbox Revolución:", error);
        const el = document.getElementById("localBootstrapStatus");
        if (el) {
            el.style.display = "block";
            el.style.position = "fixed";
            el.style.left = "12px";
            el.style.bottom = "12px";
            el.style.zIndex = "99999";
            el.style.maxWidth = "520px";
            el.style.padding = "10px 12px";
            el.style.borderRadius = "10px";
            el.style.background = "#3a1010";
            el.style.color = "#fff";
            el.style.fontFamily = "Segoe UI, sans-serif";
            el.style.fontSize = "13px";
            el.textContent = "Error de arranque: " + (error?.message || error);
        }
    }
}

// ===================================================================
// 22. ACTUALIZACIONES DESDE RENDER
// El cargador instalado en la computadora del local (instalar-en-local/)
// descarga esta app desde Render y deja window.XR_SHELL con la versión.
// ===================================================================
function blockedByHttps() {
    // Desde https el navegador bloquea las órdenes http:// a los relevadores y
    // los pings fallarían, marcando todas las consolas sin conexión. Esta app
    // solo debe operar desde el cargador local (file://) o por http en la red.
    return location.protocol === "https:" && !window.__XR_TEST;
}

function showHttpsGuard() {
    const overlay = document.getElementById("httpsGuardOverlay");
    if (overlay) overlay.classList.remove("hidden");
}

async function checkForAppUpdate() {
    const shell = window.XR_SHELL;
    if (!shell?.base) return;
    try {
        const res = await fetch(`${shell.base}manifest.json?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return;
        const manifest = await res.json();
        if (!manifest?.version || manifest.version === shell.version) return;
        const banner = document.getElementById("updateBanner");
        const text = document.getElementById("updateBannerText");
        if (text) text.textContent = `Nueva versión ${manifest.version} disponible${manifest.notes ? ` · ${manifest.notes}` : ""}.`;
        if (banner) banner.classList.remove("hidden");
    } catch (_) { }
}

function aplicarActualizacion() {
    if (pendingSnapshot || saveInProgress) {
        toast("Espera un momento", "Hay cambios subiendo a la nube. Intenta de nuevo en unos segundos.", "warning");
        return;
    }
    skipUnloadWarning = true;
    writeHeartbeat("update-reload");
    location.reload();
}

function startUpdateChecks() {
    const label = document.getElementById("appVersionLabel");
    if (label) {
        const shell = window.XR_SHELL;
        label.textContent = `v${APP_VERSION}${shell ? (shell.source === "cache" ? " · copia guardada" : " · nube") : ""}`;
    }
    if (!window.XR_SHELL) return;
    setTimeout(checkForAppUpdate, 15000);
    setInterval(checkForAppUpdate, UPDATE_CHECK_INTERVAL_MS);
}

function launch() {
    if (blockedByHttps()) {
        showHttpsGuard();
        return;
    }
    startApp();
    startUpdateChecks();
}

// El cargador inyecta este archivo después de que el documento ya cargó.
if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", launch);
} else {
    launch();
}
