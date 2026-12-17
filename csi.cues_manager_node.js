/**
 * MAX/MSP CUE MANAGER (node.script)
 *
 * Cue numerati 1..N, piu' un cue 0 opzionale (salvato a parte come "cueZero",
 * non si sposta con insertCue/deleteCue). Ogni cue ha eventi {eventType, eventData}.
 *
 * Messaggi:
 *   add <cue> <type> <data...>        aggiunge/aggiorna evento (cue 0 o N+1 lo crea se manca)
 *   insertCue <cue> <type> <data...>  inserisce un nuovo cue (1..N+1), sposta gli altri
 *   deleteCue <cue>
 *   deleteEvent <cue> <type>
 *   copyEvent <srcCue> <type> <dstCue>
 *   moveEvent <srcCue> <type> <dstCue>
 *   getCue <cue>                      outlet: "event send <type>" poi "data <data...>"
 *   printAll
 *   import <file>                     "latest" -> <cartella patch>/latest.json
 *   export <file>                     rifiuta se non ci sono cue
 *
 * all'avvio carica latest.json (se esiste). Ogni modifica riscrive il file
 * corrente (l'ultimo importato/esportato, altrimenti latest.json).
 * Ad ogni modifica viene salvata anche una copia timestampata in
 * <cartella patch>/cues_backup/ (creata se non esiste).
 */

const maxAPI = require("max-api");
const fs = require("fs");
const path = require("path");

const DEFAULT_FILE = process.env.CUES_FILE || path.join(__dirname, "latest.json");
const BACKUP_DIR = path.join(__dirname, "cues_backup");

const cueObj = { filename: "null", cueZero: null, arrayOfCues: [] };
const cues = cueObj.arrayOfCues;

// cue 0 -> cueObj.cueZero, cue N -> cues[N-1]
const cueAt = n => (n === 0 ? cueObj.cueZero : cues[n - 1]);
const cloneCue = c => ({
    arrayEvents: c.arrayEvents.map(e => ({ eventType: e.eventType, eventData: e.eventData })),
});

const say = m => maxAPI.post(m);

// "latest" / "Macintosh HD:/Users/x/latest.json" / "/Users/x/latest" -> path assoluto .json
function resolveFile(f) {
    f = String(f).replace(/^[^/]+:(?=\/)/, ""); // toglie il volume stile Max
    if (!f.endsWith(".json")) f += ".json";
    return path.resolve(__dirname, f);
}

function writeFile(file) {
    cueObj.filename = file;
    fs.writeFileSync(file, JSON.stringify(cueObj));
    maxAPI.outlet("filename", file);
}

// copia timestampata in cues_backup/ (la cartella viene creata se manca)
function backup(file) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const d = new Date();
    const p = (n, l = 2) => String(n).padStart(l, "0");
    const stamp = `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}.${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
    const name = `BACKUP.${path.basename(file, ".json")}.${stamp}.json`;
    fs.copyFileSync(file, path.join(BACKUP_DIR, name));
}

// autosave dopo ogni modifica
function save() {
    try {
        const file = cueObj.filename !== "null" ? cueObj.filename : DEFAULT_FILE;
        writeFile(file);
        backup(file);
    } catch (e) {
        say(`SAVE FAILED: ${e.message}`);
    }
}

function importFile(file) {
    let json;
    try {
        json = JSON.parse(fs.readFileSync(file));
        if (!Array.isArray(json.arrayOfCues)) throw new Error("arrayOfCues mancante");
    } catch (e) {
        say(`import fallito (${file}): ${e.message}. Stato invariato.`);
        return;
    }
    // parse ok: solo ora sostituisco lo stato
    cues.length = 0;
    for (const c of json.arrayOfCues) cues.push(cloneCue(c));
    cueObj.cueZero = json.cueZero ? cloneCue(json.cueZero) : null;
    cueObj.filename = file;
    maxAPI.outlet("filename", file);
    say(`File [ ${file} ] caricato: ${cues.length} cue`);
}

// ---- helpers ---------------------------------------------------------------

const pack = data => (data.length === 1 ? data[0] : data);

// cue valido: 0..N+1 (0 e N+1 = nuovo se mancano); con min=1 lo 0 e' escluso
function checkBounds(cue, min = 0) {
    if (Number.isInteger(cue) && cue >= min && cue <= cues.length + 1) return true;
    say(`Cue ${cue} non valido. Ci sono ${cues.length} cue (piu' cue 0), prossimo: ${cues.length + 1}`);
    return false;
}

