CREATE OR REPLACE FUNCTION netcar_calculo.recalcular_consulta_completa()
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE filas bigint;
BEGIN
  UPDATE public.netcar_8b_consulta_completa SET n_negocio = n_negocio;
  GET DIAGNOSTICS filas = ROW_COUNT;
  RETURN filas;
END;
$function$;

REVOKE ALL ON FUNCTION netcar_calculo.recalcular_consulta_completa() FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION netcar_calculo.recalcular_consulta_completa() IS
'Aplica las fórmulas vigentes de Consulta Completa a todas las filas y devuelve cuántas se recalcularon. Ejecutar después de modificar las fórmulas.';
