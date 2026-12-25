import { runInTransaction } from "@/db/client";
import { getSetting, setSetting } from "@/db/repositories/settings";

/** Hochzählen, wenn sich die Listen hier ändern. Dann übernimmt der nächste Start sie einmal. */
const VERSION = "2";

/**
 * Bekannte Händler, die jede Installation mitbringt, je Kategorie (`template_key`): Name und weitere
 * Schreibweisen aus Kontoauszügen, getrennt mit „|“. Gesucht wird nach ganzen Wörtern, egal ob groß
 * oder klein und mit welchen Satzzeichen (siehe `containsName`). Ein „=“ vor dem Namen heißt: Das Wort
 * allein ist zu alltäglich, der Empfänger muss genau so heißen („Star“, „Otto“, „Globus“).
 */
const MERCHANTS: Record<string, string[]> = {
  "lebenshaltung.lebensmittel_getraenke": [
    "REWE", "EDEKA", "ALDI", "Lidl", "Netto", "PENNY", "Kaufland", "=Norma|norma lebensmittelfilialbetrieb|norma sagt danke", "=Globus|globus markthalle|globus sb-warenhaus", "tegut", "Alnatura",
    "denns BioMarkt|denns|denn s biomarkt", "=HIT|hit handelsgruppe|hit markt", "famila", "Marktkauf", "=real|real sb-warenhaus", "nahkauf", "=V-Markt", "Picnic", "=Flink|flink se|goflink", "HelloFresh", "flaschenpost",
    "Getränke Hoffmann", "trinkgut", "Too Good To Go|toogoodtogo", "Bio Company", "CAP-Markt", "bofrost", "Kaufland",
  ],
  "lebenshaltung.drogerie": ["dm-drogerie markt|dm drogerie|dm drogeriemarkt|dm fil", "Rossmann", "Müller Drogerie|mueller handels|drogerie mueller", "Budni|budnikowsky", "Flaconi", "Parfümerie Douglas"],
  "lebenshaltung.haushaltsbedarf": ["=Action|action filiale|action deutschland", "TEDi", "Woolworth", "Tchibo", "Nanu-Nana", "Mäc-Geiz", "Thomas Philipps"],
  "lebenshaltung.handy": ["Telekom|deutsche telekom|telekom deutschland", "Vodafone", "O2|telefonica germany", "congstar", "ALDI TALK|alditalk|medion mobile", "freenet|mobilcom-debitel", "klarmobil", "Drillisch Online|simplytel|winsim", "fraenk", "Lidl Connect", "Blau Mobilfunk"],
  "lebenshaltung.festnetz_internet": ["=1&1|1&1 telecom|1&1 internet|1und1|ionos", "PŸUR|pyur|tele columbus", "NetCologne", "M-net Telekommunikation", "EWE TEL", "Deutsche Glasfaser", "Starlink"],
  "lebenshaltung.haustier_bedarf": ["Fressnapf", "zooplus", "Futterhaus"],
  "wohnen.wohnnebenkosten": ["Techem", "ista Deutschland", "BRUNATA"],
  "wohnen.heimwerken_garten": ["OBI", "BAUHAUS", "HORNBACH", "toom", "hagebau|hagebaumarkt", "HELLWEG", "Globus Baumarkt", "Raiffeisen-Markt|raiffeisenmarkt", "Dehner", "Pflanzen-Kölle", "Sonderpreis Baumarkt"],
  "wohnen.moebel_haushaltsgeraete": ["IKEA", "XXXLutz", "=Höffner|hoeffner moebel|moebel hoeffner", "POCO Einrichtungsmärkte|poco einrichtungsmarkt", "=Roller|roller moebel", "JYSK|daenisches bettenlager", "mömax", "Segmüller", "home24", "Wayfair", "Westwing"],
  "wohnen.strom": ["=E.ON|e.on energie|eon energie", "Vattenfall", "EnBW", "LichtBlick", "Naturstrom", "Octopus Energy", "Tibber", "Yello Strom|yello", "eprimo", "Polarstern Energie", "Green Planet Energy|greenpeace energy", "Ostrom", "Rabot Energy|rabot charge", "EWE Vertrieb", "Süwag", "Mainova", "RheinEnergie", "N-ERGIE"],
  "gesundheit_wellness.arznei_heilmittel": ["DocMorris", "Shop Apotheke|redcare pharmacy", "medpex"],
  "gesundheit_wellness.arztbesuch_krankenhaus": ["Fielmann", "Apollo-Optik", "Mister Spex"],
  "gesundheit_wellness.wellness_beauty": ["Treatwell"],
  "freizeit_hobbies_soziales.restaurant_cafe_bar": [
    "McDonald's|mcdonalds", "Burger King", "KFC|kentucky fried chicken", "Subway", "Starbucks", "Lieferando|takeaway.com", "Wolt", "Uber Eats|ubereats", "Domino's|dominos pizza", "=Nordsee|nordsee filiale", "L'Osteria|losteria",
    "BackWerk", "=Kamps|kamps baeckerei", "Dean & David", "Vapiano", "Block House", "Hans im Glück", "Five Guys", "Pizza Hut",
  ],
  "freizeit_hobbies_soziales.sport_fitness": ["McFIT|rsg group", "FitX", "Fitness First", "Urban Sports", "John Reed", "clever fit", "Wellpass", "EASYFITNESS", "Decathlon", "Intersport", "SportScheck", "Bergzeit", "Globetrotter Ausrüstung"],
  "freizeit_hobbies_soziales.freizeitaktivitaeten": ["Eventim", "Ticketmaster", "CinemaxX", "Cineplex", "UCI Kinowelt", "CineStar", "GetYourGuide", "Europa-Park", "Jochen Schweizer", "mydays", "Tinder", "Parship"],
  "freizeit_hobbies_soziales.kirche_spende": ["Deutsches Rotes Kreuz", "Ärzte ohne Grenzen", "UNICEF", "WWF", "Greenpeace", "Aktion Mensch", "betterplace", "Brot für die Welt", "Wikimedia", "SOS-Kinderdorf|sos-kinderdoerfer"],
  "mobilitaet.tanken": ["Shell", "Aral", "Esso", "TotalEnergies|total deutschland|total station", "=JET|jet-tankstelle|jet tankstellen", "Agip|eni deutschland|eni station", "Star Tankstelle|orlen", "HEM Tankstelle|hem-tankstellen", "AVIA", "OMV", "Westfalen Tankstelle", "IONITY", "EnBW mobility+", "EWE Go", "Tesla Supercharger"],
  "mobilitaet.taxi_oepnv_sharing": [
    "Deutsche Bahn|db vertrieb|db fernverkehr|db bahn|bahn.de", "Uber", "=Bolt|bolt.eu|bolt operations", "FREENOW|free now", "=MILES|miles mobility", "SHARE NOW", "Sixt", "=TIER|tier mobility", "=Lime|lime ride", "=VOI|voi technology", "nextbike", "cambio CarSharing", "stadtmobil", "teilAuto",
    "BVG|berliner verkehrsbetriebe", "HVV|hamburger hochbahn", "MVG|muenchner verkehrsgesellschaft", "MVV", "VBB", "RMV|rhein-main-verkehrsverbund", "VRR", "VRS", "KVB|koelner verkehrs-betriebe", "Rheinbahn", "VVS", "SSB|stuttgarter strassenbahnen", "VGN", "VGF", "üstra", "LVB", "DVB|dresdner verkehrsbetriebe", "Deutschlandticket",
  ],
  "mobilitaet.kfz_sonstige": ["ADAC", "A.T.U|atu auto-teile-unger|auto-teile-unger", "TÜV", "DEKRA", "Vergölst", "Euromaster", "Pitstop", "APCOA", "Contipark", "EasyPark", "PayByPhone", "Parkster", "Mr. Wash"],
  "mobilitaet.kfz_versicherung": ["HUK24", "Verti Versicherung", "FRIDAY Versicherung", "ADAC Autoversicherung"],
  "reisen.transport": ["FlixBus|flixtrain|flix se", "Lufthansa", "Eurowings", "Ryanair", "easyJet", "Wizz Air", "=Condor|condor flugdienst", "Österreichische Bundesbahnen|oebb", "SBB", "Trainline", "Omio", "KLM"],
  "reisen.hotel_unterkunft": ["Booking.com", "Airbnb", "Expedia", "HRS", "Motel One", "B&B Hotels", "ibis", "Jugendherberge", "Hostelworld", "FeWo-direkt"],
  "reisen.pauschalreise": ["TUI", "DERTOUR|der touristik", "HolidayCheck", "alltours", "AIDA Cruises", "ab-in-den-urlaub", "lastminute.de"],
  shopping_unterhaltung: ["Amazon|amzn|amz", "eBay", "=OTTO|otto payments", "Etsy", "Temu", "AliExpress", "=Galeria|galeria kaufhof|galeria karstadt", "QVC", "Kleinanzeigen", "momox", "BestSecret"],
  "shopping_unterhaltung.bekleidung_schuhe_accessoires": [
    "Zalando", "=H&M|h&m hennes|hennes mauritz|h&m online|h&m sagt", "=C&A|c&a mode|c&a filiale", "Deichmann", "ABOUT YOU", "ZARA", "UNIQLO", "Primark", "TK Maxx", "KiK", "Takko", "NKD", "Ernsting's family|ernstings family", "Shein", "Vinted", "Peek & Cloppenburg", "Breuninger", "Bonprix", "ASOS", "Adidas",
    "=Nike|nike.com|nike retail", "Snipes", "=Görtz|ludwig goertz", "=s.Oliver|s.oliver bernd freier", "New Yorker", "Christ Juweliere", "=Pandora|pandora jewelry",
  ],
  "shopping_unterhaltung.unterhaltungselektronik_software": ["MediaMarkt|media markt", "Saturn", "Apple|itunes", "Google", "Microsoft", "Steam|steamgames", "Nintendo", "PlayStation|sony interactive", "Alternate", "notebooksbilliger", "=Conrad|conrad electronic", "Cyberport", "Coolblue", "MindFactory", "=expert|expert e-commerce", "Euronics", "Adobe", "OpenAI|chatgpt", "Anthropic", "Dropbox", "GitHub", "Epic Games"],
  "shopping_unterhaltung.tv_video_musik": ["Netflix", "Spotify", "Disney+|disney plus|disneyplus", "Rundfunkbeitrag|rundfunk ard zdf|ard zdf dradio|beitragsservice", "YouTube|youtubepremium", "DAZN", "=Sky|sky deutschland", "Prime Video|amazon prime|amzn prime|amznprime", "RTL+|rtl interactive", "Paramount+|paramount plus", "Joyn", "waipu.tv|waipu", "Zattoo", "Deezer", "MagentaTV", "SoundCloud", "Crunchyroll"],
  "shopping_unterhaltung.buecher_zeitungen_zeitschriften": ["Thalia", "Hugendubel", "Audible", "Weltbild", "medimops", "DER SPIEGEL|spiegel-verlag", "DIE ZEIT|zeitverlag", "Süddeutsche Zeitung", "FAZ|frankfurter allgemeine", "Readly", "Blinkist"],
  "shopping_unterhaltung.bueromaterial": ["Staples", "McPaper", "=Viking|viking direkt"],
  "kinder.spielwaren": ["Smyths Toys", "LEGO", "JAKO-O", "BabyOne", "Baby-Walz", "myToys", "Rofu Kinderland", "tonies|boxine"],
  "versicherung.krankenversicherung": ["Techniker Krankenkasse", "AOK", "BARMER", "DAK-Gesundheit", "IKK", "KKH", "hkk", "Debeka Krankenversicherung", "Knappschaft", "BKK", "Hallesche Krankenversicherung", "ottonova"],
  versicherung: ["Allianz", "HUK-Coburg", "AXA", "ERGO", "Generali", "DEVK", "LVM", "SIGNAL IDUNA", "R+V Versicherung|r+v allgemeine", "Debeka", "CosmosDirekt", "=Gothaer|gothaer versicherung|gothaer allgemeine", "Provinzial", "VHV", "Getsafe", "HanseMerkur", "=Zurich|zurich insurance", "Württembergische Versicherung", "Barmenia", "Continentale", "ARAG", "=Lemonade|lemonade insurance", "Haftpflichtkasse", "WGV", "Nürnberger Versicherung", "Alte Leipziger", "Helvetia"],
  "einnahmen.staatliche_leistung_foerderung": ["Familienkasse", "Bundesagentur für Arbeit", "Elterngeldstelle|elterngeld"],
  "einnahmen.rente_pension": ["Deutsche Rentenversicherung|renten service|rentenservice"],
};

