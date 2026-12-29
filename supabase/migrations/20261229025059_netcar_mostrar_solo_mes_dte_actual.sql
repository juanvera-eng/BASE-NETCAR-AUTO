CREATE OR REPLACE FUNCTION public.netcar_exportar_ventas()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR auth.jwt()->'app_metadata'->>'netcar_rol' IS DISTINCT FROM 'operador' THEN
    RAISE EXCEPTION 'Permiso de operador requerido' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'columnas', (
      SELECT jsonb_agg(a.attname ORDER BY a.attnum)
      FROM pg_attribute a
      WHERE a.attrelid = 'public.netcar_8b_consulta_completa'::regclass
        AND a.attnum > 0
        AND NOT a.attisdropped
    ),
    'filas', (
      SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.fecha_dte, v.n_negocio, v.tipo_dte, v.n_factura_nc), '[]'::jsonb)
      FROM public.netcar_8b_consulta_completa v
      WHERE left(v.fecha_dte, 7) = to_char(now() AT TIME ZONE 'America/Santiago', 'YYYY-MM')
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.netcar_panel_ventas(p_busqueda text, p_desde text DEFAULT NULL::text, p_hasta text DEFAULT NULL::text, p_sucursal text DEFAULT NULL::text, p_marca text DEFAULT NULL::text, p_dte text DEFAULT NULL::text, p_signo text DEFAULT NULL::text, p_nota text DEFAULT NULL::text, p_pagina integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  termino text := nullif(lower(btrim(p_busqueda)), '');
  numero text := nullif(ltrim(btrim(p_nota), '0'), '');
  inicio bigint := greatest(coalesce(p_pagina, 0), 0)::bigint * 20;
BEGIN
  IF auth.uid() IS NULL OR coalesce(auth.jwt()->'app_metadata'->>'netcar_rol', '') NOT IN ('operador','lector') THEN
    RAISE EXCEPTION 'Sin acceso al panel de ventas' USING ERRCODE = '42501';
  END IF;
  IF p_nota IS NOT NULL AND (numero IS NULL OR btrim(p_nota) !~ '^[0-9]{1,20}$') THEN
    RAISE EXCEPTION 'Número de nota inválido' USING ERRCODE = '22023';
  END IF;
  IF (p_desde IS NOT NULL AND p_desde !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    OR (p_hasta IS NOT NULL AND p_hasta !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    OR (p_desde > p_hasta)
    OR (p_signo IS NOT NULL AND p_signo NOT IN ('positivo','negativo','cero')) THEN
    RAISE EXCEPTION 'Filtros de ventas inválidos' USING ERRCODE = '22023';
  END IF;

  IF length(termino) > 100 THEN
    RAISE EXCEPTION 'Texto de búsqueda demasiado largo' USING ERRCODE = '22023';
  END IF;

  RETURN (
    WITH base AS NOT MATERIALIZED (
      SELECT t.n_negocio AS negocio, nullif(nullif(ltrim(btrim(t.ndv),'0'),''),'-') AS nota,
        t.n_factura_nc AS folio, left(t.fecha_dte,10) AS fecha, t.tipo_dte AS dte,
        nullif(btrim(t.sucursal),'') AS sucursal, nullif(btrim(t.marca),'') AS marca,
        t.modelo, t.tipo_vehiculo, t.precio_de_venta_neto AS venta,
        t.ventas AS unidades, t.mg1, t.mg2, t.mg3
      FROM public.netcar_8b_consulta_completa t
      WHERE left(t.fecha_dte, 7) = to_char(now() AT TIME ZONE 'America/Santiago', 'YYYY-MM')
    ), filtradas AS MATERIALIZED (
      SELECT * FROM base b
      WHERE (p_desde IS NULL OR b.fecha >= p_desde)
        AND (p_hasta IS NULL OR b.fecha <= p_hasta)
        AND (p_sucursal IS NULL OR b.sucursal = p_sucursal)
        AND (p_marca IS NULL OR b.marca = p_marca)
        AND (p_dte IS NULL OR b.dte = p_dte)
        AND (termino IS NULL OR strpos(lower(concat_ws(' ', b.negocio, b.nota, b.folio, b.marca, b.modelo)), termino) > 0)
        AND (numero IS NULL OR b.nota = numero OR ltrim(b.negocio,'0') = numero)
        AND (p_signo IS NULL OR (p_signo='positivo' AND b.mg3>0)
          OR (p_signo='negativo' AND b.mg3<0) OR (p_signo='cero' AND b.mg3=0))
    ), resumen AS (
      SELECT count(*) AS documentos, coalesce(sum(unidades), 0) AS unidades,
        coalesce(sum(venta), 0) AS venta, coalesce(sum(mg3), 0) AS margen FROM filtradas
    ), pagina AS (
      SELECT * FROM filtradas ORDER BY fecha DESC NULLS LAST, negocio, dte, folio LIMIT 20 OFFSET inicio
    ), marcas AS (
      SELECT coalesce(marca, 'Sin marca') AS marca, sum(mg3) AS margen
      FROM filtradas GROUP BY 1 ORDER BY abs(sum(mg3)) DESC NULLS LAST, 1 LIMIT 6
    )
    SELECT jsonb_build_object(
      'resumen', (SELECT to_jsonb(r) FROM resumen r),
      'filas', coalesce((SELECT jsonb_agg(p ORDER BY fecha DESC NULLS LAST, negocio, dte, folio) FROM pagina p), '[]'::jsonb),
      'por_marca', coalesce((SELECT jsonb_agg(m ORDER BY abs(margen) DESC NULLS LAST, marca) FROM marcas m), '[]'::jsonb),
      'opciones', CASE WHEN numero IS NULL THEN (
        SELECT jsonb_build_object(
          'sucursales', coalesce(array_agg(DISTINCT sucursal ORDER BY sucursal) FILTER (WHERE sucursal IS NOT NULL), ARRAY[]::text[]),
          'marcas', coalesce(array_agg(DISTINCT marca ORDER BY marca) FILTER (WHERE marca IS NOT NULL), ARRAY[]::text[]),
          'dtes', coalesce(array_agg(DISTINCT dte ORDER BY dte) FILTER (WHERE dte IS NOT NULL), ARRAY[]::text[])
        ) FROM base
      ) ELSE NULL END
    )
  );
END
$function$;

CREATE OR REPLACE FUNCTION public.netcar_panel_ventas(p_busqueda text, p_tipo_vehiculo text, p_desde text DEFAULT NULL::text, p_hasta text DEFAULT NULL::text, p_sucursal text DEFAULT NULL::text, p_marca text DEFAULT NULL::text, p_dte text DEFAULT NULL::text, p_signo text DEFAULT NULL::text, p_nota text DEFAULT NULL::text, p_pagina integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  termino text := nullif(lower(btrim(p_busqueda)), '');
  numero text := nullif(ltrim(btrim(p_nota), '0'), '');
  inicio bigint := greatest(coalesce(p_pagina, 0), 0)::bigint * 20;
BEGIN
  IF auth.uid() IS NULL OR coalesce(auth.jwt()->'app_metadata'->>'netcar_rol', '') NOT IN ('operador','lector') THEN
    RAISE EXCEPTION 'Sin acceso al panel de ventas' USING ERRCODE = '42501';
  END IF;
  IF p_nota IS NOT NULL AND (numero IS NULL OR btrim(p_nota) !~ '^[0-9]{1,20}$') THEN
    RAISE EXCEPTION 'Número de nota inválido' USING ERRCODE = '22023';
  END IF;
  IF (p_desde IS NOT NULL AND p_desde !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    OR (p_hasta IS NOT NULL AND p_hasta !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    OR (p_desde > p_hasta)
    OR (p_signo IS NOT NULL AND p_signo NOT IN ('positivo','negativo','cero')) THEN
    RAISE EXCEPTION 'Filtros de ventas inválidos' USING ERRCODE = '22023';
  END IF;

  IF p_tipo_vehiculo IS NOT NULL AND p_tipo_vehiculo NOT IN ('nuevo', 'usado') THEN
    RAISE EXCEPTION 'Tipo de vehículo inválido' USING ERRCODE = '22023';
  END IF;

  IF length(termino) > 100 THEN
    RAISE EXCEPTION 'Texto de búsqueda demasiado largo' USING ERRCODE = '22023';
  END IF;

  RETURN (
    WITH base AS NOT MATERIALIZED (
      SELECT t.n_negocio AS negocio, nullif(nullif(ltrim(btrim(t.ndv),'0'),''),'-') AS nota,
        t.n_factura_nc AS folio, left(t.fecha_dte,10) AS fecha, t.tipo_dte AS dte,
        nullif(btrim(t.sucursal),'') AS sucursal, nullif(btrim(t.marca),'') AS marca,
        t.modelo, lower(btrim(t.tipo_vehiculo)) AS tipo_vehiculo, t.precio_de_venta_neto AS venta,
        t.ventas AS unidades, t.mg1, t.mg2, t.mg3
      FROM public.netcar_8b_consulta_completa t
      WHERE left(t.fecha_dte, 7) = to_char(now() AT TIME ZONE 'America/Santiago', 'YYYY-MM')
    ), por_tipo AS NOT MATERIALIZED (
      SELECT * FROM base
      WHERE p_tipo_vehiculo IS NULL OR tipo_vehiculo = p_tipo_vehiculo
    ), filtradas AS MATERIALIZED (
      SELECT * FROM por_tipo b
      WHERE (p_desde IS NULL OR b.fecha >= p_desde)
        AND (p_hasta IS NULL OR b.fecha <= p_hasta)
        AND (p_sucursal IS NULL OR b.sucursal = p_sucursal)
        AND (p_marca IS NULL OR b.marca = p_marca)
        AND (p_dte IS NULL OR b.dte = p_dte)
        AND (termino IS NULL OR strpos(lower(concat_ws(' ', b.negocio, b.nota, b.folio, b.marca, b.modelo)), termino) > 0)
        AND (numero IS NULL OR b.nota = numero OR ltrim(b.negocio,'0') = numero)
        AND (p_signo IS NULL OR (p_signo='positivo' AND b.mg3>0)
          OR (p_signo='negativo' AND b.mg3<0) OR (p_signo='cero' AND b.mg3=0))
    ), resumen AS (
      SELECT count(*) AS documentos, coalesce(sum(unidades), 0) AS unidades,
        coalesce(sum(venta), 0) AS venta, coalesce(sum(mg3), 0) AS margen FROM filtradas
    ), pagina AS (
      SELECT * FROM filtradas ORDER BY fecha DESC NULLS LAST, negocio, dte, folio LIMIT 20 OFFSET inicio
    ), categorias AS (
      SELECT
        CASE tipo_vehiculo
          WHEN 'usado' THEN 'Seminuevos'
          WHEN 'nuevo' THEN coalesce(marca, 'Sin marca')
          ELSE 'Sin clasificar'
        END AS categoria,
        sum(mg3) AS margen
      FROM filtradas
      GROUP BY 1
      ORDER BY (CASE WHEN bool_or(tipo_vehiculo = 'usado') THEN 0 ELSE 1 END),
        abs(sum(mg3)) DESC NULLS LAST, 1
      LIMIT 6
    )
    SELECT jsonb_build_object(
      'resumen', (SELECT to_jsonb(r) FROM resumen r),
      'filas', coalesce((SELECT jsonb_agg(p ORDER BY fecha DESC NULLS LAST, negocio, dte, folio) FROM pagina p), '[]'::jsonb),
      'por_categoria', coalesce((SELECT jsonb_agg(c ORDER BY abs(margen) DESC NULLS LAST, categoria) FROM categorias c), '[]'::jsonb),
      'opciones', CASE WHEN numero IS NULL THEN (
        SELECT jsonb_build_object(
          'sucursales', coalesce(array_agg(DISTINCT sucursal ORDER BY sucursal) FILTER (WHERE sucursal IS NOT NULL), ARRAY[]::text[]),
          'tipo_vehiculo', p_tipo_vehiculo,
          'marcas', coalesce((SELECT array_agg(DISTINCT marca ORDER BY marca) FILTER (WHERE marca IS NOT NULL) FROM por_tipo), ARRAY[]::text[]),
          'dtes', coalesce(array_agg(DISTINCT dte ORDER BY dte) FILTER (WHERE dte IS NOT NULL), ARRAY[]::text[])
        ) FROM base
      ) ELSE NULL END
    )
  );
END
$function$;
