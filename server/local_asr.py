import argparse
import json
import os
import sys
from pathlib import Path

MODEL = None
MODEL_ERROR = None


def parse_env_line(raw_line: str):
    line = raw_line.strip()
    if not line or line.startswith("#"):
        return None

    if line.startswith("export "):
        line = line[7:].strip()

    if "=" not in line:
        return None

    key, value = line.split("=", 1)
    key = key.strip()
    if not key or not (key[0].isalpha() or key[0] == "_"):
        return None

    cleaned = []
    quote = None
    for char in value.strip():
        if char in ("'", '"'):
            if quote is None:
                quote = char
            elif quote == char:
                quote = None
            cleaned.append(char)
            continue
        if char == "#" and quote is None:
            break
        cleaned.append(char)

    normalized = "".join(cleaned).strip()
    if len(normalized) >= 2 and normalized[0] == normalized[-1] and normalized[0] in ("'", '"'):
        normalized = normalized[1:-1]
    return key, normalized


def load_project_env() -> None:
    project_root = Path(__file__).resolve().parent.parent
    for candidate in (project_root / ".env", project_root / ".env.local"):
        if not candidate.exists():
            continue

        for raw_line in candidate.read_text(encoding="utf-8").splitlines():
            parsed = parse_env_line(raw_line)
            if not parsed:
                continue
            key, value = parsed
            os.environ.setdefault(key, value)


load_project_env()


def normalize_whisper_model_folder_name(model_ref: str) -> str:
    raw = str(model_ref or "").strip().replace("\\", "/")
    leaf = raw.split("/")[-1] if raw else "large-v3-turbo"
    return leaf if leaf.startswith("faster-whisper-") else f"faster-whisper-{leaf}"


def resolve_model_reference():
    configured_model = os.environ.get("WHISPER_MODEL", "large-v3-turbo").strip() or "large-v3-turbo"
    configured_path = os.environ.get("WHISPER_MODEL_PATH", "").strip()

    if configured_path:
        resolved_path = Path(configured_path)
        return {
            "default_model": configured_model,
            "model_ref": str(resolved_path),
            "model_source": "path",
            "model_path_exists": resolved_path.exists(),
            "resolved_model_path": str(resolved_path),
        }

    suggested_path = Path(__file__).resolve().parent.parent / "output" / "models" / normalize_whisper_model_folder_name(configured_model)
    if suggested_path.exists():
        return {
            "default_model": configured_model,
            "model_ref": str(suggested_path),
            "model_source": "path",
            "model_path_exists": True,
            "resolved_model_path": str(suggested_path),
        }

    return {
        "default_model": configured_model,
        "model_ref": configured_model,
        "model_source": "name",
        "model_path_exists": None,
        "resolved_model_path": None,
    }


def emit(payload: dict, code: int = 0) -> None:
    print(json.dumps(payload, ensure_ascii=False), flush=True)
    raise SystemExit(code)


def check_runtime() -> dict:
    model_config = resolve_model_reference()
    model_ref = model_config["model_ref"]
    device = os.environ.get("WHISPER_DEVICE", "auto")
    compute_type = os.environ.get("WHISPER_COMPUTE_TYPE", "auto")
    language = os.environ.get("WHISPER_LANGUAGE", "zh")

    if model_config["model_source"] == "path":
        resolved_path = Path(model_ref)
        if not resolved_path.exists():
            return {
                "ok": False,
                "provider": "faster-whisper",
                "error": f"model path not found: {resolved_path}",
                "default_model": model_config["default_model"],
                "model_source": model_config["model_source"],
                "model_path_exists": False,
                "resolved_model_path": str(resolved_path),
                "device": device,
                "compute_type": compute_type,
                "language": language,
            }

    try:
        from faster_whisper import WhisperModel  # type: ignore
        model = get_model(model_ref, device, compute_type)
        if isinstance(model, dict):
            return {
                **model,
                "default_model": model_config["default_model"],
                "model_source": model_config["model_source"],
                "model_path_exists": model_config["model_path_exists"],
                "resolved_model_path": model_config["resolved_model_path"],
                "device": device,
                "compute_type": compute_type,
                "language": language,
            }

        return {
            "ok": True,
            "provider": "faster-whisper",
            "default_model": model_config["default_model"],
            "model_source": model_config["model_source"],
            "model_path_exists": model_config["model_path_exists"],
            "resolved_model_path": model_config["resolved_model_path"],
            "device": device,
            "compute_type": compute_type,
            "language": language,
            "module": WhisperModel.__module__,
        }
    except Exception as exc:  # pragma: no cover - runtime dependent
        return {
            "ok": False,
            "provider": "faster-whisper",
            "error": str(exc),
            "default_model": model_config["default_model"],
            "model_source": model_config["model_source"],
            "model_path_exists": model_config["model_path_exists"],
            "resolved_model_path": model_config["resolved_model_path"],
            "device": device,
            "compute_type": compute_type,
            "language": language,
        }


