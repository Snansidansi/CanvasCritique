# Canvas Critique

A desktop application for practicing handwritten exercises. It uses AI models like Gemini and OpenRouter to analyze drawings and place feedback markers directly on the canvas.

## What It Is

**Canvas Critique** is a desktop app for practicing handwriting, calligraphy, or other stroke-based exercises on a digital canvas.

The basic idea is simple:  
You draw on the canvas, send your work to an AI model, and receive feedback directly on the page.

The AI can check things like stroke position, proportions, angles, spacing, or other task-specific rules depending on how the lesson is configured.

## Features

* **Drawing Canvas**
  * Supports both fixed **A4 pages** and an **Infinite Canvas**
  * Optional guide overlays (grid lines, baselines, slants, trace templates)
  * Adjustable background and guideline visibility

* **AI Evaluation**
  * Sends drawings to AI models for analysis
  * Returns text feedback and a score
  * Places visual feedback markers directly on the canvas

* **Projects & Lessons**
  * Organize exercises into projects and lessons
  * Each lesson can contain its own tasks and instructions
  * Custom AI settings can be configured per lesson

* **Task Editor**
  * Create tasks with instructions and reference images
  * Add trace templates or example solutions
  * Supports drag & drop and clipboard image pasting

* **Additional Tools**
  * Usage statistics
  * API token/cost tracking
  * Light and dark mode
 
## LLM Model Choice
It is necessary to choose an LLM model with vision capabilities. I found that `Gemini 3 Flash` is fast and good enough for the job at the current date (26.06.2026).

If you choose an LLM model that is too weak, it could happen, for example, that the markers on the canvas are offset.

## Gallery & Interface Placeholders

Below are placeholders for screenshots of the application.

### Main Dashboard
<img width="1202" height="832" alt="image" src="https://github.com/user-attachments/assets/3cc123cb-3042-40fa-9ffe-9783d237fbc0" />

### Practice Canvas
<img width="1202" height="832" alt="image" src="https://github.com/user-attachments/assets/362ac353-cc1b-4a25-8ab7-9f4a47b60930" />

### AI Feedback & Visual Markers
<img width="1279" height="832" alt="image" src="https://github.com/user-attachments/assets/67ecf43d-3100-4b83-a81e-330e28ef2385" />

### Lesson Creator
<img width="1628" height="985" alt="image" src="https://github.com/user-attachments/assets/1a6c39e1-5892-4d00-9342-375fc30fd85c" />

### Task Editor
<img width="1628" height="1508" alt="image" src="https://github.com/user-attachments/assets/506f6d3a-1973-4fa6-829e-debf9ab53efc" />

## How It Works

```mermaid
graph TD
    A[Select Project / Lesson] --> B[Draw on Canvas]
    B --> C[Request AI Review]
    C --> D{AI Analysis}
    D --> E[Generate Feedback + Marker Positions]
    E --> F[Render Markers on Canvas]
```

### 1. Draw

Open a lesson and complete the task by drawing directly on the canvas using a mouse or drawing tablet.

Optional guides or background templates can be enabled depending on the exercise.

### 2. Send for Review

After finishing, click **Check Work**.

The application collects the drawing data together with task instructions, lesson settings, and optional reference images.

This data is then sent to the configured AI API.

### 3. Review Feedback

The AI returns text feedback, a score, and marker positions.

These markers are drawn directly on the canvas.

Each marker contains feedback for a specific part of the drawing (for example incorrect angle, wrong height, bad alignment, etc.).

## Desktop Builds

Canvas Critique uses Electron. The supported release targets are a Linux x64 AppImage and a Windows x64 NSIS installer. Rust and cross-compilation from WSL are not required.

### Prerequisites

- Node.js 22 and npm
- Linux builds: Linux x64, Python 3, and a C/C++ build toolchain for the native SQLite module
- Windows builds: Windows x64 and the native build tools installed by the Node.js native-module toolchain

### Development

Install dependencies and launch Vite with Electron:

```bash
npm ci
npm run dev
```

`npm run dev:web` starts only the renderer in a browser. Native desktop APIs are available only in Electron.

### Package Builds

```bash
npm run package:linux
npm run package:windows
```

`make build-linux` and `make build-windows` provide the same platform-specific builds. Outputs are written to `release/`. Linux packaging produces an x64 `.AppImage`; Windows packaging produces an x64 NSIS setup `.exe`.

For a local type check and frontend production build, run `npm run check`. GitHub Actions builds the two installers on their native operating systems and attaches them together with Electron-Updater metadata to version-tagged releases.

### Install and Update

Make the Linux AppImage executable and run it as the current user:

```bash
chmod +x Canvas-Critique-*.AppImage
./Canvas-Critique-*.AppImage
```

Run the Windows setup executable and follow the installer prompts. In-app update checks remain controlled by the existing setting and confirmation dialog. Updates are downloaded and installed only after confirmation; Linux updates require a writable AppImage installation.

On the first Electron launch, existing Tauri data is copied into Electron's user-data directory. The original Tauri files are retained. Migration validates the SQLite database and referenced media before committing the copied profile; an existing Electron profile is never silently overwritten.

Clean generated frontend and package output with `make clean`; `make clean-all` also removes `node_modules`.

---

> [!NOTE]  
> This project code was co-written using **Antigravity** (AI coding assistant by Google DeepMind) and manually verified and tested.
> So this project was not created to program but to get the product.
