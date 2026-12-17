import React, { useState, useEffect, Suspense, lazy } from "react";
import { abrirAnexo, abreNoNavegador } from "../../shared/abrirArquivo";
import { createElectronicSignature, subscribeCollection } from "../../firebase";
import { DISPOSICOES, SEVERIDADES_RNC, SMETA, TIPOC, dispMeta, rncAtiva, rncEncerrada, taxaEficaciaRNC, tipoCor } from "../../core/status";
import { FiltroPeriodo, SituacaoAtual, usePeriodo } from "../../shared/FiltroPeriodo";
import { filtrarPorPeriodo, isoLocal, mesesDoPeriodo, resolverPeriodo } from "../../shared/periodoLogic";
import { contagem, pareto, tendenciaMensal } from "./indicadoresRncLogic";
import { useFormal, useTheme } from "../../core/theme";
import { fmt, past, sigCodigo, tod } from "../../core/utils";
import { exportRNCPDF } from "../pdf/pdfExports";
import { exportFormularioFornecedor } from "./formularioFornecedor";
import { enviarEmail } from "../email/enviarEmail";
import { askClaude } from "../../services/aiClient";
import { isExternalStorageUrl } from "../../services/localFileStorage";
import { useS } from "../../shared/styles";
// AnexosUpload nasceu aqui e virou compartilhado (Desvios e lista de presença dos
// treinamentos usam o mesmo). Reexportado para não quebrar quem importa de RncTabs.
import { AnexosUpload, uploadAttachment } from "../../shared/AnexosUpload";
import { Badge, Divider, F, G2, G3, G4, Inp, SecTitle, Sel, SevB, StatusBadge, TA } from "../../shared/ui";
import { CampoHistoricoEdicao, CampoHistoricoLeitura } from "../../shared/CampoHistorico";
import { acrescentarAoCampo, campoVazio, resumoAcrescimo } from "../../shared/campoHistoricoLogic";
import { Table } from "../../shared/Table";
import { AIPanel } from "../ai/AIPanel";
import { AssinaturaModal } from "../pdf/pdfExports";
import { comCausaCapaNaAbertura, errosCausaCapaNaAbertura, etapasDaRnc, rncTemMaterial } from "./ferramentasLogic";
import { CausaCapaAbertura } from "./CausaCapaAbertura";
import { historicoDaNova, patchSucessora } from "./rncVinculadaLogic";
import { PRAZO_RESPOSTA_FORNECEDOR_DIAS, ROTULO_TIPO_RNC, TIPOS_RNC, errosAberturaPorTipo, somarDias, tipoRnc } from "./tipoRncLogic";
import { EspiadaRnc } from "./EspiadaRnc";
import { ofertaNotificar } from "../email/ofertaNotificar";
import { montarApresentacao } from "../apresentacao/apresentacaoLogic";
import { gerarApresentacaoPptx } from "../apresentacao/gerarPptx";
import { userHasPerm } from "../permissions/permissions";
import { fbErr } from "../../shared/erroGravacao";
import { CampoMaterial } from "../../shared/CampoMaterial";

// Regra única do fluxo: a RNC sai de "Aberta" -> "Em andamento" automaticamente no
// primeiro ato de tratamento (encaminhar ao fornecedor, registrar contenção ou iniciar
// a análise de causa). Como o responsável é obrigatório já na abertura, ele não serve de
// gatilho — "Aberta" significa "registrada, tratamento ainda não começou".
// Devolve o patch a mesclar no doUpdateRNC (status + entrada de histórico); null se a RNC
// já saiu de "Aberta".
export function andamentoPatch(r, motivo, autor) {
  if (!r || r.status !== "Aberta") return null;
  return {
    status: "Em andamento",
    hEntry: { data: tod(), hora: new Date().toLocaleTimeString("pt-BR"), acao: `Status alterado -> Em andamento (${motivo})`, resp: autor || "—", tipo: "status" },
  };
}

// Matriz GUT — fonte única da priorização de RNCs. A Matriz GUT do DashTab e a pauta
// da Reunião de Análise Crítica precisam concordar sobre o que é prioritário, então a
// fórmula mora aqui e não dentro de cada tela.
export function calcGut(r) {
  const g = r.sev === "Crítica" ? 5 : r.sev === "Maior" ? 3 : 1;
  const u = past(r.prazoAC) ? 5 : r.prazoAC ? 3 : 2;
  const t = r.sev === "Crítica" ? 5 : r.sev === "Maior" ? 3 : 2;
  return { ...r, G: g, U: u, T: t, gut: g * u * t };
}

export const gutRank = (rncs) =>
  rncs.filter(x => x.status === "Aberta" || x.status === "Em andamento").map(calcGut).sort((a, b) => b.gut - a.gut);

// DISPOSICOES/dispMeta moram em core/status (o e-mail da RNC também usa); reexportadas
// aqui porque RncFicha e ReunioesTab já importam daqui.
export { DISPOSICOES, dispMeta };

// rncTemMaterial mora em ferramentasLogic (regra pura, testável); reexportada aqui
// porque ReunioesTab e outros já importam daqui.
export { rncTemMaterial };

export function HomeTab({ rncs, user, setTab }) {
  const formal = useFormal();
  const [ipcPendentes, setIpcPendentes] = useState(0);
  const [laudosPendentes, setLaudosPendentes] = useState(0);
  useEffect(() => {
    const u1 = subscribeCollection("ipc_registros", list => setIpcPendentes(list.filter(r=>r.status==="Pendente").length));
    const u2 = (user?.role === "admin" || userHasPerm(user, "verLaudos"))
      ? subscribeCollection("laudos", list => setLaudosPendentes(list.filter(l=>!l.assinaturaRT&&l.status!=="Rascunho").length))
      : null;
    return () => { u1&&u1(); u2&&u2(); };
  }, []);
  const T = useTheme(); const s = useS();
  const [slide, setSlide] = useState(0);
  const STORE_URL = "https://www.lojaherbamed.com.br/";

  const BANNERS = [
    { src: "/banner1.png", alt: "Novos Lançamentos Herbamed" },
    { src: "/banner2.png", alt: "FlexiGold — Colágeno Tipo II" },
    { src: "/banner3.png", alt: "Os Favoritos da Gio" },
    { src: "/banner4.png", alt: "O Melhor da Suplementação" },
  ];

  // Auto-slide
  useEffect(() => {
    const t = setInterval(() => setSlide(s => (s + 1) % BANNERS.length), 4500);
    return () => clearInterval(t);
  }, []);

  // Stats
  const abertas   = rncs.filter(x => x.status === "Aberta").length;
  const vencidas  = rncs.filter(x => x.prazoAC && x.prazoAC < tod() && rncAtiva(x.status)).length;
  const taxaEf    = taxaEficaciaRNC(rncs).taxa;
  const minhas    = rncs.filter(x => x.resp === user.name && rncAtiva(x.status));
  const recentes  = [...rncs].sort((a, b) => (b.createdAt||0) - (a.createdAt||0)).slice(0, 5);

  // Saudação
  const hora = new Date().getHours();
  const saud = hora < 12 ? "Bom dia" : hora < 18 ? "Boa tarde" : "Boa noite";

  return (
    <div>
      <style>{`
        @keyframes slideLeft{from{opacity:0;transform:translateX(30px)}to{opacity:1;transform:translateX(0)}}
        @keyframes fadeUp2{from{opacity:0;transform:translateY(20px)}to{opacity:1;transform:translateY(0)}}
        .banner-dot:hover{transform:scale(1.3);}
        .action-card:hover{transform:translateY(-3px);box-shadow:0 8px 28px rgba(0,0,0,.3)!important;}
        .rnc-item-home:hover{background:${T.card2}!important;}
      `}</style>

      {/* ── HERO — Boas vindas + KPIs ── */}
      <div style={{ background:`linear-gradient(135deg,${T.surf} 0%,${T.card} 100%)`, padding:"2rem 2rem 1.5rem", borderBottom:`1px solid ${T.border}` }}>
        <div style={{ marginBottom:"1.5rem" }}>
          <div style={{ animation:"fadeUp2 .4s ease" }}>
            <div style={{ fontSize:11, color:T.text3, textTransform:"uppercase", letterSpacing:".1em", marginBottom:6 }}>{saud},</div>
            <div style={{ fontSize:26, fontWeight:800, color:T.text, lineHeight:1.2, marginBottom:6 }}>
              {user.name.split(" ")[0]}{!formal && " 👋"}
            </div>
            <div style={{ fontSize:13, color:T.text2, lineHeight:1.5 }}>
              {abertas > 0
                ? <>Você tem <span style={{ color:"#ff4f6a", fontWeight:700 }}>{abertas} RNC{abertas > 1 ? "s" : ""} aberta{abertas > 1 ? "s" : ""}</span> aguardando ação.</>
                : vencidas > 0
                ? <>⚠️ <span style={{ color:T.yellow, fontWeight:700 }}>{vencidas} prazo{vencidas > 1 ? "s" : ""} vencido{vencidas > 1 ? "s" : ""}</span> — ação urgente necessária.</>
                : <span style={{ color:T.accent, fontWeight:500 }}>✓ Tudo em dia! Nenhuma pendência crítica.</span>
              }
            </div>
          </div>
        </div>

        {/* KPI pills */}
        <div className="home-kpis">
          {[
            { l:"Total RNCs",    n:rncs.length,  c:T.accent,  icon:"📋", action:()=>setTab("lista") },
            { l:"Abertas",       n:abertas,       c:"#ff4f6a", icon:"🔴", action:()=>setTab("lista") },
            { l:"Taxa Eficácia", n:taxaEf===null?"—":`${taxaEf}%`,  c:taxaEf===null?T.text3:taxaEf>=70?T.accent:"#ff8c42", icon:"✅", action:()=>setTab("dashboard") },
            { l:"Prazos Vencidos",n:vencidas,     c:vencidas>0?"#ffd166":T.text3, icon:"⏰", action:()=>setTab("lista") },
          ].map(({ l, n, c, icon, action }) => (
            <div key={l} onClick={action} className="action-card" style={{ background:T.bg, border:`1px solid ${T.border}`, borderRadius:12, padding:"12px 14px", cursor:"pointer", transition:"all .2s", boxShadow: T.light ? "0 1px 2px rgba(23,35,27,.06)" : "0 2px 12px rgba(0,0,0,.2)" }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:4 }}>
                <span style={{ fontSize:18 }}>{icon}</span>
                <span style={{ fontSize:22, fontWeight:800, color:c }}>{n}</span>
              </div>
              <div style={{ fontSize:11, color:T.text2, fontWeight:500 }}>{l}</div>
            </div>
          ))}
        </div>
      </div>

      {/* ── BODY ── */}
      <div className="home-body" style={{ padding:"1.5rem" }}>

        {/* LEFT */}
        <div>
          {/* Ações rápidas */}
          <div style={{ marginBottom:"1.5rem" }}>
            <div style={{ fontSize:12, fontWeight:700, color:T.text3, textTransform:"uppercase", letterSpacing:".08em", marginBottom:10 }}>Ações rápidas</div>
            <div className="home-actions">
              {[
                { icon:"➕", svg:<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>, label:"Nova RNC",    color:"#2ab84a", action:()=>setTab("nova") },
                { icon:"📊", svg:<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>, label:"Dashboard",   color:"#4fc3f7", action:()=>setTab("dashboard") },
                { icon:"📑", svg:<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/></svg>, label:"Relatórios",  color:"#a78bfa", action:()=>setTab("relatorios") },
                { icon:"📋", svg:<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2"/></svg>, label:"Ver Registros",color:"#ff8c42",action:()=>setTab("lista") },
              ].map(({ icon, svg, label, color, action }) => (
                <button key={label} onClick={action} className="action-card" style={{ background:T.card, border:`1px solid ${color}22`, borderRadius:12, padding:"1rem", cursor:"pointer", fontFamily:"inherit", textAlign:"center", transition:"all .2s", boxShadow:`0 0 20px ${color}10` }}>
                  <div style={{ fontSize:28, marginBottom:6, color, display:"flex", alignItems:"center", justifyContent:"center" }}>{formal ? svg : icon}</div>
                  <div style={{ fontSize:12, fontWeight:600, color:T.text }}>{label}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Minha fila */}
          <div style={{ ...s.card, marginBottom:"1.5rem" }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:"1rem" }}>
              <div style={{ fontSize:13, fontWeight:700, color:T.text }}>{formal ? "" : "👤 "}Minha fila de trabalho</div>
              <span style={{ fontSize:11, color:T.text3 }}>{minhas.length} pendente(s)</span>
            </div>
            {minhas.length === 0 ? (
              <div style={{ textAlign:"center", padding:"1.5rem", color:T.text3, fontSize:13 }}>
                <div style={{ fontSize:32, marginBottom:8, opacity:.4 }}>✅</div>
                Nenhuma RNC pendente atribuída a você!
              </div>
            ) : minhas.slice(0, 4).map(r => (
              <div key={r.id} className="rnc-item-home" onClick={() => setTab("lista")} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"10px 12px", borderRadius:10, marginBottom:6, background:T.surf, border:`1px solid ${T.border}`, borderLeft:`3px solid ${SMETA[r.status]?.dot||T.accent}`, cursor:"pointer", transition:"all .15s" }}>
                <div>
                  <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:3 }}>
                    <span style={{ fontSize:11, fontWeight:700, color:T.accent }}>{r.num}</span>
                    <SevB s={r.sev} />
                    <Badge s={r.status} />
                  </div>
                  <div style={{ fontSize:12, color:T.text2 }}>{r.desc?.substring(0, 55)}...</div>
                </div>
                <div style={{ textAlign:"right", flexShrink:0, marginLeft:12 }}>
                  {r.prazoAC && <div style={{ fontSize:10, color:past(r.prazoAC)?"#ff4f6a":T.text3, fontWeight:past(r.prazoAC)?700:400 }}>{past(r.prazoAC)?"⚠ VENCIDO":fmt(r.prazoAC)}</div>}
                </div>
              </div>
            ))}
            {minhas.length > 4 && <div style={{ fontSize:11, color:T.accent, textAlign:"center", cursor:"pointer", marginTop:4 }} onClick={() => setTab("lista")}>Ver todas ({minhas.length}) →</div>}
          </div>

          {/* Atividade recente */}
          <div style={s.card}>
            <div style={{ fontSize:13, fontWeight:700, color:T.text, marginBottom:"1rem" }}>{formal ? "" : "🕐 "}Atividade recente</div>
            {recentes.length === 0 ? (
              <div style={{ textAlign:"center", padding:"1.5rem", color:T.text3, fontSize:13 }}>Nenhuma RNC registrada ainda.</div>
            ) : recentes.map(r => (
              <div key={r.id} className="rnc-item-home" onClick={() => setTab("lista")} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"9px 12px", borderRadius:8, marginBottom:5, cursor:"pointer", transition:"background .15s" }}>
                <div style={{ display:"flex", gap:10, alignItems:"center" }}>
                  <span style={{ width:6, height:6, borderRadius:"50%", background:SMETA[r.status]?.dot||T.accent, display:"inline-block", flexShrink:0 }} />
                  <div>
                    <span style={{ fontSize:11, fontWeight:700, color:T.accent, marginRight:8 }}>{r.num}</span>
                    <span style={{ fontSize:12, color:T.text }}>{r.desc?.substring(0, 45)}...</span>
                  </div>
                </div>
                <div style={{ display:"flex", gap:8, alignItems:"center", flexShrink:0 }}>
                  <Badge s={r.status} />
                  <span style={{ fontSize:10, color:T.text3 }}>{fmt(r.data)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* RIGHT — sidebar */}
        <div>
          {/* Saúde do sistema */}
          <div style={{ ...s.card, marginBottom:"1rem" }}>
            <div style={{ fontSize:13, fontWeight:700, color:T.text, marginBottom:"1rem" }}>{formal ? "" : "🩺 "}Saúde do sistema</div>
            {[
              { l:"RNCs em dia",     ok:vencidas===0,  val:vencidas===0?"✓ Nenhuma vencida":`${vencidas} vencida(s)` },
              { l:"Taxa de eficácia",ok:taxaEf===null||taxaEf>=70, val:taxaEf===null?"— sem RNC encerrada":`${taxaEf}%${taxaEf>=70?" ✓":""}`},
              { l:"Sem responsável", ok:rncs.filter(x=>!x.resp&&rncAtiva(x.status)).length===0, val:rncs.filter(x=>!x.resp&&rncAtiva(x.status)).length===0?"✓ Todas atribuídas":`${rncs.filter(x=>!x.resp&&rncAtiva(x.status)).length} sem responsável` },
              { l:"IPC — Liberações pendentes", ok:ipcPendentes===0, val:ipcPendentes===0?"✓ Nenhuma pendente":`${ipcPendentes} pendente(s)`, link:"ipc" },
              { l:"Laudos aguardando RT", ok:laudosPendentes===0, val:laudosPendentes===0?"✓ Todos assinados":`${laudosPendentes} aguardando assinatura`, link:"laudos" },
            ].map(({ l, ok, val, link }) => (
              <div key={l} onClick={link&&!ok?()=>setTab(link):undefined} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"8px 0", borderBottom:`1px solid ${T.border}`, cursor:link&&!ok?"pointer":"default" }}>
                <span style={{ fontSize:12, color:T.text2 }}>{l}</span>
                <span style={{ fontSize:12, fontWeight:600, color:ok?T.accent:"#ff4f6a" }}>{val}{link&&!ok?" →":""}</span>
              </div>
            ))}
          </div>

          {/* Status rápido */}
          <div style={{ ...s.card, marginBottom:"1rem" }}>
            <div style={{ fontSize:13, fontWeight:700, color:T.text, marginBottom:"1rem" }}>📊 Por status</div>
            {Object.entries(SMETA).map(([st, m]) => {
              const n = rncs.filter(x => x.status === st).length;
              if (!n) return null;
              return <div key={st} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:8 }}>
                <Badge s={st} />
                <span style={{ fontSize:14, fontWeight:700, color:m.c }}>{n}</span>
              </div>;
            })}
          </div>
        </div>
      </div>

      {/* ── CARROSSEL DE BANNERS ── */}
      <div style={{ margin:"0 1.5rem 1.5rem", borderRadius:16, overflow:"hidden", position:"relative", boxShadow:`0 8px 40px rgba(0,0,0,.4)` }}>
        {/* Slides */}
        <div style={{ position:"relative", height:0, paddingBottom:"28%", overflow:"hidden", background:"#000" }}>
          {BANNERS.map((b, i) => (
            <a key={i} href={STORE_URL} target="_blank" rel="noopener noreferrer" style={{ position:"absolute", inset:0, display:"block", opacity: i === slide ? 1 : 0, transition:"opacity .7s ease", cursor:"pointer" }}>
              <img src={b.src} alt={b.alt} style={{ width:"100%", height:"100%", objectFit:"cover", objectPosition:"center", display:"block" }} />
            </a>
          ))}
        </div>

        {/* Controls */}
        <button onClick={() => setSlide(s => (s - 1 + BANNERS.length) % BANNERS.length)} style={{ position:"absolute", left:16, top:"50%", transform:"translateY(-50%)", background:"rgba(0,0,0,.5)", border:"none", color:"#fff", borderRadius:"50%", width:36, height:36, cursor:"pointer", fontSize:16, display:"flex", alignItems:"center", justifyContent:"center", backdropFilter:"blur(4px)" }}>‹</button>
        <button onClick={() => setSlide(s => (s + 1) % BANNERS.length)} style={{ position:"absolute", right:16, top:"50%", transform:"translateY(-50%)", background:"rgba(0,0,0,.5)", border:"none", color:"#fff", borderRadius:"50%", width:36, height:36, cursor:"pointer", fontSize:16, display:"flex", alignItems:"center", justifyContent:"center", backdropFilter:"blur(4px)" }}>›</button>

        {/* Dots */}
        <div style={{ position:"absolute", bottom:12, left:"50%", transform:"translateX(-50%)", display:"flex", gap:6 }}>
          {BANNERS.map((_, i) => (
            <button key={i} className="banner-dot" onClick={() => setSlide(i)} style={{ width: i === slide ? 24 : 8, height:8, borderRadius:4, border:"none", background: i === slide ? "#fff" : "rgba(255,255,255,.4)", cursor:"pointer", padding:0, transition:"all .3s" }} />
          ))}
        </div>

        {/* Label */}
        <div style={{ position:"absolute", bottom:12, right:16, background:"rgba(0,0,0,.5)", color:"rgba(255,255,255,.7)", fontSize:10, padding:"3px 10px", borderRadius:20, backdropFilter:"blur(4px)" }}>
          Clique para visitar a loja →
        </div>
      </div>
    </div>
  );
}

