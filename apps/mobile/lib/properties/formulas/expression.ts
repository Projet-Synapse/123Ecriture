import { FRENCH_MONTHS, FRENCH_WEEKDAYS } from "../systemDates";

// ✒️ 123ECRITURE — lib/properties/formulas/expression.ts — mini-langage des propriétés dynamiques
//////////////////////////////////////////////////////////////////////////////
//
// Interpréteur d'expressions SÛR (aucun eval / new Function : une note
// synchronisée ou venue d'ailleurs ne doit jamais pouvoir exécuter du
// code). Compatible avec un sous-ensemble de Templater (`<% tp.… %>`) et
// des fonctions en français.
//
// Une formule est soit une EXPRESSION (`si(a_tag("fini"), "✅", "⏳")`),
// soit un MODÈLE contenant des balises Templater : du texte avec des
// `<% expression %>` intercalés (`Modifié le <% tp.date.now("D MMMM") %>`).
// `<%* … %>` (JavaScript Templater) est refusé avec un message clair.
//
// Grammaire (priorité croissante) :
//   cond ? a : b · ou / || · et / && · non / ! ·
//   == != < <= > >= · + - · * / % · -x · appel f(…), index x[…], nom.pointé
//
// Invariants : coût borné (longueur, profondeur, nombre d'étapes) ; une
// erreur est rendue sous forme d'Error au message en français, jamais de
// plantage de l'éditeur.
//
// SOMMAIRE :
//   1. Types et contexte
//   2. Lexer
//   3. Parser
//   4. Formatage des dates (jetons moment.js, locale fr)
//   5. Fonctions et variables
//   6. Évaluation (expression + modèle <% %>)
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Types et contexte //////////////////////////////////////////////////

export type FormulaValue =
  | string
  | number
  | boolean
  | null
  | FormulaValue[]
  | { [key: string]: FormulaValue };

export type FormulaContext = {
  // Nom du fichier sans extension, chemin relatif au coffre.
  title: string;
  path: string;
  createdAtMs: number;
  modifiedAtMs: number;
  nowMs: number;
  // Corps de la note (sans frontmatter) et propriétés courantes.
  body: string;
  properties: Record<string, unknown>;
  // Nombre de liens entrants, si l'appelant sait le calculer.
  backlinks?: number | null;
};

export class FormulaError extends Error {}

const MAX_LENGTH = 4000;
const MAX_DEPTH = 60;
const MAX_STEPS = 20000;

//////// 2. Lexer //////////////////////////////////////////////////////////////

type Token =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "name"; v: string }
  | { t: "op"; v: string }
  | { t: "end" };

