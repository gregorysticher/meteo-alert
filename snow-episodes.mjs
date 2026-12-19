// snow-episodes.mjs — épisodes de neige et décision d'alerte. Fonctions pures
// (aucun accès réseau ni fichier) : testées dans test/snow-episodes.test.mjs.
//
// RÈGLES (spec B4.3, validées le 08/11/2026, précisées après la revue QA) :
//   nouvelle  cumul >= seuil, jamais alerté, et encore `hausse` cm à venir :
//             de la neige déjà tombée n'est pas « annoncée ». Cumul et « à venir »
//             comptés SANS le dernier jour de l'horizon du modèle (`horizon`, D-002) :
//             le 12/11/2026, 56,6 cm sur 64 tombaient à J+4 et ont oscillé de 9,8 à
//             37,3 cm ensuite. Depuis D-004 (Greg 2026-11-15), hausse, baisse et
//             prolongation d'un épisode alerté aussi ; seule l'annulation garde le cumul
//             complet. Message et écran montrent toujours le cumul complet
//   hausse    cumul >= cumul de la dernière alerte + pas, et `hausse` cm à venir ;
//             pas = max(`hausse`, `hausseRel` × cumul de la dernière alerte)
//             (D-001, Greg 2026-11-14 : 28 → 37 → 44 → 59 cm donnait 3 « hausse »,
//             2 avec un pas de 30 %). Les autres emplois de `hausse` (à venir, neige
//             tombée qui bloque l'annulation) restent absolus
//   baisse    cumul <= cumul de la dernière alerte - pas (même pas que la hausse,
//             D-002), épisode pas fini, au-dessus du seuil d'annulation
//   prolonge  plus de jours que lors de la dernière alerte, et au moins
//             `prolongeMin` cm sur les jours ajoutés à venir : une révision du
//             passé ou une queue de traces n'est pas une prolongation
//   annule    cumul < seuil - `marge`, sauf si au moins `hausse` cm sont déjà
//             tombés (la chute a eu lieu, comme le vent une fois la fenêtre
//             ouverte) ou si le début de l'annonce est sorti de la série (on ne
//             sait plus ce qui est tombé). La marge évite la rafale
//             alerte/annulation autour du seuil
//   decale    annulation et nouvelle dans le même run : un seul message
// Priorité pour un épisode suivi (D-002) : annulation, puis baisse, puis hausse, puis
// prolongation. Une baisse avec changement de plage est une « baisse » : le 13/11,
// 64 → 28 cm sur 3 jours était parti en « prolongé » et taisait la perte.
// Un épisode annulé qui repasse au seuil redevient une « nouvelle ».
//
// Un enregistrement d'état = { debut, fin, total, duree, annule } : les valeurs
// de la DERNIÈRE ALERTE. La plage ne bouge qu'à l'envoi d'une alerte. Le cumul
// courant est la somme des épisodes qui chevauchent cette plage : si la prévision
// scinde l'épisode, ou si une seconde chute arrive dans la plage, tout compte.
//
// SOURCE (D-018, Greg 18.12.2026) : la prévision est la moyenne ICON + MeteoSuisse, ou ICON
// seul si MeteoSuisse manque. `src` (opts et enregistrement ; absent = 'icon', états d'avant
// D-018) dit laquelle. Un changement de source n'est pas un changement de prévision. Chaque
// enregistrement garde donc aussi `icon`, la référence d'ICON à la dernière alerte : quand la
// source diffère, on compare ICON à ICON (opts.icon), avec les paliers habituels.
//   ICON n'a pas bougé d'un palier : aucun message. Vers la moyenne, l'enregistrement est recalé
//     (plage et cumul de la moyenne) et `recale` garde le cumul annoncé ; vers ICON seul
//     (MeteoSuisse en panne), il ne change pas ;
//   ICON a bougé : le message part, avec le chiffre de la source du run, s'il va dans le même
//     sens par rapport au chiffre annoncé.
// Tant que `recale` est là, une hausse ou une baisse doit aussi franchir le palier par rapport
// au chiffre annoncé (jamais « hausse » vers un chiffre plus bas que le dernier message), et une
// annulation demande qu'ICON soit tombé aussi.
//
// Les épisodes viennent d'une série qui inclut les jours passés (past_days) :
// sans eux, le cumul baisserait tout seul à mesure que l'épisode avance.