/** Dahinter kann alles stecken, eine feste Kategorie wäre oft falsch. */
const PAYMENT_SERVICES = ["PayPal", "Klarna"];

/** Läden ohne bekannten Namen: Das Wort steht oft mitten im Namen („Löwenapotheke“). Bekannte Händler gehen vor. */
const KINDS: Record<string, [name: string, pattern: string]> = {
  "gesundheit_wellness.arznei_heilmittel": ["Apotheke", "apotheke|sanit(ä|ae)tshaus"],
  "gesundheit_wellness.arztbesuch_krankenhaus": ["Arztpraxis", "zahn(arzt|(ä|ae)rzt)|arztpraxis|facharzt|klinikum|krankenhaus|physiotherapie"],
  "gesundheit_wellness.wellness_beauty": ["Friseur", "fris(eu|ö|oe)r|barbershop|kosmetikstudio"],
  "freizeit_hobbies_soziales.restaurant_cafe_bar": ["Restaurant", "restaurant|pizzeria|ristorante|trattoria|gasthaus|gasthof|wirtshaus|imbiss|eiscaf(e|é)|d(ö|oe)ner|sushi"],
  "freizeit_hobbies_soziales.freizeitaktivitaeten": ["Kino und Freizeit", "\\bkino|filmtheater|museum|tierpark|freibad|hallenbad|schwimmbad|kletterhalle"],
  "freizeit_hobbies_soziales.sport_fitness": ["Fitnessstudio", "fitness"],
  "lebenshaltung.lebensmittel_getraenke": ["Bäckerei und Metzgerei", "b(ä|ae)ckerei|konditorei|metzgerei|fleischerei|getr(ä|ae)nkemarkt|supermarkt"],
  "lebenshaltung.haustier_bedarf": ["Tierarzt", "tierarzt|tier(ä|ae)rzt|tierklinik"],
  "mobilitaet.tanken": ["Tankstelle", "tankstelle|autohof"],
  "mobilitaet.kfz_sonstige": ["Autohaus und Parken", "autohaus|kfz-?werkstatt|reifenservice|autowaschanlage|parkhaus|tiefgarage"],
  "mobilitaet.taxi_oepnv_sharing": ["Taxi und Nahverkehr", "\\btaxi|verkehrsbetriebe|verkehrsverbund"],
  "reisen.hotel_unterkunft": ["Hotel", "hotel|hostel|ferienwohnung"],
  "wohnen.wohnnebenkosten": ["Stadtwerke", "stadtwerke"],
  "kinder.kinderbetreuung_gruppen": ["Kindergarten", "kindertagesst|kindergarten|kinderkrippe|\\bkita\\b"],
  "shopping_unterhaltung.buecher_zeitungen_zeitschriften": ["Buchhandlung", "buchhandlung|b(ü|ue)cherstube"],
};

