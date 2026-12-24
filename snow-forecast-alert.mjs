// Alerte chute de neige annoncée — Les Collines (2022 m), Portes du Soleil.
//
// Source : Open-Meteo, modèle meteoswiss_icon_seamless (ICON-CH1 ~1 km puis
// ICON-CH2 ~2 km, 120 h d'horizon). Coordonnées et altitude de la station
// IMIS ILI2, pour rester cohérent avec l'alerte neige fraîche.
// Le nom du modèle est vérifié contre l'API : "meteoswiss_seamless" est refusé
// (HTTP 400, "invalid String value") et a laissé l'alerte aveugle du 15/10 au
// 07/11/2026.
//
// Un "épisode" = jours consécutifs avec de la neige, jours passés compris
// (past_days), sinon le cumul baisserait tout seul à mesure que l'épisode
// avance. L'alerte se déclenche sur le cumul de l'épisode, pas sur une seule
// journée. Règles d'envoi (nouvelle, hausse, baisse, prolongation, annulation) :
// snow-episodes.mjs.
//
// Depuis D-018 (Greg 18.12.2026) : le chiffre de l'alerte et de l'écran est la MOYENNE d'ICON
// et de MeteoSuisse Planachaux (snow-moyenne.mjs). MeteoSuisse absent ou périmé : ICON seul,
// dit à l'écran et dans le message. ICON reste la source critique (sans lui, pas d'alerte).
//
// Neige en cm : conversion D-005 (snow-conversion.mjs), précipitation horaire × part
// neige × rapport selon la température, et non plus snowfall_sum (0,7 cm/mm fixe), gardé
// au journal pour comparaison.
//
// Saison : 15 octobre → 15 avril.
//
// Env requis  : NTFY_TOPIC_NEIGE
// Env optionnel :
//   DRY_RUN=true         → analyse sans notifier ni écrire
//   SEUIL_CM=10          → seuil en cm (variable de dépôt SEUIL_NEIGE_CM)
//   SEUIL_FORCE=<cm>     → surcharge manuelle : ni annulation ni état écrit, un
//                          seuil de test ne doit pas toucher aux vrais épisodes
//   HAUSSE_CM=5          → nouvelle alerte si le cumul monte d'autant (variable
//                          de dépôt HAUSSE_NEIGE_CM)
//   HAUSSE_PCT=30        → ... ou de ce pourcentage du cumul de la dernière alerte,
//                          le plus grand des deux (variable HAUSSE_NEIGE_PCT, D-001)
//   MARGE_CM=2           → annulation seulement sous seuil - marge (variable
//                          de dépôt MARGE_ANNUL_NEIGE_CM ; 0 = sous le seuil)
//   PROLONGE_MIN_CM=2    → neige minimale sur les jours ajoutés pour une
//                          prolongation (variable PROLONGE_MIN_NEIGE_CM)
//   TEMP_NEIGE_C=-5      → conversion D-005 : en dessous, toute la précipitation compte
//                          en neige (variable de dépôt TEMP_NEIGE_C)
//   TEMP_PLUIE_C=5       → ... au-dessus, rien (variable TEMP_PLUIE_C)
//   MSL_AGE_MAX_H=12     → MeteoSuisse périmé au-delà, en heures : ICON seul (variable
//                          MSL_AGE_MAX_H, D-018)
//   AFFICHAGE_CM=5       → à l'écran, chute montrée sans inversion à partir de ce
//                          cumul à venir (variable AFFICHAGE_NEIGE_CM)
//
// Écrit data/neige-ecran.json, que wind-alert joint au payload TRMNL : l'écran
// montre le chiffre de l'alerte (docs/contrat-trmnl.md).
//   IGNORER_SAISON=true  → force l'analyse hors saison (test en été)

import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from "fs";
import { notifier, sortieSiEchecs, echecs as echecsNtfy } from "./notify.mjs";
import { fetchEssai } from "./reseau.mjs";
import { initSources, informatif, sourceOk, bilanSources } from "./gravite.mjs";
import { journaliserPrevision } from "./snow-qa.mjs";
import { detailJours, heuresDetail, hauteurModele, POUDRE } from "./snow-detail.mjs";
import { episodes as decouper, decider, ecranNeige } from "./snow-episodes.mjs";
import { journaliserEnvoi } from "./snow-verdict.mjs";
import { neigeJournaliere, neigeHoraire, TEMP_NEIGE_C, TEMP_PLUIE_C } from "./snow-conversion.mjs";
import { previsionMsl, heuresIcon, cumuls, DEBUT_RELEVE_H } from "./snow-msl.mjs";
import { fusionner, lireMagasin, ecrireMagasin, serieMoyenne, srcEcran, couvre, AGE_MAX_H } from "./snow-moyenne.mjs";

// ══════ PARAMÈTRES ══════
const LAT = 46.1913556421;
const LON = 6.8277969399;
const ALT = 2022;
const LIEU = "Les Collines";

