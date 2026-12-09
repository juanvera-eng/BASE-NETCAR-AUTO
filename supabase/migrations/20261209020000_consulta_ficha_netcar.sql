CREATE TABLE netcar_calculo.consultas_ficha (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario uuid NOT NULL,
  negocio text NOT NULL CHECK (negocio ~ '^[1-9][0-9]{0,11}$'),
  estado text NOT NULL DEFAULT 'En cola' CHECK (estado IN ('En cola','Consultando','Completada','Error')),
  run_id text,
  ficha jsonb,
  solicitada timestamptz NOT NULL DEFAULT now(),
  terminada timestamptz
);
ALTER TABLE netcar_calculo.consultas_ficha ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON netcar_calculo.consultas_ficha FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX consultas_ficha_usuario_fecha ON netcar_calculo.consultas_ficha(usuario,solicitada DESC);

CREATE FUNCTION public.netcar_control_ficha(
  p_accion text, p_id uuid DEFAULT NULL, p_usuario uuid DEFAULT NULL,
  p_negocio text DEFAULT NULL, p_run_id text DEFAULT NULL, p_ficha jsonb DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $sql$
DECLARE
  fila netcar_calculo.consultas_ficha;
  nueva boolean := false;
BEGIN
  PERFORM pg_advisory_xact_lock(1982608208,146);

  IF p_accion='solicitar' AND p_usuario IS NOT NULL AND p_negocio ~ '^[1-9][0-9]{0,11}$' THEN
    DELETE FROM netcar_calculo.consultas_ficha WHERE solicitada < now() - interval '1 day';
    UPDATE netcar_calculo.consultas_ficha SET estado='Error', terminada=now()
    WHERE estado IN ('En cola','Consultando') AND solicitada < now() - interval '6 minutes';
    SELECT * INTO fila FROM netcar_calculo.consultas_ficha
    WHERE usuario=p_usuario AND negocio=p_negocio AND
      (estado IN ('En cola','Consultando') OR (estado='Completada' AND terminada > now() - interval '2 minutes'))
    ORDER BY solicitada DESC LIMIT 1;
    IF NOT FOUND THEN
      IF (SELECT count(*) FROM netcar_calculo.consultas_ficha WHERE usuario=p_usuario AND
        (estado IN ('En cola','Consultando') OR solicitada > now() - interval '1 minute'))>=4 OR
        (SELECT count(*) FROM netcar_calculo.consultas_ficha WHERE estado IN ('En cola','Consultando'))>=8 THEN
        RETURN jsonb_build_object('limite',true);
      END IF;
      INSERT INTO netcar_calculo.consultas_ficha(usuario,negocio) VALUES (p_usuario,p_negocio) RETURNING * INTO fila;
      nueva := true;
    END IF;
  ELSIF p_accion='estado' AND p_usuario IS NOT NULL THEN
    SELECT * INTO fila FROM netcar_calculo.consultas_ficha WHERE id=p_id AND usuario=p_usuario;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok',false); END IF;
    IF fila.estado IN ('En cola','Consultando') AND fila.solicitada < now() - interval '6 minutes' THEN
      UPDATE netcar_calculo.consultas_ficha SET estado='Error',terminada=now() WHERE id=fila.id RETURNING * INTO fila;
    END IF;
  ELSIF p_accion='rechazar' AND p_usuario IS NOT NULL THEN
    UPDATE netcar_calculo.consultas_ficha SET estado='Error',terminada=now()
    WHERE id=p_id AND usuario=p_usuario AND estado='En cola' RETURNING * INTO fila;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok',false); END IF;
  ELSIF p_accion='ficha_iniciar' AND p_run_id ~ '^[0-9]+$' THEN
    UPDATE netcar_calculo.consultas_ficha SET estado='Consultando',run_id=p_run_id
    WHERE id=p_id AND estado='En cola' AND solicitada >= now() - interval '6 minutes' RETURNING * INTO fila;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok',false); END IF;
  ELSIF p_accion IN ('ficha_terminar','ficha_error') AND p_run_id ~ '^[0-9]+$' THEN
    UPDATE netcar_calculo.consultas_ficha SET
      estado=CASE WHEN p_accion='ficha_terminar' THEN 'Completada' ELSE 'Error' END,
      ficha=CASE WHEN p_accion='ficha_terminar' THEN p_ficha ELSE NULL END,
      terminada=now()
    WHERE id=p_id AND run_id=p_run_id AND estado='Consultando' RETURNING * INTO fila;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok',false); END IF;
  ELSE
    RETURN jsonb_build_object('ok',false);
  END IF;

  RETURN jsonb_build_object('ok',true,'nueva',nueva,'id',fila.id,'negocio',fila.negocio,
    'estado',fila.estado,'ficha',CASE WHEN fila.terminada > now() - interval '10 minutes' THEN fila.ficha ELSE NULL END);
END
$sql$;
REVOKE ALL ON FUNCTION public.netcar_control_ficha(text,uuid,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.netcar_control_ficha(text,uuid,uuid,text,text,jsonb) TO service_role;
