// snow-moyenne.mjs (D-018) : magasin des heures MeteoSuisse et moyenne heure par heure.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fusionner, serieMoyenne, srcEcran, runMs, couvre } from '../snow-moyenne.mjs';
import { decider } from '../snow-episodes.mjs';
import { rapportTemperature, neigeJournaliere } from '../snow-conversion.mjs';

const H = 36e5;
const T0 = Date.UTC(2026, 11, 18, 23);            // 19.12 à 0h, heure de Genève
const K = rapportTemperature(-5);
const heures = (debut, n, mm, t = -5) => Array.from({ length: n }, (_, i) => ({ debut: debut + i * H, mm, t }));
const lire = (m) => new Map(m.mm.map((v, i) => [m.h0 * 1000 + i * H, v]));

test('magasin : le run récent l\'emporte, les heures passées restent, un vieux run ne change rien', () => {
  const a = fusionner(null, { run: '202612182300', heures: heures(T0, 10, 1) }, T0);
  const b = fusionner(a, { run: '202612190500', heures: heures(T0 + 5 * H, 10, 2) }, T0 + 6 * H);
  assert.deepEqual([b.run, b.mm.length], ['202612190500', 15]);
  assert.equal(lire(b).get(T0 + 4 * H), 1);
  assert.equal(lire(b).get(T0 + 5 * H), 2);
  assert.equal(fusionner(b, { run: '202612190100', heures: heures(T0, 3, 9) }, T0 + 7 * H), b);
});

test('magasin : trou gardé à null, heures de plus de 9 jours élaguées', () => {
  const a = fusionner(null, { run: '202612190000', heures: [...heures(T0, 2, 1), ...heures(T0 + 4 * H, 1, 3)] }, T0);
  assert.deepEqual(a.mm, [1, 1, null, null, 3]);
  const b = fusionner(a, { run: '202612290000', heures: heures(T0 + 240 * H, 2, 5) }, T0 + 240 * H);
  assert.deepEqual([b.h0, b.mm], [(T0 + 240 * H) / 1000, [5, 5]]);
});

const dates = ['2026-12-19', '2026-12-20'];
const hourly = (mm, t = -5) => {
  const time = dates.flatMap((d) => Array.from({ length: 24 }, (_, k) => `${d}T${String(k).padStart(2, '0')}:00`));
  return { time, precipitation: time.map(() => mm), temperature_2m: time.map(() => t) };
};
const serie = (magasin, plus = {}) => {
  const h = plus.hourly ?? hourly(2);
  return serieMoyenne({ hourly: h, dates, neigeIcon: neigeJournaliere(h, dates), decalageS: 3600,
    magasin, maintenantMs: T0 + 12 * H, ...plus });
};
const RUN = '202612191000';

test('moyenne : jour = étiquettes 00:00 à 23:00, donc l\'heure 23h-24h compte le lendemain', () => {
  // Première étiquette 19.12 00:00 = heure qui commence le 18 à 23 h.
  const m = { run: RUN, h0: T0 / 1000 - 3600, mm: Array(48).fill(0), t: Array(48).fill(-5) };
  m.mm[24] = 10;                                   // étiquette 20.12 00:00
  const s = serie(m);
  assert.equal(s.src, 'moy');
  assert.equal(s.neige[0], Math.round(24 * K * 100) / 100);
  assert.equal(s.neige[1], Math.round((24 * K + 5 * K) * 100) / 100);
  assert.deepEqual(s.srcJours, ['moy', 'moy']);
  assert.ok(Math.abs(s.cmH.slice(24).reduce((a, b) => a + b, 0) - s.neige[1]) < 0.01, 'heures = jour');
});

test('moyenne : températures propres à chaque modèle (pluie chez l\'un, neige chez l\'autre)', () => {
  const m = { run: RUN, h0: T0 / 1000 - 3600, mm: Array(48).fill(2), t: Array(48).fill(6) };
  assert.equal(serie(m).neige[0], Math.round(24 * K * 100) / 100, 'la moitié d\'ICON');
});

