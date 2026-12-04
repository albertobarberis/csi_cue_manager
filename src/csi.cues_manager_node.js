/**
 * MAX/MSP CUE MANAGER (node.script)
 *
 * Cue numerati 1..N. Ogni cue ha eventi {eventType, eventData},
 * 
 *
 * Messaggi:
 *   add <cue> <type> <data...>        aggiunge/aggiorna evento (cue = N+1 crea un cue)
 *   insertCue <cue> <type> <data...>  inserisce un nuovo cue, sposta gli altri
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
 * import fa prima una copia <file>.bak.
 */

const maxAPI = require("max-api");
const fs = require("fs");
const path = require("path");

const DEFAULT_FILE = process.env.CUES_FILE || path.join(__dirname, "latest.json");

const cueObj = { filename: "null", arrayOfCues: [] };
const cues = cueObj.arrayOfCues;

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

// autosave dopo ogni modifica
function save() {
    try {
        writeFile(cueObj.filename !== "null" ? cueObj.filename : DEFAULT_FILE);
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
    for (const c of json.arrayOfCues) {
        cues.push({
            arrayEvents: c.arrayEvents.map(e => ({
                eventType: e.eventType,
                eventData: e.eventData,
            })),
        });
    }
    cueObj.filename = file;
    if (cues.length) fs.copyFileSync(file, file + ".bak");
    maxAPI.outlet("filename", file);
    say(`File [ ${file} ] caricato: ${cues.length} cue`);
}

// ---- helpers ---------------------------------------------------------------

const pack = data => (data.length === 1 ? data[0] : data);

// cue valido: 1..N+1 (N+1 = nuovo)
function checkBounds(cue) {
    if (Number.isInteger(cue) && cue >= 1 && cue <= cues.length + 1) return true;
    say(`Cue ${cue} non valido. Ci sono ${cues.length} cue, prossimo: ${cues.length + 1}`);
    return false;
}

const findEvent = (cue, type) => cues[cue - 1]?.arrayEvents.findIndex(e => e.eventType === type) ?? -1;

function delEvent(cue, type) {
    const i = findEvent(cue, type);
    if (i < 0) return (say(`Evento "${type}" non trovato nel cue ${cue}`), false);
    cues[cue - 1].arrayEvents.splice(i, 1);
    return true;
}

function copyEv(src, type, dst) {
    if (!cues[src - 1]) return (say(`Cue sorgente ${src} non esiste`), false);
    if (!cues[dst - 1]) return (say(`Cue destinazione ${dst} non esiste`), false);
    const i = findEvent(src, type);
    if (i < 0) return (say(`Evento "${type}" non trovato nel cue ${src}`), false);
    if (findEvent(dst, type) >= 0) return (say(`Evento "${type}" esiste già nel cue ${dst}. Copia annullata.`), false);
    const { eventType, eventData } = cues[src - 1].arrayEvents[i];
    cues[dst - 1].arrayEvents.push({ eventType, eventData });
    return true;
}

// ---- handlers --------------------------------------------------------------

maxAPI.addHandler("add", (cue, type, ...data) => {
    if (!checkBounds(cue)) return;
    if (cue === cues.length + 1) cues.push({ arrayEvents: [] });
    const ev = { eventType: type, eventData: pack(data) };
    const events = cues[cue - 1].arrayEvents;
    const i = findEvent(cue, type);
    if (i < 0) events.push(ev);
    else events[i] = ev;
    say(`add cue ${cue} ${type}: ${data.join(" ")}`);
    save();
});

maxAPI.addHandler("insertCue", (cue, type, ...data) => {
    if (!checkBounds(cue)) return;
    cues.splice(cue - 1, 0, {
        arrayEvents: [{ eventType: type, eventData: pack(data) }],
    });
    say(`insert cue ${cue} ${type}`);
    save();
});

maxAPI.addHandler("deleteCue", cue => {
    if (!cues[cue - 1]) return say(`Cue ${cue} non esiste`);
    cues.splice(cue - 1, 1);
    say(`deleted cue ${cue}, ora ${cues.length} cue`);
    save();
});

maxAPI.addHandler("deleteEvent", (cue, type) => {
    if (!cues[cue - 1]) return say(`Cue ${cue} non esiste`);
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
    if (!cues[cue - 1]) return say(`Cue ${cue} non esiste`);
    for (const e of cues[cue - 1].arrayEvents) {
        maxAPI.outlet("event", `send ${e.eventType}`);
        maxAPI.outlet("data", ...[].concat(e.eventData));
    }
});

maxAPI.addHandler("printAll", () => {
    if (!cues.length) return say("Nessun cue");
    cues.forEach((c, i) => say(`Cue ${i + 1}: ` + c.arrayEvents.map(e => `${e.eventType}=${e.eventData}`).join(" | ")));
});

maxAPI.addHandler("import", file => importFile(resolveFile(file)));

maxAPI.addHandler("export", file => {
    if (!cues.length) return say("export rifiutato: nessun cue (non sovrascrivo il file)");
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
