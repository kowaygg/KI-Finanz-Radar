// Zeit-Hilfen für die Kopfzeile: Kalenderwoche, Börsenstatus mit Feiertagen, Countdown, Wettersymbol.
// Reine Funktionen ohne Seiteneffekte (werden auch automatisch getestet).

const WOCHENTAGE = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

// Uhrzeit und Datum, wie sie in einer Zeitzone gerade an der Wand stehen.
export function wandzeit(datum, zeitzone) {
  const teile = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: zeitzone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
    }).formatToParts(datum).map((t) => [t.type, t.value]),
  );
  return {
    jahr: Number(teile.year), monat: Number(teile.month), tag: Number(teile.day),
    stunde: Number(teile.hour), minute: Number(teile.minute), sekunde: Number(teile.second),
    wochentag: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(teile.weekday),
    datum: `${teile.year}-${teile.month}-${teile.day}`,
  };
}

// ISO-Kalenderwoche (Woche mit Montag als erstem Tag, KW 1 enthält den ersten Donnerstag).
export function kalenderwoche(datum, zeitzone = 'Europe/Berlin') {
  const w = wandzeit(datum, zeitzone);
  const tag = new Date(Date.UTC(w.jahr, w.monat - 1, w.tag));
  const wochentag = tag.getUTCDay() || 7;
  tag.setUTCDate(tag.getUTCDate() + 4 - wochentag);
  const jahresanfang = new Date(Date.UTC(tag.getUTCFullYear(), 0, 1));
  return Math.ceil(((tag - jahresanfang) / 86400000 + 1) / 7);
}

// Wandelt „Datum + Uhrzeit in Zeitzone X“ in einen echten Zeitpunkt um (Sommer-/Winterzeit inklusive).
export function zeitpunktInZone(datumText, uhrzeit, zeitzone) {
  const [j, m, t] = datumText.split('-').map(Number);
  const [h, min] = uhrzeit.split(':').map(Number);
  const geschaetzt = Date.UTC(j, m - 1, t, h, min);
  let ergebnis = geschaetzt;
  for (let i = 0; i < 2; i++) {
    const w = wandzeit(new Date(ergebnis), zeitzone);
    const abweichung = Date.UTC(w.jahr, w.monat - 1, w.tag, w.stunde, w.minute) - geschaetzt;
    ergebnis -= abweichung;
  }
  return new Date(ergebnis);
}

function tagPlus(datumText, tage) {
  const [j, m, t] = datumText.split('-').map(Number);
  const d = new Date(Date.UTC(j, m - 1, t + tage));
  return d.toISOString().slice(0, 10);
}

// ---------- Feiertage für jedes Jahr ----------
// Steht für ein Jahr nichts in config/boersen.json, rechnet 'regel' (de/us/uk/fr) die Feiertage selbst aus.
// So stimmt der Börsenstatus auch in künftigen Jahren ohne Pflege. Eingetragene Jahre haben immer Vorrang.

const iso = (d) => d.toISOString().slice(0, 10);
const utc = (j, m, t) => new Date(Date.UTC(j, m - 1, t));

// Ostersonntag (gregorianisch, Gauß/Meeus)
export function ostersonntag(j) {
  const a = j % 19, b = Math.floor(j / 100), c = j % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const monat = Math.floor((h + l - 7 * m + 114) / 31);
  return utc(j, monat, ((h + l - 7 * m + 114) % 31) + 1);
}

const plusTage = (d, n) => new Date(d.getTime() + n * 86400000);
// n-ter Wochentag im Monat (n = -1: letzter)
function nterWochentag(j, m, wochentag, n) {
  if (n > 0) { const erster = utc(j, m, 1); return plusTage(erster, ((wochentag - erster.getUTCDay() + 7) % 7) + (n - 1) * 7); }
  const letzter = utc(j, m + 1, 0);
  return plusTage(letzter, -((letzter.getUTCDay() - wochentag + 7) % 7));
}
// US-Regel: Samstag → Freitag davor, Sonntag → Montag danach
const usBeobachtet = (d) => (d.getUTCDay() === 6 ? plusTage(d, -1) : d.getUTCDay() === 0 ? plusTage(d, 1) : d);
const werktag = (d) => d.getUTCDay() !== 0 && d.getUTCDay() !== 6;

