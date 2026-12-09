"use client";

import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, Copy, ExternalLink, FileSearch, Search, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

type Venta = {
  negocio: string; nota: string | null; folio: string; fecha: string | null;
  dte: string; sucursal: string | null; marca: string | null; modelo: string | null;
  tipo_vehiculo: string | null; venta: number | null; mg1: number | null; mg2: number | null; mg3: number | null;
};
type Consulta = {
  resumen: { documentos: number; unidades: number; venta: number; margen: number };
  filas: Venta[];
  por_marca: { marca: string; margen: number | null }[];
  opciones: { sucursales: string[]; marcas: string[]; dtes: string[] } | null;
};

const limpia = { desde: "", hasta: "", sucursal: "", marca: "", dte: "", signo: "" };
const moneda = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP" });
const entero = new Intl.NumberFormat("es-CL");
const monto = (valor: number | null) => valor === null ? "—" : moneda.format(valor);
const fecha = (valor: string | null) => valor ? valor.split("-").reverse().join("/") : "—";
const urlConsulta = "https://netcarportillosur.com/cotizacion/cotconsultanegocioventassindependencias.aspx";

function enlaceNegocio(negocio: string) {
  return /^\d+$/.test(negocio)
    ? `https://netcarportillosur.com/cotizacion/cotShownegocio.aspx?k=${encodeURIComponent(negocio)}&mt$opener=true`
    : urlConsulta;
}

export function BuscarNota({ db }: { db: SupabaseClient }) {
  const disparador = useRef<HTMLButtonElement>(null);
  const [abierto, setAbierto] = useState(false);
  const [avisoCopia, setAvisoCopia] = useState("");
  const busqueda = useRef<AbortController | null>(null);
  const [numero, setNumero] = useState("");
  const [estado, setEstado] = useState<"inicio" | "buscando" | "listo">("inicio");
  const [resultados, setResultados] = useState<Venta[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => () => busqueda.current?.abort(), []);

  function cerrar() {
    busqueda.current?.abort();
    setAbierto(false);
    setEstado("inicio");
    setError("");
    setResultados([]);
    setTotal(0);
    setAvisoCopia("");
    disparador.current?.focus();
  }

  async function copiarNegocio(negocio: string) {
    try {
      await navigator.clipboard.writeText(negocio);
      setAvisoCopia(`Negocio ${negocio} copiado.`);
    } catch {
      setAvisoCopia(`Selecciona y copia este número: ${negocio}.`);
    }
  }

  async function buscar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const valor = numero.trim();
    if (!/^\d{1,20}$/.test(valor) || /^0+$/.test(valor)) {
      setError("Ingresa un número de nota de venta válido.");
      return;
    }
    busqueda.current?.abort();
    const solicitud = new AbortController();
    busqueda.current = solicitud;
    setEstado("buscando");
    setResultados([]);
    setTotal(0);
    setError("");
    setAvisoCopia("");
    const { data, error: fallo } = await db.rpc("netcar_panel_ventas", { p_nota: valor }).abortSignal(solicitud.signal);
    if (solicitud.signal.aborted) return;
    if (fallo) {
      setError("No se pudo consultar la nota. Vuelve a intentar.");
      setEstado("inicio");
      return;
    }
    const respuesta = data as Consulta;
    setResultados(respuesta.filas);
    setTotal(respuesta.resumen.documentos);
    setEstado("listo");
  }

  return <>
    <button ref={disparador} className="buscar-flotante" type="button" aria-label="Buscar nota de venta"
      aria-controls="nota-panel" aria-expanded={abierto} title="Buscar nota de venta"
      onClick={() => abierto ? cerrar() : setAbierto(true)}><Search size={25} aria-hidden="true"/></button>
    {abierto && <section id="nota-panel" className="nota-panel" aria-labelledby="nota-titulo"
      onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); cerrar(); } }}>
      <div className="nota-encabezado"><h2 id="nota-titulo"><FileSearch size={22} aria-hidden="true"/> Buscar nota de venta</h2>
        <button type="button" className="icono-boton" aria-label="Cerrar" onClick={cerrar}><X size={20}/></button></div>
      <p>Ingresa la nota de venta (NDV) o el número de negocio.</p>
      <form className="nota-form" onSubmit={buscar}>
        <label>Número<input autoFocus inputMode="numeric" pattern="[0-9]{1,20}" maxLength={20} placeholder="Ej. 169637" required value={numero}
          onChange={(evento) => { setNumero(evento.target.value); setError(""); }} /></label>
        <button className="primary" disabled={estado === "buscando"}>{estado === "buscando" ? "Buscando…" : "Buscar"}</button>
      </form>
      {error && <p className="ventas-error" role="alert">{error}</p>}
      {estado === "listo" && (resultados.length ? <>
        <p role="status">{total === resultados.length ? total === 1 ? "1 documento encontrado" : `${entero.format(total)} documentos encontrados` : `Primeros ${resultados.length} de ${entero.format(total)} documentos`}</p>
        <ul className="nota-resultados">{resultados.map((fila) => <li key={`${fila.negocio}:${fila.dte}:${fila.folio}`}>
          <div><a className="netcar-negocio" href={enlaceNegocio(fila.negocio)} target="_blank" rel="noopener noreferrer">Negocio {fila.negocio} <ExternalLink size={13} aria-hidden="true"/></a><small>{fila.nota ? `NDV ${fila.nota} · ` : ""}{fila.dte} {fila.folio} · {fecha(fila.fecha)}</small></div>
          <button type="button" className="quiet copiar-negocio" aria-label={`Copiar número del negocio ${fila.negocio}`}
            onClick={() => void copiarNegocio(fila.negocio)} title="Copiar número"><Copy size={14} aria-hidden="true"/></button>
        </li>)}</ul>
      </> : <p role="status">La última extracción no contiene esa nota o negocio. Puedes buscarlo directamente en Consulta 8B.</p>)}
      {avisoCopia && <p className="nota-aviso" role="status">{avisoCopia}</p>}
      <a className="nota-consulta" href={urlConsulta} target="_blank" rel="noopener noreferrer">Abrir Consulta 8B en NetCar <ExternalLink size={14} aria-hidden="true"/></a>
    </section>}
  </>;
}

