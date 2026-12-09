CREATE TABLE public.netcar_config_programacion (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  activa boolean NOT NULL,
  dias integer[] NOT NULL,
  horas time(0)[] NOT NULL,
  modificada timestamptz NOT NULL DEFAULT now(),
  ultimo_turno timestamp,
  CHECK (cardinality(dias) <= 7 AND dias <@ ARRAY[1,2,3,4,5,6,7] AND array_position(dias, NULL) IS NULL),
  CHECK (cardinality(horas) <= 24 AND array_position(horas, NULL) IS NULL),
  CHECK (NOT activa OR (cardinality(dias) > 0 AND cardinality(horas) > 0))
);

ALTER TABLE public.netcar_config_programacion ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.netcar_config_programacion FROM PUBLIC, anon, authenticated;

INSERT INTO public.netcar_config_programacion (activa, dias, horas)
SELECT true, ARRAY[1,2,3,4,5,6,7],
       array_agg(make_time(hora, 17, 0) ORDER BY hora)
FROM generate_series(0, 23) AS horas(hora);

CREATE FUNCTION public.netcar_programacion(
  p_activa boolean DEFAULT NULL, p_dias integer[] DEFAULT NULL, p_horas text[] DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c public.netcar_config_programacion;
BEGIN
  IF (auth.jwt()->'app_metadata'->>'netcar_rol') IS DISTINCT FROM 'operador' THEN
    RAISE EXCEPTION 'Permiso de operador requerido' USING ERRCODE = '42501';
  END IF;
  IF p_activa IS NOT NULL THEN
    IF p_dias IS NULL OR p_horas IS NULL OR cardinality(p_dias) > 7 OR cardinality(p_horas) > 24
       OR NOT (p_dias <@ ARRAY[1,2,3,4,5,6,7]) OR array_position(p_dias, NULL) IS NOT NULL
       OR EXISTS (SELECT 1 FROM unnest(p_horas) AS t(hora) WHERE hora IS NULL OR hora !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
       OR (p_activa AND (cardinality(p_dias) = 0 OR cardinality(p_horas) = 0)) THEN
      RAISE EXCEPTION 'Programación inválida' USING ERRCODE = '22023';
    END IF;
    UPDATE public.netcar_config_programacion
    SET activa = p_activa,
        dias = ARRAY(SELECT DISTINCT d FROM unnest(p_dias) AS t(d) ORDER BY d),
        horas = ARRAY(SELECT DISTINCT h::time FROM unnest(p_horas) AS t(h) ORDER BY h::time),
        modificada = now()
    WHERE id
    RETURNING * INTO c;
  ELSE
    SELECT * INTO STRICT c FROM public.netcar_config_programacion WHERE id;
  END IF;
  RETURN jsonb_build_object('activa', c.activa, 'dias', c.dias,
    'horas', ARRAY(SELECT to_char(date '2000-01-01' + h, 'HH24:MI') FROM unnest(c.horas) AS t(h)));
END;
$$;

REVOKE ALL ON FUNCTION public.netcar_programacion(boolean, integer[], text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.netcar_programacion(boolean, integer[], text[]) TO authenticated;

CREATE FUNCTION public.netcar_revisar_programacion(p_run_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE
  c public.netcar_config_programacion;
  j uuid;
  pendiente jsonb;
  turno timestamp;
  hora_chile timestamp := now() AT TIME ZONE 'America/Santiago';
BEGIN
  IF p_run_id IS NULL OR p_run_id !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'Ejecución inválida' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(1982608208, 145);
  pendiente := public.netcar_control('pendiente');
  IF pendiente->>'id' IS NOT NULL THEN
    RETURN pendiente;
  END IF;

  SELECT id INTO j FROM public.netcar_ejecuciones
  WHERE estado = 'En cola' AND origen = 'Programada' AND run_id = p_run_id;
  IF FOUND THEN RETURN jsonb_build_object('id', j); END IF;

  IF EXISTS (SELECT 1 FROM public.netcar_ejecuciones WHERE estado IN ('En cola','Descargando','Validando','Cargando')) THEN
    RETURN jsonb_build_object('id', NULL);
  END IF;
  SELECT * INTO STRICT c FROM public.netcar_config_programacion WHERE id FOR UPDATE;
  IF NOT c.activa THEN RETURN jsonb_build_object('id', NULL); END IF;

  -- Revisar también el día anterior cuando el horario se cruza con medianoche.
  SELECT max(fecha + hora) INTO turno
  FROM unnest(ARRAY[hora_chile::date - 1, hora_chile::date]) AS d(fecha)
  CROSS JOIN unnest(c.horas) AS h(hora)
  WHERE extract(isodow FROM fecha)::integer = ANY(c.dias)
    AND fecha + hora <= hora_chile
    AND fecha + hora > hora_chile - interval '60 minutes'
    AND (fecha + hora) AT TIME ZONE 'America/Santiago' >= c.modificada
    AND (c.ultimo_turno IS NULL OR fecha + hora > c.ultimo_turno);
  IF turno IS NULL THEN RETURN jsonb_build_object('id', NULL); END IF;

  INSERT INTO public.netcar_ejecuciones (origen, estado, run_id)
  VALUES ('Programada', 'En cola', p_run_id) RETURNING id INTO j;
  UPDATE public.netcar_config_programacion SET ultimo_turno = turno WHERE id;
  RETURN jsonb_build_object('id', j);
END;
$$;

REVOKE ALL ON FUNCTION public.netcar_revisar_programacion(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.netcar_revisar_programacion(text) TO service_role;