const WORD_OPS: Record<string, string> = {
  et: "&&",
  and: "&&",
  ou: "||",
  or: "||",
  non: "!",
  not: "!",
};

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const m = /^\d*\.?\d+(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw new FormulaError(`Nombre invalide à la position ${i + 1}`);
      tokens.push({ t: "num", v: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'" || c === "`" || c === "«") {
      const close = c === "«" ? "»" : c;
      let out = "";
      i++;
      while (i < src.length && src[i] !== close) {
        if (src[i] === "\\" && i + 1 < src.length) {
          const n = src[i + 1];
          out += n === "n" ? "\n" : n === "t" ? "\t" : n;
          i += 2;
        } else out += src[i++];
      }
      if (i >= src.length)
        throw new FormulaError("Texte entre guillemets non fermé");
      i++;
      tokens.push({ t: "str", v: close === "»" ? out.trim() : out });
      continue;
    }
    if (/[\p{L}_$]/u.test(c)) {
      const m =
        /^[\p{L}_$][\p{L}\p{N}_$]*(?:\.[\p{L}_$][\p{L}\p{N}_$]*)*/u.exec(
          src.slice(i),
        );
      const word = m ? m[0] : c;
      i += word.length;
      const lower = word.toLowerCase();
      if (WORD_OPS[lower]) tokens.push({ t: "op", v: WORD_OPS[lower] });
      else tokens.push({ t: "name", v: word });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["==", "!=", "<=", ">=", "&&", "||"].includes(two)) {
      tokens.push({ t: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/%<>!?:(),[]=".includes(c)) {
      tokens.push({ t: "op", v: c === "=" ? "==" : c });
      i++;
      continue;
    }
    throw new FormulaError(`Caractère inattendu « ${c} »`);
  }
  tokens.push({ t: "end" });
  return tokens;
}

//////// 3. Parser /////////////////////////////////////////////////////////////

export type Node =
  | { k: "lit"; v: FormulaValue }
  | { k: "var"; name: string }
  | { k: "call"; name: string; args: Node[] }
  | { k: "index"; target: Node; index: Node }
  | { k: "un"; op: string; a: Node }
  | { k: "bin"; op: string; a: Node; b: Node }
  | { k: "cond"; c: Node; a: Node; b: Node };

export function parseExpression(src: string): Node {
  if (src.length > MAX_LENGTH) throw new FormulaError("Formule trop longue");
  const tokens = tokenize(src);
  let pos = 0;
  let depth = 0;
  const peek = () => tokens[pos];
  const isOp = (v: string) => {
    const tok = peek();
    return tok.t === "op" && tok.v === v;
  };
  const expect = (v: string) => {
    if (!isOp(v)) throw new FormulaError(`« ${v} » attendu`);
    pos++;
  };
  const enter = () => {
    if (++depth > MAX_DEPTH) throw new FormulaError("Formule trop imbriquée");
  };

  function expr(): Node {
    enter();
    const c = or();
    let out = c;
    if (isOp("?")) {
      pos++;
      const a = expr();
      expect(":");
      const b = expr();
      out = { k: "cond", c, a, b };
    }
    depth--;
    return out;
  }
  function binary(next: () => Node, ops: string[]): () => Node {
    return () => {
      let left = next();
      for (;;) {
        const tok = peek();
        if (tok.t === "op" && ops.includes(tok.v)) {
          pos++;
          left = { k: "bin", op: tok.v, a: left, b: next() };
        } else return left;
      }
    };
  }
  function unary(): Node {
    if (isOp("!") || isOp("-")) {
      const op = (peek() as { v: string }).v;
      pos++;
      enter();
      const a = unary();
      depth--;
      return { k: "un", op, a };
    }
    return postfix();
  }
  function postfix(): Node {
    let node = primary();
    for (;;) {
      if (isOp("[")) {
        pos++;
        const index = expr();
        expect("]");
        node = { k: "index", target: node, index };
      } else return node;
    }
  }
  function primary(): Node {
    const tok = peek();
    if (tok.t === "num" || tok.t === "str") {
      pos++;
      return { k: "lit", v: tok.v };
    }
    if (tok.t === "name") {
      pos++;
      const lower = tok.v.toLowerCase();
      if (lower === "vrai" || lower === "true") return { k: "lit", v: true };
      if (lower === "faux" || lower === "false") return { k: "lit", v: false };
      if (lower === "nul" || lower === "null") return { k: "lit", v: null };
      if (isOp("(")) {
        pos++;
        const args: Node[] = [];
        if (!isOp(")")) {
          args.push(expr());
          while (isOp(",")) {
            pos++;
            args.push(expr());
          }
        }
        expect(")");
        return { k: "call", name: tok.v, args };
      }
      return { k: "var", name: tok.v };
    }
    if (isOp("(")) {
      pos++;
      const inner = expr();
      expect(")");
      return inner;
    }
    if (tok.t === "end") throw new FormulaError("Formule incomplète");
    throw new FormulaError(`« ${tok.v} » inattendu`);
  }

  const mul = binary(unary, ["*", "/", "%"]);
  const add = binary(mul, ["+", "-"]);
  const cmp = binary(add, ["==", "!=", "<", "<=", ">", ">="]);
  const and = binary(cmp, ["&&"]);
  const or = binary(and, ["||"]);

  const root = expr();
  if (peek().t !== "end")
    throw new FormulaError(
      `« ${(peek() as { v: unknown }).v} » inattendu après la fin de la formule`,
    );
  return root;
}

//////// 4. Formatage des dates (jetons moment.js, locale fr) //////////////////

const MONTHS_SHORT = [
  "janv.",
  "févr.",
  "mars",
  "avr.",
  "mai",
  "juin",
  "juil.",
  "août",
  "sept.",
  "oct.",
  "nov.",
  "déc.",
];
const WEEKDAYS_SHORT = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const p2 = (n: number) => String(n).padStart(2, "0");

// Jetons : YYYY YY MMMM MMM MM M DD D dddd ddd HH H mm m ss s, [texte
// littéral] — même syntaxe que Templater/moment.js, noms en français.
export function formatDate(date: Date, format = "YYYY-MM-DD"): string {
  const re = /\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|mm|m|ss|s/g;
  return format.replace(re, (tok: string, literal?: string) => {
    if (literal !== undefined) return literal;
    switch (tok) {
      case "YYYY":
        return String(date.getFullYear());
      case "YY":
        return p2(date.getFullYear() % 100);
      case "MMMM":
        return FRENCH_MONTHS[date.getMonth()];
      case "MMM":
        return MONTHS_SHORT[date.getMonth()];
      case "MM":
        return p2(date.getMonth() + 1);
      case "M":
        return String(date.getMonth() + 1);
      case "DD":
        return p2(date.getDate());
      case "D":
        return String(date.getDate());
      case "dddd":
        return FRENCH_WEEKDAYS[date.getDay()];
      case "ddd":
        return WEEKDAYS_SHORT[date.getDay()];
      case "HH":
        return p2(date.getHours());
      case "H":
        return String(date.getHours());
      case "mm":
        return p2(date.getMinutes());
      case "m":
        return String(date.getMinutes());
      case "ss":
        return p2(date.getSeconds());
      default:
        return String(date.getSeconds());
    }
  });
}

// Lit une date : Date, nombre (ms), ISO, `JJ/MM/AAAA[ HH:mm]`, ou français
// long (`12 août 2026[ - 12:19]`). null si illisible.
export function parseDateValue(value: unknown): Date | null {
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number") return new Date(value);
  if (typeof value !== "string") return null;
  const s = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  const iso =
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(
      s,
    );
  if (iso) {
    if (iso[8]) {
      const t = Date.parse(s.replace(" ", "T"));
      return Number.isNaN(t) ? null : new Date(t);
    }
    return new Date(
      +iso[1],
      +iso[2] - 1,
      +iso[3],
      +iso[4],
      +iso[5],
      +(iso[6] ?? 0),
    );
  }
  const dmy =
    /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:\D+(\d{1,2})[:h](\d{2}))?$/.exec(s);
  if (dmy)
    return new Date(
      +dmy[3],
      +dmy[2] - 1,
      +dmy[1],
      +(dmy[4] ?? 0),
      +(dmy[5] ?? 0),
    );
  const strip = (x: string) =>
    x.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\.$/, "");
  const fr =
    /^(?:\p{L}+,?\s+)?(\d{1,2})\s+(\p{L}+\.?)\s+(\d{4})(?:\D+(\d{1,2})[:h](\d{2}))?$/u.exec(
      s,
    );
  if (fr) {
    const key = strip(fr[2]);
    let month = FRENCH_MONTHS.findIndex((m) => strip(m) === key);
    if (month < 0) month = MONTHS_SHORT.findIndex((m) => strip(m) === key);
    if (month < 0) return null;
    return new Date(+fr[3], month, +fr[1], +(fr[4] ?? 0), +(fr[5] ?? 0));
  }
  return null;
}

