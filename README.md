# agy-QuoBar

Liquid-glass Google AI quota sidecar for **Antigravity 2.0** (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`).

Monitors 5-hour and weekly remaining quotas across:
- **AG Gemini** (`gemini-5h` / `gemini-weekly` via local Language Server)
- **AG Claude/GPT** (`3p-5h` / `3p-weekly` via local Language Server)
- **Gemini Web** (`gemini.google.com` via local Chrome extension bridge)

## Install

```bash
git clone https://github.com/bandit0x/agy-QuoBar.git ~/.gemini/config/plugins/quobar
```

Open **QuoBar** from the `+` menu in Antigravity 2.0's right auxiliary pane.

## Gemini Web Sync (Optional)

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `extension/`.
3. Open `gemini.google.com` → **Settings → Usage limits**; the extension pushes readings locally to `127.0.0.1:47621`.

## Test

```bash
npm test
```

## Credits

Liquid-glass twin-chamber optics and 3-DOF fluid physics ported from [bandit0x/QuoDex](https://github.com/bandit0x/QuoDex).

## License

[MIT](LICENSE)
