import { describe, expect, it } from "vitest";
import { escapeHtml, html, raw, safeUrl } from "./html";

describe("html", () => {
  it("échappe les caractères spéciaux", () => {
    expect(escapeHtml(`<a href="x">L'été & co</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;L&#39;été &amp; co&lt;/a&gt;");
  });

  it("échappe les interpolations mais pas le HTML sûr", () => {
    const name = "<script>alert(1)</script>";
    expect(html`<p>${name}</p>${raw("<br>")}`.value).toBe("<p>&lt;script&gt;alert(1)&lt;/script&gt;</p><br>");
  });

  it("aplatit les tableaux et ignore null, undefined et false", () => {
    expect(html`<ul>${["a", "b"].map((x) => html`<li>${x}</li>`)}</ul>${null}${undefined}${false}`.value).toBe(
      "<ul><li>a</li><li>b</li></ul>",
    );
  });

  it("n'accepte que les URL http(s)", () => {
    expect(safeUrl("https://meet.example.com/abc")).toBe("https://meet.example.com/abc");
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl("pas une url")).toBeNull();
    expect(safeUrl(null)).toBeNull();
    expect(safeUrl("mailto:jean@client.fr?subject=Bonjour")).toBeNull();
    expect(safeUrl("mailto:jean@client.fr?subject=Bonjour", { mailto: true })).toBe("mailto:jean@client.fr?subject=Bonjour");
    expect(safeUrl("javascript:alert(1)", { mailto: true })).toBeNull();
  });
});