const SEUIL_CM = Number(process.env.SEUIL_CM) || 20;  // cumul sur l'épisode
// Virgule décimale et signe moins typographique acceptés (« -2,5 », « −3 ») ; une valeur
// non vide qui n'est pas un nombre rend le run rouge, défaut utilisé.
const nombreEnv = (nom, defaut) => {
  const v = process.env[nom];
  if (v === undefined || v.trim() === "") return defaut;
  const n = Number(v.trim().replace(",", ".").replace("−", "-"));
  if (Number.isFinite(n)) return n;
  console.error(`Variable invalide : ${nom} = « ${v} » n'est pas un nombre — défaut ${defaut} utilisé.`);
  process.exitCode = 1;
  return defaut;
};
const HAUSSE_CM = nombreEnv("HAUSSE_CM", 5);
const HAUSSE_PCT = nombreEnv("HAUSSE_PCT", 30);
const MARGE_CM = nombreEnv("MARGE_CM", 2);
const PROLONGE_MIN_CM = nombreEnv("PROLONGE_MIN_CM", 2);
const AFFICHAGE_CM = nombreEnv("AFFICHAGE_CM", 5);
const MSL_AGE_MAX = nombreEnv("MSL_AGE_MAX_H", AGE_MAX_H);
const TEMP_NEIGE = nombreEnv("TEMP_NEIGE_C", TEMP_NEIGE_C);
const TEMP_PLUIE = nombreEnv("TEMP_PLUIE_C", TEMP_PLUIE_C);
// Page détail (snow-detail.mjs) : « jour de poudre ». Information seulement.
const POUDRE_REGL = {
  cm: nombreEnv("POUDRE_CM", POUDRE.cm), soleilH: nombreEnv("POUDRE_SOLEIL_H", POUDRE.soleilH),
  rafalesKmh: nombreEnv("POUDRE_RAFALES_KMH", POUDRE.rafalesKmh), tmaxC: nombreEnv("POUDRE_TMAX_C", POUDRE.tmaxC),
};
const FICHIER_ECRAN = "data/neige-ecran.json";
const SEUIL_FORCE = Boolean(process.env.SEUIL_FORCE);

// Réglage absurde : le script tourne avec les défauts, mais le run est rouge.
function reglages() {
  const r = { hausse: HAUSSE_CM, hausseRel: HAUSSE_PCT / 100, marge: MARGE_CM,
    prolongeMin: PROLONGE_MIN_CM, affichage: AFFICHAGE_CM, mslAgeMax: MSL_AGE_MAX,
    bornes: { neige: TEMP_NEIGE, pluie: TEMP_PLUIE } };
  const refuser = (msg, cle, defaut) => {
    const texte = typeof defaut === "object" ? `${defaut.neige} / ${defaut.pluie} °C` : defaut;
    console.error(`Variable invalide : ${msg} — défaut ${texte} utilisé.`);
    process.exitCode = 1;
    r[cle] = defaut;
  };
  if (r.hausse <= 0) refuser(`HAUSSE_CM = ${r.hausse}`, "hausse", 5);
  if (!(HAUSSE_PCT >= 0 && HAUSSE_PCT <= 100)) refuser(`HAUSSE_PCT = ${HAUSSE_PCT}`, "hausseRel", 0.3);
  if (r.affichage <= 0) refuser(`AFFICHAGE_CM = ${r.affichage}`, "affichage", 5);
  if (!(r.mslAgeMax > 0 && r.mslAgeMax <= 48)) refuser(`MSL_AGE_MAX_H = ${r.mslAgeMax}`, "mslAgeMax", AGE_MAX_H);
  if (r.prolongeMin < 0) refuser(`PROLONGE_MIN_CM = ${r.prolongeMin}`, "prolongeMin", 2);
  if (!(TEMP_NEIGE < TEMP_PLUIE && TEMP_NEIGE >= -20 && TEMP_PLUIE <= 20)) {
    refuser(`TEMP_NEIGE_C = ${TEMP_NEIGE}, TEMP_PLUIE_C = ${TEMP_PLUIE}`, "bornes",
      { neige: TEMP_NEIGE_C, pluie: TEMP_PLUIE_C });
  }
  if (!SEUIL_FORCE && (r.marge < 0 || r.marge >= SEUIL_CM)) {
    refuser(`MARGE_CM = ${r.marge}, seuil ${SEUIL_CM}`, "marge", Math.min(2, SEUIL_CM / 2));
  }
  return r;
}
const MIN_JOUR_CM = 1;                                // ignore les traces
const JOURS_PASSES = 7;                               // épisode en cours

const SAISON_DEBUT = 1015;
const SAISON_FIN = 415;

const TZ = "Europe/Zurich";
const JOURS = ["Di", "Lu", "Ma", "Me", "Je", "Ve", "Sa"];
const ETAT_FILE = "snow-forecast-alerted.json";

