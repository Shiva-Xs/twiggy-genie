import "@fontsource-variable/anek-latin/standard.css";
import "@fontsource-variable/anek-telugu/wght.css";
import "@fontsource-variable/anek-devanagari/wght.css";
import "./styles.css";
import type { UIMessage } from "ai";
import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useNavigate } from "react-router";
import { api, ApiError, type Me } from "./api.ts";
import { ChatScreen } from "./chat.tsx";
import { OrdersScreen } from "./orders.tsx";
import { ProfileScreen } from "./profile.tsx";
import { Welcome } from "./welcome.tsx";

type State =
  { status: "loading" } | { status: "out" } | { status: "error"; message: string } | { status: "in"; me: Me; messages: UIMessage[] };

function App() {
  const [state, setState] = useState<State>({ status: "loading" });
  const navigate = useNavigate();
  const load = useCallback(async () => {
    try {
      const me = await api.me();
      const { messages } = await api.chat<UIMessage>();
      setState({ status: "in", me, messages });
    } catch (error) {
      setState(
        error instanceof ApiError && error.status === 401 ? { status: "out" } : { status: "error", message: (error as Error).message },
      );
    }
  }, []);
  useEffect(() => void load(), [load]);

  const leave = async () => {
    await api.logout();
    setState({ status: "out" });
    void navigate("/");
  };
  // The chat screen keeps its own messages, so read them again when coming back to it.
  const signedIn = state.status === "in" ? state : null;

  return (
    <>
      <header className="top">
        <Link to="/" className="wordmark" onClick={() => signedIn && void load()}>
          Twiggy <b>Genie</b>
        </Link>
        <nav>
          {signedIn ? (
            <>
              <NavLink to="/" onClick={() => void load()}>
                Chat
              </NavLink>
              <NavLink to="/orders">Orders</NavLink>
              <NavLink to="/profile">Profile</NavLink>
              <button type="button" className="quiet" onClick={() => void leave()}>
                {signedIn.me.email ? "Log out" : "Leave"}
              </button>
            </>
          ) : (
            state.status === "out" && <NavLink to="/login">Log in</NavLink>
          )}
        </nav>
      </header>
      {state.status === "error" && (
        <main className="page">
          <h1>Twiggy isn’t answering</h1>
          <p>{state.message}</p>
          <button type="button" className="secondary" onClick={() => void load()}>
            Try again
          </button>
        </main>
      )}
      {state.status === "out" && (
        <Welcome
          onSignedIn={async () => {
            await load();
            void navigate("/");
          }}
        />
      )}
      {signedIn && (
        <Routes>
          <Route
            path="/"
            element={<ChatScreen key={signedIn.messages.at(-1)?.id ?? "new"} profile={signedIn.me.profile} saved={signedIn.messages} />}
          />
          <Route path="/orders" element={<OrdersScreen />} />
          <Route
            path="/profile"
            element={
              <ProfileScreen
                profile={signedIn.me.profile}
                email={signedIn.me.email}
                onSaved={(profile) => setState({ ...signedIn, me: { ...signedIn.me, profile } })}
              />
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      )}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
