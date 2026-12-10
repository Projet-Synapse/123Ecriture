import { describe, expect, it } from "vitest";

import { parseFrontmatter, replaceFrontmatterData } from "../frontmatter";
import {
  evaluateFormula,
  formatDate,
  parseDateValue,
  type FormulaContext,
} from "./expression";
import {
  applyFormulas,
  FORMULAS_KEY,
  formulaContext,
  readFormulas,
  setFormula,
} from "./dynamicProperties";

// Tests de l'interpréteur des propriétés dynamiques (parseur, évaluateur,
// dates) et de leur écriture dans le frontmatter.

const NOW = new Date(2026, 11, 10, 23, 5, 7).getTime();
const CREATED = new Date(2026, 9, 24, 16, 42).getTime();
const MODIFIED = new Date(2026, 10, 27, 11, 52).getTime();

function ctx(
  properties: Record<string, unknown> = {},
  body = "Bonjour le monde. #idee [[Autre note]] [[Lieu|ici]]",
): FormulaContext {
  return {
    ...formulaContext(
      "Romans/L’Enchanteresse/Chapitre 1.md",
      body,
      { createdAt: CREATED, modifiedAt: MODIFIED },
      NOW,
    ),
    properties,
  };
}
const ev = (f: string, p?: Record<string, unknown>, body?: string) =>
  evaluateFormula(f, ctx(p, body));

describe("sous-ensemble Templater", () => {
  it("dates et fichier", () => {
    expect(ev('<% tp.date.now("YYYY-MM-DD") %>')).toBe("2026-12-10");
    expect(ev("<% tp.date.now() %>")).toBe("2026-12-10");
    expect(ev('<% tp.date.now("YYYY-MM-DD", 7) %>')).toBe("2026-12-17");
    expect(ev("<% tp.file.creation_date() %>")).toBe("2026-10-24 16:42");
    expect(ev('<% tp.file.last_modified_date("D MMMM YYYY - HH:mm") %>')).toBe(
      "27 novembre 2026 - 11:52",
    );
    expect(ev("<% tp.file.title %>")).toBe("Chapitre 1");
    expect(ev("<% tp.file.folder() %>")).toBe("L’Enchanteresse");
    expect(ev("<% tp.file.folder(true) %>")).toBe("Romans/L’Enchanteresse");
    expect(ev("<% tp.frontmatter.statut %>", { statut: "brouillon" })).toBe(
      "brouillon",
    );
    expect(
      ev('<% tp.frontmatter["Nom complet"] %>', { "Nom complet": "Ana" }),
    ).toBe("Ana");
  });
  it("modèle texte + balises", () => {
    expect(ev('Modifié le <% tp.date.now("dddd D MMMM [à] HH[h]mm") %>')).toBe(
      "Modifié le jeudi 10 décembre à 23h05",
    );
  });
  it("refuse le JavaScript Templater", () => {
    expect(() => ev('<%* tR += "x" %>')).toThrow(/JavaScript/);
  });
});

describe("fonctions françaises et conditions", () => {
  it("fichier, texte, liens", () => {
    expect(ev("titre()")).toBe("Chapitre 1");
    expect(ev("mots()")).toBeGreaterThan(3);
    expect(ev("liens_sortants()")).toBe(2);
    expect(ev("dossier")).toBe("L’Enchanteresse");
    expect(ev("majuscules(titre())")).toBe("CHAPITRE 1");
  });
  it("si / comparaisons / et-ou-non / tags / propriétés", () => {
    const p = { tags: ["GUIDES"], pages: 12, statut: "fini" };
    expect(ev('si(a_tag("guides"), "📘", "—")', p)).toBe("📘");
    expect(
      ev('si(a_tag("idee") et prop("pages") >= 10, "long", "court")', p),
    ).toBe("long");
    expect(ev('prop("statut") == "Fini" ? "✅" : "⏳"', p)).toBe("✅");
    expect(ev('non a_prop("auteur") ou faux', p)).toBe(true);
    expect(ev('a_prop("statut") && !vide(prop("statut"))', p)).toBe(true);
    expect(ev('prop("pages") * 2 + 1', p)).toBe(25);
    expect(ev('"Pages : " + prop("pages")', p)).toBe("Pages : 12");
    expect(ev("si(faux, 1/0, 3)")).toBe(3);
  });
  it("dates : format, jours_entre, valeurs françaises", () => {
    expect(
      ev('format_date(prop("Modifié"), "YYYY-MM-DD")', {
        Modifié: "12 août 2026 - 12:19",
      }),
    ).toBe("2026-08-12");
    expect(ev('jours_entre("2026-12-01", aujourdhui())')).toBe(9);
    expect(formatDate(new Date(2026, 0, 5, 7, 3), "ddd D MMM YY, H:m")).toBe(
      "lun. 5 janv. 26, 7:3",
    );
    expect(parseDateValue("24 oct. 2026, 16:42")?.getMonth()).toBe(9);
  });
  it("erreurs claires, jamais de code exécuté", () => {
    expect(() => ev("inconnu")).toThrow(/inconnu/);
    expect(() => ev("process.exit(1)")).toThrow(/Fonction inconnue/);
    expect(() => ev('constructor.constructor("return 1")()')).toThrow();
    expect(() => ev('si(vrai, "a"')).toThrow();
    expect(() => ev('"non fermé')).toThrow(/non fermé/);
    expect(() => ev("1 / 0")).toThrow(/zéro/);
    expect(() => ev("liens_entrants()")).toThrow(/non disponible/);
    expect(() => ev("(".repeat(200) + "1" + ")".repeat(200))).toThrow(
      /imbriquée/,
    );
  });
});

