import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { AuthProvider } from "./auth/AuthContext.jsx";
import { PublicBookingPage } from "./calendar/PublicBookingPage.jsx";
import "./styles.css";

const isPublicBookingPage = window.location.pathname.replace(/\/+$/, "") === "/book";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {isPublicBookingPage ? (
      <PublicBookingPage />
    ) : (
      <AuthProvider>
        <App />
      </AuthProvider>
    )}
  </React.StrictMode>,
);