const NTFY_TOPIC = process.env.NTFY_TOPIC_NEIGE;
const DRY_RUN = process.env.DRY_RUN === "true";
const IGNORER_SAISON = process.env.IGNORER_SAISON === "true";

if (!NTFY_TOPIC && !DRY_RUN) {
  console.error("Erreur : NTFY_TOPIC_NEIGE manquante.");
  process.exit(1);
}

// ══════ OUTILS ══════
function aujourdhuiLocal() {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function enSaison(jourISO) {
  const md =
    parseInt(jourISO.slice(5, 7), 10) * 100 + parseInt(jourISO.slice(8, 10), 10);
  return md >= SAISON_DEBUT || md <= SAISON_FIN;
}

function label(jourISO) {
  const dow = new Date(`${jourISO}T00:00:00Z`).getUTCDay();
  return `${JOURS[dow]} ${jourISO.slice(8, 10)}.${jourISO.slice(5, 7)}`;
}

function chargerEtat() {
  if (!existsSync(ETAT_FILE)) return [];
  try {
    const e = JSON.parse(readFileSync(ETAT_FILE, "utf-8"));
    return Array.isArray(e.episodes) ? e.episodes : [];
  } catch (err) {
    // On continue (au pire une alerte en double, jamais une alerte perdue),
    // mais le run est rouge : un état illisible ne doit pas passer inaperçu.
    console.error(`État illisible (${ETAT_FILE}) : ${err.message}`);
    process.exitCode = 1;
    return [];
  }
}

function sauverEtat(episodes) {
  writeFileSync(
    ETAT_FILE,
    JSON.stringify({ episodes, updatedAt: new Date().toISOString() }, null, 2) + "\n"
  );
  console.log(`${ETAT_FILE} mis à jour (${episodes.length} épisode(s) suivi(s)).`);
}

const periode = (e) =>
  e.debut === e.fin ? label(e.debut) : `${label(e.debut)} → ${label(e.fin)}`;

// `src` : source des jours à venir (srcEcran). ICON seul se dit dans le message (D-018). Après un
// recalage sur la moyenne, « avant » donne la moyenne d'alors et le chiffre annoncé.
function notification(d, src) {
  const n = texteNotification(d);
  if (src === "icon") n.corps += "\nICON seul : prévision MétéoSuisse indisponible.";
  if (src === "part") n.corps += "\nICON seul certains jours : MétéoSuisse incomplet.";
  return n;
}
const annonce = (r) => Math.round(r.recale ?? r.total);
const derniere = (r) => (r?.recale == null ? "à la dernière alerte"
  : `en moyenne des deux modèles avant, ${annonce(r)} cm annoncés`);

function texteNotification({ type, episode: e, record: r }) {
  if (type === "decale") {
    const detail = e.jours.map((j) => `${label(j.d)} ${Math.round(j.v)} cm`).join("\n");
    return {
      titre: `Neige décalée — ${LIEU}`,
      corps: `${Math.round(e.total)} cm cumulés · ${periode(e)}\n` +
        `(annoncé avant : ${periode(r)}, ${annonce(r)} cm)\n${detail}`,
      priorite: "high",
    };
  }
  if (type === "annule") {
    const reste = e ? `${Math.round(e.total)} cm prévus désormais` : "plus rien de prévu";
    return {
      titre: `Annulé — neige ${LIEU}`,
      corps: `L'épisode annoncé (${periode(r)}, ${annonce(r)} cm) ` +
        `ne tient plus (seuil ${SEUIL_CM} cm) : ${reste}.`,
      priorite: "default",
    };
  }
  const detail = e.jours.map((j) => `${label(j.d)} ${Math.round(j.v)} cm`).join("\n");
  const titres = {
    nouvelle: `Neige annoncée — ${LIEU}`,
    hausse: `Neige revue à la hausse — ${LIEU}`,
    baisse: `Neige revue à la baisse — ${LIEU}`,
    prolonge: `Épisode de neige prolongé — ${LIEU}`,
  };
  const avant = {
    nouvelle: "",
    hausse: ` (${Math.round(r?.total)} cm ${derniere(r)})`,
    // Plage d'avant aussi : la baisse peut venir avec un changement de jours (D-002).
    baisse: r ? ` (${Math.round(r.total)} cm ${derniere(r)}, ${periode(r)})` : "",
    // Le cumul d'avant aussi : une prolongation peut s'accompagner d'une forte baisse
    // (13/11/2026 : 64 cm sur 2 j annoncés, puis « prolongé » à 28 cm sur 3 j).
    prolonge: ` (${Math.round(r?.total)} cm sur ${r?.duree} j ${derniere(r)})`,
  };
  return {
    titre: titres[type],
    corps: `${Math.round(e.total)} cm cumulés${avant[type]} · ${periode(e)}\n${detail}`,
    priorite: type === "baisse" ? "default" : "high",
  };
}

// Écrit la ligne écran et signale au workflow si l'épisode a changé : wind-alert est
// alors relancé tout de suite, sinon l'écran attendrait le prochain run vent.
function ecrireEcran(ecran) {
  let avant = null;
  try {
    avant = JSON.parse(readFileSync(FICHIER_ECRAN, "utf-8")).episodes ?? null;
  } catch { /* premier run, ou fichier illisible : on réécrit */ }
  mkdirSync("data", { recursive: true });
  writeFileSync(FICHIER_ECRAN, JSON.stringify(ecran, null, 2) + "\n");
  const change = JSON.stringify(avant) !== JSON.stringify(ecran.episodes);
  console.log(`Épisode à l'écran ${change ? "changé" : "inchangé"}.`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `ecran_change=${change}\n`);
}

// Relance après un refus d'Open-Meteo (D-008, Décision 2) : le script le signale au
// workflow, qui décide (relance.mjs : pas de relance d'une relance, ni si un run planifié
// tombe dans les 2 h) et lance un nouveau run plus tard, sur un autre runner. Rien en
// DRY_RUN ni avec un seuil forcé : ce sont des essais.
// D-009 (Greg, 25.11.2026) : ce script sort toujours en échec sur un refus ; le workflow
// rend le run vert avec un avertissement seulement si la relance est programmée et que le
// refus est la seule cause d'échec (relance_seule=true, relance.mjs verdict). Sinon rouge.
const RELANCE = process.env.RELANCE === "1";
let openMeteoRepondu = false;
let relanceDemandee = false, echecAvantRefus = false;
// Fin de run : le refus d'Open-Meteo est-il la seule cause d'échec ? Rien d'autre avant
// (variable non numérique, lue au chargement), ni après (source passée au rouge, ntfy).
// Réglages absurdes et état illisible ne sont lus qu'après la réponse d'Open-Meteo : sur un
// refus, c'est la relance qui les verra (et passera au rouge).
function finRelance(rouges = []) {
  if (!relanceDemandee || !process.env.GITHUB_OUTPUT) return;
  const seule = !echecAvantRefus && rouges.length === 0 && echecsNtfy.length === 0;
  appendFileSync(process.env.GITHUB_OUTPUT, `relance_seule=${seule}\n`);
  if (!seule) console.log("Refus d'Open-Meteo, et d'autres échecs dans ce run : il reste rouge.");
}
// Fin du run relancé : « rattrapée » seulement si tout le run a réussi (envoi, état).
function bilanRelance() {
  if (!RELANCE || !openMeteoRepondu) return;
  const origine = `Relance après le refus d'Open-Meteo du run ${process.env.RUN_ORIGINE || "précédent"} : `;
  resumeRelance(process.exitCode || echecsNtfy.length
    ? origine + "Open-Meteo a répondu, mais le run a échoué ensuite (voir le journal) : alerte pas rattrapée."
    : origine + "Open-Meteo a répondu, l'alerte est rattrapée (règles normales, silence compris).");
}
function resumeRelance(texte) {
  console.log(texte);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `**${texte}**\n\n`);
}
function demanderRelance(cause) {
  if (RELANCE) {
    resumeRelance(`Relance après le refus d'Open-Meteo du run ${process.env.RUN_ORIGINE || "précédent"} : ` +
      `nouvel échec (${cause}), pas d'autre relance.`);
    return;
  }
  if (DRY_RUN || SEUIL_FORCE) return;
  // Appelé avant que l'appelant ne mette exitCode à 1 : un code déjà posé vient d'ailleurs.
  echecAvantRefus = Boolean(process.exitCode);
  relanceDemandee = true;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "relance=true\n");
  console.log(`Relance demandée au workflow (${cause}).`);
}

