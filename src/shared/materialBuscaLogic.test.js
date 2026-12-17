import { casaMaterial, filtrarMateriais, materialComReferencia, referenciaAposEditar, referenciaDoMaterial } from "./materialBuscaLogic";

const MATS = [
  { id: "areco-10", nome: "Celulose Microcristalina 101", referenciaAreco: "MP0045" },
  { id: "areco-11", nome: "Cápsula Gelatinosa nº 0", referenciaAreco: "EMB0102" },
  { id: "manual-1", nome: "Celulose em pó" },
];

describe("referenciaDoMaterial", () => {
  it("usa a referência do Areco e fica vazia no material cadastrado à mão", () => {
    expect(referenciaDoMaterial(MATS[0])).toBe("MP0045");
    expect(referenciaDoMaterial(MATS[2])).toBe("");
    expect(referenciaDoMaterial(null)).toBe("");
  });
});

describe("busca de material", () => {
  it("acha por parte do nome sem acento e em qualquer ordem", () => {
    expect(casaMaterial(MATS[1], "capsula 0")).toBe(true);
    expect(casaMaterial(MATS[0], "micro celulose")).toBe(true);
  });

  it("acha pela referência e a coloca primeiro", () => {
    expect(filtrarMateriais(MATS, "mp0045").map(m => m.id)).toEqual(["areco-10"]);
    expect(filtrarMateriais(MATS, "celulose").map(m => m.id)).toEqual(["manual-1", "areco-10"]);
  });

  it("sem termo não lista nada", () => {
    expect(filtrarMateriais(MATS, "  ")).toEqual([]);
  });
});

describe("referenciaAposEditar", () => {
  it("mantém o código enquanto o nome escolhido continua no texto", () => {
    expect(referenciaAposEditar("Celulose Microcristalina 101 — Lote 5", "Celulose Microcristalina 101", "MP0045")).toBe("MP0045");
  });
  it("tira o código quando o texto passa a ser outro material", () => {
    expect(referenciaAposEditar("Amido", "Celulose Microcristalina 101", "MP0045")).toBe("");
  });
  it("código digitado à mão (sem escolha na lista) não é tocado", () => {
    expect(referenciaAposEditar("Qualquer coisa", "", "X1")).toBe("X1");
  });
});

describe("materialComReferencia", () => {
  it("junta nome e código só quando há código", () => {
    expect(materialComReferencia("Amido", "MP1")).toBe("Amido (cód. MP1)");
    expect(materialComReferencia("Amido", "")).toBe("Amido");
  });
});
