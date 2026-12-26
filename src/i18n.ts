import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import rechnerDe from "./locales/de/rechner.json";
import rechnerEn from "./locales/en/rechner.json";
import appDe from "./locales/de/app.json";
import appEn from "./locales/en/app.json";
import transaktionenDe from "./locales/de/transaktionen.json";
import transaktionenEn from "./locales/en/transaktionen.json";
import uebersichtDe from "./locales/de/uebersicht.json";
import uebersichtEn from "./locales/en/uebersicht.json";
import vermoegenDe from "./locales/de/vermoegen.json";
import vermoegenEn from "./locales/en/vermoegen.json";
import kategorienDe from "./locales/de/kategorien.json";
import kategorienEn from "./locales/en/kategorien.json";
import budgetsDe from "./locales/de/budgets.json";
import budgetsEn from "./locales/en/budgets.json";
import profilDe from "./locales/de/profil.json";
import profilEn from "./locales/en/profil.json";
import steuerDe from "./locales/de/steuer.json";
import steuerEn from "./locales/en/steuer.json";
import vertrageDe from "./locales/de/vertraege.json";
import vertrageEn from "./locales/en/vertraege.json";
import sammlungenDe from "./locales/de/sammlungen.json";
import sammlungenEn from "./locales/en/sammlungen.json";
import benachrichtigungenDe from "./locales/de/benachrichtigungen.json";
import benachrichtigungenEn from "./locales/en/benachrichtigungen.json";
import depotDe from "./locales/de/depot.json";
import depotEn from "./locales/en/depot.json";
import onboardingDe from "./locales/de/onboarding.json";
import onboardingEn from "./locales/en/onboarding.json";
import categoriesDe from "./locales/de/categories.json";
import categoriesEn from "./locales/en/categories.json";
import synonymsDe from "./locales/de/synonyms.json";
import synonymsEn from "./locales/en/synonyms.json";
import syncDe from "./locales/de/sync.json";
import syncEn from "./locales/en/sync.json";
import feedbackDe from "./locales/de/feedback.json";
import feedbackEn from "./locales/en/feedback.json";
import schutzDe from "./locales/de/schutz.json";
import schutzEn from "./locales/en/schutz.json";
import { rememberedLanguage } from "./lib/look";

export const defaultNS = "app";
export const resources = {
  de: {
    app: appDe,
    rechner: rechnerDe,
    transaktionen: transaktionenDe,
    uebersicht: uebersichtDe,
    vermoegen: vermoegenDe,
    kategorien: kategorienDe,
    budgets: budgetsDe,
    profil: profilDe,
    steuer: steuerDe,
    vertraege: vertrageDe,
    sammlungen: sammlungenDe,
    benachrichtigungen: benachrichtigungenDe,
    depot: depotDe,
    onboarding: onboardingDe,
    categories: categoriesDe,
    synonyms: synonymsDe,
    sync: syncDe,
    feedback: feedbackDe,
    schutz: schutzDe,
  },
  en: {
    app: appEn,
    rechner: rechnerEn,
    transaktionen: transaktionenEn,
    uebersicht: uebersichtEn,
    vermoegen: vermoegenEn,
    kategorien: kategorienEn,
    budgets: budgetsEn,
    profil: profilEn,
    steuer: steuerEn,
    vertraege: vertrageEn,
    sammlungen: sammlungenEn,
    benachrichtigungen: benachrichtigungenEn,
    depot: depotEn,
    onboarding: onboardingEn,
    categories: categoriesEn,
    synonyms: synonymsEn,
    sync: syncEn,
    feedback: feedbackEn,
    schutz: schutzEn,
  },
} as const;

void i18n.use(initReactI18next).init({
  resources,
  lng: rememberedLanguage(),
  fallbackLng: "de",
  ns: ["app", "rechner", "transaktionen", "uebersicht", "vermoegen", "kategorien", "budgets", "profil", "steuer", "vertraege", "sammlungen", "benachrichtigungen", "depot", "onboarding", "categories", "synonyms", "sync", "feedback", "schutz"],
  defaultNS,
  interpolation: {
    escapeValue: false, // react already safes from xss
  },
});

export default i18n;
