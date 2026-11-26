---
name: quobar
description: "Open and inspect QuoBar, the liquid-glass Google AI quota and real-time Context & Details sidecar panel for Antigravity 2.0 (AG Gemini, AG Claude/GPT, Gemini Web, cache hit rate, compaction alerts, context anatomy, burn rate, and session Skill tracking)."
---

# QuoBar (`quobar`)

QuoBar is a lightweight, zero-intrusion Antigravity 2.0 Aux Pane Sidecar plugin combining:

- **Tri-Chamber Liquid-Glass Quota Monitor**: 5-hour and weekly remaining quotas + reset countdowns for **AG Gemini**, **AG Claude/GPT**, and **Gemini Web** (via optional Chrome extension bridge on `127.0.0.1:47621`).
- **Context & Details Sub-Console**: Direct local Language Server monitoring for current session context usage, highlighted **Cache Hit %**, Token breakdown donut, streaming speed (`tok/s` & TTFT), pulse trend oscilloscope, **compaction & threshold alerts** (`75% / 90%`), **burn-rate turn estimate**, **Context Anatomy** (`System / Tool Defs / Files & Skills / History`), and **triggered Skill tracking**.

## Quick Actions

- Open or toggle the Aux Pane panel directly in chat: `[QuoBar](sidecar://quobar/quobar/)`
- Open plugin settings: `[quobar](customization://quobar)`
- Run unit tests from the plugin repo: `npm test`
- Gemini Web sync troubleshooting: load `QuoBar/extension` as an unpacked Chrome extension and visit `https://gemini.google.com/usage`.
