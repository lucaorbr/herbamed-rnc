import React, { useEffect, useMemo, useRef, useState } from "react";
import { getCollection } from "../firebase";
import { useTheme } from "../core/theme";
import { useS } from "./styles";
import { filtrarMateriais, referenciaAposEditar, referenciaDoMaterial } from "./materialBuscaLogic";

// Catálogo de materiais do CQ (inclui os sincronizados do Areco, com a referência).
// Lido uma vez por carregamento da página e compartilhado entre os campos.
let cache = null;
function carregarMateriais() {
  if (!cache) cache = getCollection("cq_materiais").then(l => Array.isArray(l) ? l : []).catch(() => { cache = null; return []; });
  return cache;
}

// Campo "Produto / Material" de RNC e Desvios: continua sendo texto livre (dá para escrever
// produto acabado, lote etc.), mas sugere os materiais cadastrados conforme se digita, por nome
// ou pelo código. Escolher um preenche o nome e o código interno (referência do Areco).
// O código fica num campo próprio logo abaixo, que também aceita digitação à mão.
export function CampoMaterial({ value, onChange, referencia, onReferencia, placeholder }) {
  const T = useTheme(); const s = useS();
  const [materiais, setMateriais] = useState([]);
  const [aberto, setAberto] = useState(false);
  const [ativo, setAtivo] = useState(0);
  const escolhido = useRef("");

  useEffect(() => { let vivo = true; carregarMateriais().then(l => { if (vivo) setMateriais(l); }); return () => { vivo = false; }; }, []);

  const opcoes = useMemo(() => aberto ? filtrarMateriais(materiais, value, 12) : [], [materiais, value, aberto]);

  const escolher = (m) => {
    escolhido.current = m.nome;
    onChange(m.nome);
    onReferencia(referenciaDoMaterial(m));
    setAberto(false);
  };
  const digitar = (txt) => {
    onChange(txt);
    const ref = referenciaAposEditar(txt, escolhido.current, referencia);
    if (ref !== referencia) { escolhido.current = ""; onReferencia(ref); }
    setAtivo(0); setAberto(true);
  };
  const onKeyDown = (e) => {
    if (!aberto || !opcoes.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setAtivo(i => Math.min(i + 1, opcoes.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAtivo(i => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); escolher(opcoes[ativo]); }
    else if (e.key === "Escape") setAberto(false);
  };

  return (
    <div>
      <div style={{ position: "relative" }}>
        <input
          style={{ ...s.inp, width: "100%" }}
          value={value || ""}
          placeholder={placeholder || "Digite o nome ou o código do material..."}
          onChange={e => digitar(e.target.value)}
          onBlur={() => setAberto(false)}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded={aberto && opcoes.length > 0}
          aria-autocomplete="list"
          autoComplete="off"
        />
        {aberto && opcoes.length > 0 && (
          <div role="listbox" style={{ position: "absolute", zIndex: 50, top: "calc(100% + 4px)", left: 0, right: 0, maxHeight: 280, overflowY: "auto", background: T.card, border: `1px solid ${T.border}`, borderRadius: 8, boxShadow: "0 8px 24px rgba(0,0,0,.18)" }}>
            <div style={{ padding: "5px 10px", fontSize: 10, color: T.text3, borderBottom: `1px solid ${T.border}` }}>
              Materiais cadastrados · ↑↓ e <strong>Enter</strong> escolhe · ou continue digitando à vontade
            </div>
            {opcoes.map((m, i) => (
              <div key={m.id} role="option" aria-selected={i === ativo}
                onMouseDown={e => { e.preventDefault(); escolher(m); }}
                onMouseEnter={() => setAtivo(i)}
                style={{ padding: "7px 10px", cursor: "pointer", background: i === ativo ? T.accentDim : "transparent", display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline" }}>
                <span style={{ fontSize: 13, color: T.text }}>{m.nome}</span>
                <span style={{ fontSize: 10, color: T.text3, whiteSpace: "nowrap" }}>{referenciaDoMaterial(m) ? `cód. ${referenciaDoMaterial(m)}` : "sem código"}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
        <span style={{ fontSize: 11, color: T.text3, whiteSpace: "nowrap" }}>Código interno:</span>
        <input
          style={{ ...s.inp, padding: "4px 8px", fontSize: 12, maxWidth: 180 }}
          value={referencia || ""}
          placeholder="—"
          onChange={e => { escolhido.current = ""; onReferencia(e.target.value); }}
          data-autocorrect="off"
          autoComplete="off"
        />
      </div>
    </div>
  );
}
