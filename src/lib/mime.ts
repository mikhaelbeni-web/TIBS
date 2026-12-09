/** Mail texte UTF-8 au format RFC 2822, encodé en base64url pour l'API Gmail (messages.send). */
export interface MailTexte {
  de: string;
  a: string;
  objet: string;
  corps: string;
  /** Message-ID du mail auquel on répond (pour rester dans le même fil chez le fournisseur). */
  enReponseA?: string;
}

const enTete = (s: string) => s.replace(/[\r\n]+/g, " ").trim();
/** Objet encodé (RFC 2047) dès qu'il y a un caractère non ASCII. */
export const encoderObjet = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);

export function construireMail(m: MailTexte): string {
  const corps = Buffer.from(m.corps.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/.{76}/g, "$&\r\n");
  const lignes = [
    `From: ${enTete(m.de)}`,
    `To: ${enTete(m.a)}`,
    `Subject: ${encoderObjet(enTete(m.objet))}`,
    ...(m.enReponseA ? [`In-Reply-To: ${enTete(m.enReponseA)}`, `References: ${enTete(m.enReponseA)}`] : []),
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    corps,
  ];
  return Buffer.from(lignes.join("\r\n"), "utf8").toString("base64url");
}

/** Pièce jointe : nom de fichier et contenu en base64 standard. */
export interface PieceJointe {
  nom: string;
  b64: string;
  type?: string;
}

/** Nom de fichier sûr dans un en-tête MIME (encodé RFC 2231 s'il y a des caractères non ASCII). */
function enTeteFichier(nom: string): string {
  const propre = nom.replace(/[\r\n"\\]/g, "_").trim() || "document.pdf";
  return /^[\x20-\x7e]*$/.test(propre) ? `filename="${propre}"` : `filename*=UTF-8''${encodeURIComponent(propre)}`;
}

/** Mail texte + une pièce jointe (multipart/mixed), encodé en base64url pour l'API Gmail (messages.send). */
export function construireMailAvecPj(m: Omit<MailTexte, "enReponseA">, pj: PieceJointe): string {
  const frontiere = `tibs-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  const b64 = (s: string) => s.replace(/.{76}/g, "$&\r\n");
  const lignes = [
    `From: ${enTete(m.de)}`,
    `To: ${enTete(m.a)}`,
    `Subject: ${encoderObjet(enTete(m.objet))}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${frontiere}"`,
    "",
    `--${frontiere}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    b64(Buffer.from(m.corps.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64")),
    `--${frontiere}`,
    `Content-Type: ${pj.type ?? "application/pdf"}`,
    `Content-Disposition: attachment; ${enTeteFichier(pj.nom)}`,
    "Content-Transfer-Encoding: base64",
    "",
    b64(pj.b64.replace(/\s+/g, "")),
    `--${frontiere}--`,
    "",
  ];
  return Buffer.from(lignes.join("\r\n"), "utf8").toString("base64url");
}