describe("_formules dans le frontmatter", () => {
  it("lecture tolérante (forme courte, objet, entrée invalide ignorée)", () => {
    const f = readFormulas({
      [FORMULAS_KEY]: {
        A: "titre()",
        B: { formule: "mots()", quand: "ouverture" },
        C: 42,
      },
    });
    expect(f).toEqual({
      A: { formule: "titre()", quand: "sauvegarde" },
      B: { formule: "mots()", quand: "ouverture" },
    });
  });
  it("setFormula : _formules reste en dernier, retiré quand vide, entrées inconnues gardées", () => {
    let d: Record<string, unknown> = { a: 1, [FORMULAS_KEY]: { X: 5 }, b: 2 };
    d = setFormula(d, "a", { formule: "titre()", quand: "manuel" });
    expect(Object.keys(d)).toEqual(["a", "b", FORMULAS_KEY]);
    expect(d[FORMULAS_KEY]).toEqual({
      X: 5,
      a: { formule: "titre()", quand: "manuel" },
    });
    d = setFormula(setFormula(d, "a", null), "X", null);
    expect(d).toEqual({ a: 1, b: 2 });
  });
  it("applyFormulas : déclencheur, erreur sans effet, pas de réécriture inutile, chaînage", () => {
    const data = {
      Modifié: "vieux",
      Statut: "x",
      [FORMULAS_KEY]: {
        Modifié: '<% tp.date.now("D MMMM YYYY") %>',
        Statut: {
          formule: 'si(prop("Modifié") != "vieux", "à jour", "?")',
          quand: "sauvegarde",
        },
        Cassé: "si(",
        Ouv: { formule: "titre()", quand: "ouverture" },
      },
    };
    const c = formulaContext("a/Note.md", "", null, NOW);
    const r = applyFormulas(data, c, ["sauvegarde"]);
    expect(r.data.Modifié).toBe("10 décembre 2026");
    expect(r.data.Statut).toBe("à jour");
    expect(r.data).not.toHaveProperty("Cassé");
    expect(r.data).not.toHaveProperty("Ouv");
    expect(r.errors.Cassé).toBeTruthy();
    expect(Object.keys(r.data).pop()).toBe(FORMULAS_KEY);
    const again = applyFormulas(r.data, c, ["sauvegarde"]);
    expect(again.changed).toBe(false);
    expect(again.data).toBe(r.data);
    expect(applyFormulas(r.data, c, ["ouverture"]).data.Ouv).toBe("Note");
  });
  it("aller-retour YAML : formule et valeur lisibles, corps intact", () => {
    const content = "---\ntags:\n  - GUIDES\n---\n\nCorps.\n";
    let { data } = parseFrontmatter(content);
    data = setFormula(data, "Modifié", {
      formule: '<% tp.file.last_modified_date("D MMMM YYYY - HH:mm") %>',
      quand: "sauvegarde",
    });
    data = applyFormulas(
      data,
      formulaContext("N.md", "Corps.", { modifiedAt: MODIFIED }, NOW),
      ["sauvegarde"],
    ).data;
    const out = replaceFrontmatterData(content, data);
    expect(out).toContain("Modifié: 27 novembre 2026 - 11:52");
    expect(out).toContain("_formules:");
    expect(out.endsWith("---\n\nCorps.\n")).toBe(true);
    const back = parseFrontmatter(out).data;
    expect(readFormulas(back).Modifié.formule).toContain(
      "tp.file.last_modified_date",
    );
  });
});