import { local as localGeneve } from './silence.mjs';

const JOUR_MS = 864e5;

const versJours = (iso) => Date.parse(`${iso}T00:00:00Z`) / JOUR_MS;

export const duree = (e) => versJours(e.fin) - versJours(e.debut) + 1;

const chevauche = (a, b) => a.debut <= b.fin && b.debut <= a.fin;

const reculer = (iso, jours) =>
  new Date((versJours(iso) - jours) * JOUR_MS).toISOString().slice(0, 10);

// Jours consécutifs avec au moins minJour cm, dans l'ordre chronologique.
export function episodes(dates, neige, { minJour, retenir = () => true }) {
  const out = [];
  let cur = null;
  dates.forEach((d, i) => {
    const v = neige[i];
    const valide = typeof v === 'number' && Number.isFinite(v) && v >= 0;
    if (valide && v >= minJour && retenir(d)) {
      if (cur) {
        cur.fin = d;
        cur.total += v;
        cur.jours.push({ d, v });
      } else {
        cur = { debut: d, fin: d, total: v, jours: [{ d, v }] };
      }
    } else if (cur) {
      out.push(cur);
      cur = null;
    }
  });
  if (cur) out.push(cur);
  return out;
}

// Plusieurs épisodes vus comme un seul : plage et cumul d'ensemble.
function agreger(liste) {
  if (!liste.length) return null;
  return {
    debut: liste[0].debut,
    fin: liste.at(-1).fin,
    total: liste.reduce((a, e) => a + e.total, 0),
    jours: liste.flatMap((e) => e.jours),
  };
}

const aVenir = (e, jour) =>
  (e?.jours ?? []).filter((j) => j.d >= jour).reduce((a, j) => a + j.v, 0);

const somme = (jours) => jours.reduce((a, j) => a + j.v, 0);
const arrondi = (x) => Math.round(x * 10) / 10;

// `horizon` et `cmHorizon` (D-004) : dernier jour de la série au moment de l'alerte et
// neige de l'épisode ce jour-là. Un run du même jour retire cette valeur de la référence,
// pour comparer les mêmes jours.
const reference = (e, horizon, src) => ({
  debut: e.debut,
  fin: e.fin,
  total: arrondi(e.total),
  duree: duree(e),
  annule: false,
  ...(horizon ? { horizon, cmHorizon: arrondi(somme(e.jours.filter((j) => j.d === horizon))) } : {}),
  ...(src ? { src } : {}),
});

// Référence ICON d'un enregistrement (D-018). Sans elle, il vient d'ICON seul : c'est lui-même.
const refIcon = (r) => {
  const { debut, fin, total, duree: n, horizon, cmHorizon } = r.icon ?? r;
  return { debut, fin, total, duree: n, annule: r.annule, ...(horizon ? { horizon, cmHorizon } : {}) };
};
// Référence ICON du run sur la plage p ; sans épisode ICON : 0 cm sur cette plage.
function iconActuel(icon, p, horizon) {
  const a = agreger(icon.filter((e) => chevauche(e, p)));
  return a ? reference(a, horizon) : { debut: p.debut, fin: p.fin, total: 0, duree: duree(p), annule: false };
}

// Enregistrement recalé sur la moyenne (D-018). Sans épisode dans la nouvelle série : 0 cm sur
// la même plage.
const recaler = (r, c, horizon, src) => ({
  ...(c ? reference(c, horizon, src) : { debut: r.debut, fin: r.fin, total: 0, duree: r.duree, annule: false, src }),
  recale: r.recale ?? r.total, icon: refIcon(r),
});

