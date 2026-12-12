"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { VAULT_OAK_STAINS } from "@/lib/config";
import { useWebGL2 } from "@/lib/webgl";
import { useVaultAudio } from "./VaultAudio";
import "../app/arena-motion.css";

const VaultChamberScene = dynamic(() => import("./VaultChamberScene"), { ssr: false });
export const ArenaSceneVisibility = createContext(true);

export const VAULT_DOORS = [
  { name: "Flame", color: "#f18c5f", art: "/vault/flame.webp", symbol: "✹" },
  { name: "Oracle", color: "#72d9d5", art: "/vault/oracle.webp", symbol: "◈" },
  { name: "Tempest", color: "#efbe62", art: "/vault/tempest.webp", symbol: "ϟ" },
  { name: "Thorn", color: "#abc386", art: "/vault/thorn.webp", symbol: "✧" },
  { name: "Eclipse", color: "#c29ae8", art: "/vault/eclipse.webp", symbol: "☾" },
] as const;
const doorColors = VAULT_DOORS.map(({ color }) => color);

const PHASES = ["choose", "seal", "reveal"] as const;
type Phase = (typeof PHASES)[number];
type Tone = "primary" | "secondary" | "quiet";

type ArenaStat = {
  label: string;
  value: string;
  icon?: "clock" | "players" | "pot" | "lock";
  detail?: string;
};

type ArenaProps = {
  eyebrow: string;
  title: string;
  description: string;
  phase: Phase;
  selected?: number | null;
  winner?: number | null;
  onSelect?: (door: number) => void;
  stats?: ArenaStat[];
  actionTitle: string;
  actionDetail?: string;
  actions?: ReactNode;
  notice?: ReactNode;
  children?: ReactNode;
  loading?: boolean;
};

function buttonClass(tone: Tone, className?: string) {
  return [`game-button game-button--${tone}`, className].filter(Boolean).join(" ");
}

export function GameButton({
  tone = "primary", className, type = "button", ...props
}: ComponentPropsWithoutRef<"button"> & { tone?: Tone }) {
  return <button type={type} className={buttonClass(tone, className)} {...props} />;
}

export function GameLink({
  tone = "primary", className, ...props
}: ComponentPropsWithoutRef<"a"> & { tone?: Tone }) {
  return <a className={buttonClass(tone, className)} {...props} />;
}

export function DoorIcon({ door, className }: { door: number; className?: string }) {
  const { symbol, color } = VAULT_DOORS[door];
  return (
    <span
      className={["door-icon", className].filter(Boolean).join(" ")}
      style={{ "--door-color": color } as CSSProperties}
      aria-hidden="true"
    >{symbol}</span>
  );
}

const WalletSlotContext = createContext<HTMLDivElement | null>(null);

export function HeaderControl({ children }: { children: ReactNode }) {
  const slot = useContext(WalletSlotContext);
  return slot ? createPortal(children, slot) : null;
}

export function ArenaFrame({
  mode, onMenu, children,
}: {
  mode: "lobby" | "live" | "practice";
  onMenu: () => void;
  children: ReactNode;
}) {
  const [walletSlot, setWalletSlot] = useState<HTMLDivElement | null>(null);

  return (
    <WalletSlotContext.Provider value={walletSlot}>
      <div className="arena-hud" hidden={mode === "lobby"}>
        <GameButton tone="secondary" className="arena-menu-trigger" onClick={onMenu} aria-haspopup="dialog" aria-keyshortcuts="Escape">
          <span aria-hidden="true" className="pause-glyph" />
          <span>Menu</span>
          <kbd aria-hidden="true">Esc</kbd>
        </GameButton>
        <div className="arena-hud-status">
          <span className="arena-mode"><i aria-hidden="true" />{mode === "live" ? "Sepolia testnet" : "Solo practice"}</span>
          <div className="vault-wallet-slot" ref={setWalletSlot} hidden={mode !== "live"} />
        </div>
      </div>
      {children}
    </WalletSlotContext.Provider>
  );
}

function PhaseTrack({ phase }: { phase: Phase }) {
  const current = PHASES.indexOf(phase);
  return (
    <ol className="vault-phases" aria-label="Round progress">
      {PHASES.map((step, index) => (
        <li key={step} data-state={index < current ? "done" : index === current ? "active" : "upcoming"} aria-current={phase === step ? "step" : undefined}>
          <span className="phase-diamond" aria-hidden="true"><span>{index < current ? "✓" : index + 1}</span></span>
          {step}
        </li>
      ))}
    </ol>
  );
}

function Stats({ items }: { items: ArenaStat[] }) {
  return (
    <dl className="vault-stats" aria-label="Round information">
      {items.map(({ label, value, icon, detail }) => (
        <div className="vault-stat" key={label}>
          {icon && <span className={`stat-icon stat-icon--${icon}`} aria-hidden="true" />}
          <div>
            <dt>{label}</dt>
            <dd>{value}</dd>
            {detail && <dd className="vault-stat-detail">{detail}</dd>}
          </div>
        </div>
      ))}
    </dl>
  );
}

class ChamberBoundary extends Component<{ onUnavailable: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onUnavailable();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function DoorStage({ phase, selected, winner, onSelect, loading }: Pick<ArenaProps, "phase" | "selected" | "winner" | "onSelect" | "loading">) {
  const webgl = useWebGL2();
  const [ready, setReady] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const showReady = useCallback(() => setReady(true), []);
  const useFallback = useCallback(() => setUnavailable(true), []);
  const flat = !loading && (webgl === false || unavailable);
  const view = flat ? "2d" : ready ? "3d" : "loading";