const findEvent = (cue, type) => cueAt(cue)?.arrayEvents.findIndex(e => e.eventType === type) ?? -1;

function delEvent(cue, type) {
    const i = findEvent(cue, type);
    if (i < 0) return (say(`Evento "${type}" non trovato nel cue ${cue}`), false);
    cueAt(cue).arrayEvents.splice(i, 1);
    return true;
}

function copyEv(src, type, dst) {
    if (!cueAt(src)) return (say(`Cue sorgente ${src} non esiste`), false);
    if (!cueAt(dst)) return (say(`Cue destinazione ${dst} non esiste`), false);
    const i = findEvent(src, type);
    if (i < 0) return (say(`Evento "${type}" non trovato nel cue ${src}`), false);
    if (findEvent(dst, type) >= 0) return (say(`Evento "${type}" esiste già nel cue ${dst}. Copia annullata.`), false);
    const { eventType, eventData } = cueAt(src).arrayEvents[i];
    cueAt(dst).arrayEvents.push({ eventType, eventData });
    return true;
}

// ---- handlers --------------------------------------------------------------

maxAPI.addHandler("add", (cue, type, ...data) => {
    if (!checkBounds(cue)) return;
    if (cue === 0 && !cueObj.cueZero) cueObj.cueZero = { arrayEvents: [] };
    if (cue === cues.length + 1) cues.push({ arrayEvents: [] });
    const ev = { eventType: type, eventData: pack(data) };
    const events = cueAt(cue).arrayEvents;
    const i = findEvent(cue, type);
    if (i < 0) events.push(ev);
    else events[i] = ev;
    say(`add cue ${cue} ${type}: ${data.join(" ")}`);
    save();
});

maxAPI.addHandler("insertCue", (cue, type, ...data) => {
    if (!checkBounds(cue, 1)) return;
    cues.splice(cue - 1, 0, {
        arrayEvents: [{ eventType: type, eventData: pack(data) }],
    });
    say(`insert cue ${cue} ${type}`);
    save();
});

maxAPI.addHandler("deleteCue", cue => {
    if (!cueAt(cue)) return say(`Cue ${cue} non esiste`);
    if (cue === 0) cueObj.cueZero = null;
    else cues.splice(cue - 1, 1);
    say(`deleted cue ${cue}, ora ${cues.length} cue`);
    save();
});

maxAPI.addHandler("deleteEvent", (cue, type) => {
    if (!cueAt(cue)) return say(`Cue ${cue} non esiste`);
    if (delEvent(cue, type)) {
        say(`deleted ${type} da cue ${cue}`);
        save();
    }
});

maxAPI.addHandler("copyEvent", (src, type, dst) => {
    if (copyEv(src, type, dst)) {
        say(`copied ${type}: cue ${src} -> ${dst}`);
        save();
    }
});

maxAPI.addHandler("moveEvent", (src, type, dst) => {
    if (copyEv(src, type, dst) && delEvent(src, type)) {
        say(`moved ${type}: cue ${src} -> ${dst}`);
        save();
    }
});

maxAPI.addHandler("getCue", cue => {
    if (!cueAt(cue)) return say(`Cue ${cue} non esiste`);
    for (const e of cueAt(cue).arrayEvents) {
        maxAPI.outlet("event", `send ${e.eventType}`);
        maxAPI.outlet("data", ...[].concat(e.eventData));
    }
});

maxAPI.addHandler("printAll", () => {
    if (!cues.length && !cueObj.cueZero) return say("Nessun cue");
    const line = (n, c) => say(`Cue ${n}: ` + c.arrayEvents.map(e => `${e.eventType}=${e.eventData}`).join(" | "));
    if (cueObj.cueZero) line(0, cueObj.cueZero);
    cues.forEach((c, i) => line(i + 1, c));
});

maxAPI.addHandler("import", file => importFile(resolveFile(file)));

maxAPI.addHandler("export", file => {
    if (!cues.length && !cueObj.cueZero) return say("export rifiutato: nessun cue (non sovrascrivo il file)");
    const f = resolveFile(file);
    try {
        writeFile(f);
        say(`File salvato [ ${f} ]`);
    } catch (e) {
        say(`export fallito: ${e.message}`);
    }
});

// caricamento di default all'avvio
if (fs.existsSync(DEFAULT_FILE)) importFile(DEFAULT_FILE);
