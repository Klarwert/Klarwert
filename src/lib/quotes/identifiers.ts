/**
 * Die ISIN ist in Thesarium der Schlüssel eines Wertpapiers. Sie benennt Aktien, ETFs, Fonds, Anleihen,
 * Zertifikate und Optionsscheine weltweit eindeutig, aber nicht den Börsenplatz: Den nennt erst das
 * Kurssymbol. Kryptowährungen und Indizes haben keine ISIN, bei ihnen steht das Kürzel an ihrer Stelle.
 */
export const isIsin = (value: string): boolean => /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(value);

/** Die deutsche Wertpapierkennnummer: sechs Zeichen ohne I und O. Manches Kürzel sieht genauso aus. */
export const isWkn = (value: string): boolean => /^[A-HJ-NP-Z0-9]{6}$/.test(value);