// Journal seulement : prévision du modèle par défaut sur 16 jours, celle du plugin
// écran, pour mesurer ce que vaut une annonce à J+9 avant de songer à l'afficher.
// Sa panne ne touche pas l'alerte, mais elle se voit.
async function journaliserLong(url, jour) {
  const long = url.replace("&models=meteoswiss_icon_seamless", "").replace(/&hourly=[^&]*/, "")
    .replace("&forecast_days=5", "&forecast_days=16").replace(/&past_days=\d+/, "");
  try {
    const res = await fetchEssai(long);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const d = (await res.json()).daily;
    if (!d?.time?.length || !d.snowfall_sum?.length) throw new Error("réponse vide");
    const n = journaliserPrevision(jour, d.time, d.snowfall_sum, {
      modele: "long",
      annexes: { mm: d.precipitation_sum, pluie: d.rain_sum, tMoy: d.temperature_2m_mean },
    });
    console.log(`Journal neige, horizon long : ${n} ligne(s) ajoutée(s).`);
    sourceOk("journal neige horizon long");
  } catch (err) {
    informatif("journal neige horizon long", err);
  }
}

// Prévision MeteoSuisse Planachaux, lue avant la décision (D-018). Panne : null, avertissement,
// et le magasin sert encore s'il est assez récent. Source informative (D-007).
const SOURCE_MSL = "MeteoSuisse Planachaux";
const MAGASIN_MSL = "magasin MeteoSuisse";
async function lireMsl(bornes) {
  try {
    const p = await previsionMsl({ alt: ALT, bornes });
    sourceOk(SOURCE_MSL);
    return p;
  } catch (err) {
    informatif(SOURCE_MSL, err);
    return null;
  }
}
// Magasin à jour du dernier run lu (snow-moyenne.mjs). Illisible : on repart du run lu.
function magasinMsl(prevision, finMs) {
  let m = null;
  try {
    m = lireMagasin();
    sourceOk(MAGASIN_MSL);
  } catch (err) {
    informatif(MAGASIN_MSL, err);
  }
  if (!prevision) return m;
  if (Number.isFinite(finMs) && !couvre(prevision.heures, Date.now(), finMs)) {
    informatif(SOURCE_MSL, `run ${prevision.run} incomplet (${prevision.heures.length} h) : pas utilisé pour la moyenne`);
    return m;
  }
  m = fusionner(m, prevision, Date.now());
  // Un seuil forcé est un essai, mais ces heures sont de vraies prévisions : elles se gardent.
  if (!DRY_RUN) {
    try {
      ecrireMagasin(m);
    } catch (err) {
      informatif(MAGASIN_MSL, err);
    }
  }
  return m;
}