def transcribe_audio(audio_path: Path, language: str, hotwords: str = "") -> dict:
    model_config = resolve_model_reference()
    model_name = model_config["model_ref"]
    device = os.environ.get("WHISPER_DEVICE", "auto")
    compute_type = os.environ.get("WHISPER_COMPUTE_TYPE", "auto")

    model = get_model(model_name, device, compute_type)
    if isinstance(model, dict):
        return model

    if not audio_path.exists():
        return {
            "ok": False,
            "error": f"audio file not found: {audio_path}",
            "provider": "faster-whisper",
        }

    try:
      segments, info = model.transcribe(
          str(audio_path),
          language=language if language else None,
          vad_filter=True,
          beam_size=3,
          hotwords=hotwords or None,
      )
      text_parts = [segment.text.strip() for segment in segments if segment.text.strip()]
      text = " ".join(text_parts).strip()
      return {
          "ok": True,
          "provider": "faster-whisper",
          "text": text,
          "language": getattr(info, "language", language),
          "duration": getattr(info, "duration", None),
          "model": model_name,
      }
    except Exception as exc:  # pragma: no cover - runtime dependent
      return {
          "ok": False,
          "error": str(exc),
          "provider": "faster-whisper",
          "model": model_name,
      }


def get_model(model_name: str, device: str, compute_type: str):
    global MODEL, MODEL_ERROR

    try:
        from faster_whisper import WhisperModel  # type: ignore
    except Exception as exc:  # pragma: no cover - runtime dependent
        MODEL_ERROR = f"faster-whisper unavailable: {exc}"
        return {
            "ok": False,
            "error": MODEL_ERROR,
            "provider": "faster-whisper",
        }

    try:
      if MODEL is None:
        MODEL = WhisperModel(model_name, device=device, compute_type=compute_type)
      return MODEL
    except Exception as exc:  # pragma: no cover - runtime dependent
      MODEL_ERROR = str(exc)
      return {
          "ok": False,
          "error": MODEL_ERROR,
          "provider": "faster-whisper",
          "model": model_name,
      }


def run_worker() -> None:
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue

        try:
            payload = json.loads(line)
        except json.JSONDecodeError as exc:
            print(json.dumps({
                "ok": False,
                "error": f"invalid worker json: {exc}",
            }, ensure_ascii=False), flush=True)
            continue

        request_id = payload.get("id")
        action = payload.get("action", "transcribe")

        if action == "health":
            response = check_runtime()
        elif action == "transcribe":
            audio_path = Path(str(payload.get("input", "")).strip())
            response = transcribe_audio(
                audio_path,
                str(payload.get("language", "zh")).strip(),
                str(payload.get("hotwords", "")).strip(),
            )
        else:
            response = {
                "ok": False,
                "error": f"unknown worker action: {action}",
            }

        if request_id is not None:
            response["id"] = request_id

        print(json.dumps(response, ensure_ascii=False), flush=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--health", action="store_true")
    parser.add_argument("--worker", action="store_true")
    parser.add_argument("--input", type=str)
    parser.add_argument("--language", type=str, default="zh")
    parser.add_argument("--hotwords", type=str, default="")
    args = parser.parse_args()

    if args.health:
        emit(check_runtime())

    if args.worker:
        run_worker()
        return

    if not args.input:
        emit({"ok": False, "error": "missing --input"}, 1)

    emit(transcribe_audio(Path(args.input), args.language, args.hotwords))


if __name__ == "__main__":
    main()
