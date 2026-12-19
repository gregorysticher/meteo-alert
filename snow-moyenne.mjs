// snow-moyenne.mjs — neige prévue = moyenne simple ICON + MeteoSuisse (D-018, Greg 18.12.2026).
// Un seul chiffre pour l'alerte et pour l'écran. Fonctions pures, plus la lecture et
// l'écriture du magasin. Essai jusqu'au bilan de 4 à 6 épisodes (snow-verdict.mjs compare
// ICON, MeteoSuisse et la moyenne).
//
// Moyenne heure par heure : (ICON + MeteoSuisse Planachaux) / 2, chacun converti D-005 à
// 2022 m. Le jour est la somme de ses heures, et « ce qui reste à tomber » aussi : chaque
// modèle garde ses propres heures, pas de part horaire d'ICON appliquée au total.
// Jour = étiquettes 00:00 à 23:00 d'Open-Meteo (fin de l'heure), comme neigeJournaliere.
//
// Un jour n'est une moyenne que si MeteoSuisse en couvre les 24 heures ; sinon ICON seul pour
// ce jour (srcJours). MeteoSuisse absent ou périmé : ICON seul partout (src = 'icon').
//
// MAGASIN (data/msl-heures.json) : un run MeteoSuisse ne remonte qu'à 13 h avant son
// émission. Sans mémoire, la matinée manquerait dès l'après-midi, et le cumul d'un épisode
// commencé mélangerait les sources. Le magasin garde, pour chaque heure, la dernière
// prévision reçue (mm et °C à 2022 m), PASSE_J jours en arrière.
// { run: 'AAAAMMJJHHmm' UTC, h0: début de la première heure (epoch UTC, s), mm: [], t: [] } ;
// null = heure jamais reçue.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { neigeHoraire, partNeige } from './snow-conversion.mjs';
import { local } from './silence.mjs';

export const FICHIER_MSL = 'data/msl-heures.json';
export const AGE_MAX_H = 12;      // au-delà, MeteoSuisse est périmé : ICON seul
export const PASSE_J = 9;         // la série ICON remonte à 7 jours

const HEURE = 36e5;
const nb = (x) => typeof x === 'number' && Number.isFinite(x);
const r2 = (x) => Math.round(x * 100) / 100;

export const runMs = (run) => (/^\d{12}$/.test(run ?? '')
  ? Date.UTC(+run.slice(0, 4), +run.slice(4, 6) - 1, +run.slice(6, 8), +run.slice(8, 10), +run.slice(10, 12)) : NaN);

// Map début d'heure (ms UTC) → { mm, t } du magasin ; vide si absent ou mal formé.
function heuresMagasin(m) {
  const out = new Map();
  if (!nb(m?.h0) || !Array.isArray(m.mm) || !Array.isArray(m.t)) return out;
  m.mm.forEach((mm, i) => {
    if (nb(mm) && mm >= 0 && nb(m.t[i])) out.set(m.h0 * 1000 + i * HEURE, { mm, t: m.t[i] });
  });
  return out;
}

// Ajoute un run au magasin. Le run le plus récent l'emporte heure par heure ; un run plus
// ancien que le magasin ne change rien. heures = snow-msl.heuresMsl().
export function fusionner(magasin, { run, heures }, maintenantMs, passeJ = PASSE_J) {
  if (magasin && runMs(run) < runMs(magasin.run)) return magasin;
  const tout = heuresMagasin(magasin);
  for (const x of heures) tout.set(x.debut, { mm: r2(x.mm), t: r2(x.t) });
  const cles = [...tout.keys()].filter((d) => d >= maintenantMs - passeJ * 864e5).sort((a, b) => a - b);
  if (!cles.length) return magasin ?? null;
  const n = Math.round((cles.at(-1) - cles[0]) / HEURE) + 1;
  const mm = Array(n).fill(null), t = Array(n).fill(null);
  for (const d of cles) {
    const i = Math.round((d - cles[0]) / HEURE);
    mm[i] = tout.get(d).mm;
    t[i] = tout.get(d).t;
  }
  return { run, h0: cles[0] / 1000, mm, t };
}

// Le run couvre-t-il sans trou les heures de maintenant à finMs ? Un run tronqué ne doit pas
// entrer au magasin : il rajeunirait des heures plus vieilles que lui.
export function couvre(heures, maintenantMs, finMs) {
  const d = new Set(heures.map((x) => x.debut));
  for (let t = Math.floor(maintenantMs / HEURE) * HEURE; t < finMs; t += HEURE) if (!d.has(t)) return false;
  return true;
}