/** Diese Kurznamen gab es schon, bevor sie aus dem Anzeigenamen gebildet wurden. */
const KNOWN_SLUGS: Record<string, string> = { "dm-drogerie markt": "dm" };

const slug = (name: string) =>
  KNOWN_SLUGS[name] ??
  name
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/[üÿ]/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");

export interface DefaultMerchant {
  canonical: string;
  display: string;
  categoryKey: string | null;
  aliases: { type: "name_exact" | "name_fuzzy" | "regex"; value: string; priority: number }[];
}

export function defaultMerchants(): DefaultMerchant[] {
  const list = new Map<string, DefaultMerchant>();
  const add = (merchant: DefaultMerchant) => void (list.has(merchant.canonical) || list.set(merchant.canonical, merchant));
  const parse = (entry: string, categoryKey: string | null) => {
    const exact = entry.startsWith("=");
    const [display, ...spellings] = entry.replace("=", "").split("|");
    add({
      canonical: slug(display),
      display,
      categoryKey,
      aliases: [
        { type: exact ? "name_exact" : "name_fuzzy", value: display.toLowerCase(), priority: 10 },
        ...spellings.map((value) => ({ type: "name_fuzzy" as const, value, priority: 10 })),
      ],
    });
  };
  for (const entry of PAYMENT_SERVICES) parse(entry, null);
  for (const [key, entries] of Object.entries(MERCHANTS)) for (const entry of entries) parse(entry, key);
  for (const [categoryKey, [display, value]] of Object.entries(KINDS)) add({ canonical: slug(display), display, categoryKey, aliases: [{ type: "regex", value, priority: 90 }] });
  return [...list.values()];
}