// eps : tous les épisodes de la série, y compris ceux déjà finis.
// opts : { jour, seuil, hausse, hausseRel, marge, prolongeMin, memoire, inconnus, horizon }
//   hausseRel fraction du cumul de la dernière alerte (0,3 = 30 %), 0 = pas absolu
//   horizon   dernier jour de la série du modèle (AAAA-MM-JJ) : exclu des décisions,
//            sauf de l'annulation (D-002, D-004)
//   src      source de la série : 'moy' | 'icon' (D-018) ; absent : pas de suivi de source
//   icon     épisodes de la série ICON seule, pour comparer ICON à ICON (D-018)
//   memoire  jours de passé dans la série : un épisode reste suivi tant que ses
//            jours y figurent, sinon il reviendrait comme une « nouvelle »
//   inconnus Set des dates sans valeur exploitable : pas d'annulation à l'aveugle
// Renvoie une liste de décisions { type, episode, record, apres } :
//   type    'nouvelle' | 'hausse' | 'prolonge' | 'annule' | 'decale' | null
//   record  état actuel (null pour une nouvelle)
//   apres   état une fois la décision appliquée (null = oublier l'épisode)
// Si l'envoi échoue, l'appelant garde `record` : l'alerte repart au run suivant.
export function decider(eps, records, opts) {
  const { jour, seuil, hausse, hausseRel = 0, marge = 0, prolongeMin = 0, memoire = 0,
    inconnus = new Set(), horizon, src, icon } = opts;
  const minAVenir = Math.min(hausse, seuil);
  // Une nouvelle se juge sans le dernier jour de l'horizon.
  const sansHorizon = (e) => {
    const jours = (e?.jours ?? []).filter((j) => j.d !== horizon);
    return { total: jours.reduce((a, j) => a + j.v, 0), venir: aVenir({ jours }, jour) };
  };
  // État après un message : la référence, et celle d'ICON au même moment (D-018).
  const nouvelEtat = (e) => ({ ...reference(e, horizon, src),
    ...(src === 'moy' && icon ? { icon: iconActuel(icon, e, horizon) } : {}) });
  const pasDe = (total) => Math.max(hausse, hausseRel * total);
  // Palier franchi par rapport au chiffre du dernier message, dans le sens du type.
  const sens = (type, total, annonce) => (type === 'hausse' ? total >= annonce + pasDe(annonce)
    : type === 'baisse' ? total <= annonce - pasDe(annonce) : total > annonce - pasDe(annonce));
  const nouvelleOk = (e) => {
    const s = sansHorizon(e);
    return s.total >= seuil && s.venir >= minAVenir;
  };
  // Ce que dirait l'alerte sur ICON seul, contre la référence ICON `ref` (D-018).
  const typeIcon = (ref) => {
    const t = decider(icon, [ref], { ...opts, src: undefined, icon: undefined })
      .find((d) => d.record === ref)?.type ?? null;
    return t === 'decale' ? 'annule' : t;
  };
  const decisions = [];
  const lies = new Set();

  for (const r of [...records].sort((a, b) => a.debut.localeCompare(b.debut))) {
    const touches = eps.filter((e) => chevauche(e, r));
    // Deux épisodes alertés que la prévision a fusionnés : un seul suivi.
    if (touches.some((e) => lies.has(e))) {
      // Fusionnés par la seule série d'une autre source (D-018) : les deux suivis restent, sinon
      // le second repartirait en « nouvelle » au retour de la moyenne.
      const garde = src && (r.src ?? 'icon') !== src && r.fin >= reculer(jour, memoire);
      decisions.push({ type: null, episode: null, record: r, apres: garde ? r : null });
      continue;
    }
    touches.forEach((e) => lies.add(e));
    const c = agreger(touches);
    const tombe = (c?.jours ?? []).filter((j) => j.d < jour).reduce((a, j) => a + j.v, 0);
    const effondre = (c?.total ?? 0) < seuil - marge;
    const finDeMemoire = r.fin < reculer(jour, memoire);
    const pas = pasDe(r.total);
    const annonce = r.recale ?? r.total;
    // Ni annulation ni baisse à l'aveugle : épisode en cours, début encore dans la série,
    // aucune valeur inconnue sur la plage annoncée.
    const jugeable = r.fin >= jour && r.debut >= reculer(jour, memoire) &&
      ![...inconnus].some((d) => d >= r.debut && d <= r.fin);
    // D-004 : hausse, baisse et prolongation se jugent sans le dernier jour de l'horizon,
    // contre la dernière alerte sur les mêmes jours (même horizon, runs du même jour : sa
    // valeur de ce jour-là est retirée). Le changement doit aussi se voir dans le cumul
    // complet, celui du message : jamais « revue à la baisse 85 cm (89 cm…) ». Seule
    // l'annulation garde le cumul complet seul.
    const sJours = (c?.jours ?? []).filter((j) => j.d !== horizon);
    const sTotal = somme(sJours);
    const sVenir = somme(sJours.filter((j) => j.d >= jour));
    const base = r.total - (horizon && r.horizon === horizon ? r.cmHorizon ?? 0 : 0);
    const sDuree = sJours.length ? duree({ debut: sJours[0].d, fin: sJours.at(-1).d }) : 0;
    // Même horizon et plage finissant ce jour-là : la durée de référence l'exclut aussi.
    const rDuree = r.duree - (horizon && r.horizon === horizon && r.fin === horizon ? 1 : 0);

    // Source différente de celle de l'enregistrement (D-018) : rien n'est comparable.
    // ICON contre ICON, mêmes règles ; le message porte le chiffre de la source du run.
    if (src && icon && (r.src ?? 'icon') !== src) {
      const ref = refIcon(r);
      let t = typeIcon(ref);
      // ICON a vraiment baissé : le chiffre du run dit si c'est une baisse ou une annulation.
      if (t === 'annule' || t === 'baisse') t = effondre ? 'annule' : 'baisse';
      if (r.annule) {
        // Annulé sur la moyenne puis ICON seul : ICON pouvait déjà être au-dessus du seuil.
        t = c && nouvelleOk(c) && (src === 'moy' || c.total >= ref.total + pasDe(ref.total)) ? 'nouvelle' : null;
      } else if (t === 'annule') {
        // ICON déjà sous le seuil à l'annonce, ou nouvelle source au-dessus : rien de nouveau.
        if (ref.total < seuil - marge || !effondre || tombe >= hausse) t = null;
      } else if (t && (!c || effondre || !sens(t, c.total, annonce))) t = null;
      else if (t === 'prolonge' && duree(c) <= r.duree) t = null;

      const trou = [...inconnus].some((d) => d >= r.debut && d <= r.fin);
      const apres = t === 'annule' ? { ...r, annule: true, icon: iconActuel(icon, r, horizon), ...(src === 'moy' ? { src } : {}) }
        : t ? nouvelEtat(c)
          : finDeMemoire ? null
            : src !== 'moy' || trou ? r
              : r.annule ? { ...r, src, icon: ref }
                : recaler(r, c, horizon, src);
      decisions.push({ type: t, episode: c, record: r, apres });
      continue;
    }
    // Recalé (D-018) : le chiffre de référence n'a pas été annoncé. Pas d'annulation tant
    // qu'ICON n'a pas baissé d'un palier (le seul changement de source suffirait), et une
    // révision d'ICON contre le dernier message compte aussi (neige entrée le dernier jour de
    // l'horizon au run du basculement, par exemple).
    const ti = r.recale != null && icon ? typeIcon(refIcon(r)) : null;
    const iconTient = r.recale != null && icon && ti !== 'annule' && ti !== 'baisse';

    let type = null;
    if (r.annule) {
      if (c && nouvelleOk(c)) type = 'nouvelle';
    } else if (effondre && tombe < hausse && jugeable && !iconTient) {
      type = 'annule';
    } else if (c && !effondre && jugeable && sTotal <= base - pas && c.total <= r.total - pas &&
        (r.recale == null || sens('baisse', c.total, annonce))) {
      type = 'baisse';
    } else if (c && sTotal >= base + pas && c.total >= r.total + pas && sVenir >= hausse &&
        (r.recale == null || sens('hausse', c.total, annonce))) {
      type = 'hausse';
    } else if (c && !effondre && sTotal > base - pas && c.total > r.total - pas &&
        sDuree > rDuree) {
      // Une forte baisse n'est jamais une « prolongation », même quand une valeur
      // inconnue empêche de la notifier comme baisse.
      const ajoutes = sJours.filter((j) => j.d >= jour && (j.d < r.debut || j.d > r.fin));
      if (somme(ajoutes) >= prolongeMin && ajoutes.length) type = 'prolonge';
    }

    if (!type && !r.annule && c && !effondre && jugeable && ['hausse', 'baisse', 'annule'].includes(ti)) {
      const x = ti === 'annule' ? 'baisse' : ti;
      if (sens(x, c.total, annonce)) type = x;
    }

    if (type === 'annule') {
      decisions.push({ type, episode: c, record: r,
        apres: { ...r, annule: true, ...(src && icon ? { icon: iconActuel(icon, r, horizon) } : {}) } });
    } else if (type) {
      decisions.push({ type, episode: c, record: r, apres: nouvelEtat(c) });
    } else {
      decisions.push({ type: null, episode: c, record: r, apres: finDeMemoire ? null : r });
    }
  }

  for (const e of eps) {
    if (lies.has(e) || !nouvelleOk(e)) continue;
    decisions.push({ type: 'nouvelle', episode: e, record: null, apres: nouvelEtat(e) });
  }

  // Annonce déplacée sans chevauchement : un seul message plutôt que
  // « Annulé » et « Neige annoncée » ensemble.
  const a = decisions.findIndex((d) => d.type === 'annule');
  const n = decisions.findIndex((d) => d.type === 'nouvelle' && !d.record);
  if (a >= 0 && n >= 0) {
    const fusion = { type: 'decale', episode: decisions[n].episode,
      record: decisions[a].record, apres: decisions[n].apres };
    return [...decisions.filter((_, i) => i !== a && i !== n), fusion];
  }
  return decisions;
}

