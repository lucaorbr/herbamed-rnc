import React, { useState, useEffect, useRef } from "react";
import { abrirAnexo, abreNoNavegador } from "../../shared/abrirArquivo";
import { saveCollection, deleteFromCollection, subscribeCollection } from "../../firebase";
import { useTheme } from "../../core/theme";
import { UNIDADES_RECEBIMENTO, fmt, fmtQtd, parseQtd, seloAssHTML, tod } from "../../core/utils";
import { openCOA } from "../rnc/RncTabs";
import { askClaude } from "../../services/aiClient";
import { uploadStoredFile } from "../../services/localFileStorage";
import { useS } from "../../shared/styles";
import { F, Inp, SecTitle, Sel, TA } from "../../shared/ui";
import { Table } from "../../shared/Table";
import { TableSkeleton, CardGridSkeleton } from "../../shared/Skeleton";
import { FiltroPeriodo, usePeriodo } from "../../shared/FiltroPeriodo";
import { dataIso, filtrarPorPeriodo, mesesDoPeriodo, resolverPeriodo } from "../../shared/periodoLogic";
import { openPDFWindow, buildPDFShell } from "../pdf/pdfExports";
import { BuscaFornecedor } from "./BuscaFornecedor";
import { sugestoesDoMaterial } from "./fornecedorBuscaLogic";
import { fabricanteParaGravar, erroFabricante, fabricanteSugerido } from "./fabricanteLogic";
import { conformidadeDaTecla, proximaParada, resumoResultados } from "./lancamentoLogic";
import { obsDosEnsaiosHTML, obsGeraisHTML, escHtml } from "./analisePdfLogic";
import { ObsEnsaio } from "./ObsEnsaio";
import { referenciaDoMaterial } from "../../shared/materialBuscaLogic";
import { fbErr } from "../../shared/erroGravacao";

// ── Relatório de Análise (RA) em PDF — fonte única usada tanto pelo recebimento
// (fichas) quanto pelas análises. Só o miolo muda entre os dois; o "rosto" (faixa
// verde + rodapé) vem do buildPDFShell, igual aos demais PDFs do sistema.
const RA_FOOTER = "Herbamed Laboratório Nutracêutico LTDA · CNPJ: 14.829.598/0001-30";
const RA_STYLE = `<style>
  .ra-conf{color:#1a7a3c;font-weight:700;}
  .ra-nconf{color:#cc2244;font-weight:700;}
  .ra-pend{color:#8a6000;font-weight:700;}
  .ra-conclusao{padding:14px;border-radius:8px;text-align:center;font-size:16px;font-weight:800;margin:16px 0;}
  .ra-selos{display:flex;gap:40px;margin-top:24px;padding-top:12px;border-top:1px solid #ccc;}
  .ra-selos > div{flex:1;}
</style>`;

const textoIdentidade = valor => String(valor || "").trim().toLocaleLowerCase("pt-BR");

function localizarUsuarioAnalista(registro, users = []) {
  const userId = registro?.respUserId || registro?.analistaUserId;
  if (userId) {
    const porId = users.find(u => String(u.uid || u.id || "") === String(userId));
    if (porId) return porId;
  }

  const email = textoIdentidade(registro?.respEmail || registro?.analistaEmail);
  if (email) {
    const porEmail = users.find(u => textoIdentidade(u.email) === email);
    if (porEmail) return porEmail;
  }

  const nome = textoIdentidade(registro?.resp || registro?.criadoPor);
  if (!nome) return null;
  const porNome = users.filter(u => textoIdentidade(u.name) === nome);
  return porNome.length === 1 ? porNome[0] : null;
}

function montarIdentidadeAnalista(registro, users = []) {
  const perfil = localizarUsuarioAnalista(registro, users);
  return {
    nome: registro?.resp || registro?.criadoPor || perfil?.name || "",
    cargo: registro?.respCargo || perfil?.cargo || "",
    registroProfissional: registro?.respRegistro || perfil?.crf || perfil?.registroProfissional || "",
    email: registro?.respEmail || perfil?.email || "",
    userId: registro?.respUserId || perfil?.uid || perfil?.id || "",
    data: registro?.criadoEm || registro?.dataAnalise || "",
  };
}

function abrirRA_PDF({ num, dataAnalise, identFields, tableHead, tableRows, extraSecoes = "", conclusao, coa, selo, disp }) {
  const concColor = conclusao === "Aprovado" ? "#1a7a3c" : conclusao === "Reprovado" ? "#cc2244" : "#8a6000";
  const concTxt = conclusao === "Aprovado" ? "✅ APROVADO" : conclusao === "Reprovado" ? "❌ REPROVADO" : "⏳ ANÁLISE PENDENTE";
  const corpo = `${RA_STYLE}
  <div class="section">
    <div class="stitle">Identificação do Material</div>
    <div class="grid3">
      ${identFields.map(f => `<div class="field"><div class="flabel">${f.label}</div><div class="fval">${f.value || "—"}</div></div>`).join("")}
    </div>
  </div>
  <div class="section">
    <div class="stitle">Resultados das Análises</div>
    <table><thead>${tableHead}</thead><tbody>${tableRows}</tbody></table>
  </div>
  ${extraSecoes}
  <div class="ra-conclusao" style="background:${concColor}15;border:2px solid ${concColor};color:${concColor};">${concTxt}</div>
  ${coa ? `<div class="section"><div class="stitle">COA do Fornecedor</div><p style="font-size:12px;color:#333;">Laudo do fornecedor: <a href="${coa.url}" target="_blank">${coa.name}</a></p></div>` : ""}
  <div class="ra-selos">
    <div>${seloAssHTML(selo.resp, "Responsável pela análise", "#1a4a2e", selo.respCtx)}</div>
    <div>${disp ? seloAssHTML(disp.ass, "Aprovou a disposição", "#1a5fb4", disp.ctx) : `<div style="padding:10px 12px;border:1px dashed #ddd;border-radius:8px;background:#fafafa;text-align:center;"><div style="font-size:9px;color:#888;text-transform:uppercase;">Aprovou a disposição</div><div style="font-size:11px;color:#ccc;padding:8px 0;">Aguardando aprovação</div></div>`}</div>
    <div style="text-align:center;"><div style="border-top:1px solid #333;padding-top:6px;margin-top:30px;font-size:11px;">______________________<br/>Gerente de Qualidade</div></div>
  </div>`;
  openPDFWindow(`${num} — Herbamed®`, buildPDFShell({
    titulo: "Relatório de Análise",
    numero: num,
    meta: fmt(dataAnalise),
    rodapeEsq: RA_FOOTER,
    corpo,
  }));
}

// Selo de assinatura para exibição na tela (versão JSX do seloAssHTML usado no PDF)
function SeloUI({ T, papel, cor, ass, vazioLabel = "Aguardando aprovação" }) {
  if (!ass) {
    return (
      <div style={{ flex:1, minWidth:220, padding:"10px 12px", border:`1px dashed ${T.border2}`, borderRadius:8, background:T.surf, textAlign:"center" }}>
        <div style={{ fontSize:9, letterSpacing:".08em", color:T.text3, textTransform:"uppercase", fontWeight:700, marginBottom:6 }}>{papel}</div>
        <div style={{ fontSize:11, color:T.text3, padding:"8px 0" }}>{vazioLabel}</div>
      </div>
    );
  }
  const quando = ass.dataHora || (ass.timestamp ? new Date(ass.timestamp).toLocaleString("pt-BR") : (ass.data ? fmt(ass.data) : ""));
  return (
    <div style={{ flex:1, minWidth:220, padding:"10px 12px", border:`1px solid ${cor}55`, borderRadius:8, background:`${cor}0d`, textAlign:"left" }}>
      <div style={{ fontSize:9, letterSpacing:".08em", color:cor, textTransform:"uppercase", fontWeight:700, marginBottom:6 }}>{papel}</div>
      <div style={{ fontSize:13, fontWeight:700, color:T.text }}>{ass.nome || "—"}</div>
      {ass.cargo ? <div style={{ fontSize:11, color:T.text2 }}>{ass.cargo}</div> : null}
      {ass.registro ? <div style={{ fontSize:10, color:T.text3 }}>Registro profissional: {ass.registro}</div> : null}
      {ass.conclusao ? <div style={{ fontSize:11, fontWeight:700, marginTop:4, color: ass.conclusao==="Aprovado"?"#2ab84a":ass.conclusao==="Reprovado"?"#ff4f6a":"#ffd166" }}>{ass.conclusao==="Aprovado"?"✅ Aprovado":ass.conclusao==="Reprovado"?"❌ Reprovado":"⏳ "+ass.conclusao}</div> : null}
      <div style={{ marginTop:6, paddingTop:6, borderTop:`1px dashed ${cor}40`, fontSize:9, color:T.text3 }}>Assinado eletronicamente em {quando}</div>
    </div>
  );
}

// Seção "Disposição": selo do analista + selo de aprovação da disposição + botão de aprovar
function DisposicaoSecao({ T, s, registro, onAprovar }) {
  const analista = {
    nome: registro.resp || registro.criadoPor,
    cargo: registro.respCargo,
    registro: registro.respRegistro,
    data: registro.criadoEm || registro.dataAnalise,
  };
  const aprov = registro.aprovacaoDisposicao || null;
  return (
    <div style={{ marginTop:"1rem" }}>
      <div style={{ fontSize:10, color:T.text3, fontWeight:700, textTransform:"uppercase", letterSpacing:".08em", marginBottom:8 }}>Assinaturas / Disposição</div>
      <div style={{ display:"flex", gap:12, flexWrap:"wrap" }}>
        <SeloUI T={T} papel="Responsável pela análise" cor="#2d5016" ass={analista} />
        <SeloUI T={T} papel="Aprovou a disposição" cor="#1a5fb4" ass={aprov} vazioLabel="Aguardando aprovação" />
      </div>
      {!aprov && onAprovar && (registro.conclusao === "Aprovado" || registro.conclusao === "Reprovado") && (
        <div style={{ marginTop:10, textAlign:"right" }}>
          <button style={s.btnA} onClick={onAprovar}>✅ Aprovar disposição</button>
        </div>
      )}
    </div>
  );
}

// Verifica se o usuário logado é o mesmo analista que executou (campo resp).
// Compara por email quando houver; senão, por nome.
function mesmoAnalista(registro, user) {
  const respEmail = registro?.respEmail || registro?.analistaEmail;
  if (respEmail && user?.email) return respEmail === user.email;
  return !!registro?.resp && registro.resp === user?.name;
}

// Monta o registro de aprovação da disposição com os dados do usuário logado
function montarAprovacaoDisposicao(user, conclusao) {
  const agora = Date.now();
  return {
    nome: user?.name || "",
    cargo: user?.cargo || "",
    registro: user?.crf || "",
    timestamp: agora,
    dataHora: new Date(agora).toLocaleString("pt-BR"),
    data: tod(),
    conclusao: conclusao || "",
  };
}

export const ENSAIOS_PADRAO = {
  "Matéria-prima (pó)": [
    { nome:"Aspecto",              metodo:"Visual",          unidade:"—",   tipo:"texto",    espec:"Conforme padrão" },
    { nome:"Cor",                  metodo:"Visual",          unidade:"—",   tipo:"texto",    espec:"Conforme padrão" },
    { nome:"Odor",                 metodo:"Organoléptico",   unidade:"—",   tipo:"texto",    espec:"Característico" },
    { nome:"pH (solução 1%)",      metodo:"pHmetro",         unidade:"pH",  tipo:"numero",   espec:"5,0 – 7,0",  min:5.0, max:7.0 },
    { nome:"Umidade",              metodo:"Karl Fischer / IV",unidade:"%",  tipo:"numero",   espec:"≤ 5,0%",     min:0,   max:5.0 },
    { nome:"Densidade aparente",   metodo:"Proveta graduada",unidade:"g/mL",tipo:"numero",   espec:"Conforme EI", min:null,max:null },
    { nome:"Densidade compactada", metodo:"Proveta graduada",unidade:"g/mL",tipo:"numero",   espec:"Conforme EI", min:null,max:null },
    { nome:"Granulometria",        metodo:"Tamises",         unidade:"%",   tipo:"numero",   espec:"Conforme EI", min:null,max:null },
    { nome:"Identificação (CCD)",  metodo:"CCD / FTIR",      unidade:"—",   tipo:"conforme", espec:"Positivo" },
    { nome:"Metais pesados",       metodo:"ICP-MS",          unidade:"ppm", tipo:"numero",   espec:"≤ 10 ppm",   min:0,   max:10 },
  ],
  "Embalagem primária": [
    { nome:"Aspecto visual",       metodo:"Visual",          unidade:"—",   tipo:"conforme", espec:"Sem defeitos" },
    { nome:"Dimensões (altura)",   metodo:"Paquímetro",      unidade:"mm",  tipo:"numero",   espec:"Conforme EI", min:null,max:null },
    { nome:"Dimensões (diâmetro)", metodo:"Paquímetro",      unidade:"mm",  tipo:"numero",   espec:"Conforme EI", min:null,max:null },
    { nome:"Vedação / fechamento", metodo:"Teste de torque", unidade:"N.m", tipo:"conforme", espec:"Sem vazamento" },
    { nome:"Impressão / gravação", metodo:"Visual",          unidade:"—",   tipo:"conforme", espec:"Legível e correto" },
  ],
  "Embalagem secundária": [
    { nome:"Aspecto visual",       metodo:"Visual",          unidade:"—",   tipo:"conforme", espec:"Sem defeitos" },
    { nome:"Impressão / texto",    metodo:"Visual",          unidade:"—",   tipo:"conforme", espec:"Conforme aprovado" },
    { nome:"Dimensões",            metodo:"Paquímetro",      unidade:"mm",  tipo:"conforme", espec:"Conforme EI" },
    { nome:"Código de barras",     metodo:"Leitor",          unidade:"—",   tipo:"conforme", espec:"Leitura correta" },
  ],
  "Cápsula vazia": [
    { nome:"Aspecto visual",       metodo:"Visual",          unidade:"—",   tipo:"conforme", espec:"Sem defeitos" },
    { nome:"Peso médio",           metodo:"Balança analítica",unidade:"mg", tipo:"numero",   espec:"Conforme EI", min:null,max:null },
    { nome:"Umidade",              metodo:"Karl Fischer",    unidade:"%",   tipo:"numero",   espec:"12,0 – 16,0", min:12.0,max:16.0 },
    { nome:"Dimensões",            metodo:"Paquímetro",      unidade:"mm",  tipo:"numero",   espec:"Conforme EI", min:null,max:null },
    { nome:"Desintegração",        metodo:"Desintegrador",   unidade:"min", tipo:"numero",   espec:"≤ 15 min",    min:0,   max:15 },
  ],
  "Produto acabado": [
    { nome:"Aspecto",                   metodo:"Visual",          unidade:"—",   tipo:"conforme", espec:"Conforme padrão" },
    { nome:"Peso médio",                metodo:"Balança analítica",unidade:"mg", tipo:"numero",   espec:"Conforme EI", min:null,max:null },
    { nome:"Variação de peso",          metodo:"Balança analítica",unidade:"%",  tipo:"numero",   espec:"≤ 5,0%",      min:0,   max:5.0 },
    { nome:"Desintegração",             metodo:"Desintegrador",   unidade:"min", tipo:"numero",   espec:"≤ 30 min",    min:0,   max:30 },
    { nome:"Dureza",                    metodo:"Durômetro",       unidade:"N",   tipo:"numero",   espec:"Conforme EI", min:null,max:null },
    { nome:"Friabilidade",              metodo:"Friabilômetro",   unidade:"%",   tipo:"numero",   espec:"≤ 1,0%",      min:0,   max:1.0 },
    { nome:"Identificação (HPLC)",      metodo:"HPLC",            unidade:"—",   tipo:"conforme", espec:"Positivo" },
    { nome:"Doseamento (HPLC)",         metodo:"HPLC",            unidade:"%",   tipo:"numero",   espec:"90,0 – 110,0",min:90,  max:110 },
    { nome:"Impressão lote e validade", metodo:"Visual",          unidade:"—",   tipo:"conforme", espec:"De acordo com O.F, legível e ausente de manchas" },
    { nome:"Lacre de segurança",        metodo:"Visual",          unidade:"—",   tipo:"conforme", espec:"Lacrado, ausente de aberturas" },
    { nome:"Conteúdo",                  metodo:"Contagem",        unidade:"un",  tipo:"conforme", espec:"Conforme rótulo" },
  ],
};

