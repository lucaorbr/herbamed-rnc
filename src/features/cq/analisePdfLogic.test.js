import { obsDosEnsaiosHTML, obsGeraisHTML } from "./analisePdfLogic";

describe("obsDosEnsaiosHTML", () => {
  it("lista só os ensaios com observação, com o nome do ensaio", () => {
    const html = obsDosEnsaiosHTML([
      { nome: "Umidade", obs: "Amostra recebida úmida" },
      { nome: "pH", obs: "" },
      { nome: "Odor", obs: "   " },
    ]);
    expect(html).toContain("Observações dos ensaios");
    expect(html).toContain("<strong>Umidade:</strong> Amostra recebida úmida");
    expect(html).not.toContain("pH");
    expect(html).not.toContain("Odor");
  });

  it("sem nenhuma observação não gera seção", () => {
    expect(obsDosEnsaiosHTML([{ nome: "pH", obs: "" }])).toBe("");
    expect(obsDosEnsaiosHTML(undefined)).toBe("");
  });

  it("escapa o texto digitado", () => {
    const html = obsDosEnsaiosHTML([{ nome: "Teor <x>", obs: "a < b & c" }]);
    expect(html).toContain("Teor &lt;x&gt;");
    expect(html).toContain("a &lt; b &amp; c");
  });
});

describe("obsGeraisHTML", () => {
  it("mantém quebras de linha e escapa", () => {
    const html = obsGeraisHTML("linha 1\nlinha <2>");
    expect(html).toContain("white-space:pre-wrap");
    expect(html).toContain("linha 1\nlinha &lt;2&gt;");
  });

  it("vazio não gera seção", () => {
    expect(obsGeraisHTML("  ")).toBe("");
  });
});
