# MyGWASI

![MyGWASI Screenshot](./src/assets/image.png)

<p align="center">
  <img alt="GitHub language count" src="https://img.shields.io/github/languages/count/AccelID/MyGWASI?style=for-the-badge">
  <img alt="GitHub top language" src="https://img.shields.io/github/languages/top/AccelID/MyGWASI?style=for-the-badge">
  <img alt="License" src="https://img.shields.io/github/license/AccelID/MyGWASI?style=for-the-badge">
</p>

MyGWASI is a modern, high-performance user interface for `gwasi.com`, built from the ground up to be fast, efficient, and user-friendly. It replaces the original frontend with a fluid, responsive interface powered by React and connects to a custom-built, intelligent Python backend that provides instantaneous search results.

## Core Features

### 🚀 Frontend
- **Modern Tech Stack:** Built with Vite, React, and TypeScript for a fast and type-safe development experience.
- **Polished UI:** Styled with Material-UI and TailwindCSS for a clean, responsive, and modern aesthetic.
- **Fluid Animations:** Smooth, meaningful animations powered by Framer Motion.
- **Infinite Scroll:** Effortlessly browse thousands of results without pagination.
- **Term Highlighting:** Search terms are automatically bolded in titles and snippets for quick identification.
- **Power-User Shortcuts:** Keyboard hotkeys for focusing the search bar (`Alt+Enter`) and toggling sort order (`Alt+S`).
- **Persistent State:** Your last search query is saved in local storage, restoring your session on refresh.
- **Dynamic Search Bar:** A unique, animated search bar that changes shape on focus.

### ⚙️ Backend
- **High-Performance API:** Built with Python and FastAPI, running on a production-grade Gunicorn/Uvicorn server.
- **Instantaneous Search:** An in-memory search engine that parses complex queries (boolean logic, field filters) in microseconds.
- **Always Up-to-Date:** The backend automatically refreshes its data from `gwasi.com` every 30 minutes, merging base and delta files to ensure data is always fresh.
- **Intelligent Snippets:** The API dynamically generates context-aware snippets from post descriptions when a search term isn't in the title.
- **Efficient Caching:** The entire compiled search engine is cached locally to a binary file (`.pkl`), allowing for near-instant server startups.

## Tech Stack

<p align="left">
  <img alt="React" src="https://img.shields.io/badge/React-61DAFB?style=for-the-badge&logo=react&logoColor=black">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white">
  <img alt="Vite" src="https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white">
  <img alt="TailwindCSS" src="https://img.shields.io/badge/Tailwind_CSS-38B2AC?style=for-the-badge&logo=tailwind-css&logoColor=white">
  <img alt="Material UI" src="https://img.shields.io/badge/Material--UI-0081CB?style=for-the-badge&logo=mui&logoColor=white">
  <img alt="Python" src="https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white">
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white">
  <img alt="Bun" src="https://img.shields.io/badge/Bun-000000?style=for-the-badge&logo=bun&logoColor=white">
</p>

## Getting Started

Follow these steps to set up and run the project locally.

### Prerequisites

- [Git](https://git-scm.com/)
- [Python](https://www.python.org/downloads/) (3.8 or newer)
- [Bun](https://bun.sh/)

### Installation

1.  **Clone the repository:**
    ```bash
    git clone https://github.com/AccelID/MyGWASI.git
    cd my-gwasi-app
    ```

2.  **Set up the Backend:**
    - Create and activate a Python virtual environment:
      ```bash
      # On Mac/Linux
      python3 -m venv venv
      source venv/bin/activate

      # On Windows
      python -m venv venv
      .\venv\Scripts\activate
      ```
    - Install Python dependencies:
      ```bash
      pip install -r api/requirements.txt
      ```

3.  **Set up the Frontend:**
    - Install Node.js dependencies:
      ```bash
      bun install
      ```

4.  **Create Environment File (for production build):**
    - Create a file named `.env.production` in the root directory.
    - Add the following line to it:
      ```
      VITE_API_BASE_URL=http://127.0.0.1:8000
      ```

## Usage

You can run the project in two modes:

### Development Mode

This mode enables hot-reloading for both the frontend and backend, allowing for rapid development.

```bash
bun run dev
```
- The frontend will be available at `http://localhost:3000` (or the next available port).
- The backend API will be available at `http://localhost:8000`.

### Production Mode

This mode builds the optimized frontend and runs the production-grade backend server. This is how you would run the application on a server.

```bash
bun start
```
- This command first runs `bun run build`.
- It then starts the Gunicorn/Waitress backend and a `serve` instance for the frontend.
- The production application will be available at `http://localhost:3000`.

## Project Structure

```
MyGWASI/
├── api/                # Contains the Python FastAPI backend
│   ├── main.py
│   ├── requirements.txt
│   └── .gwasi_engine.pkl # The cached search engine (created on first run)
├── dist/               # Production build output for the frontend (created by `bun run build`)
├── public/             # Static assets for the frontend
├── src/                # React/TypeScript source code for the frontend
│   ├── App.tsx
│   ├── main.tsx
│   └── index.css
├── .gitignore          # Specifies files and folders to be ignored by Git
├── index.html          # The main HTML template for the Vite app
├── package.json        # Defines project scripts and dependencies
├── README.md           # This file
└── ...                 # Other configuration files (Vite, Tailwind, etc.)
```

## Deployment

This project is configured for easy deployment on modern hosting platforms.

- **Frontend:** The `dist/` folder is a standard static site, perfect for services like **Vercel** or **Netlify**.
- **Backend:** The Python API is a WSGI application ready to be deployed on services like **Render** or **Fly.io**.

Refer to the final steps of our conversation for a full deployment guide.

## License

This project is licensed under the MIT License. See the `LICENSE` file for details.