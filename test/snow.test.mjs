// Tests neige : journal prévision/mesure et chemins d'échec des deux scripts.
// Règle testée : en saison, toute source muette ou refusée rend le run ROUGE
// (code de sortie 1) ; un run qui fonctionne sort en 0.
// Les scripts tournent en DRY_RUN avec un fetch simulé : rien n'est envoyé ni
// écrit, et le résultat ne dépend pas de la météo du jour.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { journaliserPrevision, journaliserMesures, lire, rapport } from '../snow-qa.mjs';
import { rapportTemperature } from '../snow-conversion.mjs';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
const MOCK = join(RACINE, 'test', 'helpers', 'mock-fetch.mjs');
// Horloge forcée (D-009) : HORLOGE_TEST dans l'env d'un script lancé fixe son « maintenant ».
const HORLOGE = 'file:///' + join(RACINE, 'test', 'helpers', 'horloge.mjs').replace(/\\/g, '/');

// cwd = dossier temporaire vide : un script qui écrirait malgré DRY_RUN le
// ferait là (le test « aucun fichier écrit » le voit), jamais dans le vrai
// journal du dépôt.
function lancer(script, mock, env = {}, etat = null, fichiers = {}, { sansMesure = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'neige-run-'));
  const fichierEtat = join(dir, 'snow-forecast-alerted.json');
  try {
    if (etat !== null) writeFileSync(fichierEtat, etat);
    for (const [f, texte] of Object.entries(fichiers)) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), texte);
    }
    const r = spawnSync(process.execPath,
      ['--import', HORLOGE, '--import', 'file:///' + MOCK.replace(/\\/g, '/'), join(RACINE, script)], {
        cwd: dir, encoding: 'utf8',
        env: { ...process.env, DRY_RUN: 'true', IGNORER_SAISON: 'true',
          SEUIL_CM: '10', NTFY_TOPIC_NEIGE: '', SILENCE_NOCTURNE: '', HAUSSE_PCT: '', MOCK_MSL: 'ok',
          GITHUB_OUTPUT: '', GITHUB_STEP_SUMMARY: '', RELANCE: '', RUN_ORIGINE: '',
          MOCK_FETCH: typeof mock === 'string' ? mock : JSON.stringify(mock), ...env },
      });
    return {
      code: r.status, out: r.stdout + r.stderr, fichiers: readdirSync(dir),
      etat: existsSync(fichierEtat) ? readFileSync(fichierEtat, 'utf8') : null,
      journal: existsSync(join(dir, 'data/neige.csv')) ? readFileSync(join(dir, 'data/neige.csv'), 'utf8') : '',
      ecran: existsSync(join(dir, 'data/neige-ecran.json')) ? JSON.parse(readFileSync(join(dir, 'data/neige-ecran.json'), 'utf8')) : null,
      alertes: existsSync(join(dir, 'data/alertes-neige.csv')) ? readFileSync(join(dir, 'data/alertes-neige.csv'), 'utf8') : '',
      qa: existsSync(join(dir, 'data/alertes-neige-qa.csv')) ? readFileSync(join(dir, 'data/alertes-neige-qa.csv'), 'utf8') : '',
      hs: existsSync(join(dir, 'data/neige-hs.csv')) ? readFileSync(join(dir, 'data/neige-hs.csv'), 'utf8') : '',
      mesure: !sansMesure && existsSync(join(dir, 'data/neige-mesure.json')) ? JSON.parse(readFileSync(join(dir, 'data/neige-mesure.json'), 'utf8')) : null,
      sources: ['annoncee', 'fraiche'].map((n) => join(dir, `data/sources-neige-${n}.json`))
        .map((p) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null)),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Jour civil suisse, `decalage` jours de calendrier après `base` (ms ; maintenant par défaut).