export function ListaTab({ rncs, isViewer, abrirRnc }) {
  const T = useTheme(); const s = useS();
  const [q, setQ] = useState("");
  const [fSt, setFSt] = useState("");
  const [fTp, setFTp] = useState("");
  const [fOrig, setFOrig] = useState("");
  const [espiada, setEspiada] = useState("");
  const rEsp = rncs.find(r => r.id === espiada) || null;
  const fecharEspiada = React.useCallback(() => setEspiada(""), []);
  const list = rncs.filter(r =>
    (!q || [r.desc, r.produto, r.num, r.fornecedor].some(x => x?.toLowerCase().includes(q.toLowerCase()))) &&
    (!fSt || r.status === fSt) && (!fTp || r.tipo === fTp) && (!fOrig || tipoRnc(r) === fOrig)
  );

  // Barra de progresso = as etapas da própria ficha (externa 4, interna 5; reuniões internas são opcionais e não contam).
  const etapasDaBarra = r => etapasDaRnc(r).filter(e => e.id !== "reunioes");
  // RNC encerrada: barra cheia na cor do status — um traço cinza numa Eficaz parecia
  // "ficou faltando", quando o registro está fechado. Em aberto, etapa por etapa.
  const corDoTraco = (r, e) => rncEncerrada(r.status) ? (SMETA[r.status]?.c || T.accent) : (e.estado === "concluida" || e.estado === "dispensada" ? T.accent : T.border);

  const colunasRNC = [
    { key: "num", label: "Nº", render: r => <span style={{ color: T.accent, fontWeight: 700, fontSize: 11 }}>{r.num}</span> },
    { key: "status", label: "Status / Progresso", sortable: false, render: r => (
      <div style={{ minWidth: 180 }}>
        <Badge s={r.status} />
        <div style={{ display: "flex", gap: 2, marginTop: 5 }}>
          {etapasDaBarra(r).map(e => (
            <div key={e.id} title={rncEncerrada(r.status) ? `RNC encerrada (${r.status})` : `${e.label}: ${ROTULO_ESTADO_BARRA[e.estado] || e.estado}`} style={{ flex: 1, height: 3, borderRadius: 2, background: corDoTraco(r, e), transition: "background .3s" }} />
          ))}
        </div>
      </div>
    ) },
    { key: "origem", label: "Origem", accessor: r => tipoRnc(r), render: r => <span style={{ fontSize: 11, color: tipoRnc(r) === "externa" ? T.blue : T.text2 }}>{tipoRnc(r) === "externa" ? "🚚" : "🏭"} {ROTULO_TIPO_RNC[tipoRnc(r)]}</span> },
    { key: "desc", label: "Descrição", maxWidth: 240, nowrap: true, render: r => r.desc },
    { key: "tipo", label: "Tipo", render: r => (
      <><span style={{ display: "inline-block", width: 6, height: 6, borderRadius: "50%", background: tipoCor(r.tipo, T), marginRight: 4 }} />{r.tipo}</>
    ) },
    { key: "sev", label: "Sev.", render: r => <SevB s={r.sev} /> },
    { key: "resp", label: "Responsável", render: r => r.resp || "—" },
    { key: "data", label: "Data", render: r => fmt(r.data) },
    { key: "prazoAC", label: "Prazo AC", render: r => {
      const vencido = past(r.prazoAC) && rncAtiva(r.status);
      return <span style={{ color: vencido ? T.red : T.text2, fontWeight: vencido ? 600 : 400 }}>{vencido ? "⚠ " : ""}{r.prazoAC ? fmt(r.prazoAC) : "—"}</span>;
    } },
  ];

  return (
    <div>
      {/* Filtros */}
      <div style={{ display:"flex", gap:10, marginBottom:"1rem", flexWrap:"wrap" }}>
        <Inp placeholder="🔍 Buscar por número, produto, descrição..." value={q} onChange={e=>setQ(e.target.value)} sx={{ flex:1, minWidth:220 }} />
        <Sel value={fSt} onChange={e=>setFSt(e.target.value)} sx={{ width:"auto", minWidth:165 }}>
          <option value="">Todos os status</option>{Object.keys(SMETA).map(x=><option key={x}>{x}</option>)}
        </Sel>
        <Sel value={fOrig} onChange={e=>setFOrig(e.target.value)} sx={{ width:"auto", minWidth:140 }}>
          <option value="">Interna e externa</option>{TIPOS_RNC.map(x=><option key={x} value={x}>{ROTULO_TIPO_RNC[x]}</option>)}
        </Sel>
        <Sel value={fTp} onChange={e=>setFTp(e.target.value)} sx={{ width:"auto", minWidth:155 }}>
          <option value="">Todos os tipos</option>{Object.keys(TIPOC).map(x=><option key={x}>{x}</option>)}
        </Sel>
      </div>

      {/* Tabela enterprise */}
      {list.length > 0 && (
        <div style={{ fontSize:11, color:T.text3, marginBottom:6 }}>{list.length} registro(s) encontrado(s) · clique em uma linha para espiar a RNC ao lado</div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: rEsp ? "minmax(0,1fr) 300px" : "minmax(0,1fr)", gap: 16, alignItems: "start" }}>
      <Table
        columns={rEsp ? colunasRNC.filter(c => !["tipo", "resp", "origem"].includes(c.key)) : colunasRNC}
        rows={list}
        rowKey={r => r.id}
        onRowClick={r => setEspiada(e => e === r.id ? "" : r.id)}
        rowAccent={r => r.id === espiada ? T.blue : (SMETA[r.status]?.dot || T.accent)}
        sortColDefault="data"
        sortDirDefault="desc"
        perPage={20}
        emptyIcon="📋"
        emptyTitle="Nenhuma RNC encontrada"
        emptySubtitle={isViewer ? "Nenhuma não conformidade registrada." : "Clique em \"+ Nova RNC\" para começar."}
      />
      {rEsp && <EspiadaRnc key={rEsp.id} r={rEsp} onFechar={fecharEspiada} abrirRnc={abrirRnc} />}
      </div>

    </div>
  );
}