//////// 5. Fonctions et variables /////////////////////////////////////////////

function toText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) return v.map(toText).join(", ");
  if (v instanceof Date) return formatDate(v, "YYYY-MM-DD HH:mm");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}
function toNumber(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  const n = Number(
    String(v ?? "")
      .replace(",", ".")
      .trim(),
  );
  if (!Number.isFinite(n))
    throw new FormulaError(`« ${toText(v)} » n'est pas un nombre`);
  return n;
}
export function truthy(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0;
  return !!v && v !== "false" && v !== "faux";
}
function normalizeValue(v: unknown): FormulaValue {
  if (v === undefined || v === null) return null;
  if (v instanceof Date) return formatDate(v, "YYYY-MM-DD HH:mm");
  if (Array.isArray(v)) return v.map(normalizeValue);
  if (typeof v === "object") {
    const out: Record<string, FormulaValue> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>))
      out[k] = normalizeValue(x);
    return out;
  }
  return v as FormulaValue;
}

// Tags de la note : propriété `tags`/`tag` (liste ou texte) + #tags du corps.
export function noteTags(ctx: FormulaContext): string[] {
  const out = new Set<string>();
  for (const key of ["tags", "tag"]) {
    const raw = ctx.properties[key];
    const list = Array.isArray(raw)
      ? raw
      : typeof raw === "string"
        ? raw.split(/[,\s]+/)
        : [];
    for (const t of list)
      if (t !== null && t !== undefined && String(t).trim())
        out.add(String(t).trim().replace(/^#/, ""));
  }
  for (const m of ctx.body.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]+)/gu))
    out.add(m[1]);
  return [...out];
}
function hasTag(ctx: FormulaContext, tag: unknown): boolean {
  const wanted = toText(tag).replace(/^#/, "").toLowerCase();
  return noteTags(ctx).some((t) => {
    const low = t.toLowerCase();
    return low === wanted || low.startsWith(`${wanted}/`);
  });
}
function propValue(ctx: FormulaContext, name: unknown): FormulaValue {
  const key = toText(name);
  if (key in ctx.properties) return normalizeValue(ctx.properties[key]);
  const lower = key.toLowerCase();
  const found = Object.keys(ctx.properties).find(
    (k) => k.toLowerCase() === lower,
  );
  return found === undefined ? null : normalizeValue(ctx.properties[found]);
}
const folderOf = (path: string) =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
const countWords = (body: string) =>
  (body.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;
function outgoingLinks(body: string): string[] {
  const out = new Set<string>();
  for (const m of body.matchAll(
    /\[\[([^\]|#^]+)(?:[#^][^\]|]*)?(?:\|[^\]]*)?\]\]/g,
  ))
    out.add(m[1].trim());
  for (const m of body.matchAll(/\[[^\]]*\]\(([^)\s]+\.mdx?)\)/g))
    out.add(decodeURIComponent(m[1]));
  return [...out];
}
function dateArg(v: unknown, label: string): Date {
  const d = parseDateValue(v);
  if (!d)
    throw new FormulaError(
      `${label} : « ${toText(v)} » n'est pas une date reconnue`,
    );
  return d;
}
const fmtArg = (args: unknown[], i: number, fallback: string) =>
  args[i] === undefined || args[i] === null ? fallback : toText(args[i]);
const addDays = (d: Date, n: number) =>
  new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate() + n,
    d.getHours(),
    d.getMinutes(),
    d.getSeconds(),
  );

type Fn = (args: FormulaValue[], ctx: FormulaContext) => FormulaValue;

// Fonctions : noms Templater (tp.*) et noms français. Les noms sont
// comparés sans casse ni accents (`créé` = `cree`).
const FUNCTIONS: Record<string, Fn> = {
  // — Dates —
  "tp.date.now": (a, c) => {
    let base = new Date(c.nowMs);
    if (a[2] !== undefined && a[2] !== null)
      base = dateArg(a[2], "tp.date.now");
    return formatDate(
      addDays(base, a[1] === undefined || a[1] === null ? 0 : toNumber(a[1])),
      fmtArg(a, 0, "YYYY-MM-DD"),
    );
  },
  "tp.date.tomorrow": (a, c) =>
    formatDate(addDays(new Date(c.nowMs), 1), fmtArg(a, 0, "YYYY-MM-DD")),
  "tp.date.yesterday": (a, c) =>
    formatDate(addDays(new Date(c.nowMs), -1), fmtArg(a, 0, "YYYY-MM-DD")),
  "tp.file.creation_date": (a, c) =>
    formatDate(new Date(c.createdAtMs), fmtArg(a, 0, "YYYY-MM-DD HH:mm")),
  "tp.file.last_modified_date": (a, c) =>
    formatDate(new Date(c.modifiedAtMs), fmtArg(a, 0, "YYYY-MM-DD HH:mm")),
  maintenant: (a, c) =>
    formatDate(new Date(c.nowMs), fmtArg(a, 0, "YYYY-MM-DD HH:mm")),
  aujourdhui: (a, c) =>
    formatDate(new Date(c.nowMs), fmtArg(a, 0, "YYYY-MM-DD")),
  creation: (a, c) =>
    formatDate(new Date(c.createdAtMs), fmtArg(a, 0, "YYYY-MM-DD HH:mm")),
  modification: (a, c) =>
    formatDate(new Date(c.modifiedAtMs), fmtArg(a, 0, "YYYY-MM-DD HH:mm")),
  format_date: (a) =>
    formatDate(dateArg(a[0], "format_date"), fmtArg(a, 1, "YYYY-MM-DD")),
  ajouter_jours: (a) =>
    formatDate(
      addDays(dateArg(a[0], "ajouter_jours"), toNumber(a[1] ?? 0)),
      fmtArg(a, 2, "YYYY-MM-DD"),
    ),
  jours_entre: (a) => {
    const d1 = dateArg(a[0], "jours_entre");
    const d2 = dateArg(a[1], "jours_entre");
    const day = (d: Date) =>
      Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    return Math.round((day(d2) - day(d1)) / 86_400_000);
  },
  // — Fichier —
  "tp.file.path": (_a, c) => c.path,
  "tp.file.folder": (a, c) => {
    const folder = folderOf(c.path);
    return truthy(a[0]) ? folder : (folder.split("/").pop() ?? "");
  },
  titre: (_a, c) => c.title,
  chemin: (_a, c) => c.path,
  dossier: (_a, c) => folderOf(c.path).split("/").pop() ?? "",
  chemin_dossier: (_a, c) => folderOf(c.path),
  mots: (_a, c) => countWords(c.body),
  caracteres: (_a, c) => c.body.length,
  liens_sortants: (_a, c) => outgoingLinks(c.body).length,
  liens_entrants: (_a, c) => {
    if (c.backlinks === null || c.backlinks === undefined)
      throw new FormulaError(
        "liens_entrants() : index des liens non disponible ici",
      );
    return c.backlinks;
  },
  tags: (_a, c) => noteTags(c),
  // — Propriétés et tags —
  prop: (a, c) => propValue(c, a[0]),
  a_prop: (a, c) => {
    const v = propValue(c, a[0]);
    return v !== null && v !== "" && !(Array.isArray(v) && v.length === 0);
  },
  a_tag: (a, c) => hasTag(c, a[0]),
  // — Conditions et texte —
  si: (a) => (truthy(a[0]) ? (a[1] ?? null) : (a[2] ?? null)),
  vide: (a) =>
    a[0] === null || a[0] === "" || (Array.isArray(a[0]) && a[0].length === 0),
  contient: (a) => {
    if (Array.isArray(a[0]))
      return a[0].some(
        (x) => toText(x).toLowerCase() === toText(a[1]).toLowerCase(),
      );
    return toText(a[0]).toLowerCase().includes(toText(a[1]).toLowerCase());
  },
  longueur: (a) => (Array.isArray(a[0]) ? a[0].length : toText(a[0]).length),
  majuscules: (a) => toText(a[0]).toUpperCase(),
  minuscules: (a) => toText(a[0]).toLowerCase(),
  texte: (a) => toText(a[0]),
  nombre: (a) => toNumber(a[0]),
  arrondi: (a) => {
    const f = 10 ** (a[1] === undefined ? 0 : toNumber(a[1]));
    return Math.round(toNumber(a[0]) * f) / f;
  },
  joindre: (a) =>
    Array.isArray(a[0])
      ? a[0].map(toText).join(a[1] === undefined ? ", " : toText(a[1]))
      : toText(a[0]),
  liste: (a) => a,
};

const normName = (name: string) =>
  name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const FUNCTION_INDEX = new Map(
  Object.entries(FUNCTIONS).map(([k, f]) => [normName(k), f]),
);
// Alias anglais/accentués usuels.
for (const [alias, target] of [
  ["if", "si"],
  ["now", "maintenant"],
  ["today", "aujourdhui"],
  ["aujourd_hui", "aujourdhui"],
  ["caractères", "caracteres"],
  ["création", "creation"],
  ["propriete", "prop"],
  ["propriété", "prop"],
  ["a_propriete", "a_prop"],
  ["a_propriété", "a_prop"],
] as const) {
  FUNCTION_INDEX.set(normName(alias), FUNCTIONS[target]);
}

export const FUNCTION_NAMES = Object.keys(FUNCTIONS);

function variable(name: string, ctx: FormulaContext): FormulaValue {
  const n = normName(name);
  if (n === "tp.file.title" || n === "titre") return ctx.title;
  if (n === "tp.file.path" || n === "chemin") return ctx.path;
  if (n === "tp.file.tags" || n === "tags") return noteTags(ctx);
  if (n === "tp.file.content") return ctx.body;
  if (n === "tp.frontmatter") return normalizeValue(ctx.properties);
  if (n.startsWith("tp.frontmatter."))
    return propValue(ctx, name.slice("tp.frontmatter.".length));
  // Fonction sans argument utilisée sans parenthèses (`mots`, `dossier`).
  const fn = FUNCTION_INDEX.get(n);
  if (fn) return fn([], ctx);
  throw new FormulaError(
    `« ${name} » inconnu (pour une propriété : prop("${name}"))`,
  );
}

//////// 6. Évaluation (expression + modèle <% %>) ///////////////////////////

function compare(op: string, a: FormulaValue, b: FormulaValue): boolean {
  const num = (v: FormulaValue) =>
    typeof v === "number"
      ? v
      : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))
        ? Number(v)
        : null;
  const na = num(a);
  const nb = num(b);
  let diff: number;
  if (na !== null && nb !== null) diff = na - nb;
  else {
    const sa = toText(a);
    const sb = toText(b);
    if (op === "==" || op === "!=")
      diff = sa.toLowerCase() === sb.toLowerCase() ? 0 : 1;
    else diff = sa < sb ? -1 : sa > sb ? 1 : 0;
  }
  switch (op) {
    case "==":
      return diff === 0;
    case "!=":
      return diff !== 0;
    case "<":
      return diff < 0;
    case "<=":
      return diff <= 0;
    case ">":
      return diff > 0;
    default:
      return diff >= 0;
  }
}