// Journal (D-008, Décision 1) : MeteoSuisse par jour civil (msl) et par fenêtre du relevé
// 7h → 7h (msl7). DRY_RUN : affiché, rien d'écrit.
const JOURNAL_MSL = "journal neige MeteoSuisse";
function journaliserMsl(jour, prevision, { ecrire = true } = {}) {
  if (!prevision) return;
  try {
    const { run, point, heures } = prevision;
    const ecrits = [];
    for (const [modele, debutH] of [["msl", 0], ["msl7", DEBUT_RELEVE_H]]) {
      const c = cumuls(heures, debutH).filter((x) => x.jour >= jour);
      console.log(`  ${modele} : ` + c.map((x) => `${label(x.jour)} ${x.cm} cm (${x.mm} mm)`).join(" · "));
      if (ecrire) {
        ecrits.push(journaliserPrevision(jour, c.map((x) => x.jour), c.map((x) => x.cm), {
          modele, annexes: { mm: c.map((x) => x.mm), pluie: c.map((x) => x.pluie), tMoy: c.map((x) => x.tMoy) },
        }));
      }
    }
    console.log(`Journal neige MeteoSuisse : run ${run}, point ${point.id} (${point.alt} m)` +
      (ecrire ? `, ${ecrits.join(" + ")} ligne(s) ajoutée(s).` : ", rien d'écrit (DRY_RUN)."));
    sourceOk(JOURNAL_MSL);
  } catch (err) {
    informatif(JOURNAL_MSL, err);
  }
}