// Pas « + 24 h » : un jour de changement d'heure a 23 ou 25 heures (D-009).
const jourLocal = (decalage = 0, base = Date.now()) => {
  const j = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(base));
  const d = new Date(`${j}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + decalage);
  return d.toISOString().slice(0, 10);
};
const jourLocalA = jourLocal;

// ---- journal --------------------------------------------------------------

test('journal : prévisions, mesures dédoublonnées, rapport J-1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neige-'));
  const fichier = join(dir, 'neige.csv');
  try {
    const t0 = new Date('2026-11-06T16:00:00Z');
    assert.equal(journaliserPrevision('2026-11-06', ['2026-11-06', '2026-11-07', '2026-11-08'],
      [0, 8.4, null], { fichier, maintenant: t0 }), 2);   // null ignoré
    // mêmes mesures renvoyées deux fois : écrites une seule fois
    const m = [{ jour: '2026-11-07', cm: 3 }, { jour: '2026-11-08', cm: 8.6 }];
    assert.equal(journaliserMesures(m, { fichier }), 2);
    assert.equal(journaliserMesures(m, { fichier }), 0);
    // valeur révisée : réécrite
    assert.equal(journaliserMesures([{ jour: '2026-11-08', cm: 9 }], { fichier }), 1);
    const l = lire(fichier);
    assert.equal(l.find((x) => x.source === 'prev' && x.jour === '2026-11-07').echeance_j, 1);
    const r = rapport(l);
    assert.match(r, /2026-11-07 {2}8\.4 \| 3\.0 \| 9\.0/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- alerte annoncée (Open-Meteo) ----------------------------------------

// passes = valeurs des jours precedents, du plus ancien a hier (past_days).
// Horaire (D-005) : toute la neige du jour tombe à midi à −5 °C (part neige 1), en mm
// tels que la conversion redonne exactement la valeur ; null = jour sans données.
// snowfall_sum (0,7 fixe, information) = la même valeur.
// `base` (ms) : horloge du script lancé, si elle est forcée (HORLOGE_TEST).
const prev = (neige, unite = 'mm', passes = [], base = Date.now()) => {
  const valeurs = [...passes, ...neige];
  const time = [...passes.map((_, i) => jourLocal(i - passes.length, base)), ...neige.map((_, i) => jourLocal(i, base))];
  const h = { time: [], precipitation: [], temperature_2m: [] };
  time.forEach((d, i) => {
    for (let k = 0; k < 24; k++) {
      h.time.push(`${d}T${String(k).padStart(2, '0')}:00`);
      const v = valeurs[i];
      h.precipitation.push(v == null ? null : k === 12 ? v / rapportTemperature(-5) : 0);
      h.temperature_2m.push(-5);
    }
  });
  return { body: {
    daily_units: { snowfall_sum: 'cm' },
    hourly_units: { precipitation: unite, temperature_2m: '°C' },
    daily: { time, snowfall_sum: valeurs },
    hourly: h,
  } };
};

const REEL = { DRY_RUN: 'false', NTFY_TOPIC_NEIGE: 'x' };
const etatDe = (debut, fin, total, annule = false) => JSON.stringify({ episodes: [
  { debut: jourLocal(debut), fin: jourLocal(fin), total, duree: fin - debut + 1, annule },
] });

test('annoncée : HTTP 400 -> rouge', () => {
  const r = lancer('snow-forecast-alert.mjs', { status: 400, body: { error: true, reason: 'invalid String value' } });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /HTTP 400/);
});
test('annoncée : erreur réseau -> rouge', () => {
  assert.equal(lancer('snow-forecast-alert.mjs', 'network-error').code, 1);
});
test('annoncée : un raté réseau puis réponse -> vert, raté au journal', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 0, 0]), { MOCK_RATES: '1' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Raté sur https:\/\/api\.open-meteo\.com \(fetch failed/);
  assert.match(r.out, /À notifier : 1/);
});
test('annoncée : deux ratés réseau -> rouge', () => {
  assert.equal(lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 0, 0]), { MOCK_RATES: '2' }).code, 1);
});
test('annoncée : unité inattendue -> rouge', () => {
  assert.equal(lancer('snow-forecast-alert.mjs', prev([0, 5], 'cm')).code, 1);
});
test('annoncée : réponse vide -> rouge', () => {
  assert.equal(lancer('snow-forecast-alert.mjs', { body: { daily_units: { snowfall_sum: 'cm' }, daily: {} } }).code, 1);
});
test('annoncée : snowfall_sum absent -> avertissement, vert (journal seulement depuis D-005)', () => {
  const m = prev([0, 5]);
  delete m.body.daily.snowfall_sum;
  const r = lancer('snow-forecast-alert.mjs', m);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /AVERTISSEMENT snowfall_sum \(journal\)/);
});
test('annoncée : snowfall_sum tout à null -> rouge', () => {
  assert.equal(lancer('snow-forecast-alert.mjs', prev([null, null, null])).code, 1);
});
test('annoncée : JSON invalide -> rouge', () => {
  assert.equal(lancer('snow-forecast-alert.mjs', { body: 'pas du json' }).code, 1);
});
test('annoncée : épisode de 12 cm -> vert, 1 alerte à notifier', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 0, 0]));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Prévisions journalières/);
  assert.match(r.out, /À notifier : 1/);
});
test('annoncée : rien de prévu -> vert, rien à notifier', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 0, 0.2, 0, 0]));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /À notifier : 0/);
});

test('annoncée : valeurs nulles dans le passé seul -> vert', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 0, 0, 0, 0], 'mm', [null, null]));
  assert.equal(r.code, 0, r.out);
});
test('annoncée : passé renseigné mais avenir tout à null -> rouge', () => {
  assert.equal(lancer('snow-forecast-alert.mjs', prev([null, null], 'mm', [5, 5])).code, 1);
});
test('annoncée : envoi réel d\'une nouvelle alerte, état écrit, second run muet', () => {
  const m = prev([0, 7, 5, 0, 0]);
  const r = lancer('snow-forecast-alert.mjs', m, REEL);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Neige annoncée/);
  const e = JSON.parse(r.etat);
  assert.deepEqual([e.episodes[0].debut, e.episodes[0].total, e.episodes[0].duree],
    [jourLocal(1), 12, 2]);
  const r2 = lancer('snow-forecast-alert.mjs', m, REEL, r.etat);
  assert.match(r2.out, /À notifier : 0/);
  assert.doesNotMatch(r2.out, /ntfy →/);
  assert.equal(r2.etat, r.etat, 'état inchangé : pas de commit inutile');
});
test('annoncée : +5 cm -> « revue à la hausse »', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 10, 7, 0, 0]), REEL, etatDe(1, 2, 12));
  assert.match(r.out, /ntfy → Neige revue à la hausse/);
  assert.equal(JSON.parse(r.etat).episodes[0].total, 17);
});
test('annoncée : +2 cm -> rien', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 8, 6, 0, 0]), REEL, etatDe(1, 2, 12));
  assert.match(r.out, /À notifier : 0/);
});
test('annoncée : HAUSSE_CM abaissé -> +2 cm suffit', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 8, 6, 0, 0]),
    { ...REEL, HAUSSE_CM: '2', HAUSSE_PCT: '0' }, etatDe(1, 2, 12));
  assert.match(r.out, /ntfy → Neige revue à la hausse/);
});
// Série du 13-14/11/2026 (D-001) : pas = max(5 cm, 30 % de la dernière alerte).
test('annoncée : 37 -> 44 cm, sous le pas de 30 % -> rien', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 20, 24, 0, 0]), REEL, etatDe(1, 2, 37));
  assert.match(r.out, /À notifier : 0/);
  assert.match(r.out, /hausse 5 cm ou 30 %/);
});
test('annoncée : 37 -> 59 cm -> « revue à la hausse », comparé à la dernière alerte', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 29, 30, 0, 0]), REEL, etatDe(1, 2, 37));
  assert.match(r.out, /ntfy → Neige revue à la hausse/);
  assert.match(r.out, /59 cm cumulés \(37 cm à la dernière alerte\)/);
});
test('annoncée : HAUSSE_PCT absurde -> rouge, défaut 30 %', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 20, 24, 0, 0]), { ...REEL, HAUSSE_PCT: '300' }, etatDe(1, 2, 37));
  assert.equal(r.code, 1);
  assert.match(r.out, /Variable invalide : HAUSSE_PCT = 300/);
  assert.match(r.out, /À notifier : 0/);
});
test('annoncée : silence nocturne -> rien envoyé, état gardé, run vert', () => {
  const etat = etatDe(1, 2, 12);
  const r = lancer('snow-forecast-alert.mjs', prev([0, 10, 7, 0, 0]),
    { ...REEL, SILENCE_NOCTURNE: '1', SILENCE_HORLOGE: '2026-11-16T23:00:00Z' }, etat);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Silence nocturne : « Neige revue à la hausse — Les Collines » retenu, réévalué au réveil \(Ma 17\.11 08:00\)/);
  assert.doesNotMatch(r.out, /ntfy →/);
  assert.equal(r.etat, etat, "état inchangé : l'alerte repart au réveil");
});
test('annoncée : message parti -> journalisé pour le verdict QA (D-003)', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 10, 7, 0, 0]), REEL, etatDe(1, 2, 12));
  assert.match(r.out, /ntfy → Neige revue à la hausse/);
  const [entete, ligne, ...reste] = r.alertes.trim().split('\n');
  assert.equal(entete, 'envoye_le,type,debut,fin,annonce_cm,avant_cm,echeance_j,seuil_cm,source');
  assert.deepEqual(reste, []);
  assert.match(ligne, new RegExp(`^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\dZ,hausse,${jourLocal(1)},${jourLocal(2)},17,12,1,10,icon$`));
});
test('annoncée : retenu par le silence, ntfy en panne ou seuil forcé -> rien au journal QA', () => {
  const nuit = lancer('snow-forecast-alert.mjs', prev([0, 10, 7, 0, 0]),
    { ...REEL, SILENCE_NOCTURNE: '1', SILENCE_HORLOGE: '2026-11-16T23:00:00Z' }, etatDe(1, 2, 12));
  assert.match(nuit.out, /Silence nocturne/);
  assert.equal(nuit.alertes, '');
  const panne = lancer('snow-forecast-alert.mjs', prev([0, 10, 7, 0, 0]),
    { ...REEL, MOCK_NTFY_STATUS: '500' }, etatDe(1, 2, 12));
  assert.equal(panne.code, 1);
  assert.equal(panne.alertes, '');
  const force = lancer('snow-forecast-alert.mjs', prev([0, 3, 0, 0, 0]), { ...REEL, SEUIL_FORCE: '1', SEUIL_CM: '1' });
  assert.match(force.out, /ntfy → Neige annoncée/);
  assert.equal(force.alertes, '');
});
test('annoncée : annulation journalisée avec la plage annulée', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 0, 0, 0, 0]), REEL, etatDe(1, 2, 30));
  assert.match(r.out, /ntfy → Annulé/);
  assert.match(r.alertes, new RegExp(`,annule,${jourLocal(1)},${jourLocal(2)},0,30,1,10,icon\n$`));
});
test('annoncée : silence actif mais de jour -> envoyé', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 10, 7, 0, 0]),
    { ...REEL, SILENCE_NOCTURNE: '1', SILENCE_HORLOGE: '2026-11-16T09:00:00Z' }, etatDe(1, 2, 12));
  assert.match(r.out, /ntfy → Neige revue à la hausse/);
});
test('annoncée : un jour de plus -> « prolongé »', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 3, 0]), REEL, etatDe(1, 2, 12));
  assert.match(r.out, /ntfy → Épisode de neige prolongé/);
  assert.match(r.out, /15 cm cumulés \(12 cm sur 2 j à la dernière alerte\)/);
});
test('annoncée : forte baisse avec un jour de plus -> « revue à la baisse », pas « prolongé »', () => {
  // Cas réel du 13/11/2026 : 64 cm sur 2 j annoncés, puis 28 cm sur 3 j (D-002).
  const r = lancer('snow-forecast-alert.mjs', prev([0, 7, 9, 12, 0]), REEL, etatDe(1, 2, 64));
  assert.match(r.out, /ntfy → Neige revue à la baisse/);
  assert.doesNotMatch(r.out, /prolongé/);
  assert.match(r.out, /28 cm cumulés \(64 cm à la dernière alerte, \w\w \d\d\.\d\d → \w\w \d\d\.\d\d\)/);
  assert.equal(JSON.parse(r.etat).episodes[0].total, 28);
});
test('annoncée : baisse sous le pas -> rien (37 -> 30 cm, pas 11,1)', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 15, 15, 0, 0]), REEL, etatDe(1, 2, 37));
  assert.match(r.out, /À notifier : 0/);
});
test('annoncée : nouvelle sur le seul dernier jour de l\'horizon -> rien, écran plein', () => {
  // Cas réel du 12/11/2026 : 7,8 cm à J+3, 56,6 cm à J+4 (D-002).
  const r = lancer('snow-forecast-alert.mjs', prev([0, 0, 0, 8, 57]), REEL);
  assert.match(r.out, /À notifier : 0/);
  assert.equal(r.ecran.episode.cm, 65, 'l\'écran garde le cumul complet');
});
test('annoncée : nouvelle qui tient sans le dernier jour -> envoyée avec le cumul complet', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 0, 6, 5, 20]), REEL);
  assert.match(r.out, /ntfy → Neige annoncée/);
  assert.match(r.out, /31 cm cumulés/);
});
test('annoncée : requête avec le bon modèle et les jours passés', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 0, 0, 0, 0]));
  assert.match(r.out, /models=meteoswiss_icon_seamless/);
  assert.match(r.out, /past_days=7/);
  assert.match(r.out, /forecast_days=5/);
});
test('annoncée : le journal ne reçoit que les jours à venir', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([1, 2, 0, 0, 0], 'mm', [9, 9]), { ...REEL, SEUIL_CM: '999' });
  assert.equal(r.code, 0, r.out);
  const lignes = r.journal.trim().split('\n').slice(1).filter((l) => l.split(',')[5] === 'icon');
  assert.equal(lignes.length, 5);
  assert.ok(lignes.every((l) => l.split(',')[2] >= jourLocal()), r.journal);
});
test('annoncée : écran écrit avec le chiffre de l\'alerte, pas en DRY_RUN ni seuil forcé', () => {
  const m = prev([0, 7, 5, 0, 0]);
  const r = lancer('snow-forecast-alert.mjs', m, REEL);
  assert.deepEqual(r.ecran.episode, { cm: 12, de: jourLocal(1), a: jourLocal(2), ok: true });
  assert.equal(r.ecran.lieu, 'Les Collines');
  assert.match(r.ecran.maj, /^\d{12}$/);
  assert.match(r.out, /12 cm cumulés/);
  assert.equal(lancer('snow-forecast-alert.mjs', m).ecran, null);
  assert.equal(lancer('snow-forecast-alert.mjs', m, { ...REEL, SEUIL_FORCE: '1' }).ecran, null);
});
test('annoncée : variable AFFICHAGE_CM lue', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 3, 0, 0, 0]), { ...REEL, AFFICHAGE_CM: '2' });
  assert.deepEqual([r.ecran.min, r.ecran.episode.cm, r.ecran.episode.ok], [2, 3, false]);
  assert.equal(lancer('snow-forecast-alert.mjs', prev([0, 3, 0, 0, 0]), REEL).ecran.episode, null);
});
test('annoncée : journal complet, modèle court et long séparés', () => {
  const m = prev([0, 7, 5, 0, 0]);
  m.body.daily.precipitation_sum = [0, 10, 8, 0, 0];
  m.body.daily.rain_sum = [0, 0, 1, 0, 0];
  m.body.daily.temperature_2m_mean = [-1, -4, -2, 0, 1];
  m.body.daily.snowfall_sum = [0, 9, 6, 0, 0];   // 0,7 fixe : en information, colonne cm_fixe
  const r = lancer('snow-forecast-alert.mjs', m, { ...REEL, SEUIL_CM: '999' });
  const lignes = r.journal.trim().split('\n');
  assert.equal(lignes[0], 'run,source,jour,cm,echeance_j,modele,mm,pluie_mm,t_moy,station,hs,cm_fixe');
  assert.ok(lignes.some((l) => l.endsWith(`prev,${jourLocal(2)},5,2,icon,8,1,-2,,,6`)), r.journal);
  assert.match(r.journal, /,long,/);
  assert.match(r.out, /horizon long : 5/);
});
test('annoncée : annexes alignées sur les jours à venir, malgré les jours passés', () => {
  const m = prev([1, 2], 'mm', [9]);
  m.body.daily.precipitation_sum = [90, 10, 20];
  m.body.daily.rain_sum = [0, 0, 1];
  m.body.daily.temperature_2m_mean = [-9, -1, -2];
  const r = lancer('snow-forecast-alert.mjs', m, { ...REEL, SEUIL_CM: '999' });
  assert.ok(r.journal.includes(`prev,${jourLocal()},1,0,icon,10,0,-1,,`), r.journal);
  assert.ok(r.journal.includes(`prev,${jourLocal(1)},2,1,icon,20,1,-2,,`), r.journal);
});
test('annoncée : colonnes annexes demandées à l\'API', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 0, 0, 0, 0]));
  assert.match(r.out, /daily=snowfall_sum,precipitation_sum,rain_sum,temperature_2m_mean/);
});
test('annoncée : panne du journal long -> avertissement, vert, alerte partie et écran écrit', () => {
  for (const long of ['{"status":503,"body":{}}', '{"body":{"daily":{"time":["2026-11-08"]}}}']) {
    const r = lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 0, 0]), { ...REEL, MOCK_LONG: long });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /AVERTISSEMENT journal neige horizon long/);
    assert.match(r.out, /ntfy → Neige annoncée/);
    assert.equal(r.ecran.episode.cm, 12);
  }
});
test('annoncée : sortie ecran_change seulement si l\'épisode change', () => {
  const sortie = join(tmpdir(), `sortie-${process.pid}.txt`);
  writeFileSync(sortie, '');
  const m = prev([0, 7, 5, 0, 0]);
  lancer('snow-forecast-alert.mjs', m, { ...REEL, GITHUB_OUTPUT: sortie });
  const lu = readFileSync(sortie, 'utf8');
  rmSync(sortie);
  assert.match(lu, /ecran_change=true/);
});
test('annoncée : second run identique -> ecran_change=false', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neige-chaine-'));
  const sortie = join(dir, 'sortie.txt');
  const m = prev([0, 7, 5, 0, 0]);
  const env = { ...process.env, DRY_RUN: 'false', IGNORER_SAISON: 'true', SEUIL_CM: '10',
    NTFY_TOPIC_NEIGE: 'x', MOCK_FETCH: JSON.stringify(m), GITHUB_OUTPUT: sortie };
  const run = () => spawnSync(process.execPath,
    ['--import', 'file:///' + MOCK.replace(/\\/g, '/'), join(RACINE, 'snow-forecast-alert.mjs')],
    { cwd: dir, encoding: 'utf8', env });
  try {
    run();
    writeFileSync(sortie, '');
    assert.equal(run().status, 0);
    assert.match(readFileSync(sortie, 'utf8'), /ecran_change=false/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('annoncée : l\'écran suit les décisions, épisode scindé compris (script complet)', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 9, 0, 9, 0]), REEL, etatDe(1, 3, 12));
  assert.match(r.out, /18 cm cumulés/);
  assert.equal(r.ecran.episode.cm, 18);
  assert.equal(r.ecran.episode.ok, true);
});
test('annoncée : alerte envoyée avant le journal long, avec un délai maximal', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 0, 0]), REEL);
  assert.ok(r.out.indexOf('ntfy →') < r.out.indexOf('horizon long'), r.out);
  // Le délai maximal vient de reseau.mjs, utilisé pour tous les appels.
  assert.ok(readFileSync(join(RACINE, 'snow-forecast-alert.mjs'), 'utf8').includes('fetchEssai(long)'));
  assert.ok(readFileSync(join(RACINE, 'reseau.mjs'), 'utf8').includes('AbortSignal.timeout'));
});
test('annoncée : écran daté du run', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 0, 0]), REEL);
  const maj = r.ecran.maj;
  const d = Date.UTC(+maj.slice(0, 4), +maj.slice(4, 6) - 1, +maj.slice(6, 8), +maj.slice(8, 10), +maj.slice(10, 12));
  assert.ok(Math.abs(Date.now() - d) < 5 * 60e3, maj);
  assert.equal(r.ecran.jour, jourLocal());
});
test('annoncée : AFFICHAGE_CM absurde -> rouge', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 0, 0, 0, 0]), { ...REEL, AFFICHAGE_CM: '0' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /Variable invalide/);
});
test('annoncée : la requête longue n\'a ni modèle ni past_days, sur 16 jours', () => {
  const urls = join(tmpdir(), `urls-${process.pid}.log`);
  writeFileSync(urls, '');
  const r = lancer('snow-forecast-alert.mjs', prev([0, 0, 0, 0, 0]), { ...REEL, SEUIL_CM: '999', MOCK_URLS: urls });
  assert.equal(r.code, 0, r.out);
  const liste = readFileSync(urls, 'utf8').trim().split('\n').filter((u) => u.includes('open-meteo'));
  rmSync(urls);
  assert.equal(liste.length, 2);
  assert.match(liste[1], /forecast_days=16/);
  assert.doesNotMatch(liste[1], /models=|past_days=|hourly=/);
  assert.match(liste[0], /hourly=precipitation,temperature_2m/);
});
test('annoncée : annonce déplacée -> un seul message « décalée »', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 0, 7, 5, 0]), REEL, etatDe(0, 1, 12));
  assert.match(r.out, /ntfy → Neige décalée/);
  assert.doesNotMatch(r.out, /ntfy → (Annulé|Neige annoncée)/);
});
test('annoncée : neige tombée, trace aujourd\'hui, premier run -> pas d\'alerte', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([1.2, 0, 0, 0, 0], 'mm', [20]), REEL);
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /ntfy →/);
});
test('annoncée : variables de marge et de prolongation lues', () => {
  const m = prev([0, 4, 5, 0, 0]);                 // 9 cm, seuil 10
  assert.doesNotMatch(lancer('snow-forecast-alert.mjs', m, REEL, etatDe(1, 2, 12)).out, /ntfy →/);
  assert.match(lancer('snow-forecast-alert.mjs', m, { ...REEL, MARGE_CM: '0' }, etatDe(1, 2, 12)).out, /ntfy → Annulé/);
  const p = prev([0, 7, 5, 1, 0]);
  assert.doesNotMatch(lancer('snow-forecast-alert.mjs', p, REEL, etatDe(1, 2, 12)).out, /ntfy →/);
  assert.match(lancer('snow-forecast-alert.mjs', p, { ...REEL, PROLONGE_MIN_CM: '1' }, etatDe(1, 2, 12)).out, /prolongé/);
});
test('annoncée : réglages absurdes -> rouge, défauts appliqués', () => {
  const m = prev([0, 7, 5, 0, 0]);
  for (const env of [{ HAUSSE_CM: '0' }, { MARGE_CM: '10' }, { MARGE_CM: '-1' }, { PROLONGE_MIN_CM: '-1' }]) {
    const r = lancer('snow-forecast-alert.mjs', m, { ...REEL, ...env }, etatDe(1, 2, 12));
    assert.equal(r.code, 1, JSON.stringify(env));
    assert.match(r.out, /Variable invalide/);
    assert.doesNotMatch(r.out, /ntfy →/);
  }
});
test('annoncée : valeur inconnue dans la plage -> pas d\'annulation à l\'aveugle', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 2, 0, 0, 0], 'mm', [null]), REEL, etatDe(-1, 1, 12));
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /ntfy →/);
});
test('annoncée : épisode fini gardé en mémoire tant qu\'il est dans la série', () => {
  const etat = etatDe(-3, -3, 20);
  const r = lancer('snow-forecast-alert.mjs', prev([0, 0, 0, 0, 0], 'mm', [20, 0, 0]), REEL, etat);
  assert.equal(r.etat, etat, 'état inchangé');
});
test('annoncée : seuil forcé -> pas de « décalée » non plus', () => {
  const etat = etatDe(0, 1, 12);
  const r = lancer('snow-forecast-alert.mjs', prev([0, 0, 0, 7, 5]),
    { ...REEL, SEUIL_FORCE: '10' }, etat);
  assert.doesNotMatch(r.out, /décalée/);
  assert.equal(r.etat, etat);
});
test('annoncée : sous le seuil -> annulation unique', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 3, 2, 0, 0]), REEL, etatDe(1, 2, 12));
  assert.match(r.out, /ntfy → Annulé — neige/);
  assert.equal(JSON.parse(r.etat).episodes[0].annule, true);
  const r2 = lancer('snow-forecast-alert.mjs', prev([0, 3, 2, 0, 0]), REEL, r.etat);
  assert.doesNotMatch(r2.out, /ntfy →/);
});
test('annoncée : épisode en cours, jours passés comptés -> pas de fausse annulation', () => {
  // Alerte hier sur hier + aujourd'hui (12 cm), aujourd'hui n'en attend plus que 4.
  const r = lancer('snow-forecast-alert.mjs', prev([4, 0, 0, 0, 0], 'mm', [8]), REEL, etatDe(-1, 0, 12));
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /ntfy →/);
});
test('annoncée : ntfy en panne -> rouge, état conservé, l\'alerte repartira', () => {
  const etat = etatDe(1, 2, 12);
  const r = lancer('snow-forecast-alert.mjs', prev([0, 3, 2, 0, 0]),
    { ...REEL, MOCK_NTFY_STATUS: '500' }, etat);
  assert.equal(r.code, 1, r.out);
  assert.equal(r.etat, etat);
});
test('annoncée : seuil forcé -> ni annulation ni état écrit', () => {
  const etat = etatDe(1, 2, 12);
  const r = lancer('snow-forecast-alert.mjs', prev([0, 3, 2, 0, 0]),
    { ...REEL, SEUIL_CM: '999', SEUIL_FORCE: '999' }, etat);
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /ntfy →/);
  assert.equal(r.etat, etat);
});
test('annoncée : état illisible -> rouge, alerte quand même', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 0, 0]), REEL, '{pas du json');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /ntfy → Neige annoncée/);
});
test('annoncée : DRY_RUN avec décisions -> rien envoyé, état intact', () => {
  const etat = etatDe(1, 2, 12);
  const r = lancer('snow-forecast-alert.mjs', prev([0, 3, 2, 0, 0]), {}, etat);
  assert.match(r.out, /\[annule\]/);
  assert.doesNotMatch(r.out, /ntfy →/);
  assert.equal(r.etat, etat);
});

// ---- neige fraîche (SLF) ---------------------------------------------------

const slf = (hn, age = 0) => ({ body: [
  { station_code: 'ILI2', measure_date: `${jourLocal(-age)}T00:00:00Z`, HS: 40, HN_1D: hn },
  { station_code: 'XXX1', measure_date: `${jourLocal()}T00:00:00Z`, HS: 0, HN_1D: 0 },
] });

test('fraîche : HTTP 503 -> rouge', () => {
  assert.equal(lancer('snow-fresh-alert.mjs', { status: 503, body: {} }).code, 1);
});
test('fraîche : erreur réseau -> rouge', () => {
  assert.equal(lancer('snow-fresh-alert.mjs', 'network-error').code, 1);
});
test('fraîche : un raté réseau puis réponse -> vert', () => {
  const r = lancer('snow-fresh-alert.mjs', slf(3, 1), { MOCK_RATES: '1' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Raté sur/);
});
test('fraîche : deux ratés réseau -> rouge', () => {
  assert.equal(lancer('snow-fresh-alert.mjs', slf(3, 1), { MOCK_RATES: '2' }).code, 1);
});
test('fraîche : station absente -> rouge', () => {
  assert.equal(lancer('snow-fresh-alert.mjs', { body: [] }).code, 1);
});
test('fraîche : relevé de 5 jours -> rouge', () => {
  assert.equal(lancer('snow-fresh-alert.mjs', slf(12, 5)).code, 1);
});
test('fraîche : HN_1D nul -> rouge', () => {
  assert.equal(lancer('snow-fresh-alert.mjs', slf(null)).code, 1);
});
test('fraîche : relevé de la veille, 3 cm -> vert, sous le seuil', () => {
  const r = lancer('snow-fresh-alert.mjs', slf(3, 1));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Sous le seuil/);
});
test('fraîche : 25 cm -> vert, alerte à notifier', () => {
  const r = lancer('snow-fresh-alert.mjs', slf(25));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /À notifier : Neige fraîche/);
});
test('DRY_RUN : aucun fichier écrit', () => {
  assert.deepEqual(lancer('snow-fresh-alert.mjs', slf(25)).fichiers, []);
  assert.deepEqual(lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 0, 0])).fichiers, []);
});
test('hors DRY_RUN : le journal est bien écrit (le test ci-dessus prouve donc quelque chose)', () => {
  const env = { DRY_RUN: 'false', SEUIL_CM: '999', NTFY_TOPIC_NEIGE: 'x' };
  const r = lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 0, 0]), env);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.fichiers, ['data']);
});

test('fraîche : stations voisines journalisées, le rapport ne lit que la référence', () => {
  const m = slf(3, 1);
  m.body.push({ station_code: 'GRA2', measure_date: `${jourLocal(-1)}T00:00:00Z`, HS: 20, HN_1D: 99 });
  const r = lancer('snow-fresh-alert.mjs', m, { DRY_RUN: 'false', NTFY_TOPIC_NEIGE: 'x' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.journal, /,GRA2,20/);
  assert.match(r.journal, /,ILI2,40/);
  assert.doesNotMatch(r.journal, /XXX1/);
});

test('fraîche : verdicts QA écrits et HS archivées hors DRY_RUN (D-003)', () => {
  const r = lancer('snow-fresh-alert.mjs', slf(3, 1), { DRY_RUN: 'false', NTFY_TOPIC_NEIGE: 'x' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /QA alertes neige \(D-003\)/);
  assert.match(r.qa, /^envoye_le,episode,type,/);
  assert.match(r.hs, /^ts,station,hs,ta\n.*,ILI2,40,/s);
  assert.doesNotMatch(r.hs, /XXX1/);
});
// ---- D-021 : mesure ILI2 publiée pour la page Ski ------------------------------------

const heureHs = (h) => `${new Date(Date.now() - h * 36e5).toISOString().slice(0, 16)}Z`;
const archiveHs = (...l) => ({ 'data/neige-hs.csv': `ts,station,hs,ta\n${l.map(([h, hs, ta]) => `${heureHs(h)},ILI2,${hs},${ta}`).join('\n')}\n` });
const ECRIT = { DRY_RUN: 'false', NTFY_TOPIC_NEIGE: 'x' };

test('fraîche (D-021) : mesure ILI2 écrite, HN_1D du run compris', () => {
  const r = lancer('snow-fresh-alert.mjs', slf(3), { ...ECRIT, MOCK_STATION: '{"body":[]}' }, null, archiveHs([25, 80, -2], [1, 95.4, -3.44]));
  assert.equal(r.code, 0, r.out);
  assert.match(r.mesure.maj, /^\d{12}$/);
  assert.deepEqual([r.mesure.station, r.mesure.lieu, r.mesure.alt], ['ILI2', 'Les Collines', 2022]);
  const { h, ...reste } = r.mesure.mesure;
  assert.ok(Math.abs(h - (Date.now() / 1000 - 3600)) < 180, String(h));
  assert.deepEqual(reste, { hs: 95, d24: 15, ta: -3.4, hn: [{ d: jourLocal(), cm: 3 }] });
});

test('fraîche (D-021) : SLF en panne ou alerte rouge -> mesure du dépôt quand même ; plus de 48 h -> null', () => {
  const panne = { ...ECRIT, MOCK_STATION: '{"status":503,"body":{}}' };
  const r = lancer('snow-fresh-alert.mjs', slf(3), panne, null, archiveHs([20, 95, -3]));
  assert.equal(r.code, 0, r.out);
  assert.equal(r.mesure.mesure.hs, 95);
  const rouge = lancer('snow-fresh-alert.mjs', { status: 400, body: {} }, panne, null, archiveHs([20, 95, -3]));
  assert.equal(rouge.code, 1);
  assert.equal(rouge.mesure.mesure.hs, 95);
  assert.equal(lancer('snow-fresh-alert.mjs', slf(3), panne, null, archiveHs([49, 95, -3])).mesure.mesure, null);
});

test('fraîche (D-021) : DRY_RUN -> mesure affichée, pas écrite ; écriture impossible -> avertissement, alerte partie', () => {
  const sec = lancer('snow-fresh-alert.mjs', slf(3), {}, null, archiveHs([1, 95, -3]));
  assert.match(sec.out, /Mesure ILI2 publiée \(DRY_RUN, pas écrite\) : \{"h":/);
  assert.equal(sec.mesure, null);
  // Un dossier à la place du fichier : l'écriture échoue.
  const r = lancer('snow-fresh-alert.mjs', slf(25), { ...ECRIT, MOCK_STATION: '{"body":[]}' }, null,
    { ...archiveHs([1, 95, -3]), 'data/neige-mesure.json/x': '' }, { sansMesure: true });
  assert.match(r.out, /AVERTISSEMENT mesure ILI2 \(page Ski\)/);
  assert.match(r.out, /ntfy → Neige fraîche/);
  assert.equal(r.code, 0, r.out);
});

test('annoncée (D-021) : nébulosité basse demandée et écrite ; absente -> avertissement, vert, alerte partie', () => {
  const m = prev([0, 7, 5, 0, 0]);
  m.body.utc_offset_seconds = 3600;
  const sans = lancer('snow-forecast-alert.mjs', m, REEL);
  assert.equal(sans.code, 0, sans.out);
  assert.match(sans.out, /hourly=[^&]*cloud_cover_low/);
  assert.match(sans.out, /AVERTISSEMENT nébulosité basse \(page Ski\)/);
  assert.match(sans.out, /ntfy → Neige annoncée/);
  m.body.hourly_units.cloud_cover_low = '%';
  m.body.hourly.cloud_cover_low = m.body.hourly.time.map(() => 80);
  const avec = lancer('snow-forecast-alert.mjs', m, REEL);
  assert.equal(avec.code, 0, avec.out);
  assert.doesNotMatch(avec.out, /AVERTISSEMENT nébulosité/);
  assert.equal(avec.ecran.h.nb.length, avec.ecran.h.cm.length);
  assert.ok(avec.ecran.h.nb.every((v) => v === 80));
  assert.deepEqual(avec.ecran.episodes, sans.ecran.episodes);
});

test('fraîche : HAUSSE_PCT absurde -> verdict à 30 %, run rouge', () => {
  const r = lancer('snow-fresh-alert.mjs', slf(3, 1), { HAUSSE_PCT: '-5' });
  assert.equal(r.code, 1);
  assert.match(r.out, /Variable invalide : HAUSSE_PCT = -5/);
});
test("fraîche : relevé absent et réponse inattendue de l'archive HS -> rouge (alerte aveugle), HS en avertissement", () => {
  const r = lancer('snow-fresh-alert.mjs', { body: {} }, { DRY_RUN: 'false', NTFY_TOPIC_NEIGE: 'x' });
  assert.equal(r.code, 1, "relevé ILI2 absent : l'alerte est aveugle, critique");
  assert.match(r.out, /AVERTISSEMENT archive HS ILI2 : réponse inattendue/);
});
test('rapport : modèle de l\'alerte et station de référence seuls', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neige-'));
  const fichier = join(dir, 'neige.csv');
  try {
    const t = new Date('2026-11-06T16:00:00Z');
    journaliserPrevision('2026-11-06', ['2026-11-07'], [8.4], { fichier, maintenant: t });
    journaliserPrevision('2026-11-06', ['2026-11-07'], [77], { fichier, maintenant: new Date('2026-11-06T17:00:00Z'), modele: 'long' });
    journaliserMesures([{ jour: '2026-11-07', cm: 3, station: 'ILI2', hs: 10 }], { fichier });
    journaliserMesures([{ jour: '2026-11-07', cm: 99, station: 'GRA2', hs: 20 }], { fichier, maintenant: new Date(Date.now() + 6e4) });
    const r = rapport(lire(fichier));
    assert.match(r, /2026-11-07 {2}8\.4 \| 3\.0/);
    assert.doesNotMatch(r, /77|99/);
    const l = lire(fichier);
    assert.equal(l.find((x) => x.station === 'GRA2').hs, '20', 'bonne colonne');
    // Dédoublonnage par station, et révision de la hauteur au sol seule.
    assert.equal(journaliserMesures([{ jour: '2026-11-07', cm: 3, station: 'ILI2', hs: 10 }], { fichier }), 0);
    assert.equal(journaliserMesures([{ jour: '2026-11-07', cm: 3, station: 'FNH2', hs: 5 }], { fichier }), 1);
    assert.equal(journaliserMesures([{ jour: '2026-11-07', cm: 3, station: 'ILI2', hs: 11 }], { fichier }), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- page detail neige (contexte) -------------------------------------------------

test('annoncée : écran enrichi (jours détaillés, altitude), sans bulletin ni relevés (ajoutés par wind-alert)', () => {
  const m = prev([0, 7, 5, 0, 0]);
  m.body.utc_offset_seconds = 3600;
  const r = lancer('snow-forecast-alert.mjs', m, REEL);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.ecran.alt, 2022);
  assert.equal(r.ecran.hmod, null, 'sans snow_depth_max : null, jamais 0');
  assert.ok(['tn', 'tx', 'pl', 'iso', 'raf', 'sol', 'p'].every((k) => k in r.ecran.jours[0]), JSON.stringify(r.ecran.jours[0]));
  assert.equal(r.ecran.h.cm.length > 0, true);
  assert.equal('avalanche' in r.ecran, false);
  assert.equal('mesure' in r.ecran, false);
  assert.doesNotMatch(r.out, /aws\.slf\.ch|bulletin/);
});

// ---- D-007 : un 429 d'Open-Meteo ne perd rien ----------------------------------

test('annoncée : 429 Open-Meteo -> rouge, état, écran et journal intacts ; le run suivant rattrape', () => {
  const etat = JSON.stringify({ episodes: [] });
  const refus = lancer('snow-forecast-alert.mjs', { status: 429, body: { error: true, reason: 'Daily API request limit exceeded' } },
    REEL, etat);
  assert.equal(refus.code, 1, refus.out);
  assert.match(refus.out, /HTTP 429/);
  assert.equal(refus.etat, etat, 'état d\'épisode inchangé');
  assert.equal(refus.ecran, null, 'écran non réécrit : TRMNL garde le dernier, daté');
  assert.equal(refus.journal, '', 'rien au journal');
  assert.doesNotMatch(refus.out, /ntfy →/);
  const suivant = lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 0, 0]), REEL, etat);
  assert.equal(suivant.code, 0, suivant.out);
  assert.match(suivant.out, /ntfy → Neige annoncée/);
  assert.equal(suivant.ecran.episode.cm, 12);
});


// Relance sur une autre machine (Greg, 19.12.2026) : RELANCE = "0" premier passage, "1" relance.
function fraicheRelance(mock, env) {
  const dir = mkdtempSync(join(tmpdir(), 'relance-slf-'));
  try {
    const o = join(dir, 'o'), res = join(dir, 'r');
    writeFileSync(o, ''); writeFileSync(res, '');
    const r = lancer('snow-fresh-alert.mjs', mock, { GITHUB_OUTPUT: o, GITHUB_STEP_SUMMARY: res, ...env });
    return { ...r, sortie: readFileSync(o, 'utf8'), resume: readFileSync(res, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const VRAI = { DRY_RUN: 'false', NTFY_TOPIC_NEIGE: 'x' };

test('fraîche : SLF injoignable, 429 ou 5xx au premier passage -> vert, relance demandée, rien écrit', () => {
  for (const [mock, env] of [[slf(30), { MOCK_RATES: '2' }], ['network-error', {}],
    [slf(30), { MOCK_SLF: 'connexion' }], [slf(30), { MOCK_SLF: 'delai' }],
    [{ status: 503, body: {} }, {}], [{ status: 429, body: {} }, {}]]) {
    const r = fraicheRelance(mock, { ...VRAI, RELANCE: '0', ...env });
    assert.equal(r.code, 0, r.out);
    assert.equal(r.sortie, 'relance=true\n');
    assert.match(r.out, /::warning title=API SLF injoignable::/);
    assert.match(r.resume, /Relance immédiate sur une autre machine/);
    assert.doesNotMatch(r.out, /Archive HS/);
    assert.deepEqual(r.fichiers, [], 'la relance fait tout');
  }
});

test('fraîche : SLF injoignable pendant la relance, ou hors workflow -> rouge, pas d\'autre relance', () => {
  for (const RELANCE of ['1', '']) {
    const r = fraicheRelance(slf(30), { ...VRAI, RELANCE, MOCK_RATES: '2' });
    assert.equal(r.code, 1, r.out);
    assert.equal(r.sortie, '');
  }
});

test('fraîche : 4xx, réponse illisible, erreur de code, station absente ou HN_1D invalide -> rouge, jamais de relance', () => {
  for (const [mock, env] of [[{ status: 422, body: {} }], [{ body: [] }], [slf(null)],
    [slf(30), { MOCK_SLF: 'html' }], [slf(30), { MOCK_SLF: 'code' }]]) {
    const r = fraicheRelance(mock, { ...VRAI, RELANCE: '0', ...env });
    assert.equal(r.code, 1, r.out);
    assert.equal(r.sortie, '');
  }
});

test('fraîche : second essai réussi -> pas de relance ; la relance notifie normalement', () => {
  const un = fraicheRelance(slf(3, 1), { RELANCE: '0', MOCK_RATES: '1' });
  assert.deepEqual([un.code, un.sortie], [0, '']);
  const r = fraicheRelance(slf(30), { ...VRAI, RELANCE: '1' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /À notifier : Neige fraîche/);
  assert.ok(r.fichiers.includes('snow-fresh-alerted.json'));
});

// Le YAML lui-même : sans le second job, une panne SLF finirait verte et muette.
test('workflow neige fraîche : job relance câblé, mêmes étapes, une seule relance', () => {
  const y = readFileSync(join(RACINE, '.github', 'workflows', 'snow-fresh-alert.yml'), 'utf8').replace(/\r\n/g, '\n');
  const [un, deux] = y.slice(y.indexOf('\njobs:')).split('\n  relance:\n');
  assert.match(un, /\n {2}alerte:\n {4}runs-on: ubuntu-latest\n {4}env:\n {6}RELANCE: "0"\n {4}outputs:\n {6}relance: \$\{\{ steps\.mesure\.outputs\.relance \}\}\n {4}steps: &etapes\n/);
  assert.match(un, /id: mesure\n[\s\S]*run: node snow-fresh-alert\.mjs/);
  assert.match(deux, /^ {4}needs: alerte\n {4}if: \$\{\{ !cancelled\(\) && needs\.alerte\.outputs\.relance == 'true' \}\}\n {4}runs-on: ubuntu-latest\n {4}env:\n {6}RELANCE: "1"\n {4}steps: \*etapes\s*$/);
  assert.doesNotMatch(y, /continue-on-error/);
  // Un RELANCE redéfini dans une étape l'emporterait sur celui du job : relance verte et muette.
  assert.equal(y.match(/^\s*RELANCE:/gm).length, 2);
});

test('fraîche : archive HS injoignable -> vert, un seul nouvel essai, stations suivantes sautées', () => {
  const urls = join(tmpdir(), `urls-hs-${process.pid}.log`);
  writeFileSync(urls, '');
  try {
    const r = lancer('snow-fresh-alert.mjs', slf(3, 1),
      { DRY_RUN: 'false', NTFY_TOPIC_NEIGE: 'x', MOCK_STATION: '{"status":503,"body":{}}', MOCK_URLS: urls });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /AVERTISSEMENT archive HS \(SLF\) : ILI2 : HTTP 503/);
    assert.match(r.out, /sautée : SLF en panne dans ce run/);
    const appels = readFileSync(urls, 'utf8').split('\n').filter((u) => u.includes('/imis/station/'));
    assert.equal(appels.length, 2, 'ILI2 et son nouvel essai, rien pour les voisines');
    assert.ok(r.sources[1]['archive HS (SLF)']);
  } finally {
    rmSync(urls, { force: true });
  }
});

test('fraîche : une station voisine en 404 -> avertissement sous son nom, les autres archivées', () => {
  const r = lancer('snow-fresh-alert.mjs', slf(3, 1),
    { DRY_RUN: 'false', NTFY_TOPIC_NEIGE: 'x', MOCK_STATION_404: 'ILI2' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /AVERTISSEMENT archive HS ILI2 : HTTP 404/);
  assert.doesNotMatch(r.out, /sautée/);
  assert.equal(r.sources[1]['archive HS (SLF)'], undefined);
});

test('annoncée : source informative en panne depuis plus de 24 h -> rouge (escalade), alerte partie', () => {
  const t = (h) => new Date(Date.now() - h * 36e5).toISOString();
  const suivi = { 'journal neige horizon long': { depuis: t(30), dernier: t(5), message: 'HTTP 503' } };
  const r = lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 0, 0]), { ...REEL, MOCK_LONG: '{"status":503,"body":{}}' },
    null, { 'data/sources-neige-annoncee.json': JSON.stringify(suivi) });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /ECHEC journal neige horizon long en panne depuis plus de 24 h/);
  assert.match(r.out, /ntfy → Neige annoncée/);
  assert.equal(r.sources[0]['journal neige horizon long'].depuis, suivi['journal neige horizon long'].depuis);
});

test('annoncée : DRY_RUN avec une panne en cours -> escalade calculée (rouge), suivi non réécrit', () => {
  const t = (h) => new Date(Date.now() - h * 36e5).toISOString();
  const suivi = JSON.stringify({ 'snowfall_sum (journal)': { depuis: t(30), dernier: t(5), message: 'x' } });
  const m = prev([0, 7, 5, 0, 0]);
  delete m.body.daily.snowfall_sum;
  const r = lancer('snow-forecast-alert.mjs', m, {}, null, { 'data/sources-neige-annoncee.json': suivi });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /snowfall_sum \(journal\) en panne depuis plus de 24 h/);
  assert.deepEqual(r.sources[0], JSON.parse(suivi));
});

// ---- D-008 : journal MeteoSuisse en parallèle, relance après un refus d'Open-Meteo ------

const sortieGh = () => {
  const d = mkdtempSync(join(tmpdir(), 'gh-'));
  const out = join(d, 'out'), resume = join(d, 'resume');
  writeFileSync(out, ''); writeFileSync(resume, '');
  return { env: { GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: resume },
    lire: () => ({ out: readFileSync(out, 'utf8'), resume: readFileSync(resume, 'utf8') }),
    fin: () => rmSync(d, { recursive: true, force: true }) };
};

// Horloge fixée (D-009) : le mock MeteoSuisse part de l'heure pleine qui suit « maintenant ».
// À 11h, le jour en cours n'a pas ses heures du matin. Le 25.11 à 0h56, sur l'horloge réelle,
// il les avait toutes (première heure = 0h-1h) et ce test échouait.
for (const [t, jourEcrit] of [['2026-11-24T10:00:00Z', false], ['2026-11-24T23:05:00Z', true]]) {
test(`annoncée (D-008) : journal msl, msl7 et icon7 écrits, information seulement (${t})`, () => {
  const base = Date.parse(t);
  const jourLocal = (d = 0) => jourLocalA(d, base);
  const r = lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 0, 0], 'mm', [], base), { ...REEL, HORLOGE_TEST: t });
  assert.equal(r.code, 0, r.out);
  // Seul avertissement admis : run simulé vieux, ou réponse simulée sans décalage (D-018).
  assert.doesNotMatch(r.out, /AVERTISSEMENT (?!MeteoSuisse Planachaux : (MeteoSuisse périmé|décalage))/);
  const lignes = r.journal.trim().split('\n').slice(1).map((l) => l.split(','));
  const de = (m) => lignes.filter((l) => l[5] === m);
  // 1 mm/h à −6 °C à 1943 m, soit −6,51 °C à 2022 m : toute la précipitation en neige.
  const parJour = 24 * rapportTemperature(-6 - 0.0065 * 79);
  assert.ok(de('msl').length >= 2, r.out);
  assert.ok(de('msl7').length >= 2, r.out);
  for (const l of [...de('msl'), ...de('msl7')]) {
    assert.ok(Math.abs(+l[3] - parJour) < 0.05, l.join(','));
    assert.equal(+l[6], 24);
  }
  // Jour en cours écrit seulement s'il est complet : à 0h05, ses 24 heures sont là.
  assert.equal(de('msl').some((l) => l[2] === jourLocal(0)), jourEcrit, r.out);
  assert.ok(de('msl').every((l) => l[2] >= jourLocal(0)), 'jour passé incomplet : pas écrit');
  // icon7 : fenêtre 7h → 7h rangée au jour où elle commence, neige de midi comprise.
  assert.deepEqual(de('icon7').map((l) => [l[2], +l[3], +l[4]]),
    [[jourLocal(0), 0, 0], [jourLocal(1), 7, 1], [jourLocal(2), 5, 2], [jourLocal(3), 0, 3]]);
  assert.match(r.out, /Journal neige MeteoSuisse : run 202611240400, point 19999 \(1943 m\)/);
  assert.match(r.out, /ntfy → Neige annoncée/);
});
}

test('annoncée (D-008) : MeteoSuisse en panne -> avertissement, vert, alerte partie, rien de msl', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 0, 0]), { ...REEL, MOCK_MSL: 'panne' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /AVERTISSEMENT MeteoSuisse Planachaux : STAC : HTTP 503/);
  assert.match(r.out, /ntfy → Neige annoncée/);
  assert.doesNotMatch(r.journal, /,msl/);
  assert.ok(r.sources[0]['MeteoSuisse Planachaux']);
});

test('annoncée (D-008) : DRY_RUN -> MeteoSuisse lu et affiché, rien écrit', () => {
  const r = lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 0, 0]));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /msl7 : /);
  assert.match(r.out, /rien d'écrit \(DRY_RUN\)/);
  assert.equal(r.journal, '');
});

test('annoncée (D-008) : 429 -> rouge et relance demandée ; puis la relance réussit -> rattrapée', () => {
  const gh = sortieGh();
  const gh2 = sortieGh();
  try {
    const r = lancer('snow-forecast-alert.mjs', { status: 429, body: { error: true, reason: 'Hourly API request limit exceeded' } },
      { ...REEL, ...gh.env });
    assert.equal(r.code, 1, r.out);
    assert.match(gh.lire().out, /^relance=true$/m);
    assert.match(r.out, /Relance demandée au workflow \(HTTP 429\)/);
    // Le run relancé (RELANCE=1) : Open-Meteo répond, alerte normale, résumé explicite.
    const r2 = lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 0, 0]),
      { ...REEL, ...gh2.env, RELANCE: '1', RUN_ORIGINE: '123' });
    assert.equal(r2.code, 0, r2.out);
    assert.match(r2.out, /ntfy → Neige annoncée/);
    assert.match(gh2.lire().resume, /Relance après le refus d'Open-Meteo du run 123 : Open-Meteo a répondu, l'alerte est rattrapée/);
    assert.doesNotMatch(gh2.lire().out, /relance=true/);
  } finally { gh.fin(); gh2.fin(); }
});

test('annoncée (D-008) : relance, Open-Meteo répond mais ntfy échoue -> rouge, pas « rattrapée »', () => {
  const gh = sortieGh();
  try {
    const r = lancer('snow-forecast-alert.mjs', prev([0, 7, 5, 0, 0]),
      { ...REEL, ...gh.env, RELANCE: '1', RUN_ORIGINE: '123', MOCK_NTFY_STATUS: '500' });
    assert.equal(r.code, 1, r.out);
    assert.match(gh.lire().resume, /Open-Meteo a répondu, mais le run a échoué ensuite/);
    assert.doesNotMatch(gh.lire().resume, /l'alerte est rattrapée/);
  } finally { gh.fin(); }
});

test('annoncée (D-008) : réponse 200 illisible -> rouge, pas de relance', () => {
  const gh = sortieGh();
  try {
    const r = lancer('snow-forecast-alert.mjs', { status: 200, body: '{pas du json' }, { ...REEL, ...gh.env });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /Réponse d'Open-Meteo illisible/);
    assert.doesNotMatch(gh.lire().out, /relance=true/);
  } finally { gh.fin(); }
});

test('annoncée (D-008) : relance qui échoue encore -> rouge, pas d\'autre relance', () => {
  const gh = sortieGh();
  try {
    const r = lancer('snow-forecast-alert.mjs', 'network-error', { ...REEL, ...gh.env, RELANCE: '1', RUN_ORIGINE: '123' });
    assert.equal(r.code, 1, r.out);
    assert.doesNotMatch(gh.lire().out, /relance=true/);
    assert.match(gh.lire().resume, /du run 123 : nouvel échec \(ECONNRESET/);
  } finally { gh.fin(); }
});

test('annoncée (D-008) : 503 et injoignable -> relance ; 400 -> pas de relance ; DRY_RUN et seuil forcé -> jamais', () => {
  const cas = [
    [{ status: 503, body: {} }, REEL, true],
    ['network-error', REEL, true],
    [{ status: 400, body: { error: true } }, REEL, false],
    [{ status: 429, body: {} }, {}, false],
    [{ status: 429, body: {} }, { ...REEL, SEUIL_FORCE: '5' }, false],
  ];
  for (const [mock, env, attendu] of cas) {
    const gh = sortieGh();
    try {
      const r = lancer('snow-forecast-alert.mjs', mock, { ...env, ...gh.env });
      assert.equal(r.code, 1, r.out);
      assert.equal(/relance=true/.test(gh.lire().out), attendu, `${JSON.stringify(mock)} ${JSON.stringify(env)}`);
    } finally { gh.fin(); }
  }
});

// ---- D-009 : couleur du run quand une relance est programmée ---------------------------
// Les étapes du workflow, dans l'ordre : alerte (script), contrôle de la relance inscrite
// (D-010), relance (relance.mjs, `gh workflow run` simulé par ghOk, puis inscription),
// verdict (relance.mjs verdict). Rend la couleur du job. `depot` = dossier qui garde
// data/relance-neige.json d'un run à l'autre (le dépôt commité) ; `run` = numéro de ce run,
// `origine` = run d'origine quand ce run est une relance.
const INSC = 'data/relance-neige.json';
function workflowNeige({ mock, horloge, env = {}, relance = false, ghOk = true, depot = null,
  run = '45600000001', origine = '45546467926' }) {
  const gh = sortieGh(), gh2 = sortieGh(), gh3 = sortieGh();
  const dir = depot ?? mkdtempSync(join(tmpdir(), 'neige-depot-'));
  const node = (args, e) => spawnSync(process.execPath, ['--import', HORLOGE, join(RACINE, 'relance.mjs'), ...args],
    { cwd: dir, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '', HORLOGE_TEST: horloge, ...e } });
  const insc = () => existsSync(join(dir, INSC)) ? readFileSync(join(dir, INSC), 'utf8') : null;
  try {
    const envRun = { ...REEL, ...env, ...(relance ? { RELANCE: '1', RUN_ORIGINE: origine } : {}) };
    const a = lancer('snow-forecast-alert.mjs', mock, { ...envRun, ...gh.env, HORLOGE_TEST: horloge });
    const sortie = (k, txt = gh.lire().out) => txt.match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1] ?? '';
    const alerte = a.code === 0 ? 'success' : 'failure';
    const c = node(['controle'], { ...gh3.env, ALERTE: alerte, DRY_RUN: envRun.DRY_RUN, SEUIL_FORCE: envRun.SEUIL_FORCE ?? '',
      RELANCE: envRun.RELANCE ?? '', RUN_ORIGINE: envRun.RUN_ORIGINE ?? '' });
    if (c.status !== 0) return { vert: false, texte: 'contrôle en panne ' + c.stderr, a, insc: insc() };
    const orpheline = sortie('orpheline', gh3.lire().out);
    let programmee = '', heure = '';
    if (alerte === 'failure' && sortie('relance') === 'true' && !relance) {
      const r = node([], { ...gh2.env, RELANCE: '', RELANCE_NEIGE_MIN: '' });
      if (r.status !== 0 && r.status !== 3) return { vert: false, texte: 'relance.mjs en panne', a, insc: insc() };
      if (r.status === 0) {
        // Commande de relance en échec : l'étape est rouge, donc le run.
        if (!ghOk) return { vert: false, texte: 'gh workflow run en échec', a, insc: insc() };
        programmee = 'true'; heure = sortie('heure', gh2.lire().out);
        const i = node(['inscrire'], { ORIGINE: run, ATTENTE_MIN: sortie('attente_min', gh2.lire().out),
          PREVUE: sortie('prevue', gh2.lire().out), DRY_RUN: envRun.DRY_RUN });
        if (i.status !== 0) return { vert: false, texte: 'inscription en panne ' + i.stderr, a, insc: insc() };
      }
    }
    if (alerte === 'success' && !orpheline) return { vert: true, texte: 'alerte ok' + c.stdout, a, insc: insc() };
    const v = node(['verdict'], { RELANCE_SEULE: sortie('relance_seule'), PROGRAMMEE: programmee, HEURE: heure,
      ALERTE: alerte, ORPHELINE: orpheline });
    return { vert: v.status === 0, texte: v.stdout + c.stdout, a, insc: insc() };
  } finally {
    gh.fin(); gh2.fin(); gh3.fin();
    if (!depot) rmSync(dir, { recursive: true, force: true });
  }
}
const REFUS = { status: 429, body: { error: true, reason: 'Hourly API request limit exceeded' } };

test('D-009 : refus -> relance programmée -> vert avec avertissement ; relance qui échoue -> rouge', () => {
  // Rejeu de la nuit du 25.11 : run du Worker de 5h23, relance commandée à 5h24.
  const w = workflowNeige({ mock: REFUS, horloge: '2026-11-25T04:24:31Z' });
  assert.equal(w.vert, true, w.texte + w.a.out);
  assert.match(w.texte, /::warning title=Open-Meteo refusé::Open-Meteo refusé, relance à 6h04/);
  // La relance devient le juge : nouveau refus -> rouge (mail).
  const r = workflowNeige({ mock: REFUS, horloge: '2026-11-25T05:04:40Z', relance: true });
  assert.equal(r.vert, false, r.texte);
  assert.match(r.texte, /::error title=alerte neige::/);
  // La relance réussit : vert, sans avertissement.
  const ok = workflowNeige({ mock: prev([0, 7, 5, 0, 0], 'mm', [], Date.parse('2026-11-25T05:04:40Z')),
    horloge: '2026-11-25T05:04:40Z', relance: true });
  assert.equal(ok.vert, true, ok.a.out);
  assert.match(ok.a.out, /l'alerte est rattrapée/);
});

test('D-009 : pas de relance programmée -> rouge (run planifié dans les 2 h, commande en échec, autre échec)', () => {
  // 15h Swiss : le run de 16h23 est dans les 2 h -> pas de relance -> rouge.
  const p = workflowNeige({ mock: REFUS, horloge: '2026-11-25T14:00:00Z' });
  assert.equal(p.vert, false, p.texte);
  assert.match(p.texte, /aucune relance programmée/);
  // `gh workflow run` échoue : rouge, un refus ne disparaît pas sans relance.
  assert.equal(workflowNeige({ mock: REFUS, horloge: '2026-11-25T09:00:00Z', ghOk: false }).vert, false);
  // Refus + variable invalide : la relance part, mais le run reste rouge.
  const v = workflowNeige({ mock: REFUS, horloge: '2026-11-25T09:00:00Z', env: { HAUSSE_CM: 'abc' } });
  assert.equal(v.vert, false, v.texte);
  assert.match(v.texte, /aussi échoué pour une autre raison/);
  // Requête fausse (400), réponse illisible, DRY_RUN : jamais de relance, rouge.
  for (const [mock, env] of [[{ status: 400, body: { error: true } }, {}], [{ status: 200, body: '{x' }, {}], [REFUS, { DRY_RUN: 'true' }]]) {
    assert.equal(workflowNeige({ mock, env, horloge: '2026-11-25T09:00:00Z' }).vert, false, JSON.stringify(mock));
  }
});

// ---- D-010 : relance programmée qui n'a jamais rendu de verdict -------------------------
const OK_A = (iso) => prev([0, 7, 5, 0, 0], 'mm', [], Date.parse(iso));
const avecDepot = (f) => {
  const depot = mkdtempSync(join(tmpdir(), 'neige-depot-'));
  try { return f(depot); } finally { rmSync(depot, { recursive: true, force: true }); }
};

test('D-010 : relance jamais démarrée -> run suivant rouge, évaluation faite, inscription effacée', () => avecDepot((depot) => {
  // Refus au run de 16h23 : relance à 17h03 (aucun run planifié dans les 2 h).
  const a = workflowNeige({ mock: REFUS, horloge: '2026-11-25T15:23:30Z', depot, run: '45700000001' });
  assert.equal(a.vert, true, a.texte);
  const i = JSON.parse(a.insc);
  assert.equal(i.origine, '45700000001');
  assert.equal(i.prevue.slice(0, 16), '2026-11-25T16:03');
  // La relance ne démarre jamais. Run planifié du lendemain 5h23 : il évalue, puis rouge.
  const b = workflowNeige({ mock: OK_A('2026-11-26T04:23:40Z'), horloge: '2026-11-26T04:23:40Z', depot });
  assert.equal(b.a.code, 0, b.a.out);
  assert.equal(b.vert, false, b.texte);
  assert.match(b.texte, /^::error title=alerte neige::Relance prévue à 17h03 \(25\.11\) jamais terminée \(run d'origine 45700000001\) : aucune évaluation neige entre 16h23 \(25\.11\) et 5h23 \(26\.11\)\. Ce run a fait l'évaluation\./m);
  assert.equal(b.insc, null);
  // Signalé une fois : le run suivant est vert.
  const c = workflowNeige({ mock: OK_A('2026-11-26T07:03:20Z'), horloge: '2026-11-26T07:03:20Z', depot });
  assert.equal(c.vert, true, c.texte);
}));

test('D-010 : relance remplacée par un run plus récent qui réussit -> rien de rouge', () => avecDepot((depot) => {
  const a = workflowNeige({ mock: REFUS, horloge: '2026-11-25T04:24:31Z', depot });
  assert.ok(a.vert && a.insc, a.texte);
  // Le cron GitHub de secours prend la place de la relance en file et réussit.
  const b = workflowNeige({ mock: OK_A('2026-11-25T04:31:00Z'), horloge: '2026-11-25T04:31:00Z', depot });
  assert.equal(b.vert, true, b.texte);
  assert.equal(b.insc, null);
  assert.match(b.texte, /évaluation réussie, la relance n'est plus nécessaire \(inscription effacée\)/);
  // Plus tard, rien n'est signalé.
  assert.equal(workflowNeige({ mock: OK_A('2026-11-25T07:03:00Z'), horloge: '2026-11-25T07:03:00Z', depot }).vert, true);
}));

test('D-010 : relance réussie ou en échec -> inscription effacée, pas de second mail', () => {
  avecDepot((depot) => {
    workflowNeige({ mock: REFUS, horloge: '2026-11-25T04:24:31Z', depot, run: '45700000002' });
    const r = workflowNeige({ mock: OK_A('2026-11-25T05:05:40Z'), horloge: '2026-11-25T05:05:40Z', depot,
      relance: true, origine: '45700000002' });
    assert.equal(r.vert, true, r.texte);
    assert.equal(r.insc, null);
  });
  avecDepot((depot) => {
    workflowNeige({ mock: REFUS, horloge: '2026-11-25T04:24:31Z', depot, run: '45700000003' });
    // La relance part en retard (file d'attente) et échoue : elle est le juge, rouge, une fois.
    const r = workflowNeige({ mock: REFUS, horloge: '2026-11-25T06:10:00Z', depot, relance: true, origine: '45700000003' });
    assert.equal(r.vert, false, r.texte);
    assert.doesNotMatch(r.texte, /jamais terminée/);
    assert.equal(r.insc, null);
    assert.equal(workflowNeige({ mock: OK_A('2026-11-25T07:03:00Z'), horloge: '2026-11-25T07:03:00Z', depot }).vert, true);
  });
});

test('D-010 : DRY_RUN et seuil forcé n\'écrivent ni n\'effacent rien', () => avecDepot((depot) => {
  // Refus en DRY_RUN : pas de relance, donc pas d'inscription.
  const d = workflowNeige({ mock: REFUS, horloge: '2026-11-25T04:24:31Z', depot, env: { DRY_RUN: 'true' } });
  assert.equal(d.insc, null);
  // Inscription en retard : un essai la laisse telle quelle, sans rouge.
  workflowNeige({ mock: REFUS, horloge: '2026-11-25T15:23:30Z', depot, run: '45700000004' });
  const avant = readFileSync(join(depot, INSC), 'utf8');
  for (const env of [{ DRY_RUN: 'true' }, { SEUIL_CM: '5', SEUIL_FORCE: '5' }]) {
    const e = workflowNeige({ mock: OK_A('2026-11-26T04:23:40Z'), horloge: '2026-11-26T04:23:40Z', depot, env });
    assert.equal(e.vert, true, e.texte);
    assert.equal(e.insc, avant);
    assert.match(e.texte, /essai : rien effacé ni signalé/);
  }
}));

test('D-010 : relance encore attendue gardée ; inscription illisible -> rouge', () => avecDepot((depot) => {
  workflowNeige({ mock: REFUS, horloge: '2026-11-25T04:24:31Z', depot });
  // Run manuel en échec (400) avant l'heure de la relance : rouge, inscription gardée.
  const m = workflowNeige({ mock: { status: 400, body: { error: true } }, horloge: '2026-11-25T04:40:00Z', depot });
  assert.equal(m.vert, false);
  assert.ok(m.insc);
  writeFileSync(join(depot, INSC), '{x');
  const r = workflowNeige({ mock: OK_A('2026-11-25T07:03:00Z'), horloge: '2026-11-25T07:03:00Z', depot });
  assert.equal(r.vert, false, r.texte);
  assert.match(r.texte, /Inscription de relance illisible/);
  assert.equal(r.insc, null);
}));

// ---- D-018 : moyenne ICON + MeteoSuisse ------------------------------------------------

// Magasin MeteoSuisse couvrant les 5 jours de prev() : cmJour[i] cm le jour i, à midi, à −5 °C.
const magasin = (cmJour, ageH = 2) => {
  const h0 = Date.parse(`${jourLocal(0)}T00:00:00Z`) / 1000 - 3600 - 3600;   // étiquette 00:00 locale (+1 h)
  const mm = Array(24 * 5).fill(0);
  cmJour.forEach((v, i) => { mm[i * 24 + 12] = v / rapportTemperature(-5); });
  return { 'data/msl-heures.json': JSON.stringify({ h0, mm, t: mm.map(() => -5),
    run: new Date(Date.now() - ageH * 36e5).toISOString().slice(0, 13).replace(/[-T]/g, '') + '00' }) };
};
const prevH = (neige) => { const m = prev(neige); m.body.utc_offset_seconds = 3600; return m; };
const SANS_RESEAU = { ...REEL, MOCK_MSL: 'panne' };   // le run MeteoSuisse vient du magasin

test('annoncée (D-018) : alerte, écran et journal sur la moyenne', () => {
  const r = lancer('snow-forecast-alert.mjs', prevH([0, 20, 10, 0, 0]), SANS_RESEAU, null, magasin([0, 10, 4, 0, 0]));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Source : moyenne ICON \+ MeteoSuisse/);
  assert.equal(JSON.parse(r.etat).episodes[0].total, 22);
  assert.equal(JSON.parse(r.etat).episodes[0].src, 'moy');
  assert.equal(r.ecran.episode.cm, 22);
  assert.equal(r.ecran.src, 'moy');
  assert.deepEqual(r.ecran.jours.slice(1, 3).map((x) => [x.cm, x.src]), [[15, 'moy'], [7, 'moy']]);
  const h = r.ecran.h;
  const dans = (d) => h.cm.filter((_, i) => new Date((h.h0 + (i + 1) * 3600 + 3600) * 1000).toISOString().slice(0, 10) === d)
    .reduce((a, b) => a + b, 0);
  assert.equal(dans(jourLocal(1)), 15, 'heures = moyenne aussi');
  assert.match(r.journal, new RegExp(`prev,${jourLocal(1)},20,1,icon,`));
  assert.match(r.journal, new RegExp(`prev,${jourLocal(1)},15,1,moy,`));
  assert.match(r.journal, /,moy7,/);
  assert.match(r.alertes, /,moy\n$/);
  assert.doesNotMatch(r.out, /ICON seul : prévision/);
});

test('annoncée (D-018) : ICON seul dépasse le seuil, pas la moyenne -> pas d\'alerte', () => {
  const r = lancer('snow-forecast-alert.mjs', prevH([0, 12, 0, 0, 0]), SANS_RESEAU, null, magasin([0, 2, 0, 0, 0]));
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /ntfy →/);
});

test('annoncée (D-018) : basculement en cours d\'épisode -> aucun message, référence recalée ; puis vraie baisse', () => {
  const r = lancer('snow-forecast-alert.mjs', prevH([0, 20, 10, 0, 0]), SANS_RESEAU, etatDe(1, 2, 30), magasin([0, 4, 2, 0, 0]));
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /ntfy →/);
  assert.match(r.out, /Changement de source, pas de message : .*30 cm → référence 18 cm en moyenne/);
  const [e] = JSON.parse(r.etat).episodes;
  assert.deepEqual([e.total, e.recale, e.src], [18, 30, 'moy']);
  assert.equal(r.ecran.episode.cm, 18);
  // ICON 30 -> 20, moyenne 18 -> 12 : 12 est aussi sous les 30 annoncés.
  const b = lancer('snow-forecast-alert.mjs', prevH([0, 12, 8, 0, 0]), SANS_RESEAU, r.etat, magasin([0, 2, 2, 0, 0]));
  assert.match(b.out, /ntfy → Neige revue à la baisse/);
  assert.match(b.out, /\[baisse\] 12 cm cumulés \(18 cm en moyenne des deux modèles avant, 30 cm annoncés/);
  assert.equal(JSON.parse(b.etat).episodes[0].recale, undefined, 'annoncé à nouveau : plus de recalage');
  assert.match(b.alertes, /,12,30,1,10,moy\n$/);
});

test('annoncée (D-018) : MeteoSuisse périmé -> ICON seul, dit à l\'écran et dans le message ; épisode suivi intact', () => {
  const r = lancer('snow-forecast-alert.mjs', prevH([0, 20, 10, 0, 0]), SANS_RESEAU, null, magasin([0, 0, 0, 0, 0], 20));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Source : ICON seul — MeteoSuisse périmé \(run de 2\d h\)/);
  assert.match(r.out, /ntfy → Neige annoncée/);
  assert.equal(r.ecran.src, 'icon');
  assert.equal(r.ecran.episode.cm, 30);
  assert.doesNotMatch(r.journal, /,moy/);
  const e = JSON.parse(etatDe(1, 2, 15)).episodes[0];
  const suivi = JSON.stringify({ episodes: [{ ...e, src: 'moy', icon: { ...e, total: 30 } }] });
  const s = lancer('snow-forecast-alert.mjs', prevH([0, 20, 10, 0, 0]), SANS_RESEAU, suivi, magasin([0, 0, 0, 0, 0], 20));
  assert.doesNotMatch(s.out, /ntfy →/, 'pas de fausse hausse 15 -> 30');
  assert.equal(s.etat, suivi);
  const vraie = lancer('snow-forecast-alert.mjs', prevH([0, 50, 30, 0, 0]), SANS_RESEAU, suivi, magasin([0, 0, 0, 0, 0], 73));
  assert.match(vraie.out, /ntfy → Neige revue à la hausse/, 'panne de 73 h : la vraie hausse part');
  assert.match(vraie.out, /\[hausse\] 80 cm cumulés \(15 cm à la dernière alerte\)/);
});

test('annoncée (D-018) : MeteoSuisse répond mais avec un vieux run -> avertissement, suivi pour l\'escalade', () => {
  const r = lancer('snow-forecast-alert.mjs', prevH([0, 20, 10, 0, 0]), { ...REEL, MOCK_MSL: 'ok' }, null, magasin([0, 0, 0, 0, 0], 30));
  assert.match(r.out, /AVERTISSEMENT MeteoSuisse Planachaux : /);
  assert.ok(r.sources[0]['MeteoSuisse Planachaux'], 'panne suivie : rouge après 24 h');
  assert.equal(r.ecran.src, 'icon');
});

test('annoncée (D-018) : magasin illisible -> avertissement, ICON seul, alerte partie', () => {
  const r = lancer('snow-forecast-alert.mjs', prevH([0, 20, 10, 0, 0]), SANS_RESEAU, null, { 'data/msl-heures.json': '{"x":1}' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /AVERTISSEMENT magasin MeteoSuisse/);
  assert.match(r.out, /ICON seul — MeteoSuisse absent/);
  assert.match(r.out, /ntfy → Neige annoncée/);
});
