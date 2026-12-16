"""
Testes locais do contrato (docs/contrato-pipeline.md), sem GPU e sem conta no Modal.

    pip install -r pipeline/requirements.txt
    python pipeline/tests/test_contrato.py

Cobre: validação do corpo do job, endpoint submit (401/422/200), assinatura HMAC dos callbacks,
retries de callback, PUT dos arquivos, download/validação da foto e o orquestrador (com os estágios simulados).
"""

import hashlib
import hmac
import io
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("PIPELINE_SHARED_SECRET", "segredo-de-teste")

import modal_app as m  # noqa: E402
from PIL import Image  # noqa: E402

SECRET = os.environ["PIPELINE_SHARED_SECRET"]


class Server:
    """Servidor HTTP local que faz o papel da aplicação (callbacks) e do storage (GET/PUT)."""

    def __init__(self):
        self.callbacks, self.puts, self.fail_next = [], {}, 0
        self.files = {}
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                data = outer.files.get(self.path)
                self.send_response(200 if data else 404)
                self.end_headers()
                if data:
                    self.wfile.write(data)

            def do_PUT(self):
                body = self.rfile.read(int(self.headers["Content-Length"]))
                outer.puts[self.path] = (self.headers["Content-Type"], body)
                self.send_response(200)
                self.end_headers()

            def do_POST(self):
                body = self.rfile.read(int(self.headers["Content-Length"]))
                if outer.fail_next > 0:
                    outer.fail_next -= 1
                    self.send_response(503)
                    self.end_headers()
                    return
                expected = "sha256=" + hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()
                ok = hmac.compare_digest(self.headers.get("X-Signature", ""), expected)
                outer.callbacks.append((ok, json.loads(body)))
                self.send_response(200 if ok else 401)
                self.end_headers()

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.httpd.server_port}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()


def make_job(base, styles=("ps1",), poses=("battle", "victory")):
    return {
        "order_id": "pedido-123",
        "attempt": 1,
        "input_image_url": f"{base}/inputs/pedido-123/original.jpg?X-Amz-Signature=abc%2Fdef",
        "styles": list(styles),
        "poses": list(poses),
        "callback_url": f"{base}/api/webhooks/pipeline",
        "uploads": {
            s: {
                "glb": f"{base}/outputs/pedido-123/a1/{s}/model.glb?sig=1",
                "poses": {p: f"{base}/outputs/pedido-123/a1/{s}/poses/{p}.png?sig=1" for p in poses},
            }
            for s in styles
        },
    }


def test_job_validation():
    base = "https://storage.exemplo.com"
    job = m.Job(**make_job(base))
    dumped = job.model_dump(mode="json")
    assert dumped["input_image_url"].endswith("abc%2Fdef"), "URL pré-assinada não pode ser normalizada"
    bad_cases = {
        "estilo inválido": {**make_job(base), "styles": ["n64"]},
        "pose sem URL": {**make_job(base), "poses": ["battle", "victory", "idle"]},
        "estilo sem uploads": {**make_job(base, styles=("ps1",)), "styles": ["ps1", "ps2"]},
        "attempt zero": {**make_job(base), "attempt": 0},
        "url sem http": {**make_job(base), "callback_url": "ftp://x"},
        "poses repetidas": make_job(base, poses=("battle", "battle")),
    }
    for name, body in bad_cases.items():
        try:
            m.Job(**body)
        except Exception:
            continue
        raise AssertionError(f"deveria rejeitar: {name}")
    print("ok  validação do job")


def test_submit_endpoint():
    from fastapi import FastAPI, Header
    from fastapi.testclient import TestClient

    spawned = []

    class FakeCall:
        object_id = "fc-teste"

    class FakeRun:
        def spawn(self, job):
            spawned.append(job)
            return FakeCall()

    original = m.run_pipeline
    m.run_pipeline = FakeRun()
    try:
        api = FastAPI()

        # mesma assinatura do endpoint `submit` publicado no Modal
        @api.post("/")
        def route(job: m.Job, authorization: str | None = Header(default=None)):
            return m.handle_submit(job, authorization)

        client = TestClient(api)
        body = make_job("https://s.exemplo.com")
        assert client.post("/", json=body).status_code == 401
        assert client.post("/", json=body, headers={"Authorization": "Bearer errado"}).status_code == 401
        auth = {"Authorization": f"Bearer {SECRET}"}
        assert client.post("/", json={**body, "styles": []}, headers=auth).status_code == 422
        r = client.post("/", json=body, headers=auth)
        assert r.status_code == 200 and r.json() == {"call_id": "fc-teste"}, r.text
        assert spawned and spawned[0]["order_id"] == "pedido-123"
    finally:
        m.run_pipeline = original
    print("ok  endpoint submit (401/422/200)")


def test_callbacks_and_uploads(srv):
    job = make_job(srv.url)
    rep = m.Reporter(job, SECRET)
    srv.fail_next = 2  # duas respostas 503 e depois sucesso: testa o backoff
    rep.progress("mesh", 0.3, "Gerando o modelo 3D")
    rep.progress("mesh", 0.1, "não pode regredir")
    ok, last = srv.callbacks[-1]
    assert ok and last["progress"] == 0.3, last
    assert all(c[0] for c in srv.callbacks), "assinatura HMAC inválida"
    assert srv.callbacks[0][1] == {"order_id": "pedido-123", "attempt": 1, "event": "progress",
                                   "stage": "mesh", "progress": 0.3, "message": "Gerando o modelo 3D"}
    assert not m.post_callback(srv.url + "/x", {"event": "progress"}, "segredo-errado"), "401 não deve ser aceito"

    m.put_file(job["uploads"]["ps1"]["glb"], b"glTF", "model/gltf-binary")
    ctype, body = srv.puts["/outputs/pedido-123/a1/ps1/model.glb?sig=1"]
    assert ctype == "model/gltf-binary" and body == b"glTF"
    print("ok  callbacks assinados, retry com backoff, progresso monotônico e PUT")


