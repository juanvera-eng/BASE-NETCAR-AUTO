CREATE TABLE netcar_calculo.limite_visor_https (
  usuario uuid PRIMARY KEY,
  ventana timestamptz NOT NULL,
  consultas integer NOT NULL
);
ALTER TABLE netcar_calculo.limite_visor_https ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON netcar_calculo.limite_visor_https FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.netcar_visor_guardar_credencial(p_credencial jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $fn$
BEGIN
  IF jsonb_typeof(p_credencial) IS DISTINCT FROM 'object'
    OR length(coalesce(p_credencial->>'usuario','')) NOT BETWEEN 1 AND 200
    OR length(coalesce(p_credencial->>'clave','')) NOT BETWEEN 1 AND 250 THEN
    RAISE EXCEPTION 'Credencial inválida';
  END IF;
  PERFORM pg_advisory_xact_lock(1982608208,148);
  IF EXISTS(SELECT 1 FROM vault.secrets WHERE name='netcar_visor_credencial') THEN
    RETURN false;
  END IF;
  PERFORM vault.create_secret(p_credencial::text,'netcar_visor_credencial','Cuenta de integración de NetCar para el visor HTTPS');
  RETURN true;
END
$fn$;
REVOKE ALL ON FUNCTION public.netcar_visor_guardar_credencial(jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.netcar_visor_guardar_credencial(jsonb) TO service_role;

CREATE FUNCTION public.netcar_visor_acceso(p_usuario uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $fn$
DECLARE
  ventana_actual timestamptz := date_trunc('minute',statement_timestamp());
  total_usuario integer;
  credencial jsonb;
BEGIN
  IF p_usuario IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(1982608208,149);
    DELETE FROM netcar_calculo.limite_visor_https WHERE ventana < ventana_actual;
    SELECT consultas INTO total_usuario FROM netcar_calculo.limite_visor_https WHERE usuario=p_usuario;
    IF coalesce(total_usuario,0)>=6 OR (SELECT coalesce(sum(consultas),0) FROM netcar_calculo.limite_visor_https)>=30 THEN
      RETURN jsonb_build_object('limite',true);
    END IF;
    INSERT INTO netcar_calculo.limite_visor_https VALUES (p_usuario,ventana_actual,1)
    ON CONFLICT (usuario) DO UPDATE SET consultas=netcar_calculo.limite_visor_https.consultas+1;
  END IF;
  SELECT decrypted_secret::jsonb INTO credencial FROM vault.decrypted_secrets WHERE name='netcar_visor_credencial';
  RETURN jsonb_build_object('disponible',credencial IS NOT NULL,'credencial',credencial);
END
$fn$;
REVOKE ALL ON FUNCTION public.netcar_visor_acceso(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.netcar_visor_acceso(uuid) TO service_role;
