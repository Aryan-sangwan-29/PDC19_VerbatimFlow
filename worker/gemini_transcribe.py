import sys
import time
import os
import json
import base64
import urllib.request
import urllib.error
import re
import ssl
import subprocess


def fmt_ts(sec):
    sec = max(0.0, float(sec or 0.0))
    h = int(sec // 3600)
    m = int((sec % 3600) // 60)
    s = int(sec % 60)
    ms = int(round((sec - int(sec)) * 1000))
    if ms == 1000:
        s += 1
        ms = 0
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def clean_text(t):
    t = re.sub(r"\s+", " ", str(t or "")).strip()
    t = re.sub(r"\s+([,.;:!?])", r"\1", t)
    return t


def build_ssl_context():
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


def run_whisper_fallback(audio_path, reason):
    if os.environ.get("DISABLE_WHISPER_FALLBACK", "").strip() in {"1", "true", "yes"}:
        sys.stderr.write(f"[gemini] Whisper fallback disabled ({reason})\n")
        sys.exit(1)
    sys.stderr.write(f"[gemini] Falling back to local whisper ({reason})\n")
    script_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "transcribe.py")
    model_name = os.environ.get("WHISPER_MODEL", "medium")
    env = dict(os.environ)
    env.setdefault("VAD_FILTER", "0")
    proc = subprocess.run(
        ["python3", "-u", script_path, audio_path, model_name],
        env=env,
        text=True,
        capture_output=True,
    )
    if proc.stderr:
        sys.stderr.write(proc.stderr)
    if proc.stdout:
        sys.stdout.write(proc.stdout)
        sys.stdout.flush()
    sys.exit(proc.returncode if proc.returncode == 0 or proc.stdout.strip() else 0)


def main():
    if len(sys.argv) < 2:
        sys.stderr.write("Missing audio path\n")
        sys.exit(1)

    audio_path = sys.argv[1]
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key or api_key in {"YOUR_KEY", "AIzaSy...", "PASTE_REAL_KEY_HERE"}:
        run_whisper_fallback(audio_path, "missing or placeholder GEMINI_API_KEY")

    model_name = os.environ.get("GEMINI_AUDIO_MODEL", "gemini-3.5-flash-lite")
    try:
        with open(audio_path, "rb") as f:
            b64_audio = base64.b64encode(f.read()).decode("ascii")
    except Exception as e:
        run_whisper_fallback(audio_path, f"audio read error: {e}")

    prompt = (
        "You are a strict verbatim ASR engine. Transcribe EVERY spoken word in this audio "
        "with exact timestamps and exact punctuation. "
        "RULES: "
        "1) Never drop small words (have, has, had, is, are, was, were, to, of, in, and, we). "
        "2) Never merge distant sentences into one block; split each clause/sentence cleanly. "
        "3) Preserve exact proper nouns (Newton School of Technology, Rishihood University, alumni, alma mater). "
        "4) Keep English words in English and Hindi words accurate; never repeat/loop phrases. "
        "5) Return ONLY a JSON array: [{\"start\": 0.0, \"end\": 8.0, \"text\": \"...\"}]"
    )

    body = {
        "contents": [{
            "parts": [
                {"inline_data": {"mime_type": "audio/wav", "data": b64_audio}},
                {"text": prompt},
            ]
        }],
        "generationConfig": {
            "temperature": 0,
            "response_mime_type": "application/json",
        },
    }

    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    ctx = build_ssl_context()
    max_retries = int(os.environ.get("GEMINI_MAX_RETRIES", "4"))
    data = None
    last_reason = "unknown error"

    for attempt in range(max_retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=180, context=ctx) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", "replace")
            sys.stderr.write(f"[gemini] HTTP {e.code} {e.reason}: {err_body}\n")
            last_reason = f"HTTP {e.code}"
            if e.code in (429, 500, 502, 503, 504) and attempt < max_retries:
                delay = min(20.0, (2 ** attempt) * 2.0) + (attempt * 0.5)
                sys.stderr.write(f"[gemini] Retrying in {delay:.1f}s (attempt {attempt + 1}/{max_retries})...\n")
                time.sleep(delay)
                continue
            run_whisper_fallback(audio_path, last_reason)
        except Exception as e:
            sys.stderr.write(f"[gemini] Request error: {e}\n")
            last_reason = str(e)
            if attempt < max_retries:
                delay = min(20.0, (2 ** attempt) * 2.0)
                sys.stderr.write(f"[gemini] Retrying in {delay:.1f}s (attempt {attempt + 1}/{max_retries})...\n")
                time.sleep(delay)
                continue
            run_whisper_fallback(audio_path, last_reason)

    try:
        raw = data["candidates"][0]["content"]["parts"][0]["text"].strip()
        raw = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.S)
        items = json.loads(raw)
        if not isinstance(items, list):
            raise ValueError("Gemini output is not a JSON list")
    except Exception as e:
        run_whisper_fallback(audio_path, f"parse error: {e}")

    idx = 0
    prev = ""
    prev_end = 0.0
    for seg in items:
        if not isinstance(seg, dict):
            continue
        st = max(prev_end, float(seg.get("start", prev_end) or prev_end))
        en = max(st, float(seg.get("end", st + 2.0) or (st + 2.0)))
        txt = clean_text(seg.get("text", ""))
        if not txt or txt.lower() == prev.lower():
            continue
        prev = txt
        prev_end = en
        idx += 1
        out = {
            "index": idx,
            "start": round(st, 2),
            "end": round(en, 2),
            "startSrt": fmt_ts(st),
            "endSrt": fmt_ts(en),
            "text": txt,
        }
        print(json.dumps(out, ensure_ascii=False), flush=True)

    if idx == 0:
        run_whisper_fallback(audio_path, "empty Gemini segments")


if __name__ == "__main__":
    main()
