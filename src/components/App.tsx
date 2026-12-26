"use client";
import { useCallback, useRef, useState } from "react";
import { preload } from "react-dom";
import { Decode } from "./Decode";
import { DEMO, Say } from "./Say";
import { Stage, type Scene } from "./Stage";

export function App() {
  preload("/mascot.glb", { as: "fetch", crossOrigin: "anonymous" });
  const [tab, setTab] = useState<"say" | "decode">("say");
  const [scene, setScene] = useState<Scene>(DEMO[0]);
  const [layout, setLayout] = useState("open");
  const [replyingTo, setReplyingTo] = useState("");
  const level = useRef(0);
  const forget = useCallback(() => setReplyingTo(""), []);

  function turn(to: typeof tab) {
    if (to === tab) return;
    setLayout("open");
    setTab(to);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  return (
    <>
      <Stage scene={scene} level={level} layout={`${tab}-${layout}`} />
      <div className="app" data-layout={layout} data-mode={tab}>
        <nav aria-label="Main">
          <strong>Noted, <span>Sir</span></strong>
          <div className="modes" data-tab={tab}>
            <button aria-pressed={tab === "say"} onClick={() => turn("say")}>
              Rant
            </button>
            <button aria-pressed={tab === "decode"} onClick={() => turn("decode")}>
              Decode
            </button>
          </div>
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
                turn("say");
              }}
            />
          )}
        </main>
      </div>
    </>
  );
}