// Illisible : null, l'appelant l'écrit dans le journal du run. Absent : null.
export function lireMagasin(fichier = FICHIER_MSL) {
  if (!existsSync(fichier)) return null;
  const m = JSON.parse(readFileSync(fichier, 'utf8'));
  if (!Number.isFinite(runMs(m?.run)) || !heuresMagasin(m).size) throw new Error('contenu inattendu');
  return m;
}

export function ecrireMagasin(m, fichier = FICHIER_MSL) {
  mkdirSync(dirname(fichier), { recursive: true });
  writeFileSync(fichier, JSON.stringify(m) + '\n');
}

// hourly = réponse Open-Meteo ; dates / neigeIcon = série journalière ICON (neigeJournaliere) ;
// decalageS = utc_offset_seconds. Renvoie :
//   src       'moy' | 'icon' : la source du run ; raison : pourquoi ICON seul
//   ageH      âge du run MeteoSuisse
//   neige     série journalière à utiliser (cm, au centième ; null = jour inconnu d'ICON)
//   srcJours  'moy' | 'icon' par jour ; null : jour sans valeur ICON
//   cmH       neige heure par heure, alignée sur hourly.time, même source que son jour
//   heures    heures couvertes par les deux modèles, au format de snow-msl.cumuls()
export function serieMoyenne({ hourly, dates, neigeIcon, decalageS, magasin, bornes, maintenantMs, ageMaxH = AGE_MAX_H }) {
  const { time = [], precipitation: p = [], temperature_2m: tt = [] } = hourly ?? {};
  const icon = time.map((_, i) => (nb(p[i]) && p[i] >= 0 && nb(tt[i]) ? neigeHoraire(p[i], tt[i], bornes) : null));
  const ageH = magasin ? (maintenantMs - runMs(magasin.run)) / HEURE : null;
  const raison = !magasin ? 'MeteoSuisse absent'
    : !(ageH <= ageMaxH) ? `MeteoSuisse périmé (run de ${Math.round(ageH)} h)`
      : !nb(decalageS) ? 'décalage horaire absent de la réponse Open-Meteo' : null;
  if (raison) {
    return { src: 'icon', raison, ageH, neige: neigeIcon, srcJours: neigeIcon.map((v) => (nb(v) ? 'icon' : null)), cmH: icon, heures: [] };
  }
  const msl = heuresMagasin(magasin);
  const parJour = new Map(dates.map((d) => [d, { cm: 0, n: 0 }]));
  const moy = time.map(() => null);
  const heures = [];
  time.forEach((lab, i) => {
    const debut = Date.parse(`${String(lab).slice(0, 16)}Z`) - decalageS * 1000 - HEURE;
    const m = msl.get(debut);
    if (icon[i] === null || !m) return;
    const cmMsl = neigeHoraire(m.mm, m.t, bornes);
    moy[i] = (icon[i] + cmMsl) / 2;
    const j = parJour.get(String(lab).slice(0, 10));
    if (j) { j.cm += moy[i]; j.n++; }
    const l = local(new Date(debut));
    const pluie = (mm, t) => (mm > 0 ? mm * (1 - partNeige(t, bornes)) : 0);
    heures.push({ debut, jour: l.jour, h: Math.floor(l.minutes / 60), cm: moy[i],
      mm: (p[i] + m.mm) / 2, t: (tt[i] + m.t) / 2, pluie: (pluie(p[i], tt[i]) + pluie(m.mm, m.t)) / 2 });
  });
  const couvert = dates.map((d, i) => nb(neigeIcon[i]) && parJour.get(d).n === 24);
  const jourMoy = new Set(dates.filter((_, i) => couvert[i]));
  return {
    src: 'moy', raison: null, ageH,
    neige: dates.map((d, i) => (couvert[i] ? r2(parJour.get(d).cm) : neigeIcon[i])),
    srcJours: couvert.map((c, i) => (c ? 'moy' : nb(neigeIcon[i]) ? 'icon' : null)),
    cmH: time.map((lab, i) => (jourMoy.has(String(lab).slice(0, 10)) ? moy[i] : icon[i])),
    heures: heures.sort((a, b) => a.debut - b.debut),
  };
}

// Source des chutes à venir, pour l'écran : 'moy' (tous les jours à venir), 'icon' (aucun),
// 'part' (certains seulement). Un jour sans valeur ICON ne compte pas.
export function srcEcran(dates, srcJours, jour) {
  const s = srcJours.filter((x, i) => x && dates[i] >= jour);
  return !s.length ? 'icon' : s.every((x) => x === 'moy') ? 'moy' : s.some((x) => x === 'moy') ? 'part' : 'icon';
}
