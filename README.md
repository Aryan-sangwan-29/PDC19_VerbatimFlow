# VerbatimFlow — Real-Time Audio & Video Transcription Studio

A fast, streaming web transcription app built for audio and video files with live Server-Sent Events (SSE) progress, FFmpeg preprocessing, Google Gemini (`gemini-3.5-flash-lite`) primary transcription, and split Vercel + Render hosting.

- **(Vercel):** `https://pdc-19-verbatim-flow.vercel.app`

## Problem Statement

Converting audio and video recordings into accurate, live transcripts usually forces teams to choose between heavy local AI setups (which hit memory and dependency limits on free cloud tiers) and fragmented web apps that lose progress during processing. In **PDC19_VerbatimFlow**, the transcription workflow also needs to stay reliable across split hosting and API model updates—preventing `404` failures from deprecated Gemini model IDs (`gemini-2.5-flash`) and avoiding crashes when optional Python fallback packages like `numpy` are missing in a Node-only runtime.

## Vercel

The static frontend (`public/`) is hosted on **Vercel** (`pdc-19-verbatim-flow`) for fast page loads and clean API routing without running heavy media jobs on serverless functions.

- **Root Directory:** `./`
- **Application Preset:** `Other`
- **Output Directory:** `public`
- **API Proxy (`vercel.json`):** Rewrites `/api/(.*)` to `https://pdc19-verbatimflow.onrender.com/api/$1`


## Project Structure

```text
PDC19_VerbatimFlow/
├── data/                  # Application data files
├── public/                # Static frontend UI served via Vercel
├── worker/                # Python transcription workers (gemini_transcribe.py, transcribe.py)
├── server.js              # Node.js server and SSE transcription endpoints
├── vercel.json            # Vercel rewrite rules proxying /api/* to Render
├── package.json           # Node.js dependencies and scripts
├── package-lock.json      # Locked Node.js dependency tree
└── README.md              # Project documentation
```

## Key Features

- **Live SSE Streaming**
  - Streams transcription progress and transcript chunks to the browser in real time.
  - Keeps long audio/video jobs responsive without blocking the UI.
- **Media Preprocessing & Routing**
  - Uses FFmpeg on the backend for audio extraction and normalization.
  - Proxies `/api/*` requests from Vercel to Render via `vercel.json` rewrites.
- **Engine Control & Resilience**
  - Primary engine: Google Gemini (`gemini-3.5-flash-lite`) via `TRANSCRIBE_ENGINE=gemini`.
  - Optional Python worker scripts (`worker/`) for environments where Whisper and `numpy` are provisioned.
- **Environment-Safe Secrets**
  - Keeps `GEMINI_API_KEY` out of Git and client code; managed in Render environment variables.


## Tech Stack

- **Frontend:** Static HTML/CSS/JS (`public/`), deployed on Vercel
- **Backend:** Node.js (`server.js`), Server-Sent Events (SSE)
- **Media Processing:** FFmpeg
- **AI & Transcription:** Google Gemini API (`gemini-3.5-flash-lite`), Python 3.14 worker scripts (`worker/`)
- **Deployment:** Vercel (frontend + `/api/*` rewrites), Render (Node + FFmpeg backend)

## Deployment & Persistence

- **Render Web Service:** `Runtime: Node`, `Branch: main`, `Build Command: npm install`, `Start Command: npm start` with `GEMINI_API_KEY` and `TRANSCRIBE_ENGINE=gemini`.
- **Cold Starts:** Render free-tier instances can take ~30–50 seconds on the first request after inactivity.
- **Fallback Note:** Keep `TRANSCRIBE_ENGINE=gemini` on Render free-tier builds unless you provision a Python environment with `numpy` and Whisper weights.