/** Übernimmt die Liste, wenn sie sich geändert hat. Eigene und angepasste Händler bleiben, wie sie sind. */
export async function seedDefaultMerchants(): Promise<void> {
  if ((await getSetting("merchant_list_version")) === VERSION) return;
  await runInTransaction(async (db) => {
    const existing = await db.select<{ id: number; canonical_name: string; is_builtin: number; is_modified: number }[]>("select id, canonical_name, is_builtin, is_modified from merchants");
    const known = new Map(existing.map((m) => [m.canonical_name, m]));
    const categories = await db.select<{ id: number; template_key: string }[]>("select id, template_key from categories where template_key is not null and is_deleted = 0");
    const categoryIds = new Map(categories.map((c) => [c.template_key, c.id]));

    for (const item of defaultMerchants()) {
      const current = known.get(item.canonical);
      if (current && (current.is_builtin === 0 || current.is_modified === 1)) continue;
      let id = current?.id;
      if (id === undefined) {
        const result = await db.execute(
          `insert into merchants (canonical_name, display_name, default_category_id, source_version, is_builtin, is_active)
           values ($1, $2, $3, $4, 1, 1)`,
          [item.canonical, item.display, (item.categoryKey && categoryIds.get(item.categoryKey)) || null, VERSION],
        );
        id = Number(result.lastInsertId);
      } else await db.execute("delete from merchant_aliases where merchant_id = $1", [id]);
      for (const alias of item.aliases) {
        await db.execute("insert into merchant_aliases (merchant_id, match_type, match_field, match_value, priority) values ($1, $2, 'counterparty', $3, $4)", [
          id, alias.type, alias.value, alias.priority,
        ]);
      }
    }
    await setSetting("merchant_list_version", VERSION);
  });
}
