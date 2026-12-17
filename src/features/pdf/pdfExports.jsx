import React, { useState } from "react";
import { rotuloDisposicao } from "../../core/status";
import { createElectronicSignature, getToken } from "../../firebase";
import { useTheme } from "../../core/theme";
import { fmt, past, seloAssHTML, sigCodigo } from "../../core/utils";
import { useS } from "../../shared/styles";
import { F, Inp } from "../../shared/ui";
import { etapasDaRnc } from "../rnc/ferramentasLogic";
import { ROTULO_TIPO_RNC, rncExterna, tipoRnc } from "../rnc/tipoRncLogic";
import { figurasDaRnc, figurasDoDesvio, gruposPorEtapa, nomesComFigura } from "../rnc/anexoFotograficoLogic";
import { META_TRIAGEM_DIAS, triagemStatus } from "../desvios/triagem";
import { CORES_PDF, causasForaDoDesenho, espinhaSvg, medidaCanvas, temCausasIshikawa } from "../rnc/ishikawaEspinhaLogic";
import { SITUACAO, SITUACAO_LABEL, contagemSituacoes, situacaoParticipante } from "../documentos/sessoes";

// Verde institucional do "rosto" padrão — espelha o `verde` (rgb 0.10,0.29,0.18)
// usado server-side no render da Gestão de Docs (server/index.js), para que todos
// os PDFs saiam com a mesma faixa de topo e a mesma faixa fina de rodapé.
export const PDF_VERDE = "#1a4a2e";

export const PDF_CSS = `
  *{box-sizing:border-box;margin:0;padding:0;}
  body{font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#1a1a1a;background:#fff;}
  .page{width:210mm;min-height:297mm;padding:14mm;margin:0 auto;position:relative;}
  /* ── Rosto padrão: faixa verde no topo + faixa fina no rodapé (igual à Gestão de Docs) ── */
  .pdf-band{background:#1a4a2e;color:#fff;display:flex;justify-content:space-between;align-items:center;gap:16px;padding:13px 16px;margin:-14mm -14mm 18px;}
  .pdf-band-left{display:flex;flex-direction:column;gap:4px;}
  .pdf-band-logo{height:30px;width:auto;display:block;}
  .pdf-band-sub{font-size:8.5px;color:#d9edde;letter-spacing:.1em;text-transform:uppercase;}
  .pdf-band-right{text-align:right;}
  .pdf-band-title{font-size:16px;font-weight:700;color:#fff;line-height:1.2;}
  .pdf-band-meta{font-size:10px;color:#d9edde;margin-top:3px;}
  .pdf-foot{background:#edf2ed;margin:22px -14mm -14mm;padding:7px 16px;display:flex;justify-content:space-between;align-items:center;font-size:9px;color:#5a6b5f;}
  .header{display:flex;justify-content:space-between;align-items:center;padding-bottom:10px;border-bottom:3px solid #1a4a2e;margin-bottom:18px;}
  .logo{font-family:Georgia,serif;font-size:20px;font-weight:700;color:#1a4a2e;letter-spacing:1px;}
  .logo-sub{font-size:10px;color:#666;margin-top:2px;}
  .doc-num{font-size:18px;font-weight:700;color:#1a4a2e;text-align:right;}
  .doc-date{font-size:11px;color:#666;text-align:right;margin-top:2px;}
  .section{margin-bottom:16px;}
  .stitle{font-size:10px;font-weight:700;color:#1a4a2e;text-transform:uppercase;letter-spacing:.08em;border-bottom:2px solid #1a4a2e;padding-bottom:4px;margin-bottom:10px;}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px;}
  .grid3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;}
  .field{background:#f8f9fa;border:1px solid #e8e8e8;border-radius:5px;padding:7px 10px;}
  .flabel{font-size:9px;font-weight:700;color:#888;text-transform:uppercase;letter-spacing:.06em;margin-bottom:2px;}
  .fval{font-size:12px;color:#1a1a1a;font-weight:500;}
  .badge{display:inline-block;padding:3px 10px;border-radius:20px;font-size:10px;font-weight:700;}
  .box-green{background:#f0f9f0;border:1px solid #c8e6c9;border-radius:7px;padding:10px 12px;}
  .box-orange{background:#fff8f0;border:1px solid #ffe0b2;border-radius:7px;padding:10px 12px;}
  .box-red{background:#fff0f0;border:1px solid #ffcdd2;border-radius:7px;padding:10px 12px;}
  table{width:100%;border-collapse:collapse;font-size:11px;}
  th{background:#1a4a2e;color:#fff;font-weight:700;padding:7px 8px;text-align:left;}
  td{padding:6px 8px;border-bottom:1px solid #eee;vertical-align:middle;}
  tr:nth-child(even)td{background:#f8faf8;}
  .footer{margin-top:20px;padding-top:10px;border-top:2px solid #1a4a2e;display:flex;justify-content:space-between;font-size:10px;color:#666;}
  .sign-row{display:flex;gap:40px;margin-top:24px;padding-top:12px;border-top:1px solid #ccc;}
  .sign-box{flex:1;text-align:center;}
  .sign-line{border-top:1px solid #333;padding-top:6px;margin-top:30px;font-size:11px;}
  /* Folha de coleta: linhas para assinatura de próprio punho (quem não tem login) */
  .sig-cell{border-bottom:1px solid #999;height:26px;min-width:150px;}
  .sig-box{display:inline-block;width:13px;height:13px;border:1.5px solid #444;border-radius:2px;}
  .no-break{page-break-inside:avoid;break-inside:avoid;}
  thead{display:table-header-group;}
  @media print{body{background:#fff!important;}*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}}
`;

export function openPDFWindow(title, html) {
  escreverPDFNaJanela(window.open("","_blank"), title, html);
}

function escreverPDFNaJanela(win, title, html) {
  if (!win) return;
  win.document.open();
  win.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"/><title>${title}</title><style>${PDF_CSS}</style></head><body>${html}<script>window.onload=()=>window.print();<\/script></body></html>`);
  win.document.close();
}

const escHtml = t => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmtQuando = v => { const s = String(v || ""); if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return fmt(s); const d = new Date(s); return isNaN(d) ? s : d.toLocaleString("pt-BR"); };

// Baixa a foto com a sessão (o arquivo só sai para quem está logado) e devolve um
// data: URI reduzido — a janela de impressão não carrega o endereço protegido, e
// foto de celular em tamanho original deixaria o PDF pesado. Falhou → null.
async function imagemEmbutida(url, lado = 1400) {
  try {
    const token = getToken();
    const resp = await fetch(url, { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!resp.ok) return null;
    const obj = URL.createObjectURL(await resp.blob());
    try {
      const img = await new Promise((ok, erro) => { const i = new Image(); i.onload = () => ok(i); i.onerror = erro; i.src = obj; });
      const escala = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.naturalWidth * escala));
      c.height = Math.max(1, Math.round(img.naturalHeight * escala));
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", 0.85);
    } finally { URL.revokeObjectURL(obj); }
  } catch { return null; }
}

// Estilo do anexo fotográfico — o mesmo no PDF da RNC e no do desvio.
const CSS_ANEXO_FOTO = `
  .fotos{display:grid;grid-template-columns:1fr 1fr;gap:10px;}
  .foto{border:1px solid #e0e0e0;border-radius:6px;padding:6px;page-break-inside:avoid;break-inside:avoid;}
  .foto img{display:block;width:100%;height:68mm;object-fit:contain;background:#f4f5f4;border-radius:4px;}
  .foto-falha{height:68mm;display:flex;align-items:center;justify-content:center;text-align:center;background:#f4f5f4;color:#999;font-size:11px;border-radius:4px;padding:10px;}
  .foto-leg{font-size:10px;color:#333;margin-top:5px;line-height:1.4;word-break:break-word;}
  .foto-leg span{color:#888;}
  /* Na impressão o anexo começa em página nova; na tela (folha contínua) ganha
     espaço e um corte visível para não colar nas assinaturas. */
  @media screen{.anexo-foto{margin-top:44px;padding-top:26px;border-top:2px dashed #c8d3ca;}}
  @media print{.anexo-foto{margin-top:0;padding-top:0;border-top:0;}}
`;

// Última parte do PDF da RNC: as fotos numeradas, agrupadas pela etapa de origem.
function anexoFotograficoHTML(figuras, srcs, { de = "à RNC" } = {}) {
  if (!figuras.length) return "";
  return `
  <div class="section anexo-foto" style="page-break-before:always;break-before:page;">
    <div class="section-title">📷 Anexo fotográfico</div>
    <div style="font-size:11px;color:#666;margin-bottom:6px;">${figuras.length} foto(s) anexada(s) ${de}, numeradas na ordem das etapas. No relatório, cada anexo indica a figura correspondente.</div>
    ${gruposPorEtapa(figuras).map(g => `
      <div class="field-label" style="margin:12px 0 6px;">${escHtml(g.etapa)}</div>
      <div class="fotos">
        ${g.figuras.map(f => `
          <div class="foto">
            ${srcs[f.n] ? `<img src="${srcs[f.n]}" alt="Figura ${f.n}"/>` : `<div class="foto-falha">Imagem indisponível — abra o anexo no sistema</div>`}
            <div class="foto-leg"><strong>Figura ${f.n}</strong> · ${escHtml(f.anexo.name || "foto")}${f.por || f.data ? `<br/><span>${escHtml(f.por || "")}${f.por && f.data ? " · " : ""}${f.data ? escHtml(fmtQuando(f.data)) : ""}</span>` : ""}</div>
          </div>`).join("")}
      </div>`).join("")}
  </div>`;
}

