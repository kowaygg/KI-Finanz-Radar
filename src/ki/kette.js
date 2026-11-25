// Ausweichkette: probiert die Dienste der Reihe nach. Ist einer am Limit (429) oder fällt aus,
// springt automatisch der nächste ein. Schlüssel kommen nur aus Umgebungsvariablen und werden nie ausgegeben.

import { jsonAusText } from './pruefen.js';

export class KiFehler extends Error {
  constructor(meldung, { status, limit = false, modellFehlt = false } = {}) {
    super(meldung);
    this.status = status;
    this.limit = limit;
    this.modellFehlt = modellFehlt;
  }
}

async function antwortPruefen(antwort) {
  if (antwort.ok) return antwort.json();
  const status = antwort.status;
  // Fehlertext nicht ungeprüft übernehmen (könnte Daten enthalten) – nur der Status zählt.
  await antwort.text().catch(() => '');
  throw new KiFehler(`HTTP ${status}`, { status, limit: status === 429, modellFehlt: status === 404 });
}

async function geminiFragen({ adresse, modell, schluessel, anweisung, nachricht, timeoutMs, holen }) {
  const antwort = await holen(`${adresse}/models/${encodeURIComponent(modell)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': schluessel },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: anweisung }] },
      contents: [{ role: 'user', parts: [{ text: nachricht }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 16384 },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const daten = await antwortPruefen(antwort);
  const kandidat = daten?.candidates?.[0];
  // Abgeschnittene oder blockierte Antworten klar benennen (hilft bei der Fehlersuche im Wartungsbericht).
  if (kandidat?.finishReason && kandidat.finishReason !== 'STOP') throw new KiFehler(`Antwort unvollständig (${kandidat.finishReason})`);
  const teile = kandidat?.content?.parts || [];
  return teile.filter((t) => !t.thought).map((t) => t.text || '').join('');
}

async function openaiFragen({ adresse, modell, schluessel, anweisung, nachricht, timeoutMs, holen, parameter = {} }) {
  const antwort = await holen(`${adresse}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${schluessel}` },
    body: JSON.stringify({
      // Dienst-eigene Zusatzwerte aus config/ki.json (z. B. Groq: wenig „Nachdenken“, damit 25 Meldungen ins Limit passen)
      ...parameter,
      model: modell,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: anweisung },
        { role: 'user', content: nachricht },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const daten = await antwortPruefen(antwort);
  const wahl = daten?.choices?.[0];
  if (wahl?.finish_reason && wahl.finish_reason !== 'stop') throw new KiFehler(`Antwort unvollständig (${wahl.finish_reason})`);
  return wahl?.message?.content || '';
}

const FRAGEN = { gemini: geminiFragen, openai: openaiFragen };

// Google schaltet Gemini-Modelle regelmäßig ab. Sind ALLE eingetragenen Modelle weg (404), sucht die App selbst
// die aktuellen „Flash“-Modelle (neueste zuerst, stabile vor Vorschau-Versionen) – so läuft sie ohne Pflege weiter.
export function geminiErsatzAuswaehlen(liste, bekannte = []) {
  const version = (name) => (name.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1];
  return (liste || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => String(m.name || '').replace(/^models\//, ''))
    .filter((name) => /^gemini-\d+(\.\d+)?-flash/.test(name) && !/(image|tts|audio|live|embed|thinking|exp)/.test(name))
    .filter((name) => !bekannte.includes(name))
    .sort((a, b) => (Number(version(b)) - Number(version(a))) || (a.includes('preview') - b.includes('preview')) || (a.includes('lite') - b.includes('lite')))
    .slice(0, 4);
}

async function geminiModelleSuchen({ adresse, schluessel, holen, timeoutMs }) {
  const antwort = await holen(`${adresse}/models?pageSize=200`, { headers: { 'x-goog-api-key': schluessel }, signal: AbortSignal.timeout(timeoutMs) });
  const daten = await antwortPruefen(antwort);
  return daten?.models || [];
}

export function ketteErstellen(kiEinstellungen, { umgebung = process.env, holen = fetch } = {}) {
  const dienste = kiEinstellungen.kette
    .map((d) => ({ ...d, modelle: [...d.modelle], schluessel: umgebung[d.schluesselVariable] || '' }))
    .filter((d) => d.schluessel && FRAGEN[d.typ]);
  const erschoepft = new Set();
  const fehlendeModelle = new Set(); // abgeschaltet oder am Limit
  const abgeschaltet = new Set(); // 404: Modell gibt es nicht mehr
  const gesucht = new Set();
  const protokoll = [];

  // Nur wenn ALLE Modelle eines Gemini-Dienstes abgeschaltet sind (404) – höchstens einmal pro Lauf.
  async function ersatzSuchen(dienst) {
    if (dienst.typ !== 'gemini' || gesucht.has(dienst.name)) return;
    if (!dienst.modelle.every((m) => abgeschaltet.has(`${dienst.name}/${m}`))) return;
    gesucht.add(dienst.name);
    try {
      const liste = await geminiModelleSuchen({ adresse: dienst.adresse, schluessel: dienst.schluessel, holen, timeoutMs: kiEinstellungen.timeoutSekunden * 1000 });
      const ersatz = geminiErsatzAuswaehlen(liste, dienst.modelle);
      dienst.modelle.push(...ersatz);
      protokoll.push({
        dienst: dienst.name, modell: 'Modellsuche', ok: ersatz.length > 0,
        grund: ersatz.length ? `eingetragene Modelle abgeschaltet – automatisch gefunden: ${ersatz.join(', ')}` : 'keine passenden Modelle gefunden',
      });
    } catch (fehler) {
      protokoll.push({ dienst: dienst.name, modell: 'Modellsuche', ok: false, grund: fehler.message });
    }
  }

  async function fragen(anweisung, nachricht) {
    for (const dienst of dienste) {
      if (erschoepft.has(dienst.name)) continue;
      // Die Liste kann während der Schleife wachsen (automatisch gefundene Ersatzmodelle).
      for (let nr = 0; nr < dienst.modelle.length; nr++) {
        const modell = dienst.modelle[nr];
        if (!fehlendeModelle.has(`${dienst.name}/${modell}`)) {
          try {
            const text = await FRAGEN[dienst.typ]({
              adresse: dienst.adresse, modell, schluessel: dienst.schluessel, anweisung, nachricht, parameter: dienst.parameter,
              timeoutMs: kiEinstellungen.timeoutSekunden * 1000, holen,
            });
            const json = jsonAusText(text);
            if (!json) throw new KiFehler('keine gültige JSON-Antwort');
            protokoll.push({ dienst: dienst.name, modell, ok: true });
            return { json, dienst: dienst.name, modell };
          } catch (fehler) {
            const grund = fehler.name === 'TimeoutError' ? 'Zeitüberschreitung' : fehler.message;
            protokoll.push({ dienst: dienst.name, modell, ok: false, grund });
            // Schlüssel ungültig/gesperrt → ganzer Dienst fällt für diesen Lauf aus.
            if (fehler.status === 401 || fehler.status === 403) { erschoepft.add(dienst.name); break; }
            // Modell abgeschaltet oder am Limit (jedes Modell hat eigenes Kontingent) → für diesen Lauf überspringen.
            // Überlastet (503) zählt genauso – sonst würde jede weitere Anfrage im Lauf erst wieder dort anklopfen.
            if (fehler.modellFehlt || fehler.limit || fehler.status === 503) fehlendeModelle.add(`${dienst.name}/${modell}`);
            if (fehler.modellFehlt) abgeschaltet.add(`${dienst.name}/${modell}`);
            // Sonst (überlastet, Zeitüberschreitung, kaputtes JSON): nächstes Modell, danach nächster Dienst.
          }
        }
        // Letztes Modell durch: sind alle abgeschaltet, Ersatz suchen (hängt neue Modelle an die Liste an).
        if (nr === dienst.modelle.length - 1) await ersatzSuchen(dienst);
      }
    }
    return null; // alle Dienste am Limit oder gestört → später nachholen
  }

  return { fragen, protokoll, verfuegbar: dienste.map((d) => d.name) };
}
