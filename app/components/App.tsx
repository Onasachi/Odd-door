"use client";

import dynamic from "next/dynamic";
import {
  useCallback, useEffect, useId, useRef, useState,
  type AnimationEvent, type KeyboardEvent, type ReactNode,
} from "react";
import { EXPLORER, LIVE_TABLES, type LiveTableId } from "@/lib/config";
import { ArenaFrame, ArenaSceneVisibility, LiveLoading } from "./GameShell";
import Practice from "./Practice";
import { useVaultAudio, VaultAudioProvider } from "./VaultAudio";

const LiveGame = dynamic(() => import("./ClientRoot"), { ssr: false, loading: LiveLoading });

// Required by the Zama Developer Program for every submission, in the app and in the README.
const DISCLAIMER = "This project is not audited, endorsed or operated by Zama. Use at your own risk.";

type Mode = "lobby" | "live" | "quick" | "practice";

/** The live table each live mode plays at. */
const tableFor = (mode: Mode): LiveTableId | null => (mode === "live" ? "vault" : mode === "quick" ? "quick" : null);
type Panel = "menu" | "rules";
type Passage = { destination: Mode; phase: "closing" | "opening" };

function MenuChoice({ children, detail, onClick, dialog, main }: {
  children: ReactNode;
  detail?: string;
  onClick: () => void;
  dialog?: boolean;
  main?: boolean;
}) {
  const id = useId();
  return (
    <button
      type="button"
      className="vault-menu-choice"
      data-main={main}
      onClick={onClick}
      aria-labelledby={`${id}-label`}
      aria-describedby={detail ? `${id}-detail` : undefined}
      aria-haspopup={dialog ? "dialog" : undefined}
    >
      <span className="menu-choice-marker" aria-hidden="true" />
      <span className="menu-choice-copy">
        <span id={`${id}-label`} className="menu-choice-title">{children}</span>
        {detail && <span id={`${id}-detail`} className="menu-choice-detail">{detail}</span>}
      </span>
    </button>
  );
}

function moveMenuFocus(event: KeyboardEvent<HTMLDivElement>) {
  const { key, currentTarget } = event;
  if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(key)) return;
  const choices = [...currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  if (!choices.length) return;
  const index = choices.indexOf(document.activeElement as HTMLButtonElement);
  const next = key === "Home" ? 0 : key === "End" ? choices.length - 1
    : key === "ArrowUp" ? (index - 1 + choices.length) % choices.length
    : (index + 1) % choices.length;
  event.preventDefault();
  choices[next].focus();
}

function SoundToggle() {
  const { enabled, available, toggle } = useVaultAudio();
  return (
    <button type="button" className="vault-sound" aria-pressed={enabled} aria-label="Sound effects" disabled={!available} onClick={toggle}>
      <span className="vault-sound-icon" aria-hidden="true" />
      Sound <span className="vault-sound-state">{enabled ? "On" : "Off"}</span>
    </button>
  );
}