// Ligne neige de l'écran (spec B4.2), dérivée des décisions de l'alerte : un épisode
// alerté ou encore suivi est montré avec le cumul que voit l'alerte (somme des
// épisodes qui chevauchent l'annonce). Inversé si le cumul atteint le seuil. Entre deux
// alertes, c'est la valeur courante de la prévision, qui peut bouger sans message.
// `episodes` : tous les épisodes ouverts, par ordre de priorité, car l'écran prend le
// premier pas encore fini au moment du rendu : au seuil avec de la neige à venir, puis au
// seuil, puis les autres ; à rang égal, le plus proche. `jours` : la série du run, lue
// selon la date du rendu.
export function ecranNeige(eps, dates, neige, decisions, opts) {
  const { jour, seuil, hausse, minAffichage, retenir = () => true } = opts;
  const minAVenir = Math.min(hausse, seuil);
  const suivis = decisions.filter((d) =>
    d.episode && d.episode.fin >= jour && d.apres && !d.apres.annule);
  const candidats = suivis.map((d) => ({ e: d.episode, ok: d.episode.total >= seuil }));
  const rang = (c) => (c.ok ? (aVenir(c.e, jour) >= minAffichage ? 0 : 1) : 2);
  for (const e of eps) {
    if (e.fin < jour || suivis.some((d) => chevauche(e, d.episode))) continue;
    const venir = aVenir(e, jour);
    if (e.total >= seuil && venir >= minAVenir) candidats.push({ e, ok: true });
    else if (venir >= minAffichage) candidats.push({ e, ok: false });
  }
  candidats.sort((a, b) => rang(a) - rang(b) || a.e.debut.localeCompare(b.e.debut));
  const episodes = candidats.map((c) =>
    ({ cm: Math.round(c.e.total), de: c.e.debut, a: c.e.fin, ok: c.ok }));

  const valeur = (i) => (typeof neige[i] === 'number' && Number.isFinite(neige[i]) ? neige[i] : 0);
  const jours = dates.flatMap((d, i) =>
    (d >= jour && retenir(d) ? [{ d, cm: Math.round(valeur(i) * 10) / 10 }] : []));
  const j5 = jours.reduce((a, x) => a + x.cm, 0);
  return {
    jour,
    min: minAffichage,
    j0: Math.round(valeur(dates.indexOf(jour))),
    j5: Math.round(j5),
    jours,
    episodes,
    episode: episodes[0] ?? null,
  };
}