export function VistaVentas({ db, ultimaCarga }: { db: SupabaseClient; ultimaCarga: string | null }) {
  const [filtros, setFiltros] = useState(limpia);
  const [pagina, setPagina] = useState(0);
  const [consulta, setConsulta] = useState<Consulta | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    setCargando(true);
    setError(false);
    void (async () => {
      const { data, error: fallo } = await db.rpc("netcar_panel_ventas", {
        p_desde: filtros.desde || null, p_hasta: filtros.hasta || null, p_sucursal: filtros.sucursal || null,
        p_marca: filtros.marca || null, p_dte: filtros.dte || null, p_signo: filtros.signo || null,
        p_pagina: pagina,
      }).abortSignal(ctrl.signal);
      if (ctrl.signal.aborted) return;
      setCargando(false);
      if (fallo) {
        setError(true);
        return;
      }
      const resultado = data as Consulta;
      if (pagina && pagina * 20 >= resultado.resumen.documentos) {
        setPagina(Math.max(0, Math.ceil(resultado.resumen.documentos / 20) - 1));
        return;
      }
      setConsulta(resultado);
    })();
    return () => ctrl.abort();
  }, [db, filtros, pagina, ultimaCarga]);

  function filtrar(campo: keyof typeof limpia, valor: string) {
    setFiltros({ ...filtros, [campo]: valor });
    setPagina(0);
  }

  const opciones = consulta?.opciones;
  const resumen = consulta?.resumen;
  const marcas = consulta?.por_marca ?? [];
  const escala = Math.max(1, ...marcas.map((m) => Math.abs(m.margen ?? 0)));
  const columnas = [
    { key: "sucursal", etiqueta: "Sucursal", valores: opciones?.sucursales ?? [] },
    { key: "marca", etiqueta: "Marca", valores: opciones?.marcas ?? [] },
    { key: "dte", etiqueta: "Tipo DTE", valores: opciones?.dtes ?? [] },
  ] as const;

  return <section className="ventas-vista" aria-label="Datos de ventas">
    <div className="panel filtros-ventas">
      <div className="filtros-titulo"><h2>Filtros</h2><button type="button" className="quiet" onClick={() => { setFiltros(limpia); setPagina(0); }}>Limpiar</button></div>
      <div className="filtros-grid">
        <label>Desde<input type="date" max={filtros.hasta || undefined} value={filtros.desde} onChange={e => filtrar("desde", e.target.value)}/></label>
        <label>Hasta<input type="date" min={filtros.desde || undefined} value={filtros.hasta} onChange={e => filtrar("hasta", e.target.value)}/></label>
        {columnas.map(({ key, etiqueta, valores }) => <label key={key}>{etiqueta}<select value={filtros[key]} onChange={e => filtrar(key, e.target.value)}>
          <option value="">Todos</option>{valores.map(v => <option key={v}>{v}</option>)}</select></label>)}
        <label>Margen 3<select value={filtros.signo} onChange={e => filtrar("signo", e.target.value)}>
          <option value="">Todos</option><option value="positivo">Positivo</option><option value="negativo">Negativo</option><option value="cero">En cero</option>
        </select></label>
      </div>
    </div>
    {error && <p role="alert" className="notice ventas-error">No se pudieron consultar las ventas.</p>}
    {cargando && <p className="ventas-cargando" role="status">Consultando ventas…</p>}
    {resumen && !error && <div aria-busy={cargando}>
      <div className="ventas-kpis">
        <article className="panel"><p>Documentos</p><strong>{entero.format(resumen.documentos)}</strong></article>
        <article className="panel"><p>Unidades netas</p><strong>{entero.format(resumen.unidades)}</strong></article>
        <article className="panel"><p>Venta neta</p><strong>{monto(resumen.venta)}</strong></article>
        <article className="panel"><p>Margen 3</p><strong className={resumen.margen < 0 ? "margen-negativo" : ""}>{monto(resumen.margen)}</strong></article>
      </div>
      {marcas.length > 0 && <div className="panel ventas-grafico"><h2>Margen 3 por marca</h2>
        <ul aria-label="Marcas con mayor margen absoluto">{marcas.map(m => <li key={m.marca}>
          <span>{m.marca}</span><span className="ventas-barra" aria-hidden="true">
            <i className={(m.margen ?? 0) < 0 ? "negativa" : ""} style={{ width: `${Math.abs(m.margen ?? 0) / escala * 100}%` }}/>
          </span><strong className={(m.margen ?? 0) < 0 ? "margen-negativo" : ""}>{(m.margen ?? 0) < 0 ? <ArrowDownRight size={14} aria-hidden="true"/> : <ArrowUpRight size={14} aria-hidden="true"/>}{monto(m.margen)}</strong>
        </li>)}</ul>
      </div>}
      <div className="panel ventas-tabla"><h2>Detalle de ventas</h2>
        {resumen.documentos ? <>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Detalle de ventas con desplazamiento horizontal">
            <table><thead><tr><th>Fecha DTE</th><th>Negocio / NDV</th><th>Documento</th><th>Vehículo</th><th>Sucursal</th><th>Venta neta</th><th>MG1</th><th>MG2</th><th>MG3</th></tr></thead>
              <tbody>{(consulta?.filas ?? []).map(f => <tr key={`${f.negocio}:${f.dte}:${f.folio}`}>
                <td>{fecha(f.fecha)}</td><td><a className="netcar-negocio" href={enlaceNegocio(f.negocio)} target="_blank" rel="noopener noreferrer" aria-label={`Abrir negocio ${f.negocio} en NetCar`}>{f.negocio}</a><small>{f.nota ? `NDV ${f.nota}` : "Sin NDV"}</small></td>
                <td>{f.dte}<small>{f.folio}</small></td><td>{f.marca ?? "—"}<small>{f.modelo}</small></td><td>{f.sucursal ?? "—"}</td>
                {[f.venta, f.mg1, f.mg2, f.mg3].map((v, i) => <td key={i} className={`numero ${(v ?? 0) < 0 ? "margen-negativo" : ""}`}>{monto(v)}</td>)}
              </tr>)}</tbody>
            </table>
          </div>
          <div className="ventas-paginacion">
            <span>{pagina * 20 + 1}–{Math.min(pagina * 20 + 20, resumen.documentos)} de {entero.format(resumen.documentos)}</span>
            <div><button type="button" className="icono-boton" aria-label="Página anterior" disabled={pagina === 0 || cargando} onClick={() => setPagina(pagina - 1)}><ChevronLeft size={18}/></button>
              <button type="button" className="icono-boton" aria-label="Página siguiente" disabled={(pagina + 1) * 20 >= resumen.documentos || cargando} onClick={() => setPagina(pagina + 1)}><ChevronRight size={18}/></button></div>
          </div>
        </> : <p className="empty">No hay documentos para los filtros seleccionados.</p>}
      </div>
    </div>}
  </section>;
}
