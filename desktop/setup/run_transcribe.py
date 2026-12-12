"""Transcribe a local recording with the separately installed official models."""
import argparse
import os
from pathlib import Path
import json
import torch
from transformers import AutoModel

ROOT = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument("audio")
parser.add_argument("output")
parser.add_argument("--melody-only", action="store_true")
args = parser.parse_args()
torch.set_num_threads(4)
model = AutoModel.from_pretrained(
    str(os.getenv("TILE_SHEET_DIR") or ROOT / "models/sheet"),
    base_model_path=str(os.getenv("TILE_MERT_DIR") or ROOT / "models/mert"),
    trust_remote_code=True, local_files_only=True,
).eval().to("cuda")
print("TRANSCRIBING_AUDIO", flush=True)
result = model.transcribe(args.audio, output_dir=args.output, dtype="bf16",
                          preset="default", melody_only=args.melody_only,
                          progress=lambda event: print(json.dumps(event), flush=True))
if not result.get("abc") or result.get("abc_error"):
    raise RuntimeError(f"转谱未产生有效乐谱：{result.get('abc_error')}")
Path(args.output, "transcription_status.json").write_text(
    json.dumps({"warnings": result.get("warnings", []), "melody_only": args.melody_only},
               ensure_ascii=False, indent=2), encoding="utf-8")
print("TRANSCRIPTION_COMPLETE", flush=True)
