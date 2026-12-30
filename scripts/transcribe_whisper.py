"""Local word-level transcription via faster-whisper inside the project .venv."""

import json
import sys
import av
from faster_whisper import WhisperModel

# Compatibility shim for newer PyAV versions that dropped the `metadata_errors` kwarg
_orig_av_open = av.open


def _compat_av_open(*args, **kwargs):
    kwargs.pop("metadata_errors", None)
    return _orig_av_open(*args, **kwargs)


av.open = _compat_av_open


def main() -> int:
    if len(sys.argv) < 2:
        sys.stderr.write("Usage: transcribe_whisper.py <audio_path> [model_name]\n")
        return 2

    audio_path = sys.argv[1]
    model_name = sys.argv[2] if len(sys.argv) > 2 else "base"

    model = WhisperModel(model_name, device="auto", compute_type="int8")
    segments, _info = model.transcribe(audio_path, word_timestamps=True)

    words = []
    for segment in segments:
        if segment.words:
            for w in segment.words:
                text = (w.word or "").strip()
                if text:
                    words.append(
                        {
                            "word": text,
                            "startSec": round(float(w.start), 3),
                            "endSec": round(float(w.end), 3),
                        }
                    )
        else:
            text = (segment.text or "").strip()
            if text:
                words.append(
                    {
                        "word": text,
                        "startSec": round(float(segment.start), 3),
                        "endSec": round(float(segment.end), 3),
                    }
                )

    sys.stdout.write(json.dumps({"words": words}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