// ══════ MAIN ══════
async function main() {
  // Sources informatives (gravite.mjs, D-007) : avertissement, rouge après 24 h de panne.
  // Open-Meteo, dont dépend l'alerte, reste critique (rouge au premier échec).
  initSources("data/sources-neige-annoncee.json", { ecrire: !DRY_RUN, resume: true });
  const jour = aujourdhuiLocal();
  console.log(`${LIEU} (${ALT} m) · seuil ${SEUIL_CM} cm cumulés · hausse ${HAUSSE_CM} cm ou ${HAUSSE_PCT} %`);
  console.log(`Date locale : ${jour}\n`);

  if (!enSaison(jour) && !IGNORER_SAISON) {
    console.log("Hors saison hivernale (15 oct → 15 avr) — aucune vérification.");
    return;
  }
  if (IGNORER_SAISON) console.log("*** IGNORER_SAISON actif ***\n");

  const url =
    "https://api.open-meteo.com/v1/forecast" +
    `?latitude=${LAT}&longitude=${LON}&elevation=${ALT}` +
    "&daily=snowfall_sum,precipitation_sum,rain_sum,temperature_2m_mean" +
    // Page détail (snow-detail.mjs), information seulement :
    ",temperature_2m_max,temperature_2m_min,showers_sum,sunshine_duration,wind_gusts_10m_max" +
    "&hourly=precipitation,temperature_2m,freezing_level_height,rain,showers" +
    // Hauteur au sol du modèle, repli de l'écran sans relevé ILI2 (D-013) :
    ",snow_depth" +
    // Nébulosité basse, pour la page Ski (D-021) ; retirée du payload TRMNL par wind-alert :
    ",cloud_cover_low" +
    "&models=meteoswiss_icon_seamless" +
    `&timezone=${encodeURIComponent(TZ)}` +
    "&forecast_days=5" +  // ICON-CH2 plafonne à 120 h
    `&past_days=${JOURS_PASSES}`;

  console.log(`Requête : ${url}\n`);

  let data, res;
  try {
    res = await fetchEssai(url);
  } catch (err) {
    console.log(`Erreur d'accès à Open-Meteo : ${err.message} — aucune alerte.`);
    demanderRelance(err.message);
    process.exitCode = 1;
    return;
  }
  if (!res.ok) {
    // Un 4xx n'est pas une panne passagère : c'est la requête qui est
    // refusée, et l'alerte reste aveugle tant qu'on ne la corrige pas.
    // On affiche la raison renvoyée par Open-Meteo et on fait échouer le
    // run pour qu'il apparaisse en rouge au lieu de passer pour un succès.
    const corps = await res.text().catch(() => "");
    console.log(`Open-Meteo refuse la requête (HTTP ${res.status}) — aucune alerte.`);
    console.log(`Réponse : ${corps.slice(0, 500)}`);
    // Quota (429) ou panne du serveur (5xx) : passagers, relance possible (D-008). Un
    // autre 4xx est une requête fausse : la relancer ne changerait rien.
    if (res.status === 429 || res.status >= 500) demanderRelance(`HTTP ${res.status}`);
    process.exitCode = 1;
    return;
  }
  try {
    data = await res.json();
  } catch (err) {
    // Réponse 200 illisible : pas un refus (D-008), pas de relance.
    console.log(`Réponse d'Open-Meteo illisible : ${err.message} — aucune alerte.`);
    process.exitCode = 1;
    return;
  }
  openMeteoRepondu = true;

  // On confirme les unités au lieu de les supposer
  const uP = data.hourly_units?.precipitation, uT = data.hourly_units?.temperature_2m;
  const uF = data.daily_units?.snowfall_sum;
  console.log(`Unités renvoyées : précipitation ${uP}, température ${uT}, neige 0,7 fixe ${uF}`);
  if (uP !== "mm" || uT !== "°C") {
    console.log(`Unité inattendue — la conversion suppose mm et °C. Aucune alerte.`);
    process.exitCode = 1;
    return;
  }

  const regl = reglages();
  const dates = data.daily?.time || [];
  // Neige de l'alerte et de l'écran : conversion D-005. snowfall_sum (0,7 fixe) reste au
  // journal, en information : s'il manque, l'alerte part quand même (avertissement).
  let neigeFixe = data.daily?.snowfall_sum;
  if (uF !== "cm" || !Array.isArray(neigeFixe) || neigeFixe.length !== dates.length) {
    informatif("snowfall_sum (journal)", `inexploitable (unité ${uF}) : 0,7 fixe absent du journal`);
    neigeFixe = dates.map(() => null);
  } else sourceOk("snowfall_sum (journal)");
  const neigeIcon = neigeJournaliere(data.hourly, dates, regl.bornes);
  console.log(`Conversion D-005 : neige sous ${regl.bornes.neige} °C, rien au-dessus de ${regl.bornes.pluie} °C.`);
  // À venir seulement : c'est ce qui prouve que l'alerte voit quelque chose.
  // Réponse 200 mais vide, ou sans aucune valeur de neige exploitable :
  // l'alerte serait aveugle, le run doit être rouge.
  const iFutur = dates.flatMap((d, i) => (d >= jour ? [i] : []));
  const datesFutur = iFutur.map((i) => dates[i]);
  const neigeFutur = iFutur.map((i) => neigeIcon[i]);
  const valides = neigeFutur.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (datesFutur.length === 0 || neigeIcon.length !== dates.length || valides.length === 0) {
    console.log(
      `Données journalières inexploitables (${datesFutur.length} jours à venir, ` +
      `${valides.length} valeurs de neige) — aucune alerte.`
    );
    process.exitCode = 1;
    return;
  }

  // Chiffre de l'alerte et de l'écran : moyenne ICON + MeteoSuisse (D-018), ou ICON seul.
  const previsionMeteoSuisse = await lireMsl(regl.bornes);
  const entree = { hourly: data.hourly, dates, neigeIcon, decalageS: data.utc_offset_seconds,
    bornes: regl.bornes, maintenantMs: Date.now(), ageMaxH: regl.mslAgeMax };
  let moyenne;
  try {
    // Fin de la dernière heure d'ICON : MeteoSuisse doit aller jusque-là.
    const finMs = Date.parse(`${data.hourly.time.at(-1)}:00Z`) - data.utc_offset_seconds * 1000;
    moyenne = serieMoyenne({ ...entree, magasin: magasinMsl(previsionMeteoSuisse, finMs) });
  } catch (err) {
    informatif("moyenne ICON + MeteoSuisse", err);   // l'alerte part quand même, sur ICON
    moyenne = serieMoyenne({ ...entree, magasin: null });
  }
  // MeteoSuisse répond, mais son run est trop vieux (ou inutilisable) : ça doit se voir.
  if (moyenne.src === "icon" && previsionMeteoSuisse) informatif(SOURCE_MSL, moyenne.raison);
  const neige = moyenne.neige;
  console.log(moyenne.src === "moy"
    ? `Source : moyenne ICON + MeteoSuisse (run de ${moyenne.ageH.toFixed(1)} h).`
    : `Source : ICON seul — ${moyenne.raison}.`);

  console.log("\nPrévisions journalières (chiffre de l'alerte) :");
  for (const i of iFutur) {
    console.log(`  ${label(dates[i])} · ${neige[i]} cm ${moyenne.srcJours[i] === "moy" ? "(moyenne" : "(pas de moyenne"} ; ` +
      `ICON : ${neigeIcon[i]} cm ; ICON 0,7 fixe : ${neigeFixe[i]} cm)`);
  }
  // Journal QA : sa panne ne doit pas empêcher l'alerte (avant D-007, elle tuait le run).
  if (!DRY_RUN) {
    try {
      const serie = (nom) => iFutur.map((i) => data.daily?.[nom]?.[i] ?? null);
      console.log(`Journal neige : ${journaliserPrevision(jour, datesFutur, neigeFutur, {
        annexes: { mm: serie("precipitation_sum"), pluie: serie("rain_sum"), tMoy: serie("temperature_2m_mean"),
          cmFixe: iFutur.map((i) => neigeFixe[i]) },
      })} ligne(s) ajoutée(s).`);
      sourceOk("journal neige");
    } catch (err) {
      informatif("journal neige", err);
    }
    // ICON sur la fenêtre du relevé (icon7, D-008) : même découpage que msl7.
    try {
      const c = cumuls(heuresIcon(data.hourly, regl.bornes, data.utc_offset_seconds), DEBUT_RELEVE_H).filter((x) => x.jour >= jour);
      console.log(`Journal neige 7h → 7h : ${journaliserPrevision(jour, c.map((x) => x.jour), c.map((x) => x.cm), {
        modele: "icon7", annexes: { mm: c.map((x) => x.mm), pluie: c.map((x) => x.pluie), tMoy: c.map((x) => x.tMoy) },
      })} ligne(s) ajoutée(s).`);
      sourceOk("journal neige 7h-7h");
    } catch (err) {
      informatif("journal neige 7h-7h", err);
    }
    // Moyenne (D-018) : jours de l'alerte couverts par les deux modèles (moy), et fenêtre du
    // relevé (moy7), pour la juger à côté d'ICON et de MeteoSuisse.
    try {
      const iMoy = iFutur.filter((i) => moyenne.srcJours[i] === "moy");
      const c = cumuls(moyenne.heures, DEBUT_RELEVE_H).filter((x) => x.jour >= jour);
      const n = journaliserPrevision(jour, iMoy.map((i) => dates[i]), iMoy.map((i) => neige[i]), { modele: "moy" }) +
        journaliserPrevision(jour, c.map((x) => x.jour), c.map((x) => x.cm), {
          modele: "moy7", annexes: { mm: c.map((x) => x.mm), pluie: c.map((x) => x.pluie), tMoy: c.map((x) => x.tMoy) },
        });
      console.log(`Journal neige, moyenne : ${n} ligne(s) ajoutée(s).`);
      sourceOk("journal neige moyenne");
    } catch (err) {
      informatif("journal neige moyenne", err);
    }
  }

  const decoupe = { minJour: MIN_JOUR_CM, retenir: (d) => enSaison(d) || IGNORER_SAISON };
  const episodes = decouper(dates, neige, decoupe);
  const srcAffichee = srcEcran(dates, moyenne.srcJours, jour);

  console.log(`\nÉpisodes neigeux détectés : ${episodes.length}`);
  for (const e of episodes) {
    const marque = e.total >= SEUIL_CM ? "✓" : "✗";
    const fini = e.fin < jour ? " (fini)" : "";
    console.log(`  ${marque} ${periode(e)} · ${Math.round(e.total)} cm${fini}`);
  }

  const avant = chargerEtat();
  const retenir = (d) => enSaison(d) || IGNORER_SAISON;
  const inconnus = new Set(dates.filter((_, i) => typeof neige[i] !== "number" || !Number.isFinite(neige[i])));
  let decisions = decider(episodes, avant, {
    jour, seuil: SEUIL_CM, ...regl, memoire: JOURS_PASSES, inconnus,
    // Dernier jour de l'horizon du modèle : exclu pour une nouvelle alerte (D-002).
    horizon: dates.at(-1),
    src: moyenne.src,
    icon: decouper(dates, neigeIcon, decoupe),
  });
  for (const d of decisions) {
    if (d.type || !d.record || (d.record.src ?? "icon") === moyenne.src) continue;
    console.log(`Changement de source, pas de message : ${periode(d.record)}, ${d.record.total} cm ` +
      (moyenne.src === "moy" ? `→ référence ${d.apres?.total ?? "—"} cm en moyenne.` : "gardés (ICON seul pour ce run)."));
  }
  if (SEUIL_FORCE) {
    decisions = decisions.filter((d) => d.type !== "annule" && d.type !== "decale");
    console.log("Seuil forcé : ni annulation ni état écrit.");
  }
  const aEnvoyer = decisions.filter((d) => d.type);

  console.log(`\nÀ notifier : ${aEnvoyer.length}`);
  for (const d of aEnvoyer) console.log(`  [${d.type}] ${notification(d, srcAffichee).corps.split("\n")[0]}`);

  const ecran = {
    maj: new Date().toISOString().slice(0, 16).replace(/[-:T]/g, ""),
    lieu: LIEU,
    ...ecranNeige(episodes, dates, neige, decisions, {
      jour, seuil: SEUIL_CM, hausse: regl.hausse, minAffichage: regl.affichage, retenir,
    }),
  };
  // Contexte de la page détail (snow-detail.mjs), même prévision que l'alerte. Une panne ne
  // touche pas l'alerte : bloc vide, avertissement. Bulletin d'avalanches et relevés ILI2 :
  // ajoutés par wind-alert à chaque envoi vers TRMNL (ils vieillissent plus vite).
  ecran.alt = ALT;
  // D-018 : source des chutes affichées, en tout et par jour.
  ecran.src = srcAffichee;
  ecran.jours = ecran.jours.map((x) => ({ ...x, src: moyenne.srcJours[dates.indexOf(x.d)] }));
  ecran.hmod = hauteurModele(data, Date.now());
  try {
    ecran.jours = detailJours(data, dates, neige, ecran.jours, POUDRE_REGL);
    ecran.h = heuresDetail(data, Date.now(), neigeHoraire, regl.bornes, { cmH: moyenne.cmH });
    sourceOk("détail des jours (écran)");
    // Page Ski (D-021) : absente, tout le tableau vaut null, et ça doit se voir.
    if (ecran.h?.nb.some((v) => v !== null)) sourceOk("nébulosité basse (page Ski)");
    else if (ecran.h) informatif("nébulosité basse (page Ski)", "cloud_cover_low absent de la réponse Open-Meteo");
  } catch (err) {
    informatif("détail des jours (écran)", err);
  }
  console.log(`\nÉcran : ${JSON.stringify(ecran)}`);

  if (DRY_RUN) {
    console.log("\nJournal MeteoSuisse (DRY_RUN, lu seulement) :");
    journaliserMsl(jour, previsionMeteoSuisse, { ecrire: false });
    console.log("\n*** DRY_RUN — aucune notif envoyée, aucun état écrit ***");
    return;
  }

  // Sans envoi réussi, on garde l'état d'avant : l'alerte repartira au run suivant.
  const apres = [];
  for (const d of decisions) {
    let garde = d.apres;
    if (d.type) {
      const n = notification(d, srcAffichee);
      const ok = await notifier(NTFY_TOPIC, n.titre, n.corps, {
        priorite: n.priorite,
        tags: d.type === "annule" ? ["snowflake", "annul"] : ["snowflake"],
        ignorerSilence: SEUIL_FORCE,
      });
      if (!ok) garde = d.record;
      // Message parti : journalisé pour le verdict QA (D-003). Un seuil forcé est un
      // test, il n'y entre pas. Une panne du journal ne touche pas à l'état (l'alerte ne
      // repart pas) : avertissement.
      else if (!SEUIL_FORCE) {
        try {
          journaliserEnvoi(d, { jour, seuil: SEUIL_CM, source: moyenne.src });
          sourceOk("journal des alertes neige");
        } catch (err) {
          informatif("journal des alertes neige", err);
        }
      }
    }
    if (garde) apres.push(garde);
  }

  if (!SEUIL_FORCE && JSON.stringify(apres) !== JSON.stringify(avant)) sauverEtat(apres);
  // Un seuil forcé de test ne doit pas s'afficher.
  if (!SEUIL_FORCE) ecrireEcran(ecran);
  // Après les envois : une panne ou une lenteur de ces journaux ne retarde aucune alerte.
  await journaliserLong(url, jour);
  journaliserMsl(jour, previsionMeteoSuisse);
}

main()
  .then(() => {
    const rouges = bilanSources();
    bilanRelance();
    sortieSiEchecs();
    finRelance(rouges);
  })
  .catch((err) => {
    console.error("Erreur inattendue :", err.message);
    console.log("Aucune alerte envoyée.");
    process.exitCode = 1;
  });
