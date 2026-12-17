// Código interno do material (referência do Areco) e busca de material — regras puras,
// testadas em materialBuscaLogic.test.js. Usadas pelas análises do CQ, RNC e Desvios.
//
// O "código interno" é a REFERÊNCIA do cadastro do Areco (cd_Referencia), que a sincronização
// já grava no material do CQ como `referenciaAreco`. Material cadastrado à mão no SGQ não tem.

export function normalizarTexto(v) {
  return String(v || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

export function referenciaDoMaterial(m) {
  return String(m?.referenciaAreco || "").trim();
}

// Casa quando TODAS as palavras digitadas aparecem no nome ou na referência, em qualquer ordem.
export function casaMaterial(m, termo) {
  const palavras = normalizarTexto(termo).split(/\s+/).filter(Boolean);
  if (!palavras.length) return true;
  const texto = normalizarTexto([m?.nome, m?.nomeBase, referenciaDoMaterial(m)].filter(Boolean).join(" "));
  return palavras.every(p => texto.includes(p));
}

// Referência igual ao termo vem primeiro, depois nome que começa com o termo, depois o resto.
export function filtrarMateriais(lista, termo, limite = 30) {
  const t = normalizarTexto(termo);
  if (!t) return [];
  const achados = (lista || []).filter(m => m?.nome && casaMaterial(m, termo));
  const peso = (m) => normalizarTexto(referenciaDoMaterial(m)) === t ? 0 : normalizarTexto(m.nome).startsWith(t) ? 1 : 2;
  return [...achados]
    .sort((a, b) => peso(a) - peso(b) || String(a.nome).localeCompare(String(b.nome), "pt-BR"))
    .slice(0, limite);
}

// Depois de escolher um material na lista, a pessoa pode continuar digitando no campo
// (ex.: acrescentar " — Lote 123"). O código só cai quando o nome escolhido sai do texto:
// aí o texto passou a falar de outro material e o código antigo estaria errado.
export function referenciaAposEditar(textoNovo, nomeEscolhido, referenciaAtual) {
  if (!nomeEscolhido) return referenciaAtual;
  return normalizarTexto(textoNovo).includes(normalizarTexto(nomeEscolhido)) ? referenciaAtual : "";
}

// Texto curto para exibição: "Nome (cód. 123)"; sem código, só o nome.
export function materialComReferencia(nome, referencia) {
  const n = String(nome || "").trim();
  const r = String(referencia || "").trim();
  if (!r) return n;
  return n ? `${n} (cód. ${r})` : `Cód. ${r}`;
}
