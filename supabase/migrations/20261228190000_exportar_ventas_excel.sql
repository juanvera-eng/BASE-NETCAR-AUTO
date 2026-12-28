CREATE OR REPLACE FUNCTION public.netcar_exportar_ventas()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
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
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.netcar_exportar_ventas() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.netcar_exportar_ventas() TO authenticated;
