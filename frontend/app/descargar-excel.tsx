"use client";

import { ArrowDownToLine, LoaderCircle } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useState } from "react";
import { hojasNetCar, type BaseVentas } from "./excel-netcar";

export function DescargarExcel({ db }: { db: SupabaseClient }) {
  const [descargando, setDescargando] = useState(false);
  const [error, setError] = useState("");

  async function descargar() {
    setDescargando(true);
    setError("");
    try {
      const { data, error } = await db.rpc("netcar_exportar_ventas");
      if (error) throw error;
      const { default: excel } = await import("write-excel-file/browser");
      const fecha = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Santiago" }).format(new Date());
      await excel(hojasNetCar(data as BaseVentas), { fontFamily: "Calibri", fontSize: 11 })
        .toFile(`ConsultaNegocioVentas_Completo_${fecha}.xlsx`);
    } catch {
      setError("No se pudo descargar el Excel. Intenta nuevamente.");
    } finally {
      setDescargando(false);
    }
  }

  return <div className="export-action">
    <button type="button" className="quiet" onClick={() => void descargar()} disabled={descargando} aria-busy={descargando}>
      {descargando ? <LoaderCircle size={18} aria-hidden="true" className="export-spinner"/> : <ArrowDownToLine size={18} aria-hidden="true"/>}
      {descargando ? "Preparando Excel…" : "Descargar Excel"}
    </button>
    {error && <p role="alert" className="export-error">{error}</p>}
  </div>;
}
