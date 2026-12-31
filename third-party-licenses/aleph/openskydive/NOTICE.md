# Notice

OpenSkydive is an independent open-source project. It is not affiliated with, endorsed by or
connected to OpenAI. "Skydive", "ChatGPT" and "Codex" are trademarks of their respective owners.
The name is used only to describe the interaction style this project explores; the code, design
and assets here are original.

The macOS executor drives the computer-use runtime that ships inside the ChatGPT desktop app
installed on your machine. OpenSkydive starts that runtime in place, with the app's own Node, and
talks to it over MCP; it adds one module of its own (`src/executor/trusted/sky-service.mjs`) that
forwards to the app's service and ends each turn. That runtime and its instructions stay under
OpenAI's terms; this repository does not include, modify or redistribute any part of it.

## Third-party code

The command bar's voice glow is VoiceGlowKit from [Libraries.dev](https://github.com/Jakubantalik/Libraries.dev)
by Jakub Antalik, under the MIT License. Its copy and license are in `app/Sources/VoiceGlowKit/`.

The native helper's SkyLight input route (`native/Sources/OSDNative/Pointer/SkyLight.swift`,
`ChromiumClick.swift`, `native/Sources/OSDNative/ElectronBackground.swift`) is written in Swift
for this project after the technique in [Cua Driver](https://github.com/trycua/cua/tree/main/libs/cua-driver)
(Copyright (c) 2026 Cua AI, Inc., MIT License): the `SLEventPostToPid` post path, the keyboard
authentication message, the per-process application-activated records and the Chromium click
sequence with its off-screen primer.

Relay support (`src/relay/`: the OpenAI Chat Completions to Anthropic Messages conversion, its stream mapping
and provider failover) is written in JavaScript for this project after the request and stream mapping in
[one-api](https://github.com/songquanpeng/one-api) `relay/adaptor/anthropic` (Copyright (c) 2023 JustSong, MIT
License) and the Anthropic transformation and router fallbacks in [LiteLLM](https://github.com/BerriAI/litellm)
(Copyright (c) 2023 Berri AI, MIT License; nothing from its separately licensed `enterprise/` folder). No code
from either project is copied verbatim and neither is a dependency.

## Point shots

Point shots (`src/point/`, docs/point-shots.md) take the idea of pointing at the screen while speaking from
[screen-annotation](https://github.com/xuan0707-lll/screen-annotation) (GPL-3.0): marks numbered in order, each with
the words said around it, kept locally and handed to an AI as one batch. Only the idea is used; no code, text or
image from that project is copied, and it is not a dependency.

The Windows command bar's refractive glass is drawn by [WinUI.Composition.Hlsl and WinUI.LiquidGlass](https://github.com/Millennium-Science-Technology-R-D-Inst/WinUI.Composition.Hlsl)
(Hoshiizumiya and contributors, MIT License), used as NuGet packages. Its look
(`app-win/src/OpenSkydive.Win/CommandBar/LiquidGlassLook.cs`, `GlassLight.cs`) is tuned after the liquid-glass
engine by Bilal Abdullah Gürşen, [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass) (Copyright
(c) 2026 Bilal Abdullah Gürşen, MIT License), whose bezel optics come from [Glisse](https://github.com/0kzh/glisse)
(MIT License): its circular bezel profile, rim light, dispersion band and pointer-leaning light. No code from either
project is copied and neither is a dependency.

## Voice model files

The built-in voice models and Silero VAD are downloaded from the sherpa-onnx GitHub releases. The project's
download CDN serves unmodified copies of the same files as a second source. They stay under their makers'
licences: X-ASR, Qwen3-ASR, SenseVoice (the WSYue-ASR conversion) and Zipformer Apache-2.0, Whisper and
Silero VAD MIT, NVIDIA Parakeet TDT CC-BY-4.0.

## Model makers' marks

Settings > Voice shows each voice model with its maker's mark, only to say where the model comes
from: the Doubao mark (ByteDance / Volcengine) for Doubao streaming ASR, the k2-fsa (Next-gen Kaldi)
mark for the sherpa-onnx models, the OpenAI mark for Whisper, the NVIDIA mark for Parakeet, the
FunAudioLLM (Alibaba Tongyi) mark for SenseVoice, the Qwen mark (Alibaba Cloud) for Qwen3-ASR, and Apple's logo for Apple's built-in dictation. These marks and
names are trademarks of their respective owners; OpenSkydive is not affiliated with or endorsed by
them. The image files are in `app/Resources/Brands/`, taken from each maker's official website or
GitHub organisation, and are not covered by this project's license.

Settings > Model shows the same kind of mark on each relay and custom API card, named from the model it serves (its
id, then the API host, then the card's name; `src/model-brand.js`), and keeps the two-letter tile for a model it
cannot name. A mark there only says which maker's model a card serves. DeepSeek is a trademark of Hangzhou DeepSeek
Artificial Intelligence Co., Ltd.; Gemini is a trademark of Google LLC; Claude is a trademark of Anthropic, PBC; Doubao,
OpenAI and Qwen are trademarks of their owners named above. OpenSkydive is not affiliated with, sponsored by or endorsed
by any of them, and the marks are not covered by this project's license. The files are in `app/Resources/Brands/` and
ship with the app; nothing is loaded at run time:

| Mark | Owner | Source |
|---|---|---|
| DeepSeek (`deepseek.png`) | Hangzhou DeepSeek Artificial Intelligence Co., Ltd. | `https://fe-static.deepseek.com/chat/favicon.svg`, the favicon of [chat.deepseek.com](https://chat.deepseek.com), rendered to 256 px |
| Gemini (`gemini.png`) | Google LLC | `gemini_sparkle_4g_512_lt_*.png` on www.gstatic.com, the icon of [gemini.google.com](https://gemini.google.com), resized to 256 px; [Google brand guidance for APIs](https://about.google/brand-resource-center/guidance/apis/) |
| Claude (`claude.png`) | Anthropic, PBC | `https://claude.com/icon.svg`, the icon of [claude.com](https://claude.com), rendered to 256 px; [trademark guidelines](https://www.anthropic.com/legal/trademark-guidelines) |
| Doubao, OpenAI, Qwen | as above | the same files as Settings > Voice |

## Payment marks

The purchase page shows the WeChat Pay and Alipay marks beside those two ways to pay, only to say which one a row opens.
The files are `app/Resources/Payment/{wechat,alipay}.svg`; the marks are trademarks of Tencent and Ant Group. The card
glyph beside them is our own.

## Agent icons

Settings > Connected Agents shows each agent with its own icon, only to say which agent a card sets up.
The files are in `app/Resources/Brands/` (`<agent id>.png`, 256 px, the transparent margin of macOS app
icons cropped, otherwise unchanged) and ship with the app; nothing is loaded at run time:

| Agent | Owner | Source |
|---|---|---|
| Claude Code | Anthropic | the App Store icon of [Claude by Anthropic](https://apps.apple.com/us/app/id6473753684) (the Claude spark), with the macOS rounded-corner mask the App Store image lacks; Claude and the spark are trademarks of Anthropic, PBC ([trademark guidelines](https://www.anthropic.com/legal/trademark-guidelines)) |
| Codex | OpenAI | the Codex icon in the ChatGPT desktop app (`icon-codex-light.png`); [openai.com/brand](https://openai.com/brand/) |
| DeepSeek Harness | DeepSeek | `apps/desktop/resources/icon-macos.png` in [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) (its `BRAND_GUIDELINES.md`) |
| OpenCode | Anomaly | `opencode-logo-light-square.png` from [opencode.ai/brand](https://opencode.ai/brand) |
| Oh My Pi | can1357 | `site/public/favicon-512x512.png` in [can1357/oh-my-pi](https://github.com/can1357/oh-my-pi) |
| OpenClaw | OpenClaw | the iOS app icon (`apps/ios/.../AppIcon.appiconset/1024.png`) in [openclaw/openclaw](https://github.com/openclaw/openclaw) |
| Hermes Agent | Nous Research | the App Store icon of [Hermes Agent by Nous Research](https://apps.apple.com/us/app/id6807440627) |
| WorkBuddy | Tencent | the WorkBuddy desktop app icon |
| Cindy | XD | the Cindy desktop app icon |
| Orca | Stably AI | the Orca desktop app icon |
| Grok Bot | Anysphere | the Grok Bot desktop app icon |

These names and icons are trademarks of their
respective owners; OpenSkydive is not affiliated with or endorsed by them, and the files are not covered by this
project's license.