export function regelFeiertage(regel, j) {
  const ostern = ostersonntag(j);
  const karfreitag = plusTage(ostern, -2);
  const ostermontag = plusTage(ostern, 1);
  const tage = [];
  const frueh = {};
  if (regel === 'de') tage.push(utc(j, 1, 1), karfreitag, ostermontag, utc(j, 5, 1), utc(j, 12, 24), utc(j, 12, 25), utc(j, 12, 26), utc(j, 12, 31));
  if (regel === 'fr') {
    tage.push(utc(j, 1, 1), karfreitag, ostermontag, utc(j, 5, 1), utc(j, 12, 25), utc(j, 12, 26));
    for (const d of [utc(j, 12, 24), utc(j, 12, 31)]) frueh[iso(d)] = '14:05';
  }
  if (regel === 'uk') {
    // Weihnachten/2. Feiertag/Neujahr am Wochenende → Ersatztag am nächsten Werktag
    const neujahr = utc(j, 1, 1);
    tage.push(werktag(neujahr) ? neujahr : nterWochentag(j, 1, 1, 1));
    tage.push(karfreitag, ostermontag, nterWochentag(j, 5, 1, 1), nterWochentag(j, 5, 1, -1), nterWochentag(j, 8, 1, -1));
    const w1 = utc(j, 12, 25), w2 = utc(j, 12, 26);
    if (werktag(w1) && werktag(w2)) tage.push(w1, w2);
    else if (w1.getUTCDay() === 6) tage.push(plusTage(w1, 2), plusTage(w1, 3)); // Sa/So → Mo/Di
    else if (w1.getUTCDay() === 0) tage.push(plusTage(w1, 1), plusTage(w1, 2)); // So/Mo → Mo + Di
    else tage.push(w1, plusTage(w1, 3)); // Fr/Sa → Fr + Mo
    for (const d of [utc(j, 12, 24), utc(j, 12, 31)]) frueh[iso(d)] = '12:30';
  }
  if (regel === 'us') {
    const neujahr = utc(j, 1, 1);
    if (neujahr.getUTCDay() !== 6) tage.push(usBeobachtet(neujahr)); // Samstag: kein Ersatztag im Vorjahr
    const unabh = utc(j, 7, 4), thanksgiving = nterWochentag(j, 11, 4, 4), weihnachten = utc(j, 12, 25);
    tage.push(nterWochentag(j, 1, 1, 3), nterWochentag(j, 2, 1, 3), karfreitag, nterWochentag(j, 5, 1, -1),
      usBeobachtet(utc(j, 6, 19)), usBeobachtet(unabh), nterWochentag(j, 9, 1, 1), thanksgiving, usBeobachtet(weihnachten));
    frueh[iso(plusTage(thanksgiving, 1))] = '13:00';
    if (werktag(utc(j, 12, 24)) && werktag(weihnachten)) frueh[iso(utc(j, 12, 24))] = '13:00';
    if (werktag(utc(j, 7, 3)) && werktag(unabh)) frueh[iso(utc(j, 7, 3))] = '13:00';
  }
  const feiertage = new Set(tage.filter(werktag).map(iso));
  for (const tag of Object.keys(frueh)) if (feiertage.has(tag) || !werktag(new Date(`${tag}T00:00:00Z`))) delete frueh[tag];
  return { feiertage, fruehschluss: frueh };
}

// Eingetragene Jahre gelten, sonst die Regel (falls vorhanden).
function jahrEingetragen(boerse, jahr) {
  return [...(boerse.feiertage || []), ...Object.keys(boerse.fruehschluss || {})].some((d) => d.startsWith(`${jahr}-`));
}

export function istFeiertag(boerse, datumText) {
  if ((boerse.feiertage || []).includes(datumText)) return true;
  const jahr = Number(datumText.slice(0, 4));
  return Boolean(boerse.regel) && !jahrEingetragen(boerse, jahr) && regelFeiertage(boerse.regel, jahr).feiertage.has(datumText);
}

export function fruehschlussAm(boerse, datumText) {
  if (boerse.fruehschluss?.[datumText]) return boerse.fruehschluss[datumText];
  const jahr = Number(datumText.slice(0, 4));
  if (!boerse.regel || jahrEingetragen(boerse, jahr)) return null;
  return regelFeiertage(boerse.regel, jahr).fruehschluss[datumText] || null;
}