test('jour incomplet chez MeteoSuisse : ICON seul ce jour-là, source de l\'écran « part »', () => {
  const m = { run: RUN, h0: T0 / 1000 - 3600, mm: Array(47).fill(0), t: Array(47).fill(-5) };
  const s = serie(m);
  assert.deepEqual(s.srcJours, ['moy', 'icon']);
  assert.equal(s.neige[1], Math.round(48 * K * 100) / 100);
  assert.ok(Math.abs(s.cmH[30] - 2 * K) < 1e-9, 'heures de ce jour : ICON aussi');
  assert.equal(srcEcran(dates, s.srcJours, dates[0]), 'part');
  assert.equal(srcEcran(dates, s.srcJours, dates[1]), 'icon');
});

test('absent, périmé ou sans décalage : ICON seul, avec la raison', () => {
  const m = { run: '202612181000', h0: T0 / 1000 - 3600, mm: Array(48).fill(0), t: Array(48).fill(-5) };
  assert.match(serie(null).raison, /absent/);
  assert.match(serie(m).raison, /périmé/);
  assert.equal(serie(m, { ageMaxH: 48 }).src, 'moy');
  assert.match(serie({ ...m, run: RUN }, { decalageS: undefined }).raison, /décalage/);
  assert.deepEqual(serie(null).neige, neigeJournaliere(hourly(2), dates));
  assert.ok(Number.isNaN(runMs('bidon')));
});

test('heure ICON invalide : jour inconnu (null), jamais la valeur de MeteoSuisse seule', () => {
  const h = hourly(2);
  h.precipitation[5] = null;
  const m = { run: RUN, h0: T0 / 1000 - 3600, mm: Array(48).fill(1), t: Array(48).fill(-5) };
  assert.equal(serie(m, { hourly: h }).neige[0], null);
});

// ---- changement de source dans decider() -------------------------------------------------

const OPT = { jour: '2026-12-19', seuil: 10, hausse: 5, hausseRel: 0.3, marge: 2, prolongeMin: 2, memoire: 7, horizon: '2026-12-23' };
const ep = (v) => ({ debut: '2026-12-19', fin: '2026-12-20', total: v[0] + v[1], jours: v.map((x, i) => ({ d: dates[i], v: x })) });
const rec = { debut: '2026-12-19', fin: '2026-12-20', total: 75.2, duree: 2, annule: false };

const avec = (src, icon, plus = {}) => ({ ...OPT, src, icon, ...plus });
const un = (eps, r, src, icon, plus) => decider(eps, [r], avec(src, icon, plus))[0];
const I = (v) => [ep(v)];

test('vers la moyenne, ICON stable : aucun message, recalage ; ensuite palier contre la moyenne ET le chiffre annoncé', () => {
  const d = un(I([20, 20]), rec, 'moy', I([35, 35]));
  assert.equal(d.type, null);
  assert.deepEqual([d.apres.total, d.apres.recale, d.apres.src, d.apres.icon.total], [40, 75.2, 'moy', 75.2]);
  const r = d.apres;
  assert.equal(un(I([18, 18]), r, 'moy', I([33, 33])).type, null);
  const b = un(I([10, 10]), r, 'moy', I([18, 18]));
  assert.equal(b.type, 'baisse');
  assert.deepEqual([b.apres.recale, b.apres.icon.total], [undefined, 36]);
  assert.equal(un(I([30, 30]), r, 'moy', I([50, 50])).type, null, '60 : sous les 75 annoncés, pas une hausse');
  assert.equal(un(I([50, 50]), r, 'moy', I([80, 80])).type, 'hausse');
  // Annoncé 20, recalé 35 : 24 n'est pas une baisse.
  const bas = { ...r, total: 35, recale: 20 };
  assert.equal(un(I([12, 12]), bas, 'moy', I([10, 10])).type, null);
});

