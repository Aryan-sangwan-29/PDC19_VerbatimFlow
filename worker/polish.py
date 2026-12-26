import sys
import json
import re

def polish_line(text: str) -> str:
    t = re.sub(r"\s+", " ", text).strip()
    if not t:
        return ""
    # Light punctuation & capitalization cleanup without altering meaning/words
    t = t[0].upper() + t[1:] if t[0].isascii() else t
    if t[-1] not in ".?!।":
        t += "।" if re.search(r"[\u0900-\u097F]", t) else "."
    return t

def main():
    raw = sys.stdin.read()
    lines = [polish_line(l) for l in raw.splitlines() if l.strip()]
    print(json.dumps({"polished": "\n".join(lines)}, ensure_ascii=False))

if __name__ == "__main__":
    main()
