// Trechos do PDF do Relatório de Análise (CQ) que vêm de texto livre.
// Puro e testável: o texto digitado sai escapado e com as quebras de linha preservadas.

export function escHtml(valor) {
  return String(valor ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

// Observações escritas em cada ensaio. Saem numa lista abaixo da tabela (e não numa
// coluna) para o texto longo não esticar a tabela. Ensaio sem obs não entra.
export function obsDosEnsaiosHTML(resultados) {
  const itens = (resultados || [])
    .filter(r => String(r?.obs ?? "").trim())
    .map(r => `<li><strong>${escHtml(r.nome || r.ensaio || "Ensaio")}:</strong> ${escHtml(String(r.obs).trim())}</li>`);
  if (!itens.length) return "";
  return `<div class="section"><div class="stitle">Observações dos ensaios</div><ul style="margin:0;padding-left:18px;font-size:12px;color:#333;white-space:pre-wrap;">${itens.join("")}</ul></div>`;
}

export function obsGeraisHTML(obs) {
  const texto = String(obs ?? "").trim();
  if (!texto) return "";
  return `<div class="section"><div class="stitle">Observações</div><p style="font-size:12px;color:#333;white-space:pre-wrap;">${escHtml(texto)}</p></div>`;
}