// D-008, Décision 4 (Greg 24.11.2026) : à l'écran, un épisode COMMENCÉ montre la neige qui
// reste à tomber, aujourd'hui compris à partir de l'heure de l'envoi, et la plage restante,
// pas le cumul depuis son début. Sous `min` cm restants, il laisse la place à l'épisode
// suivant, ou à rien. Avant son début, rien ne change : cumul complet, le chiffre de l'alerte.
// Les alertes ne changent pas (cumul de l'épisode).
// Appelée par wind-alert à chaque envoi vers TRMNL (toutes les 4 h, et quand l'alerte neige
// change d'épisode), sur le contenu de data/neige-ecran.json, qui garde les cumuls. n =
// cet objet ; maintenantMs = heure de l'envoi. Champs ajoutés à chaque épisode (rien de
// retiré) : `total` (cumul complet de l'épisode, celui de l'alerte) et `cours` (vrai si
// commencé : `cm` et `de` sont alors ce qui reste). D-013 (13.12.2026) : `deb`, premier jour
// de l'épisode entier, pour le libellé « Épisode Mer 09 → Ven 11 : 45 » ; l'écran refait le
// même calcul de reste à l'heure du rendu, entre deux envois.
// Aujourd'hui : heures restantes de `h` (60 heures depuis le run neige) si elles couvrent
// la fin de la journée, sinon la journée entière de `jours` (jamais moins que la prévision).
export function resteEcran(n, maintenantMs, { minAffichage = n?.min ?? 5, minJour = 1, local = localGeneve } = {}) {
  if (!Array.isArray(n?.episodes)) return n;   // fichier sans liste : rien à recalculer
  const auj = local(new Date(maintenantMs)).jour;
  const parJour = new Map((n.jours ?? []).map((x) => [x.d, Number.isFinite(x.cm) ? x.cm : 0]));
  let resteAuj = parJour.get(auj) ?? 0;
  const h = n.h;
  if (h && Number.isFinite(h.h0) && Array.isArray(h.cm)) {
    let s = 0, trou = false;
    // h couvre la fin de la journée si sa dernière heure finit demain (minuit pile compris).
    const fin = local(new Date((h.h0 + h.cm.length * 3600) * 1000)).jour > auj;
    h.cm.forEach((cm, i) => {
      // Jour de l'étiquette Open-Meteo (fin de l'heure), comme neigeJournaliere : l'heure
      // 23h-24h est déjà dans le cumul de demain, la compter ici la doublerait.
      const finH = (h.h0 + (i + 1) * 3600) * 1000;
      if (local(new Date(finH)).jour !== auj || finH <= maintenantMs) return;
      if (typeof cm !== 'number' || !Number.isFinite(cm)) trou = true;
      else s += cm;
    });
    if (trou) resteAuj = Math.max(resteAuj, s);   // jour sans valeur = 0 dans jours
    else if (fin) resteAuj = s;
  }
  const resteJour = (d) => (d === auj ? resteAuj : d > auj ? parJour.get(d) ?? 0 : 0);
  const episodes = [];
  for (const e of n.episodes) {
    if (e.de > auj) {
      episodes.push({ ...e, deb: e.de, total: e.cm, cours: false });
      continue;
    }
    if (e.a < auj) continue;                    // fini : l'écran l'écartait déjà
    const jours = [...parJour.keys()].filter((d) => d >= auj && d <= e.a).sort();
    if (!jours.includes(auj)) jours.unshift(auj);
    const reste = jours.reduce((a, d) => a + resteJour(d), 0);
    if (reste < minAffichage) continue;
    const de = jours.find((d) => resteJour(d) >= minJour) ?? auj;
    episodes.push({ ...e, cm: Math.round(reste), de, deb: e.de, total: e.cm, cours: true });
  }
  return { ...n, episodes, episode: episodes[0] ?? null };
}
