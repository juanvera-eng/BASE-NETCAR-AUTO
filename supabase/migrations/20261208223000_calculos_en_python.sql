-- Los campos son persistidos con los valores calculados por extractor/formulas.py.
SELECT pg_advisory_xact_lock(1982608208,145);
SELECT pg_advisory_xact_lock(1982608208,144);
DROP TRIGGER IF EXISTS netcar_calculos_fila ON public.netcar_8b_consulta_completa;
DROP TRIGGER IF EXISTS netcar_estado_editar ON public.netcar_8b_consulta_completa;
DROP TRIGGER IF EXISTS netcar_estado_eliminar ON public.netcar_8b_consulta_completa;
DROP TRIGGER IF EXISTS netcar_estado_insertar ON public.netcar_8b_consulta_completa;
DROP FUNCTION IF EXISTS netcar_calculo.recalcular_consulta_completa();
DROP FUNCTION IF EXISTS netcar_calculo.calcular_fila();
DROP FUNCTION IF EXISTS netcar_calculo.calcular_estado_negocios();

CREATE OR REPLACE FUNCTION netcar_calculo.cargar_reporte(p_filas jsonb)
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $fn$
DECLARE
  columnas text;
  seleccion text;
  cambios text;
  entrada integer;
BEGIN
  entrada := jsonb_array_length(p_filas);
  IF entrada IS NULL OR entrada < 1 OR entrada > 15000 THEN RAISE EXCEPTION 'Lote inválido'; END IF;
  IF EXISTS (
    SELECT FROM jsonb_array_elements(p_filas) f
    WHERE coalesce(f->>'n_negocio','') !~ '^[0-9]+$'
       OR coalesce(f->>'tipo_dte','') NOT IN ('FE','FE EXE','NC')
       OR coalesce(f->>'n_factura_nc','') !~ '^[0-9]+( [(][^()]+[)])?$'
       OR f->>'estado' IS DISTINCT FROM 'Cierre mes'
  ) THEN RAISE EXCEPTION 'Documento inválido'; END IF;
  IF EXISTS (
    SELECT FROM jsonb_array_elements(p_filas) f
    WHERE NOT (f ?& ARRAY['mg1','mg2','mg3','prov','costo_neto_dr','estado_eh'])
       OR coalesce(f->>'estado_eh','') NOT IN ('Facturado','Pendiente de facturar')
  ) THEN RAISE EXCEPTION 'Faltan resultados de Python'; END IF;
  SELECT string_agg(format('%I', column_name), ',' ORDER BY ordinal_position),
         string_agg(format('r.%I', column_name), ',' ORDER BY ordinal_position),
         string_agg(CASE WHEN column_name='nds_factura' THEN 'nds_factura=coalesce(EXCLUDED.nds_factura,netcar_8b_consulta_completa.nds_factura)' ELSE format('%I=EXCLUDED.%I',column_name,column_name) END, ',' ORDER BY ordinal_position)
    INTO columnas, seleccion, cambios
    FROM information_schema.columns
    WHERE table_schema='public' AND table_name='netcar_8b_consulta_completa' AND ordinal_position<=140;
  EXECUTE format(
    'INSERT INTO public.netcar_8b_consulta_completa (%s)
     SELECT %s FROM jsonb_populate_recordset(NULL::public.netcar_8b_consulta_completa, $1) r
     ON CONFLICT (n_negocio,tipo_dte,(split_part(n_factura_nc, '' '', 1))) DO UPDATE SET %s',
     columnas, seleccion, cambios
  ) USING p_filas;
  WITH estados AS (
    SELECT DISTINCT netcar_calculo.clave_negocio(f->>'n_negocio') AS negocio, f->>'estado_eh' AS estado
    FROM jsonb_array_elements(p_filas) f
  )
  UPDATE public.netcar_8b_consulta_completa AS t
  SET estado_eh = e.estado
  FROM estados e
  WHERE netcar_calculo.clave_negocio(t.n_negocio) = e.negocio
    AND t.estado_eh IS DISTINCT FROM e.estado;
  RETURN entrada;
