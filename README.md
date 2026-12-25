
<div align="center">

<img src="assets/icons/icon128.png" alt="AquaFlow logo" width="96">

# AquaFlow

### A calm, fluid way to save media you're allowed to download

![Manifest V3](https://img.shields.io/badge/Manifest-V3-111111)
![JavaScript](https://img.shields.io/badge/JavaScript-ES6+-555555)
![No tracking](https://img.shields.io/badge/Tracking-None-888888)
![Version](https://img.shields.io/badge/Version-1.0.0-222222)

**Video · Audio · Images** — in one minimal Chrome extension with a water-inspired glass UI.

</div>

---

## ✨ Features

| | |
|---|---|
| 🎬 **Video** | MP4 and WebM, with quality options when the site provides them |
| 🎵 **Audio** | MP3, WAV, OGG, M4A and more |
| 🖼️ **Images** | Previews, multi-select and bulk download |
| 📥 **Download manager** | Live progress, cancel, retry and history |
| 🌗 **Themes** | Light, dark and system |
| 🔒 **Private** | No accounts, ads, analytics or servers |

## 📸 Screenshots

<p align="center">
  <img src="store/screenshot-1.png" width="49%" alt="Video detection">
  <img src="store/screenshot-2.png" width="49%" alt="Image selection">
  <img src="store/screenshot-3.png" width="49%" alt="Download manager">
  <img src="store/screenshot-4.png" width="49%" alt="Dark theme">
</p>

## 🚀 Installation

1. Click **Code → Download ZIP** and extract it.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the folder that contains `manifest.json`.
5. Pin **AquaFlow** to your toolbar.

## 💧 How to use

1. Open a page with media you have permission to save.
2. Click the AquaFlow icon and press **Detect Media**.
3. Pick **Video**, **Audio** or **Images**, then download.

You can also paste a direct file link or a page link into the box.

## 🛠️ Built with

HTML5 · CSS3 · JavaScript (ES6+) · Chrome Extension APIs. No build step and no dependencies.

```
├── manifest.json
├── popup/        interface
├── options/      settings
├── background/   downloads and history
├── content/      media detection
├── shared/       common code and theme
└── assets/       icons
```

## 🔐 Permissions

| Permission | Why |
|---|---|
| `activeTab`, `scripting` | Scan the current tab when you press Detect |
| `downloads` | Save files and show progress |
| `storage` | Keep settings and history on your device |
| Site access *(optional)* | Read a page link you paste |
| `notifications` *(optional)* | Tell you when a download ends |

## ⚖️ Responsible use

Download only content you own or have permission to save. AquaFlow **does not** bypass DRM, paywalls or logins, does not support streaming players, and is blocked on YouTube, Netflix, Spotify and similar services.

---

<div align="center">

Made with 💧 by [Nafees](https://github.com/NafeesurRehman)

</div>