// Envolve o miolo (`corpo`) no "rosto" padrão: faixa verde no topo (logo Herbamed +
// título + número/meta) e faixa fina no rodapé. Fonte única do cabeçalho/rodapé dos
// PDFs client-side — cada módulo só produz as seções do miolo.
export function buildPDFShell({ titulo, subtitulo = "Sistema de Gestão da Qualidade", numero = "", meta = "", corpo = "", rodapeEsq = "Herbamed® · Sistema de Gestão da Qualidade" }) {
  const logoUrl = `${window.location.origin}/logo-herbamed.png`;
  const metaLinha = [numero, meta].filter(Boolean).join(" · ");
  return `
<div class="page">
  <div class="pdf-band">
    <div class="pdf-band-left">
      <img class="pdf-band-logo" src="${logoUrl}" alt="Herbamed"/>
      <div class="pdf-band-sub">${subtitulo}</div>
    </div>
    <div class="pdf-band-right">
      <div class="pdf-band-title">${titulo}</div>
      ${metaLinha ? `<div class="pdf-band-meta">${metaLinha}</div>` : ""}
    </div>
  </div>
  ${corpo}
  <div class="pdf-foot">
    <span>${rodapeEsq}</span>
    <span>${numero ? numero + " · " : ""}Gerado em ${new Date().toLocaleString("pt-BR")}</span>
  </div>
</div>`;
}

export function AssinaturaModal({ user, onConfirm, onClose, titulo, contexto = "", papel = "", docId = null }) {
  const T = useTheme(); const s = useS();
  const [senha, setSenha] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const cargo = user.cargo || "Cargo nao informado";
  const registroProfissional = user.crf || "";
  const papelAssinatura = papel || "Assinante";

  const confirmar = async () => {
    if (!senha.trim()) { setErr("Digite sua senha para assinar."); return; }
    setLoading(true); setErr("");
    try {
      const assinatura = await createElectronicSignature({ password: senha, contexto, papel: papelAssinatura, docId });
      onConfirm(assinatura);
    } catch (e) {
      // 401 é senha errada; qualquer outro erro (rota, segregação) vem explicado pelo servidor.
      setErr(e?.status === 401 || !e?.message ? "Senha incorreta. Tente novamente." : e.message);
    }
    setLoading(false);
  };

  return (
    <div style={{ position:"fixed", inset:0, background:"rgba(0,0,0,.85)", backdropFilter:"blur(8px)", zIndex:2000, display:"flex", alignItems:"center", justifyContent:"center", padding:"1rem" }}>
      <div style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:18, padding:"1.75rem", maxWidth:420, width:"100%", boxShadow:"0 32px 80px #000a" }}>
        <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:"1.5rem" }}>
          <div style={{ width:44, height:44, borderRadius:12, background:T.accentDim, border:`1px solid ${T.accent}33`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:22 }}>📝</div>
          <div>
            <div style={{ fontSize:15, fontWeight:700, color:T.text }}>Assinatura Eletrônica</div>
            <div style={{ fontSize:11, color:T.text2, marginTop:2 }}>{titulo}</div>
          </div>
        </div>

        <div style={{ background:T.surf, border:`1px solid ${T.border}`, borderRadius:10, padding:"12px 14px", marginBottom:"1rem" }}>
          <div style={{ fontSize:11, color:T.text3, marginBottom:6, textTransform:"uppercase", letterSpacing:".06em", fontWeight:600 }}>Será registrado no documento:</div>
          <div style={{ fontSize:13, color:T.text, fontWeight:600 }}>{user.name}</div>
          <div style={{ fontSize:12, color:T.text2 }}>{cargo}</div>
          {registroProfissional && <div style={{ fontSize:11, color:T.text3, marginTop:2 }}>Registro profissional: {registroProfissional}</div>}
          <div style={{ fontSize:11, color:T.text3, marginTop:2 }}>Significado da assinatura: {papelAssinatura}</div>
          <div style={{ fontSize:11, color:T.text3, marginTop:4 }}>
            {new Date().toLocaleDateString("pt-BR")} às {new Date().toLocaleTimeString("pt-BR", { hour:"2-digit", minute:"2-digit" })}
          </div>
        </div>

        <F lbl="Dados cadastrais usados na assinatura" ch={<div style={{ background:T.surf, border:`1px solid ${T.border}`, borderRadius:8, padding:"9px 10px", fontSize:12, color:T.text2 }}>{user.name} · {cargo}{registroProfissional ? ` · ${registroProfissional}` : ""}</div>} />
        <F lbl="Confirme sua senha *" ch={<Inp type="password" value={senha} onChange={e=>setSenha(e.target.value)} placeholder="••••••••" onKeyDown={e=>e.key==="Enter"&&confirmar()} />} />

        {err && <div style={{ background:"#ff4f6a18", border:"1px solid #ff4f6a33", borderRadius:8, padding:"8px 12px", fontSize:12, color:"#ff4f6a", marginBottom:12 }}>{err}</div>}

        <div style={{ display:"flex", gap:8, justifyContent:"flex-end", marginTop:"1rem" }}>
          <button style={s.btn} onClick={onClose}>Cancelar</button>
          <button style={{ ...s.btnA, opacity:loading?.6:1, minWidth:140, display:"flex", alignItems:"center", justifyContent:"center", gap:6 }} onClick={confirmar} disabled={loading}>
            {loading ? <><span style={{ animation:"spin 1s linear infinite", display:"inline-block" }}>⟳</span> Verificando...</> : "Assinar documento"}
          </button>
        </div>
      </div>
    </div>
  );
}

// As fotos precisam ser baixadas antes de escrever o PDF, mas a janela tem de abrir
// dentro do clique (senão o navegador bloqueia): abre já com um aviso e escreve depois.
export function exportRNCPDF(rnc, assinatura = null) {
  const figuras = figurasDaRnc(rnc);
  if (!figuras.length) { const { title, html } = montarRNCPDF(rnc, assinatura, figuras, {}); openPDFWindow(title, html); return; }
  const win = window.open("", "_blank");
  if (!win) return;
  win.document.write(`<p style="font-family:'Segoe UI',Arial,sans-serif;padding:24px;color:#333">Preparando o PDF da RNC ${escHtml(rnc.num || "")} com ${figuras.length} foto(s)…</p>`);
  Promise.all(figuras.map(f => imagemEmbutida(f.anexo.url))).then(lista => {
    const srcs = Object.fromEntries(figuras.map((f, i) => [f.n, lista[i]]));
    const { title, html } = montarRNCPDF(rnc, assinatura, figuras, srcs);
    escreverPDFNaJanela(win, title, html);
  });
}

