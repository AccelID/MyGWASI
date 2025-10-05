/**
 * @file The main entry point for the React application.
 *
 * This script is responsible for initializing the React application by
 * targeting the root DOM element and rendering the main `App` component
 * into it. It also imports the global stylesheet (`index.css`) to ensure
 * styles are applied application-wide. The application is wrapped in
 * `React.StrictMode` to enable helpful warnings and checks during
 * development.
 */

import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.tsx";
import "./index.css";

// Initializes the root of the React application and renders the App component.
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);