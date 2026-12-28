"use client";

import { ArrowDownToLine, LoaderCircle } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useState } from "react";
import type { Cell } from "write-excel-file/browser";

type BaseVentas = {
  columnas: string[];
  filas: Record<string, string | number | boolean | null>[];
};

function celda(valor: BaseVentas["filas"][number][string] | undefined): Cell {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === "number") return { type: Number, value: valor };
  if (typeof valor === "boolean") return { type: Boolean, value: valor };
  return { type: String, value: valor };
}

export function DescargarExcel({ db }: { db: SupabaseClient }) {
  const [descargando, setDescargando] = useState(false);
  const [error, setError] = useState("");

  async function descargar() {
    setDescargando(true);
    setError("");
    try {
      const { data, error } = await db.rpc("netcar_exportar_ventas");
      if (error) throw error;
      const { columnas, filas } = data as BaseVentas;
      const { default: excel } = await import("write-excel-file/browser");
      const titulos: Cell[] = columnas.map(value => ({
        type: String, value, fontWeight: "bold", color: "#ffffff", backgroundColor: "#144b7d",
      }));
      const datos = filas.map(fila => columnas.map(columna => celda(fila[columna])));
      const fecha = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Santiago" }).format(new Date());
      await excel([titulos, ...datos], {
        sheet: "Ventas NetCar 8B",
        columns: columnas.map(columna => ({ width: Math.min(36, Math.max(15, columna.length + 2)) })),
        stickyRowsCount: 1,
      }).toFile(`Base_NetCar_8B_${fecha}.xlsx`);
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