function Vault() {
  const [mode, setMode] = useState<Mode>("lobby");
  const [entered, setEntered] = useState<LiveTableId[]>([]);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [passage, setPassage] = useState<Passage | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogHeading = useRef<HTMLHeadingElement>(null);
  const lobbyHeading = useRef<HTMLHeadingElement>(null);
  const main = useRef<HTMLElement>(null);
  const { play } = useVaultAudio();
  const inLobby = mode === "lobby";
  const liveTable = tableFor(mode);
  const inLive = liveTable !== null;

  const focusScene = useCallback((next: Mode) => {
    requestAnimationFrame(() => {
      const target = next === "lobby" ? lobbyHeading.current : main.current;
      target?.focus({ preventScroll: true });
    });
  }, []);

  const moveTo = useCallback((next: Mode) => {
    const table = tableFor(next);
    if (table) setEntered((tables) => (tables.includes(table) ? tables : [...tables, table]));
    setMode(next);
    window.scrollTo({ top: 0 });
  }, []);

  const advancePassage = useCallback((current: Passage) => {
    if (current.phase === "closing") {
      moveTo(current.destination);
      setPassage({ ...current, phase: "opening" });
    } else {
      setPassage(null);
      focusScene(current.destination);
    }
  }, [focusScene, moveTo]);

  useEffect(() => {
    if (!passage) return;
    // Leave navigation usable if the animation is interrupted, including a motion preference change.
    const fallback = window.setTimeout(() => advancePassage(passage), 500);
    return () => window.clearTimeout(fallback);
  }, [advancePassage, passage]);

  function changeMode(next: Mode) {
    if (next === mode || passage) return;
    play("enter");
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      moveTo(next);
      focusScene(next);
      return;
    }
    setPassage({ destination: next, phase: "closing" });
  }

  function onPassageEnd(event: AnimationEvent<HTMLDivElement>) {
    if (!passage || event.target !== event.currentTarget.firstElementChild) return;
    advancePassage(passage);
  }

  const openPanel = useCallback((next: Panel) => {
    play("menu");
    setPanel(next);
  }, [play]);

  useEffect(() => {
    const currentDialog = dialog.current;
    if (!panel || !currentDialog) return;
    if (!currentDialog.open) currentDialog.showModal();
    dialogHeading.current?.focus({ preventScroll: true });
  }, [panel]);

  useEffect(() => {
    function openGameMenu(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape" || event.repeat || event.defaultPrevented || inLobby || passage || dialog.current?.open) return;
      event.preventDefault();
      openPanel("menu");
    }
    window.addEventListener("keydown", openGameMenu);
    return () => window.removeEventListener("keydown", openGameMenu);
  }, [inLobby, openPanel, passage]);

  const closeDialog = () => dialog.current?.close();
  function backToLobby() {
    closeDialog();
    changeMode("lobby");
  }
  const isRulebook = panel === "rules";

  return (
    <div className="vault-world" data-screen={mode}>
      <div className="vault-scene" inert={!!passage}>
        <main className="vault-lobby" hidden={!inLobby}>
          <div className="lobby-content">
            <h1 className="lobby-title" tabIndex={-1} ref={lobbyHeading}>
              <span>Odd</span>{" "}<span>Door</span>
            </h1>
            <p className="lobby-tagline">The least-picked door wins.</p>
            <div className="lobby-options" role="group" aria-label="Lobby" onKeyDown={moveMenuFocus}>
              <MenuChoice main onClick={() => changeMode("live")} detail="Multiplayer · Sepolia">Enter the vault</MenuChoice>
              <MenuChoice onClick={() => changeMode("quick")} detail="1-minute rounds · House players join you">Quick match</MenuChoice>
              <MenuChoice onClick={() => changeMode("practice")} detail="Solo · No wallet needed">Practice</MenuChoice>
              <MenuChoice dialog onClick={() => openPanel("rules")}>Rulebook</MenuChoice>
            </div>
            <SoundToggle />
            <p className="lobby-disclaimer">{DISCLAIMER}</p>
          </div>
        </main>

        <div className="vault-play" hidden={inLobby}>
          <a className="skip-to-vault" href="#vault-main">Skip to the doors</a>
          <ArenaFrame mode={mode} onMenu={() => openPanel("menu")}>
            <main id="vault-main" ref={main} tabIndex={-1} className="vault-main">
              <div hidden={!inLive}>
                <ArenaSceneVisibility value={inLive}>
                  {entered.length > 0 && <LiveGame table={liveTable} entered={entered} onPractice={() => changeMode("practice")} />}
                </ArenaSceneVisibility>
              </div>
              {mode === "practice" && <Practice onLive={() => changeMode("live")} />}
            </main>
          </ArenaFrame>
        </div>
      </div>

      {passage && (
        <div className="vault-passage" data-phase={passage.phase} aria-hidden="true" onAnimationEnd={onPassageEnd}>
          <span className="vault-passage-leaf" />
          <span className="vault-passage-leaf" />
        </div>
      )}

      <dialog
        ref={dialog}
        className="vault-dialog"
        data-panel={panel ?? undefined}
        onClose={() => setPanel(null)}
        aria-labelledby="vault-dialog-title"
      >
        <div key={panel} className="vault-dialog-frame">
          <header className="vault-dialog-heading">
            <h2 id="vault-dialog-title" ref={dialogHeading} tabIndex={-1}>
              {isRulebook ? "Rulebook" : inLive ? "Vault menu" : "Paused"}
            </h2>
          </header>
          {isRulebook ? (
            <>
              <ol className="vault-rule-list">
                <li><strong>Choose</strong><p>Pick one of five doors. Every player’s choice is secret.</p></li>
                <li><strong>Seal</strong><p>Lock your pick. A live entry costs 0.001 Sepolia ETH plus network fees. Practice is free.</p></li>
                <li><strong>Reveal</strong><p>The least-picked door with at least one pick wins. A random draw breaks ties. Winners split the pot.</p></li>
              </ol>
              <p className="vault-dialog-note">A live round needs three players. If it is a minute from closing with fewer, house players join at random doors to make up the numbers. A round that still closes short cancels, and entrants can reclaim their entry.</p>
              <p className="vault-dialog-note">Quick match is the same game at its own table, with one-minute rounds. House players join as soon as you seal, so you can play a full round alone.</p>
              <p className="vault-dialog-note">{DISCLAIMER}</p>
              <div className="vault-dialog-options" onKeyDown={moveMenuFocus}>
                <MenuChoice main onClick={inLobby ? closeDialog : () => openPanel("menu")}>Back</MenuChoice>
              </div>
            </>
          ) : (
            <>
              {inLive && <p className="vault-dialog-note">The live round keeps running while this menu is open.</p>}
              <div className="vault-dialog-options" onKeyDown={moveMenuFocus}>
                <MenuChoice main onClick={closeDialog}>Resume</MenuChoice>
                <MenuChoice onClick={() => openPanel("rules")}>Rulebook</MenuChoice>
                <MenuChoice onClick={backToLobby}>Return to lobby</MenuChoice>
              </div>
              <div className="vault-dialog-controls">
                <SoundToggle />
                {liveTable && (
                  <a className="dialog-contract" href={`${EXPLORER}/address/${LIVE_TABLES[liveTable].address}`} target="_blank" rel="noreferrer">
                    Sepolia contract <span aria-hidden="true">↗</span>
                  </a>
                )}
              </div>
            </>
          )}
        </div>
      </dialog>
    </div>
  );
}

export default function App() {
  return <VaultAudioProvider><Vault /></VaultAudioProvider>;
}
