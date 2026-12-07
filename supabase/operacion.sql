CREATE TABLE public.netcar_ejecuciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fuente text NOT NULL DEFAULT 'NetCar 8B · Reporte de ventas',
  origen text NOT NULL CHECK (origen IN ('Manual','Programada')),
  estado text NOT NULL CHECK (estado IN ('En cola','Descargando','Validando','Cargando','Completada','Prueba completada','Sin datos','Error')),
  solicitada timestamptz NOT NULL DEFAULT now(),
  actualizada timestamptz NOT NULL DEFAULT now(),
  terminada timestamptz,
  periodo text CHECK (periodo ~ '^[0-9]{4}-[0-9]{2}$'),
  filas integer CHECK (filas >= 0),
  run_id text,
  detalle text
);

ALTER TABLE public.netcar_ejecuciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.netcar_ejecuciones FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.netcar_ejecuciones TO authenticated;
CREATE POLICY consultar_netcar ON public.netcar_ejecuciones FOR SELECT TO authenticated
  USING (auth.jwt()->'app_metadata'->>'netcar_rol' IN ('operador','lector'));

CREATE UNIQUE INDEX netcar_ejecucion_activa ON public.netcar_ejecuciones(fuente)
  WHERE estado IN ('En cola','Descargando','Validando','Cargando');

CREATE UNIQUE INDEX netcar_documento_unico ON public.netcar_8b_consulta_completa
  (n_negocio, tipo_dte, (split_part(n_factura_nc, ' ', 1)));

CREATE FUNCTION netcar_calculo.cargar_reporte(p_filas jsonb)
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
  SELECT string_agg(format('%I', column_name), ',' ORDER BY ordinal_position),
         string_agg(format('r.%I', column_name), ',' ORDER BY ordinal_position),
         string_agg(CASE WHEN column_name='nds_factura' THEN 'nds_factura=coalesce(EXCLUDED.nds_factura,netcar_8b_consulta_completa.nds_factura)' ELSE format('%I=EXCLUDED.%I',column_name,column_name) END, ',' ORDER BY ordinal_position)
    INTO columnas, seleccion, cambios
    FROM information_schema.columns
    WHERE table_schema='public' AND table_name='netcar_8b_consulta_completa' AND ordinal_position<=120;
  EXECUTE format(
    'INSERT INTO public.netcar_8b_consulta_completa (%s)
     SELECT %s FROM jsonb_populate_recordset(NULL::public.netcar_8b_consulta_completa, $1) r
     ON CONFLICT (n_negocio,tipo_dte,(split_part(n_factura_nc, '' '', 1))) DO UPDATE SET %s',
     columnas, seleccion, cambios
  ) USING p_filas;
  RETURN entrada;
END;
$fn$;
REVOKE ALL ON FUNCTION netcar_calculo.cargar_reporte(jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.netcar_control(p_accion text, p_id uuid DEFAULT NULL, p_info jsonb DEFAULT '{}', p_filas jsonb DEFAULT NULL)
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

CREATE FUNCTION netcar_calculo.inicializar_operador()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $fn$
BEGIN
  IF lower(NEW.email)='juan.vera@portillosur.cl' AND NEW.email_confirmed_at IS NOT NULL
     AND NEW.raw_app_meta_data->>'netcar_rol' IS NULL THEN
    NEW.raw_app_meta_data := coalesce(NEW.raw_app_meta_data,'{}'::jsonb) || '{"netcar_rol":"operador"}'::jsonb;
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION netcar_calculo.inicializar_operador() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER netcar_inicializar_operador BEFORE INSERT OR UPDATE OF email, email_confirmed_at ON auth.users
FOR EACH ROW EXECUTE FUNCTION netcar_calculo.inicializar_operador();