function montarRNCPDF(rnc, assinatura, figuras, srcs) {
  // A assinatura principal do PDF é SEMPRE a do elaborador gravada na RNC (assinaturaElaborador),
  // nunca a de quem está exportando/imprimindo. O param `assinatura` fica só como fallback legado.
  const assElab = rnc.assinaturaElaborador || assinatura;
  // Progresso = as etapas da ficha (externa 4, interna 5; reuniões internas são opcionais).
  const etapasPdf = etapasDaRnc(rnc).filter(e => e.id !== "reunioes");
  const feitaPdf = e => e.estado === "concluida" || e.estado === "dispensada";
  const externa = rncExterna(rnc);
  const quandoPdf = iso => { try { return iso ? new Date(iso).toLocaleString("pt-BR") : ""; } catch { return iso; } };
  const anexosPdf = l => (l || []).length ? ` · anexos: ${nomesComFigura(l, figuras)}` : "";
  const respostaPdf = (rf, titulo) => {
    const pl = rf?.planoAcao || {};
    const linhas = [["O quê", pl.oQue], ["Por quê", pl.porQue], ["Como", pl.como], ["Quem", pl.quem], ["Onde", pl.onde], ["Quando", pl.quando], ["Quanto", pl.quanto]].filter(([, v]) => v);
    return `<div style="margin-bottom:10px;"><div class="field-label">${titulo} · ${quandoPdf(rf.respondidoEm)}</div>
      ${(rf.porques || []).filter(x => x && x.trim()).map((w, i) => `<div class="step"><div class="step-num">${i + 1}</div><div class="step-text">${w}</div></div>`).join("")}
      ${rf.causaRaiz ? `<div class="causa-box">🎯 Causa Raiz (fornecedor): ${rf.causaRaiz}</div>` : ""}
      ${linhas.map(([k, v]) => `<div style="font-size:11px;"><strong>${k}:</strong> ${v}</div>`).join("")}
      ${rf.observacoes ? `<div style="font-size:11px;margin-top:4px;"><strong>Observações:</strong> ${rf.observacoes}</div>` : ""}</div>`;
  };
  const corpo = `
<style>
  .badge{display:inline-block;padding:3px 10px;border-radius:20px;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;}
  .badge-aberta{background:#ff4f6a18;color:#cc2244;border:1px solid #ff4f6a40;}
  .badge-eficaz{background:#22c97a18;color:#1a7a3c;border:1px solid #22c97a40;}
  .badge-andamento{background:#ffd16618;color:#8a6000;border:1px solid #ffd16640;}
  .badge-pendente{background:#4f9eff18;color:#1a4a8a;border:1px solid #4f9eff40;}
  .badge-ineficaz{background:#ff4f6a18;color:#cc2244;border:1px solid #ff4f6a40;}
  .sev-critica{background:#ff4f6a18;color:#cc2244;border:1px solid #ff4f6a40;}
  .sev-maior{background:#ff8c4218;color:#7a3c00;border:1px solid #ff8c4240;}
  .sev-menor{background:#a78bfa18;color:#4a2a8a;border:1px solid #a78bfa40;}
  .section-title{font-size:10px;font-weight:700;color:#666;text-transform:uppercase;letter-spacing:.1em;margin-bottom:10px;padding-bottom:5px;border-bottom:1px solid #e0e0e0;display:flex;align-items:center;gap:6px;}
  .section-title::before{content:'';display:inline-block;width:3px;height:12px;background:#1a4a2e;border-radius:2px;}
  .field-label{font-size:9px;font-weight:700;color:#888;text-transform:uppercase;letter-spacing:.06em;margin-bottom:3px;}
  .field-value{font-size:12px;color:#1a1a1a;font-weight:500;}
  /* pre-wrap: descrição e contenção são campos append-only (onda 11) — os acréscimos
     carimbados são separados por linha em branco e precisam sair separados no papel. */
  .desc-box{background:#f0f9f0;border:1px solid #c8e6c9;border-radius:8px;padding:12px;font-size:13px;line-height:1.7;color:#1a1a1a;white-space:pre-wrap;}
  .contencao-box{background:#fff8f0;border:1px solid #ffe0b2;border-radius:8px;padding:12px;font-size:13px;line-height:1.7;white-space:pre-wrap;}
  .causa-box{background:#e8f5e9;border:2px solid #1a4a2e;border-radius:8px;padding:12px;font-size:13px;font-weight:600;color:#1a4a1a;}
  .step{display:flex;align-items:center;gap:8px;margin-bottom:8px;}
  .step-num{width:24px;height:24px;border-radius:50%;background:#1a4a2e;color:#fff;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;flex-shrink:0;}
  .step-text{font-size:12px;color:#333;}
  .hist-item{padding:8px 10px;border-left:3px solid #1a4a2e;background:#f8f9fa;margin-bottom:6px;border-radius:0 6px 6px 0;}
  .hist-date{font-size:10px;color:#888;margin-bottom:2px;}
  .hist-acao{font-size:12px;color:#1a1a1a;}
  .progress-bar{display:flex;gap:4px;margin-top:8px;}
  .progress-step{flex:1;height:6px;border-radius:3px;}
  .w2h-item{background:#f8f9fa;border:1px solid #e8e8e8;border-radius:6px;padding:10px;margin-bottom:8px;}
  .w2h-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:6px;}
${CSS_ANEXO_FOTO}
</style>

  <!-- STATUS -->
  <div class="section" style="display:flex;gap:8px;align-items:center;">
    <span class="badge badge-${rnc.status==="Eficaz"?"eficaz":rnc.status==="Em andamento"?"andamento":rnc.status==="Pendente verificação"?"pendente":rnc.status==="Ineficaz"?"ineficaz":"aberta"}">${rnc.status}</span>
    <span class="badge sev-${rnc.sev==="Crítica"?"critica":rnc.sev==="Maior"?"maior":"menor"}">${rnc.sev}</span>
  </div>

  <!-- PROGRESSO -->
  <div class="section">
    <div class="section-title">Progresso da RNC</div>
    <div class="progress-bar">
      ${etapasPdf.map(e=>`<div class="progress-step" style="background:${feitaPdf(e)?"#1a7a3c":"#e0e0e0"};"></div>`).join("")}
    </div>
    <div style="display:flex;gap:4px;margin-top:4px;">
      ${etapasPdf.map(e=>`<div style="flex:1;font-size:9px;color:${feitaPdf(e)?"#1a7a3c":"#aaa"};text-align:center;font-weight:${feitaPdf(e)?700:400};">${e.label}</div>`).join("")}
    </div>
  </div>

  <!-- IDENTIFICAÇÃO -->
  <div class="section">
    <div class="section-title">Identificação</div>
    <div class="grid3">
      <div class="field"><div class="field-label">Tipo</div><div class="field-value">${rnc.tipo||"—"}</div></div>
      <div class="field"><div class="field-label">Setor</div><div class="field-value">${rnc.setor||"—"}</div></div>
      <div class="field"><div class="field-label">Detectado por</div><div class="field-value">${rnc.detector||"—"}</div></div>
    </div>
    ${rnc.origemDesvioNum?`<div class="field" style="margin-top:8px;"><div class="field-label">Origem</div><div class="field-value">Convertida do desvio ${rnc.origemDesvioNum}</div></div>`:""}
    ${rnc.origemRncNum?`<div class="field" style="margin-top:8px;"><div class="field-label">Reincidência</div><div class="field-value">Aberta a partir da RNC ${rnc.origemRncNum}, encerrada como Ineficaz</div></div>`:""}
    ${rnc.rncSucessora?.num?`<div class="field" style="margin-top:8px;"><div class="field-label">Tratamento seguiu em</div><div class="field-value">RNC ${rnc.rncSucessora.num} (aberta em ${fmt(rnc.rncSucessora.em)} por ${rnc.rncSucessora.por})</div></div>`:""}
    <div class="grid3" style="margin-top:8px;">
      <div class="field"><div class="field-label">Produto / Material</div><div class="field-value">${escHtml(rnc.produto||"—")}${rnc.produtoReferencia?`<br/><span style="font-size:10px;color:#555;">Código interno: ${escHtml(rnc.produtoReferencia)}</span>`:""}</div></div>
      <div class="field"><div class="field-label">Fornecedor</div><div class="field-value">${rnc.fornecedor||"—"}</div></div>
      <div class="field"><div class="field-label">Nº do Lote</div><div class="field-value">${rnc.lote||"—"}</div></div>
    </div>
    <div class="grid3" style="margin-top:8px;">
      <div class="field"><div class="field-label">Nº da Nota Fiscal</div><div class="field-value">${rnc.nf||"—"}</div></div>
      <div class="field"><div class="field-label">Qtd. Afetada</div><div class="field-value">${rnc.qtd||"—"}</div></div>
      <div class="field"><div class="field-label">Referência Normativa</div><div class="field-value">${rnc.ref||"—"}</div></div>
    </div>
    ${rnc.ordemCompra ? `<div class="grid3" style="margin-top:8px;"><div class="field"><div class="field-label">Nº da Ordem de Compra</div><div class="field-value">${escHtml(rnc.ordemCompra)}</div></div></div>` : ""}
    <div class="grid3" style="margin-top:8px;">
      <div class="field"><div class="field-label">Responsável pela Análise</div><div class="field-value">${rnc.resp||"—"}</div></div>
      <div class="field"><div class="field-label">Origem da causa</div><div class="field-value">${ROTULO_TIPO_RNC[tipoRnc(rnc)]}${externa?" (fornecedor)":""}</div></div>
    </div>
  </div>

  <!-- DESCRIÇÃO -->
  <div class="section">
    <div class="section-title">Descrição da Não Conformidade</div>
    <div class="desc-box">${rnc.desc||"—"}</div>
    ${rnc.evidencia?`<div style="margin-top:8px;font-size:11px;color:#666;"><strong>Evidências:</strong> ${rnc.evidencia}</div>`:""}
    ${(rnc.anexos||[]).length?`<div style="margin-top:6px;font-size:11px;color:#666;"><strong>Anexos:</strong> ${nomesComFigura(rnc.anexos, figuras)}</div>`:""}
  </div>

  <!-- CONTENÇÃO -->
  ${rnc.contencao?`
  <div class="section">
    <div class="section-title">⚡ Ação de Contenção</div>
    <div class="contencao-box">${rnc.contencao}</div>
    <div style="margin-top:6px;font-size:11px;color:#666;">
      Responsável: <strong>${rnc.respCont||"—"}</strong> &nbsp;|&nbsp; Data: <strong>${fmt(rnc.dataContencao)}</strong>
    </div>
  </div>`:""}

  <!-- DISPOSIÇÃO DO MATERIAL -->
  ${rnc.disposicao?.decisao?(()=>{
    return `
  <div class="section">
    <div class="section-title">📦 Disposição do material</div>
    <div class="contencao-box">
      <div style="font-size:13px;font-weight:bold;">${rotuloDisposicao(rnc.disposicao)}</div>
      ${rnc.disposicao.justificativa?`<div style="margin-top:4px;">${rnc.disposicao.justificativa}</div>`:""}
      <div style="margin-top:6px;font-size:11px;color:#666;">Por: <strong>${rnc.disposicao.por||"—"}</strong> &nbsp;|&nbsp; Data: <strong>${fmt(rnc.disposicao.data)}</strong></div>
      ${rnc.disposicao.assinaturaRT?`<div style="margin-top:4px;font-size:11px;color:#2ab84a;">✔ Liberação assinada pelo RT: ${rnc.disposicao.assinaturaRT.nome} — ${rnc.disposicao.assinaturaRT.timestamp?new Date(rnc.disposicao.assinaturaRT.timestamp).toLocaleString("pt-BR"):rnc.disposicao.assinaturaRT.dataHora}</div>`:""}
    </div>
  </div>`;})():""}

  <!-- PRAZOS -->
  <div class="section">
    <div class="section-title">Prazos</div>
    ${externa?`<div class="grid3"><div class="field"><div class="field-label">Resposta do fornecedor</div><div class="field-value">${fmt(rnc.prazoRespostaFornecedor)}</div></div></div>`:`<div class="grid3">
      <div class="field"><div class="field-label">Análise de Causa</div><div class="field-value">${fmt(rnc.prazoCausa)}</div></div>
      <div class="field"><div class="field-label">Ação Corretiva</div><div class="field-value" style="color:${past(rnc.prazoAC)&&rnc.status!=="Eficaz"&&rnc.status!=="Encerrada"?"#cc2244":"inherit"}">${fmt(rnc.prazoAC)}${past(rnc.prazoAC)&&rnc.status!=="Eficaz"&&rnc.status!=="Encerrada"?" ⚠":""}  </div></div>
      <div class="field"><div class="field-label">Verificação Eficácia</div><div class="field-value">${fmt(rnc.prazoEfic)}</div></div>
    </div>`}
  </div>

  <!-- INVESTIGAÇÃO -->
  ${(rnc.investigacao||[]).length>0?`
  <div class="section">
    <div class="section-title">🔬 Investigação</div>
    ${rnc.investigacao.map((reg,i)=>`
      <div class="step">
        <div class="step-num">${i+1}</div>
        <div class="step-text" style="white-space:pre-wrap">${reg.texto}<div style="font-size:10px;color:#6b7280;margin-top:2px">${reg.por||""} · ${reg.em?new Date(reg.em).toLocaleString("pt-BR"):""}${anexosPdf(reg.anexos)}</div></div>
      </div>`).join("")}
  </div>`:""}

  <!-- RNC EXTERNA: resposta, avaliação e verificação no recebimento -->
  ${externa?`
  <div class="section">
    <div class="section-title">🚚 Resposta do fornecedor</div>
    ${rnc.respostaFornecedor?respostaPdf(rnc.respostaFornecedor,"Pelo link público"):""}
    ${(rnc.respostasPlanilha||[]).map(pl=>`<div style="font-size:11px;margin-bottom:4px;">Planilha anexada em ${quandoPdf(pl.em)} por ${pl.por||"—"}${anexosPdf(pl.anexos)}</div>`).join("")}
    ${(rnc.respostasFornecedorAnteriores||[]).length?`<div style="font-size:10px;color:#6b7280;margin-top:4px;">${rnc.respostasFornecedorAnteriores.length} resposta(s) anterior(es) substituída(s) após pedido de complemento.</div>`:""}
    ${(rnc.complementosFornecedor||[]).map(c=>`<div style="font-size:11px;margin-top:4px;"><strong>Complemento pedido</strong> em ${quandoPdf(c.pedidoEm)} por ${c.pedidoPor||"—"}: ${c.motivo}</div>`).join("")}
    ${!rnc.respostaFornecedor&&!(rnc.respostasPlanilha||[]).length?`<div style="font-size:12px;color:#888;">Aguardando a resposta do fornecedor.</div>`:""}
  </div>
  <div class="section">
    <div class="section-title">🧐 Avaliação e verificação no recebimento</div>
    <div class="grid2">
      <div class="field"><div class="field-label">Avaliação da resposta</div><div class="field-value">${rnc.avaliacaoFornecedor?.resultado==="aceita"?`Aceita por ${rnc.avaliacaoFornecedor.por} em ${quandoPdf(rnc.avaliacaoFornecedor.em)}${rnc.avaliacaoFornecedor.obs?` — ${rnc.avaliacaoFornecedor.obs}`:""}`:"—"}</div></div>
      <div class="field"><div class="field-label">Recebimento seguinte</div><div class="field-value">${rnc.verificacaoRecebimento?`${rnc.verificacaoRecebimento.resultado} em ${fmt(rnc.verificacaoRecebimento.data)}${rnc.verificacaoRecebimento.lote?` · lote ${rnc.verificacaoRecebimento.lote}`:""}`:"—"}</div></div>
    </div>
    ${rnc.verificacaoRecebimento?.obs?`<div style="font-size:12px;margin-top:6px;">${rnc.verificacaoRecebimento.obs}</div>`:""}
    ${(rnc.verificacaoRecebimento?.anexos||[]).length?`<div style="font-size:11px;margin-top:6px;color:#666;"><strong>Anexos:</strong> ${nomesComFigura(rnc.verificacaoRecebimento.anexos, figuras)}</div>`:""}
  </div>`:""}

  <!-- REUNIÕES INTERNAS -->
  ${(rnc.reunioesInternas||[]).length>0?`
  <div class="section">
    <div class="section-title">👥 Reuniões internas</div>
    ${rnc.reunioesInternas.map((m,i)=>`
      <div class="step">
        <div class="step-num">${i+1}</div>
        <div class="step-text" style="white-space:pre-wrap"><strong>${fmt(m.data)}${m.local?` · ${m.local}`:""}</strong> — Participantes: ${m.participantes}<br/>${m.decidido}<div style="font-size:10px;color:#6b7280;margin-top:2px">${m.por||""}${anexosPdf(m.anexos)}</div></div>
      </div>`).join("")}
  </div>`:""}

  <!-- ISHIKAWA / 5 PORQUÊS -->
  ${rnc.ishikawa?.root||temCausasIshikawa(rnc.ishikawa)?`
  <div class="section">
    <div class="section-title">🐟 Análise de Causa — Ishikawa / 5 Porquês</div>
    ${temCausasIshikawa(rnc.ishikawa)?(()=>{
      const ishiPdf = { ...rnc.ishikawa, efeito: rnc.ishikawa.efeito || (rnc.desc || "").split("\n")[0].substring(0, 120) };
      const mede = medidaCanvas("Arial, Helvetica, sans-serif");
      const fora = causasForaDoDesenho(ishiPdf, mede);
      return `<div style="margin-bottom:10px;page-break-inside:avoid">${espinhaSvg(ishiPdf, CORES_PDF, mede)}</div>
      ${fora.length?`<div style="margin-bottom:10px;font-size:11px;page-break-inside:avoid;">
        <div class="field-label">Causas completas das categorias que não cabem no desenho</div>
        ${fora.map(g=>`<div style="margin-top:4px;"><strong>${escHtml(g.categoria)} (${g.causas.length}):</strong> ${g.causas.map(escHtml).join("; ")}</div>`).join("")}
      </div>`:""}`;
    })():""}
    ${rnc.ishikawa.whyCausa?`<div style="font-size:11px;color:#6b7280;margin-bottom:6px">Causa aprofundada nos 5 Porquês: <strong>${rnc.ishikawa.whyCausa}</strong></div>`:""}
    ${rnc.ishikawa.whys?.filter(w=>w).length>0?`
    <div style="margin-bottom:10px;">
      ${rnc.ishikawa.whys.filter(w=>w).map((w,i)=>`
        <div class="step">
          <div class="step-num">${i+1}</div>
          <div class="step-text">${w}</div>
        </div>`).join("")}
    </div>`:""}
    ${rnc.ishikawa.root?`<div class="causa-box">🎯 Causa Raiz: ${rnc.ishikawa.root}</div>`:""}
  </div>`:""}

  <!-- 5W2H -->
  ${rnc.w2h?.length>0?`
  <div class="section">
    <div class="section-title">📌 Plano de Ação 5W2H</div>
    ${rnc.w2h.map((a,i)=>`
      <div class="w2h-item">
        <div style="font-size:12px;font-weight:700;color:#1a7a3c;margin-bottom:6px;">Ação #${i+1}${a.tipo?` <span style="font-size:9px;font-weight:700;padding:1px 7px;border-radius:20px;border:1px solid ${a.tipo==="Preventiva"?"#1a4a8a55":"#1a7a3c55"};color:${a.tipo==="Preventiva"?"#1a4a8a":"#1a7a3c"};vertical-align:middle;">${escHtml(a.tipo)}</span>`:""}: ${a.what||"—"}</div>
        <div class="w2h-grid">
          <div><span style="font-size:9px;color:#888;font-weight:700;">POR QUÊ</span><br/><span style="font-size:11px;">${a.why||"—"}</span></div>
          <div><span style="font-size:9px;color:#888;font-weight:700;">QUEM</span><br/><span style="font-size:11px;">${a.who||"—"}</span></div>
          <div><span style="font-size:9px;color:#888;font-weight:700;">ONDE</span><br/><span style="font-size:11px;">${a.where||"—"}</span></div>
          <div><span style="font-size:9px;color:#888;font-weight:700;">QUANDO</span><br/><span style="font-size:11px;">${fmt(a.when)}</span></div>
          <div style="grid-column:span 2;"><span style="font-size:9px;color:#888;font-weight:700;">COMO</span><br/><span style="font-size:11px;">${a.how||"—"}</span></div>
          ${String(a.howMuch||"").trim()?`<div style="grid-column:span 2;"><span style="font-size:9px;color:#888;font-weight:700;">QUANTO (CUSTO/ESFORÇO)</span><br/><span style="font-size:11px;">${escHtml(a.howMuch)}</span></div>`:""}
        </div>
        ${typeof a.evidencia==="string"&&a.evidencia.trim()?`<div style="margin-top:6px;font-size:10px;color:#666;white-space:pre-wrap;"><strong>Execução registrada:</strong> ${escHtml(a.evidencia)}</div>`:""}
        ${Array.isArray(a.evidencias)&&a.evidencias.length?`<div style="margin-top:6px;font-size:10px;color:#666;"><strong>Evidências:</strong> ${nomesComFigura(a.evidencias, figuras)}</div>`:""}
        <div style="margin-top:6px;"><span style="font-size:10px;font-weight:700;padding:2px 8px;border-radius:20px;background:${a.status==="Concluída"?"#22c97a18":a.status==="Em andamento"?"#ffd16618":"#f0f0f0"};color:${a.status==="Concluída"?"#1a7a3c":a.status==="Em andamento"?"#8a6000":"#666"};">${a.status||"Pendente"}</span></div>
      </div>`).join("")}
  </div>`:""}

  <!-- EFICÁCIA -->
  ${rnc.eficacia?.resultado?`
  <div class="section">
    <div class="section-title">✅ Verificação de Eficácia</div>
    <div class="grid2">
      <div class="field"><div class="field-label">Resultado</div><div class="field-value" style="color:${rnc.eficacia.resultado==="Eficaz"?"#1a7a3c":"#cc2244"};font-weight:700;">${rnc.eficacia.resultado}</div></div>
      <div class="field"><div class="field-label">Data da Verificação</div><div class="field-value">${fmt(rnc.eficacia.data)}</div></div>
    </div>
    ${String(rnc.eficacia.resp||"").trim()?`<div style="margin-top:8px;font-size:12px;color:#333;"><strong>Responsável pela verificação:</strong> ${escHtml(rnc.eficacia.resp)}</div>`:""}
    ${rnc.eficacia.criterio?`<div style="margin-top:8px;font-size:12px;color:#333;"><strong>Critério:</strong> ${rnc.eficacia.criterio}</div>`:""}
    ${String(rnc.eficacia.evidencias||"").trim()?`<div style="margin-top:6px;font-size:12px;color:#333;white-space:pre-wrap;"><strong>Evidências coletadas:</strong> ${escHtml(rnc.eficacia.evidencias)}</div>`:""}
    ${rnc.eficacia.obs?`<div style="margin-top:6px;font-size:12px;color:#333;"><strong>Lições aprendidas:</strong> ${rnc.eficacia.obs}</div>`:""}
    ${!rnc.verificacaoRecebimento&&(rnc.eficacia.anexos||[]).length?`<div style="margin-top:6px;font-size:11px;color:#666;"><strong>Anexos:</strong> ${nomesComFigura(rnc.eficacia.anexos, figuras)}</div>`:""}
  </div>`:""}

  <!-- ASSINATURA -->
  <div style="display:flex;gap:40px;margin-top:24px;padding-top:12px;border-top:1px solid #ccc;">
    <div style="flex:1;text-align:center;">
      ${assElab ? `
        <div style="border-top:1px solid #333;padding-top:6px;font-size:11px;text-align:left;">
          <strong>${assElab.nome}</strong><br/>
          ${assElab.cargo?`${assElab.cargo}<br/>`:""}
          ${(assElab.registroProfissional||assElab.crf||assElab.registro)?`<span style="color:#777;font-size:10px;">Registro profissional: ${assElab.registroProfissional||assElab.crf||assElab.registro}</span><br/>`:""}
          <span style="color:#666;font-size:10px;">✔ Assinado eletronicamente (Elaborador) em ${assElab.data} às ${assElab.hora}</span><br/>
          <span style="color:#999;font-size:9px;font-family:monospace;">Cód. verificação: ${sigCodigo(assElab, `RNC|${rnc.num||rnc.id||""}`)}</span>
          ${assElab.hash?`<br/><span style="color:#aaa;font-size:8px;font-family:monospace;">Hash: ${String(assElab.hash).slice(0,24)}...</span>`:""}
        </div>
      ` : `<div style="border-top:1px dashed #bbb;padding-top:6px;margin-top:56px;font-size:11px;color:#b8860b;">⏳ Assinatura do elaborador pendente<br/><span style="font-size:9px;color:#999;">Elaborador${rnc.criadoPor?`: ${rnc.criadoPor}`:""}</span></div>`}
    </div>
    <div style="flex:1;text-align:center;">
      <div style="border-top:1px solid #333;padding-top:6px;margin-top:56px;font-size:11px;">
        ______________________<br/>Gerente de Qualidade
      </div>
    </div>
  </div>

  <!-- ASSINATURA RT -->
  ${rnc.assinaturaRT ? `
  <div style="margin-top:16px;padding:12px 16px;border:1px solid #2ab84a33;border-radius:8px;background:#f6fff8;display:flex;align-items:center;gap:16px;">
    <div style="flex:1;">
      <div style="font-size:10px;color:#2ab84a;font-weight:bold;text-transform:uppercase;margin-bottom:4px;">✅ Aprovado pelo Responsável Técnico</div>
      <div style="font-size:12px;font-weight:bold;">${rnc.assinaturaRT.nome}</div>
      ${rnc.assinaturaRT.cargo?`<div style="font-size:10px;color:#777;">${rnc.assinaturaRT.cargo}</div>`:""}
      ${(rnc.assinaturaRT.registroProfissional||rnc.assinaturaRT.crf)?`<div style="font-size:10px;color:#777;">Registro profissional: ${rnc.assinaturaRT.registroProfissional||rnc.assinaturaRT.crf}</div>`:""}
      <div style="font-size:11px;color:#666;">✔ Assinado eletronicamente em ${rnc.assinaturaRT.timestamp?new Date(rnc.assinaturaRT.timestamp).toLocaleString("pt-BR"):rnc.assinaturaRT.dataHora}</div>
      <div style="font-size:9px;color:#999;font-family:monospace;margin-top:2px;">Cód. verificação: ${sigCodigo(rnc.assinaturaRT, `RNC|${rnc.num||rnc.id||""}`)}</div>
    </div>
  </div>` : ""}

  <!-- ANEXO FOTOGRÁFICO -->
  ${anexoFotograficoHTML(figuras, srcs)}
`;
  return { title: `RNC ${rnc.num} — Herbamed®`, html: buildPDFShell({
    titulo: "Registro de Não Conformidade",
    numero: rnc.num,
    meta: `Aberta em ${fmt(rnc.data)} por ${rnc.detector||"—"} · ${rnc.sev}`,
    rodapeEsq: 'Herbamed® · SGQ · RNC · Confidencial',
    corpo,
  }) };
}

export function exportFMEAPDF(items) {
  const rpnColor = (r) => r>=100?"#cc2244":r>=50?"#8a4000":r>=25?"#8a6000":"#1a7a3c";
  const rpnLabel = (r) => r>=100?"CRÍTICO":r>=50?"ALTO":r>=25?"MÉDIO":"BAIXO";
  const sorted = [...items].sort((a,b)=>(b.S*b.O*b.D)-(a.S*a.O*a.D));
  openPDFWindow("FMEA — Herbamed®", buildPDFShell({
    titulo: "FMEA — Análise de Modo e Efeito de Falha",
    meta: `Gerado em ${new Date().toLocaleDateString("pt-BR")}`,
    rodapeEsq: "Herbamed® · SGQ · FMEA",
    corpo: `
  <div class="section">
    <div class="stitle">Análise de Riscos — ${sorted.length} item(s)</div>
    <table>
      <thead><tr><th>Processo</th><th>Modo de Falha</th><th>Efeito</th><th>Causa</th><th>S</th><th>O</th><th>D</th><th>RPN</th><th>Prioridade</th><th>Ação</th><th>Resp.</th><th>Status</th></tr></thead>
      <tbody>
        ${sorted.map(item=>{
          const rpn=item.S*item.O*item.D;
          return `<tr>
            <td>${item.processo||"—"}</td><td><strong>${item.modoFalha||"—"}</strong></td>
            <td>${item.efeito||"—"}</td><td>${item.causa||"—"}</td>
            <td style="text-align:center;font-weight:700">${item.S}</td>
            <td style="text-align:center;font-weight:700">${item.O}</td>
            <td style="text-align:center;font-weight:700">${item.D}</td>
            <td style="text-align:center;font-weight:800;color:${rpnColor(rpn)}">${rpn}</td>
            <td><span style="font-weight:700;color:${rpnColor(rpn)}">${rpnLabel(rpn)}</span></td>
            <td>${item.acao||"—"}</td><td>${item.resp||"—"}</td><td>${item.status||"—"}</td>
          </tr>`;
        }).join("")}
      </tbody>
    </table>
  </div>
  <div class="section">
    <div class="grid3">
      <div class="field"><div class="flabel">Total de itens</div><div class="fval">${sorted.length}</div></div>
      <div class="field"><div class="flabel">Itens críticos (RPN≥100)</div><div class="fval" style="color:#cc2244">${sorted.filter(x=>x.S*x.O*x.D>=100).length}</div></div>
      <div class="field"><div class="flabel">Itens altos (RPN 50-99)</div><div class="fval" style="color:#8a4000">${sorted.filter(x=>x.S*x.O*x.D>=50&&x.S*x.O*x.D<100).length}</div></div>
    </div>
  </div>`,
  }));
}

export function exportAuditoriaPDF(a) {
  const statusColor = { "Não conformidade":"#cc2244", "Observação":"#8a6000", "Oportunidade de melhoria":"#1a7a3c", "Ponto positivo":"#1a7a3c" };
  openPDFWindow(`${a.titulo} — Herbamed®`, buildPDFShell({
    titulo: a.titulo,
    meta: `Auditoria ${a.tipo} · Planejado em ${fmt(a.dataPlano)}${a.dataPrev?` · Execução ${fmt(a.dataPrev)}`:""}`,
    rodapeEsq: "Herbamed® · SGQ · Auditoria",
    corpo: `
  <div class="section">
    <div class="stitle">Identificação</div>
    <div class="grid2">
      <div class="field"><div class="flabel">Título</div><div class="fval">${a.titulo}</div></div>
      <div class="field"><div class="flabel">Tipo</div><div class="fval">${a.tipo}</div></div>
      <div class="field"><div class="flabel">Área auditada</div><div class="fval">${a.area||"—"}</div></div>
      <div class="field"><div class="flabel">Auditor(es)</div><div class="fval">${a.auditores||"—"}</div></div>
      <div class="field"><div class="flabel">Status</div><div class="fval">${a.status}</div></div>
    </div>
  </div>
  ${a.objetivo?`<div class="section"><div class="stitle">Objetivo</div><div class="box-green">${a.objetivo}</div></div>`:""}
  ${a.escopo?`<div class="section"><div class="stitle">Escopo</div><div class="box-green">${a.escopo}</div></div>`:""}
  ${a.achados?.length>0?`
  <div class="section">
    <div class="stitle">Achados (${a.achados.length})</div>
    <table>
      <thead><tr><th>#</th><th>Tipo</th><th>Descrição</th><th>Referência</th><th>Ação Corretiva</th><th>Responsável</th><th>Prazo</th><th>Status</th></tr></thead>
      <tbody>
        ${a.achados.map((ach,i)=>`<tr>
          <td style="text-align:center">${i+1}</td>
          <td><span style="font-weight:700;color:${statusColor[ach.tipo]||"#333"}">${ach.tipo}</span></td>
          <td>${ach.desc||"—"}</td>
          <td>${ach.ref||"—"}</td>
          <td>${ach.acao||"—"}</td>
          <td>${ach.resp||"—"}</td>
          <td>${fmt(ach.prazo)}</td>
          <td>${ach.status||"—"}</td>
        </tr>`).join("")}
      </tbody>
    </table>
  </div>`:""}
  <div class="sign-row">
    <div class="sign-box"><div class="sign-line">${a.auditores||"Auditor"}<br/>Auditor</div></div>
    <div class="sign-box"><div class="sign-line">______________________<br/>Responsável da Área</div></div>
    <div class="sign-box"><div class="sign-line">______________________<br/>Gerente de Qualidade</div></div>
  </div>`,
  }));
}

// Ata da Reunião de Análise Crítica de RNCs — a evidência de que a direção analisou as
// não conformidades. Cada item traz a RNC, o motivo pelo qual entrou na pauta e a
// deliberação tomada; a deliberação em si já foi gravada no histórico da própria RNC.
export function exportAtaReuniaoPDF(reuniao, { motivoLabel = (m) => m, deliberacaoLabel = (d) => d } = {}) {
  const presentes = (reuniao.participantes || []).filter(p => p.presente);
  const ausentes = (reuniao.participantes || []).filter(p => !p.presente);
  const pauta = reuniao.pauta || [];

  openPDFWindow(`Ata ${reuniao.num} — Herbamed®`, buildPDFShell({
    titulo: "Ata de Reunião de Análise Crítica",
    numero: reuniao.num,
    meta: `Realizada em ${fmt(reuniao.realizadaEm || reuniao.data)} · ${pauta.length} item(ns) de pauta`,
    rodapeEsq: "Herbamed® · SGQ · Análise Crítica de NCs · Confidencial",
    corpo: `
  <div class="section">
    <div class="stitle">Identificação</div>
    <div class="grid3">
      <div class="field"><div class="flabel">Reunião</div><div class="fval">${reuniao.num}</div></div>
      <div class="field"><div class="flabel">Data de realização</div><div class="fval">${fmt(reuniao.realizadaEm || reuniao.data)}</div></div>
      <div class="field"><div class="flabel">Facilitador</div><div class="fval">${reuniao.facilitador || "—"}</div></div>
      <div class="field"><div class="flabel">Período de referência</div><div class="fval">${reuniao.periodoRef?.de ? `${fmt(reuniao.periodoRef.de)} a ${fmt(reuniao.periodoRef.ate)}` : "—"}</div></div>
      <div class="field"><div class="flabel">Presentes</div><div class="fval">${presentes.length} de ${(reuniao.participantes || []).length}</div></div>
      <div class="field"><div class="flabel">Próxima reunião</div><div class="fval">${reuniao.proximaReuniao ? fmt(reuniao.proximaReuniao) : "—"}</div></div>
    </div>
  </div>

  <div class="section">
    <div class="stitle">Participantes</div>
    <table>
      <thead><tr><th>Nome</th><th>Cargo</th><th style="width:90px">Presença</th></tr></thead>
      <tbody>
        ${(reuniao.participantes || []).length === 0 ? `<tr><td colspan="3" style="text-align:center;color:#999">Nenhum participante registrado</td></tr>` :
          (reuniao.participantes || []).map(p => `<tr>
            <td>${p.nome || "—"}</td>
            <td>${p.cargo || "—"}</td>
            <td style="font-weight:700;color:${p.presente ? "#1a7a3c" : "#999"}">${p.presente ? "Presente" : "Ausente"}</td>
          </tr>`).join("")}
      </tbody>
    </table>
    ${ausentes.length > 0 ? `<div style="margin-top:6px;font-size:10px;color:#777;">Ausências registradas: ${ausentes.map(p => p.nome).join(", ")}</div>` : ""}
  </div>

  <div class="section">
    <div class="stitle">Pauta e deliberações (${pauta.length})</div>
    ${pauta.length === 0 ? `<div class="box-orange">Nenhum item levado à pauta.</div>` : pauta.map((it, i) => `
      <div class="w2h-item" style="border:1px solid #e8e8e8;border-radius:7px;padding:10px 12px;margin-bottom:8px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <div style="font-size:12px;font-weight:700;color:#1a4a2e;">Item ${i + 1} — RNC ${it.rncNum || "—"}${it.sev ? ` · ${it.sev}` : ""}</div>
          <div style="font-size:10px;font-weight:700;color:${it.itemStatus === "deliberado" ? "#1a7a3c" : "#8a6000"};">${it.itemStatus === "deliberado" ? "Deliberado" : "Sem deliberação"}</div>
        </div>
        <div style="font-size:10px;color:#777;margin-bottom:6px;">
          Situação na reunião: <strong>${it.situacao || "—"}</strong>
          ${it.motivoEntrada?.length ? ` · Entrou na pauta por: ${it.motivoEntrada.map(motivoLabel).join(", ")}` : ""}
        </div>
        ${it.desc ? `<div style="font-size:11px;color:#333;margin-bottom:6px;">${it.desc}</div>` : ""}
        <div class="box-green">
          <div style="font-size:9px;font-weight:700;color:#888;text-transform:uppercase;letter-spacing:.06em;">Deliberação</div>
          <div style="font-size:12px;font-weight:600;color:#1a4a2e;margin-top:2px;">${it.deliberacao ? deliberacaoLabel(it.deliberacao) : "—"}</div>
          ${it.encaminhamento ? `<div style="font-size:11px;color:#333;margin-top:5px;"><strong>Encaminhamento:</strong> ${it.encaminhamento}</div>` : ""}
          ${it.novoResponsavel ? `<div style="font-size:11px;color:#333;margin-top:3px;"><strong>Responsável:</strong> ${it.novoResponsavel}</div>` : ""}
          ${it.novoPrazo ? `<div style="font-size:11px;color:#333;margin-top:3px;"><strong>Novo prazo:</strong> ${fmt(it.novoPrazo)}</div>` : ""}
        </div>
      </div>`).join("")}
  </div>

  ${reuniao.observacoesGerais ? `<div class="section"><div class="stitle">Observações gerais</div><div class="box-green">${reuniao.observacoesGerais}</div></div>` : ""}

  <div class="section">
    <div class="stitle">Assinatura</div>
    <div style="max-width:320px;">
      ${seloAssHTML(reuniao.ata?.assinatura, "Facilitador da Análise Crítica", "#1a4a2e", `RAC|${reuniao.num || reuniao.id || ""}`)}
    </div>
  </div>`,
  }));
}

// Lista de presença de treinamento presencial — o registro primário que uma inspeção
// BPF pede: o que foi ministrado, por quem, quanto durou e quem esteve presente, com
// a assinatura eletrônica do instrutor atestando a presença.
//
// Sai em dois modos, porque são dois papéis diferentes do mesmo registro:
//
//  • `coleta` — a folha que vai para a sala, emitida com a sessão ainda Planejada.
//    Traz quadradinho de presença e LINHA DE ASSINATURA de próprio punho para cada
//    participante. É o único caminho de assinatura de quem não tem login no sistema
//    (a maioria da fábrica), e por isso é o registro primário do presencial: assina-se
//    no papel, digitaliza-se e anexa-se de volta na sessão.
//
//  • `definitiva` — o comprovante depois de encerrada, com o selo eletrônico do
//    instrutor. Não repete as linhas de assinatura: as manuais vivem no anexo
//    digitalizado, que este PDF referencia para fechar o elo papel ↔ sistema.
// O HTML sai numa função própria para poder ser testado sem abrir janela.
export function buildListaPresencaHTML(sessao, doc = null, { modo = "definitiva" } = {}) {
  const coleta = modo === "coleta";
  const participantes = sessao.participantes || [];
  const conta = contagemSituacoes(sessao);
  const anexos = sessao.anexos || [];

  const corDaSituacao = { [SITUACAO.PRESENTE]: "#1a4a2e", [SITUACAO.AUSENTE]: "#b3261e", [SITUACAO.DISPENSADO]: "#777" };

  // Na folha de coleta, quem foi dispensado não vai para a sala assinar — sai numa
  // relação à parte, com o motivo, para a lista impressa não pedir assinatura de
  // quem não foi convocado.
  const paraAssinar = coleta
    ? participantes.filter(p => situacaoParticipante(p) !== SITUACAO.DISPENSADO)
    : participantes;
  const dispensados = participantes.filter(p => situacaoParticipante(p) === SITUACAO.DISPENSADO);

  const linhaColeta = (p) => `<tr class="no-break">
      <td>${p.userName || "—"}</td>
      <td>${p.cargoNome || "—"}</td>
      <td>${p.setor || "—"}</td>
      <td style="text-align:center"><span class="sig-box"></span></td>
      <td class="sig-cell"></td>
    </tr>`;

  const linhaDefinitiva = (p) => {
    const sit = situacaoParticipante(p);
    const motivo = sit === SITUACAO.DISPENSADO && p.motivoDispensa ? p.motivoDispensa : "";
    return `<tr class="no-break">
      <td>${p.userName || "—"}</td>
      <td>${p.cargoNome || "—"}</td>
      <td>${p.setor || "—"}</td>
      <td style="text-align:center;font-weight:700;color:${corDaSituacao[sit]}">
        ${SITUACAO_LABEL[sit]}${motivo ? `<div style="font-weight:400;font-size:9.5px;color:#777;margin-top:2px;">${motivo}</div>` : ""}
      </td>
    </tr>`;
  };

  const tabela = coleta
    ? `<table>
      <thead><tr><th>Colaborador</th><th>Cargo</th><th>Setor</th><th style="text-align:center;width:60px">Presente</th><th style="width:34%">Assinatura</th></tr></thead>
      <tbody>${paraAssinar.length ? paraAssinar.map(linhaColeta).join("") : `<tr><td colspan="5">Nenhum participante a convocar.</td></tr>`}</tbody>
    </table>`
    : `<table>
      <thead><tr><th>Colaborador</th><th>Cargo</th><th>Setor</th><th style="text-align:center;width:26%">Situação</th></tr></thead>
      <tbody>${participantes.length ? participantes.map(linhaDefinitiva).join("") : `<tr><td colspan="4">Nenhum participante registrado.</td></tr>`}</tbody>
    </table>`;

  const secaoTabela = coleta
    ? `<div class="section">
    <div class="stitle">Participantes convocados (${paraAssinar.length})</div>
    <div style="font-size:10.5px;color:#555;margin-bottom:8px;">
      Marque a presença e recolha a assinatura de próprio punho de cada participante.
    </div>
    ${tabela}
    ${dispensados.length ? `
    <div style="margin-top:12px;">
      <div style="font-size:9.5px;font-weight:700;color:#888;text-transform:uppercase;letter-spacing:.06em;margin-bottom:4px;">
        Não convocados (${dispensados.length}) — não assinam esta lista
      </div>
      <div style="font-size:10.5px;color:#555;">
        ${dispensados.map(p => `${p.userName || "—"}${p.motivoDispensa ? ` (${p.motivoDispensa})` : ""}`).join(" · ")}
      </div>
    </div>` : ""}
  </div>`
    : `<div class="section">
    <div class="stitle">Participantes (${conta.presente} presente(s) · ${conta.ausente} ausente(s) · ${conta.dispensado} não aplicável)</div>
    ${tabela}
    <div style="font-size:9.5px;color:#777;margin-top:6px;">
      <strong>Não aplicável</strong>: colaborador não convocado para esta sessão, pelo motivo indicado — não caracteriza ausência.
    </div>
  </div>`;

  const secaoAtesto = coleta
    ? `<div class="section">
    <div class="stitle">Atesto do instrutor</div>
    <div style="font-size:11px;color:#333;margin-bottom:6px;">
      Declaro que ministrei o treinamento descrito nesta lista aos participantes que nela assinaram.
    </div>
    <div class="sign-row">
      <div class="sign-box"><div class="sign-line">${sessao.instrutor?.nome || ""}<div style="font-size:9.5px;color:#777;">Instrutor — ${sessao.instrutor?.cargo || "cargo não informado"}</div></div></div>
      <div class="sign-box"><div class="sign-line">Data</div></div>
    </div>
    <div class="box-orange" style="margin-top:14px;font-size:10.5px;">
      <strong>Folha para coleta de assinaturas.</strong> Após assinada, digitalize e anexe esta folha à sessão
      ${sessao.num || ""} no SGQ. O treinamento só é registrado na matriz quando a lista é encerrada e assinada
      eletronicamente pelo instrutor no sistema.
    </div>
  </div>`
    : `<div class="section">
    <div class="stitle">Atesto do instrutor</div>
    <div style="font-size:11px;color:#333;margin-bottom:10px;">
      O instrutor identificado abaixo atesta que ministrou o treinamento descrito nesta lista e que
      os colaboradores marcados como presentes dele participaram.
    </div>
    <div style="max-width:320px;">
      ${seloAssHTML(sessao.assinaturaInstrutor, "Instrutor do Treinamento", "#1a4a2e", `TRN|${sessao.num || sessao.id || ""}`)}
    </div>
    <div style="margin-top:14px;">
      ${anexos.length ? `<div class="box-green" style="font-size:10.5px;">
        <strong>Lista assinada de próprio punho:</strong> arquivada no SGQ —
        ${anexos.map(a => `${a.name || "arquivo"}${a.anexadoEm ? ` (anexado em ${fmt(String(a.anexadoEm).split("T")[0])}${a.anexadoPor ? ` por ${a.anexadoPor}` : ""})` : ""}`).join("; ")}.
      </div>` : `<div class="box-orange" style="font-size:10.5px;">
        <strong>Pendente:</strong> a folha assinada de próprio punho ainda não foi digitalizada e anexada a esta sessão.
      </div>`}
    </div>
  </div>`;

  const tituloPDF = coleta ? "Lista de Presença — Coleta de Assinaturas" : "Lista de Presença — Treinamento";
  const metaPDF = coleta
    ? `${fmt(sessao.data)} · ${paraAssinar.length} convocado(s)`
    : `${fmt(sessao.data)} · ${conta.presente} presente(s) de ${conta.total}`;

  return buildPDFShell({
    titulo: tituloPDF,
    numero: sessao.num || "",
    meta: metaPDF,
    rodapeEsq: "Herbamed® · SGQ · Registro de Treinamento",
    corpo: `
  <div class="section">
    <div class="stitle">Identificação</div>
    <div class="grid3">
      <div class="field"><div class="flabel">Sessão</div><div class="fval">${sessao.num || "—"}</div></div>
      <div class="field"><div class="flabel">Data</div><div class="fval">${fmt(sessao.data)}</div></div>
      <div class="field"><div class="flabel">Carga horária</div><div class="fval">${sessao.cargaHoraria ? `${sessao.cargaHoraria}h` : "—"}</div></div>
      <div class="field"><div class="flabel">Documento</div><div class="fval">${sessao.docCodigo || "—"}</div></div>
      <div class="field"><div class="flabel">Revisão</div><div class="fval">Rev.${sessao.versao || "—"}</div></div>
      <div class="field"><div class="flabel">Local</div><div class="fval">${sessao.local || "—"}</div></div>
      <div class="field"><div class="flabel">Instrutor</div><div class="fval">${sessao.instrutor?.nome || "—"}</div></div>
      <div class="field"><div class="flabel">Cargo do instrutor</div><div class="fval">${sessao.instrutor?.cargo || "—"}</div></div>
      <div class="field"><div class="flabel">Título do documento</div><div class="fval">${sessao.docTitulo || doc?.titulo || "—"}</div></div>
    </div>
  </div>

  <div class="section">
    <div class="stitle">Conteúdo ministrado</div>
    <div class="box-green">${sessao.conteudo || "—"}</div>
  </div>

  ${secaoTabela}

  ${secaoAtesto}`,
  });
}

export function exportListaPresencaPDF(sessao, doc = null, opcoes = {}) {
  openPDFWindow(`Lista de Presença ${sessao.num} — Herbamed®`, buildListaPresencaHTML(sessao, doc, opcoes));
}

// ── PDF do desvio ──
// Registro individual do desvio para arquivo, reunião ou inspeção: o que foi
// registrado (com os acréscimos carimbados da descrição e da ação imediata), a
// triagem (encerramento com justificativa ou conversão em RNC), os anexos e o
// histórico. As fotos saem no fim, como no PDF da RNC.
const COR_STATUS_DESVIO = { "Registrado": "#0277bd", "Encerrado": "#1a7a3c", "Convertido em RNC": "#b85c00" };

export function buildDesvioHTML(d, figuras = [], srcs = {}, { hoje } = {}) {
  const e = escHtml;
  const comOutro = (v, outro) => v === "Outros" ? `Outros — ${outro || ""}` : (v || "—");
  const campo = (l, v) => `<div class="field"><div class="flabel">${l}</div><div class="fval">${e(v || "—")}</div></div>`;
  const bloco = (l, v, cls = "desc-box") => `<div class="section"><div class="section-title">${l}</div><div class="${cls}">${e(v || "—")}</div></div>`;
  const cor = COR_STATUS_DESVIO[d.status] || "#333";
  const st = triagemStatus(d, hoje);

  const triagem = d.status === "Encerrado"
    ? `<div class="grid2">${campo("Encerrado por", d.encerradoPor)}${campo("Encerrado em", fmt(d.encerradoEm))}</div>
       ${d.encerramentoMotivo ? `<div style="margin-top:8px;"><div class="field-label">Justificativa do encerramento</div><div class="desc-box">${e(d.encerramentoMotivo)}</div></div>` : ""}`
    : d.status === "Convertido em RNC"
      ? `<div class="grid3">${campo("Convertido por", d.convertidoPor)}${campo("Convertido em", fmt(d.convertidoEm))}${campo("RNC aberta", d.rncNum)}</div>
         <div style="font-size:11px;color:#666;margin-top:6px;">O tratamento (análise de causa, CAPA e eficácia) segue na RNC.</div>`
      : `<div class="box-orange">Aguardando triagem da Qualidade${st ? ` há ${st.dias} dia(s) — meta: ${META_TRIAGEM_DIAS} dias${st.atrasado ? " (atrasado)" : ""}` : ""}.</div>`;

  const anexos = (d.anexos || []).filter(Boolean);
  const historico = d.historico || [];

  const corpo = `
<style>
  .section-title{font-size:10px;font-weight:700;color:#666;text-transform:uppercase;letter-spacing:.1em;margin-bottom:10px;padding-bottom:5px;border-bottom:1px solid #e0e0e0;display:flex;align-items:center;gap:6px;}
  .section-title::before{content:'';display:inline-block;width:3px;height:12px;background:#1a4a2e;border-radius:2px;}
  .field-label{font-size:9px;font-weight:700;color:#888;text-transform:uppercase;letter-spacing:.06em;margin-bottom:3px;}
  /* pre-wrap: descrição e ação imediata são append-only — os acréscimos carimbados
     vêm separados por linha em branco e precisam sair separados no papel. */
  .desc-box{background:#f0f9f0;border:1px solid #c8e6c9;border-radius:8px;padding:12px;font-size:13px;line-height:1.7;color:#1a1a1a;white-space:pre-wrap;}
  .acao-box{background:#fff8f0;border:1px solid #ffe0b2;border-radius:8px;padding:12px;font-size:13px;line-height:1.7;white-space:pre-wrap;}
  .hist-item{padding:7px 10px;border-left:3px solid #1a4a2e;background:#f8f9fa;margin-bottom:6px;border-radius:0 6px 6px 0;page-break-inside:avoid;break-inside:avoid;}
  .hist-date{font-size:10px;color:#888;margin-bottom:2px;}
  .hist-acao{font-size:12px;color:#1a1a1a;}
  .hist-det{font-size:11px;color:#444;margin-top:3px;}
${CSS_ANEXO_FOTO}
</style>
  <div class="section"><span class="badge" style="background:${cor}18;color:${cor};border:1px solid ${cor}40;text-transform:uppercase;">${e(d.status || "Registrado")}</span></div>

  <div class="section">
    <div class="section-title">Identificação</div>
    <div class="grid3">
      ${campo("Data da ocorrência", fmt(d.dataOcorrencia))}
      ${campo("Registrado em", fmt(d.dataRegistro))}
      ${campo("Registrado por", d.registradoPor)}
      ${campo("Setor", comOutro(d.setor, d.setorOutro))}
      ${campo("Tipo", comOutro(d.tipo, d.tipoOutro))}
      ${campo("Produto / Lote", d.produto)}
      ${d.produtoReferencia ? campo("Código interno", d.produtoReferencia) : ""}
    </div>
  </div>

  ${bloco("Descrição do desvio", d.desc)}

  <div class="section">
    <div class="section-title">Ação imediata</div>
    ${d.acaoImediata === "Sim"
      ? `<div class="acao-box">${e(d.acaoDesc || "—")}</div>`
      : `<div style="font-size:12px;color:#444;">Não houve ação imediata registrada.</div>`}
  </div>

  <div class="section">
    <div class="section-title">Triagem</div>
    ${triagem}
  </div>

  ${anexos.length ? `<div class="section"><div class="section-title">Anexos (${anexos.length})</div><div style="font-size:12px;">${e(nomesComFigura(anexos, figuras))}</div></div>` : ""}

  ${historico.length ? `<div class="section">
    <div class="section-title">Histórico</div>
    ${historico.map(h => `<div class="hist-item">
      <div class="hist-date">${e(fmt(h.data))}${h.hora ? ` · ${e(h.hora)}` : ""} · ${e(h.resp || "—")}</div>
      <div class="hist-acao">${e(h.acao)}</div>
      ${(h.detalhes || []).length ? `<div class="hist-det">${h.detalhes.map(x => `• ${e(x)}`).join("<br/>")}</div>` : ""}
    </div>`).join("")}
  </div>` : ""}

  ${anexoFotograficoHTML(figuras, srcs, { de: "ao desvio" })}`;

  return buildPDFShell({
    titulo: "Registro de Desvio",
    numero: d.num || "",
    meta: `Ocorrência em ${fmt(d.dataOcorrencia)}`,
    rodapeEsq: "Herbamed® · SGQ · Desvio",
    corpo,
  });
}

// A janela abre dentro do clique (senão o navegador bloqueia) e é escrita depois de
// baixar as fotos, igual ao PDF da RNC.
export function exportDesvioPDF(d) {
  const title = `Desvio ${d.num || ""} — Herbamed®`;
  const figuras = figurasDoDesvio(d);
  if (!figuras.length) { openPDFWindow(title, buildDesvioHTML(d)); return; }
  const win = window.open("", "_blank");
  if (!win) return;
  win.document.write(`<p style="font-family:'Segoe UI',Arial,sans-serif;padding:24px;color:#333">Preparando o PDF do desvio ${escHtml(d.num || "")} com ${figuras.length} foto(s)…</p>`);
  Promise.all(figuras.map(f => imagemEmbutida(f.anexo.url))).then(lista => {
    const srcs = Object.fromEntries(figuras.map((f, i) => [f.n, lista[i]]));
    escreverPDFNaJanela(win, title, buildDesvioHTML(d, figuras, srcs));
  });
}
