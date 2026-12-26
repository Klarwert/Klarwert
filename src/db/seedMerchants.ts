import { runInTransaction } from "@/db/client";
import { getSetting, setSetting } from "@/db/repositories/settings";

/** Hochzählen, wenn sich die Listen hier ändern. Dann übernimmt der nächste Start sie einmal. */
export const MERCHANT_LIST_VERSION = "5";

/** Diesen Rang haben nur Schreibweisen des Nutzers. Updates lassen sie stehen, auch bei mitgelieferten Händlern. */
export const OWN_ALIAS_PRIORITY = 100;

/**
 * Bekannte Händler, die jede Installation mitbringt, je Kategorie (`template_key`): Name und weitere
 * Schreibweisen aus Kontoauszügen, getrennt mit „|“. Gesucht wird nach ganzen Wörtern, egal ob groß
 * oder klein und mit welchen Satzzeichen (siehe `containsName`). Ein „=“ vor dem Namen heißt: Das Wort
 * allein ist zu alltäglich, der Empfänger muss genau so heißen („Star“, „Otto“, „Globus“).
 */
const MERCHANTS: Record<string, string[]> = {
  "lebenshaltung.lebensmittel_getraenke": [
    "REWE", "EDEKA", "ALDI", "Lidl", "Netto", "PENNY", "Kaufland", "=Norma|norma lebensmittelfilialbetrieb|norma sagt danke",
    "=Globus|globus markthalle|globus sb-warenhaus", "tegut", "Alnatura", "denns BioMarkt|denns|denn s biomarkt", "=HIT|hit handelsgruppe|hit markt", "famila",
    "Marktkauf", "=real|real sb-warenhaus", "nahkauf", "=V-Markt", "Picnic", "=Flink|flink se|goflink", "HelloFresh", "flaschenpost", "Getränke Hoffmann",
    "trinkgut", "Too Good To Go|toogoodtogo", "Bio Company", "CAP-Markt", "bofrost", "Feneberg", "WASGAU", "=K+K|klaas & kock",
    "Combi Verbrauchermarkt|combi verbrauchermaerkte", "Mix Markt", "basic Biomarkt", "ebl-naturkost", "VollCorner", "SuperBioMarkt", "Knuspr", "etepetete",
    "Marley Spoon|marleyspoon|dinnerly", "KoRo Drogerie|korodrogerie|koro handels", "mymuesli", "Nespresso", "TeeGschwendner|tee gschwendner",
    "Hussel Confiserie", "Lindt & Sprüngli", "nah & gut|nah und gut", "diska", "Treff 3000", "FrischeParadies", "=METRO|metro deutschland|metro cash & carry",
    "Selgros", "Handelshof", "Getränkeland", "Orterer Getränkemarkt|orterer getraenke", "Dursty", "Jacques' Wein-Depot|jacques wein-depot", "HAWESKO", "Vinos.de",
    "=SPAR|interspar|eurospar|spar express", "=BILLA|billa plus", "=HOFER", "MPREIS", "Migros", "=Coop|coop pronto|coop supermarkt", "=Denner", "Carrefour",
    "Albert Heijn", "Mercadona", "Esselunga", "Zabka", "Biedronka", "Tesco", "Monoprix", "Intermarche", "Auchan", "Steinecke Brotmeisterei|steinecke s brot",
    "Wiener Feinbäcker", "Lila Bäcker", "Zeit für Brot", "Hofpfisterei", "Malzers Backstube", "Bäcker Görtz", "Landbäckerei Ihle", "E-Center",
  ],
  "lebenshaltung.drogerie": [
    "dm-drogerie markt|dm drogerie|dm drogeriemarkt|dm fil", "Rossmann", "Müller Drogerie|mueller handels|drogerie mueller", "Budni|budnikowsky", "Flaconi",
    "Parfümerie Douglas", "Notino", "Stadt-Parfümerie Pieper|parfuemerie pieper", "Sephora", "parfumdreams", "The Body Shop|body shop",
    "=Lush|lush cosmetics|lush fresh", "=Rituals|rituals cosmetics", "Yves Rocher", "=KIKO|kiko milano",
  ],
  "lebenshaltung.haushaltsbedarf": [
    "=Action|action filiale|action deutschland", "TEDi", "Woolworth", "Tchibo", "Nanu-Nana", "Mäc-Geiz", "Thomas Philipps", "DEPOT Gries Deco|gries deco",
    "=BUTLERS|butlers handel", "=KODi|kodi diskontlaeden", "Flying Tiger", "Sostrene Grene|soestrene grene", "Jawoll Sonderposten|jawoll", "Pfennigpfeiffer",
    "WMF", "Tupperware", "=Vorwerk|vorwerk deutschland|thermomix", "HEMA", "Manufactum", "Dyson",
  ],
  "lebenshaltung.handy": [
    "Telekom|deutsche telekom|telekom deutschland", "Vodafone", "O2|telefonica germany", "congstar", "ALDI TALK|alditalk|medion mobile",
    "freenet|mobilcom-debitel", "klarmobil", "Drillisch Online|simplytel|winsim", "fraenk", "Lidl Connect", "Blau Mobilfunk", "simyo", "sim24", "PremiumSIM",
    "handyvertrag.de", "smartmobil", "otelo", "ja! mobil", "PENNY Mobil", "Tchibo Mobil", "EDEKA smart", "WEtell", "Lebara", "Lycamobile", "Ortel Mobile",
    "=SIMon mobile", "NORMA Connect", "1&1 Mobilfunk", "FONIC", "BILDmobil", "Kaufland mobil", "freenet FUNK", "Airalo", "Holafly",
  ],
  "lebenshaltung.festnetz_internet": [
    "=1&1|1&1 telecom|1&1 internet|1und1|ionos", "PŸUR|pyur|tele columbus", "NetCologne", "M-net Telekommunikation", "EWE TEL", "Deutsche Glasfaser", "Starlink",
    "easybell", "Unitymedia", "Kabel Deutschland|vodafone kabel|vodafone west", "willy.tel", "wilhelm.tel", "DNS:NET", "Deutsche GigaNetz",
    "Unsere Grüne Glasfaser", "inexio", "DOKOM21", "osnatel", "envia TEL", "TNG Stadtnetz", "NetAachen", "BITel", "sipgate",
  ],
  "lebenshaltung.haustier_bedarf": ["Fressnapf", "zooplus", "Futterhaus", "ZooRoyal", "bitiba", "Anifit", "Edgard & Cooper", "Pets Deli", "Kölle Zoo", "Zoo & Co"],
  "wohnen.wohnnebenkosten": [
    "Techem", "ista Deutschland|ista se", "BRUNATA", "Berliner Wasserbetriebe", "HAMBURG WASSER", "KALORIMETA|kalo gmbh deutschland", "Minol Messtechnik|minol",
    "METRONA",
  ],
  "wohnen.heimwerken_garten": [
    "OBI", "BAUHAUS", "HORNBACH", "toom", "hagebau|hagebaumarkt", "HELLWEG", "Globus Baumarkt", "Raiffeisen-Markt|raiffeisenmarkt", "Dehner", "Pflanzen-Kölle",
    "Sonderpreis Baumarkt", "Contorion", "Adolf Würth|wuerth industrie", "BayWa", "BAUKING", "Holz Possling", "Leroy Merlin", "Bellandris", "Baldur-Garten",
    "Gärtner Pötschke", "ManoMano", "BLUME2000|blume 2000", "Fleurop", "Bloom & Wild", "Blumen Risse",
  ],
  "wohnen.moebel_haushaltsgeraete": [
    "IKEA", "XXXLutz", "=Höffner|hoeffner moebel|moebel hoeffner", "POCO Einrichtungsmärkte|poco einrichtungsmarkt", "=Roller|roller moebel",
    "JYSK|daenisches bettenlager", "mömax", "Segmüller", "home24", "Wayfair", "Westwing", "Möbel Martin", "Möbel Kraft", "Möbel Boss|sb-moebel boss",
    "Porta Möbel", "Einrichtungshaus Ostermann|ostermann einrichtung", "Zurbrüggen Wohn-Zentrum", "mycs", "Emma Matratzen|emma sleep", "bett1",
    "Matratzen Concord", "Connox", "Tylko", "Sconto", "Maisons du Monde", "BoConcept", "Swiss Sense", "=AO Deutschland|ao.com",
    "=Miele|miele vertrieb|miele & cie", "BSH Hausgeräte|bosch hausgeraete", "=Hammer Fachmarkt", "=Casper Sleep",
  ],
  "wohnen.strom": [
    "=E.ON|e.on energie|eon energie", "Vattenfall", "EnBW", "LichtBlick", "Naturstrom", "Octopus Energy", "Tibber", "Yello Strom|yello", "eprimo",
    "Polarstern Energie", "Green Planet Energy|greenpeace energy", "Ostrom", "Rabot Energy|rabot charge", "EWE Vertrieb", "Süwag", "Mainova", "RheinEnergie",
    "N-ERGIE", "E WIE EINFACH", "enviaM|envia mitteldeutsche energie", "Lechwerke", "MVV Energie", "=swb|swb vertrieb", "DREWAG", "SachsenEnergie", "badenova",
    "ENTEGA", "grünwelt", "MAINGAU Energie", "Stromio", "WEMAG", "ESWE Versorgung", "Pfalzwerke", "Energieversorgung Offenbach", "Energie SaarLorLux",
    "NEW Niederrhein Energie", "enercity", "MONTANA Energie", "1KOMMA5", "Bürgerwerke", "Elektrizitätswerke Schönau|ews schoenau", "Voltego",
    "PrioEnergie|prio energie", "Energieversorgung Mittelrhein", "E.VITA",
  ],
  "gesundheit_wellness.arznei_heilmittel": [
    "DocMorris", "Shop Apotheke|redcare pharmacy", "medpex", "apotal", "APONEO", "Sanicare", "mycare", "disapo", "Volksversand", "Eurapon", "iHerb",
    "Sunday Natural",
  ],
  "gesundheit_wellness.arztbesuch_krankenhaus": [
    "Fielmann", "Apollo-Optik", "Mister Spex", "Privatärztliche Verrechnungsstelle|pvs holding|pvs rhein-ruhr|pvs bayern|pvs berlin", "BFS health finance",
    "Deutsches Zahnärztliches Rechenzentrum", "eyes + more|eyes and more", "brillen.de", "pro optik", "Amplifon", "GEERS Hörakustik", "=KIND Hörgeräte",
    "Lensbest", "DrSmile",
  ],
  "gesundheit_wellness.wellness_beauty": ["Treatwell", "Planity", "vabali", "Therme Erding", "Badewelt Sinsheim"],
  "freizeit_hobbies_soziales.restaurant_cafe_bar": [
    "McDonald's|mcdonalds", "Burger King", "KFC|kentucky fried chicken", "Subway", "Starbucks", "Lieferando|takeaway.com", "Wolt", "Uber Eats|ubereats",
    "Domino's|dominos pizza", "=Nordsee|nordsee filiale", "L'Osteria|losteria", "BackWerk", "=Kamps|kamps baeckerei", "Dean & David", "Vapiano", "Block House",
    "Hans im Glück", "Five Guys", "Pizza Hut", "Taco Bell", "Papa Johns", "Peter Pane", "Enchilada", "Cafe Extrablatt|extrablatt",
    "ALEX Gaststätten|alex gaststaetten", "SAUSALITOS", "Burgermeister", "Burgerista", "Jim Block", "Maredo", "Coffee Fellows", "Balzac Coffee",
    "Einstein Kaffee", "Espresso House", "LAP Coffee", "Costa Coffee", "Pret A Manger", "Haferkater", "Le Crobag|crobag", "=Ditsch|brezelbaeckerei ditsch",
    "BackFactory|back-factory", "GOSCH Sylt", "Dunkin' Donuts|dunkin", "Häagen-Dazs|haagen-dazs", "EatHappy|eat happy", "Frittenwerk", "Swing Kitchen",
    "beets&roots|beetsandroots", "Autogrill", "Serways", "Tank & Rast|tank und rast|sanifair", "Mövenpick", "Eurest", "Aramark", "Sodexo",
  ],
  "freizeit_hobbies_soziales.sport_fitness": [
    "McFIT|rsg group", "FitX", "Fitness First", "Urban Sports", "John Reed", "clever fit", "Wellpass", "EASYFITNESS", "Decathlon", "Intersport", "SportScheck",
    "Bergzeit", "Globetrotter Ausrüstung", "GYMONDO", "Freeletics", "=Peloton|peloton interactive", "Strava", "komoot", "Garmin", "Zwift", "Hansefit",
    "Deutscher Alpenverein|alpenverein", "Boulderwelt", "=ROSE Bikes", "Fahrrad XXL", "Bike24", "bike-components", "bike-discount", "Canyon Bicycles",
    "Lucky Bike", "Zweirad-Center Stadler|zweirad stadler", "Bergfreunde", "Myprotein", "The Quality Group|esn com", "foodspring", "11teamsports",
    "=Keller Sports", "Sport-Thieme", "Tennis-Point", "Planet Sports", "Blue Tomato", "Jumpers Fitness", "Venice Beach Fitness", "INJOY", "Kieser Training",
    "Mrs.Sporty", "Holmes Place", "FIT/ONE",
  ],
  "freizeit_hobbies_soziales.freizeitaktivitaeten": [
    "Eventim", "Ticketmaster", "CinemaxX", "Cineplex", "UCI Kinowelt", "CineStar", "GetYourGuide", "Europa-Park", "Jochen Schweizer", "mydays", "Tinder",
    "Parship", "Reservix|adticket", "Eventbrite", "Kinopolis", "kinoheld", "Yorck Kinogruppe", "Astor Film Lounge", "Phantasialand", "Heide Park", "Movie Park",
    "Hansa-Park", "LEGOLAND", "Tropical Islands", "Miniatur Wunderland", "Ravensburger Spieleland", "Tierpark Hagenbeck", "Bumble", "ElitePartner", "LOVOO",
    "Badoo", "LOTTO24", "Tipp24", "Tipico", "bwin", "bet365",
    "=Lotto|westlotto|lotto bayern|lotto hessen|lotto baden-wuerttemberg|lotto niedersachsen|toto-lotto", "Deutsche Fernsehlotterie",
    "Deutsche Postcode Lotterie|postcode lotterie", "Babbel", "Duolingo", "Udemy", "Regiondo", "Viator", "TicketSwap", "Musikhaus Thomann",
    "MUSIC STORE professional",
  ],
  "freizeit_hobbies_soziales.kirche_spende": [
    "Deutsches Rotes Kreuz", "Ärzte ohne Grenzen", "UNICEF", "WWF", "Greenpeace", "Aktion Mensch", "betterplace", "Brot für die Welt", "Wikimedia",
    "SOS-Kinderdorf|sos-kinderdoerfer", "Plan International", "World Vision", "Save the Children", "Misereor", "Welthungerhilfe", "CARE Deutschland",
    "Amnesty International", "NABU", "BUND für Umwelt und Naturschutz", "PETA Deutschland", "Deutscher Tierschutzbund", "DKMS", "Deutsche Krebshilfe",
    "Sea-Watch", "Campact", "Kindernothilfe", "terre des hommes", "Deutsche Umwelthilfe", "foodwatch", "DLRG", "GoFundMe", "Deutsche Welthungerhilfe",
  ],
  "mobilitaet.tanken": [
    "Shell", "Aral", "Esso", "TotalEnergies|total deutschland|total station", "=JET|jet-tankstelle|jet tankstellen", "Agip|eni deutschland|eni station",
    "Star Tankstelle|orlen", "HEM Tankstelle|hem-tankstellen", "AVIA", "OMV", "Westfalen Tankstelle", "IONITY", "EnBW mobility+", "EWE Go", "Tesla Supercharger",
    "Q1 Tankstelle", "Hoyer Tankstelle", "OIL! Tankstelle", "Tamoil", "Q8", "=BP|bp station|bp europa", "Repsol", "Fastned", "Allego", "einfachstromladen",
    "elvah", "Plugsurfing", "Chargemap", "Raiffeisen Tankstelle",
  ],
  "mobilitaet.taxi_oepnv_sharing": [
    "Deutsche Bahn|db vertrieb|db fernverkehr|db bahn|bahn.de", "Uber", "=Bolt|bolt.eu|bolt operations", "FREENOW|free now", "=MILES|miles mobility", "SHARE NOW",
    "Sixt", "=TIER|tier mobility", "=Lime|lime ride", "=VOI|voi technology", "nextbike", "cambio CarSharing", "stadtmobil", "teilAuto",
    "BVG|berliner verkehrsbetriebe", "HVV|hamburger hochbahn", "MVG|muenchner verkehrsgesellschaft", "MVV", "VBB", "RMV|rhein-main-verkehrsverbund", "VRR", "VRS",
    "KVB|koelner verkehrs-betriebe", "Rheinbahn", "VVS", "SSB|stuttgarter strassenbahnen", "VGN", "VGF", "üstra", "LVB", "DVB|dresdner verkehrsbetriebe",
    "Deutschlandticket", "MOPLA|mopla solutions", "Rhein-Neckar-Verkehr|rnv", "VRN", "VVO", "Mitteldeutscher Verkehrsverbund", "HEAG mobilo", "DSW21", "BOGESTRA", "Ruhrbahn", "moBiel",
    "Karlsruher Verkehrsverbund|kvv", "Bremer Straßenbahn|bsag", "metronom Eisenbahn", "MOIA", "Europcar", "=Hertz|hertz autovermietung",
    "=Avis|avis autovermietung|avis budget", "Enterprise Rent-A-Car|enterprise autovermietung", "Buchbinder Rent-a-Car", "STARCAR", "billiger-mietwagen.de",
    "BlaBlaCar", "=Dott|emtransit", "Swapfiets", "Call a Bike", "Donkey Republic", "Getaround", "Flinkster", "Jelbi", "Wiener Linien",
    "Transport for London|tfl travel",
  ],
  "mobilitaet.kfz_sonstige": [
    "ADAC", "A.T.U|atu auto-teile-unger|auto-teile-unger", "TÜV", "DEKRA", "Vergölst", "Euromaster", "Pitstop", "APCOA", "Contipark", "EasyPark", "PayByPhone",
    "Parkster", "Mr. Wash", "Carglass", "Bosch Car Service", "First Stop Reifen", "reifen.com", "ReifenDirekt|delticom", "kfzteile24", "AUTODOC",
    "Auto Club Europa", "PARK NOW|parknow", "Q-Park", "Goldbeck Parking", "PARK ONE", "ampido", "IMO Car Wash", "CleanCar", "ASFINAG", "Hauptzollamt",
  ],
  "mobilitaet.kfz_versicherung": ["HUK24", "Verti Versicherung", "FRIDAY Versicherung", "ADAC Autoversicherung", "DA Direkt", "AdmiralDirekt", "KRAVAG", "nexible", "BavariaDirekt"],
  "reisen.transport": [
    "FlixBus|flixtrain|flix se", "Lufthansa", "Eurowings", "Ryanair", "easyJet", "Wizz Air", "=Condor|condor flugdienst", "Österreichische Bundesbahnen|oebb",
    "SBB", "Trainline", "Omio", "KLM", "Vueling", "Norwegian Air", "Turkish Airlines", "SunExpress", "Pegasus Airlines", "Air France", "British Airways",
    "Iberia", "Emirates", "Qatar Airways", "Etihad", "SWISS International Air Lines|swiss air lines|swiss intl", "Austrian Airlines", "Brussels Airlines",
    "TAP Air Portugal", "Aer Lingus", "Discover Airlines", "Marabu Airlines", "Corendon", "United Airlines", "Delta Air Lines", "American Airlines", "Air Canada",
    "Singapore Airlines", "Finnair", "Scandinavian Airlines", "LOT Polish Airlines", "Eurostar", "SNCF", "Trenitalia", "Italo Treno", "Renfe", "WESTbahn",
    "RegioJet", "Skyscanner", "Kiwi.com", "Opodo", "eDreams", "Gotogate", "fluege.de", "DFDS", "Stena Line", "TT-Line", "Scandlines", "Color Line", "Finnlines",
  ],
  "reisen.hotel_unterkunft": [
    "Booking.com", "Airbnb", "Expedia", "HRS", "Motel One", "B&B Hotels", "ibis", "Jugendherberge", "Hostelworld", "FeWo-direkt", "Novotel", "Mercure",
    "Accor|accorhotels", "Marriott", "Hilton", "Radisson", "Holiday Inn|ihg hotels", "Leonardo Hotels", "Steigenberger", "MEININGER Hotels",
    "a&o Hostels|aohostels", "Premier Inn", "NH Hotels", "Best Western", "Dorint", "Moxy", "25hours", "Ruby Hotels", "limehome", "Agoda", "Hotels.com",
    "Interhome", "NOVASOL", "Belvilla", "Landal", "Center Parcs", "Roompot", "Vrbo",
  ],
  "reisen.pauschalreise": [
    "TUI", "DERTOUR|der touristik", "HolidayCheck", "alltours", "AIDA Cruises", "ab-in-den-urlaub", "lastminute.de", "schauinsland-reisen", "CHECK24 Reise",
    "Urlaubsguru", "Urlaubspiraten", "weg.de", "Berge & Meer", "Studiosus Reisen", "MSC Cruises|msc kreuzfahrten", "Costa Kreuzfahrten|costa crociere",
    "Phoenix Reisen", "Hurtigruten", "A-ROSA", "vtours", "trendtours", "Wikinger Reisen", "G Adventures",
  ],
  shopping_unterhaltung: [
    "Amazon|amzn|amz", "eBay", "=OTTO|otto payments", "Etsy", "Temu", "AliExpress", "=Galeria|galeria kaufhof|galeria karstadt|karstadt|kaufhof", "QVC",
    "Kleinanzeigen", "momox", "BestSecret", "KaDeWe", "limango", "Veepee|vente-privee", "HSE24|home shopping europe", "Channel21", "=Klingel|klingel versand",
    "=BAUR|baur versand", "Rakuten", "Allegro", "Back Market|backmarket", "refurbed", "reBuy", "asgoodasnew", "Swappie", "willhaben", "Shpock", "Catawiki",
    "=Wish|contextlogic", "Groupon", "WUNSCHGUTSCHEIN", "Designer Outlet|mcarthurglen", "CEWE", "Pixum",
  ],
  "shopping_unterhaltung.bekleidung_schuhe_accessoires": [
    "Zalando", "=H&M|h&m hennes|hennes mauritz|h&m online|h&m sagt", "=C&A|c&a mode|c&a filiale", "Deichmann", "ABOUT YOU", "ZARA", "UNIQLO", "Primark",
    "TK Maxx", "KiK", "Takko", "NKD", "Ernsting's family|ernstings family", "Shein", "Vinted", "Peek & Cloppenburg", "Breuninger", "Bonprix", "ASOS", "Adidas",
    "=Nike|nike.com|nike retail", "Snipes", "=Görtz|ludwig goertz", "=s.Oliver|s.oliver bernd freier", "New Yorker", "Christ Juweliere",
    "=Pandora|pandora jewelry", "ESPRIT", "TOM TAILOR", "Marc O'Polo", "HUGO BOSS", "Tommy Hilfiger", "Calvin Klein", "Levi's|levi strauss|levis",
    "=MANGO|mango online|punto fa", "Bershka", "Pull & Bear", "Massimo Dutti", "Stradivarius", "ITX Merken", "=COS|cos stores", "=Weekday|weekday stores",
    "Monki", "& Other Stories|other stories", "ARKET", "Jack & Jones", "Vero Moda", "Gina Tricot", "=Reserved|lpp reserved", "Sinsay", "Pepco", "SinnLeffers",
    "Appelrath-Cüpper", "Adler Modemärkte", "AWG Mode", "Ulla Popken", "sheego", "LASCANA", "Hunkemöller", "Intimissimi", "Calzedonia", "Triumph International",
    "Victoria's Secret|victorias secret", "Foot Locker", "JD Sports", "=PUMA|puma europe|puma store", "Reebok", "Converse", "=Vans|vans europe", "Birkenstock",
    "Skechers", "Crocs", "RENO Schuh", "Siemes Schuhcenter", "Quick Schuh", "mirapodo", "Tamaris", "SIDESTEP", "StockX", "Swarovski", "Thomas Sabo",
    "Bijou Brigitte", "Valmano", "HALLHUBER", "GERRY WEBER", "Betty Barclay", "Walbusch", "engelbert strauss", "Sellpy", "ARMEDANGELS", "hessnatur",
    "Waschbär Umweltversand", "Trigema", "SNOCKS", "Gymshark", "lululemon", "Jack Wolfskin", "The North Face|north face", "Patagonia", "Fjällräven|fjallraven",
    "Witt Weiden", "=Heine Versand",
  ],
  "shopping_unterhaltung.unterhaltungselektronik_software": [
    "MediaMarkt|media markt", "Saturn", "Apple|itunes", "Google", "Microsoft", "Steam|steamgames", "Nintendo", "PlayStation|sony interactive", "Alternate",
    "notebooksbilliger", "=Conrad|conrad electronic", "Cyberport", "Coolblue", "MindFactory", "=expert|expert e-commerce", "Euronics", "Adobe", "OpenAI|chatgpt",
    "Anthropic", "Dropbox", "GitHub", "Epic Games", "Samsung", "Huawei", "Xiaomi", "Lenovo", "=Dell|dell products", "HP Store|hewlett-packard", "Logitech",
    "Sonos", "Lautsprecher Teufel|teufel audio", "GRAVIS", "MEDIMAX", "computeruniverse", "Caseking", "Galaxus", "reichelt elektronik", "Pollin Electronic",
    "ELV Elektronik", "Proshop", "ARLT Computer", "Calumet Photo", "Roblox", "Blizzard Entertainment|battle.net", "Riot Games", "Electronic Arts", "Ubisoft",
    "Rockstar Games", "GOG.com", "Humble Bundle", "Instant Gaming", "MMOGA", "Kinguin", "GameStop", "Twitch", "Discord", "Patreon", "Canva", "Notion Labs",
    "Figma", "1Password|agilebits", "NordVPN|nord security", "ExpressVPN", "Proton Mail|proton technologies|protonmail", "Surfshark", "Evernote", "Todoist|doist",
    "Zoom Video|zoom.us", "Atlassian", "JetBrains", "DigitalOcean", "Hetzner Online", "STRATO", "netcup", "ALL-INKL", "Host Europe", "GoDaddy", "Namecheap",
    "Cloudflare", "Squarespace", "Wix.com", "Automattic|wordpress", "Jimdo", "Amazon Web Services|aws emea", "Perplexity", "Midjourney", "DeepL", "Buhl Data",
    "Lexware", "NortonLifeLock|gen digital", "Kaspersky", "Avira", "McAfee", "LinkedIn", "GMX|1&1 mail & media", "WEB.DE", "Grover Group",
  ],
  "shopping_unterhaltung.tv_video_musik": [
    "Netflix", "Spotify", "Disney+|disney plus|disneyplus", "Rundfunkbeitrag|rundfunk ard zdf|ard zdf dradio|beitragsservice", "YouTube|youtubepremium", "DAZN",
    "=Sky|sky deutschland", "Prime Video|amazon prime|amzn prime|amznprime", "RTL+|rtl interactive", "Paramount+|paramount plus", "Joyn", "waipu.tv|waipu",
    "Zattoo", "Deezer", "MagentaTV", "SoundCloud", "Crunchyroll", "=WOW|wowtv|wow tv", "MUBI", "HBO Max|hbomax", "=Discovery+|discovery plus", "freenet TV",
    "HD PLUS", "TIDAL", "Qobuz", "Amazon Music|amznmusic|amzn music", "CuriosityStream", "MagentaSport", "OneFootball", "F1 TV|formula1", "Podimo",
  ],
  "shopping_unterhaltung.buecher_zeitungen_zeitschriften": [
    "Thalia", "Hugendubel", "Audible", "Weltbild", "medimops", "DER SPIEGEL|spiegel-verlag", "DIE ZEIT|zeitverlag", "Süddeutsche Zeitung",
    "FAZ|frankfurter allgemeine", "Readly", "Blinkist", "Osiander", "Mayersche", "buecher.de", "booklooker", "ZVAB|abebooks", "Kindle|kindle svcs",
    "Rakuten Kobo|kobo", "Storytel", "BookBeat", "Nextory", "Handelsblatt", "WirtschaftsWoche", "Axel Springer|bildplus|bild plus|weltplus", "FOCUS Magazin",
    "taz Verlag", "Tagesspiegel", "Berliner Zeitung", "Neue Zürcher Zeitung|nzz", "New York Times|nytimes", "The Economist", "Financial Times", "Washington Post",
    "Medium.com", "Substack", "heise medien", "Golem Media", "DPV Deutscher Pressevertrieb", "=Bauer Vertriebs", "Valora", "=k kiosk", "Krautreporter",
    "Steady Media", "=Lehmanns Media", "FUNKE Mediengruppe|funke medien", "MADSACK", "Rheinische Post",
  ],
  "shopping_unterhaltung.bueromaterial": [
    "Staples", "McPaper", "=Viking|viking direkt", "office discount", "OTTO Office", "=Schäfer Shop", "Vistaprint", "FLYERALARM", "ONLINEPRINTERS",
    "WIRmachenDRUCK", "TonerPartner", "idee. Creativmarkt", "Modulor",
  ],
  "kinder.spielwaren": [
    "Smyths Toys", "LEGO", "JAKO-O", "BabyOne", "Baby-Walz", "myToys", "Rofu Kinderland", "tonies|boxine", "VEDES", "Ravensburger",
    "PLAYMOBIL|geobra brandstaetter", "Spiele Max", "Toys R Us|toysrus", "babymarkt", "windeln.de", "vertbaudet", "LILLYDOO",
  ],
  "versicherung.krankenversicherung": [
    "Techniker Krankenkasse", "AOK", "BARMER", "DAK-Gesundheit", "IKK", "KKH", "hkk", "Debeka Krankenversicherung", "Knappschaft", "BKK",
    "Hallesche Krankenversicherung", "ottonova", "Siemens-Betriebskrankenkasse|sbk siemens", "mhplus", "VIACTIV", "BIG direkt gesund",
    "Hanseatische Krankenkasse", "mkk meine krankenkasse|meine krankenkasse", "DKV Deutsche Krankenversicherung|dkv", "Central Krankenversicherung",
    "Süddeutsche Krankenversicherung", "Landeskrankenhilfe",
  ],
  versicherung: [
    "Allianz", "HUK-Coburg", "AXA", "ERGO", "Generali", "DEVK", "LVM", "SIGNAL IDUNA", "R+V Versicherung|r+v allgemeine", "Debeka", "CosmosDirekt",
    "=Gothaer|gothaer versicherung|gothaer allgemeine", "Provinzial", "VHV", "Getsafe", "HanseMerkur", "=Zurich|zurich insurance",
    "Württembergische Versicherung", "Barmenia", "Continentale", "ARAG", "=Lemonade|lemonade insurance", "Haftpflichtkasse", "WGV", "Nürnberger Versicherung",
    "Alte Leipziger", "Helvetia", "LV 1871|lebensversicherung von 1871", "Volkswohl Bund", "Canada Life", "Stuttgarter Lebensversicherung", "Swiss Life",
    "Baloise|basler versicherung|basler sachversicherung", "Bayerische Beamten", "InterRisk", "Hannoversche Lebensversicherung", "Mecklenburgische Versicherung",
    "Concordia Versicherung", "Itzehoer", "Versicherungskammer Bayern", "SV SparkassenVersicherung|sparkassenversicherung", "VGH Versicherungen", "Janitos",
    "Ammerländer Versicherung", "Domcura", "Adam Riese", "Feather Insurance", "hepster", "Ideal Versicherung", "WWK", "Münchener Verein",
    "Deutsche Familienversicherung", "Grundeigentümer-Versicherung", "INTER Versicherungsgruppe",
  ],
  "einnahmen.staatliche_leistung_foerderung": [
    "Familienkasse", "Bundesagentur für Arbeit", "Elterngeldstelle|elterngeld", "Jobcenter", "Amt für Ausbildungsförderung|bafoeg",
    "Wohngeldstelle|wohngeldbehoerde", "Bundesamt für Wirtschaft und Ausfuhrkontrolle",
  ],
  "einnahmen.rente_pension": ["Deutsche Rentenversicherung|renten service|rentenservice", "Versorgungsanstalt des Bundes"],
  lebenshaltung: ["Deutsche Post|postfiliale", "DHL", "=Hermes|hermes germany|hermes logistik|myhermes", "DPD", "=UPS|united parcel service"],
  "wohnen.gas": ["GASAG", "Erdgas Südwest", "PRIMAGAS", "Tyczka", "PROGAS", "HeizOel24", "esyoil"],
  "wohnen.haushaltsdienstleistungen": ["Helpling", "TaskRabbit", "Minijob-Zentrale"],
  "wohnen.miete_wohngeld": [
    "Vonovia", "Deutsche Wohnen", "LEG Wohnen|leg immobilien", "SAGA Siedlungs-AG|saga siedlungs|saga unternehmensgruppe", "degewo", "Gewobag", "HOWOGE",
    "GESOBAU", "Stadt und Land Wohnbauten", "WBM Wohnungsbaugesellschaft", "Nassauische Heimstätte", "ABG FRANKFURT HOLDING", "GAG Immobilien", "Vivawest",
    "TAG Wohnen", "Grand City Property",
  ],
  freizeit_hobbies_soziales: ["IG Metall", "ver.di|vereinte dienstleistungsgewerkschaft", "Sozialverband VdK|vdk", "Mieterverein|mieterbund|mieterschutzbund"],
  "mobilitaet.kfz_kredit_leasing_kauf": [
    "Volkswagen Leasing", "BMW Financial Services|bmw leasing", "Mercedes-Benz Leasing|mercedes-benz mobility", "Toyota Kreditbank|toyota leasing", "Ford Credit",
    "Stellantis Financial", "Hyundai Capital", "Santander Consumer Leasing", "Ayvens|leaseplan|ald automotive", "Bank11", "FINN Auto|finn mobility", "ViveLaCar",
    "Allane Mobility|sixt leasing",
  ],
  "versicherung.rechtsschutzversicherung": ["ROLAND Rechtsschutz", "AUXILIA Rechtsschutz", "DEURAG", "ÖRAG Rechtsschutz", "Neue Rechtsschutz"],
  "versicherung.tierversicherung": ["AGILA Haustierversicherung", "Petolo", "Uelzener", "PetProtect"],
  "versicherung.reiseversicherung": ["ERGO Reiseversicherung", "HanseMerkur Reiseversicherung", "Allianz Travel", "TravelSecure"],
  "versicherung.kranken_zusatzversicherung": ["ENVIVAS"],
  "sparen_anlegen.bausparen": ["Bausparkasse Schwäbisch Hall", "Wüstenrot Bausparkasse", "LBS|landesbausparkasse", "BHW Bausparkasse", "Debeka Bausparkasse", "Bausparkasse Mainz"],
  "bank_kredit.kreditkartenabrechnung": ["American Express", "Barclaycard", "Advanzia Bank"],
  "bank_kredit.kredittilgung_zinsen": ["=SWK Bank", "Creditplus Bank", "=SKG Bank", "Consors Finanz", "TeamBank|easycredit", "Cofidis", "auxmoney"],
};