test('vers la moyenne, ICON a vraiment bougé : message avec le chiffre de la moyenne', () => {
  const r = { ...rec, total: 20 };
  const h = un(I([22, 23]), r, 'moy', I([45, 45]));
  assert.deepEqual([h.type, h.apres.total, h.apres.src, h.apres.icon.total], ['hausse', 45, 'moy', 90]);
  // ICON 75 -> 100, moyenne 60 : pas une « hausse » vers un chiffre plus bas.
  assert.equal(un(I([30, 30]), rec, 'moy', I([50, 50])).type, null);
  const a = un([], rec, 'moy', []);
  assert.deepEqual([a.type, a.apres.annule], ['annule', true]);
});

test('annulation : jamais due au seul changement de source', () => {
  const r = { ...rec, total: 14 };
  const d = un(I([3, 4]), r, 'moy', I([7, 7]));
  assert.deepEqual([d.type, d.apres.recale], [null, 14]);
  assert.equal(un(I([3, 4]), d.apres, 'moy', I([7, 7])).type, null, 'ICON tient encore');
  assert.equal(un(I([1, 1]), d.apres, 'moy', I([2, 2])).type, 'annule');
  const vide = un([], r, 'moy', I([7, 7]));
  assert.deepEqual([vide.type, vide.apres.total, vide.apres.recale], [null, 0, 14]);
});

test('MeteoSuisse en panne : ICON contre ICON, les vraies révisions partent', () => {
  const r = { ...rec, total: 15, src: 'moy', icon: { ...rec, total: 22 } };
  const rien = un(I([11, 12]), r, 'icon', I([11, 12]));
  assert.deepEqual([rien.type, rien.apres], [null, r], 'ICON 22 -> 23 : pas de fausse hausse 15 -> 23');
  const h = un(I([40, 45]), r, 'icon', I([40, 45]));
  assert.deepEqual([h.type, h.apres.total, h.apres.src], ['hausse', 85, 'icon']);
  assert.equal(un([], r, 'icon', []).type, 'annule');
  // ICON à 0 dès l'annonce (chute vue par MeteoSuisse seul) : la panne n'annule rien.
  assert.equal(un([], { ...r, icon: { ...rec, total: 0 } }, 'icon', []).type, null);
  // Annulé sur la moyenne alors qu'ICON restait à 14.
  const annule = { ...r, annule: true, icon: { ...rec, total: 14 } };
  assert.equal(un(I([7, 7]), annule, 'icon', I([7, 7])).type, null);
  assert.equal(un(I([30, 30]), annule, 'icon', I([30, 30])).type, 'nouvelle');
});

test('panne puis retour : message sur ICON, puis recalage silencieux', () => {
  const r = { ...rec, total: 15, src: 'moy', icon: { ...rec, total: 22 } };
  const h = un(I([40, 45]), r, 'icon', I([40, 45]));
  const retour = un(I([25, 25]), h.apres, 'moy', I([41, 44]));
  assert.deepEqual([retour.type, retour.apres.total, retour.apres.recale], [null, 50, 85]);
});

// Séquences trouvées par la revue indépendante du 19.12.2026 (état reporté d'un run à l'autre).
const suite = (v) => ({ debut: dates[0], fin: CAL[v.length - 1], total: v.reduce((a, b) => a + b, 0),
  jours: v.map((x, i) => ({ d: CAL[i], v: x })) });
const CAL = ['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'];

test('revue N1 : neige entrée le dernier jour de l\'horizon au basculement -> hausse le lendemain', () => {
  const r = { ...rec, fin: '2026-12-23', duree: 5, total: 60 };
  const v = [suite([28, 28, 2, 2, 50])];
  const d = un(v, r, 'moy', v);
  assert.deepEqual([d.type, d.apres.recale], [null, 60], 'dernier jour : D-004 retient');
  const l = un(v, d.apres, 'moy', v, { jour: '2026-12-20', horizon: '2026-12-24' });
  assert.deepEqual([l.type, l.apres.total, l.apres.recale], ['hausse', 110, undefined]);
});

