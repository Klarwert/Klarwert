import { config } from "zod";

// Zod baut Prüfungen sonst zur Laufzeit als Code. Das verbietet die Sicherheitsrichtlinie der App
// ohnehin, und jeder Versuch landet als Verstoß in der Konsole. Muss vor allen Schemas laufen.
config({ jitless: true });