export function evaluateNode(node: Node, ctx: FormulaContext): FormulaValue {
  let steps = 0;
  const ev = (n: Node): FormulaValue => {
    if (++steps > MAX_STEPS) throw new FormulaError("Formule trop coûteuse");
    switch (n.k) {
      case "lit":
        return n.v;
      case "var":
        return variable(n.name, ctx);
      case "call": {
        const fn = FUNCTION_INDEX.get(normName(n.name));
        if (!fn) throw new FormulaError(`Fonction inconnue : ${n.name}()`);
        // si() n'évalue que la branche retenue.
        if (fn === FUNCTIONS.si)
          return truthy(ev(n.args[0] ?? { k: "lit", v: null }))
            ? n.args[1]
              ? ev(n.args[1])
              : null
            : n.args[2]
              ? ev(n.args[2])
              : null;
        return fn(n.args.map(ev), ctx);
      }
      case "index": {
        const target = ev(n.target);
        const index = ev(n.index);
        if (Array.isArray(target)) return target[toNumber(index)] ?? null;
        if (target && typeof target === "object")
          return (
            (target as Record<string, FormulaValue>)[toText(index)] ?? null
          );
        return null;
      }
      case "un":
        return n.op === "!" ? !truthy(ev(n.a)) : -toNumber(ev(n.a));
      case "cond":
        return truthy(ev(n.c)) ? ev(n.a) : ev(n.b);
      case "bin": {
        if (n.op === "&&") {
          const a = ev(n.a);
          return truthy(a) ? truthy(ev(n.b)) : false;
        }
        if (n.op === "||") {
          const a = ev(n.a);
          return truthy(a) ? true : truthy(ev(n.b));
        }
        const a = ev(n.a);
        const b = ev(n.b);
        switch (n.op) {
          case "+":
            if (Array.isArray(a))
              return [...a, ...(Array.isArray(b) ? b : [b])];
            return typeof a === "number" && typeof b === "number"
              ? a + b
              : toText(a) + toText(b);
          case "-":
            return toNumber(a) - toNumber(b);
          case "*":
            return toNumber(a) * toNumber(b);
          case "/": {
            const d = toNumber(b);
            if (d === 0) throw new FormulaError("Division par zéro");
            return toNumber(a) / d;
          }
          case "%":
            return toNumber(a) % toNumber(b);
          default:
            return compare(n.op, a, b);
        }
      }
    }
  };
  return ev(node);
}