  return (
    <div className="vault-door-room" data-view={view}>
      {!flat && (
        <div className="vault-scene-viewport" aria-busy={!ready}>
          {!loading && webgl && (
            <ChamberBoundary onUnavailable={useFallback}>
              <VaultChamberScene
                colors={doorColors}
                selected={selected}
                winner={winner}
                sealed={phase !== "choose"}
                onSelect={onSelect}
                onReady={showReady}
                onUnavailable={useFallback}
              />
            </ChamberBoundary>
          )}
          {!ready && <p className="vault-chamber-loading" role="status">Opening the chamber…</p>}
        </div>
      )}
      <ul className="vault-doors" aria-label="The five doors" data-revealed={winner != null}>
        {VAULT_DOORS.map(({ name, color, art }, door) => {
          const isSelected = door === selected;
          const isWinner = door === winner;
          const status = isWinner ? (isSelected ? "Winner · Your pick" : "Winner") : isSelected
            ? (phase === "seal" ? "Sealed" : phase === "reveal" ? "Your pick" : "Selected")
            : null;
          const number = String(door + 1).padStart(2, "0");
          const label = `Door ${door + 1}, ${name}`;
          const artStyle = {
            "--door-color": color,
            "--door-stain": VAULT_OAK_STAINS[door],
            "--door-reveal-art": flat ? `url("${art}")` : undefined,
            "--door-arrival-delay": flat ? `${door * 42}ms` : undefined,
          } as CSSProperties;

          return (
            <li key={name} data-picked={isSelected} data-winner={isWinner}>
              <button
                type="button"
                className="vault-door"
                style={artStyle}
                onClick={() => onSelect?.(door)}
                disabled={!onSelect}
                aria-pressed={onSelect ? isSelected : undefined}
                aria-label={!onSelect && status ? `${label}, ${status}` : label}
                aria-keyshortcuts={onSelect ? String(door + 1) : undefined}
              >
                {flat && (
                  <span className="vault-door-art" aria-hidden="true">
                    <span className="vault-door-light" />
                    <span className="vault-door-marker" />
                    <span className="vault-door-object">
                      <Image src={art} alt="" fill unoptimized sizes="(max-width: 600px) 18vw, 200px" />
                      {isWinner && (
                        <>
                          <span className="vault-door-spill" />
                          <span className="vault-door-opening" />
                          <span className="vault-door-leaves" />
                        </>
                      )}
                      {phase === "seal" && isSelected && <span className="vault-door-latch" />}
                    </span>
                  </span>
                )}
                <span className="vault-door-plaque">
                  <span className="vault-door-number">{number}</span>
                  <span className="vault-door-name">{name}</span>
                </span>
                {status && <span className="vault-door-tag">{status}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Arena({
  eyebrow, title, description, phase, selected, winner, onSelect, stats,
  actionTitle, actionDetail, actions, notice, children, loading,
}: ArenaProps) {
  const arena = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef({ phase, selected, winner });
  const { play } = useVaultAudio();
  const sceneVisible = useContext(ArenaSceneVisibility);
  const highlightedDoor = winner ?? selected ?? -1;
  const finish = {
    "--vault-action-stain": VAULT_OAK_STAINS[highlightedDoor],
    "--vault-action-accent": VAULT_DOORS[highlightedDoor]?.color,
  } as CSSProperties;

  useEffect(() => {
    if (!onSelect) return;
    function handleShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (arena.current?.closest("[hidden], [inert]") || document.querySelector("dialog[open]")) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
      if (!/^[1-5]$/.test(event.key)) return;
      event.preventDefault();
      onSelect?.(Number(event.key) - 1);
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [onSelect]);

  useEffect(() => {
    const last = previous.current;
    previous.current = { phase, selected, winner };
    const room = arena.current;
    if (!room || room.closest("[hidden], [inert]") || document.querySelector("dialog[open]")) return;

    if (winner != null && winner !== last.winner) play("reveal");
    else if (phase === "seal" && last.phase !== phase) play("seal");
    else if (phase === "choose" && last.phase === phase && selected != null && selected !== last.selected) play("select");

    const focused = document.activeElement;
    if (last.phase !== phase && (focused === document.body || room.contains(focused))) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [phase, selected, winner, play]);

  return (
    <section className="vault-arena" data-phase={phase} ref={arena} style={finish}>
      <div className="vault-intro">
        <p className="vault-eyebrow">{eyebrow}</p>
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
        <p className="vault-description">{description}</p>
        <PhaseTrack phase={phase} />
      </div>

      {stats && stats.length > 0 && <Stats items={stats} />}

      {sceneVisible && <DoorStage phase={phase} selected={selected} winner={winner} onSelect={onSelect} loading={loading} />}

      <div className="vault-command">
        <div className="vault-command-copy" aria-live="polite">
          <span className="vault-command-mark" aria-hidden="true">◇</span>
          <div>
            <h2>{actionTitle}</h2>
            {actionDetail && <p>{actionDetail}</p>}
          </div>
        </div>
        {actions && <div className="vault-command-actions">{actions}</div>}
      </div>
      {notice && <div className="vault-notices">{notice}</div>}
      {children}
    </section>
  );
}

export function LiveLoading() {
  return (
    <Arena
      loading
      eyebrow="Live vault"
      title="Choose your door"
      description="Five doors. The least-picked door with at least one player wins."
      phase="choose"
      actionTitle="Opening the vault"
      actionDetail="Loading the live round on Sepolia."
    />
  );
}