/** Dahinter kann alles stecken, eine feste Kategorie wäre oft falsch. */
const PAYMENT_SERVICES = ["PayPal", "Klarna"];

/** Läden ohne bekannten Namen: Das Wort steht oft mitten im Namen („Löwenapotheke“). Bekannte Händler gehen vor. Ein Muster darf 200 Zeichen lang sein. */
const KINDS: Record<string, [name: string, ...patterns: string[]]> = {
  "gesundheit_wellness.arznei_heilmittel": ["Apotheke", "apotheke|sanit(ä|ae)tshaus"],
  "gesundheit_wellness.arztbesuch_krankenhaus": ["Arztpraxis", "(zahn|augen|haut|frauen|kinder)(arzt|(ä|ae)rzt)|arztpraxis|hausarzt|facharzt|klinikum|krankenhaus|physiotherap|psychotherap|kieferorthop|\\bpraxis\\b", "ergotherap|logop(ä|ae)d|heilpraktik|osteopath|\\bmvz\\b|optiker|augenoptik|h(ö|oe)rakustik"],
  "gesundheit_wellness.wellness_beauty": ["Friseur", "fris(eu|ö|oe)r|barbershop|haarstudio|hairstyl|kosmetik|nagelstudio|massage|thermalbad|\\btherme\\b|tattoo"],
  "freizeit_hobbies_soziales.restaurant_cafe_bar": ["Restaurant", "restaurant|pizz|ristorante|trattoria|gastst(ä|ae)tte|gasthaus|gasthof|wirtshaus|brauhaus|biergarten|imbiss|bistro|\\bcaf(e|é)|eiscaf(e|é)|d(ö|oe)ner|kebab|sushi|kantine|\\bmensa\\b", "steakhaus|eisdiele|gelateria|osteria|brasserie|weinstube|kaffeer(ö|oe)sterei|cocktailbar"],
  "freizeit_hobbies_soziales.freizeitaktivitaeten": ["Kino und Freizeit", "\\bkino|theater|museum|tierpark|\\bzoo\\b|freibad|hallenbad|schwimmbad|kletterhalle|bowling|minigolf|freizeitpark|volkshochschule|musikschule"],
  "freizeit_hobbies_soziales.sport_fitness": ["Fitnessstudio", "fitness|sportverein|turnverein|\\byoga|pilates|tanzschule|boulderhalle|golfclub|tennisclub|reitverein"],
  "lebenshaltung.lebensmittel_getraenke": ["Bäckerei und Metzgerei", "b(ä|ae)ckerei|konditorei|metzgerei|fleischerei|getr(ä|ae)nkemarkt|supermarkt|hofladen|wochenmarkt|reformhaus|weinhandlung", "bioladen|naturkost|feinkost|backstube|backshop|k(ä|ae)serei|\\bkiosk\\b|sp(ä|ae)tkauf"],
  "lebenshaltung.haustier_bedarf": ["Tierarzt", "tierarzt|tier(ä|ae)rzt|tierklinik"],
  "mobilitaet.tanken": ["Tankstelle", "tankstelle|autohof|ladestation|lades(ä|ae)ule"],
  "mobilitaet.kfz_sonstige": ["Autohaus und Parken", "autohaus|kfz-?werkstatt|autowerkstatt|reifenservice|autoteile|autowaschanlage|waschpark|waschstra(ß|ss)e|parkhaus|tiefgarage|fahrschule|zulassungsstelle"],
  "mobilitaet.taxi_oepnv_sharing": ["Taxi und Nahverkehr", "\\btaxi|verkehrsbetriebe|verkehrsverbund"],
  "reisen.hotel_unterkunft": ["Hotel", "hotel|hostel|ferienwohnung|campingplatz"],
  "wohnen.wohnnebenkosten": ["Stadtwerke", "stadtwerke|gemeindewerke|abfallwirtschaft|stadtreinigung|m(ü|ue)llabfuhr|wasserverband|wasserwerk|abwasserverband|stadtentw(ä|ae)sserung|schornsteinfeger|kaminkehrer"],
  "kinder.kinderbetreuung_gruppen": ["Kindergarten", "kindertages|kindergarten|kinderkrippe|\\bkita\\b|tagesmutter|waldorfschule|montessori"],
  "shopping_unterhaltung.buecher_zeitungen_zeitschriften": ["Buchhandlung", "buchhandlung|b(ü|ue)cherstube"],
  "freizeit_hobbies_soziales.kirche_spende": ["Kirche und Tierschutz", "kirchengemeinde|kirchenkasse|pfarrgemeinde|pfarramt|tierheim|tierschutzverein"],
  "reisen.pauschalreise": ["Reisebüro", "reiseb(ü|ue)ro"],
  "reisen.transport": ["Flughafen", "flughafen"],
  "wohnen.miete_wohngeld": ["Vermieter und Hausverwaltung", "hausverwaltung|wohnungsgenossenschaft|wohnungsbaugenossenschaft|wohnungsbaugesellschaft|baugenossenschaft|wohnbaugesellschaft|bauverein"],
  "wohnen.haushaltsdienstleistungen": ["Handwerker und Reinigung", "schl(ü|ue)sseldienst|geb(ä|ae)udereinigung|textilreinigung|w(ä|ae)scherei|umzugsservice|sanit(ä|ae)rtechnik|heizungsbau|elektroinstallation|malerbetrieb|dachdecker"],
  "wohnen.moebel_haushaltsgeraete": ["Möbelhaus", "m(ö|oe)belhaus|einrichtungshaus|k(ü|ue)chenstudio|bettenhaus|matratzen"],
  "wohnen.heimwerken_garten": ["Baumarkt und Gärtnerei", "baumarkt|gartencenter|g(ä|ae)rtnerei|baumschule|blumenhaus|blumenladen"],
  "shopping_unterhaltung.bekleidung_schuhe_accessoires": ["Juwelier und Mode", "juwelier|goldschmied|schuhhaus|modehaus|textilhaus"],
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
  for (const [categoryKey, [display, ...patterns]] of Object.entries(KINDS)) add({ canonical: slug(display), display, categoryKey, aliases: patterns.map((value) => ({ type: "regex", value, priority: 90 })) });
  return [...list.values()];
}

/** Übernimmt die Liste, wenn sie sich geändert hat. Eigene und angepasste Händler bleiben, wie sie sind. */
export async function seedDefaultMerchants(): Promise<void> {
  if ((await getSetting("merchant_list_version")) === MERCHANT_LIST_VERSION) return;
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
          [item.canonical, item.display, (item.categoryKey && categoryIds.get(item.categoryKey)) || null, MERCHANT_LIST_VERSION],
        );
        id = Number(result.lastInsertId);
      } else await db.execute("delete from merchant_aliases where merchant_id = $1 and priority != $2", [id, OWN_ALIAS_PRIORITY]);
      for (const alias of item.aliases) {
        await db.execute("insert into merchant_aliases (merchant_id, match_type, match_field, match_value, priority) values ($1, $2, 'counterparty', $3, $4)", [
          id, alias.type, alias.value, alias.priority,
        ]);
      }
    }
    await setSetting("merchant_list_version", MERCHANT_LIST_VERSION);
  });
}
