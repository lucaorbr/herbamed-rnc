import React, { useLayoutEffect, useRef } from "react";
import { useS } from "../../shared/styles";

// Observação de um ensaio: começa com uma linha e cresce conforme o texto,
// para dar para ler o que foi digitado (antes era uma caixinha de 90 px).
export function ObsEnsaio({ value, onChange, sx }) {
  const s = useS();
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      placeholder="obs..."
      value={value || ""}
      onChange={onChange}
      style={{ ...s.inp, fontSize: 11, padding: "4px 6px", minWidth: 200, width: "100%", resize: "none", overflow: "hidden", lineHeight: 1.4, ...sx }}
    />
  );
}
