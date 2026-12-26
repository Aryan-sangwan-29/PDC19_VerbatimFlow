import sys, os, json, wave, traceback
import numpy as np
from faster_whisper import WhisperModel

def fmt_ts(sec):
    sec = max(0.0, float(sec or 0.0))
    h = int(sec // 3600)
    m = int((sec % 3600) // 60)
    s = int(sec % 60)
    ms = int((sec - int(sec)) * 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"

def load_wav_float32(wav_path):
    with wave.open(wav_path, "rb") as wf:
        frames = wf.readframes(wf.getnframes())
    return np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0

def load_model(model_size):
    device = os.environ.get("WHISPER_DEVICE", "cpu")
    compute_type = os.environ.get("WHISPER_COMPUTE", "int8")
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

    order = [model_size]
    for fallback in ("large-v3-turbo", "medium", "small", "base"):
        if fallback not in order:
            order.append(fallback)

    for cand in order:
        local_dir = os.path.join(root, "models", cand)
        if os.path.isfile(os.path.join(local_dir, "model.bin")):
            sys.stderr.write(f"[whisper] Loading local model: {cand}\n")
            return WhisperModel(local_dir, device=device, compute_type=compute_type)

    return WhisperModel(model_size, device=device, compute_type=compute_type, local_files_only=True)

def main():
    if len(sys.argv) < 2:
        sys.stderr.write("Missing audio path\n")
        sys.exit(1)

    audio_path = sys.argv[1]
    model_size = sys.argv[2] if len(sys.argv) > 2 else os.environ.get("WHISPER_MODEL", "medium")
    vad_enabled = os.environ.get("VAD_FILTER", "0") == "1"
    lang = os.environ.get("WHISPER_LANG") or None
    prompt = os.environ.get(
        "WHISPER_INITIAL_PROMPT",
        "Newton School of Technology, Rishihood University, alumni, alma mater, milestones, legal excellence."
    )

    try:
        model = load_model(model_size)
        audio = load_wav_float32(audio_path)
        segments, _ = model.transcribe(
            audio,
            language=lang,
            task="transcribe",
            beam_size=5,
            temperature=0,
            initial_prompt=prompt,
            condition_on_previous_text=False,
            repetition_penalty=1.2,
            no_repeat_ngram_size=3,
            compression_ratio_threshold=2.2,
            no_speech_threshold=0.4,
            vad_filter=vad_enabled,
        )

        count = 0
        prev_text = ""
        for seg in segments:
            text = " ".join((seg.text or "").split())
            if not text or text.lower() == prev_text.lower():
                continue
            prev_text = text
            count += 1
            print(json.dumps({
                "index": count,
                "start": round(seg.start, 2),
                "end": round(seg.end, 2),
                "startSrt": fmt_ts(seg.start),
                "endSrt": fmt_ts(seg.end),
                "text": text,
            }, ensure_ascii=False), flush=True)

        if count == 0:
            sys.stderr.write("No speech segments detected in audio.\n")
            sys.exit(2)
    except Exception as e:
        sys.stderr.write(f"Transcribe error: {e}\n")
        traceback.print_exc(file=sys.stderr)
        sys.exit(1)

if __name__ == "__main__":
    main()
