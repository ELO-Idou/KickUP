<div align="center">

<img src="docs/art/kick-crimson.gif" width="180" alt="KICK in the Crimson look, a glowing crimson particle orb with pixel-matrix eyes">

<h1>Kick</h1>

<p><strong>Talk to your computer with Kick.</strong></p>

<p>It sees your screen, points, draws, clicks and calls tools, all grounded in your second brain.</p>

<p>
<img alt="Platforms" src="https://img.shields.io/badge/Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-desktop-1f883d?style=flat-square">
<img alt="Models" src="https://img.shields.io/badge/Gemini%20%C2%B7%20Claude%20%C2%B7%20ChatGPT%20%C2%B7%20local-models-d97757?style=flat-square">
<img alt="License" src="https://img.shields.io/badge/license-AGPL--3.0-0969da?style=flat-square">
</p>

<p><a href="https://github.com/ELO-Idou/KickUP">GitHub</a> · <a href="#install">Install</a> · <a href="#how-it-works">How it works</a> · <a href="#second-brain">Second brain</a> · <a href="#models">Models</a> · <a href="#safety">Safety</a></p>

</div>

## Install

Windows (PowerShell):

```powershell
curl.exe -fsSL https://raw.githubusercontent.com/ELO-Idou/KickUP/main/get.ps1 | powershell -NoProfile -ExecutionPolicy Bypass -Command -
```

macOS and Linux (beta):

```bash
curl -fsSL https://raw.githubusercontent.com/ELO-Idou/KickUP/main/get.sh | bash
```

Build from source instead:

```bash
git clone https://github.com/ELO-Idou/KickUP.git
cd KickUP/showcase/tauri
(cd sidecar && npm ci && npm test)
./build.sh
```

- On Windows, run the build steps in **Git Bash** (Git for Windows).
- Needs Rust, Node.js 22+, [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

## How it works

1. Hold `Ctrl + Alt` (`⌃ + ⌥` on macOS) and talk — or say “Hey Kick” when the wake word is on
2. Kick reads your notes
3. It answers out loud
4. It points, draws or clicks

## Second brain

Your notes folder is the memory.

```
your-notes/
├── AGENTS.md
├── _context/
│   └── index.md
├── _raw/
├── _research/
├── projects/
│   └── index.md
└── .agents/
```

```md
# AGENTS.md

- Read _context first
- Cite _raw, never edit it
- Put outputs in _research
```

- Every chat starts with your `AGENTS.md` rules (or `CLAUDE.md` when there is no `AGENTS.md`)
- `_raw/` is read-only evidence; Kick reads and cites it, but never writes, moves or deletes it

## Shortcuts

| Action | Windows | macOS |
| --- | --- | --- |
| Talk | `Ctrl + Alt` | `⌃ + ⌥` |
| Type a question | `Ctrl + Shift` | `⌥ + ⌘` |
| Show / hide Kick | `Ctrl + Shift + S` | `⌃ + ⌥ + S` |
| Ask about an area | `Ctrl + Shift + A` | `⌃ + ⌥ + A` |
| Show the list | `Ctrl + Shift + L` | `⌃ + ⌥ + L` |
| Circle something | Hold `Ctrl + Alt` and circle | Hold `⌃ + ⌘` and circle |

- Change the shortcuts under **Keys** in the panel.
- On Linux/X11, Kick uses `Ctrl + Alt` to talk, `Ctrl + Shift` to type, and `Ctrl + Alt + S/L` for show/hide and the list. On Wayland, bind the `kick --talk`, `--summon`, `--ask`, `--list` and `--panel` commands in your desktop’s keyboard settings.

## Models

- **Gemini** — API key (free tier available from [AI Studio](https://aistudio.google.com/apikey))
- **Claude** — Claude Pro/Max subscription or Anthropic API key
- **ChatGPT** — ChatGPT plan sign-in or OpenAI API key
- **Other providers** — xAI, Kimi, Z.AI (GLM), MiniMax, Xiaomi, DeepSeek, Sakana, OpenCode, OpenRouter and Hugging Face
- **Local models** — Ollama, LM Studio, and custom OpenAI-compatible servers such as Strata (also llama.cpp, vLLM, oMLX and similar)
- **Local voice** — Lemonade Server with OpenMOSS-TTS for cloned speech, or VoiceStudio (OmniVoice and other engines); speech-to-text on Windows and Linux uses NVIDIA Parakeet TDT 0.6B v3 on your PC (Apple’s on-device speech on macOS)

Local models need vision, tool calls and a **32k+ context** window; **Lite mode** helps with smaller models. Local voice needs no API key and stays on your computer.

## Safety

Risky actions start off. Defaults in `settings.json` (or the panel):

```json
{
  "allowActions": false,
  "skipAllow": false
}
```

- `allowActions` — file edits, commands and app control. Off until you enable **Allow file edits and commands**.
- `skipAllow` — skip **Allow** prompts for risky steps. Off so risky steps ask first.
- Fixed safeguards (not settings): second-brain `_raw/` evidence is never written, moved or deleted, and Kick collects no telemetry or analytics.
- Data leaves your computer only to the services you choose ([PRIVACY.md](PRIVACY.md)).

## Settings

- Starters to copy into `~/Kick/Data/settings.json` — keys are kept in the OS secret store (macOS Keychain, Windows DPAPI, Linux keyring): [Classic](docs/settings.classic.example.json), [Live](docs/settings.live.example.json)

---

## Credits

- Based on [Roamies](https://github.com/KenKaiii/Roamies) by Ken Kai
- Previously modified as Jarvis by Eric Tech: second brain, updater off
- Agent: Ken Kai's [gg-framework](https://github.com/KenKaiii/gg-framework)
- License: [AGPL-3.0](LICENSE). Share source if you ship changes
- Other licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

<sub>Original art by Ken Kai; additional art by KickUP contributors. Not affiliated with Marvel, Disney or Valve. [Takedown request](https://github.com/ELO-Idou/KickUP/issues)</sub>

<p align="center"><sub><a href="https://github.com/ELO-Idou/KickUP">KickUP</a></sub></p>