END;
$fn$;
REVOKE ALL ON FUNCTION netcar_calculo.cargar_reporte(jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.netcar_control(p_accion text, p_id uuid DEFAULT NULL, p_info jsonb DEFAULT '{}', p_filas jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE j public.netcar_ejecuciones;
DECLARE n integer;
BEGIN
  PERFORM pg_advisory_xact_lock(1982608208,145);
  UPDATE public.netcar_ejecuciones SET estado='Error', detalle='La ejecución excedió su tiempo de espera.', terminada=now(), actualizada=now()
    WHERE estado IN ('En cola','Descargando','Validando','Cargando') AND actualizada<now()-interval '30 minutes';

  IF p_accion='pendiente' THEN
    SELECT * INTO j FROM public.netcar_ejecuciones WHERE estado='En cola' AND run_id IS NULL;
    RETURN jsonb_build_object('id',j.id);
  END IF;

  IF p_accion IN ('solicitar','programar') THEN
    SELECT * INTO j FROM public.netcar_ejecuciones WHERE estado IN ('En cola','Descargando','Validando','Cargando');
    IF FOUND THEN RETURN jsonb_build_object('creada',false,'ejecucion',to_jsonb(j)); END IF;
    INSERT INTO public.netcar_ejecuciones(origen,estado,run_id,periodo)
      VALUES (CASE WHEN p_accion='solicitar' OR p_info->>'origen'='Manual' THEN 'Manual' ELSE 'Programada' END,
              CASE p_accion WHEN 'solicitar' THEN 'En cola' ELSE 'Descargando' END,
              p_info->>'run_id',p_info->>'periodo') RETURNING * INTO j;
    RETURN jsonb_build_object('creada',true,'ejecucion',to_jsonb(j));
  END IF;

  IF p_accion='despachada' THEN
    UPDATE public.netcar_ejecuciones SET run_id=coalesce(run_id,p_info->>'run_id')
      WHERE id=p_id AND origen='Manual' AND (run_id IS NULL OR run_id=p_info->>'run_id');
    RETURN jsonb_build_object('ok',FOUND);
  END IF;
  IF p_accion='rechazada' THEN
    UPDATE public.netcar_ejecuciones SET estado='Error', detalle='GitHub rechazó el inicio del workflow.', terminada=now(), actualizada=now()
      WHERE id=p_id AND estado='En cola' AND run_id IS NULL;
    RETURN jsonb_build_object('ok',FOUND);
  END IF;

  SELECT * INTO j FROM public.netcar_ejecuciones WHERE id=p_id;
  IF NOT FOUND OR coalesce(p_info->>'run_id','') !~ '^[0-9]+$' THEN RETURN jsonb_build_object('ok',false); END IF;

  IF p_accion='iniciar' THEN
    UPDATE public.netcar_ejecuciones SET estado='Descargando',run_id=p_info->>'run_id',periodo=p_info->>'periodo',actualizada=now()
      WHERE id=p_id AND estado='En cola' AND (run_id IS NULL OR run_id=p_info->>'run_id');
    RETURN jsonb_build_object('ok',FOUND);
  END IF;

  IF j.run_id IS DISTINCT FROM p_info->>'run_id' OR j.estado NOT IN ('Descargando','Validando','Cargando') THEN
    RETURN jsonb_build_object('ok',false);
  END IF;

  IF p_accion='validar' AND j.estado='Descargando' THEN
    UPDATE public.netcar_ejecuciones SET estado='Validando',actualizada=now() WHERE id=p_id;
  ELSIF p_accion='preparar' AND j.estado='Validando' THEN
    UPDATE public.netcar_ejecuciones SET estado='Cargando',actualizada=now() WHERE id=p_id;
    RETURN jsonb_build_object('ok', true, 'historico', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'n_negocio', t.n_negocio, 'tipo_dte', t.tipo_dte,
        'n_factura_nc', t.n_factura_nc, 'ventas', t.ventas
      ))
      FROM public.netcar_8b_consulta_completa t
      JOIN (
        SELECT DISTINCT netcar_calculo.clave_negocio(numero) AS negocio
        FROM jsonb_array_elements_text(coalesce(nullif(p_info->'negocios','null'::jsonb),'[]'::jsonb)) AS n(numero)
      ) k ON k.negocio=netcar_calculo.clave_negocio(t.n_negocio)
    ), '[]'::jsonb));
  ELSIF p_accion='publicar' AND j.estado='Cargando' THEN
    n := netcar_calculo.cargar_reporte(p_filas);
    UPDATE public.netcar_ejecuciones SET estado='Completada',filas=n,terminada=now(),actualizada=now() WHERE id=p_id;
  ELSIF p_accion='prueba' AND j.estado='Validando' THEN
    UPDATE public.netcar_ejecuciones SET estado='Prueba completada',filas=(p_info->>'filas')::integer,detalle='Validación sin escritura en ventas.',
      terminada=now(),actualizada=now() WHERE id=p_id;
  ELSIF p_accion='sin_datos' AND j.estado='Validando' THEN
    UPDATE public.netcar_ejecuciones SET estado='Sin datos',filas=0,terminada=now(),actualizada=now() WHERE id=p_id;
  ELSIF p_accion='error' THEN
    UPDATE public.netcar_ejecuciones SET estado='Error',
      detalle=CASE p_info->>'fase' WHEN 'descarga' THEN 'Falló el acceso a NetCar o la descarga.'
        WHEN 'validación' THEN 'El formato o las referencias del Excel requieren revisión.' ELSE 'Falló la publicación.' END,
      terminada=now(),actualizada=now() WHERE id=p_id;
  ELSE
    RETURN jsonb_build_object('ok',false);
  END IF;
  RETURN jsonb_build_object('ok',true);
END;
$fn$;
REVOKE ALL ON FUNCTION public.netcar_control(text,uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.netcar_control(text,uuid,jsonb,jsonb) TO service_role;

