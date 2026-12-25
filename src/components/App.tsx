"use client";
import { useCallback, useRef, useState } from "react";
import { Decode } from "./Decode";
import { DEMO, Say } from "./Say";
import { Stage, type Scene } from "./Stage";

export function App() {
  const [tab, setTab] = useState<"say" | "decode">("say");
  const [scene, setScene] = useState<Scene>(DEMO[0]);
  const [layout, setLayout] = useState("open");
  const [replyingTo, setReplyingTo] = useState("");
  const level = useRef(0);
  const forget = useCallback(() => setReplyingTo(""), []);

  return (
    <>
      <Stage scene={scene} level={level} layout={`${tab}-${layout}`} />
      <div className="app" data-layout={layout}>
        <nav aria-label="Main">
          <strong>Noted, Sir</strong>
          <button aria-pressed={tab === "say"} onClick={() => setTab("say")}>
            Rant
          </button>
          <button aria-pressed={tab === "decode"} onClick={() => setTab("decode")}>
            Decode
          </button>
        </nav>
        <main>
          {tab === "say" ? (
            <Say level={level} replyingTo={replyingTo} onForget={forget} onScene={setScene} onLayout={setLayout} />
          ) : (
            <Decode
              onScene={setScene}
              onLayout={setLayout}
              onReply={(message) => {
                setReplyingTo(message);
                setTab("say");
              }}
            />
          )}
        </main>
      </div>
    </>
  );
}
