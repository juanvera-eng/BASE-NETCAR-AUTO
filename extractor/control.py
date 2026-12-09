"""Conexión entre el workflow y la función NetCar."""
import json
import os
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


def identidad_github(audiencia):
    uri = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"]
    credencial = os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]
    separador = "&" if "?" in uri else "?"
    solicitud = Request(uri + separador + urlencode({"audience": audiencia}),
                        headers={"Authorization": f"Bearer {credencial}", "Accept": "application/json"})
    try:
        with urlopen(solicitud, timeout=15) as respuesta:
            token = json.load(respuesta).get("value")
    except (OSError, ValueError):
        raise RuntimeError("GitHub Actions no emitió la identidad OIDC.") from None
    if not token:
        raise RuntimeError("GitHub Actions devolvió una identidad OIDC vacía.")
    return token


def operacion(accion, **campos):
    url = os.environ["NETCAR_CONTROL_URL"]
    token = identidad_github(url)
    data = {"accion": accion, "run_id": os.environ["GITHUB_RUN_ID"], **campos}
    request = Request(url, data=json.dumps(data, allow_nan=False).encode(), method="POST",
                      headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=90) as response:
            return json.load(response)
    except HTTPError as error:
        raise RuntimeError(f"El control respondió HTTP {error.code}.") from None



if __name__ == "__main__":
    print(operacion("revisar_programacion").get("id") or "")