// Évalue une formule (expression seule OU modèle avec balises `<% %>`).
// Lève FormulaError (message en français) si la formule est invalide.
export function evaluateFormula(
  formula: string,
  ctx: FormulaContext,
): FormulaValue {
  const src = formula.trim();
  if (!src) throw new FormulaError("Formule vide");
  if (src.length > MAX_LENGTH) throw new FormulaError("Formule trop longue");
  if (!src.includes("<%")) return evaluateNode(parseExpression(src), ctx);
  const parts: FormulaValue[] = [];
  const re = /<%([*_-]?)([\s\S]*?)[-_]?%>/g;
  let last = 0;
  for (const m of src.matchAll(re)) {
    if (m[1] === "*")
      throw new FormulaError(
        "Le JavaScript de Templater (<%* … %>) n'est pas exécuté : utilise une expression <% … %>",
      );
    if (m.index > last) parts.push(src.slice(last, m.index));
    parts.push(
      evaluateNode(parseExpression(m[2].trim().replace(/^=\s*/, "")), ctx),
    );
    last = m.index + m[0].length;
  }
  if (src.slice(last).includes("<%"))
    throw new FormulaError("Balise <% non fermée");
  if (last < src.length) parts.push(src.slice(last));
  // Une seule balise sans texte autour : la valeur garde son type.
  if (parts.length === 1) return parts[0];
  return parts.map(toText).join("");
}
