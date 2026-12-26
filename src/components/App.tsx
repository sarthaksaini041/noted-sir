"use client";
import { useCallback, useRef, useState } from "react";
import { preload } from "react-dom";
import { Call, type Practice } from "./Call";
import { Decode } from "./Decode";
import { DEMO, Say } from "./Say";
import { Stage, type Scene } from "./Stage";

export function App({ callEnabled }: { callEnabled: boolean }) {
  preload("/mascot.glb", { as: "fetch", crossOrigin: "anonymous" });
  const [tab, setTab] = useState<"say" | "decode">("say");
  const [scene, setScene] = useState<Scene>(DEMO[0]);
  const [practice, setPractice] = useState<Practice | null>(null);
  const [callScene, setCallScene] = useState<Scene | null>(null);
  const returnTo = useRef<{ button: Element | null; top: number } | null>(null);
  const [layout, setLayout] = useState("open");
  const [replyingTo, setReplyingTo] = useState("");
  const level = useRef(0);
  const forget = useCallback(() => setReplyingTo(""), []);

  function openCall(draft: Practice) {
    returnTo.current = { button: document.activeElement, top: window.scrollY };
    setPractice(draft);
  }

  function closeCall() {
    setPractice(null);
    setCallScene(null);
    setLayout("served");
    const position = returnTo.current;
    requestAnimationFrame(() => {
      if (position?.button instanceof HTMLElement) position.button.focus({ preventScroll: true });
      window.scrollTo(0, position?.top ?? 0);
    });
  }

  function turn(to: typeof tab) {
    if (practice && to === "say") return closeCall();
    if (to === tab) return;
    setPractice(null);
    setCallScene(null);
    setLayout("open");
    setTab(to);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  return (
    <>
      <Stage scene={callScene ?? scene} level={level} layout={layout === "call-open" ? layout : `${tab}-${layout}`} />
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
          {practice && (
            <Call {...practice} level={level} onScene={setCallScene} onLayout={setLayout} onClose={closeCall} />
          )}
          {tab === "say" ? (
            <Say
              level={level}
              replyingTo={replyingTo}
              onForget={forget}
              onScene={setScene}
              onLayout={setLayout}
              practising={!!practice}
              onPractice={callEnabled ? openCall : undefined}
            />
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
