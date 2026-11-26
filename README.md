# QuoBar

Antigravity 2.0 右侧辅助栏（`SIDECAR_UI_ENTRYPOINT_AUX_PANE`）实时 Google AI 额度监控插件，采用 `QuoDex` 三联液态玻璃蓄液仓材质与真实流体物理引擎，同时显示：

- **Gemini Web** (`gemini.google.com/usage`)
- **AG Gemini**（本地 Language Server `gemini-5h` / `gemini-weekly`）
- **AG Claude/GPT**（本地 Language Server `3p-5h` / `3p-weekly`）

## 运行测试

```bash
npm test
```

## 连接 Gemini 网页端额度

1. 打开 Chrome `chrome://extensions`，开启「开发者模式」。
2. 点击「加载已解压的扩展程序」，选择本仓库下的 `extension/` 目录。
3. 在浏览器打开 `https://gemini.google.com/usage`，页面可见时扩展会自动将当前额度推送至本机 `127.0.0.1:47621`。