export function CQTab({ user, users = [], toast_, fornecedores, doSaveRNC, setTab, rncs = [], setRncPrefill, config = {}, perm }) {
  const podeCQ = k => user?.role === "admin" || !!perm?.(k);
  const T = useTheme(); const s = useS();
  const CQ_KEY = "cq_fichas";
  const [fichas, setFichas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState("lista");
  const [selFicha, setSelFicha] = useState(null);

  const [form, setForm] = useState({ material:"", tipoPadrao:"Matéria-prima (pó)", fornecedor:"", lote:"", qtdRecebidaValor:"", qtdRecebidaUnidade:"kg", qtdRecebida:"", nf:"", dataRecebimento:tod(), dataAnalise:tod(), resp:user.name });
  const [ensaios, setEnsaios] = useState([]);
  const [coa, setCoa] = useState(null);
  const [coaUploading, setCoaUploading] = useState(false);
  const setF = (k,v) => setForm(p=>({...p,[k]:v}));

  useEffect(()=>{
    const unsub = subscribeCollection(CQ_KEY, (list) => {
      setFichas(list.sort((a,b) => (b.criadoTs||0) - (a.criadoTs||0)));
      setLoading(false);
    });
    const t = setTimeout(() => setLoading(false), 3000);
    return () => { unsub(); clearTimeout(t); };
  },[]);

  const salvarFichaDB = async (ficha) => {
    try {
    await saveCollection(CQ_KEY, String(ficha.id), ficha);
    } catch(e) {
      toast_(fbErr(e), "red");
      console.error(e);
    }
  };

  const delFicha = async (id) => {
    try {
    if(!confirm("Excluir esta ficha?")) return;
    await deleteFromCollection(CQ_KEY, String(id));
    setSelFicha(null); setView("lista");
    toast_("Ficha excluída.", "red");
    } catch(e) {
      toast_(fbErr(e), "red");
      console.error(e);
    }
  };

  const aprovarDisposicaoFicha = async (ficha) => {
    if (ficha.aprovacaoDisposicao) return;
    if (config?.aprovadorDiferenteAnalista && mesmoAnalista(ficha, user)) {
      toast_("A configuração exige que o aprovador seja diferente do analista que executou.", "red");
      return;
    }
    const atualizada = { ...ficha, aprovacaoDisposicao: montarAprovacaoDisposicao(user, ficha.conclusao) };
    await salvarFichaDB(atualizada);
    setSelFicha(atualizada);
    toast_("Disposição aprovada!", "green");
  };

  const aplicarEnsaiosPadrao = (tipo) => {
    const lista = ENSAIOS_PADRAO[tipo] || [];
    setEnsaios(lista.map((e,i)=>({ ...e, id:i, resultado:"", conforme:null, obs:"", tipo:e.tipo||"numero", casas:e.casas!==undefined?e.casas:2, multiplos:e.multiplos||false })));
  };

  const updEnsaio = (id, k, v) => setEnsaios(p=>p.map(e=>e.id===id?{...e,[k]:v}:e));

  // Verificar conformidade automática para numérico
  const checkConf = (ensaio) => {
    if(ensaio.tipo==="conforme") return ensaio.conforme;
    if(ensaio.tipo==="numero") {
      const v = parseFloat(ensaio.resultado);
      if(isNaN(v)) return null;
      if(ensaio.min!==null && v < ensaio.min) return false;
      if(ensaio.max!==null && v > ensaio.max) return false;
      return true;
    }
    return ensaio.conforme;
  };

  const uploadCOA = async (file) => {
    if(!file) return;
    setCoaUploading(true);
    try {
      const result = await uploadStoredFile(file);
      setCoa(result);
      toast_("COA anexado com sucesso!", "green");
    } catch { toast_("Erro ao enviar COA.", "red"); }
    setCoaUploading(false);
  };

  const conclusao = () => {
    if(ensaios.length===0) return null;
    const confs = ensaios.map(checkConf);
    if(confs.some(c=>c===false)) return "Reprovado";
    if(confs.some(c=>c===null)) return "Pendente";
    return "Aprovado";
  };

  const salvarFicha = async () => {
    if(!form.material.trim()) { alert("Informe o material."); return; }
    const conc = conclusao();
    const num = `RA-${new Date().getFullYear()}-${String(fichas.length+1).padStart(3,"0")}`;
    const identidadeAnterior = selFicha?._editando ? montarIdentidadeAnalista(selFicha, users) : null;
    const ficha = { id:Date.now(), num, ...form, qtdRecebida: fmtQtd(form.qtdRecebidaValor, form.qtdRecebidaUnidade), ensaios, coa, conclusao:conc, respCargo: selFicha?._editando ? identidadeAnterior.cargo : (user.cargo || ""), respRegistro: selFicha?._editando ? identidadeAnterior.registroProfissional : (user.crf || ""), respEmail: selFicha?._editando ? identidadeAnterior.email : (user.email || ""), respUserId: selFicha?._editando ? identidadeAnterior.userId : (user.uid || user.id || ""), criadoPor:user.name, criadoEm:tod(), criadoTs:Date.now() };
    // Record edit history if editing existing analysis
    if (selFicha?._editando) {
      const hist = selFicha.historicoEdicoes || [];
      ficha.historicoEdicoes = [...hist, { data: tod(), dataHora: new Date().toLocaleString("pt-BR"), editor: user.name, obs: "Análise editada" }];
    }
    await salvarFichaDB(ficha);
    toast_(`${num} salva com sucesso!`, "green");
    if(conc==="Reprovado") {
      if(confirm(`Material REPROVADO! Deseja abrir uma RNC automaticamente?`)) {
        const duplicata = rncs.find(r => r.origemAnalise === num);
        if(duplicata) {
          alert(`Já existe uma RNC para esta análise (${duplicata.num})`);
        } else {
          setRncPrefill({ origemAnalise: num, produto: form.material, fornecedor: form.fornecedor, lote: form.lote, detector: user.name, tipo: "Matéria-prima" });
          setTab("nova");
        }
      }
    }
    setView("lista");
    setForm({ material:"", tipoPadrao:"Matéria-prima (pó)", fornecedor:"", lote:"", qtdRecebidaValor:"", qtdRecebidaUnidade:"kg", qtdRecebida:"", nf:"", dataRecebimento:tod(), dataAnalise:tod(), resp:user.name });
    setEnsaios([]); setCoa(null);
  };

  const exportRA = (ficha) => abrirRA_PDF({
    num: ficha.num,
    dataAnalise: ficha.dataAnalise,
    identFields: [
      { label: "Material", value: ficha.material },
      { label: "Tipo", value: ficha.tipoPadrao },
      { label: "Fornecedor", value: ficha.fornecedor },
      { label: "Nº do Lote", value: ficha.lote },
      { label: "Qtd. Recebida", value: ficha.qtdRecebida },
      { label: "Nota Fiscal", value: ficha.nf },
      { label: "Data Recebimento", value: fmt(ficha.dataRecebimento) },
      { label: "Data Análise", value: fmt(ficha.dataAnalise) },
      { label: "Analista", value: montarIdentidadeAnalista(ficha, users).nome },
    ],
    tableHead: `<tr><th>Ensaio</th><th>Método</th><th>Especificação</th><th>Resultado</th><th>Unidade</th><th>Situação</th><th>Obs.</th></tr>`,
    tableRows: ficha.ensaios.map(e => {
      const c = e.tipo === "numero" ? (parseFloat(e.resultado) >= (e.min ?? -Infinity) && parseFloat(e.resultado) <= (e.max ?? Infinity)) : e.conforme;
      const sit = c === true ? '<span class="ra-conf">✓ Conforme</span>' : c === false ? '<span class="ra-nconf">✗ Não conforme</span>' : '<span class="ra-pend">— Pendente</span>';
      return `<tr><td><strong>${e.nome}</strong></td><td>${e.metodo}</td><td>${e.espec}</td><td>${e.resultado || "—"}</td><td>${e.unidade}</td><td>${sit}</td><td>${e.obs || ""}</td></tr>`;
    }).join(""),
    conclusao: ficha.conclusao,
    coa: ficha.coa,
    selo: {
      resp: montarIdentidadeAnalista(ficha, users),
      respCtx: `FICHA|${ficha.num || ficha.id || ""}`,
    },
    disp: ficha.aprovacaoDisposicao ? {
      ass: { nome: ficha.aprovacaoDisposicao.nome, cargo: ficha.aprovacaoDisposicao.cargo, registroProfissional: ficha.aprovacaoDisposicao.registro, timestamp: ficha.aprovacaoDisposicao.timestamp },
      ctx: `FICHA-DISP|${ficha.num || ficha.id || ""}`,
    } : null,
  });

  if(loading) return <TableSkeleton rows={6} cols={6} />;

  // ── NOVA FICHA ──
  if(view==="nova") {
    const conc = conclusao();
    return (
      <div>
        <div style={{ display:"flex", gap:10, marginBottom:"1rem", alignItems:"center" }}>
          <button style={s.btn} onClick={()=>setView("lista")}>← Voltar</button>
          <div style={{ fontSize:15, fontWeight:700, color:T.text }}>Nova Ficha de Análise</div>
        </div>

        {/* Dados do recebimento */}
        <div style={s.card}>
          <SecTitle icon="📦" ch="Dados do recebimento" />
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12, marginBottom:12 }}>
            <F lbl="Material / Produto *" ch={<Inp placeholder="Ex: Psyllium em pó" value={form.material} onChange={e=>setF("material",e.target.value)} />} />
            <F lbl="Tipo de material" ch={
              <Sel value={form.tipoPadrao} onChange={e=>{ setF("tipoPadrao",e.target.value); aplicarEnsaiosPadrao(e.target.value); }}>
                {Object.keys(ENSAIOS_PADRAO).map(t=><option key={t}>{t}</option>)}
              </Sel>
            }/>
          </div>
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:12 }}>
            <F lbl="Fornecedor" ch={
              <BuscaFornecedor value={form.fornecedor} onChange={v=>setF("fornecedor",v)}
                fornecedores={fornecedores.filter(x=>x.status==="Ativo")}
                extras={[{ value:"__outro", label:"Outro (digitar)" }]} />
            }/>
            {form.fornecedor==="__outro" && <F lbl="Nome do fornecedor" ch={<Inp value={form.fornecedorManual||""} onChange={e=>setF("fornecedorManual",e.target.value)} />} />}
            <F lbl="Nº do lote" ch={<Inp placeholder="Ex: LOT-2026-001" value={form.lote} onChange={e=>setF("lote",e.target.value)} />} />
            <F lbl="Qtd. recebida" ch={
              <div style={{ display:"flex", gap:6 }}>
                <Inp type="number" step="any" min="0" placeholder="Ex: 25" sx={{ flex:2 }} value={form.qtdRecebidaValor} onChange={e=>setF("qtdRecebidaValor",e.target.value)} />
                <Sel sx={{ flex:1, minWidth:80 }} value={form.qtdRecebidaUnidade} onChange={e=>setF("qtdRecebidaUnidade",e.target.value)}>
                  {UNIDADES_RECEBIMENTO.map(u => <option key={u} value={u}>{u}</option>)}
                </Sel>
              </div>
            } />
            <F lbl="Nota Fiscal" ch={<Inp placeholder="Ex: NF 12345" value={form.nf} onChange={e=>setF("nf",e.target.value)} />} />
            <F lbl="Data recebimento" ch={<Inp type="date" value={form.dataRecebimento} onChange={e=>setF("dataRecebimento",e.target.value)} />} />
            <F lbl="Data análise" ch={<Inp type="date" value={form.dataAnalise} onChange={e=>setF("dataAnalise",e.target.value)} />} />
            <F lbl="Analista responsável" ch={<div style={{ fontSize:13, color:T.text2, padding:"8px 0", fontWeight:500 }}>{user?.name || "—"}{user?.cargo ? ` — ${user.cargo}` : ""}</div>} />
          </div>
        </div>

        {/* Ensaios */}
        <div style={s.card}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:"1rem" }}>
            <SecTitle icon="🔬" ch="Ensaios / Resultados" />
            <button style={s.btn} onClick={()=>aplicarEnsaiosPadrao(form.tipoPadrao)}>↺ Recarregar padrão</button>
          </div>

          {ensaios.length === 0 ? (
            <div style={{ textAlign:"center", padding:"2rem", color:T.text3, fontSize:13 }}>
              Selecione o tipo de material acima para carregar os ensaios padrão
            </div>
          ) : (
            <div style={{ overflowX:"auto" }}>
              <table style={{ width:"100%", borderCollapse:"collapse" }}>
                <thead>
                  <tr style={{ background:T.surf }}>
                    {["Ensaio","Método","Especificação","Resultado","Un.","Situação","Obs."].map(h=>(
                      <th key={h} style={{ padding:"8px 10px", fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase", textAlign:"left", borderBottom:`1px solid ${T.border}`, whiteSpace:"nowrap" }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ensaios.map((e,i)=>{
                    const c = checkConf(e);
                    return (
                      <tr key={e.id} style={{ background:i%2===0?T.card:T.surf }}>
                        <td style={{ padding:"8px 10px", fontSize:12, fontWeight:600, color:T.text, whiteSpace:"nowrap" }}>{e.nome}</td>
                        <td style={{ padding:"8px 10px", fontSize:11, color:T.text2 }}>{e.metodo}</td>
                        <td style={{ padding:"8px 10px", fontSize:11, color:T.text2 }}>{e.espec}</td>
                        <td style={{ padding:"8px 8px" }}>
                          {e.tipo==="conforme" ? (
                            <div style={{ display:"flex", gap:4 }}>
                              <button onClick={()=>updEnsaio(e.id,"conforme",true)} style={{ flex:1, padding:"5px", borderRadius:6, border:`1px solid ${e.conforme===true?"#2ab84a55":T.border}`, background:e.conforme===true?"#2ab84a22":"transparent", color:e.conforme===true?"#2ab84a":T.text2, cursor:"pointer", fontFamily:"inherit", fontSize:11, fontWeight:600 }}>✓ Conf.</button>
                              <button onClick={()=>updEnsaio(e.id,"conforme",false)} style={{ flex:1, padding:"5px", borderRadius:6, border:`1px solid ${e.conforme===false?"#ff4f6a55":T.border}`, background:e.conforme===false?"#ff4f6a22":"transparent", color:e.conforme===false?"#ff4f6a":T.text2, cursor:"pointer", fontFamily:"inherit", fontSize:11, fontWeight:600 }}>✗ N.C.</button>
                            </div>
                          ) : e.tipo==="texto" ? (
                            <Inp placeholder="Resultado..." value={e.resultado} onChange={ev=>updEnsaio(e.id,"resultado",ev.target.value)} sx={{ padding:"5px 8px", fontSize:12, width:110 }}/>
                          ) : (
                            <div>
                              <div style={{ display:"flex", gap:4, alignItems:"center" }}>
                                <Inp
                                  placeholder={`0,${"0".repeat(e.casas||2)}`}
                                  value={e.resultado}
                                  onChange={ev=>updEnsaio(e.id,"resultado",ev.target.value)}
                                  onBlur={ev=>{ if(ev.target.value) updEnsaio(e.id,"resultado",fmtNum(ev.target.value,e.casas||2)); }}
                                  sx={{ padding:"5px 8px", fontSize:12, width:80 }}
                                />
                                {e.multiplos && (
                                  <button onClick={()=>toggleMultiplos(e.id)}
                                    title="Lançar múltiplos valores"
                                    style={{ padding:"4px 7px", borderRadius:6, border:`1px solid ${multiplosState[e.id]?.aberto?T.accent:T.border}`, background:multiplosState[e.id]?.aberto?T.accentDim:"transparent", color:multiplosState[e.id]?.aberto?T.accent:T.text3, cursor:"pointer", fontFamily:"inherit", fontSize:12, fontWeight:700 }}>
                                    Σ
                                  </button>
                                )}
                              </div>
                              {e.multiplos && multiplosState[e.id]?.aberto && (
                                <div style={{ marginTop:6, padding:"8px", background:T.card, border:`1px solid ${T.accent}33`, borderRadius:8 }}>
                                  <div style={{ fontSize:10, color:T.accent, fontWeight:700, textTransform:"uppercase", marginBottom:6 }}>Múltiplos valores — média automática</div>
                                  <div style={{ display:"flex", flexWrap:"wrap", gap:4, marginBottom:6 }}>
                                    {(multiplosState[e.id]?.valores||["","","","",""]).map((v,vi)=>(
                                      <Inp key={vi} type="number" placeholder={`#${vi+1}`} value={v}
                                        onChange={ev=>updValorMultiplo(e.id,vi,ev.target.value)}
                                        sx={{ width:56, padding:"4px 6px", fontSize:11 }}/>
                                    ))}
                                    <button onClick={()=>setMultiplosState(p=>({...p,[e.id]:{...p[e.id],valores:[...(p[e.id]?.valores||[]),""]}}))}
                                      style={{ padding:"4px 8px", borderRadius:6, border:`1px solid ${T.border}`, background:"transparent", color:T.text3, cursor:"pointer", fontFamily:"inherit", fontSize:11 }}>+</button>
                                  </div>
                                  {(() => {
                                    const vals = multiplosState[e.id]?.valores||[];
                                    const nums = vals.map(v=>parseFloat(String(v).replace(",","."))).filter(n=>!isNaN(n));
                                    if (!nums.length) return null;
                                    const media = nums.reduce((a,b)=>a+b,0)/nums.length;
                                    const dp = Math.sqrt(nums.reduce((s,v)=>s+Math.pow(v-media,2),0)/nums.length);
                                    return (
                                      <div style={{ fontSize:11, color:T.text2, marginBottom:6 }}>
                                        <span style={{ fontWeight:700, color:T.accent }}>Média: {media.toFixed(e.casas||2).replace(".",",")} {e.unidade}</span>
                                        {nums.length>1 && <span style={{ color:T.text3, marginLeft:8 }}>DP: ±{dp.toFixed(e.casas||2).replace(".",",")}</span>}
                                        <span style={{ color:T.text3, marginLeft:8 }}>n={nums.length}</span>
                                      </div>
                                    );
                                  })()}
                                  <button onClick={()=>aplicarMedia(e.id,e.casas||2)}
                                    style={{ ...s.btnA, fontSize:11, padding:"4px 12px" }}>
                                    ✓ Aplicar média
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td style={{ padding:"8px 8px", fontSize:11, color:T.text3 }}>{e.unidade}</td>
                        <td style={{ padding:"8px 8px" }}>
                          {c===true?<span style={{ color:"#2ab84a", fontWeight:700, fontSize:11 }}>✓ Conf.</span>:c===false?<span style={{ color:"#ff4f6a", fontWeight:700, fontSize:11 }}>✗ N.C.</span>:<span style={{ color:T.text3, fontSize:11 }}>—</span>}
                        </td>
                        <td style={{ padding:"8px 8px" }}>
                          <ObsEnsaio value={e.obs} onChange={ev=>updEnsaio(e.id,"obs",ev.target.value)} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Conclusão em tempo real */}
          {ensaios.length > 0 && conc && (
            <div style={{ marginTop:"1rem", padding:"12px 16px", borderRadius:10, background:conc==="Aprovado"?"#2ab84a18":conc==="Reprovado"?"#ff4f6a18":"#ffd16618", border:`1px solid ${conc==="Aprovado"?"#2ab84a33":conc==="Reprovado"?"#ff4f6a33":"#ffd16633"}`, fontSize:14, fontWeight:700, color:conc==="Aprovado"?"#2ab84a":conc==="Reprovado"?"#ff4f6a":"#8a6000", textAlign:"center" }}>
              {conc==="Aprovado"?"✅ APROVADO — Todos os ensaios dentro da especificação":conc==="Reprovado"?"❌ REPROVADO — Um ou mais ensaios fora da especificação":"⏳ ANÁLISE PENDENTE — Preencha todos os resultados"}
            </div>
          )}
        </div>

        {/* COA do fornecedor */}
        <div style={s.card}>
          <SecTitle icon="📄" ch="COA do fornecedor (Laudo / Certificado de Análise)" />
          {coa ? (
            <div style={{ display:"flex", alignItems:"center", gap:12, padding:"10px 14px", background:T.surf, border:`1px solid ${T.border}`, borderRadius:8 }}>
              <span style={{ fontSize:24 }}>📄</span>
              <div style={{ flex:1 }}>
                <div style={{ fontSize:13, fontWeight:600, color:T.text }}>{coa.name}</div>
                <div style={{ fontSize:11, color:T.text3 }}>{coa.size ? (coa.size/1024).toFixed(1)+" KB" : ""}</div>
              </div>
              <button onClick={()=>openCOA(coa)} style={{ ...s.btn, fontSize:11, color:T.accent }}>Ver COA</button>
              <button style={s.btnD} onClick={()=>setCoa(null)}>✕</button>
            </div>
          ) : (
            <div style={{ border:`2px dashed ${T.border2}`, borderRadius:10, padding:"1.5rem", textAlign:"center", cursor:"pointer" }} onClick={()=>document.getElementById("coa-input").click()}>
              <div style={{ fontSize:28, marginBottom:6 }}>📎</div>
              <div style={{ fontSize:13, color:T.text2 }}>{coaUploading?"Enviando...":"Clique para anexar o COA do fornecedor"}</div>
              <div style={{ fontSize:11, color:T.text3, marginTop:4 }}>PDF, imagem — até 10MB</div>
              <input id="coa-input" type="file" accept=".pdf,image/*" style={{ display:"none" }} onChange={e=>uploadCOA(e.target.files[0])} />
            </div>
          )}
        </div>

        {/* Botões */}
        <div style={{ display:"flex", gap:10, justifyContent:"flex-end", paddingBottom:"1rem" }}>
          <button style={s.btn} onClick={()=>setView("lista")}>Cancelar</button>
          <button style={s.btnA} onClick={salvarFicha}>💾 Salvar ficha de análise →</button>
        </div>
      </div>
    );
  }

  // ── LISTA ──
  return (
    <div>
      <div style={{ display:"flex", gap:10, marginBottom:"1rem", alignItems:"center" }}>
        <div style={{ fontSize:13, color:T.text2, flex:1 }}>{fichas.length} ficha(s) de análise registrada(s)</div>
        {podeCQ("lancarAnalise") && <button style={s.btnA} onClick={()=>{ setForm({ material:"", tipoPadrao:"Matéria-prima (pó)", fornecedor:"", lote:"", qtdRecebidaValor:"", qtdRecebidaUnidade:"kg", qtdRecebida:"", nf:"", dataRecebimento:tod(), dataAnalise:tod(), resp:user.name }); aplicarEnsaiosPadrao("Matéria-prima (pó)"); setView("nova"); }}>+ Nova Ficha de Análise</button>}
      </div>

      {fichas.length === 0 ? (
        <div style={{ ...s.card, textAlign:"center", padding:"3rem" }}>
          <div style={{ fontSize:40, marginBottom:"1rem", opacity:.3 }}>🧪</div>
          <div style={{ fontSize:14, color:T.text2, marginBottom:6 }}>Nenhuma ficha de análise registrada</div>
          <div style={{ fontSize:12, color:T.text3 }}>Clique em "+ Nova Ficha de Análise" para começar</div>
        </div>
      ) : (
        <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:14, overflowX:"auto" }}>
          <table style={{ width:"100%", borderCollapse:"collapse" }}>
            <thead>
              <tr style={{ background:T.surf }}>
                {["Nº RA","Material","Fornecedor","Lote","Data Análise","Analista","Conclusão",""].map(h=>(
                  <th key={h} style={{ padding:"10px 12px", fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase", textAlign:"left", borderBottom:`1px solid ${T.border}`, whiteSpace:"nowrap" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {fichas.map((f,idx)=>{
                const cc = f.conclusao;
                const cColor = cc==="Aprovado"?"#2ab84a":cc==="Reprovado"?"#ff4f6a":"#ffd166";
                return (
                  <tr key={f.id} style={{ background:idx%2===0?T.card:T.surf, cursor:"pointer" }} onClick={()=>setSelFicha(f)}>
                    <td style={{ padding:"10px 12px", fontSize:12, fontWeight:700, color:T.accent }}>{f.num}</td>
                    <td style={{ padding:"10px 12px", fontSize:13, color:T.text }}>{f.material}</td>
                    <td style={{ padding:"10px 12px", fontSize:12, color:T.text2 }}>{f.fornecedor||"—"}</td>
                    <td style={{ padding:"10px 12px", fontSize:12, color:T.text2 }}>{f.lote||"—"}</td>
                    <td style={{ padding:"10px 12px", fontSize:12, color:T.text2 }}>{fmt(f.dataAnalise)}</td>
                    <td style={{ padding:"10px 12px", fontSize:12, color:T.text2 }}>{f.resp}</td>
                    <td style={{ padding:"10px 12px" }}>
                      <span style={{ fontSize:11, fontWeight:700, color:cColor, background:`${cColor}18`, padding:"3px 10px", borderRadius:20 }}>
                        {cc==="Aprovado"?"✅ Aprovado":cc==="Reprovado"?"❌ Reprovado":"⏳ Pendente"}
                      </span>
                    </td>
                    <td style={{ padding:"10px 8px", display:"flex", gap:4 }}>
                      <button style={{ ...s.btn, padding:"4px 8px", fontSize:11 }} onClick={e=>{e.stopPropagation();exportRA(f);}}><span className="btn-emoji">📄 </span>PDF</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal detalhe */}
      {selFicha && (
        <div style={{ position:"fixed", inset:0, background:"rgba(0,0,0,.82)", backdropFilter:"blur(6px)", zIndex:999, display:"flex", alignItems:"center", justifyContent:"center", padding:"1rem" }} onClick={e=>e.target===e.currentTarget&&setSelFicha(null)}>
          <div style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:18, padding:"1.75rem", maxWidth:760, width:"100%", maxHeight:"90vh", overflowY:"auto", boxShadow:"0 32px 80px #000a" }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:"1rem" }}>
              <div>
                <div style={{ fontSize:20, fontWeight:700 }}>{selFicha.num}</div>
                <div style={{ fontSize:12, color:T.text2, marginTop:2 }}>{selFicha.material} · {selFicha.fornecedor||"—"} · {fmt(selFicha.dataAnalise)}</div>
              </div>
              <div style={{ display:"flex", gap:8 }}>
                <button style={{ ...s.btn, fontSize:11, color:"#ff8c42", borderColor:"#ff8c4233", background:"#ff8c4212" }} onClick={()=>exportRA(selFicha)}><span className="btn-emoji">📄 </span>Exportar PDF</button>
                <button style={s.btnD} onClick={()=>delFicha(selFicha.id)}>🗑️</button>
                <button onClick={()=>setSelFicha(null)} style={{ background:T.border, border:"none", color:T.text2, cursor:"pointer", borderRadius:8, padding:"6px 10px", fontSize:16, fontFamily:"inherit" }}>✕</button>
              </div>
            </div>
            {/* Ensaios */}
            <div style={{ overflowX:"auto", marginBottom:"1rem" }}>
              <table style={{ width:"100%", borderCollapse:"collapse" }}>
                <thead><tr style={{ background:T.surf }}>
                  {["Ensaio","Especificação","Resultado","Un.","Situação"].map(h=><th key={h} style={{ padding:"7px 10px", fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase", textAlign:"left", borderBottom:`1px solid ${T.border}` }}>{h}</th>)}
                </tr></thead>
                <tbody>
                  {selFicha.ensaios.map((e,i)=>{
                    const c=e.tipo==="numero"?(parseFloat(e.resultado)>=(e.min??-Infinity)&&parseFloat(e.resultado)<=(e.max??Infinity)?true:false):e.conforme;
                    return <tr key={i} style={{ background:i%2===0?T.card:T.surf }}>
                      <td style={{ padding:"7px 10px", fontSize:12, fontWeight:600 }}>{e.nome}</td>
                      <td style={{ padding:"7px 10px", fontSize:11, color:T.text2 }}>{e.espec}</td>
                      <td style={{ padding:"7px 10px", fontSize:12 }}>{e.resultado||"—"}</td>
                      <td style={{ padding:"7px 10px", fontSize:11, color:T.text3 }}>{e.unidade}</td>
                      <td style={{ padding:"7px 10px" }}>{c===true?<span style={{ color:"#2ab84a", fontWeight:700 }}>✓ Conforme</span>:c===false?<span style={{ color:"#ff4f6a", fontWeight:700 }}>✗ N.C.</span>:<span style={{ color:T.text3 }}>—</span>}</td>
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>
            <div style={{ marginBottom:"1rem", padding:"10px 14px", background:T.surf, borderRadius:8, display:"flex", alignItems:"center", gap:10, flexWrap:"wrap" }}>
              <span style={{ fontSize:20 }}>📄</span>
              {selFicha.coa ? (<>
                <span style={{ fontSize:13, color:T.text, flex:1 }}>COA: {selFicha.coa.name}</span>
                <button onClick={()=>openCOA(selFicha.coa)} style={{ ...s.btn, fontSize:11, color:T.accent }}>Ver COA</button>
                <button onClick={()=>document.getElementById("coa-reattach-ficha").click()} style={{ ...s.btn, fontSize:11 }}><span className="btn-emoji">🔄 </span>Trocar</button>
                <button onClick={async()=>{ if(!confirm("Remover COA desta análise?")) return; await saveCollection(CQ_KEY, String(selFicha.id), {...selFicha, coa:null}); setSelFicha({...selFicha, coa:null}); toast_("COA removido.","red"); }} style={{ ...s.btnD, fontSize:11 }}><span className="btn-emoji">🗑️ </span>Excluir</button>
              </>) : (<>
                <span style={{ fontSize:13, color:T.text3, flex:1 }}>Nenhum COA anexado</span>
                <button onClick={()=>document.getElementById("coa-reattach-ficha").click()} style={{ ...s.btnA, fontSize:11 }}><span className="btn-emoji">📎 </span>Anexar COA</button>
              </>)}
              <input id="coa-reattach-ficha" type="file" accept=".pdf,image/*" style={{ display:"none" }} onChange={async e=>{ const file=e.target.files[0]; if(!file) return; toast_("Enviando COA...","blue"); try { const r=await uploadStoredFile(file); await saveCollection(CQ_KEY, String(selFicha.id), {...selFicha, coa:r}); setSelFicha({...selFicha, coa:r}); toast_("COA atualizado!","green"); } catch { toast_("Erro ao enviar COA.","red"); } }} />
            </div>
            <div style={{ padding:"12px 16px", borderRadius:10, background:selFicha.conclusao==="Aprovado"?"#2ab84a18":"#ff4f6a18", fontSize:14, fontWeight:700, color:selFicha.conclusao==="Aprovado"?"#2ab84a":"#ff4f6a", textAlign:"center" }}>
              {selFicha.conclusao==="Aprovado"?"✅ APROVADO":"❌ REPROVADO"}
            </div>
            <DisposicaoSecao T={T} s={s} registro={selFicha} onAprovar={podeCQ("aprovarAnalise") ? ()=>aprovarDisposicaoFicha(selFicha) : null} />
          </div>
        </div>
      )}
    </div>
  );
}

export const ENSAIOS_SUGERIDOS = {
  "Matéria-prima (pó/granulado)": [
    { nome:"Aspecto",               espec:"Conforme padrão",      unidade:"—",      tipo:"conforme", casas:0, multiplos:false },
    { nome:"Cor",                   espec:"Conforme padrão",      unidade:"—",      tipo:"conforme", casas:0, multiplos:false },
    { nome:"Odor",                  espec:"Característico",       unidade:"—",      tipo:"conforme", casas:0, multiplos:false },
    { nome:"pH (solução 1%)",       espec:"",                     unidade:"pH",     tipo:"numero",   casas:2, multiplos:false },
    { nome:"Umidade",               espec:"",                     unidade:"%",      tipo:"numero",   casas:1, multiplos:false },
    { nome:"Densidade aparente",    espec:"",                     unidade:"g/mL",   tipo:"numero",   casas:3, multiplos:false },
    { nome:"Densidade compactada",  espec:"",                     unidade:"g/mL",   tipo:"numero",   casas:3, multiplos:false },
    { nome:"Granulometria",         espec:"",                     unidade:"%",      tipo:"numero",   casas:1, multiplos:false },
    { nome:"Identificação",         espec:"Positivo",             unidade:"—",      tipo:"conforme", casas:0, multiplos:false },
    { nome:"Contagem microbiana",   espec:"",                     unidade:"UFC/g",  tipo:"numero",   casas:0, multiplos:false },
  ],
  "Matéria-prima (óleo/líquido)": [
    { nome:"Aspecto",               espec:"Límpido, sem partículas", unidade:"—",       tipo:"conforme", casas:0, multiplos:false },
    { nome:"Cor",                   espec:"Conforme padrão",         unidade:"—",       tipo:"conforme", casas:0, multiplos:false },
    { nome:"Odor",                  espec:"Característico",          unidade:"—",       tipo:"conforme", casas:0, multiplos:false },
    { nome:"Densidade",             espec:"",                        unidade:"g/mL",    tipo:"numero",   casas:3, multiplos:false },
    { nome:"Viscosidade",           espec:"",                        unidade:"cP",      tipo:"numero",   casas:1, multiplos:false },
    { nome:"pH",                    espec:"",                        unidade:"pH",      tipo:"numero",   casas:2, multiplos:false },
    { nome:"Índice de acidez",      espec:"",                        unidade:"mg KOH/g",tipo:"numero",   casas:2, multiplos:false },
    { nome:"Índice de refração",    espec:"",                        unidade:"—",       tipo:"numero",   casas:4, multiplos:false },
    { nome:"Identificação",         espec:"Positivo",                unidade:"—",       tipo:"conforme", casas:0, multiplos:false },
    { nome:"Contagem microbiana",   espec:"",                        unidade:"UFC/mL",  tipo:"numero",   casas:0, multiplos:false },
  ],
  "Cápsula vazia": [
    { nome:"Aspecto visual",        espec:"Sem defeitos, sem deformações", unidade:"—",   tipo:"conforme", casas:0, multiplos:false },
    { nome:"Cor",                   espec:"Conforme padrão",               unidade:"—",   tipo:"conforme", casas:0, multiplos:false },
    { nome:"Comprimento",           espec:"",                              unidade:"mm",  tipo:"numero",   casas:2, multiplos:true  },
    { nome:"Diâmetro",              espec:"",                              unidade:"mm",  tipo:"numero",   casas:2, multiplos:true  },
    { nome:"Peso médio",            espec:"",                              unidade:"mg",  tipo:"numero",   casas:1, multiplos:true  },
    { nome:"Umidade",               espec:"12,0 – 16,0",                  unidade:"%",   tipo:"numero",   casas:1, multiplos:false },
    { nome:"Desintegração",         espec:"≤ 15 min",                     unidade:"min", tipo:"numero",   casas:1, multiplos:false },
  ],
  "Embalagem — Pote (plástico/vidro)": [
    { nome:"Aspecto visual",        espec:"Sem trincas, deformações ou manchas", unidade:"—",   tipo:"conforme", casas:0, multiplos:false },
    { nome:"Cor",                   espec:"Conforme padrão",                     unidade:"—",   tipo:"conforme", casas:0, multiplos:false },
    { nome:"Altura",                espec:"",                                    unidade:"mm",  tipo:"numero",   casas:2, multiplos:true  },
    { nome:"Diâmetro externo",      espec:"",                                    unidade:"mm",  tipo:"numero",   casas:2, multiplos:true  },
    { nome:"Diâmetro da boca",      espec:"",                                    unidade:"mm",  tipo:"numero",   casas:2, multiplos:true  },
    { nome:"Peso",                  espec:"",                                    unidade:"g",   tipo:"numero",   casas:2, multiplos:true  },
    { nome:"Capacidade volumétrica",espec:"",                                    unidade:"mL",  tipo:"numero",   casas:0, multiplos:false },
    { nome:"Vedação / Torque",      espec:"Sem vazamento",                       unidade:"N.m", tipo:"numero",   casas:2, multiplos:false },
    { nome:"Impressão / Gravação",  espec:"Legível e conforme",                  unidade:"—",   tipo:"conforme", casas:0, multiplos:false },
  ],
  "Embalagem — Tampa": [
    { nome:"Aspecto visual",        espec:"Sem defeitos",          unidade:"—",   tipo:"conforme", casas:0, multiplos:false },
    { nome:"Cor",                   espec:"Conforme padrão",       unidade:"—",   tipo:"conforme", casas:0, multiplos:false },
    { nome:"Diâmetro interno",      espec:"",                      unidade:"mm",  tipo:"numero",   casas:2, multiplos:true  },
    { nome:"Altura",                espec:"",                      unidade:"mm",  tipo:"numero",   casas:2, multiplos:true  },
    { nome:"Torque de fechamento",  espec:"",                      unidade:"N.m", tipo:"numero",   casas:2, multiplos:false },
    { nome:"Vedação",               espec:"Sem vazamento",         unidade:"—",   tipo:"conforme", casas:0, multiplos:false },
  ],
  "Embalagem — Caixa de papelão / Cartucho": [
    { nome:"Aspecto visual",        espec:"Sem manchas, rasgos ou defeitos", unidade:"—",    tipo:"conforme", casas:0, multiplos:false },
    { nome:"Impressão / Texto",     espec:"Conforme arte aprovada",          unidade:"—",    tipo:"conforme", casas:0, multiplos:false },
    { nome:"Código de barras",      espec:"Leitura correta",                 unidade:"—",    tipo:"conforme", casas:0, multiplos:false },
    { nome:"Altura",                espec:"",                                unidade:"mm",   tipo:"numero",   casas:2, multiplos:true  },
    { nome:"Largura",               espec:"",                                unidade:"mm",   tipo:"numero",   casas:2, multiplos:true  },
    { nome:"Profundidade",          espec:"",                                unidade:"mm",   tipo:"numero",   casas:2, multiplos:true  },
    { nome:"Gramatura",             espec:"",                                unidade:"g/m²", tipo:"numero",   casas:1, multiplos:false },
    { nome:"Espessura",             espec:"",                                unidade:"mm",   tipo:"numero",   casas:3, multiplos:true  },
    { nome:"Resistência",           espec:"Conforme especificação",          unidade:"—",    tipo:"conforme", casas:0, multiplos:false },
  ],
  "Embalagem — Rótulo": [
    { nome:"Aspecto visual",        espec:"Sem defeitos de impressão",  unidade:"—",    tipo:"conforme", casas:0, multiplos:false },
    { nome:"Impressão / Texto",     espec:"Conforme arte aprovada",     unidade:"—",    tipo:"conforme", casas:0, multiplos:false },
    { nome:"Código de barras",      espec:"Leitura correta",            unidade:"—",    tipo:"conforme", casas:0, multiplos:false },
    { nome:"Altura",                espec:"",                           unidade:"mm",   tipo:"numero",   casas:2, multiplos:true  },
    { nome:"Largura",               espec:"",                           unidade:"mm",   tipo:"numero",   casas:2, multiplos:true  },
    { nome:"Gramatura",             espec:"",                           unidade:"g/m²", tipo:"numero",   casas:1, multiplos:false },
    { nome:"Aderência",             espec:"Sem descolamento",           unidade:"—",    tipo:"conforme", casas:0, multiplos:false },
    { nome:"Cor (CMYK)",            espec:"Conforme aprovado",          unidade:"—",    tipo:"conforme", casas:0, multiplos:false },
  ],
  "Embalagem — Filme de sachê": [
    { nome:"Aspecto visual",        espec:"Sem furos, rasgos ou contaminação", unidade:"—",    tipo:"conforme", casas:0, multiplos:false },
    { nome:"Impressão",             espec:"Conforme arte aprovada",            unidade:"—",    tipo:"conforme", casas:0, multiplos:false },
    { nome:"Largura",               espec:"",                                  unidade:"mm",   tipo:"numero",   casas:2, multiplos:true  },
    { nome:"Espessura",             espec:"",                                  unidade:"µm",   tipo:"numero",   casas:3, multiplos:true  },
    { nome:"Gramatura",             espec:"",                                  unidade:"g/m²", tipo:"numero",   casas:1, multiplos:false },
    { nome:"Resistência ao calor",  espec:"Selagem íntegra",                   unidade:"—",    tipo:"conforme", casas:0, multiplos:false },
    { nome:"Resistência ao rasgo",  espec:"",                                  unidade:"N",    tipo:"numero",   casas:1, multiplos:false },
  ],
  "Produto acabado (cápsula/comprimido)": [
    { nome:"Aspecto",               espec:"Conforme padrão", unidade:"—",   tipo:"conforme", casas:0, multiplos:false },
    { nome:"Cor",                   espec:"Conforme padrão", unidade:"—",   tipo:"conforme", casas:0, multiplos:false },
    { nome:"Peso médio",            espec:"",                unidade:"mg",  tipo:"numero",   casas:1, multiplos:true  },
    { nome:"Variação de peso",      espec:"≤ 5,0%",         unidade:"%",   tipo:"numero",   casas:2, multiplos:false },
    { nome:"Desintegração",         espec:"≤ 30 min",        unidade:"min", tipo:"numero",   casas:1, multiplos:false },
    { nome:"Dureza",                espec:"",                unidade:"N",   tipo:"numero",   casas:1, multiplos:true  },
    { nome:"Friabilidade",          espec:"≤ 1,0%",         unidade:"%",   tipo:"numero",   casas:2, multiplos:false },
    { nome:"Doseamento",            espec:"",                unidade:"%",   tipo:"numero",   casas:1, multiplos:false },
  ],
  "Produto acabado (sachê/pó)": [
    { nome:"Aspecto",               espec:"Conforme padrão",    unidade:"—",   tipo:"conforme", casas:0, multiplos:false },
    { nome:"Cor",                   espec:"Conforme padrão",    unidade:"—",   tipo:"conforme", casas:0, multiplos:false },
    { nome:"Odor",                  espec:"Característico",     unidade:"—",   tipo:"conforme", casas:0, multiplos:false },
    { nome:"Peso médio",            espec:"",                   unidade:"g",   tipo:"numero",   casas:2, multiplos:true  },
    { nome:"Variação de peso",      espec:"≤ 5,0%",            unidade:"%",   tipo:"numero",   casas:2, multiplos:false },
    { nome:"pH",                    espec:"",                   unidade:"pH",  tipo:"numero",   casas:2, multiplos:false },
    { nome:"Umidade",               espec:"",                   unidade:"%",   tipo:"numero",   casas:1, multiplos:false },
    { nome:"Vedação da embalagem",  espec:"Sem vazamento",      unidade:"—",   tipo:"conforme", casas:0, multiplos:false },
  ],
};

const CQ_TIPO_FILTROS = [
  { id: "Todos", label: "Todos" },
  { id: "materia-prima", label: "Matéria-prima" },
  { id: "embalagem", label: "Embalagens" },
  { id: "rotulo", label: "Rótulos" },
];

function normalizeCQText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function materialBucket(material) {
  const text = normalizeCQText([
    material?.tipo,
    material?.nome,
    material?.nomeBase,
    material?.ref,
  ].filter(Boolean).join(" "));

  if (text.includes("rotulo") || text.includes("etiqueta") || text.includes("label")) return "rotulo";
  if (text.includes("embal") || text.includes("frasco") || text.includes("pote") || text.includes("tampa") || text.includes("caixa") || text.includes("cartucho") || text.includes("blister") || text.includes("bisnaga") || text.includes("sache") || text.includes("saco")) return "embalagem";
  if (text.includes("materia-prima") || text.includes("materia prima") || text.includes("extrato") || text.includes("insumo") || text.includes("ativo") || text.includes("oleo")) return "materia-prima";
  return "outros";
}

function matchesMaterialSearch(material, term) {
  const text = normalizeCQText([
    material?.nome,
    material?.nomeBase,
    material?.tipo,
    material?.fornecedorPadrao,
    material?.ref,
    material?.codigoAreco,
    material?.referenciaAreco,
    material?.descricao,
    material?.obs,
  ].filter(Boolean).join(" "));
  return !term || text.includes(normalizeCQText(term));
}

export function CQMateriaisTab({ user, toast_, fornecedores, perm, auditLog }) {
  const T = useTheme(); const s = useS();
  // Cadastro de material e templates: criarMaterialCQ (conferido também no servidor).
  const podeEditarMat = user?.role === "admin" || !!perm?.("criarMaterialCQ");
  const [materiais, setMateriais] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState("lista"); // lista | novo | editar
  const [sel, setSel] = useState(null);
  const [clientes, setClientes] = useState([]);
  const LINHAS = ["Supra","Verde","Beauty","Especial"];
  const EMPTY_MAT = { nome:"", nomeBase:"", apresentacao:"", origem:"", linha:"", clienteId:"", tipo:"Matéria-prima (pó/granulado)", fornecedorPadrao:"", ref:"", obs:"" };
  const [form, setForm] = useState(EMPTY_MAT);
  const [ensaios, setEnsaios] = useState([]);
  const [templateSel, setTemplateSel] = useState("");
  const [iaLoading, setIaLoading] = useState(false);
  const [iaConfirmada, setIaConfirmada] = useState(false);
  const [fichasTecnicas, setFichasTecnicas] = useState([]);
  const [ftUploading, setFtUploading] = useState(null);
  const [filtroTipoLista, setFiltroTipoLista] = useState("Todos");
  const [buscaMatLista, setBuscaMatLista] = useState("");
  const matFiltrados = materiais
    .filter(m => filtroTipoLista==="Todos" || materialBucket(m)===filtroTipoLista)
    .filter(m => matchesMaterialSearch(m, buscaMatLista));
  const colunasMateriais = [
    { key: "nome", label: "Material", render: m => <span style={{ fontWeight: 600, color: T.text }}>{m.nome}</span> },
    { key: "codigoInterno", label: "Código interno", accessor: m => referenciaDoMaterial(m) || "—" },
    { key: "tipo", label: "Tipo" },
    { key: "fornecedorPadrao", label: "Fornecedor padrão", accessor: m => m.fornecedorPadrao || "—" },
    { key: "ensaios", label: "Ensaios", accessor: m => m.ensaios?.length || 0, render: m => <span style={{ color: T.accent, fontWeight: 700 }}>{m.ensaios?.length || 0}</span> },
    { key: "ref", label: "Referência", accessor: m => m.ref || "—" },
    { key: "acoes", label: "", sortable: false, render: m => (
      <div style={{ display: "flex", gap: 6 }}>
        <button style={{ ...s.btn, padding: "4px 10px", fontSize: 11, color: T.accent, borderColor: T.accent+"33", background: T.accentDim }} onClick={() => editarMaterial(m)}>{podeEditarMat ? <><span className="btn-emoji">✏️ </span>Editar</> : <><span className="btn-emoji">👁️ </span>Ver</>}</button>
        {podeEditarMat && <button style={{ ...s.btnD, padding: "4px 10px", fontSize: 11 }} onClick={() => delMaterial(m.id)}>🗑️</button>}
      </div>
    ) },
  ];
  const setF = (k,v) => setForm(p=>({...p,[k]:v}));

  // Monta o nome de exibição a partir dos campos estruturados
  const montarNome = (f) => {
    const base = (f.nomeBase||"").trim();
    if(!base) return "";
    const partes = [base];
    if((f.apresentacao||"").trim()) partes.push(f.apresentacao.trim());
    let sufixo = "";
    if(f.origem==="Própria" && f.linha) sufixo = f.linha;
    else if(f.origem==="Terceiro" && f.clienteId){
      const c = clientes.find(x=>String(x.id)===String(f.clienteId));
      sufixo = c?.nome || "";
    }
    let nome = partes.join(" ");
    if(sufixo) nome += " — " + sufixo;
    return nome;
  };

  useEffect(()=>{
    const unsub = subscribeCollection("cq_materiais", list=>{
      setMateriais(list.sort((a,b)=>(a.nome||"").localeCompare(b.nome||"")));
      setLoading(false);
    });
    const unsubT = subscribeCollection("cq_templates", list=>{
      setTemplates(list.sort((a,b)=>(a.nome||"").localeCompare(b.nome||"")));
    });
    const unsubC = subscribeCollection("clientes_terceiros", list=>{
      setClientes(list.sort((a,b)=>(a.nome||"").localeCompare(b.nome||"")));
    });
    const t = setTimeout(()=>setLoading(false), 3000);
    return ()=>{ unsub(); unsubT(); unsubC(); clearTimeout(t); };
  },[]);

  const carregarTemplate = (tplId) => {
    if(!tplId) return;
    const tpl = templates.find(t=>String(t.id)===String(tplId));
    if(!tpl) return;
    if(ensaios.length > 0 && !confirm(`Substituir os ensaios atuais pelo template "${tpl.nome}"?`)) return;
    setF("tipo", tpl.tipo);
    setEnsaios((tpl.ensaios||[]).map((e,i)=>({ tipo:"numero", casas:2, multiplos:false, ...e, id:Date.now()+i })));
    setTemplateSel(tplId);
    toast_(`Template "${tpl.nome}" carregado!`, "green");
  };

  const salvarTemplate = async () => {
    if(ensaios.length===0) { alert("Adicione ensaios antes de salvar o template."); return; }
    const nomeTemplate = prompt("Nome do template:", `${form.tipo} — padrão`);
    if(!nomeTemplate || !nomeTemplate.trim()) return;
    try {
      const id = String(Date.now());
      await saveCollection("cq_templates", id, {
        id,
        nome: nomeTemplate.trim(),
        tipo: form.tipo,
        ensaios: ensaios.map((e,i)=>({
          id: i+1,
          nome: e.nome||"",
          espec: e.espec||"",
          unidade: e.unidade||"",
          ref: e.ref||"",
          tipo: e.tipo||"numero",
          casas: e.casas!==undefined?e.casas:2,
          multiplos: e.multiplos||false,
        })),
        criadoPor: user.name,
        criadoEm: tod(),
      });
      toast_(`Template "${nomeTemplate.trim()}" salvo!`, "green");
    } catch(e) {
      alert("Erro ao salvar template: " + e.message);
    }
  };

  const delTemplate = async (tpl) => {
    if(!confirm(`Excluir o template "${tpl.nome}"?`)) return;
    try {
      await deleteFromCollection("cq_templates", String(tpl.id));
      toast_("Template excluído.", "red");
    } catch(e) {
      toast_(fbErr(e), "red");
    }
  };

  const aplicarSugestoes = (tipo) => {
    const sugs = ENSAIOS_SUGERIDOS[tipo] || [];
    setEnsaios(sugs.map((e,i)=>({ tipo:"numero", casas:2, multiplos:false, ...e, id:i+1, ref:e.ref||"" })));
  };

  const addEnsaio = () => setEnsaios(p=>[...p, { id:Date.now(), nome:"", espec:"", unidade:"", ref:"", tipo:"numero", casas:2, multiplos:false }]);

  // Rascunho de ensaios + limites via IA — TODOS marcados para verificação na fonte
  const sugerirEnsaiosIA = async () => {
    if(!form.nomeBase.trim()) { alert("Preencha o nome base do material primeiro."); return; }
    setIaLoading(true);
    try {
      const prompt = `Você é especialista em controle de qualidade farmacêutico/nutracêutico (BPF, ANVISA, compêndios oficiais).
Material: "${form.nomeBase.trim()}"
Tipo: "${form.tipo}"

Gere um RASCUNHO da ficha de ensaios de controle de qualidade típica para esse material, com base em compêndios aceitos pela ANVISA (Farmacopeia Brasileira, USP, EP/BP, etc.).

REGRAS OBRIGATÓRIAS:
- Inclua apenas ensaios compendiais que você reconhece como usuais para esse material. Se não tiver certeza do material, retorne lista vazia [].
- Os limites são um RASCUNHO de partida e SERÃO verificados por um humano na monografia oficial. NÃO invente números de monografia, página ou edição específicos se não tiver certeza.
- No campo "ref", indique o compêndio provável de forma genérica e SEMPRE com aviso de verificação. Ex: "Farmacopeia Brasileira (verificar monografia e edição vigente)".
- Se um limite for incerto, use o campo "espec" com a faixa usual e mantenha o aviso.

Responda APENAS com um array JSON, sem markdown, sem texto antes ou depois, no formato:
[{"nome":"Doseamento","espec":"90,0 – 110,0","unidade":"%","ref":"USP (verificar monografia vigente)"}]`;
      const txt = await askClaude(prompt);
      const limpo = (txt||"").replace(/```json|```/g,"").trim();
      let arr = [];
      try { arr = JSON.parse(limpo); } catch { arr = []; }
      if(!Array.isArray(arr) || arr.length===0){
        alert("A IA não retornou sugestões para este material. Adicione os ensaios manualmente.");
        return;
      }
      const novos = arr.map((e,i)=>({
        id: Date.now()+i,
        nome: e.nome||"",
        espec: e.espec||"",
        unidade: e.unidade||"",
        ref: e.ref||"(verificar na fonte)",
        tipo: "numero", casas: 2, multiplos: false,
        _ia: true,
      }));
      setEnsaios(p=>[...p, ...novos]);
      setIaConfirmada(false);
    } catch(err) {
      alert("Erro ao consultar a IA: " + err.message);
    } finally {
      setIaLoading(false);
    }
  };

  const updEnsaio = (id,k,v) => setEnsaios(p=>p.map(e=>e.id===id?{...e,[k]:v}:e));
  const delEnsaio = (id) => setEnsaios(p=>p.filter(e=>e.id!==id));

  const addLinhaFicha = () => setFichasTecnicas(p=>[...p, { id: Date.now(), fornecedorNome:"", url:"", nome:"", size:0, uploadedAt:"" }]);
  const updLinhaFicha = (id, k, v) => setFichasTecnicas(p=>p.map(f=>f.id===id?{...f,[k]:v}:f));
  const delLinhaFicha = (id) => setFichasTecnicas(p=>p.filter(f=>f.id!==id));
  const uploadFicha = async (id, file) => {
    if(!file) return;
    setFtUploading(id);
    try {
      const result = await uploadStoredFile(file);
      updLinhaFicha(id, "url", result.url);
      updLinhaFicha(id, "nome", result.name);
      updLinhaFicha(id, "size", result.size);
      updLinhaFicha(id, "uploadedAt", tod());
      toast_("Ficha técnica anexada!", "green");
    } catch(e) {
      toast_("Erro no upload: " + e.message, "red");
    } finally { setFtUploading(null); }
  };

  const salvar = async () => {
    if(!form.nomeBase.trim()) { alert("Nome base é obrigatório."); return; }
    if(form.origem==="Própria" && !form.linha) { alert("Selecione a linha."); return; }
    if(form.origem==="Terceiro" && !form.clienteId) { alert("Selecione o cliente terceiro."); return; }
    if(ensaios.some(e=>e._ia) && !iaConfirmada) { alert("Há ensaios com limites gerados por IA. Confirme que você verificou os limites e referências na fonte oficial antes de salvar."); return; }
    if(ensaios.length===0) { alert("Adicione ao menos um ensaio."); return; }
    try {
      const id = sel ? String(sel.id) : String(Date.now());
      // Limpar ensaios para manter o payload simples no banco local
      const ensaiosLimpos = ensaios.map((e,i) => ({
        id: i+1,
        nome: e.nome||"",
        espec: e.espec||"",
        unidade: e.unidade||"",
        ref: e.ref||"",
        tipo: e.tipo||"numero",
        casas: e.casas !== undefined ? e.casas : 2,
        multiplos: e.multiplos||false,
      }));
      const material = {
        id,
        nome: montarNome(form) || form.nomeBase.trim(),
        nomeBase: form.nomeBase.trim(),
        apresentacao: form.apresentacao||"",
        origem: form.origem||"",
        linha: form.origem==="Própria" ? (form.linha||"") : "",
        clienteId: form.origem==="Terceiro" ? (form.clienteId||"") : "",
        tipo: form.tipo,
        fornecedorPadrao: form.fornecedorPadrao||"",
        ref: form.ref||"",
        obs: form.obs||"",
        ensaios: ensaiosLimpos,
        fichasTecnicas: fichasTecnicas.filter(f=>f.url||f.fornecedorNome),
        criadoPor: user.name,
        criadoEm: tod(),
        atualizadoEm: tod(),
      };
      await saveCollection("cq_materiais", id, material);
      await auditLog(sel ? "Editou Material CQ" : "Criou Material CQ", "cq_materiais", id, material.nome, sel || null, { nome: material.nome, tipo: material.tipo, fornecedorPadrao: material.fornecedorPadrao });
      toast_(sel?"Material atualizado!":"Material cadastrado!", "green");
      setView("lista"); setSel(null);
      setForm(EMPTY_MAT);
      setEnsaios([]);
      setTemplateSel("");
      setFichasTecnicas([]);
      setIaConfirmada(false);
    } catch(e) {
      alert("Erro ao salvar: " + e.message);
      console.error(e);
    }
  };

  const editarMaterial = (m) => {
    setSel(m);
    setTemplateSel("");
    setForm({ nome:m.nome||"", nomeBase:m.nomeBase||m.nome||"", apresentacao:m.apresentacao||"", origem:m.origem||"", linha:m.linha||"", clienteId:m.clienteId||"", tipo:m.tipo, fornecedorPadrao:m.fornecedorPadrao||"", ref:m.ref||"", obs:m.obs||"" });
    setIaConfirmada(false);
    setEnsaios((m.ensaios||[]).map(e=>({ tipo:"numero", casas:2, multiplos:false, ...e })));
    setFichasTecnicas((m.fichasTecnicas||[]).map(f=>({ id:Date.now()+Math.random(), ...f })));
    setView("editar");
  };

  const delMaterial = async (id) => {
    try {
    if(!confirm("Excluir este material e todos os seus ensaios?")) return;
    const antesM = materiais.find(m => String(m.id) === String(id));
    await deleteFromCollection("cq_materiais", String(id));
    await auditLog("Excluiu Material CQ", "cq_materiais", String(id), antesM?.nome || String(id), antesM, null);
    toast_("Material excluído.", "red");
    } catch(e) {
      toast_(fbErr(e), "red");
      console.error(e);
    }
  };

  if(loading) return <TableSkeleton rows={7} cols={5} />;

  if(view==="lista") {
    return (
    <div>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:"1rem" }}>
        <div style={{ fontSize:13, color:T.text2 }}>{matFiltrados.length} material(is) encontrado(s)</div>
        {podeEditarMat && <button style={s.btnA} onClick={()=>{ setForm(EMPTY_MAT); setEnsaios([]); setFichasTecnicas([]); setSel(null); setTemplateSel(""); setIaConfirmada(false); setView("novo"); }}>+ Novo Material</button>}
      </div>

      {materiais.length===0 ? (
        <div style={{ ...s.card, textAlign:"center", padding:"3rem" }}>
          <div style={{ fontSize:40, marginBottom:"1rem", opacity:.3 }}>🧪</div>
          <div style={{ fontSize:14, color:T.text2, marginBottom:6 }}>Nenhum material cadastrado</div>
          <div style={{ fontSize:12, color:T.text3 }}>Clique em "+ Novo Material" para começar</div>
        </div>
      ) : (
        <>
          <div style={{ position:"relative", marginBottom:12 }}>
            <Inp
              value={buscaMatLista}
              onChange={e=>setBuscaMatLista(e.target.value)}
              placeholder={`🔍 Buscar entre ${materiais.length} materiais por nome, referência, fornecedor ou código...`}
              sx={{ width:"100%", paddingRight:buscaMatLista?34:12 }}
            />
            {buscaMatLista && (
              <button onClick={()=>setBuscaMatLista("")} title="Limpar busca" style={{ position:"absolute", right:8, top:"50%", transform:"translateY(-50%)", background:"transparent", border:"none", color:T.text3, fontSize:16, cursor:"pointer", lineHeight:1 }}>×</button>
            )}
          </div>

          {/* Filtro por tipo */}
          <div style={{ display:"flex", gap:6, flexWrap:"wrap", marginBottom:12 }}>
            {CQ_TIPO_FILTROS.map(t=>(
              <button key={t.id} onClick={()=>setFiltroTipoLista(t.id)} style={{ padding:"4px 14px", fontSize:11, fontWeight:600, borderRadius:20, border:`1px solid ${filtroTipoLista===t.id?T.accent:T.border}`, background:filtroTipoLista===t.id?T.accentDim:"transparent", color:filtroTipoLista===t.id?T.accent:T.text2, cursor:"pointer", transition:"all .15s" }}>{t.label}</button>
            ))}
          </div>

          <Table
            columns={colunasMateriais}
            rows={matFiltrados}
            rowKey={m => m.id}
            perPage={15}
            emptyTitle={buscaMatLista ? `Nenhum material encontrado para "${buscaMatLista}".` : "Nenhum material nesta categoria."}
          />
        </>
      )}
    </div>
  );}

  // Formulário novo/editar
  return (
    <div>
      <div style={{ display:"flex", gap:10, alignItems:"center", marginBottom:"1rem" }}>
        <button style={s.btn} onClick={()=>{ setView("lista"); setSel(null); }}>← Voltar</button>
        <div style={{ fontSize:15, fontWeight:700, color:T.text }}>{!podeEditarMat?"Material":sel?"Editar material":"Novo material"}</div>
      </div>

      {/* Templates */}
      <div style={{ ...s.card, background: T.accentDim, border:`1px solid ${T.accent}33` }}>
        <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", flexWrap:"wrap", gap:10 }}>
          <div style={{ display:"flex", alignItems:"center", gap:10, flex:1, minWidth:240 }}>
            <span style={{ fontSize:16 }}>📋</span>
            <span style={{ fontSize:13, fontWeight:700, color:T.accent }}>Carregar template</span>
            <Sel value={templateSel} onChange={e=>carregarTemplate(e.target.value)} sx={{ flex:1, maxWidth:320 }}>
              <option value="">Selecionar template...</option>
              {templates.map(t=><option key={t.id} value={t.id}>{t.nome}</option>)}
            </Sel>
          </div>
          <div style={{ display:"flex", gap:8, alignItems:"center" }}>
            {podeEditarMat && templates.length > 0 && templateSel && (
              <button style={{ ...s.btnD, fontSize:11, padding:"5px 10px" }} onClick={()=>{ const tpl=templates.find(t=>String(t.id)===String(templateSel)); if(tpl) delTemplate(tpl); }}>🗑️ Excluir template</button>
            )}
            {podeEditarMat && <button style={{ ...s.btn, fontSize:11, padding:"5px 12px", color:T.accent, borderColor:T.accent+"44", background:"transparent" }} onClick={salvarTemplate}>💾 Salvar como template</button>}
          </div>
        </div>
        {templates.length===0 && (
          <div style={{ fontSize:11, color:T.text3, marginTop:8 }}>Nenhum template salvo. Preencha os ensaios e clique em "Salvar como template" para reaproveitar nas próximas criações.</div>
        )}
      </div>

      {/* Dados gerais */}
      <div style={s.card}>
        <SecTitle icon="📦" ch="Dados do material" />
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12 }}>
          <F lbl="Nome base *" tip="Só o que identifica o material, sem linha, quantidade ou fornecedor. Ex: Vitamina C, Celulose Microcristalina." ch={<Inp placeholder="Ex: Vitamina C" value={form.nomeBase} onChange={e=>setF("nomeBase",e.target.value)} />} />
          <F lbl="Apresentação" tip="Quantidade e forma, quando aplicável. Ex: 30 Cápsulas, 60 Comprimidos. Deixe vazio para matéria-prima." ch={<Inp placeholder="Ex: 30 Cápsulas" value={form.apresentacao} onChange={e=>setF("apresentacao",e.target.value)} />} />
          <F lbl="Tipo de material" ch={
            <Sel value={form.tipo} onChange={e=>{ setF("tipo",e.target.value); if(!sel) aplicarSugestoes(e.target.value); }}>
              {Object.keys(ENSAIOS_SUGERIDOS).map(t=><option key={t}>{t}</option>)}
            </Sel>
          }/>
          <F lbl="Origem" tip="Marca própria (Beauty, Verde, etc.) ou produto de cliente terceiro. Deixe em branco para matéria-prima e itens sem linha." ch={
            <Sel value={form.origem} onChange={e=>setF("origem", e.target.value)}>
              <option value="">— (sem linha)</option>
              <option value="Própria">Linha própria</option>
              <option value="Terceiro">Cliente terceiro</option>
            </Sel>
          }/>
          {form.origem==="Própria" && (
            <F lbl="Linha *" ch={
              <Sel value={form.linha} onChange={e=>setF("linha", e.target.value)}>
                <option value="">Selecionar linha...</option>
                {LINHAS.map(l=><option key={l} value={l}>{l}</option>)}
              </Sel>
            }/>
          )}
          {form.origem==="Terceiro" && (
            <F lbl="Cliente terceiro *" ch={
              <Sel value={form.clienteId} onChange={e=>setF("clienteId", e.target.value)}>
                <option value="">Selecionar cliente...</option>
                {clientes.map(c=><option key={c.id} value={c.id}>{c.nome}</option>)}
              </Sel>
            }/>
          )}
          <F lbl="Fornecedor padrão" ch={
            <BuscaFornecedor value={form.fornecedorPadrao} onChange={v=>setF("fornecedorPadrao",v)}
              fornecedores={fornecedores.filter(x=>x.status==="Ativo")}
              extras={[{ value:"Vários", label:"Vários fornecedores" }]} />
          }/>
          <F lbl="Referência / Especificação interna" ch={<Inp placeholder="Ex: EI-MP-001, Farmacopeia Brasileira" value={form.ref} onChange={e=>setF("ref",e.target.value)} />} />
        </div>
        {form.nomeBase.trim() && (
          <div style={{ marginTop:10, padding:"8px 12px", background:T.accentDim, border:`1px solid ${T.accent}44`, borderRadius:8, fontSize:12, color:T.text2 }}>
            Nome que será salvo: <strong style={{ color:T.accent }}>{montarNome(form)||form.nomeBase.trim()}</strong>
          </div>
        )}
        <F lbl="Observações" ch={<TA rows={2} value={form.obs} onChange={e=>setF("obs",e.target.value)} placeholder="Informações adicionais sobre o material..." />} />
      </div>

      {/* Ensaios */}
      <div style={s.card}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:"1rem" }}>
          <SecTitle icon="🔬" ch={`Ensaios (${ensaios.length})`} />
          <div style={{ display:"flex", gap:8 }}>
            <button style={s.btn} onClick={()=>aplicarSugestoes(form.tipo)}>↺ Recarregar sugestões</button>
            <button style={{ ...s.btn, opacity: iaLoading?0.6:1, cursor: iaLoading?"wait":"pointer" }} disabled={iaLoading} onClick={sugerirEnsaiosIA}>{iaLoading ? "⏳ Gerando rascunho..." : "✨ Rascunho IA (ensaios + limites)"}</button>
            <button style={s.btnA} onClick={addEnsaio}><span className="btn-emoji">+ </span>Adicionar ensaio</button>
          </div>
        </div>

        {ensaios.some(e=>e._ia) && (
          <div style={{ marginBottom:12, padding:"10px 12px", background:T.yellow+"18", border:`1px solid ${T.yellow}66`, borderRadius:8 }}>
            <div style={{ fontSize:12, color:T.text, fontWeight:600, marginBottom:6 }}>⚠ Limites e referências gerados por IA — rascunho não verificado</div>
            <div style={{ fontSize:11, color:T.text2, marginBottom:8, lineHeight:1.5 }}>
              A IA pode errar limites e citar referências inexistentes. Confira cada ensaio marcado contra a monografia oficial vigente (Farmacopeia Brasileira, USP, etc.) e corrija o campo Especificação e Referência antes de salvar.
            </div>
            <label style={{ display:"flex", alignItems:"center", gap:8, fontSize:12, color:T.text, cursor:"pointer" }}>
              <input type="checkbox" checked={iaConfirmada} onChange={e=>setIaConfirmada(e.target.checked)} />
              Confirmo que verifiquei os limites e referências sugeridos na fonte oficial.
            </label>
          </div>
        )}

        {ensaios.length===0 ? (
          <div style={{ textAlign:"center", padding:"2rem", color:T.text3, fontSize:13 }}>
            Selecione o tipo acima para carregar sugestões ou adicione manualmente
          </div>
        ) : (
          <div>
            {/* Header */}
            <div style={{ display:"grid", gridTemplateColumns:"2fr 2fr 1fr 1fr 120px 60px 36px", gap:6, padding:"6px 8px", fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase", letterSpacing:".06em", marginBottom:4 }}>
              <span>Ensaio *</span><span>Especificação</span><span>Unidade</span><span>Referência</span><span>Tipo de resultado</span><span>Casas dec.</span><span></span>
            </div>
            {ensaios.map((e,i)=>(
              <div key={e.id} style={{ marginBottom:8, background:T.surf, borderRadius:8, border:`1px solid ${e._ia?T.yellow+"88":T.border}`, borderLeft:e._ia?`3px solid ${T.yellow}`:`1px solid ${T.border}`, padding:"8px" }}>
                {e._ia && <div style={{ fontSize:10, color:T.yellow, fontWeight:700, marginBottom:4 }}>⚠ Rascunho IA — verificar na monografia</div>}
                <div style={{ display:"grid", gridTemplateColumns:"2fr 2fr 1fr 1fr 120px 60px 36px", gap:6, alignItems:"center" }}>
                  <Inp placeholder="Ex: pH, Umidade, Aspecto..." value={e.nome} onChange={ev=>updEnsaio(e.id,"nome",ev.target.value)} sx={{ fontSize:12 }}/>
                  <Inp placeholder="Ex: 5,0–7,0 ou Conforme padrão" value={e.espec} onChange={ev=>updEnsaio(e.id,"espec",ev.target.value)} sx={{ fontSize:12 }}/>
                  <Inp placeholder="Ex: %, pH" value={e.unidade} onChange={ev=>updEnsaio(e.id,"unidade",ev.target.value)} sx={{ fontSize:12 }} data-auto-capitalize="off" data-autocorrect="simbolos"/>
                  <Inp placeholder="Ex: EI-001" value={e.ref||""} onChange={ev=>updEnsaio(e.id,"ref",ev.target.value)} sx={{ fontSize:12 }}/>
                  <Sel value={e.tipo||"numero"} onChange={ev=>updEnsaio(e.id,"tipo",ev.target.value)} sx={{ fontSize:11, padding:"5px 6px" }}>
                    <option value="numero">🔢 Numérico</option>
                    <option value="conforme">✓/✗ Conforme</option>
                    <option value="texto">📝 Texto livre</option>
                  </Sel>
                  <Sel value={String(e.casas!==undefined?e.casas:2)} onChange={ev=>updEnsaio(e.id,"casas",parseInt(ev.target.value))} disabled={e.tipo!=="numero"} sx={{ fontSize:11, padding:"5px 6px", opacity:e.tipo!=="numero"?.4:1 }}>
                    <option value="0">0</option>
                    <option value="1">1</option>
                    <option value="2">2</option>
                    <option value="3">3</option>
                    <option value="4">4</option>
                  </Sel>
                  <button onClick={()=>delEnsaio(e.id)} style={{ background:"#ff4f6a18", border:"1px solid #ff4f6a33", color:"#ff4f6a", borderRadius:6, cursor:"pointer", width:32, height:32, display:"flex", alignItems:"center", justifyContent:"center", fontSize:14, fontFamily:"inherit" }}>✕</button>
                </div>
                {e.tipo==="numero" && (
                  <div style={{ marginTop:6, display:"flex", alignItems:"center", gap:6, paddingLeft:2 }}>
                    <input type="checkbox" id={`mult-${e.id}`} checked={!!e.multiplos} onChange={ev=>updEnsaio(e.id,"multiplos",ev.target.checked)} style={{ accentColor:T.accent, width:14, height:14 }}/>
                    <label htmlFor={`mult-${e.id}`} style={{ fontSize:11, color:T.text2, cursor:"pointer" }}>Permite lançamento de múltiplos valores (calcula média automaticamente)</label>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Fichas Técnicas */}
      <div style={s.card}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:"1rem" }}>
          <SecTitle icon="📄" ch={`Fichas Técnicas (${fichasTecnicas.length})`} />
          <button style={s.btnA} onClick={addLinhaFicha}><span className="btn-emoji">+ </span>Adicionar ficha</button>
        </div>
        {fichasTecnicas.length===0 ? (
          <div style={{ textAlign:"center", padding:"1.5rem", color:T.text3, fontSize:13 }}>Nenhuma ficha técnica anexada. Clique em "+ Adicionar ficha" para começar.</div>
        ) : (
          <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
            {fichasTecnicas.map(f=>(
              <div key={f.id} style={{ display:"grid", gridTemplateColumns:"1fr 1fr auto auto", gap:8, alignItems:"center", background:T.surf, border:`1px solid ${T.border}`, borderRadius:8, padding:"8px 10px" }}>
                <BuscaFornecedor value={f.fornecedorNome} onChange={v=>updLinhaFicha(f.id,"fornecedorNome",v)}
                  fornecedores={fornecedores.filter(x=>x.status==="Ativo")}
                  extras={[{ value:"Outro", label:"Outro" }]} />
                {f.url ? (
                  <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                    <span style={{ fontSize:12, color:T.accent, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", flex:1 }} title={f.nome}>📎 {f.nome}</span>
                    <button onClick={e=>{ if (abreNoNavegador({ name: f.nome })) abrirAnexo(e, { url: f.url, name: f.nome }); else window.open(f.url,"_blank","noopener,noreferrer"); }} style={{ ...s.btn, padding:"3px 8px", fontSize:11, color:T.accent, whiteSpace:"nowrap" }}>👁 Ver</button>
                  </div>
                ) : (
                  <label style={{ ...s.btn, padding:"5px 12px", fontSize:11, cursor:"pointer", display:"inline-flex", alignItems:"center", gap:4 }}>
                    {ftUploading===f.id ? "Enviando..." : "📎 Anexar PDF"}
                    <input type="file" accept=".pdf,image/*" style={{ display:"none" }} disabled={ftUploading===f.id} onChange={e=>uploadFicha(f.id, e.target.files[0])} />
                  </label>
                )}
                {f.url ? (
                  <label style={{ ...s.btn, padding:"5px 10px", fontSize:11, cursor:"pointer", display:"inline-flex", alignItems:"center", gap:4 }}>
                    {ftUploading===f.id ? "..." : "↺ Trocar"}
                    <input type="file" accept=".pdf,image/*" style={{ display:"none" }} disabled={ftUploading===f.id} onChange={e=>uploadFicha(f.id, e.target.files[0])} />
                  </label>
                ) : <div />}
                <button onClick={()=>delLinhaFicha(f.id)} style={{ background:"#ff4f6a18", border:"1px solid #ff4f6a33", color:"#ff4f6a", borderRadius:6, cursor:"pointer", width:32, height:32, display:"flex", alignItems:"center", justifyContent:"center", fontSize:14, fontFamily:"inherit" }}>✕</button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={{ display:"flex", gap:10, justifyContent:"flex-end", paddingBottom:"1rem" }}>
        <button style={s.btn} onClick={()=>{ setView("lista"); setSel(null); }}>{podeEditarMat ? "Cancelar" : "Voltar"}</button>
        {podeEditarMat
          ? <button style={s.btnA} onClick={salvar}><span className="btn-emoji">💾 </span>Salvar material →</button>
          : <span style={{ fontSize:12, color:T.text3, alignSelf:"center" }}>Somente leitura — alterar material exige a permissão "Criar / editar material CQ".</span>}
      </div>
    </div>
  );
}

export function CQAnalisesTab({ user, users = [], toast_, fornecedores, setTab, perm, auditLog, rncs = [], setRncPrefill, config = {} }) {
  // Mesma regra do servidor (server/regrasCQ.js): lançar/editar em aberto = lancarAnalise;
  // aprovar disposição = aprovarAnalise; mexer em análise já aprovada = editarAnalise.
  const pode = k => user?.role === "admin" || !!perm?.(k);
  const podeLancar = pode("lancarAnalise");
  const podeAprovar = pode("aprovarAnalise");
  const podeMexer = a => a?.aprovacaoDisposicao ? pode("editarAnalise") : (podeLancar || pode("editarAnalise"));
  const T = useTheme(); const s = useS();
  const [materiais, setMateriais] = useState([]);
  const [analises, setAnalises] = useState([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState("lista");
  const [selAnalise, setSelAnalise] = useState(null);

  // Form
  const [matSel, setMatSel] = useState(null);
  const [form, setForm] = useState({ fornecedor:"", lote:"", qtdRecebidaValor:"", qtdRecebidaUnidade:"kg", qtdRecebida:"", nf:"", dataRecebimento:tod(), dataAnalise:tod(), resp:user.name, obs:"", temFabricante:false, fabricante:"" });
  const [filtroTipo, setFiltroTipo] = useState("Todos");
  const [buscaMat, setBuscaMat] = useState("");
  const [filtroTexto, setFiltroTexto] = useState("");
  const [filtroConc, setFiltroConc] = useState("Todos");
  const [resultados, setResultados] = useState([]);
  const [coa, setCoa] = useState(null);
  const [coaUploading, setCoaUploading] = useState(false);
  const [modalLancar, setModalLancar] = useState(false);
  const topoFormRef = useRef(null);
  const setF = (k,v) => setForm(p=>({...p,[k]:v}));

  useEffect(()=>{
    const u1 = subscribeCollection("cq_materiais", list=>{ setMateriais(list.sort((a,b)=>(a.nome||"").localeCompare(b.nome||""))); });
    const u2 = subscribeCollection("cq_analises", list=>{ setAnalises(list.sort((a,b)=>(b.criadoTs||0)-(a.criadoTs||0))); setLoading(false); });
    const t = setTimeout(()=>setLoading(false), 3000);
    return ()=>{ u1(); u2(); clearTimeout(t); };
  },[]);

  const selecionarMaterial = (mat) => {
    setMatSel(mat);
    // Ensaio sem id (material importado/gravado fora do editor) ganha um: sem ele, editar
    // uma linha alteraria todas as outras sem id ao mesmo tempo.
    setResultados((mat.ensaios||[]).map((e,i)=>({ tipo:"numero", casas:2, multiplos:false, ...e, id: e.id != null ? e.id : `ensaio-${i}`, resultado:"", conforme:null, obs:"" })));
    if(mat.fornecedorPadrao && mat.fornecedorPadrao!=="Vários") escolherFornecedor(mat.fornecedorPadrao, mat.id);
  };

  // Fornecedor escolhido: se o mesmo material já veio desse fornecedor com outro fabricante,
  // pré-preenche o fabricante (distribuidor costuma revender o mesmo). Não apaga o que já foi digitado.
  const escolherFornecedor = (v, materialId = matSel?.id) => {
    const sug = fabricanteSugerido(analises, materialId, v);
    setForm(p => ({ ...p, fornecedor: v, ...(sug && !String(p.fabricante||"").trim() ? { temFabricante: true, fabricante: sug } : {}) }));
  };

  const updRes = (id,k,v) => setResultados(p=>p.map(r=>r.id===id?{...r,[k]:v}:r));

  const [multiplosState, setMultiplosState] = useState({});
  const toggleMultiplos = (id) => setMultiplosState(p=>({...p,[id]:{aberto:!p[id]?.aberto,valores:p[id]?.valores||["","","","",""]}}));
  const updValorMultiplo = (id,idx,val) => setMultiplosState(p=>({...p,[id]:{...p[id],valores:p[id].valores.map((v,i)=>i===idx?val:v)}}));
  const aplicarMedia = (id,casas) => { const vals=multiplosState[id]?.valores||[]; const media=calcMedia(vals,casas); if(media){updRes(id,"resultado",media);setMultiplosState(p=>({...p,[id]:{...p[id],aberto:false}}));} };

  const fmtNum = (val, casas) => {
    const n = parseFloat(String(val).replace(",","."));
    if (isNaN(n)) return val;
    return n.toFixed(casas).replace(".",",");
  };
  const calcMedia = (valores, casas) => {
    const nums = valores.map(v=>parseFloat(String(v).replace(",","."))).filter(n=>!isNaN(n));
    if (!nums.length) return "";
    return (nums.reduce((a,b)=>a+b,0)/nums.length).toFixed(casas).replace(".",",");
  };

  const uploadCOA = async (file) => {
    if(!file) return;
    setCoaUploading(true);
    try {
      const r = await uploadStoredFile(file);
      setCoa(r); toast_("COA anexado!", "green");
    }
    catch { toast_("Erro ao enviar COA.", "red"); }
    setCoaUploading(false);
  };

  const getNCs = () => resultados.filter(r => r.conforme === false);

  const fornecedoresAtivos = fornecedores.filter(x=>x.status==="Ativo");
  const sugestoesForn = sugestoesDoMaterial(matSel, analises, fornecedoresAtivos);

  // Trocar de material refaz a lista de ensaios: o que já foi lançado se perde, então pergunta antes.
  const trocarMaterial = () => {
    const lancados = resultados.some(r => r.resultado !== "" || r.conforme !== null || r.obs);
    if (lancados && !window.confirm("Trocar o material descarta os resultados já lançados. Continuar?")) return;
    setMatSel(null); setResultados([]); setMultiplosState({});
  };

  // Lançamento pelo teclado: Enter anda para a próxima parada (valor → conformidade → próximo
  // ensaio), Shift+Enter volta; na conformidade, C/N marcam e já avançam. Depois do último
  // ensaio o foco vai para o Salvar.
  const [paradaFoco, setParadaFoco] = useState(null);
  const focarParada = (p) => {
    const alvo = p ? `${p.idx}-${p.campo}` : "salvar";
    const el = document.querySelector(`[data-cq-parada="${alvo}"]`);
    if (el) { el.focus(); if (el.select) el.select(); }
  };
  const andar = (e, idx, campo) => {
    const passo = e.shiftKey ? -1 : 1;
    const prox = proximaParada(resultados, idx, campo, passo);
    if (!prox && passo < 0) return;
    focarParada(prox);
  };
  const teclaNoValor = (e, idx) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    andar(e, idx, "res");
  };
  const teclaNaConformidade = (e, idx) => {
    if (e.key === "Enter") { e.preventDefault(); andar(e, idx, "conf"); return; }
    const v = conformidadeDaTecla(e.key);
    if (v === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    updRes(resultados[idx].id, "conforme", v);
    if (v !== null) focarParada(proximaParada(resultados, idx, "conf", 1));
  };

  const salvar = async () => {
    try {
    if(!matSel) { alert("Selecione o material."); return; }
    const errFab = erroFabricante(form);
    if(errFab) { toast_(errFab, "red"); document.getElementById("cq-fabricante")?.focus(); return; }
    const ncs = getNCs();
    if(ncs.length > 0) {
      const confirma = window.confirm(
        `⚠️ ATENÇÃO!\n\n${ncs.length} ensaio(s) estão NÃO CONFORMES:\n${ncs.map(n=>`• ${n.nome}: ${n.resultado}`).join("\n")}\n\nDeseja salvar mesmo assim?`
      );
      if(!confirma) return;
    }
    const reprovado = ncs.length > 0;
    const isEditando = selAnalise?._editando === true;
    const num = isEditando ? (selAnalise.num || `RA-${new Date().getFullYear()}-${String(analises.length+1).padStart(3,"0")}`) : `RA-${new Date().getFullYear()}-${String(analises.length+1).padStart(3,"0")}`;
    const { _editando: _ed, ...baseAnalise } = isEditando ? selAnalise : {};
    const identidadeAnterior = isEditando ? montarIdentidadeAnalista(selAnalise, users) : null;
    const analise = {
      ...baseAnalise,
      id: isEditando ? selAnalise.id : Date.now(), num,
      materialId: matSel.id, materialNome: matSel.nome, materialTipo: matSel.tipo,
      // Código interno (referência do Areco) gravado no registro; ao editar, mantém o gravado.
      materialReferencia: (isEditando && selAnalise.materialReferencia) || referenciaDoMaterial(materiais.find(m => String(m.id) === String(matSel.id)) || matSel),
      ...form,
      // Fabricante só quando o fornecedor não é o fabricante; a marca da tela não é gravada.
      fabricante: fabricanteParaGravar(form), temFabricante: undefined,
      qtdRecebida: fmtQtd(form.qtdRecebidaValor, form.qtdRecebidaUnidade),
      resultados, coa,
      conclusao: reprovado ? "Reprovado" : resultados.some(r=>r.conforme===null&&r.resultado==="") ? "Pendente" : "Aprovado",
      respCargo: isEditando ? identidadeAnterior.cargo : (user.cargo || ""), respRegistro: isEditando ? identidadeAnterior.registroProfissional : (user.crf || ""),
      respEmail: isEditando ? identidadeAnterior.email : (user.email || ""), respUserId: isEditando ? identidadeAnterior.userId : (user.uid || user.id || ""),
      criadoPor: isEditando ? selAnalise.criadoPor : user.name, criadoEm: isEditando ? selAnalise.criadoEm : tod(), criadoTs: isEditando ? selAnalise.criadoTs : Date.now(),
      atualizadoPor: isEditando ? user.name : undefined, atualizadoEm: isEditando ? tod() : undefined,
    };
    await saveCollection("cq_analises", String(analise.id), analise);
    await auditLog(isEditando ? "Editou Análise CQ" : "Criou Análise CQ", "cq_analises", String(analise.id), `${num} — ${analise.materialNome}`, isEditando ? selAnalise : null, { num, material: analise.materialNome, conclusao: analise.conclusao, lote: analise.lote, editadoPor: user.name });
    toast_(`${num} salva!`, "green");
    if(reprovado && window.confirm("Material REPROVADO! Deseja abrir uma RNC automaticamente?")) {
      const duplicata = rncs.find(r => r.origemAnalise === num);
      if(duplicata) {
        alert(`Já existe uma RNC para esta análise (${duplicata.num})`);
      } else {
        setRncPrefill({ origemAnalise: num, produto: matSel?.nome || "", produtoReferencia: analise.materialReferencia || "", fornecedor: form.fornecedor, lote: form.lote, detector: user.name, tipo: "Matéria-prima" });
        setTab("nova");
      }
    }
    setView("lista");
    setModalLancar(false);
    setMatSel(null);
    setSelAnalise(null);
    setForm({ fornecedor:"", lote:"", qtdRecebidaValor:"", qtdRecebidaUnidade:"kg", qtdRecebida:"", nf:"", dataRecebimento:tod(), dataAnalise:tod(), resp:user.name, obs:"", temFabricante:false, fabricante:"" });
    setResultados([]); setCoa(null);
    } catch(e) {
      toast_(e.message, "red");
      console.error(e);
    }
  };

  const editarAnalise = async (a) => {
    if (!podeMexer(a)) { toast_(a.aprovacaoDisposicao ? "Análise com disposição aprovada: editar exige a permissão \"Editar análise aprovada\"." : "Você não tem permissão para lançar ou editar análise.", "red"); return; }
    // Load the material to get ensaio definitions
    const mat = materiais.find(m => (a.materialId != null && String(m.id) === String(a.materialId)) || m.nome === a.materialNome);
    if (mat) {
      setMatSel(mat);
      const lista = mat.ensaios || [];
      setResultados(lista.map((e,i) => {
        const res = (a.resultados||[]).find(r => r.nome === e.nome || r.id === e.id) || {};
        return { ...e, id:i, resultado:res.resultado||"", conforme:res.conforme!=null?res.conforme:null, obs:res.obs||"", tipo:e.tipo||"numero", casas:e.casas!==undefined?e.casas:2, multiplos:e.multiplos||false };
      }));
    } else {
      // Material não encontrado (ex.: excluído): material sintético para o salvar funcionar.
      setMatSel({ id:a.materialId, nome:a.materialNome, tipo:a.materialTipo });
      setResultados((a.resultados||[]).map((r,i)=>({ ...r, id:i })));
    }
    const _q = parseQtd(a.qtdRecebida);
    setForm({ fornecedor:a.fornecedor||"", lote:a.lote||"", qtdRecebidaValor: a.qtdRecebidaValor || _q.valor, qtdRecebidaUnidade: a.qtdRecebidaUnidade || _q.unidade, qtdRecebida:a.qtdRecebida||"", nf:a.nf||"", dataRecebimento:a.dataRecebimento||tod(), dataAnalise:a.dataAnalise||tod(), resp:a.resp||user.name, obs:a.obs||"", temFabricante:!!a.fabricante, fabricante:a.fabricante||"" });
    setCoa(a.coa||null);
    setSelAnalise({ ...a, _editando: true });
    setModalLancar(true);
    toast_("Editando análise — salve para registrar as alterações.", "green");
  };

  const aprovarDisposicaoAnalise = async (a) => {
    try {
    if (a.aprovacaoDisposicao) return;
    if (config?.aprovadorDiferenteAnalista && mesmoAnalista(a, user)) {
      toast_("A configuração exige que o aprovador seja diferente do analista que executou.", "red");
      return;
    }
    const aprov = montarAprovacaoDisposicao(user, a.conclusao);
    const atualizada = { ...a, aprovacaoDisposicao: aprov };
    await saveCollection("cq_analises", String(a.id), atualizada);
    await auditLog("Aprovou disposição CQ", "cq_analises", String(a.id), `${a.num} — ${a.materialNome}`, null, { conclusao: aprov.conclusao, aprovadoPor: aprov.nome });
    setSelAnalise(atualizada);
    toast_("Disposição aprovada!", "green");
    } catch(e) {
      toast_(e.message, "red");
      console.error(e);
    }
  };

  const delAnalise = async (id) => {
    try {
    if(!confirm("Excluir esta análise?")) return;
    const antesA = analises.find(a => String(a.id) === String(id));
    await deleteFromCollection("cq_analises", String(id));
    await auditLog("Excluiu Análise CQ", "cq_analises", String(id), antesA?.num || String(id), antesA, null);
    setSelAnalise(null); toast_("Análise excluída.", "red");
    } catch(e) {
      toast_(e.message, "red");
      console.error(e);
    }
  };

  // Código interno da análise: o gravado; nas análises anteriores a este campo, o do material.
  const referenciaDaAnalise = (a) => a?.materialReferencia || referenciaDoMaterial(materiais.find(m => a?.materialId != null && String(m.id) === String(a.materialId)));

  const exportRA = (a) => abrirRA_PDF({
    num: a.num,
    dataAnalise: a.dataAnalise,
    identFields: [
      { label: "Material", value: a.materialNome },
      { label: "Código interno", value: referenciaDaAnalise(a) },
      { label: "Tipo", value: a.materialTipo },
      { label: "Fornecedor", value: a.fornecedor },
      ...(a.fabricante ? [{ label: "Fabricante", value: escHtml(a.fabricante) }] : []),
      { label: "Lote", value: a.lote },
      { label: "Qtd. Recebida", value: a.qtdRecebida },
      { label: "Nota Fiscal", value: a.nf },
      { label: "Data Recebimento", value: fmt(a.dataRecebimento) },
      { label: "Data Análise", value: fmt(a.dataAnalise) },
      { label: "Analista", value: montarIdentidadeAnalista(a, users).nome },
    ],
    tableHead: `<tr><th>Ensaio</th><th>Especificação</th><th>Resultado</th><th>Unidade</th><th>Referência</th><th>Situação</th></tr>`,
    tableRows: (a.resultados || []).map(r => `<tr><td><strong>${r.nome}</strong></td><td>${r.espec || "—"}</td><td>${r.resultado || "—"}</td><td>${r.unidade || "—"}</td><td>${r.ref || "—"}</td><td>${r.conforme === true ? '<span class="ra-conf">✓ Conforme</span>' : r.conforme === false ? '<span class="ra-nconf">✗ N.C.</span>' : '<span class="ra-pend">—</span>'}</td></tr>`).join(""),
    extraSecoes: obsDosEnsaiosHTML(a.resultados) + obsGeraisHTML(a.obs),
    conclusao: a.conclusao,
    coa: a.coa,
    selo: {
      resp: montarIdentidadeAnalista(a, users),
      respCtx: `ANALISE|${a.num || a.id || ""}`,
    },
    disp: a.aprovacaoDisposicao ? {
      ass: { nome: a.aprovacaoDisposicao.nome, cargo: a.aprovacaoDisposicao.cargo, registroProfissional: a.aprovacaoDisposicao.registro, timestamp: a.aprovacaoDisposicao.timestamp },
      ctx: `ANALISE-DISP|${a.num || a.id || ""}`,
    } : null,
  });

  const analiseFiltradas = analises.filter(a=>{
    const textoOk = !filtroTexto || (a.materialNome||"").toLowerCase().includes(filtroTexto.toLowerCase()) || referenciaDaAnalise(a).toLowerCase().includes(filtroTexto.toLowerCase()) || (a.num||"").toLowerCase().includes(filtroTexto.toLowerCase()) || (a.lote||"").toLowerCase().includes(filtroTexto.toLowerCase()) || (a.fabricante||"").toLowerCase().includes(filtroTexto.toLowerCase()) || (a.fornecedor||"").toLowerCase().includes(filtroTexto.toLowerCase());
    const concOk = filtroConc==="Todos" || a.conclusao===filtroConc;
    return textoOk && concOk;
  });
  const colunasAnalises = [
    { key: "num", label: "Nº RA", render: a => <span style={{ fontWeight: 700, color: T.accent }}>{a.num}</span> },
    { key: "materialNome", label: "Material" },
    { key: "materialReferencia", label: "Cód. interno", accessor: a => referenciaDaAnalise(a) || "—" },
    { key: "fornecedor", label: "Fornecedor", accessor: a => a.fornecedor || "—", render: a => a.fabricante
      ? <span>{a.fornecedor || "—"}<div style={{ fontSize: 11, color: T.text3 }}>Fab.: {a.fabricante}</div></span>
      : (a.fornecedor || "—") },
    { key: "lote", label: "Lote", accessor: a => a.lote || "—" },
    { key: "dataAnalise", label: "Data", render: a => fmt(a.dataAnalise) },
    { key: "resp", label: "Analista" },
    { key: "conclusao", label: "Conclusão", render: a => {
      const cc = a.conclusao;
      const c = cc === "Aprovado" ? "#2ab84a" : cc === "Reprovado" ? "#ff4f6a" : "#ffd166";
      return <span style={{ fontSize: 11, fontWeight: 700, color: c, background: `${c}18`, padding: "3px 10px", borderRadius: 20 }}>
        {cc === "Aprovado" ? "✅ Aprovado" : cc === "Reprovado" ? "❌ Reprovado" : "⏳ Pendente"}
      </span>;
    } },
    { key: "acoes", label: "", sortable: false, render: a => (
      <button style={{ ...s.btn, padding: "4px 8px", fontSize: 11, color: "#ff8c42", borderColor: "#ff8c4233", background: "#ff8c4212" }} onClick={e => { e.stopPropagation(); exportRA(a); }}><span className="btn-emoji">📄 </span>PDF</button>
    ) },
  ];

  if(loading) return <TableSkeleton rows={7} cols={7} />;

  // ── NOVA ANÁLISE ──
  const renderNovaForm = (modo="page") => (
    <div ref={modo==="page" ? topoFormRef : undefined}>
      {modo==="page" && (
      <div style={{ display:"flex", gap:10, alignItems:"center", marginBottom:"1rem" }}>
        <button style={s.btn} onClick={()=>{ setView("lista"); setSelAnalise(null); }}>← Voltar</button>
        <div style={{ fontSize:15, fontWeight:700, color:T.text }}>Nova Ficha de Análise</div>
      </div>
      )}

      {modo==="page" && matSel && (
        // Material escolhido: a grade recolhe numa faixa e o formulário sobe para o topo.
        <div style={{ ...s.card, display:"flex", alignItems:"center", gap:12, padding:"10px 14px", borderColor:T.accent+"55", background:T.accentDim }}>
          <span style={{ fontSize:20 }}>📦</span>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase", letterSpacing:".05em" }}>Material</div>
            <div style={{ fontSize:14, fontWeight:700, color:T.accent, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{matSel.nome}</div>
            <div style={{ fontSize:11, color:T.text2 }}>{[referenciaDaAnalise({ materialId: matSel.id, materialReferencia: selAnalise?.materialReferencia }) && `cód. ${referenciaDaAnalise({ materialId: matSel.id, materialReferencia: selAnalise?.materialReferencia })}`, matSel.tipo, `${matSel.ensaios?.length||0} ensaios`].filter(Boolean).join(" · ")}</div>
          </div>
          <button style={s.btn} onClick={trocarMaterial}>↺ Trocar material</button>
        </div>
      )}

      {modo==="page" && !matSel && (<>
      {/* Seleção do material */}
      <div style={s.card}>
        <SecTitle icon="📦" ch="Selecionar material" />
        {materiais.length===0 ? (
          <div style={{ color:T.text3, fontSize:13, padding:"1rem", textAlign:"center" }}>
            Nenhum material cadastrado. Cadastre um material em <strong>CQ — Materiais</strong> primeiro.
          </div>
        ) : ((() => {
          const termo = buscaMat.trim();
          const matFiltrados = materiais
            .filter(m => filtroTipo==="Todos" || materialBucket(m)===filtroTipo)
            .filter(m => matchesMaterialSearch(m, termo));
          return (
            <>
              <div style={{ position:"relative", marginBottom:12 }}>
                <Inp
                  value={buscaMat}
                  onChange={e=>setBuscaMat(e.target.value)}
                  placeholder={`🔍 Buscar entre ${materiais.length} materiais (digite parte do nome)...`}
                  sx={{ width:"100%", paddingRight:buscaMat?34:12 }}
                />
                {buscaMat && (
                  <button onClick={()=>setBuscaMat("")} title="Limpar" style={{ position:"absolute", right:8, top:"50%", transform:"translateY(-50%)", background:"transparent", border:"none", color:T.text3, fontSize:16, cursor:"pointer", lineHeight:1 }}>×</button>
                )}
              </div>
              <div style={{ display:"flex", gap:6, flexWrap:"wrap", marginBottom:12 }}>
                {CQ_TIPO_FILTROS.map(t=>(
                  <button key={t.id} onClick={()=>setFiltroTipo(t.id)} style={{ padding:"4px 12px", fontSize:11, fontWeight:600, borderRadius:20, border:`1px solid ${filtroTipo===t.id?T.accent:T.border}`, background:filtroTipo===t.id?T.accentDim:"transparent", color:filtroTipo===t.id?T.accent:T.text2, cursor:"pointer", transition:"all .15s" }}>{t.label}</button>
                ))}
              </div>
              {termo && <div style={{ fontSize:11, color:T.text3, marginBottom:8 }}>{matFiltrados.length} resultado{matFiltrados.length!==1?"s":""} para "{buscaMat}"</div>}
              <div className="kpi-grid" style={{ display:"grid", gridTemplateColumns:"repeat(3,1fr)", gap:10 }}>
                {matFiltrados.map(m=>(
                  <div key={m.id} onClick={()=>{ selecionarMaterial(m); topoFormRef.current?.scrollIntoView({ block:"start" }); }} style={{ padding:"12px", background: matSel?.id===m.id?T.accentDim:T.surf, border:`1px solid ${matSel?.id===m.id?T.accent+"55":T.border}`, borderRadius:10, cursor:"pointer", transition:"all .15s" }}>
                    <div style={{ fontSize:13, fontWeight:600, color:matSel?.id===m.id?T.accent:T.text }}>{m.nome}</div>
                    <div style={{ fontSize:11, color:T.text2, marginTop:2 }}>{m.tipo}</div>
                    <div style={{ fontSize:10, color:T.text3, marginTop:2 }}>{[referenciaDoMaterial(m) && `cód. ${referenciaDoMaterial(m)}`, `${m.ensaios?.length||0} ensaios`].filter(Boolean).join(" · ")}</div>
                  </div>
                ))}
                {matFiltrados.length===0 && <div style={{ gridColumn:"1/-1", textAlign:"center", color:T.text3, fontSize:13, padding:"1rem" }}>{termo ? `Nenhum material encontrado para "${buscaMat}".` : "Nenhum material nesta categoria."}</div>}
              </div>
            </>
          );
        })())}
      </div>
      </>)}

      {matSel && <>
        {/* Dados do recebimento */}
        <div style={s.card}>
          <SecTitle icon="🚚" ch="Dados do recebimento" />
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:12 }}>
            <F lbl="Fornecedor" ch={
              <BuscaFornecedor value={form.fornecedor} onChange={v=>escolherFornecedor(v)}
                fornecedores={fornecedoresAtivos}
                sugestoes={sugestoesForn}
                extras={[{ value:"Outro", label:"Outro" }]} />
            }/>
            <F lbl="Nº do lote" ch={<Inp placeholder="Ex: LOT-2026-001" value={form.lote} onChange={e=>setF("lote",e.target.value)} />} />
            <F lbl="Qtd. recebida" ch={
              <div style={{ display:"flex", gap:6 }}>
                <Inp type="number" step="any" min="0" placeholder="Ex: 25" sx={{ flex:2 }} value={form.qtdRecebidaValor} onChange={e=>setF("qtdRecebidaValor",e.target.value)} />
                <Sel sx={{ flex:1, minWidth:80 }} value={form.qtdRecebidaUnidade} onChange={e=>setF("qtdRecebidaUnidade",e.target.value)}>
                  {UNIDADES_RECEBIMENTO.map(u => <option key={u} value={u}>{u}</option>)}
                </Sel>
              </div>
            } />
            <F lbl="Nota Fiscal" ch={<Inp placeholder="Ex: NF 12345" value={form.nf} onChange={e=>setF("nf",e.target.value)} />} />
            <F lbl="Data recebimento" ch={<Inp type="date" value={form.dataRecebimento} onChange={e=>setF("dataRecebimento",e.target.value)} />} />
            <F lbl="Data análise" ch={<Inp type="date" value={form.dataAnalise} onChange={e=>setF("dataAnalise",e.target.value)} />} />
            <F lbl="Analista" ch={<div style={{ fontSize:13, color:T.text2, padding:"8px 0", fontWeight:500 }}>{user?.name || "—"}{user?.cargo ? ` — ${user.cargo}` : ""}</div>} />
          </div>
          {/* Fabricante: só quando o fornecedor é distribuidor (não fabricou o material). */}
          <div style={{ marginTop:12, display:"flex", flexWrap:"wrap", alignItems:"center", gap:12 }}>
            <label style={{ display:"flex", alignItems:"center", gap:8, fontSize:13, color:T.text, cursor:"pointer" }}>
              <input type="checkbox" checked={!!form.temFabricante}
                onChange={e=>{ const on = e.target.checked; setF("temFabricante", on); if(on) setTimeout(()=>document.getElementById("cq-fabricante")?.focus(), 0); }} />
              O fornecedor não é o fabricante (distribuidor)
            </label>
            {form.temFabricante && (
              <div style={{ flex:"1 1 280px", maxWidth:420 }}>
                <Inp id="cq-fabricante" placeholder="Nome do fabricante *" value={form.fabricante||""} onChange={e=>setF("fabricante",e.target.value)}
                  sx={erroFabricante(form) ? { borderColor:"#ff4f6a" } : undefined} />
              </div>
            )}
          </div>
        </div>

        {/* Resultados */}
        <div style={s.card}>
          <SecTitle icon="🔬" ch={`Resultados — ${matSel.nome}`} />
          <div style={{ fontSize:11, color:T.text3, marginBottom:8 }}>
            ⌨️ Pelo teclado: digite o valor e <strong>Enter</strong> · na conformidade, <strong>C</strong> conforme, <strong>N</strong> não conforme (já vai para o próximo ensaio) · <strong>Shift+Enter</strong> volta
          </div>
          <div style={{ overflowX:"auto" }}>
            <table style={{ width:"100%", borderCollapse:"collapse" }}>
              <thead><tr style={{ background:T.surf }}>
                {["Ensaio","Especificação","Resultado (livre)","Un.","Referência","Conforme?","Obs."].map(h=>(
                  <th key={h} style={{ padding:"8px 10px", fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase", textAlign:"left", borderBottom:`1px solid ${T.border}`, whiteSpace:"nowrap" }}>{h}</th>
                ))}
              </tr></thead>
              <tbody>
                {resultados.map((r,i)=>(
                  <tr key={r.id} style={{ background: paradaFoco?.startsWith(`${i}-`) ? T.accentDim : i%2===0?T.card:T.surf, borderLeft: r.conforme===false?"3px solid #ff4f6a":r.conforme===true?"3px solid #2ab84a":"3px solid transparent" }}>
                    <td style={{ padding:"8px 10px", fontSize:12, fontWeight:600, color:T.text, whiteSpace:"nowrap" }}>{r.nome}</td>
                    <td style={{ padding:"8px 10px", fontSize:11, color:T.text2 }}>{r.espec||"—"}</td>
                    <td style={{ padding:"8px 8px" }}>
                      {r.tipo==="conforme" ? (
                        <div style={{ display:"flex", gap:4 }}>
                          <button onClick={()=>updRes(r.id,"conforme",true)} style={{ flex:1, padding:"5px", borderRadius:6, border:`1px solid ${r.conforme===true?"#2ab84a55":T.border}`, background:r.conforme===true?"#2ab84a22":"transparent", color:r.conforme===true?"#2ab84a":T.text2, cursor:"pointer", fontFamily:"inherit", fontSize:11, fontWeight:600 }}>✓ Conf.</button>
                          <button onClick={()=>updRes(r.id,"conforme",false)} style={{ flex:1, padding:"5px", borderRadius:6, border:`1px solid ${r.conforme===false?"#ff4f6a55":T.border}`, background:r.conforme===false?"#ff4f6a22":"transparent", color:r.conforme===false?"#ff4f6a":T.text2, cursor:"pointer", fontFamily:"inherit", fontSize:11, fontWeight:600 }}>✗ N.C.</button>
                        </div>
                      ) : r.tipo==="texto" ? (
                        <Inp placeholder="Resultado..." value={r.resultado} onChange={e=>updRes(r.id,"resultado",e.target.value)} sx={{ padding:"5px 8px", fontSize:12, width:110 }}
                          data-cq-parada={`${i}-res`} onKeyDown={e=>teclaNoValor(e,i)} onFocus={()=>setParadaFoco(`${i}-res`)} onBlur={()=>setParadaFoco(null)}/>
                      ) : (
                        <div>
                          <div style={{ display:"flex", gap:4, alignItems:"center" }}>
                            <Inp
                              placeholder={`0,${"0".repeat(r.casas||2)}`}
                              value={r.resultado}
                              onChange={e=>updRes(r.id,"resultado",e.target.value)}
                              data-cq-parada={`${i}-res`}
                              onKeyDown={e=>teclaNoValor(e,i)}
                              onFocus={()=>setParadaFoco(`${i}-res`)}
                              onBlur={e=>{ setParadaFoco(null); if(e.target.value) updRes(r.id,"resultado",fmtNum(e.target.value,r.casas||2)); }}
                              sx={{ padding:"5px 8px", fontSize:12, width:80 }}
                            />
                            {r.multiplos && (
                              <button onClick={()=>toggleMultiplos(r.id)}
                                title="Lançar múltiplos valores"
                                style={{ padding:"4px 7px", borderRadius:6, border:`1px solid ${multiplosState[r.id]?.aberto?T.accent:T.border}`, background:multiplosState[r.id]?.aberto?T.accentDim:"transparent", color:multiplosState[r.id]?.aberto?T.accent:T.text3, cursor:"pointer", fontFamily:"inherit", fontSize:12, fontWeight:700 }}>
                                Σ
                              </button>
                            )}
                          </div>
                          {r.multiplos && multiplosState[r.id]?.aberto && (
                            <div style={{ marginTop:6, padding:"8px", background:T.card, border:`1px solid ${T.accent}33`, borderRadius:8 }}>
                              <div style={{ fontSize:10, color:T.accent, fontWeight:700, textTransform:"uppercase", marginBottom:6 }}>Múltiplos valores — média automática</div>
                              <div style={{ display:"flex", flexWrap:"wrap", gap:4, marginBottom:6 }}>
                                {(multiplosState[r.id]?.valores||["","","","",""]).map((v,vi)=>(
                                  <Inp key={vi} type="number" placeholder={`#${vi+1}`} value={v}
                                    onChange={ev=>updValorMultiplo(r.id,vi,ev.target.value)}
                                    sx={{ width:56, padding:"4px 6px", fontSize:11 }}/>
                                ))}
                                <button onClick={()=>setMultiplosState(p=>({...p,[r.id]:{...p[r.id],valores:[...(p[r.id]?.valores||[]),""]}}))
                                } style={{ padding:"4px 8px", borderRadius:6, border:`1px solid ${T.border}`, background:"transparent", color:T.text3, cursor:"pointer", fontFamily:"inherit", fontSize:11 }}>+</button>
                              </div>
                              {(() => {
                                const vals = multiplosState[r.id]?.valores||[];
                                const nums = vals.map(v=>parseFloat(String(v).replace(",","."))).filter(n=>!isNaN(n));
                                if (!nums.length) return null;
                                const media = nums.reduce((a,b)=>a+b,0)/nums.length;
                                const dp = Math.sqrt(nums.reduce((s,v)=>s+Math.pow(v-media,2),0)/nums.length);
                                return (
                                  <div style={{ fontSize:11, color:T.text2, marginBottom:6 }}>
                                    <span style={{ fontWeight:700, color:T.accent }}>Média: {media.toFixed(r.casas||2).replace(".",",")} {r.unidade}</span>
                                    {nums.length>1 && <span style={{ color:T.text3, marginLeft:8 }}>DP: ±{dp.toFixed(r.casas||2).replace(".",",")}</span>}
                                    <span style={{ color:T.text3, marginLeft:8 }}>n={nums.length}</span>
                                  </div>
                                );
                              })()}
                              <button onClick={()=>aplicarMedia(r.id,r.casas||2)}
                                style={{ ...s.btnA, fontSize:11, padding:"4px 12px" }}>
                                ✓ Aplicar média
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                    <td style={{ padding:"8px 8px", fontSize:11, color:T.text3 }}>{r.unidade||"—"}</td>
                    <td style={{ padding:"8px 8px", fontSize:11, color:T.text3 }}>{r.ref||"—"}</td>
                    <td style={{ padding:"8px 8px" }}>
                      <div tabIndex={0} data-cq-parada={`${i}-conf`} onKeyDown={e=>teclaNaConformidade(e,i)}
                        onFocus={()=>setParadaFoco(`${i}-conf`)} onBlur={()=>setParadaFoco(null)}
                        title="C = conforme · N = não conforme · Enter = próximo"
                        style={{ display:"inline-flex", gap:4, padding:2, borderRadius:8, outline:"none", boxShadow: paradaFoco===`${i}-conf` ? `0 0 0 2px ${T.accent}` : "none" }}>
                        <button tabIndex={-1} onClick={()=>updRes(r.id,"conforme",true)} style={{ padding:"4px 8px", borderRadius:6, border:`1px solid ${r.conforme===true?"#2ab84a55":T.border}`, background:r.conforme===true?"#2ab84a22":"transparent", color:r.conforme===true?"#2ab84a":T.text2, cursor:"pointer", fontFamily:"inherit", fontSize:11, fontWeight:600 }}>✓</button>
                        <button tabIndex={-1} onClick={()=>updRes(r.id,"conforme",false)} style={{ padding:"4px 8px", borderRadius:6, border:`1px solid ${r.conforme===false?"#ff4f6a55":T.border}`, background:r.conforme===false?"#ff4f6a22":"transparent", color:r.conforme===false?"#ff4f6a":T.text2, cursor:"pointer", fontFamily:"inherit", fontSize:11, fontWeight:600 }}>✗</button>
                        <button tabIndex={-1} onClick={()=>updRes(r.id,"conforme",null)} style={{ padding:"4px 6px", borderRadius:6, border:`1px solid ${T.border}`, background:"transparent", color:T.text3, cursor:"pointer", fontFamily:"inherit", fontSize:10 }}>—</button>
                      </div>
                    </td>
                    <td style={{ padding:"8px 8px" }}>
                      <ObsEnsaio value={r.obs} onChange={e=>updRes(r.id,"obs",e.target.value)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Indicador de NCs */}
          {getNCs().length > 0 && (
            <div style={{ marginTop:"1rem", padding:"10px 14px", background:"#ff4f6a18", border:"1px solid #ff4f6a33", borderRadius:8, fontSize:12, color:"#ff4f6a", fontWeight:600 }}>
              ⚠️ {getNCs().length} ensaio(s) marcado(s) como NÃO CONFORME — será solicitada confirmação ao salvar
            </div>
          )}
        </div>

        {/* COA */}
        <div style={s.card}>
          <SecTitle icon="📄" ch="COA do fornecedor" />
          {coa ? (
            <div style={{ display:"flex", alignItems:"center", gap:12, padding:"10px 14px", background:T.surf, border:`1px solid ${T.border}`, borderRadius:8 }}>
              <span style={{ fontSize:24 }}>📄</span>
              <div style={{ flex:1 }}><div style={{ fontSize:13, fontWeight:600 }}>{coa.name}</div></div>
              <button onClick={()=>openCOA(coa)} style={{ ...s.btn, fontSize:11, color:T.accent }}>Ver COA</button>
              <button style={s.btnD} onClick={()=>setCoa(null)}>✕</button>
            </div>
          ) : (
            <div style={{ border:`2px dashed ${T.border2}`, borderRadius:10, padding:"1.5rem", textAlign:"center", cursor:"pointer" }} onClick={()=>document.getElementById("coa-up").click()}>
              <div style={{ fontSize:28, marginBottom:6 }}>📎</div>
              <div style={{ fontSize:13, color:T.text2 }}>{coaUploading?"Enviando...":"Clique para anexar o COA (PDF ou imagem)"}</div>
              <input id="coa-up" type="file" accept=".pdf,image/*" style={{ display:"none" }} onChange={e=>uploadCOA(e.target.files[0])} />
            </div>
          )}
        </div>

        <F lbl="Observações gerais" ch={<TA rows={4} sx={{ minHeight:110 }} value={form.obs} onChange={e=>setF("obs",e.target.value)} placeholder="Observações sobre o recebimento ou análise..." />} />

        {/* Barra fixa: resumo do lançamento e Salvar sempre à vista, sem rolar até o fim. */}
        {(() => {
          const rs = resumoResultados(resultados);
          const chip = (txt, cor) => <span style={{ fontSize:11, fontWeight:700, color:cor, background:`${cor}18`, padding:"3px 9px", borderRadius:20, whiteSpace:"nowrap" }}>{txt}</span>;
          return (
            <div style={{ position:"sticky", bottom:0, zIndex:20, marginTop:"1rem", display:"flex", alignItems:"center", gap:10, flexWrap:"wrap", padding:"10px 14px", background:T.card, border:`1px solid ${T.border}`, borderRadius:12, boxShadow:"0 -6px 18px rgba(0,0,0,.10)" }}>
              <div style={{ flex:1, minWidth:160 }}>
                <div style={{ fontSize:13, fontWeight:700, color:T.text, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>📦 {matSel.nome}</div>
                <div style={{ display:"flex", gap:6, flexWrap:"wrap", marginTop:4 }}>
                  {chip(`${rs.lancados}/${rs.total} lançados`, T.accent)}
                  {rs.conformes>0 && chip(`✓ ${rs.conformes} conforme${rs.conformes!==1?"s":""}`, "#2ab84a")}
                  {rs.naoConformes>0 && chip(`✗ ${rs.naoConformes} N.C.`, "#ff4f6a")}
                  {rs.pendentes>0 && chip(`${rs.pendentes} sem resultado`, T.text3)}
                </div>
              </div>
              <button style={s.btn} onClick={()=>{ if(modo==="modal"){ setModalLancar(false); } else { setView("lista"); setSelAnalise(null); } }}>Cancelar</button>
              <button style={s.btnA} data-cq-parada="salvar" onClick={salvar}>💾 Salvar análise →</button>
            </div>
          );
        })()}
      </>}
    </div>
  );

  if(view==="nova") return renderNovaForm("page");

  // ── LISTA ──
  return (
    <div>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:"1rem" }}>
        <div style={{ fontSize:13, color:T.text2 }}>{analiseFiltradas.length} de {analises.length} análise(s)</div>
        {podeLancar && <button style={s.btnA} onClick={()=>{ setMatSel(null); setSelAnalise(null); setFiltroTipo("Todos"); setForm({ fornecedor:"", lote:"", qtdRecebidaValor:"", qtdRecebidaUnidade:"kg", qtdRecebida:"", nf:"", dataRecebimento:tod(), dataAnalise:tod(), resp:user.name, obs:"", temFabricante:false, fabricante:"" }); setResultados([]); setCoa(null); setView("nova"); }}>+ Nova Análise</button>}
      </div>

      {/* Filtros */}
      <div style={{ display:"flex", gap:10, marginBottom:"1rem", flexWrap:"wrap" }}>
        <input value={filtroTexto} onChange={e=>setFiltroTexto(e.target.value)} placeholder="Buscar por material, RA ou lote..." style={{ flex:1, minWidth:200, padding:"7px 12px", fontSize:13, borderRadius:8, border:`1px solid ${T.border}`, background:T.surf, color:T.text, outline:"none" }} />
        {["Todos","Aprovado","Reprovado","Pendente"].map(c=>(
          <button key={c} onClick={()=>setFiltroConc(c)} style={{ padding:"6px 14px", fontSize:12, fontWeight:600, borderRadius:20, border:`1px solid ${filtroConc===c?T.accent:T.border}`, background:filtroConc===c?T.accentDim:"transparent", color:filtroConc===c?T.accent:T.text2, cursor:"pointer", transition:"all .15s" }}>{c}</button>
        ))}
      </div>

      {analises.length===0 ? (
        <div style={{ ...s.card, textAlign:"center", padding:"3rem" }}>
          <div style={{ fontSize:40, marginBottom:"1rem", opacity:.3 }}>📋</div>
          <div style={{ fontSize:14, color:T.text2 }}>Nenhuma análise registrada</div>
        </div>
      ) : (
        <Table
          columns={colunasAnalises}
          rows={analiseFiltradas}
          rowKey={a => a.id}
          onRowClick={a => setSelAnalise(a)}
          perPage={15}
          emptyTitle="Nenhuma análise encontrada com os filtros aplicados."
        />
      )}

      {/* Modal detalhe */}
      {selAnalise && !modalLancar && (
        <div style={{ position:"fixed", inset:0, background:"rgba(0,0,0,.82)", backdropFilter:"blur(6px)", zIndex:999, display:"flex", alignItems:"center", justifyContent:"center", padding:"1rem" }} onClick={e=>e.target===e.currentTarget&&setSelAnalise(null)}>
          <div style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:18, padding:"2rem 2.5rem", maxWidth:1200, width:"100%", maxHeight:"94vh", overflowY:"auto", boxShadow:"0 32px 80px #000a" }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:"1rem" }}>
              <div>
                <div style={{ fontSize:20, fontWeight:700 }}>{selAnalise.num} — {selAnalise.materialNome}</div>
                <div style={{ fontSize:12, color:T.text2, marginTop:2 }}>{referenciaDaAnalise(selAnalise) ? `Cód. ${referenciaDaAnalise(selAnalise)} · ` : ""}{selAnalise.fornecedor||"—"}{selAnalise.fabricante ? ` (fabricante: ${selAnalise.fabricante})` : ""} · Lote: {selAnalise.lote||"—"} · {fmt(selAnalise.dataAnalise)} · {selAnalise.resp}</div>
              </div>
              <div style={{ display:"flex", gap:8 }}>
                {podeMexer(selAnalise) && <button style={{ ...s.btn, fontSize:11, color:T.accent, borderColor:T.accent+"33", background:T.accentDim }} onClick={()=>editarAnalise(selAnalise)}>{selAnalise.conclusao==="Pendente"?<><span className="btn-emoji">📝 </span>Lançar Resultados</>:<><span className="btn-emoji">✏️ </span>Editar</>}</button>}
                <button style={{ ...s.btn, fontSize:11, color:"#ff8c42", borderColor:"#ff8c4233", background:"#ff8c4212" }} onClick={()=>exportRA(selAnalise)}><span className="btn-emoji">📄 </span>PDF</button>
                {perm("criarLaudos") && <button style={{ ...s.btnA, fontSize:11 }} onClick={()=>{
                  sessionStorage.setItem("sgq_laudo_prefill", JSON.stringify({
                  produto:selAnalise.materialNome||"", lote:selAnalise.lote||"", tipo:"materia_prima",
                  ensaios:(selAnalise.resultados||[]).map(r=>({ label:r.nome||r.ensaio||"", categoria:"Geral", unidade:r.unidade||"", especificacao:r.especificacao||"", resultado:r.resultado||"", conforme:r.conforme, obs:r.obs||"" }))
                  }));
                  setTab("laudos");
                }}><span className="btn-emoji">📋 </span>Gerar Laudo</button>}
                {podeMexer(selAnalise) && <button style={s.btnD} onClick={()=>delAnalise(selAnalise.id)}>🗑️</button>}
                <button onClick={()=>setSelAnalise(null)} style={{ background:T.border, border:"none", color:T.text2, cursor:"pointer", borderRadius:8, padding:"6px 10px", fontSize:16, fontFamily:"inherit" }}>✕</button>
              </div>
            </div>
            <div style={{ overflowX:"auto", marginBottom:"1rem" }}>
              <table style={{ width:"100%", borderCollapse:"collapse" }}>
                <thead><tr style={{ background:T.surf }}>
                  {["Ensaio","Especificação","Resultado","Un.","Situação","Obs."].map(h=>(
                    <th key={h} style={{ padding:"7px 10px", fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase", textAlign:"left", borderBottom:`1px solid ${T.border}` }}>{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {(selAnalise.resultados||[]).map((r,i)=>(
                    <tr key={i} style={{ background:i%2===0?T.card:T.surf, borderLeft:r.conforme===false?"3px solid #ff4f6a":r.conforme===true?"3px solid #2ab84a":"3px solid transparent" }}>
                      <td style={{ padding:"7px 10px", fontSize:12, fontWeight:600 }}>{r.nome}</td>
                      <td style={{ padding:"7px 10px", fontSize:11, color:T.text2 }}>{r.espec||"—"}</td>
                      <td style={{ padding:"7px 10px", fontSize:12, fontWeight:500 }}>{r.resultado||"—"}</td>
                      <td style={{ padding:"7px 10px", fontSize:11, color:T.text3 }}>{r.unidade||"—"}</td>
                      <td style={{ padding:"7px 10px" }}>
                        {r.conforme===true?<span style={{ color:"#2ab84a", fontWeight:700 }}>✓ Conf.</span>:r.conforme===false?<span style={{ color:"#ff4f6a", fontWeight:700 }}>✗ N.C.</span>:<span style={{ color:T.text3 }}>—</span>}
                      </td>
                      <td style={{ padding:"7px 10px", fontSize:11, color:T.text2, whiteSpace:"pre-wrap", minWidth:160 }}>{r.obs||"—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ marginBottom:"1rem", padding:"10px 14px", background:T.surf, borderRadius:8, display:"flex", gap:10, alignItems:"center", flexWrap:"wrap" }}>
              <span style={{ fontSize:20 }}>📄</span>
              {selAnalise.coa ? (<>
                <span style={{ fontSize:13, color:T.text, flex:1 }}>COA: {selAnalise.coa.name}</span>
                <button onClick={()=>openCOA(selAnalise.coa)} style={{ ...s.btn, fontSize:11, color:T.accent }}>Ver COA</button>
                {podeMexer(selAnalise) && <button onClick={()=>document.getElementById("coa-reattach-analise").click()} style={{ ...s.btn, fontSize:11 }}><span className="btn-emoji">🔄 </span>Trocar</button>}
                {podeMexer(selAnalise) && <button onClick={async()=>{ if(!confirm("Remover COA desta análise?")) return; await saveCollection("cq_analises", String(selAnalise.id), {...selAnalise, coa:null}); setSelAnalise({...selAnalise, coa:null}); toast_("COA removido.","red"); }} style={{ ...s.btnD, fontSize:11 }}><span className="btn-emoji">🗑️ </span>Excluir</button>}
              </>) : (<>
                <span style={{ fontSize:13, color:T.text3, flex:1 }}>Nenhum COA anexado</span>
                {podeMexer(selAnalise) && <button onClick={()=>document.getElementById("coa-reattach-analise").click()} style={{ ...s.btnA, fontSize:11 }}><span className="btn-emoji">📎 </span>Anexar COA</button>}
              </>)}
              <input id="coa-reattach-analise" type="file" accept=".pdf,image/*" style={{ display:"none" }} onChange={async e=>{ const file=e.target.files[0]; if(!file) return; toast_("Enviando COA...","blue"); try { const r=await uploadStoredFile(file); await saveCollection("cq_analises", String(selAnalise.id), {...selAnalise, coa:r}); setSelAnalise({...selAnalise, coa:r}); toast_("COA atualizado!","green"); } catch { toast_("Erro ao enviar COA.","red"); } }} />
            </div>
            {selAnalise.obs && <div style={{ marginBottom:"1rem", padding:"10px 14px", background:T.surf, borderRadius:8, fontSize:12, color:T.text2, whiteSpace:"pre-wrap" }}><b>Obs:</b> {selAnalise.obs}</div>}
            {selAnalise.historicoEdicoes?.length > 0 && (
              <div style={{ marginBottom:"1rem", padding:"10px 14px", background:T.surf, border:`1px solid ${T.border}`, borderRadius:8 }}>
                <div style={{ fontSize:10, color:T.accent, fontWeight:700, textTransform:"uppercase", marginBottom:6 }}>Histórico de edições</div>
                {selAnalise.historicoEdicoes.map((h,i) => (
                  <div key={i} style={{ fontSize:11, color:T.text2, padding:"3px 0", borderBottom:i<selAnalise.historicoEdicoes.length-1?`1px solid ${T.border}`:"none" }}>
                    ✏️ {h.dataHora} — editado por <strong>{h.editor}</strong>
                  </div>
                ))}
              </div>
            )}
            <div style={{ padding:"12px 16px", borderRadius:10, fontSize:14, fontWeight:700, textAlign:"center", background:selAnalise.conclusao==="Aprovado"?"#2ab84a18":selAnalise.conclusao==="Reprovado"?"#ff4f6a18":"#ffaa0018", color:selAnalise.conclusao==="Aprovado"?"#2ab84a":selAnalise.conclusao==="Reprovado"?"#ff4f6a":"#ffaa00" }}>
              {selAnalise.conclusao==="Aprovado"?"✅ APROVADO":selAnalise.conclusao==="Reprovado"?"❌ REPROVADO":"⏳ PENDENTE — aguardando lançamento de resultados"}
            </div>
            <DisposicaoSecao T={T} s={s} registro={selAnalise} onAprovar={podeAprovar ? ()=>aprovarDisposicaoAnalise(selAnalise) : null} />
          </div>
        </div>
      )}

      {/* Modal de lançamento de resultados (material já selecionado) */}
      {modalLancar && (
        <div style={{ position:"fixed", inset:0, background:"rgba(0,0,0,.82)", backdropFilter:"blur(6px)", zIndex:1000, display:"flex", alignItems:"center", justifyContent:"center", padding:"1rem" }} onClick={e=>e.target===e.currentTarget&&setModalLancar(false)}>
          <div style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:18, padding:"2rem 2.5rem", maxWidth:1200, width:"100%", maxHeight:"94vh", overflowY:"auto", boxShadow:"0 32px 80px #000a" }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:"1rem" }}>
              <div>
                <div style={{ fontSize:18, fontWeight:700, color:T.text }}>📝 Lançar Resultados — {matSel?.nome || selAnalise?.materialNome}</div>
                {selAnalise && <div style={{ fontSize:12, color:T.text2, marginTop:2 }}>{selAnalise.num} · Lote: {selAnalise.lote||"—"}</div>}
              </div>
              <button onClick={()=>setModalLancar(false)} style={{ background:T.border, border:"none", color:T.text2, cursor:"pointer", borderRadius:8, padding:"6px 10px", fontSize:16, fontFamily:"inherit" }}>✕</button>
            </div>
            {renderNovaForm("modal")}
          </div>
        </div>
      )}
    </div>
  );
}

export function CQDashboardTab() {
  const T = useTheme(); const s = useS();
  const [analises, setAnalises] = useState([]);
  const [materiais, setMateriais] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selPeriodo, setSelPeriodo] = usePeriodo("cq-dashboard", "6m");

  useEffect(()=>{
    const u1 = subscribeCollection("cq_analises", list=>{ setAnalises(list); setLoading(false); });
    const u2 = subscribeCollection("cq_materiais", list=>{ setMateriais(list); });
    const t = setTimeout(()=>setLoading(false), 3000);
    return ()=>{ u1(); u2(); clearTimeout(t); };
  },[]);

  if(loading) return <CardGridSkeleton n={4} cols={4} />;

  // Filtrar por período — data da análise; `criadoEm` só quando falta a outra.
  const dataDaAnalise = a => a.dataAnalise || a.criadoEm;
  const periodo = resolverPeriodo(selPeriodo, { datas: analises.map(dataDaAnalise) });
  const filtered = filtrarPorPeriodo(analises, periodo, dataDaAnalise);

  // Stats gerais
  const total = filtered.length;
  const aprovadas = filtered.filter(x=>x.conclusao==="Aprovado").length;
  const reprovadas = filtered.filter(x=>x.conclusao==="Reprovado").length;
  const pendentes = filtered.filter(x=>x.conclusao==="Pendente").length;
  const taxaAprov = total>0 ? Math.round(aprovadas/total*100) : 0;

  // Por material
  const porMaterial = {};
  filtered.forEach(a=>{
    const k = a.materialNome||"Desconhecido";
    if(!porMaterial[k]) porMaterial[k] = { total:0, aprovadas:0, reprovadas:0 };
    porMaterial[k].total++;
    if(a.conclusao==="Aprovado") porMaterial[k].aprovadas++;
    if(a.conclusao==="Reprovado") porMaterial[k].reprovadas++;
  });

  // Por fornecedor
  const porFornecedor = {};
  filtered.forEach(a=>{
    const k = a.fornecedor||"Não informado";
    if(!porFornecedor[k]) porFornecedor[k] = { total:0, aprovadas:0, reprovadas:0 };
    porFornecedor[k].total++;
    if(a.conclusao==="Aprovado") porFornecedor[k].aprovadas++;
    if(a.conclusao==="Reprovado") porFornecedor[k].reprovadas++;
  });

  // Evolução mensal
  // Mesma data do filtro (antes o gráfico só olhava `dataAnalise` e perdia quem só
  // tinha `criadoEm`, enquanto os cards contavam essas análises).
  const meses = mesesDoPeriodo(periodo, 24).map(key => {
    const [y, m] = key.split("-").map(Number);
    const label = new Date(y, m - 1, 1).toLocaleDateString("pt-BR",{month:"short",year:"2-digit"});
    const ms = filtered.filter(a=>dataIso(dataDaAnalise(a)).startsWith(key));
    return { key, label, total:ms.length, aprov:ms.filter(x=>x.conclusao==="Aprovado").length, reprov:ms.filter(x=>x.conclusao==="Reprovado").length };
  });
  const maxMes = Math.max(...meses.map(m=>m.total), 1);

  return (
    <div>
      {/* Filtro de período */}
      <FiltroPeriodo sel={selPeriodo} onChange={setSelPeriodo} periodo={periodo}>
        <span style={{ fontSize:12, color:T.text3 }}>{total} análise(s) no período</span>
      </FiltroPeriodo>

      {/* KPI cards */}
      <div className="kpi-grid" style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:12, marginBottom:"1.5rem" }}>
        {[
          { l:"Total de análises",  n:total,      c:T.accent,  icon:"📋", sub:"No período selecionado" },
          { l:"Taxa de aprovação",  n:`${taxaAprov}%`, c:taxaAprov>=80?T.accent:"#ff8c42", icon:"✅", sub:`${aprovadas} aprovadas` },
          { l:"Reprovadas",         n:reprovadas, c:reprovadas>0?"#ff4f6a":T.text3, icon:"❌", sub:"Requerem ação" },
          { l:"Pendentes",          n:pendentes,  c:"#ffd166", icon:"⏳", sub:"Análise incompleta" },
        ].map(({l,n,c,icon,sub})=>(
          <div key={l} style={{ background:T.card, border:`1px solid ${c}22`, borderRadius:14, padding:"1.1rem", position:"relative", overflow:"hidden", boxShadow:`0 0 16px ${c}10` }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:6 }}>
              <span style={{ fontSize:22, opacity:.5 }}>{icon}</span>
            </div>
            <div style={{ fontSize:28, fontWeight:800, color:c, lineHeight:1, marginBottom:4 }}>{n}</div>
            <div style={{ fontSize:11, fontWeight:700, color:T.text, marginBottom:2 }}>{l}</div>
            <div style={{ fontSize:10, color:T.text3 }}>{sub}</div>
            <div style={{ position:"absolute", bottom:-12, right:-12, width:55, height:55, borderRadius:"50%", background:c, opacity:.06 }}/>
          </div>
        ))}
      </div>

      {/* Evolução mensal */}
      <div style={{ ...s.card, marginBottom:"1.5rem" }}>
        <SecTitle icon="📈" ch="Evolução mensal de análises" />
        <div style={{ display:"flex", alignItems:"flex-end", gap:8, height:120, paddingTop:8 }}>
          {meses.map((m,i)=>(
            <div key={i} style={{ flex:1, display:"flex", flexDirection:"column", alignItems:"center", gap:4 }}>
              <div style={{ fontSize:9, color:T.text3, marginBottom:2 }}>{m.total>0?m.total:""}</div>
              <div style={{ width:"100%", display:"flex", flexDirection:"column", justifyContent:"flex-end", height:90, gap:1 }}>
                {m.reprov>0 && <div style={{ width:"100%", height:`${Math.round(m.reprov/maxMes*85)}px`, background:"#ff4f6a", borderRadius:"3px 3px 0 0", minHeight:3 }}/>}
                {m.aprov>0  && <div style={{ width:"100%", height:`${Math.round(m.aprov/maxMes*85)}px`,  background:T.accent,   borderRadius: m.reprov>0?"0":"3px 3px 0 0", minHeight:3 }}/>}
                {m.total===0 && <div style={{ width:"100%", height:3, background:T.border, borderRadius:3 }}/>}
              </div>
              <div style={{ fontSize:9, color:T.text3, textAlign:"center", whiteSpace:"nowrap" }}>{m.label}</div>
            </div>
          ))}
        </div>
        <div style={{ display:"flex", gap:16, marginTop:8 }}>
          {[[T.accent,"Aprovadas"],["#ff4f6a","Reprovadas"]].map(([c,l])=>(
            <div key={l} style={{ display:"flex", alignItems:"center", gap:5, fontSize:11, color:T.text2 }}>
              <span style={{ width:10, height:10, borderRadius:2, background:c, display:"inline-block" }}/>
              {l}
            </div>
          ))}
        </div>
      </div>

      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:"1.5rem" }}>
        {/* Por material */}
        <div style={s.card}>
          <SecTitle icon="📦" ch="Índice de aprovação por material" />
          {Object.keys(porMaterial).length===0 ? (
            <div style={{ color:T.text3, fontSize:13, textAlign:"center", padding:"1.5rem" }}>Sem dados no período.</div>
          ) : Object.entries(porMaterial).sort((a,b)=>b[1].total-a[1].total).map(([mat,d])=>{
            const taxa = Math.round(d.aprovadas/d.total*100);
            const c = taxa>=80?T.accent:taxa>=50?"#ff8c42":"#ff4f6a";
            return (
              <div key={mat} style={{ marginBottom:12 }}>
                <div style={{ display:"flex", justifyContent:"space-between", marginBottom:5 }}>
                  <span style={{ fontSize:12, color:T.text, fontWeight:500 }}>{mat}</span>
                  <div style={{ display:"flex", gap:8, alignItems:"center" }}>
                    <span style={{ fontSize:10, color:T.text3 }}>{d.total} análise(s)</span>
                    <span style={{ fontSize:13, fontWeight:700, color:c }}>{taxa}%</span>
                  </div>
                </div>
                <div style={{ height:7, background:T.surf, borderRadius:4, overflow:"hidden" }}>
                  <div style={{ height:"100%", width:`${taxa}%`, background:c, borderRadius:4, transition:"width .6s" }}/>
                </div>
                {d.reprovadas>0 && <div style={{ fontSize:10, color:"#ff4f6a", marginTop:3 }}>⚠ {d.reprovadas} reprovada(s)</div>}
              </div>
            );
          })}
        </div>

        {/* Por fornecedor */}
        <div style={s.card}>
          <SecTitle icon="🏭" ch="Índice de aprovação por fornecedor" />
          {Object.keys(porFornecedor).length===0 ? (
            <div style={{ color:T.text3, fontSize:13, textAlign:"center", padding:"1.5rem" }}>Sem dados no período.</div>
          ) : Object.entries(porFornecedor).sort((a,b)=>b[1].total-a[1].total).map(([forn,d])=>{
            const taxa = Math.round(d.aprovadas/d.total*100);
            const c = taxa>=80?T.accent:taxa>=50?"#ff8c42":"#ff4f6a";
            return (
              <div key={forn} style={{ marginBottom:12 }}>
                <div style={{ display:"flex", justifyContent:"space-between", marginBottom:5 }}>
                  <span style={{ fontSize:12, color:T.text, fontWeight:500 }}>{forn}</span>
                  <div style={{ display:"flex", gap:8, alignItems:"center" }}>
                    <span style={{ fontSize:10, color:T.text3 }}>{d.total} análise(s)</span>
                    <span style={{ fontSize:13, fontWeight:700, color:c }}>{taxa}%</span>
                  </div>
                </div>
                <div style={{ height:7, background:T.surf, borderRadius:4, overflow:"hidden" }}>
                  <div style={{ height:"100%", width:`${taxa}%`, background:c, borderRadius:4, transition:"width .6s" }}/>
                </div>
                {d.reprovadas>0 && <div style={{ fontSize:10, color:"#ff4f6a", marginTop:3 }}>⚠ {d.reprovadas} reprovada(s)</div>}
              </div>
            );
          })}
        </div>
      </div>

      {/* Últimas análises reprovadas */}
      {reprovadas > 0 && (
        <div style={{ ...s.card, marginTop:"1.5rem" }}>
          <SecTitle icon="❌" ch="Análises reprovadas no período" />
          {filtered.filter(x=>x.conclusao==="Reprovado").sort((a,b)=>(b.criadoTs||0)-(a.criadoTs||0)).map(a=>(
            <div key={a.id} style={{ background:"#ff4f6a0a", border:"1px solid #ff4f6a22", borderRadius:10, padding:"10px 14px", marginBottom:8 }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:4 }}>
                <div style={{ display:"flex", gap:8, alignItems:"center" }}>
                  <span style={{ fontSize:11, fontWeight:700, color:T.accent }}>{a.num}</span>
                  <span style={{ fontSize:12, fontWeight:600, color:T.text }}>{a.materialNome}</span>
                </div>
                <span style={{ fontSize:11, color:T.text3 }}>{fmt(a.dataAnalise)}</span>
              </div>
              <div style={{ fontSize:12, color:T.text2 }}>
                Fornecedor: {a.fornecedor||"—"} · Lote: {a.lote||"—"} · Analista: {a.resp}
              </div>
              {a.resultados?.filter(r=>r.conforme===false).length>0 && (
                <div style={{ marginTop:6, fontSize:11, color:"#ff4f6a" }}>
                  Ensaios NC: {a.resultados.filter(r=>r.conforme===false).map(r=>r.nome).join(", ")}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
