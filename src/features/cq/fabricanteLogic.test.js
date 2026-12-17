import { fabricanteParaGravar, erroFabricante, fabricanteSugerido } from "./fabricanteLogic";

describe("fabricante na análise do CQ", () => {
  test("só grava o fabricante quando a análise marca que ele é outro", () => {
    expect(fabricanteParaGravar({ temFabricante: true, fabricante: "  Blanver  " })).toBe("Blanver");
    expect(fabricanteParaGravar({ temFabricante: false, fabricante: "Blanver" })).toBe("");
    expect(fabricanteParaGravar({})).toBe("");
  });

  test("marcou e não informou é erro; desmarcado nunca é", () => {
    expect(erroFabricante({ temFabricante: true, fabricante: " " })).toMatch(/fabricante/);
    expect(erroFabricante({ temFabricante: true, fabricante: "Blanver" })).toBeNull();
    expect(erroFabricante({ temFabricante: false, fabricante: "" })).toBeNull();
  });

  test("sugere o fabricante da análise mais recente do mesmo material e fornecedor", () => {
    const analises = [
      { materialId: "m1", fornecedor: "Distribuidora Ação", fabricante: "Antigo", criadoTs: 1 },
      { materialId: "m1", fornecedor: "distribuidora acao", fabricante: "Blanver", criadoTs: 5 },
      { materialId: "m1", fornecedor: "Distribuidora Ação", fabricante: "", criadoTs: 9 },
      { materialId: "m2", fornecedor: "Distribuidora Ação", fabricante: "Outro material", criadoTs: 10 },
      { materialId: "m1", fornecedor: "Outro fornecedor", fabricante: "Outro forn", criadoTs: 11 },
    ];
    expect(fabricanteSugerido(analises, "m1", "Distribuidora Ação")).toBe("Blanver");
    expect(fabricanteSugerido(analises, "m1", "Ninguém")).toBe("");
    expect(fabricanteSugerido(analises, "m1", "")).toBe("");
  });
});