function handelstag(boerse, datumText) {
  const [j, m, t] = datumText.split('-').map(Number);
  const wochentag = new Date(Date.UTC(j, m - 1, t)).getUTCDay();
  return wochentag !== 0 && wochentag !== 6 && !istFeiertag(boerse, datumText);
}

// Ergebnis: { offen: true, schliesst: Date, mittagspause? } oder { offen: false, oeffnet: Date, mittagspause?, feiertag? }
// Börsen mit Mittagspause (z. B. Tokio, Shanghai, Hongkong) haben 'pause': { "von": "11:30", "bis": "12:30" }.
export function boersenStatus(boerse, jetzt = new Date()) {
  const heute = wandzeit(jetzt, boerse.zeitzone).datum;
  if (handelstag(boerse, heute)) {
    const z = (uhr) => zeitpunktInZone(heute, uhr, boerse.zeitzone);
    const auf = z(boerse.oeffnung);
    const zu = z(fruehschlussAm(boerse, heute) || boerse.schluss);
    const fruehschluss = Boolean(fruehschlussAm(boerse, heute));
    const pauseVon = boerse.pause ? z(boerse.pause.von) : null;
    const pauseBis = boerse.pause ? z(boerse.pause.bis) : null;
    const mitPause = pauseVon && pauseBis && zu > pauseVon;
    if (jetzt < auf) return { offen: false, oeffnet: auf };
    if (mitPause && jetzt < pauseVon) return { offen: true, schliesst: pauseVon, mittagspause: true };
    if (mitPause && jetzt < pauseBis && zu > pauseBis) return { offen: false, oeffnet: pauseBis, mittagspause: true };
    if (jetzt < zu) return { offen: true, schliesst: zu, fruehschluss };
  }
  for (let i = 1; i <= 10; i++) {
    const tag = tagPlus(heute, i);
    if (handelstag(boerse, tag)) {
      return { offen: false, oeffnet: zeitpunktInZone(tag, boerse.oeffnung, boerse.zeitzone), feiertag: istFeiertag(boerse, heute) };
    }
  }
  return { offen: false, oeffnet: null };
}

export function countdown(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const zwei = (n) => String(n).padStart(2, '0');
  return `${h}:${zwei(Math.floor((s % 3600) / 60))}:${zwei(s % 60)}`;
}

export function kurzerTag(datum, zeitzone = 'Europe/Berlin') {
  return WOCHENTAGE[wandzeit(datum, zeitzone).wochentag];
}

// Text wie „Morgen 14:15“, „Heute 20:00“ oder „Do 29.10. 14:15“ (deutsche Zeit).
export function terminText(zeitpunkt, jetzt = new Date(), zeitzone = 'Europe/Berlin') {
  const z = wandzeit(zeitpunkt, zeitzone);
  const h = wandzeit(jetzt, zeitzone);
  const uhr = `${String(z.stunde).padStart(2, '0')}:${String(z.minute).padStart(2, '0')}`;
  if (z.datum === h.datum) return `Heute ${uhr}`;
  if (z.datum === tagPlus(h.datum, 1)) return `Morgen ${uhr}`;
  return `${WOCHENTAGE[z.wochentag]} ${String(z.tag).padStart(2, '0')}.${String(z.monat).padStart(2, '0')}. ${uhr}`;
}

// WMO-Wettercodes (Open-Meteo) → Symbol und Text.
export function wetterSymbol(code, tag = true) {
  if (code === 0) return [tag ? '☀️' : '🌙', 'klar'];
  if (code <= 2) return [tag ? '🌤️' : '☁️', 'leicht bewölkt'];
  if (code === 3) return ['☁️', 'bedeckt'];
  if (code <= 48) return ['🌫️', 'Nebel'];
  if (code <= 57) return ['🌦️', 'Nieselregen'];
  if (code <= 67) return ['🌧️', 'Regen'];
  if (code <= 77) return ['🌨️', 'Schnee'];
  if (code <= 82) return ['🌧️', 'Regenschauer'];
  if (code <= 86) return ['🌨️', 'Schneeschauer'];
  if (code <= 99) return ['⛈️', 'Gewitter'];
  return ['🌡️', ''];
}