test('revue N2 : recalé puis effondré -> annulé même si ICON garde quelques cm', () => {
  const r = { ...rec, total: 45, recale: 75, src: 'moy', icon: { ...rec, total: 75 } };
  assert.equal(un(I([3, 4]), r, 'moy', I([7, 7])).type, 'annule');
  assert.equal(un(I([3, 4]), { ...rec, total: 75 }, 'moy', I([7, 7])).type, 'annule');
});

test('revue N3 : ICON s\'effondre au basculement, la moyenne tient -> baisse', () => {
  const d = un(I([10, 10]), rec, 'moy', I([2, 3]));
  assert.deepEqual([d.type, d.apres.total], ['baisse', 20]);
});

test('revue N4 : annulé pendant une panne, ICON revient pendant la panne -> réannoncé', () => {
  const r = { ...rec, total: 40, src: 'moy', icon: { ...rec, total: 60 } };
  const a = un([], r, 'icon', []);
  assert.equal(a.type, 'annule');
  assert.equal(un(I([25, 25]), a.apres, 'icon', I([25, 25])).type, 'nouvelle');
});

test('revue N5 : deux épisodes fusionnés par ICON seul -> pas de « nouvelle » répétée au retour', () => {
  const e = (i, v) => ({ debut: CAL[i], fin: CAL[i], total: v, jours: [{ d: CAL[i], v }] });
  const un1 = [e(0, 20), e(2, 20)];
  const fusion = [suite([20, 1.2, 20])];
  let etat = decider(un1, [], avec('moy', fusion)).map((d) => d.apres);
  assert.equal(etat.length, 2);
  for (const src of ['icon', 'moy', 'icon', 'moy']) {
    const ds = decider(src === 'moy' ? un1 : fusion, etat, avec(src, fusion));
    assert.deepEqual(ds.map((d) => d.type).filter(Boolean), [], src);
    etat = ds.map((d) => d.apres).filter(Boolean);
    assert.equal(etat.length, 2);
  }
});

test('jour inconnu au basculement : pas de recalage ce run-là', () => {
  const d = un(I([8, 7]), { ...rec, total: 40 }, 'moy', I([20, 20]), { inconnus: new Set(['2026-12-20']) });
  assert.deepEqual([d.type, d.apres.total, d.apres.src], [null, 40, undefined]);
});

test('épisode déplacé au run du basculement : un seul message « décalé »', () => {
  const loin = { debut: '2026-12-22', fin: '2026-12-22', total: 15, jours: [{ d: '2026-12-22', v: 15 }] };
  const d = decider([loin], [{ ...rec, total: 30 }], avec('moy', [{ ...loin, total: 20 }]));
  assert.deepEqual(d.map((x) => x.type), ['decale']);
});

test('ICON seul : une nouvelle passe ; sans src : règles d\'avant', () => {
  const d = decider(I([20, 20]), [], avec('icon', I([20, 20])));
  assert.deepEqual([d[0].type, d[0].apres.src], ['nouvelle', 'icon']);
  assert.equal(decider(I([20, 20]), [rec], OPT)[0].type, 'baisse');
});

test('run MeteoSuisse tronqué : ne couvre pas, donc refusé', () => {
  assert.equal(couvre(heures(T0, 48, 1), T0 + 5 * H, T0 + 48 * H), true);
  assert.equal(couvre(heures(T0, 47, 1), T0 + 5 * H, T0 + 48 * H), false);
  assert.equal(couvre([...heures(T0, 10, 1), ...heures(T0 + 11 * H, 37, 1)], T0, T0 + 48 * H), false);
});
