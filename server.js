const express = require("express");
const multer = require("multer");
const crypto = require("crypto");
const { execFile, spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

const uploadDir = path.join(__dirname, "uploads");
const dataDir = path.join(__dirname, "data");
fs.mkdirSync(uploadDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });

const USERS_FILE = path.join(dataDir, "users.json");
const HISTORY_FILE = path.join(dataDir, "history.json");

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { return fallback; }
};
const writeJson = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2));

const sessions = new Map(); // token -> { email, name }

const hashPassword = (pass, salt) =>
  crypto.scryptSync(pass, salt, 64).toString("hex");

function getAuthUser(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : (req.query.token || "");
  return sessions.get(token) || null;
}

function requireAuth(req, res, next) {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Please log in first." });
  req.user = user;
  next();
}

const upload = multer({
  dest: uploadDir,
  limits: { fileSize: 1024 * 1024 * 1024 }, // 1 GB cap
});

app.use(express.json({ limit: "10mb" }));
app.use(express.static(path.join(__dirname, "public")));

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      resolve({ stdout, stderr });
    });
  });
}

function getDurationSec(filePath) {
  return run("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1",
    filePath,
  ]).then(({ stdout }) => parseFloat(stdout.trim()) || 0);
}

// ---------- AUTH ROUTES ----------
app.post("/api/auth/register", (req, res) => {
  const name = String(req.body.name || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  if (!name || !email.includes("@") || password.length < 6) {
    return res.status(400).json({ error: "Enter name, valid email, and password (min 6 chars)." });
  }
  const users = readJson(USERS_FILE, {});
  if (users[email]) return res.status(409).json({ error: "Account already exists. Please login." });

  const salt = crypto.randomBytes(16).toString("hex");
  users[email] = { name, email, salt, hash: hashPassword(password, salt), createdAt: new Date().toISOString() };
  writeJson(USERS_FILE, users);

  const token = crypto.randomBytes(24).toString("hex");
  sessions.set(token, { email, name });
  res.json({ token, user: { email, name } });
});

app.post("/api/auth/login", (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const users = readJson(USERS_FILE, {});
  const acct = users[email];
  if (!acct || hashPassword(password, acct.salt) !== acct.hash) {
    return res.status(401).json({ error: "Invalid email or password." });
  }
  const token = crypto.randomBytes(24).toString("hex");
  sessions.set(token, { email: acct.email, name: acct.name });
  res.json({ token, user: { email: acct.email, name: acct.name } });
});

app.post("/api/auth/logout", (req, res) => {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (token) sessions.delete(token);
  res.json({ ok: true });
});

app.get("/api/auth/me", requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// ---------- HISTORY ROUTES ----------
app.get("/api/history", requireAuth, (req, res) => {
  const all = readJson(HISTORY_FILE, {});
  res.json({ items: all[req.user.email] || [] });
});

app.delete("/api/history/:id", requireAuth, (req, res) => {
  const all = readJson(HISTORY_FILE, {});
  all[req.user.email] = (all[req.user.email] || []).filter((x) => x.id !== req.params.id);
  writeJson(HISTORY_FILE, all);
  res.json({ ok: true });
});

// ---------- POLISH (GRAMMATICAL) ----------
app.post("/api/polish", requireAuth, (req, res) => {
  const text = String(req.body.text || "");
  if (!text.trim()) return res.status(400).json({ error: "Transcript is empty." });

  const py = spawn("python3", ["-u", path.join(__dirname, "worker", "transcribe.py"), wavPath, process.env.WHISPER_MODEL || "base"], { env: { ...process.env, PYTHONUNBUFFERED: "1" } });
  let out = "";
  let errOut = "";
  py.stdout.on("data", (d) => (out += d.toString()));
  py.stderr.on("data", (d) => (errOut += d.toString()));
  py.on("close", (code) => {
    if (code !== 0) return res.status(500).json({ error: errOut || "Polish failed." });
    try {
      res.json(JSON.parse(out));
    } catch {
      res.status(500).json({ error: "Invalid output from polish worker." });
    }
  });
  py.stdin.write(text);
  py.stdin.end();
});

// ---------- LIVE STREAMING TRANSCRIBE (SSE) ----------
app.post("/api/transcribe-stream", requireAuth, upload.single("video"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No video uploaded." });

  const videoPath = req.file.path;
  const wavPath = `${videoPath}.wav`;
  const mode = req.body.mode === "grammatical" ? "grammatical" : "normal";
  const fileName = req.file.originalname || "video.mp4";

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");

  const send = (event, data) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const duration = await getDurationSec(videoPath);
    if (duration > 1800) {
      send("error", { message: "Blocked: video must be 30 minutes (1800s) or shorter." });
      return res.end();
    }

    send("status", { stage: "extracting", message: "Extracting 16kHz mono audio...", durationSec: Math.round(duration) });

    await run("ffmpeg", [
      "-y", "-i", videoPath,
      "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le",
      wavPath,
    ]);

    send("status", { stage: "transcribing", message: "Live transcribing (Hindi + English)..." });

    const segments = [];
    const py = (() => {
      const useGemini = process.env.TRANSCRIBE_ENGINE === "gemini" && Boolean((process.env.GEMINI_API_KEY || "").trim());
      const scriptName = useGemini ? "gemini_transcribe.py" : "transcribe.py";
      const args = useGemini ? [path.join(__dirname, "worker", scriptName), wavPath] : [path.join(__dirname, "worker", scriptName), wavPath, process.env.WHISPER_MODEL || "medium"];
      return spawn("python3", ["-u", ...args], { env: { ...process.env, VAD_FILTER: process.env.VAD_FILTER || "0" } });
    })();

    let buffer = "";
    py.stdout.on("data", (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const seg = JSON.parse(line);
          segments.push(seg);
          send("segment", seg);
        } catch {}
      }
    });

    let stderrText = "";
    py.stderr.on("data", (d) => { const msg = d.toString(); stderrText += msg; console.error("[whisper]", msg.trim()); });

    py.on("close", (code) => {
      fs.unlink(videoPath, () => {});
      fs.unlink(wavPath, () => {});
      if (code !== 0 || segments.length === 0) {
        send("error", { message: (stderrText || "Transcription returned 0 segments.").trim() });
        return res.end();
      }
      const rawText = segments.map((s) => s.text).join("\n");
      const entry = {
        id: "tr_" + Date.now(),
        fileName,
        mode,
        durationSec: Math.round(duration),
        createdAt: new Date().toISOString(),
        segments,
        rawText,
      };
      const all = readJson(HISTORY_FILE, {});
      all[req.user.email] = [entry, ...(all[req.user.email] || [])].slice(0, 30);
      writeJson(HISTORY_FILE, all);

      send("done", entry);
      res.end();
      fs.unlink(videoPath, () => {});
      fs.unlink(wavPath, () => {});
    });
  } catch (err) {
    send("error", { message: err.message || "Transcription failed." });
    res.end();
    fs.unlink(videoPath, () => {});
    fs.unlink(wavPath, () => {});
  }
});

app.listen(PORT, () => {
  console.log(`PDC19_VerbatimFlow running on http://localhost:${PORT}`);
});
