/**
 * @file The main entry point for the MyGWASI React application.
 *
 * This script is responsible for initializing the React DOM, setting up the
 * application's routing context, and rendering the root `App` component into
 * the main HTML document. It also imports the global stylesheet to ensure
 * styles are applied application-wide.
 */

// Import React and ReactDOM for bootstrapping the application.
import React from "react";
import ReactDOM from "react-dom/client";
// Import the BrowserRouter to enable client-side routing and URL state management.
import { BrowserRouter } from "react-router-dom";

// Import the root application component.
import App from "./App.tsx";
// Import the main stylesheet which includes Tailwind CSS.
import "./index.css";

// Target the root DOM element where the React application will be mounted.
const rootElement = document.getElementById("root");

// Ensure the root element exists before attempting to render the application.
if (!rootElement) {
  throw new Error(
    "Fatal Error: The root element with ID 'root' was not found in the DOM."
  );
}

// Create the React root and render the application.
ReactDOM.createRoot(rootElement).render(
  // React.StrictMode enables additional checks and warnings for its descendants,
  // helping to identify potential problems during development.
  <React.StrictMode>
    {/*
      BrowserRouter provides the routing context for the entire application,
      enabling features like URL state management with useSearchParams.
    */}
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);