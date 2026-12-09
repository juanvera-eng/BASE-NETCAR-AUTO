"use client";

import { CalendarClock, Plus, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

type Horario = { activa: boolean; dias: number[]; horas: string[] };
const diasSemana = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

export function Programacion({ db }: { db: SupabaseClient }) {
  const [horario, setHorario] = useState<Horario | null>(null);
  const [hora, setHora] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const control = new AbortController();
    db.rpc("netcar_programacion").abortSignal(control.signal).then(({ data, error }) => {
      if (control.signal.aborted) return;
      if (error) setError("No se pudo consultar la programación.");
      else setHorario(data);
    });
    return () => control.abort();
  }, [db]);

  function agregarHora() {
    if (!horario || !hora || horario.horas.includes(hora) || horario.horas.length >= 24) return;
    setHorario({ ...horario, horas: [...horario.horas, hora].sort() });
    setHora("");
    setMensaje("");
    setError("");
  }

  async function guardar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!horario || guardando) return;
    setMensaje("");
    setError("");
    if (hora && !horario.horas.includes(hora) && horario.horas.length >= 24) {
      setError("Puedes guardar hasta 24 horarios.");
      return;
    }
    const horas = hora && !horario.horas.includes(hora) ? [...horario.horas, hora].sort() : horario.horas;
    if (horario.activa && (horario.dias.length === 0 || horas.length === 0)) {
      setError("Selecciona al menos un día y una hora para activar la programación.");
      return;
    }
    setGuardando(true);
    try {
      const { data, error } = await db.rpc("netcar_programacion", {
        p_activa: horario.activa, p_dias: horario.dias, p_horas: horas,
      });
      if (error) setError("No se pudo guardar la programación. Intenta nuevamente.");
      else {
        setHorario(data);
        setHora("");
        setMensaje(data.activa ? "Programación guardada." : "Actualizaciones automáticas pausadas.");
      }
    } finally {
      setGuardando(false);
    }
  }

  return <section className="panel schedule" aria-labelledby="horario-titulo">
    <div className="history-title">
      <h2 id="horario-titulo"><CalendarClock size={21} aria-hidden="true"/> Programación automática</h2>
      <p>Hora de Chile · Santiago</p>
    </div>
    {horario ? <form onSubmit={guardar}>
      <fieldset disabled={guardando} className="schedule-fields" aria-label="Ajustes de programación">
        <label className="schedule-toggle">
          <input type="checkbox" checked={horario.activa} onChange={event => {
            setHorario({ ...horario, activa: event.target.checked });
            setMensaje("");
            setError("");
          }}/> Activar actualizaciones automáticas
        </label>
        <fieldset className="schedule-group"><legend>Días</legend>
          <div className="schedule-days">{diasSemana.map((dia, indice) => {
            const valor = indice + 1;
            const checked = horario.dias.includes(valor);
            return <label key={dia}><input type="checkbox" checked={checked} onChange={() => {
              setHorario({ ...horario, dias: checked ? horario.dias.filter(d => d !== valor) : [...horario.dias, valor] });
              setMensaje("");
              setError("");
            }}/>{dia}</label>;
          })}</div>
        </fieldset>
        <fieldset className="schedule-group"><legend>Horas</legend>
          <ul className="schedule-hours">{horario.horas.map(valor => <li key={valor}>{valor}
            <button type="button" aria-label={`Quitar ${valor}`} onClick={() => {
              setHorario({ ...horario, horas: horario.horas.filter(h => h !== valor) });
              setMensaje("");
              setError("");
            }}><X size={15} aria-hidden="true"/></button>
          </li>)}</ul>
          <div className="schedule-add">
            <input type="time" value={hora} aria-label="Nueva hora" onChange={event => setHora(event.target.value)}/>
            <button className="quiet" type="button" onClick={agregarHora}
              disabled={!hora || horario.horas.includes(hora) || horario.horas.length >= 24}>
              <Plus size={16} aria-hidden="true"/> Agregar hora
            </button>
            {horario.horas.length > 0 && <button className="quiet" type="button" onClick={() => {
              setHorario({ ...horario, horas: [] });
              setMensaje("");
              setError("");
            }}>Quitar todas</button>}
          </div>
        </fieldset>
        <div className="schedule-footer">
          <button className="primary">{guardando ? "Guardando…" : "Guardar programación"}</button>
          <p>GitHub revisa el horario cada cinco minutos.</p>
        </div>
      </fieldset>
    </form> : !error && <p role="status">Cargando programación…</p>}
    {mensaje && <p className="schedule-success" role="status">{mensaje}</p>}
    {error && <p className="ventas-error" role="alert">{error}</p>}
  </section>;
}
