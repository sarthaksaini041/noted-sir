"use client";
import { Activity, useCallback, useLayoutEffect, useRef, useState } from "react";
import { Call, type Practice } from "./Call";
import { Decode } from "./Decode";
import { DEMO, Say } from "./Say";
import { Stage, type Scene } from "./Stage";

export function App({ callEnabled }: { callEnabled: boolean }) {
  const [tab, setTab] = useState<"say" | "decode">("say");
  const [scene, setScene] = useState<Scene>(DEMO[0]);
  const [decodeScene, setDecodeScene] = useState<Scene>({ text: "Koi baat nahi.", sent: "Call me!", heat: 0.04 });
  const [practice, setPractice] = useState<Practice | null>(null);
  const [callScene, setCallScene] = useState<Scene | null>(null);
  const returnTo = useRef<{ button: Element | null; top: number } | null>(null);
  const [sayLayout, setSayLayout] = useState("open");
  const [decodeLayout, setDecodeLayout] = useState("open");
  const [callLayout, setCallLayout] = useState("call-open");
  const layout = practice ? callLayout : tab === "say" ? sayLayout : decodeLayout;
  const scroll = useRef({ say: 0, decode: 0 });
  const [draft, setDraft] = useState(0);
  const [hasDraft, setHasDraft] = useState(false);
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
    const position = returnTo.current;
    requestAnimationFrame(() => {
      if (position?.button instanceof HTMLElement) position.button.focus({ preventScroll: true });
      window.scrollTo(0, position?.top ?? 0);
    });
  }

  function turn(to: typeof tab) {
    if (practice && to === "say") return closeCall();
    if (to === tab) return;
    // Activity suspends Decode's request handlers. Run its existing Stop/Escape
    // path first so a cancelled request returns to the filled-in editor.
    if (tab === "decode") {
      document.querySelector(".open.decode")?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    }
    setPractice(null);
    setCallScene(null);
    scroll.current[tab] = practice ? returnTo.current?.top ?? 0 : window.scrollY;
    setTab(to);
  }

  function reply(message: string) {
    if (replyingTo !== message) {
      if (hasDraft && !window.confirm("Replace your current rant and its edits with a new reply?")) return;
      scroll.current.say = 0;
      setDraft((id) => id + 1);
      setSayLayout("open");
      setReplyingTo(message);
    }
    turn("say");
  }

  useLayoutEffect(() => {
    // Returning to an existing result shouldn't move the buttons under a tap.
    document.querySelector("main .panel")?.getAnimations().forEach((animation) => animation.finish());
    window.scrollTo({ top: scroll.current[tab], behavior: "instant" });
  }, [tab]);

  // Some phone keyboards shrink only the visual viewport. Keep the next
  // action alongside the field, including when editing the finished message.
  useLayoutEffect(() => {
    const view = window.visualViewport;
    function reveal() {
      const field = document.activeElement;
      if (!view || view.scale !== 1) return;
      document.body.style.setProperty("--keyboard", `${Math.max(0, innerHeight - view.height)}px`);
      if (!field?.matches("textarea, .sentence input")) return;
      const action = field.closest(".choose, .paper, .decode-dock")?.querySelector(".button");
      if (!action) return;
      const bottom = action.getBoundingClientRect().bottom + 12;
      const overflow = bottom - view.height - view.offsetTop;
      if (overflow > 0) window.scrollBy(0, Math.min(overflow, Math.max(0, field.getBoundingClientRect().top - 12)));
    }
    view?.addEventListener("resize", reveal);
    document.addEventListener("focusin", reveal);
    return () => {
      document.body.style.removeProperty("--keyboard");
      view?.removeEventListener("resize", reveal);
      document.removeEventListener("focusin", reveal);
    };
  }, []);

  return (
    <>
      <Stage scene={callScene ?? (tab === "say" ? scene : decodeScene)} level={level} layout={practice ? layout : `${tab}-${layout}`} />
      <div className="app" data-layout={layout} data-mode={tab}>
        <nav aria-label="Main">
          <strong>Noted, <span>Sir</span></strong>
          <div className="modes">
            <button aria-pressed={tab === "say"} onClick={() => turn("say")}>
              Rant <small>Write a text</small>
            </button>
            <button aria-pressed={tab === "decode"} onClick={() => turn("decode")}>
              Decode <small>Read the tone</small>
            </button>
          </div>
        </nav>
        <main>
          {practice && (
            <Call {...practice} level={level} onScene={setCallScene} onLayout={setCallLayout} onClose={closeCall} />
          )}
          {/* Stage measures the first hole. Keep the active view first, and suspend
              the other's listeners and microphone without losing its draft. */}
          {[tab, tab === "say" ? "decode" : "say"].map((mode) => (
            <Activity key={mode} mode={mode === tab ? "visible" : "hidden"}>
              {mode === "say" ? (
                <Say
                  key={draft}
                  level={level}
                  replyingTo={replyingTo}
                  onForget={forget}
                  onDraftChange={setHasDraft}
                  onScene={setScene}
                  onLayout={setSayLayout}
                  practising={!!practice}
                  onPractice={callEnabled ? openCall : undefined}
                />
              ) : (
                <Decode onScene={setDecodeScene} onLayout={setDecodeLayout} onReply={reply} />
              )}
            </Activity>
          ))}
        </main>
      </div>
    </>
  );
}