def test_download_input(srv):
    buf = io.BytesIO()
    Image.new("RGB", (600, 900), (200, 100, 50)).save(buf, format="JPEG")
    srv.files["/foto.jpg"] = buf.getvalue()
    srv.files["/lixo.jpg"] = b"isto nao e imagem"
    srv.files["/mini.png"] = (lambda b: (Image.new("RGB", (64, 64)).save(b, format="PNG"), b.getvalue())[1])(io.BytesIO())
    png = m.download_input(srv.url + "/foto.jpg")
    assert Image.open(io.BytesIO(png)).size == (600, 900)
    for path in ("/lixo.jpg", "/mini.png", "/nao-existe.jpg"):
        try:
            m.download_input(srv.url + path)
        except m.PipelineFailure as e:
            assert e.reason == "invalid_input"
            continue
        raise AssertionError(f"deveria falhar: {path}")
    print("ok  download e validação da foto")


def test_orchestrator(srv):
    """run_pipeline com os estágios de IA simulados: callbacks na ordem certa, PUTs e 'completed'."""
    poses = ["battle", "victory"]

    def fake_execute(image_png, styles, pose_list, seed, progress):
        progress("moderation", 0.03, "x")
        progress("render", 0.9, "y", styles[0])
        return {s: {"glb": b"glb-" + s.encode(), "poses": {p: b"png-" + p.encode() for p in pose_list},
                    "report": {"rig": "heat"}} for s in styles}, {"mesh": 1.0}

    raw = m.orchestrate
    original = m.execute
    try:
        m.execute = fake_execute
        srv.callbacks.clear()
        job = make_job(srv.url, styles=("ps1", "xbox360"), poses=poses)
        job["input_image_url"] = srv.url + "/foto.jpg"
        res = raw(job)
        assert res["ok"], res
        events = [c[1]["event"] for c in srv.callbacks]
        assert events[-1] == "completed" and events.count("completed") == 1, events
        done = srv.callbacks[-1][1]
        assert done["outputs"] == {"ps1": {"glb": True, "poses": poses}, "xbox360": {"glb": True, "poses": poses}}
        assert srv.puts["/outputs/pedido-123/a1/xbox360/poses/victory.png?sig=1"] == ("image/png", b"png-victory")

        # moderação reprovada -> failed/moderation
        def nsfw(*a, **k):
            raise m.PipelineFailure("moderation", "reprovada")
        m.execute = nsfw
        srv.callbacks.clear()
        res = raw(job)
        assert not res["ok"] and srv.callbacks[-1][1]["event"] == "failed"
        assert srv.callbacks[-1][1]["reason"] == "moderation"

        # erro inesperado -> failed/internal
        def boom(*a, **k):
            raise ValueError("GPU pegou fogo")
        m.execute = boom
        srv.callbacks.clear()
        res = raw(job)
        assert srv.callbacks[-1][1]["reason"] == "internal" and "GPU pegou fogo" in srv.callbacks[-1][1]["error"]
    finally:
        m.execute = original
    print("ok  orquestrador (completed, moderation, internal)")


def test_openpose_image():
    img = m.a_pose_openpose_image()
    assert img.size == m.CANVAS
    out = os.environ.get("SAVE_OPENPOSE")
    if out:
        img.save(out)
    print("ok  esqueleto OpenPose em A-Pose")


def test_parse_spec():
    ok = m.parse_spec('Sure! ```json\n{"body": "Female", "hair_style": "long hair", "bangs": "true", '
                      '"hair_color": "jet black", "headwear": "knit beanie", "headwear_color": "dark red", '
                      '"top": "long-sleeve shirt", "top_color": "black", "bottom": "jeans pants", '
                      '"bottom_color": "light blue", "shoes_color": "white", "glasses": false}\n```')
    assert ok["body"] == "female" and ok["hair_style"] == "long" and ok["bangs"] is True
    assert ok["headwear"] == "beanie" and ok["headwear_color"] == "dark red" and ok["hair_color"] == "black"
    assert ok["top"] == "longsleeve" and ok["bottom"] == "pants" and ok["bottom_color"] == "light blue"
    assert ok["glasses"] is False
    # lixo e valores fora da lista viram o padrão, sem exceção
    assert m.parse_spec("") == m.parse_spec("não sei") and m.parse_spec("")["body"] == m.SPEC_DEFAULTS["body"]
    bad = m.parse_spec('{"body": "robot", "top": "armor", "top_color": "chartreuse"}')
    assert bad["body"] == "male" and bad["top"] == "tshirt" and bad["top_color"] == "white"
    # JSON quebrado: recupera chave a chave
    broken = m.parse_spec('{"body": "female", "hair_style": "bob", "top_color": "red",')
    assert broken["body"] == "female" and broken["hair_style"] == "bob" and broken["top_color"] == "red"
    spec = m.build_spec(ok, (0.8, 0.6, 0.5))
    assert spec["skin"] == [0.8, 0.6, 0.5] and spec["headwear"]["type"] == "beanie"
    assert spec["top"]["color"] == list(m.PALETTE["black"])
    assert m.build_spec(ok, None)["skin"]  # sem rosto: pele padrão
    print("ok  ficha do VLM (parse_spec / build_spec)")


if __name__ == "__main__":
    srv = Server()
    test_job_validation()
    test_submit_endpoint()
    test_callbacks_and_uploads(srv)
    test_download_input(srv)
    test_orchestrator(srv)
    test_openpose_image()
    test_parse_spec()
    print("todos os testes passaram")
