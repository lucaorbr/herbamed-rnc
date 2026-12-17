// Fabricante da matéria-prima na análise do CQ.
// Muitas MPs chegam por distribuidor: o fornecedor da NF não é quem fabricou.
// O campo só se aplica quando a análise marca "o fornecedor não é o fabricante";
// sem a marca, o fabricante é o próprio fornecedor e nada é gravado.

const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

// Valor a gravar na análise: o nome do fabricante, ou "" quando não se aplica.
export function fabricanteParaGravar(form) {
  if (!form?.temFabricante) return "";
  return String(form.fabricante || "").trim();
}

// Erro de preenchimento (ou null): marcou que o fabricante é outro e não disse qual.
export function erroFabricante(form) {
  if (form?.temFabricante && !fabricanteParaGravar(form)) return "Informe o fabricante (o fornecedor não é o fabricante).";
  return null;
}

// Fabricante usado na análise mais recente do mesmo material com o mesmo fornecedor.
// Serve para pré-preencher: o distribuidor costuma revender o mesmo fabricante.
export function fabricanteSugerido(analises, materialId, fornecedor) {
  if (materialId == null || !norm(fornecedor)) return "";
  const anteriores = (analises || [])
    .filter(a => a && String(a.materialId) === String(materialId) && norm(a.fornecedor) === norm(fornecedor) && String(a.fabricante || "").trim())
    .sort((a, b) => (b.criadoTs || 0) - (a.criadoTs || 0));
  return anteriores.length ? String(anteriores[0].fabricante).trim() : "";
}
