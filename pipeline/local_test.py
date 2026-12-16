"""
local_test.py: roda o estágio Blender (processar.py) localmente, sem GPU e sem Modal.

    python pipeline/local_test.py --blender /caminho/para/blender
    python pipeline/local_test.py --blender blender --input minha_malha.glb --styles ps1 --poses battle,idle

Sem --input, gera um humanoide de teste (blender/make_test_mesh.py) parecido com a saída do Hunyuan3D-2.
Saídas em --out/<estilo>/ (model.glb, poses/*.png, report.json).
"""

import argparse
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ALL_POSES = "battle,victory,game_cover,menu_portrait,idle,sitting,running,waving"


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--blender", default=shutil.which("blender") or "blender", help="executável do Blender 4.2+")
    p.add_argument("--input", help=".glb de entrada (padrão: humanoide de teste gerado)")
    p.add_argument("--styles", default="ps1,ps2,xbox360")
    p.add_argument("--poses", default=ALL_POSES)
    p.add_argument("--out", default="saida_local")
    p.add_argument("--engine", default="cycles", choices=["cycles", "eevee"])
    p.add_argument("--scale", type=float, default=0.5, help="escala da resolução (1.0 = resolução final)")
    args = p.parse_args()

    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    mesh = Path(args.input).resolve() if args.input else out / "test_character.glb"
    if not args.input:
        print(f"gerando malha de teste em {mesh}")
        subprocess.run([args.blender, "--background", "--factory-startup", "--python",
                        str(HERE / "blender" / "make_test_mesh.py"), "--", "--out", str(mesh)],
                       check=True, capture_output=True)

    failed = False
    for style in [s.strip() for s in args.styles.split(",") if s.strip()]:
        t = time.time()
        proc = subprocess.run(
            [args.blender, "--background", "--factory-startup", "--python", str(HERE / "blender" / "processar.py"),
             "--", "--input", str(mesh), "--style", style, "--poses", args.poses, "--out", str(out / style),
             "--engine", args.engine, "--scale", str(args.scale)],
            capture_output=True, text=True,
        )
        report_path = out / style / "report.json"
        report = json.loads(report_path.read_text()) if report_path.exists() else {}
        status = "OK" if proc.returncode == 0 and report.get("ok") else "FALHOU"
        failed |= status != "OK"
        print(f"[{status}] {style}: {report.get('tris')} tris, rig={report.get('rig')}, "
              f"{len(report.get('poses', {}))} poses em {time.time() - t:.1f}s")
        for w in report.get("warnings", []):
            print(f"    aviso: {w}")
        if status != "OK":
            print(report.get("error") or proc.stderr[-2000:] or proc.stdout[-2000:])
    print(f"saídas em {out}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