export { AnexosUpload, uploadAttachment };

export function openCOA(coa) {
  if (!coa?.url) return;
  if (isExternalStorageUrl(coa.url)) {
    alert("Este arquivo ainda aponta para armazenamento externo antigo. Remova e anexe novamente para salvar no PostgreSQL local do SGQ.");
    return;
  }
  if (abreNoNavegador(coa)) return abrirAnexo(null, coa);
  window.open(coa.url, "_blank", "noopener,noreferrer");
}

const ROTULO_ESTADO_BARRA = { concluida: "concluída", dispensada: "dispensada", atual: "próxima a fazer", bloqueada: "bloqueada", pendente: "pendente" };

export function NovaTab({ user, toast_, setTab, openEmail, doSaveRNC, doUpdateRNC, doSaveDesvio, fornecedores = [], rncPrefill = null, setRncPrefill }) {
  const s = useS(); const T = useTheme();
  const [f, setF] = useState({ tipoRnc: "", data: tod(), status: "Aberta", tipo: "Matéria-prima", sev: "Maior", produto: "", produtoReferencia: "", fornecedor: "", setor: "", detector: "", desc: "", lote: "", nf: "", ordemCompra: "", qtd: "", ref: "", evidencia: "", contencao: "", respCont: "", dataContencao: "", resp: "", prazoCausa: "", prazoAC: "", prazoEfic: "", origemAnalise: "" });
  const modoPrazo = f.modoPrazo || "definicao";
  const [origemDesvio, setOrigemDesvio] = useState(null);
  const [origemRnc, setOrigemRnc] = useState(null);
  const [anexos, setAnexos] = useState([]);
  const [ishikawa, setIshikawa] = useState({ efeito: "", causes: { mao: [], maquina: [], metodo: [], material: [], medicao: [], meioamb: [] }, whys: [], root: "", whyCausa: "" });
  const [w2h, setW2h] = useState([]);
  const [errosCausa, setErrosCausa] = useState([]);
  const [fornSearch, setFornSearch] = useState("");
  const [fornOpen, setFornOpen] = useState(false);
  const [novaAba, setNovaAba] = useState("ident");
  const [assinaturaModal, setAssinaturaModal] = useState(false);
  const [draftId] = useState(() => globalThis.crypto?.randomUUID?.() || `rnc-${Date.now()}-${Math.random().toString(36).slice(2)}`);


  useEffect(() => {
    if (!rncPrefill) return;
    setF(p => ({ ...p,
      produto: rncPrefill.produto || "",
      produtoReferencia: rncPrefill.produtoReferencia || "",
      fornecedor: rncPrefill.fornecedor || "",
      lote: rncPrefill.lote || "",
      detector: rncPrefill.detector || "",
      setor: rncPrefill.setor || p.setor,
      // Na conversão de desvio a severidade vem vazia de propósito: quem tria escolhe.
      sev: rncPrefill.sev !== undefined ? rncPrefill.sev : p.sev,
      desc: rncPrefill.desc || p.desc,
      tipo: rncPrefill.tipo || p.tipo,
      origemAnalise: rncPrefill.origemAnalise || "",
      // Reincidência de RNC ineficaz: o tipo e a NF já vêm (a tela de escolha é pulada).
      tipoRnc: rncPrefill.tipoRnc || p.tipoRnc,
      nf: rncPrefill.nf || p.nf,
      ordemCompra: rncPrefill.ordemCompra || p.ordemCompra,
      tipoOutros: rncPrefill.tipoOutros || p.tipoOutros,
    }));
    if (rncPrefill.origemDesvioDoc) setOrigemDesvio(rncPrefill.origemDesvioDoc);
    if (rncPrefill.origemRncDoc) setOrigemRnc(rncPrefill.origemRncDoc);
    if (rncPrefill.anexos?.length) setAnexos(rncPrefill.anexos);
    setIshikawa(p => ({ ...p, whys: ["", "", "", "", ""] }));
    if (setRncPrefill) setRncPrefill(null);
  }, [rncPrefill]);
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));

  const fornAtivos = fornecedores.filter(x => x.status !== "Inativo" && x.status !== "Bloqueado");
  const fornFiltrados = fornAtivos.filter(x => x.nome.toLowerCase().includes(fornSearch.toLowerCase()));

  const handleAIApply = (result) => {
    if (result.type === "ishikawa") {
      setIshikawa(p => ({ ...p, efeito: result.data.efeito || p.efeito, causes: { mao: result.data.mao || [], maquina: result.data.maquina || [], metodo: result.data.metodo || [], material: result.data.material || [], medicao: result.data.medicao || [], meioamb: result.data.meioamb || [] } }));
      toast_("Causas do Ishikawa aplicadas!", "green");
    } else if (result.type === "5porques") {
      setIshikawa(p => ({ ...p, whys: result.data.porques || [], root: result.data.raiz || "", whyCausa: result.data.causa || "" }));
      toast_("5 Porquês aplicados!", "green");
    } else if (result.type === "5w2h") {
      // Prazo da IA vem como texto ("15 dias"): fica em branco para a pessoa escolher a data.
      const dataIso = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
      setW2h((result.data.acoes || []).map((x, i) => ({ tipo: "Corretiva", why: "", where: "", how: "", howMuch: "", ...x, id: String(Date.now() + i), when: dataIso.test(x.when || "") ? x.when : "", status: "Pendente", evidencias: [] })));
      toast_("Plano 5W2H aplicado!", "green");
    } else if (result.type === "eficacia") {
      set("prazoEfic", "");
      toast_("Critério de eficácia sugerido — copie para o campo!", "green");
    }
  };

  // A RNC nasce assinada pelo elaborador (quem a registra). salvar() só valida e abre o
  // modal de assinatura; o contador só é consumido quando a assinatura é confirmada
  // (em finalizarSalvar), evitando "queimar" número se o elaborador desistir de assinar.
  const salvar = () => {
    const errosTipo = errosAberturaPorTipo(f);
    if (errosTipo.length) { setNovaAba(!f.tipoRnc || !f.fornecedor ? "ident" : "desc"); alert(errosTipo.join(" ")); return; }
    if (!f.desc.trim())        { alert("Preencha a descrição da não conformidade."); return; }
    const ehExterna = f.tipoRnc === "externa";
    // Causa e CAPA na abertura (interna, opcional): com ações, o prazo vem delas.
    const comCapa = !ehExterna && w2h.length > 0;
    if (!ehExterna) {
      const e = errosCausaCapaNaAbertura(ishikawa, w2h);
      setErrosCausa(e);
      if (e.length) { setNovaAba("causa"); toast_("Corrija a aba Causa e CAPA.", "red"); return; }
    }
    if (!ehExterna && !comCapa && modoPrazo === "definicao") {
      if (!f.justificativaPrazo?.trim()) { alert("Informe a justificativa para o prazo em definicao."); return; }
      if (!f.proximaReavaliacao) { alert("Defina a proxima data de reavaliacao."); return; }
      f.prazoAC = "2099-12-31";
    }
    if (!f.sev)                 { alert("Selecione a severidade (Maior / Menor)."); return; }
    if (!f.resp.trim())         { alert(ehExterna ? "Informe o responsável na Herbamed (aba Prazos)." : "Informe o responsável pela ação corretiva."); return; }
    if (!ehExterna && !comCapa && !f.prazoAC) { alert("Defina o prazo para ação corretiva."); return; }
    setAssinaturaModal(true);
  };

  const finalizarSalvar = async (assinaturaElaborador) => {
    try {
      const externa = f.tipoRnc === "externa";
      let draft = { id: draftId, ...f, origemAnalise: f.origemAnalise || null, origemDesvio: origemDesvio?.id || null, origemDesvioNum: origemDesvio?.num || null, origemRnc: origemRnc?.id || null, origemRncNum: origemRnc?.num || null, anexos, ishikawa, w2h, eficacia: { criterio: "", data: "", resp: "", evidencias: "", resultado: "", obs: "" }, historico: [{ data: tod(), acao: "RNC aberta", resp: user.name }, { data: tod(), hora: new Date().toLocaleTimeString("pt-BR"), acao: "Assinatura do elaborador registrada", resp: user.name, tipo: "assinatura" }], criadoPor: user.name, createdAt: Date.now(), assinaturaElaborador, assinaturaRT: null };
      // Externa: o fornecedor tem prazo para responder (padrão de PRAZO_RESPOSTA_FORNECEDOR_DIAS dias corridos, editável).
      if (f.tipoRnc === "externa") draft.prazoRespostaFornecedor = f.prazoRespostaFornecedor || somarDias(f.data || tod(), PRAZO_RESPOSTA_FORNECEDOR_DIAS);
      // Externa: a Herbamed não faz 5 Porquês nem CAPA (o fornecedor responde).
      if (externa) { draft.ishikawa = { efeito: "", causes: {}, whys: [], root: "", whyCausa: "" }; draft.w2h = []; }
      if (!externa && !w2h.length && modoPrazo === "definicao") {
        draft.prazoAC = "";
        draft.historico.push({ data:tod(), acao:"Prazo de acao corretiva em definicao", detalhes:[`Justificativa: ${f.justificativaPrazo}`, `Reavaliar em: ${f.proximaReavaliacao}`], resp:user.name, tipo:"prazo_em_definicao" });
      }
      if (origemRnc) draft.historico.push(historicoDaNova(origemRnc, user.name, tod(), new Date().toLocaleTimeString("pt-BR")));
      if (!externa) draft = comCausaCapaNaAbertura(draft, user.name, tod(), new Date().toLocaleTimeString("pt-BR"));
      const rnc = await doSaveRNC(draft);
      setAssinaturaModal(false);
      // Vínculo bidirecional: marca o desvio de origem como convertido e grava o nº da RNC.
      if (origemDesvio && doSaveDesvio) {
        await doSaveDesvio({ ...origemDesvio, status: "Convertido em RNC", convertidoPor: user.name, convertidoEm: tod(), rncId: rnc.id, rncNum: rnc.num,
          historico: [...(origemDesvio.historico || []), { data: tod(), acao: `Convertido em RNC ${rnc.num}`, resp: user.name }] });
        setOrigemDesvio(null);
      }
      // Vínculo nas duas: a RNC ineficaz ganha a sucessora no histórico.
      if (origemRnc && doUpdateRNC) {
        try { await doUpdateRNC(origemRnc.id, patchSucessora(origemRnc, rnc, user.name, tod(), new Date().toLocaleTimeString("pt-BR"))); }
        catch { toast_(`${rnc.num} registrada, mas o vínculo na ${origemRnc.num} não foi gravado. Avise a Qualidade.`, "red"); setOrigemRnc(null); setTab("lista"); return; }
        setOrigemRnc(null);
      }
      toast_(`${rnc.num} registrada.`, "green", ofertaNotificar(rnc, "abertura", openEmail));
      setTab("lista");
    } catch(e) {
      toast_(fbErr(e), "red");
      console.error(e);
    }
  };
  const rncPreview = { ...f, ishikawa, w2h };

  const bannerDesvio = origemDesvio && (
    <div style={{ fontSize:13, color:T.text, background:`${T.blue}14`, border:`1px solid ${T.blue}44`, borderRadius:8, padding:"10px 14px", marginBottom:12 }}>
      ↗ Convertendo o desvio <strong>{origemDesvio.num}</strong> em RNC
      {anexos.some(a => a.origemDesvio) && <> · {anexos.filter(a => a.origemDesvio).length} anexo(s) do desvio já incluído(s) na aba Descrição</>}
    </div>
  );
  const bannerOrigemRnc = origemRnc && (
    <div style={{ fontSize:13, color:T.text, background:`${T.red}12`, border:`1px solid ${T.red}44`, borderRadius:8, padding:"10px 14px", marginBottom:12 }}>
      ↻ Reincidência da RNC <strong>{origemRnc.num}</strong>, encerrada como Ineficaz. A descrição já traz a original e o resultado da verificação; complete com o que aconteceu agora.
    </div>
  );
  const OPCOES_TIPO = [
    ["interna", "🏭", "RNC interna", "A não conformidade nasceu aqui dentro (processo, produção, laboratório).", "A Herbamed investiga a causa (Ishikawa, 5 Porquês), monta o plano CAPA e verifica a eficácia."],
    ["externa", "🚚", "RNC externa", "A não conformidade veio de um fornecedor (matéria-prima, embalagem, serviço).", "O fornecedor analisa a causa e responde; a Herbamed avalia e verifica no recebimento seguinte. Fornecedor, NF e lote são obrigatórios."],
  ];
  const escolherTipo = k => { set("tipoRnc", k); setNovaAba("ident"); };

  // 1º passo: só a escolha do tipo. O formulário de cada uma abre depois.
  if (!f.tipoRnc) return (
    <div>
      {bannerDesvio}{bannerOrigemRnc}
      <div style={{ fontSize:15, fontWeight:700, marginBottom:4 }}>Que tipo de RNC você vai abrir?</div>
      <div style={{ fontSize:12, color:T.text3, marginBottom:16 }}>A não conformidade veio de um fornecedor ou nasceu aqui dentro?</div>
      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(260px,1fr))", gap:14 }}>
        {OPCOES_TIPO.map(([k, ic, l, quando, como]) => (
          <button key={k} type="button" onClick={() => escolherTipo(k)}
            style={{ ...s.card, textAlign:"left", cursor:"pointer", fontFamily:"inherit", color:T.text, border:`1px solid ${T.border2}`, padding:"20px" }}>
            <div style={{ fontSize:30, marginBottom:8 }}>{ic}</div>
            <div style={{ fontSize:16, fontWeight:700, color:T.accent, marginBottom:6 }}>{l}</div>
            <div style={{ fontSize:13, marginBottom:8 }}>{quando}</div>
            <div style={{ fontSize:12, color:T.text2 }}>{como}</div>
          </button>
        ))}
      </div>
      <div style={{ display:"flex", justifyContent:"flex-end", marginTop:16 }}>
        <button style={s.btn} onClick={() => setTab("lista")}>Cancelar</button>
      </div>
    </div>
  );
  const opcaoAtual = OPCOES_TIPO.find(o => o[0] === f.tipoRnc);

  return (
    <div>
      {bannerDesvio}{bannerOrigemRnc}
      <div style={{ display:"flex", alignItems:"center", gap:10, flexWrap:"wrap", background:T.surf, border:`1px solid ${T.border}`, borderRadius:10, padding:"10px 14px", marginBottom:12 }}>
        <span style={{ fontSize:20 }}>{opcaoAtual[1]}</span>
        <div style={{ flex:1, minWidth:200 }}>
          <div style={{ fontSize:14, fontWeight:700 }}>Nova {opcaoAtual[2]}</div>
          <div style={{ fontSize:11, color:T.text2 }}>{opcaoAtual[4]}</div>
        </div>
        <button type="button" style={{ ...s.btn, fontSize:12 }} onClick={() => set("tipoRnc", "")}>Trocar tipo</button>
      </div>
      {/* ── Abas do formulário ── */}
      <div style={{ display:"flex", gap:6, marginBottom:16, flexWrap:"wrap" }}>
        {[["ident","🪪 Identificação"],["desc","📝 Descrição"],["contencao","⚡ Contenção"],...(f.tipoRnc==="interna"?[["causa","🔍 Causa e CAPA (opcional)"]]:[]),["prazos","🗓️ Prazos"]].map(([k,l])=>(
          <button key={k} onClick={()=>setNovaAba(k)}
            style={{ padding:"8px 18px", borderRadius:8, border:"none", cursor:"pointer", fontFamily:"inherit", fontSize:13, fontWeight:600,
              background:novaAba===k?T.accent:T.surf, color:novaAba===k?"#fff":T.text2, transition:"all .15s" }}>
            {l}
          </button>
        ))}
      </div>

      {novaAba==="ident" && (
      <div style={{ ...s.card }}>
        <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:8 }}>
          <SecTitle icon="🪪" ch="Identificação" />
          <span style={{ fontSize:13, fontWeight:600, color:"#6366f1", background:"#eef2ff", border:"1px solid #c7d2fe", borderRadius:8, padding:"4px 12px" }}>
            Nº atribuído ao salvar
          </span>
        </div>
        <G3 ch={<><F lbl="Data de abertura" tip="Data em que a não conformidade foi detectada. Use a data real da ocorrência, não a data de registro." ch={<Inp type="date" value={f.data} onChange={e => set("data", e.target.value)} />} /><F lbl="Status" tip="Estado atual da RNC. Novas RNCs iniciam como Aberta. O status evolui conforme o tratamento avança." ch={<Sel value={f.status} onChange={e => set("status", e.target.value)}>{Object.keys(SMETA).map(x => <option key={x}>{x}</option>)}</Sel>} /><F lbl="Severidade" tip="Maior: impacto significativo na qualidade. Menor: desvio leve sem impacto direto ao produto." ch={<Sel value={f.sev} onChange={e => set("sev", e.target.value)}><option value="">— Selecione —</option>{SEVERIDADES_RNC.map(x => <option key={x}>{x}</option>)}</Sel>} /></>} />
        <G3 ch={<>
          <F lbl="Tipo de não conformidade" tip="Classifique a origem da NC. Ex: Matéria-prima (insumo fora do padrão), Processo (falha na fabricação), Produto acabado (produto final com desvio)." ch={
            <div>
              <Sel value={f.tipo} onChange={e => set("tipo", e.target.value)}>
                {Object.keys(TIPOC).map(x => <option key={x}>{x}</option>)}
              </Sel>
              {f.tipo === "Outros" && (
                <Inp
                  placeholder="Descreva o tipo..."
                  value={f.tipoOutros || ""}
                  onChange={e => set("tipoOutros", e.target.value)}
                  sx={{ marginTop: 8 }}
                />
              )}
            </div>
          } />
          <F lbl="Setor" tip="Setor onde a não conformidade foi identificada. Ex: Controle de Qualidade, Produção, Logística." ch={<Inp value={f.setor} onChange={e => set("setor", e.target.value)} />} />
          <F lbl="Detectado por" tip="Nome completo do colaborador que identificou a não conformidade." ch={<Inp value={f.detector} onChange={e => set("detector", e.target.value)} />} />
        </>} />
        <G2 ch={<><F lbl="Produto / Material" tip="Nome do produto ou matéria-prima envolvida. Digite parte do nome ou o código: os materiais cadastrados (do Areco) aparecem na lista e, ao escolher um, o código interno é preenchido. Produto que não está na lista pode ser digitado à mão." ch={<CampoMaterial value={f.produto} onChange={v => set("produto", v)} referencia={f.produtoReferencia} onReferencia={v => set("produtoReferencia", v)} />} />
          <F lbl="Fornecedor" tip="Fornecedor relacionado à NC. Preencha se a origem for matéria-prima ou material de embalagem de terceiros." ch={
            <div style={{ position:"relative" }}>
              <div style={{ display:"flex", gap:6 }}>
                <Inp
                  placeholder={fornAtivos.length > 0 ? "Selecionar ou digitar fornecedor..." : "Digite o fornecedor..."}
                  value={f.fornecedor}
                  onChange={e => { set("fornecedor", e.target.value); setFornSearch(e.target.value); setFornOpen(true); }}
                  onFocus={() => setFornOpen(true)}
                />
                {fornAtivos.length > 0 && (
                  <button onClick={() => setFornOpen(o => !o)} style={{ ...s.btn, padding:"8px 10px", fontSize:12, flexShrink:0 }}>▾</button>
                )}
              </div>
              {fornOpen && fornFiltrados.length > 0 && (
                <div style={{ position:"absolute", top:"calc(100%+4px)", left:0, right:0, background:T.card2, border:`1px solid ${T.border2}`, borderRadius:10, boxShadow:"0 8px 24px rgba(0,0,0,.4)", zIndex:200, maxHeight:180, overflowY:"auto" }}>
                  {fornFiltrados.map(forn => (
                    <div key={forn.id} onClick={() => { set("fornecedor", forn.nome); setFornOpen(false); setFornSearch(""); }} style={{ padding:"9px 14px", cursor:"pointer", fontSize:13, color:T.text, borderBottom:`1px solid ${T.border}`, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                      <span>{forn.nome}</span>
                      <span style={{ fontSize:10, color:T.text3 }}>{forn.categoria}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          } />
        </>} />
      </div>
      )}

      {novaAba==="desc" && (<>
      <div style={s.card}>
        <SecTitle icon="📝" ch="Descrição" />
        <F lbl="Descrição da não conformidade" tip="Descreva objetivamente o que foi encontrado fora do padrão. Ex: Cápsulas do lote 2024-001 apresentaram coloração amarelada em 3% das unidades." ch={<TA rows={4} placeholder="Descreva o problema observado, local, data e impacto..." value={f.desc} onChange={e => set("desc", e.target.value)} />} />
        {(() => { const linha = <><F lbl="Nº do lote" tip="Número do lote afetado conforme registrado no sistema de rastreabilidade. Essencial para eventual recall ou bloqueio de lote." ch={<Inp placeholder="Ex: LOTE-2025-XXX" value={f.lote} onChange={e => set("lote", e.target.value)} />} /><F lbl="Nº da Nota Fiscal" tip="Nota Fiscal de entrada do material (quando aplicável). Amarra o lote reprovado à entrada para eventual devolução/recusa ao fornecedor." ch={<Inp placeholder="Ex: NF 12345" value={f.nf} onChange={e => set("nf", e.target.value)} />} /><F lbl="Quantidade afetada" tip="Quantidade de unidades, kg ou litros afetados. Ex: 500 cápsulas, 20kg, 2 tambores." ch={<Inp placeholder="Ex: 100 kg / 500 unidades" value={f.qtd} onChange={e => set("qtd", e.target.value)} />} />{f.tipoRnc === "externa" && <F lbl="Nº da ordem de compra" tip="Ordem de compra (pedido) do material, quando houver. Ajuda Compras a localizar o pedido junto ao fornecedor. Opcional." ch={<Inp placeholder="Ex: OC 4500012345" value={f.ordemCompra} onChange={e => set("ordemCompra", e.target.value)} />} />}</>; return f.tipoRnc === "externa" ? <G4 ch={linha} /> : <G3 ch={linha} />; })()}
        <F lbl="Referência normativa" tip="Norma ou procedimento que define o padrão descumprido. Ex: PO-CQ-003, RDC 658/2022, Especificação Técnica ETE-001." ch={<Inp placeholder="Ex: Farmacopeia Brasileira / Especificação interna" value={f.ref} onChange={e => set("ref", e.target.value)} />} />
        <F lbl="Evidências (descrição)" tip="Descreva as evidências coletadas. Ex: Foto registrada, amostra retida, laudo de análise nº 123. Anexe os arquivos abaixo." ch={<Inp value={f.evidencia} onChange={e => set("evidencia", e.target.value)} placeholder="Ex: Laudo de análise, registro fotográfico, relatório..." />} />
        <F lbl="📎 Anexos (fotos, laudos, documentos)" tip="Adicione fotos, laudos ou documentos que comprovem a não conformidade. Formatos aceitos: JPG, PNG, PDF." ch={<AnexosUpload anexos={anexos} setAnexos={setAnexos} />} />
      </div>

      {/* AI PANEL */}
      {f.desc.trim().length > 20 && (
        <AIPanel rnc={rncPreview} onApply={handleAIApply} />
      )}
      </>)}

      {novaAba==="contencao" && (
      <div style={s.card}>
        <SecTitle icon="⚡" ch="Ação de contenção" />
        <F lbl="Ação realizada" tip="Descreva a ação imediata de contenção já executada. Ex: Lote bloqueado e segregado na área de quarentena. Produção suspensa até investigação." ch={<TA rows={3} value={f.contencao} onChange={e => set("contencao", e.target.value)} />} />
        <G2 ch={<><F lbl="Responsável" tip="Nome do responsável pela execução da ação de contenção." ch={<Inp value={f.respCont} onChange={e => set("respCont", e.target.value)} />} /><F lbl="Data" tip="Data em que a ação de contenção foi executada." ch={<Inp type="date" value={f.dataContencao} onChange={e => set("dataContencao", e.target.value)} />} /></>} />
      </div>
      )}

      {novaAba==="causa" && f.tipoRnc==="interna" && (
        <CausaCapaAbertura ishikawa={ishikawa} setIshikawa={setIshikawa} w2h={w2h} setW2h={setW2h} autor={user.name} erros={errosCausa} efeitoPadrao={(f.desc || "").split("\n")[0].substring(0, 120)} />
      )}

      {novaAba==="prazos" && f.tipoRnc === "externa" && (
      <div style={s.card}>
        <SecTitle icon="🗓️" ch="Prazos e responsabilidades" />
        <div style={{ fontSize: 12, color: T.text3, marginBottom: 12 }}>RNC externa: o fornecedor faz a análise de causa e o plano de ação. Aqui vale só o prazo para ele responder.</div>
        <G2 ch={<>
          <F lbl="Responsável na Herbamed" tip="Quem acompanha a RNC: cobra o fornecedor, avalia a resposta e verifica o recebimento seguinte." ch={<Inp value={f.resp} onChange={e => set("resp", e.target.value)} placeholder="Ex.: Ana (Qualidade)" />} />
          <F lbl="Prazo de resposta do fornecedor" tip={`Padrão de ${PRAZO_RESPOSTA_FORNECEDOR_DIAS} dias corridos a partir da abertura.`} ch={<Inp type="date" value={f.prazoRespostaFornecedor || somarDias(f.data || tod(), PRAZO_RESPOSTA_FORNECEDOR_DIAS)} onChange={e => set("prazoRespostaFornecedor", e.target.value)} />} />
        </>} />
      </div>
      )}
      {novaAba==="prazos" && f.tipoRnc !== "externa" && (
      <div style={s.card}>
        <SecTitle icon="🗓️" ch="Prazos e responsabilidades" />
        {w2h.length > 0 ? (
        <div style={{marginBottom:12,padding:10,border:`1px solid ${T.border}`,borderRadius:8,fontSize:12,color:T.text2}}>
          O prazo da ação corretiva vem do plano CAPA preenchido na aba Causa e CAPA: a ação mais tardia.
        </div>
        ) : (
        <div style={{marginBottom:12,padding:10,border:`1px solid ${T.border}`,borderRadius:8}}>
          <F lbl="Planejamento do prazo" ch={<select value={modoPrazo} onChange={e=>set("modoPrazo",e.target.value)} style={{...s.inp,width:"100%"}}><option value="definicao">Prazo em definicao</option><option value="definido">Prazo definido</option></select>} />
          {modoPrazo==="definicao" && <><F lbl="Justificativa" ch={<TA rows={2} value={f.justificativaPrazo||""} onChange={e=>set("justificativaPrazo",e.target.value)} />} /><F lbl="Proxima reavaliacao" ch={<Inp type="date" value={f.proximaReavaliacao||""} onChange={e=>set("proximaReavaliacao",e.target.value)} />} /></>}
        </div>
        )}
        <G3 ch={<><F lbl="Responsável pela análise" tip="Nome do responsável por conduzir a análise de causa raiz (Ishikawa + 5 Porquês) e elaborar o plano de ação corretiva." ch={<Inp value={f.resp} onChange={e => set("resp", e.target.value)} />} /><F lbl="Prazo — análise de causa" tip="Data limite para conclusão da análise de causa raiz (Ishikawa + 5 Porquês). Recomendado: até 15 dias após a abertura." ch={<Inp type="date" value={f.prazoCausa} onChange={e => set("prazoCausa", e.target.value)} />} />{w2h.length === 0 && <F lbl="Prazo — ação corretiva" tip="Data limite para execução de todas as ações do plano 5W2H. Recomendado: até 30 dias após a análise de causa." ch={<Inp type="date" value={f.prazoAC} onChange={e => set("prazoAC", e.target.value)} />} />}</>} />
        <F lbl="Prazo — verificação de eficácia" tip="Data em que será verificado se a ação corretiva foi eficaz e o problema não voltou. Recomendado: 90 dias após a ação corretiva." ch={<Inp type="date" value={f.prazoEfic} onChange={e => set("prazoEfic", e.target.value)} sx={{ maxWidth: 300 }} />} />
      </div>
      )}

      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", paddingBottom: ".5rem" }}>
        <button style={s.btn} onClick={() => setTab("lista")}>Cancelar</button>
        <button style={s.btnA} onClick={salvar}>Assinar e salvar RNC →</button>
      </div>

      {assinaturaModal && (
        <AssinaturaModal
          user={user}
          titulo="Nova RNC — assinatura do elaborador"
          contexto={`RNC|${draftId}`}
          papel="Elaborador"
          onClose={() => setAssinaturaModal(false)}
          onConfirm={finalizarSalvar}
        />
      )}
    </div>
  );
}

// IshikawaTab saiu na onda 3: a análise de causa é editada dentro da ficha da RNC
// (AnaliseCausa.jsx), e a entrada do menu virou a fila FilaAnaliseCausa. CAPATab saiu na
// onda 4 pelo mesmo caminho: PlanoCapa.jsx (editor na ficha) + FilaCapa (menu), e
// EficaciaTab na onda 5: Eficacia.jsx (editor na ficha) + FilaEficacia (menu).

// Os gráficos vêm com o recharts num pedaço à parte: o RncTabs vai na carga inicial.
const graficosRnc = () => import("./GraficosRnc");
const lazyGrafico = nome => lazy(() => graficosRnc().then(m => ({ default: m[nome] })));
const TendenciaRnc = lazyGrafico("TendenciaRnc");
const StatusRosca = lazyGrafico("StatusRosca");
const BarrasPorTipo = lazyGrafico("BarrasPorTipo");
const ParetoRnc = lazyGrafico("ParetoRnc");

function GraficoCarregando() {
  const T = useTheme();
  return <div style={{ height:260, display:"flex", alignItems:"center", justifyContent:"center", color:T.text3, fontSize:12 }}>Carregando gráficos…</div>;
}

export function DashTab({ rncs }) {
  const T = useTheme(); const s = useS();
  const [dashTab, setDashTab] = useState("kpis");
  const [selPeriodo, setSelPeriodo] = usePeriodo("rnc-dashboard", "12m");

  // Duas famílias de número nesta tela:
  // - do PERÍODO: RNCs abertas (campo `data`) dentro do filtro — total, eficácia,
  //   tempo médio, reincidência, Pareto;
  // - da SITUAÇÃO ATUAL: abertas agora, vencidas, GUT e PDCA — "vencidas em março"
  //   não quer dizer nada, então essas olham todas as RNCs e dizem isso na tela.
  const todas = rncs;
  const periodo = resolverPeriodo(selPeriodo, { datas: todas.map(r => r.data) });
  const doPer = filtrarPorPeriodo(todas, periodo, r => r.data);

  const tot = doPer.length;
  const { eficazes: ef, encerradas, taxa: taxaEf } = taxaEficaciaRNC(doPer);
  const ab = todas.filter(x=>x.status==="Aberta").length;
  const venc = todas.filter(r=>r.prazoAC&&r.prazoAC<tod()&&rncAtiva(r.status));

  // Tempo médio resolução
  const resolvidas = doPer.filter(x=>x.status==="Eficaz"&&x.data&&x.eficacia?.data);
  const tempoMedio = resolvidas.length>0?Math.round(resolvidas.reduce((a,r)=>{
    const d1=new Date(r.data);const d2=new Date(r.eficacia.data);
    return a+(d2-d1)/(1000*60*60*24);
  },0)/resolvidas.length):null;

  // Reincidência (mesma causa raiz)
  const causas = {};
  doPer.filter(x=>x.ishikawa?.root).forEach(r=>{ causas[r.ishikawa.root]=(causas[r.ishikawa.root]||0)+1; });
  const reincidentes = Object.values(causas).filter(v=>v>1).length;

  // Séries dos gráficos (cálculo em indicadoresRncLogic, testado)
  const tendencia = tendenciaMensal(doPer, todas, mesesDoPeriodo(periodo, 24));
  const porStatus = contagem(doPer, r => r.status);
  const porTipo = contagem(doPer, r => r.tipo);
  const paretoTipo = pareto(porTipo);
  const paretoForn = pareto(contagem(doPer, r => (r.fornecedor && r.fornecedor !== "—" && r.fornecedor !== "-") ? r.fornecedor : null)).slice(0, 10);

  // PDCA — agrupar RNCs por fase
  const pdcaFases = {
    P: todas.filter(x=>x.status==="Aberta"||x.status==="Em andamento").filter(x=>!x.ishikawa?.root),
    D: todas.filter(x=>x.ishikawa?.root&&(!x.w2h||x.w2h.length===0)),
    C: todas.filter(x=>x.w2h?.length>0&&x.status==="Pendente verificação"),
    A: todas.filter(x=>x.status==="Eficaz"),
  };

  // Matriz GUT das RNCs abertas
  const gutRncs = gutRank(todas);
  const comPeriodo = dashTab==="kpis" || dashTab==="pareto";

  const DASH_TABS=[
    {id:"kpis",icon:"📈",label:"KPIs"},
    {id:"pareto",icon:"📊",label:"Pareto"},
    {id:"gut",icon:"🎯",label:"Matriz GUT"},
    {id:"pdca",icon:"🔄",label:"PDCA"},
  ];

  return (
    <div>
      {/* Sub-navegação */}
      <div style={{ display:"flex", gap:4, marginBottom:"1rem", background:T.surf, border:`1px solid ${T.border}`, borderRadius:10, padding:4 }}>
        {DASH_TABS.map(dt=>(
          <button key={dt.id} onClick={()=>setDashTab(dt.id)} style={{ flex:1, padding:"7px 10px", border:dashTab===dt.id?`1px solid ${T.accent}33`:"1px solid transparent", background:dashTab===dt.id?T.accentDim:"transparent", color:dashTab===dt.id?T.accent:T.text2, cursor:"pointer", fontFamily:"inherit", fontSize:12, fontWeight:dashTab===dt.id?600:400, borderRadius:8, display:"flex", alignItems:"center", justifyContent:"center", gap:5 }}>
            {dt.icon} {dt.label}
          </button>
        ))}
      </div>

      {comPeriodo
        ? <FiltroPeriodo sel={selPeriodo} onChange={setSelPeriodo} periodo={periodo}>
            <span style={{ fontSize:12, color:T.text3 }}>{tot} RNC(s) abertas no período</span>
          </FiltroPeriodo>
        : <div style={{ marginBottom:12 }}><SituacaoAtual>Situação atual de todas as RNCs — esta visão independe do período</SituacaoAtual></div>}

      {/* ── KPIs ── */}
      {dashTab==="kpis"&&(
        <>
          {/* Cards principais */}
          <div className="kpi-grid" style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:12, marginBottom:"1rem" }}>
            {[
              {l:"Taxa de Eficácia",n:taxaEf===null?"—":`${taxaEf}%`,c:taxaEf===null?T.text3:taxaEf>=70?T.accent:"#ff8c42",sub:`${ef} eficaz(es) de ${encerradas} encerrada(s)`,icon:"✅",trend:taxaEf===null?"Sem encerradas":taxaEf>=70?"↑ Bom":"↓ Atenção"},
              {l:"RNCs Abertas",n:ab,c:ab>0?"#ff4f6a":T.accent,sub:"Hoje — independe do período",icon:"📋",trend:ab===0?"✓ Limpo":"⚠ Pendente"},
              {l:"Tempo Médio Resolução",n:tempoMedio?`${tempoMedio}d`:"N/D",c:T.blue,sub:"Da abertura à eficácia",icon:"⏱️",trend:tempoMedio&&tempoMedio<=30?"↑ Eficiente":tempoMedio?"↓ Avaliar":"—"},
              {l:"Causa Raiz Reincidente",n:reincidentes,c:reincidentes>0?"#ff8c42":T.accent,sub:"Mesma causa em +1 RNC",icon:"🔄",trend:reincidentes===0?"✓ Sem reincidência":"⚠ Atenção"},
            ].map(({l,n,c,sub,icon,trend})=>(
              <div key={l} style={{ background:T.card, border:`1px solid ${c}22`, borderRadius:14, padding:"1.1rem", position:"relative", overflow:"hidden", boxShadow:`0 0 20px ${c}10` }}>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:8 }}>
                  <span style={{ fontSize:22, opacity:.5 }}>{icon}</span>
                  <span style={{ fontSize:10, fontWeight:600, color:c, background:`${c}18`, padding:"2px 8px", borderRadius:20 }}>{trend}</span>
                </div>
                <div style={{ fontSize:30, fontWeight:800, color:c, lineHeight:1, marginBottom:4 }}>{n}</div>
                <div style={{ fontSize:11, fontWeight:700, color:T.text, marginBottom:2 }}>{l}</div>
                <div style={{ fontSize:10, color:T.text3 }}>{sub}</div>
                <div style={{ position:"absolute", bottom:-12, right:-12, width:60, height:60, borderRadius:"50%", background:c, opacity:.05 }}/>
              </div>
            ))}
          </div>

          {/* KPIs secundários */}
          <div className="kpi-grid" style={{ display:"grid", gridTemplateColumns:"repeat(5,1fr)", gap:10, marginBottom:"1rem" }}>
            {[
              ["Total no período",tot,T.accent],
              ["Maiores",doPer.filter(x=>x.sev==="Maior").length,"#ff8c42"],
              ["Vencidas hoje",venc.length,"#ffd166"],
              ["Eficazes",ef,T.accent],
              ["Ineficazes",doPer.filter(x=>x.status==="Ineficaz").length,"#ff8c42"],
            ].map(([l,n,c])=>(
              <div key={l} style={{ background:T.surf, border:`1px solid ${T.border}`, borderRadius:10, padding:"10px 14px", textAlign:"center" }}>
                <div style={{ fontSize:22, fontWeight:700, color:c }}>{n}</div>
                <div style={{ fontSize:10, color:T.text3, textTransform:"uppercase", letterSpacing:".04em", marginTop:2 }}>{l}</div>
              </div>
            ))}
          </div>

          {/* Gráficos (carregados à parte, com o recharts) */}
          <Suspense fallback={<GraficoCarregando />}>
            <div style={{ marginBottom:14 }}><TendenciaRnc dados={tendencia} /></div>
            <div className="grid-2">
              <StatusRosca dados={porStatus} />
              <BarrasPorTipo dados={porTipo} />
            </div>
          </Suspense>

          {/* Vencidas */}
          {venc.length>0&&<div style={{ ...s.card, marginTop:14 }}>
            <SecTitle icon="⚠️" ch="Prazos de ação corretiva vencidos"/>
            <div style={{ marginTop:-6, marginBottom:10 }}><SituacaoAtual /></div>
            {venc.map(r=>(
              <div key={r.id} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"10px 14px", background:"#ff4f6a12", border:"1px solid #ff4f6a30", borderRadius:10, marginBottom:8 }}>
                <div><div style={{ fontSize:13, fontWeight:600, color:"#ff4f6a" }}>{r.num}</div><div style={{ fontSize:12, color:T.text2, marginTop:2 }}>{r.desc?.substring(0,55)}...</div></div>
                <div style={{ textAlign:"right" }}><div style={{ fontSize:11, color:"#ff4f6a", fontWeight:700 }}>VENCIDO</div><div style={{ fontSize:11, color:T.text3 }}>{fmt(r.prazoAC)}</div></div>
              </div>
            ))}
          </div>}
        </>
      )}

      {/* ── PARETO ── */}
      {dashTab==="pareto"&&(
        <Suspense fallback={<GraficoCarregando />}>
          <div style={{ marginBottom:14 }}>
            <ParetoRnc icon="📊" titulo="Pareto — Tipos de Não Conformidade"
              sub="Barras: RNCs por tipo · Linha: % acumulado — os tipos em destaque somam ~80% das NCs"
              dados={paretoTipo} vazio="Nenhuma RNC no período." />
          </div>
          <div style={{ marginBottom:14, padding:"10px 14px", background:`${T.accent}12`, border:`1px solid ${T.accent}22`, borderRadius:8, fontSize:12, color:T.text2 }}>
            💡 <b style={{ color:T.accent }}>Regra 80/20:</b> Os tipos destacados em verde representam ~80% das não conformidades. Priorize ações preventivas nessas categorias para o maior impacto.
          </div>
          <ParetoRnc icon="🏭" titulo="Pareto — Fornecedores com maior incidência"
            sub={paretoForn.length===10?"Os 10 fornecedores que mais geram não conformidades no período":"Fornecedores que mais geram não conformidades no período"}
            dados={paretoForn} vazio="Nenhum fornecedor identificado nas RNCs do período." />
        </Suspense>
      )}

      {/* ── MATRIZ GUT ── */}
      {dashTab==="gut"&&(
        <div>
          <div style={{ ...s.card, marginBottom:14 }}>
            <div style={{ fontSize:13, fontWeight:600, color:T.text, marginBottom:4 }}>Matriz GUT — Priorização de RNCs</div>
            <div style={{ fontSize:11, color:T.text2, marginBottom:"1rem", paddingBottom:".75rem", borderBottom:`1px solid ${T.border}` }}>
              Classifica automaticamente as RNCs abertas por Gravidade × Urgência × Tendência. Maior pontuação = maior prioridade.
            </div>
            <div style={{ display:"flex", gap:10, marginBottom:"1rem" }}>
              {[["G","Gravidade","Impacto no processo/produto"],["U","Urgência","Necessidade de ação imediata"],["T","Tendência","Propensão a piorar"]].map(([l,t,d])=>(
                <div key={l} style={{ flex:1, background:T.surf, borderRadius:10, padding:"10px 14px", border:`1px solid ${T.border}` }}>
                  <div style={{ fontSize:20, fontWeight:800, color:T.accent, lineHeight:1 }}>{l}</div>
                  <div style={{ fontSize:12, fontWeight:600, color:T.text, marginTop:2 }}>{t}</div>
                  <div style={{ fontSize:10, color:T.text3 }}>{d}</div>
                </div>
              ))}
              <div style={{ display:"flex", alignItems:"center", justifyContent:"center", fontSize:18, color:T.text3, padding:"0 8px" }}>×</div>
              <div style={{ flex:1, background:T.accentDim, border:`1px solid ${T.accent}33`, borderRadius:10, padding:"10px 14px" }}>
                <div style={{ fontSize:20, fontWeight:800, color:T.accent, lineHeight:1 }}>GUT</div>
                <div style={{ fontSize:12, fontWeight:600, color:T.text, marginTop:2 }}>Pontuação</div>
                <div style={{ fontSize:10, color:T.text2 }}>G×U×T (1-125)</div>
              </div>
            </div>

            {gutRncs.length===0?<div style={{ color:T.text3, fontSize:13, textAlign:"center", padding:"2rem" }}>Nenhuma RNC aberta ou em andamento.</div>:
            gutRncs.map((r,i)=>{
              const gutColor=r.gut>=75?"#ff4f6a":r.gut>=27?"#ff8c42":"#ffd166";
              const prioridade=r.gut>=75?"🔴 ALTA":r.gut>=27?"🟠 MÉDIA":"🟡 BAIXA";
              return <div key={r.id} style={{ background:T.surf, border:`1px solid ${r.gut>=75?"#ff4f6a33":T.border}`, borderRadius:10, padding:"12px 16px", marginBottom:8, display:"flex", alignItems:"center", gap:14 }}>
                <div style={{ width:40, height:40, borderRadius:10, background:`${gutColor}22`, display:"flex", alignItems:"center", justifyContent:"center", flexDirection:"column", flexShrink:0 }}>
                  <div style={{ fontSize:16, fontWeight:800, color:gutColor, lineHeight:1 }}>{r.gut}</div>
                  <div style={{ fontSize:8, color:T.text3 }}>GUT</div>
                </div>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:4 }}>
                    <span style={{ fontSize:11, fontWeight:700, color:T.accent }}>{r.num}</span>
                    <SevB s={r.sev}/>
                    <span style={{ fontSize:10, fontWeight:600, color:gutColor }}>{prioridade}</span>
                  </div>
                  <div style={{ fontSize:12, color:T.text, marginBottom:4 }}>{r.desc?.substring(0,70)}...</div>
                  <div style={{ fontSize:10, color:T.text2 }}>
                    G={r.G} · U={r.U} · T={r.T} · Resp: {r.resp||"—"}{past(r.prazoAC)?" · ⚠ VENCIDO":""}
                  </div>
                </div>
                <div style={{ textAlign:"center", flexShrink:0 }}>
                  <div style={{ fontSize:10, color:T.text3 }}>Prioridade</div>
                  <div style={{ fontSize:18, fontWeight:700, color:gutColor }}>#{i+1}</div>
                </div>
              </div>;
            })}
            <div style={{ marginTop:"1rem", padding:"10px 14px", background:`${T.accent}12`, border:`1px solid ${T.accent}22`, borderRadius:8, fontSize:12, color:T.text2 }}>
              💡 <b style={{ color:T.accent }}>Como usar:</b> Resolva as RNCs na ordem do ranking GUT. As pontuações são calculadas automaticamente com base na severidade e prazo de cada RNC.
            </div>
          </div>
        </div>
      )}

      {/* ── PDCA ── */}
      {dashTab==="pdca"&&(
        <div>
          <div style={{ ...s.card, marginBottom:14 }}>
            <div style={{ fontSize:13, fontWeight:600, color:T.text, marginBottom:4 }}>Ciclo PDCA — Visão do Ciclo de Melhoria</div>
            <div style={{ fontSize:11, color:T.text2, marginBottom:"1rem", paddingBottom:".75rem", borderBottom:`1px solid ${T.border}` }}>
              Mostra em qual fase do ciclo PDCA cada RNC se encontra atualmente.
            </div>

            {/* PDCA wheel visual */}
            <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12, marginBottom:"1.5rem" }}>
              {[
                {l:"P — Plan",sub:"Planejar",desc:"Abertas sem análise de causa",color:"#4fc3f7",rncs_:pdcaFases.P,icon:"📋"},
                {l:"D — Do",sub:"Executar",desc:"Causa identificada, aguardando 5W2H",color:"#ffd166",rncs_:pdcaFases.D,icon:"⚙️"},
                {l:"C — Check",sub:"Verificar",desc:"Plano executado, em verificação",color:"#ff8c42",rncs_:pdcaFases.C,icon:"🔍"},
                {l:"A — Act",sub:"Agir",desc:"Ação eficaz — padronizar",color:"#2ab84a",rncs_:pdcaFases.A,icon:"✅"},
              ].map(({l,sub,desc,color,rncs_,icon})=>(
                <div key={l} style={{ background:T.surf, border:`1px solid ${color}33`, borderRadius:12, padding:"1rem", position:"relative", overflow:"hidden" }}>
                  <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:8 }}>
                    <div>
                      <div style={{ fontSize:16, fontWeight:800, color, lineHeight:1 }}>{l}</div>
                      <div style={{ fontSize:11, color:T.text2, marginTop:2 }}>{sub} — {desc}</div>
                    </div>
                    <div style={{ textAlign:"right" }}>
                      <div style={{ fontSize:28, fontWeight:800, color }}>{rncs_.length}</div>
                      <div style={{ fontSize:9, color:T.text3 }}>RNC(s)</div>
                    </div>
                  </div>
                  {rncs_.length>0&&(
                    <div style={{ display:"flex", flexDirection:"column", gap:4 }}>
                      {rncs_.slice(0,3).map(r=>(
                        <div key={r.id} style={{ fontSize:11, color:T.text2, background:T.card, borderRadius:6, padding:"4px 8px", display:"flex", justifyContent:"space-between" }}>
                          <span style={{ fontWeight:600, color }}>{r.num}</span>
                          <span style={{ overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", maxWidth:160 }}>{r.desc?.substring(0,35)}...</span>
                        </div>
                      ))}
                      {rncs_.length>3&&<div style={{ fontSize:10, color:T.text3, textAlign:"center" }}>+{rncs_.length-3} mais</div>}
                    </div>
                  )}
                  <div style={{ position:"absolute", bottom:-16, right:-16, width:60, height:60, borderRadius:"50%", background:color, opacity:.08 }}/>
                </div>
              ))}
            </div>

            {/* Fluxo visual */}
            <div style={{ display:"flex", alignItems:"center", justifyContent:"center", gap:8, padding:"12px 0", borderTop:`1px solid ${T.border}` }}>
              {[["P","📋","#4fc3f7"],["D","⚙️","#ffd166"],["C","🔍","#ff8c42"],["A","✅","#2ab84a"]].map(([l,icon,c],i)=>(
                <React.Fragment key={l}>
                  <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:4 }}>
                    <div style={{ width:44, height:44, borderRadius:"50%", background:`${c}22`, border:`2px solid ${c}55`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:18 }}>{icon}</div>
                    <span style={{ fontSize:12, fontWeight:700, color:c }}>{l}</span>
                  </div>
                  {i<3&&<div style={{ fontSize:20, color:T.text3, fontWeight:300 }}>→</div>}
                </React.Fragment>
              ))}
              <div style={{ fontSize:16, color:T.text3 }}>↻</div>
            </div>

            <div style={{ marginTop:"1rem", padding:"10px 14px", background:`${T.accent}12`, border:`1px solid ${T.accent}22`, borderRadius:8, fontSize:12, color:T.text2 }}>
              💡 <b style={{ color:T.accent }}>Ciclo PDCA:</b> RNCs sem análise de causa estão em P. Após Ishikawa/5 Porquês vão para D. Após 5W2H executado vão para C. Quando eficaz, chegam em A — padronize a solução.
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function RelatoriosTab({ rncs, desvios = [], users, user, toast_ }) {
  const T = useTheme(); const s = useS();
  const [selPeriodo, setSelPeriodo] = usePeriodo("rnc-relatorios", "mes");
  const [respFiltro, setRespFiltro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [emailDest, setEmailDest] = useState(user.email);
  const [aiResumo, setAiResumo] = useState("");
  const [loadingAI, setLoadingAI] = useState(false);
  const [activeSection, setActiveSection] = useState("resumo");
  const [gerandoPptx, setGerandoPptx] = useState(false);

  // Apresentação: RNCs e desvios registrados no período escolhido nesta tela. O filtro
  // de responsável não entra (a reunião olha a Qualidade inteira, e desvio não tem responsável).
  const gerarApresentacao = async () => {
    setGerandoPptx(true);
    try {
      await gerarApresentacaoPptx(montarApresentacao({ rncs, desvios, hoje: isoLocal(), periodo }), { usuario: user?.name });
      toast_("Apresentação gerada. Confira o arquivo baixado.", "green");
    } catch (e) {
      console.error(e);
      toast_("Não foi possível gerar a apresentação.", "red");
    }
    setGerandoPptx(false);
  };

  // Mesmo filtro de período dos painéis (periodoLogic). As datas eram calculadas com
  // toISOString(), que é UTC: depois das 21h o "hoje" do relatório já era amanhã.
  const periodo = resolverPeriodo(selPeriodo, { datas: rncs.map(r => r.data) });
  const dataInicio = periodo.de, dataFim = periodo.ate;

  const filtered = filtrarPorPeriodo(rncs, periodo, r => r.data).filter(r => !respFiltro || r.resp === respFiltro);
  const resps = [...new Set(rncs.map(r=>r.resp).filter(Boolean))].sort();

  const total = filtered.length;
  const abertas = filtered.filter(x=>x.status==="Aberta").length;
  const emAndamento = filtered.filter(x=>x.status==="Em andamento").length;
  const eficaz = filtered.filter(x=>x.status==="Eficaz").length;
  const ineficaz = filtered.filter(x=>x.status==="Ineficaz").length;
  const pendente = filtered.filter(x=>x.status==="Pendente verificação").length;
  const critica = filtered.filter(x=>x.sev==="Crítica").length;
  const maior = filtered.filter(x=>x.sev==="Maior").length;
  const menor = filtered.filter(x=>x.sev==="Menor").length;
  const vencidas = filtered.filter(x=>x.prazoAC&&x.prazoAC<tod()&&rncAtiva(x.status)).length;
  const { encerradas, taxa: taxaEficacia } = taxaEficaciaRNC(filtered);
  const txtEficacia = taxaEficacia===null ? "—" : `${taxaEficacia}%`;
  const taxaAberto = total>0?Math.round((abertas+emAndamento)/total*100):0;

  // Por responsável
  const porResp = {};
  filtered.forEach(r=>{ const k=r.resp||"Não atribuído"; if(!porResp[k])porResp[k]=[]; porResp[k].push(r); });

  // Por tipo
  const porTipo = {};
  filtered.forEach(r=>{ porTipo[r.tipo]=(porTipo[r.tipo]||0)+1; });

  // Por fornecedor
  const porForn = {};
  filtered.forEach(r=>{ if(r.fornecedor){porForn[r.fornecedor]=(porForn[r.fornecedor]||0)+1;} });

  // Tempo médio resolução (dias)
  const resolvidas = filtered.filter(x=>x.status==="Eficaz"&&x.data&&x.eficacia?.data);
  const tempoMedio = resolvidas.length>0 ? Math.round(resolvidas.reduce((acc,r)=>{
    const d1=new Date(r.data); const d2=new Date(r.eficacia.data);
    return acc+(d2-d1)/(1000*60*60*24);
  },0)/resolvidas.length) : null;

  const gerarResumoIA = async () => {
    setLoadingAI(true); setAiResumo("");
    try {
      const txt = await askClaude(`Você é especialista em gestão da qualidade. Gere um resumo executivo conciso e profissional em português.

PERÍODO: ${fmt(dataInicio)} a ${fmt(dataFim)}
FILTRO: ${respFiltro||"Todos os responsáveis"}
TOTAL: ${total} | ABERTAS: ${abertas} | EFICAZES: ${eficaz} | MAIORES: ${maior} | MENORES: ${menor} | VENCIDAS: ${vencidas}
TAXA DE EFICÁCIA (eficazes ÷ encerradas): ${txtEficacia}
TEMPO MÉDIO RESOLUÇÃO: ${tempoMedio?`${tempoMedio} dias`:"N/D"}
TIPOS MAIS FREQUENTES: ${Object.entries(porTipo).sort((a,b)=>b[1]-a[1]).slice(0,3).map(([k,v])=>`${k}(${v})`).join(", ")}
FORNECEDORES COM MAIS NCs: ${Object.entries(porForn).sort((a,b)=>b[1]-a[1]).slice(0,3).map(([k,v])=>`${k}(${v})`).join(", ")||"N/D"}

Gere 2 parágrafos: 1) análise dos números, 2) recomendações práticas. Seja direto e objetivo.`);
      setAiResumo(txt);
    } catch { setAiResumo("Erro ao gerar análise."); }
    setLoadingAI(false);
  };

  const enviarEmail = async () => {
    if(!emailDest){alert("Informe o e-mail.");return;}
    setEnviando(true);
    const corpo = `SGQ HERBAMED® — RELATÓRIO DE NÃO CONFORMIDADES
${"═".repeat(50)}
Período: ${fmt(dataInicio)} a ${fmt(dataFim)}
Filtro: ${respFiltro||"Todos os responsáveis"}
Gerado em: ${new Date().toLocaleString("pt-BR")} por ${user.name}

${"─".repeat(50)}
INDICADORES GERAIS
${"─".repeat(50)}
Total de RNCs:        ${total}
Abertas:              ${abertas}
Em andamento:         ${emAndamento}
Eficazes:             ${eficaz} (${txtEficacia} das ${encerradas} encerradas)
Ineficazes:           ${ineficaz}
Maiores:              ${maior}
Menores:              ${menor}
Prazos vencidos:      ${vencidas}
Tempo médio resolução:${tempoMedio?`${tempoMedio} dias`:"N/D"}

${"─".repeat(50)}
POR RESPONSÁVEL
${"─".repeat(50)}
${Object.entries(porResp).sort((a,b)=>b[1].length-a[1].length).map(([r,list])=>{
  const ab=list.filter(x=>x.status==="Aberta").length;
  const ef=list.filter(x=>x.status==="Eficaz").length;
  const vc=list.filter(x=>x.prazoAC&&x.prazoAC<tod()&&rncAtiva(x.status)).length;
  return `${r}\n  Total: ${list.length} | Abertas: ${ab} | Eficazes: ${ef}${vc>0?` | ⚠ ${vc} vencida(s)`:""}`;
}).join("\n\n")}

${"─".repeat(50)}
TIPOS MAIS FREQUENTES
${"─".repeat(50)}
${Object.entries(porTipo).sort((a,b)=>b[1]-a[1]).map(([t,n])=>`${t}: ${n}`).join("\n")}

${aiResumo?`${"─".repeat(50)}\nANÁLISE EXECUTIVA — IA\n${"─".repeat(50)}\n${aiResumo}\n`:""}
${"─".repeat(50)}
DETALHAMENTO DAS RNCs
${"─".repeat(50)}
${filtered.map(r=>`${r.num} | ${r.status} | ${r.sev} | ${r.resp||"—"}
  Produto: ${r.produto||"—"} | Fornecedor: ${r.fornecedor||"—"}
  ${r.desc?.substring(0,100)}...`).join("\n\n")}

${"═".repeat(50)}
Herbamed® · Sistema de Gestão da Qualidade`;

    try {
      await enviarEmail({
        para:[emailDest],
        assunto:`📊 Relatório SGQ — ${fmt(dataInicio)} a ${fmt(dataFim)}${respFiltro?` · ${respFiltro}`:""}`,
        corpo, evento:"relatorio_rnc",
      });
      toast_("Relatório enviado!","green");
    } catch(e) { toast_("Erro ao enviar: "+e.message,"red"); }
    setEnviando(false);
  };

  const SECTIONS = [
    { id:"resumo", icon:"📊", label:"Resumo" },
    { id:"responsavel", icon:"👤", label:"Por Responsável" },
    { id:"tipos", icon:"📦", label:"Por Tipo" },
    { id:"fornecedores", icon:"🏭", label:"Fornecedores" },
    { id:"detalhe", icon:"📋", label:"Detalhamento" },
  ];

  return (
    <div>
      {/* HEADER DO RELATÓRIO */}
      <div style={{ background:`linear-gradient(135deg,${T.card},${T.card2})`, border:`1px solid ${T.border}`, borderRadius:14, padding:"1.25rem", marginBottom:"1rem" }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", flexWrap:"wrap", gap:12 }}>
          <div>
            <div style={{ fontSize:18, fontWeight:700, color:T.text, marginBottom:4 }}>Relatório de Não Conformidades</div>
            <div style={{ fontSize:12, color:T.text2 }}>Herbamed® · Sistema de Gestão da Qualidade</div>
          </div>
          <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
            <button onClick={gerarApresentacao} disabled={gerandoPptx} title="PowerPoint com as RNCs e os desvios registrados no período escolhido abaixo" style={{ ...s.btnA, display:"flex", alignItems:"center", gap:6, fontSize:11, opacity:gerandoPptx?.6:1 }}>
              {gerandoPptx?"Gerando...":"📊 Apresentação (PowerPoint)"}
            </button>
            <button onClick={()=>window.print()} style={{ ...s.btn, display:"flex", alignItems:"center", gap:6, fontSize:11 }}>🖨️ Imprimir / PDF</button>
            <button onClick={enviarEmail} disabled={enviando} style={{ ...s.btnA, display:"flex", alignItems:"center", gap:6, fontSize:11, opacity:enviando?.6:1 }}>
              {enviando?"Enviando...":"✉️ Enviar por e-mail"}
            </button>
          </div>
        </div>

        {/* Filtros inline */}
        <div style={{ display:"flex", gap:8, marginTop:"1rem", flexWrap:"wrap", alignItems:"center" }}>
          <div style={{ flexBasis:"100%", marginBottom:-8 }}>
            <FiltroPeriodo sel={selPeriodo} onChange={setSelPeriodo} periodo={periodo} presets={["7d","15d","mes","3m","12m"]} />
          </div>
          <Sel value={respFiltro} onChange={e=>setRespFiltro(e.target.value)} sx={{ width:"auto", minWidth:180, fontSize:12 }}>
            <option value="">Todos os responsáveis</option>
            {resps.map(r=><option key={r}>{r}</option>)}
          </Sel>
          <Inp placeholder="E-mail para envio" value={emailDest} onChange={e=>setEmailDest(e.target.value)} sx={{ width:220, fontSize:12 }}/>
        </div>
      </div>

      {/* KPI CARDS */}
      <div className="kpi-grid" style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:12, marginBottom:"1rem" }}>
        {[
          { l:"Total no período", n:total, c:T.accent, sub:"RNCs registradas", icon:"📋" },
          { l:"Taxa de eficácia", n:txtEficacia, c:taxaEficacia===null?T.text3:taxaEficacia>=70?T.accent:"#ff8c42", sub:`${eficaz} eficaz(es) de ${encerradas} encerrada(s)`, icon:"✅" },
          { l:"Pendentes", n:abertas+emAndamento, c:"#ffd166", sub:`${taxaAberto}% ainda abertas`, icon:"⏳" },
          { l:"Prazo vencido", n:vencidas, c:vencidas>0?"#ff4f6a":T.text3, sub:vencidas>0?"Ação urgente necessária":"Todos em dia", icon:vencidas>0?"⚠️":"✓" },
        ].map(({l,n,c,sub,icon})=>(
          <div key={l} style={{ background:T.card, border:`1px solid ${c}22`, borderRadius:14, padding:"1.1rem", position:"relative", overflow:"hidden", boxShadow:`0 0 20px ${c}10` }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start" }}>
              <div>
                <div style={{ fontSize:28, fontWeight:800, color:c, lineHeight:1, marginBottom:4 }}>{n}</div>
                <div style={{ fontSize:11, fontWeight:700, color:T.text, marginBottom:2 }}>{l}</div>
                <div style={{ fontSize:10, color:T.text3 }}>{sub}</div>
              </div>
              <span style={{ fontSize:24, opacity:.4 }}>{icon}</span>
            </div>
            <div style={{ position:"absolute", bottom:-12, right:-12, width:60, height:60, borderRadius:"50%", background:c, opacity:.06 }}/>
          </div>
        ))}
      </div>

      {/* BARRA EXTRA — tempo médio + severidade */}
      <div className="kpi-grid" style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:12, marginBottom:"1rem" }}>
        {[
          { l:"Maiores", n:maior, c:"#ff8c42" },
          { l:"Menores", n:menor, c:"#a78bfa" },
          { l:"Tempo médio resolução", n:tempoMedio?`${tempoMedio}d`:"N/D", c:T.blue },
        ].map(({l,n,c})=>(
          <div key={l} style={{ background:T.surf, border:`1px solid ${T.border}`, borderRadius:10, padding:"10px 14px", display:"flex", alignItems:"center", justifyContent:"space-between" }}>
            <div style={{ fontSize:12, color:T.text2, fontWeight:500 }}>{l}</div>
            <div style={{ fontSize:18, fontWeight:700, color:c }}>{n}</div>
          </div>
        ))}
      </div>

      {/* ANÁLISE IA */}
      <div style={{ background:`linear-gradient(135deg,${T.accentDim},${T.card2})`, border:`1px solid ${T.accent}33`, borderRadius:14, padding:"1.1rem", marginBottom:"1rem" }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
          <div style={{ display:"flex", alignItems:"center", gap:8 }}>
            <div style={{ width:32, height:32, borderRadius:8, background:`linear-gradient(135deg,${T.accent},${T.accent2})`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:16 }}>🤖</div>
            <div>
              <div style={{ fontSize:13, fontWeight:700, color:T.text }}>Análise Executiva — Claude IA</div>
              <div style={{ fontSize:11, color:T.text2 }}>Resumo inteligente baseado nos dados do período</div>
            </div>
          </div>
          <button style={{ ...s.btnA, fontSize:11, display:"flex", alignItems:"center", gap:6, opacity:loadingAI?.6:1 }} onClick={gerarResumoIA} disabled={loadingAI}>
            {loadingAI?<><span style={{ animation:"spin 1s linear infinite", display:"inline-block" }}>⟳</span> Analisando...</>:"✨ Gerar análise"}
          </button>
        </div>
        {aiResumo&&<div style={{ marginTop:"1rem", background:T.surf, borderRadius:10, padding:"1rem", fontSize:13, color:T.text, lineHeight:1.75, borderLeft:`3px solid ${T.accent}` }}>{aiResumo}</div>}
      </div>

      {/* NAVEGAÇÃO DE SEÇÕES */}
      <div style={{ display:"flex", gap:4, marginBottom:"1rem", background:T.surf, border:`1px solid ${T.border}`, borderRadius:10, padding:4 }}>
        {SECTIONS.map(sec=>(
          <button key={sec.id} onClick={()=>setActiveSection(sec.id)} style={{ flex:1, padding:"7px 10px", border:"none", background:activeSection===sec.id?T.accentDim:"transparent", color:activeSection===sec.id?T.accent:T.text2, cursor:"pointer", fontFamily:"inherit", fontSize:11, fontWeight:activeSection===sec.id?600:400, borderRadius:8, display:"flex", alignItems:"center", justifyContent:"center", gap:5, border:activeSection===sec.id?`1px solid ${T.accent}33`:"1px solid transparent" }}>
            {sec.icon} {sec.label}
          </button>
        ))}
      </div>

      {/* SEÇÃO: RESUMO VISUAL */}
      {activeSection==="resumo"&&(
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:14 }}>
          {/* Status */}
          <div style={{ ...s.card }}>
            <SecTitle icon="🎯" ch="Distribuição por status" />
            {Object.entries(SMETA).map(([st,m])=>{
              const n=filtered.filter(x=>x.status===st).length;
              if(!n) return null;
              const pct=Math.round(n/total*100);
              return <div key={st} style={{ marginBottom:10 }}>
                <div style={{ display:"flex", justifyContent:"space-between", marginBottom:5 }}>
                  <div style={{ display:"flex", alignItems:"center", gap:6 }}><span style={{ width:8, height:8, borderRadius:"50%", background:m.dot, display:"inline-block" }}/><span style={{ fontSize:12, color:T.text2 }}>{st}</span></div>
                  <div style={{ display:"flex", alignItems:"center", gap:8 }}><span style={{ fontSize:11, color:T.text3 }}>{pct}%</span><span style={{ fontSize:13, fontWeight:700, color:m.c }}>{n}</span></div>
                </div>
                <div style={{ height:6, background:T.surf, borderRadius:3, overflow:"hidden" }}>
                  <div style={{ height:"100%", width:`${pct}%`, background:m.dot, borderRadius:3, transition:"width .6s ease" }}/>
                </div>
              </div>;
            })}
          </div>
          {/* Severidade */}
          <div style={{ ...s.card }}>
            <SecTitle icon="⚡" ch="Distribuição por severidade" />
            {[["Crítica","#ff4f6a",critica],["Maior","#ff8c42",maior],["Menor","#a78bfa",menor]].filter(([l,,n])=>l!=="Crítica"||n>0).map(([l,c,n])=>{
              const pct=total>0?Math.round(n/total*100):0;
              return <div key={l} style={{ marginBottom:12 }}>
                <div style={{ display:"flex", justifyContent:"space-between", marginBottom:5 }}>
                  <span style={{ fontSize:12, color:T.text2, fontWeight:500 }}>{l}</span>
                  <div style={{ display:"flex", alignItems:"center", gap:8 }}><span style={{ fontSize:11, color:T.text3 }}>{pct}%</span><span style={{ fontSize:13, fontWeight:700, color:c }}>{n}</span></div>
                </div>
                <div style={{ height:8, background:T.surf, borderRadius:4, overflow:"hidden" }}>
                  <div style={{ height:"100%", width:`${pct}%`, background:c, borderRadius:4, transition:"width .6s ease", boxShadow:`0 0 8px ${c}50` }}/>
                </div>
              </div>;
            })}
            <div style={{ marginTop:"1rem", padding:"10px 14px", background:T.surf, borderRadius:10, display:"flex", justifyContent:"space-between" }}>
              <span style={{ fontSize:12, color:T.text2 }}>Eficácia geral do período</span>
              <span style={{ fontSize:16, fontWeight:700, color:taxaEficacia===null?T.text3:taxaEficacia>=70?T.accent:"#ff8c42" }}>{txtEficacia}</span>
            </div>
          </div>
        </div>
      )}

      {/* SEÇÃO: POR RESPONSÁVEL */}
      {activeSection==="responsavel"&&(
        <div style={s.card}>
          <SecTitle icon="👤" ch={`Desempenho por responsável — ${Object.keys(porResp).length} pessoa(s)`} />
          {Object.keys(porResp).length===0?<div style={{ color:T.text3, fontSize:13, textAlign:"center", padding:"2rem" }}>Nenhuma RNC no período.</div>:
          Object.entries(porResp).sort((a,b)=>b[1].length-a[1].length).map(([resp,list])=>{
            const ab=list.filter(x=>x.status==="Aberta").length;
            const ef=list.filter(x=>x.status==="Eficaz").length;
            const vc=list.filter(x=>x.prazoAC&&x.prazoAC<tod()&&rncAtiva(x.status)).length;
            const taxa=list.length>0?Math.round(ef/list.length*100):0;
            const max=Math.max(...Object.values(porResp).map(l=>l.length),1);
            return <div key={resp} style={{ background:T.surf, border:`1px solid ${T.border}`, borderRadius:12, padding:"1rem", marginBottom:10 }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:10 }}>
                <div style={{ display:"flex", alignItems:"center", gap:10 }}>
                  <div style={{ width:40, height:40, borderRadius:"50%", background:`linear-gradient(135deg,${T.accent},${T.accent2})`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:16, fontWeight:700, color:"#fff" }}>{resp[0]}</div>
                  <div>
                    <div style={{ fontSize:13, fontWeight:700, color:T.text }}>{resp}</div>
                    <div style={{ fontSize:11, color:T.text2, marginTop:2 }}>
                      {list.length} RNC(s) · {ab} aberta(s) · {ef} eficaz(es) · Taxa: <span style={{ color:taxa>=70?T.accent:"#ff8c42", fontWeight:600 }}>{taxa}%</span>
                      {vc>0&&<span style={{ color:"#ff4f6a", fontWeight:600 }}> · ⚠ {vc} vencida(s)</span>}
                    </div>
                  </div>
                </div>
                <div style={{ fontSize:28, fontWeight:800, color:T.accent }}>{list.length}</div>
              </div>
              {/* Mini status pills */}
              <div style={{ display:"flex", gap:6, flexWrap:"wrap", marginBottom:8 }}>
                {Object.entries(SMETA).map(([st,m])=>{
                  const n=list.filter(x=>x.status===st).length;
                  if(!n) return null;
                  return <span key={st} style={{ padding:"2px 8px", borderRadius:20, fontSize:10, fontWeight:600, background:m.bg, color:m.c }}>{st}: {n}</span>;
                })}
              </div>
              <div style={{ height:5, background:T.card, borderRadius:3, overflow:"hidden" }}>
                <div style={{ height:"100%", width:`${Math.round(list.length/max*100)}%`, background:`linear-gradient(to right,${T.accent},${T.accent2})`, borderRadius:3 }}/>
              </div>
            </div>;
          })}
        </div>
      )}

      {/* SEÇÃO: POR TIPO */}
      {activeSection==="tipos"&&(
        <div style={s.card}>
          <SecTitle icon="📦" ch="Distribuição por tipo de não conformidade" />
          {Object.keys(porTipo).length===0?<div style={{ color:T.text3, fontSize:13, textAlign:"center", padding:"2rem" }}>Nenhuma RNC no período.</div>:
          Object.entries(porTipo).sort((a,b)=>b[1]-a[1]).map(([tipo,n],idx)=>{
            const max=Math.max(...Object.values(porTipo),1);
            const pct=Math.round(n/total*100);
            const color=tipoCor(tipo,T);
            return <div key={tipo} style={{ display:"flex", alignItems:"center", gap:14, marginBottom:12 }}>
              <div style={{ minWidth:24, width:24, height:24, borderRadius:"50%", background:`${color}22`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:11, fontWeight:700, color, flexShrink:0 }}>{idx+1}</div>
              <div style={{ minWidth:180, fontSize:13, color:T.text, fontWeight:500 }}>{tipo}</div>
              <div style={{ flex:1, height:10, background:T.surf, borderRadius:5, overflow:"hidden" }}>
                <div style={{ height:"100%", width:`${Math.round(n/max*100)}%`, background:color, borderRadius:5, transition:"width .6s ease", boxShadow:`0 0 8px ${color}40` }}/>
              </div>
              <div style={{ minWidth:40, display:"flex", flexDirection:"column", alignItems:"flex-end" }}>
                <span style={{ fontSize:14, fontWeight:700, color }}>{n}</span>
                <span style={{ fontSize:10, color:T.text3 }}>{pct}%</span>
              </div>
            </div>;
          })}
        </div>
      )}

      {/* SEÇÃO: FORNECEDORES */}
      {activeSection==="fornecedores"&&(
        <div style={s.card}>
          <SecTitle icon="🏭" ch="Não conformidades por fornecedor" />
          {Object.keys(porForn).length===0?
            <div style={{ color:T.text3, fontSize:13, textAlign:"center", padding:"2rem" }}>Nenhuma RNC com fornecedor identificado no período.</div>:
          Object.entries(porForn).sort((a,b)=>b[1]-a[1]).map(([forn,n],idx)=>{
            const max=Math.max(...Object.values(porForn),1);
            const pct=Math.round(n/total*100);
            const isTop=idx===0;
            return <div key={forn} style={{ background:isTop?"#ff4f6a0a":T.surf, border:`1px solid ${isTop?"#ff4f6a22":T.border}`, borderRadius:10, padding:"10px 14px", marginBottom:8, display:"flex", alignItems:"center", gap:14 }}>
              <div style={{ minWidth:28, width:28, height:28, borderRadius:"50%", background:isTop?"#ff4f6a22":T.border, display:"flex", alignItems:"center", justifyContent:"center", fontSize:11, fontWeight:700, color:isTop?"#ff4f6a":T.text2, flexShrink:0 }}>{idx+1}</div>
              <div style={{ flex:1 }}>
                <div style={{ fontSize:13, fontWeight:600, color:T.text, marginBottom:4 }}>{forn}{isTop&&<span style={{ marginLeft:8, fontSize:10, color:"#ff4f6a", fontWeight:700 }}>⚠ MAIOR INCIDÊNCIA</span>}</div>
                <div style={{ height:6, background:T.card, borderRadius:3, overflow:"hidden" }}>
                  <div style={{ height:"100%", width:`${Math.round(n/max*100)}%`, background:isTop?"#ff4f6a":T.accent, borderRadius:3 }}/>
                </div>
              </div>
              <div style={{ textAlign:"right", flexShrink:0 }}>
                <div style={{ fontSize:18, fontWeight:700, color:isTop?"#ff4f6a":T.accent }}>{n}</div>
                <div style={{ fontSize:10, color:T.text3 }}>{pct}% do total</div>
              </div>
            </div>;
          })}
        </div>
      )}

      {/* SEÇÃO: DETALHAMENTO */}
      {activeSection==="detalhe"&&(
        <div style={s.card}>
          <SecTitle icon="📋" ch={`Detalhamento completo — ${filtered.length} RNC(s)`} />
          {filtered.length===0?<div style={{ color:T.text3, fontSize:13, textAlign:"center", padding:"2rem" }}>Nenhuma RNC no período.</div>:
          filtered.map(r=>(
            <div key={r.id} style={{ background:T.surf, border:`1px solid ${T.border}`, borderLeft:`3px solid ${SMETA[r.status]?.dot||T.accent}`, borderRadius:10, padding:"12px 16px", marginBottom:8 }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:6 }}>
                <div style={{ display:"flex", gap:8, alignItems:"center" }}>
                  <span style={{ fontSize:11, fontWeight:700, color:T.accent }}>{r.num}</span>
                  <SevB s={r.sev}/>
                  <Badge s={r.status}/>
                  {past(r.prazoAC)&&rncAtiva(r.status)&&<span style={{ fontSize:10, color:"#ff4f6a", fontWeight:700, background:"#ff4f6a18", padding:"2px 8px", borderRadius:20 }}>⚠ VENCIDO</span>}
                  {r.respostaFornecedor&&<span style={{ fontSize:10, color:"#1a7a3c", fontWeight:700, background:"#1a7a3c18", padding:"2px 8px", borderRadius:20 }}>✓ RESPOSTA FORNECEDOR</span>}
                </div>
                <span style={{ fontSize:11, color:T.text3 }}>{fmt(r.data)}</span>
              </div>
              <div style={{ fontSize:13, color:T.text, marginBottom:6, lineHeight:1.5 }}>{r.desc?.substring(0,120)}{r.desc?.length>120?"...":""}</div>
              <div style={{ display:"flex", gap:16, fontSize:11, color:T.text2 }}>
                {r.produto&&<span>📦 {r.produto}</span>}
                {r.fornecedor&&<span>🏭 {r.fornecedor}</span>}
                {r.resp&&<span>👤 {r.resp}</span>}
                {r.prazoAC&&<span>📅 Prazo: {fmt(r.prazoAC)}</span>}
                {r.ishikawa?.root&&<span style={{ color:T.accent }}>🎯 C.R.: {r.ishikawa.root.substring(0,40)}...</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
