import React, { useEffect, useRef } from 'react';
import { useCollaboration, type CursorPayload, type PresencePeer } from '../context/CollaborationContext';

interface TrailPoint {
  x: number;
  y: number;
  t: number;
}

interface AnimatedPeerState {
  x: number;
  y: number;
  initialized: boolean;
  angle: number;
  displaySpeed: number;
  trail: TrailPoint[];
  lastVisibleAt: number;
}

function safeEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

function resolveTargetCoords(cursor: CursorPayload, isSameRoute: boolean): { x: number; y: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  if (isSameRoute && cursor.anchor) {
    const { type, id, relX, relY, canvasX, canvasY } = cursor.anchor;
    try {
      if (type === 'task' && id) {
        const el = document.querySelector(`[data-task-id="${safeEscape(id)}"]`) as HTMLElement | null;
        if (el) {
          const rect = el.getBoundingClientRect();
          return {
            x: rect.left + (relX ?? 0.5) * rect.width,
            y: rect.top + (relY ?? 0.5) * rect.height,
          };
        }
      } else if (type === 'list' && id) {
        const el = document.querySelector(`[data-list-id="${safeEscape(id)}"]`) as HTMLElement | null;
        if (el) {
          const rect = el.getBoundingClientRect();
          return {
            x: rect.left + (relX ?? 0.5) * rect.width,
            y: rect.top + (relY ?? 0.5) * rect.height,
          };
        }
      } else if (type === 'project' && id) {
        const el = document.querySelector(`[data-project-id="${safeEscape(id)}"]`) as HTMLElement | null;
        if (el) {
          const rect = el.getBoundingClientRect();
          return {
            x: rect.left + (relX ?? 0.5) * rect.width,
            y: rect.top + (relY ?? 0.5) * rect.height,
          };
        }
      } else if (type === 'canvas' && typeof canvasX === 'number' && typeof canvasY === 'number') {
        const canvas = document.querySelector('.board-canvas') as HTMLElement | null;
        if (canvas) {
          const rect = canvas.getBoundingClientRect();
          return {
            x: rect.left + canvasX - canvas.scrollLeft,
            y: rect.top + canvasY - canvas.scrollTop,
          };
        }
      }
    } catch {
      // Fallback to viewport ratios below
    }
  }

  return {
    x: cursor.rx * vw,
    y: cursor.ry * vh,
  };
}

function lerpAngle(current: number, target: number, factor: number): number {
  let diff = ((target - current + 540) % 360) - 180;
  return current + diff * factor;
}

export const LiveCursorsOverlay: React.FC = () => {
  const {
    peers,
    currentUserId,
    currentRoute,
    cursorsRef,
    ripplesRef,
    showCursors,
    showGlobalCursors,
  } = useCollaboration();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cursorElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const dirArrowElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const edgeElsRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const edgeArrowElsRef = useRef<Map<string, HTMLSpanElement>>(new Map());
  const animStateRef = useRef<Map<string, AnimatedPeerState>>(new Map());
  const peersRef = useRef<PresencePeer[]>(peers);
  const routeRef = useRef<string>(currentRoute);
  const showCursorsRef = useRef<boolean>(showCursors);
  const showGlobalRef = useRef<boolean>(showGlobalCursors);

  peersRef.current = peers;
  routeRef.current = currentRoute;
  showCursorsRef.current = showCursors;
  showGlobalRef.current = showGlobalCursors;

  const visiblePeers = showCursors
    ? peers.filter((p) => p.route === currentRoute || showGlobalCursors)
    : [];

  const scrollToPeer = (socketId: string) => {
    const live = cursorsRef.current.get(socketId);
    if (!live) return;
    const canvas = document.querySelector('.board-canvas') as HTMLElement | null;
    if (canvas && live.cursor.anchor?.type === 'canvas' && typeof live.cursor.anchor.canvasX === 'number') {
      const targetScrollLeft = Math.max(0, live.cursor.anchor.canvasX - canvas.clientWidth / 2);
      canvas.scrollTo({ left: targetScrollLeft, behavior: 'smooth' });
      return;
    }
    if (live.cursor.anchor?.id) {
      const selector =
        live.cursor.anchor.type === 'task'
          ? `[data-task-id="${safeEscape(live.cursor.anchor.id)}"]`
          : live.cursor.anchor.type === 'list'
          ? `[data-list-id="${safeEscape(live.cursor.anchor.id)}"]`
          : live.cursor.anchor.type === 'project'
          ? `[data-project-id="${safeEscape(live.cursor.anchor.id)}"]`
          : null;
      if (selector) {
        const el = document.querySelector(selector);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
      }
    }
  };

  useEffect(() => {
    let rafId = 0;

    const resizeCanvas = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
      }
    };

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    const frame = () => {
      const now = performance.now();
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d') || null;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      if (canvas && ctx) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, vw, vh);
      }

      const activePeers = peersRef.current;
      const myRoute = routeRef.current;
      const enabled = showCursorsRef.current;
      const allowGlobal = showGlobalRef.current;
      const activeIds = new Set(activePeers.map((p) => p.socketId));

      // Remove stale animation states
      for (const id of animStateRef.current.keys()) {
        if (!activeIds.has(id)) {
          animStateRef.current.delete(id);
        }
      }

      if (enabled) {
        for (const peer of activePeers) {
          const isSameRoute = peer.route === myRoute;
          const cursorEl = cursorElsRef.current.get(peer.socketId);
          const dirArrowEl = dirArrowElsRef.current.get(peer.socketId);
          const edgeEl = edgeElsRef.current.get(peer.socketId);
          const edgeArrowEl = edgeArrowElsRef.current.get(peer.socketId);

          const live = cursorsRef.current.get(peer.socketId);
          const canRender = Boolean(live && live.cursor.visible !== false && (isSameRoute || allowGlobal));

          if (!canRender || !live) {
            if (cursorEl) cursorEl.style.opacity = '0';
            if (edgeEl) edgeEl.style.opacity = '0';
            if (edgeEl) edgeEl.style.pointerEvents = 'none';
            animStateRef.current.delete(peer.socketId);
            continue;
          }

          // Fade out idle cursors slightly after 12s without updates, hide after 60s
          const ageMs = now - live.updatedAt;
          if (ageMs > 60000) {
            if (cursorEl) cursorEl.style.opacity = '0';
            if (edgeEl) edgeEl.style.opacity = '0';
            if (edgeEl) edgeEl.style.pointerEvents = 'none';
            animStateRef.current.delete(peer.socketId);
            continue;
          }

          const target = resolveTargetCoords(live.cursor, isSameRoute);
          let anim = animStateRef.current.get(peer.socketId);
          if (!anim) {
            anim = {
              x: target.x,
              y: target.y,
              initialized: true,
              angle: live.cursor.angle || 0,
              displaySpeed: 0,
              trail: [],
              lastVisibleAt: now,
            };
            animStateRef.current.set(peer.socketId, anim);
          }

          const prevX = anim.x;
          const prevY = anim.y;

          // Smooth 60fps lerp
          const dist = Math.hypot(target.x - anim.x, target.y - anim.y);
          const lerpFactor = dist > 260 ? 0.52 : 0.34;
          anim.x += (target.x - anim.x) * lerpFactor;
          anim.y += (target.y - anim.y) * lerpFactor;

          const stepDx = anim.x - prevX;
          const stepDy = anim.y - prevY;
          const stepDist = Math.hypot(stepDx, stepDy);

          // Blend incoming velocity speed & actual rendered step distance
          const reportedSpeed = ageMs < 220 ? live.cursor.speed : 0;
          const instantSpeed = Math.max(reportedSpeed, stepDist * 60);
          anim.displaySpeed = anim.displaySpeed * 0.78 + instantSpeed * 0.22;

          if (stepDist > 0.65) {
            const stepAngle = (Math.atan2(stepDy, stepDx) * 180) / Math.PI;
            anim.angle = lerpAngle(anim.angle, stepAngle, 0.35);
          } else if (reportedSpeed > 30) {
            anim.angle = lerpAngle(anim.angle, live.cursor.angle, 0.25);
          }

          // Record trail points when moving
          const lastTrail = anim.trail[anim.trail.length - 1];
          if (!lastTrail || Math.hypot(anim.x - lastTrail.x, anim.y - lastTrail.y) > 2.5) {
            anim.trail.push({ x: anim.x, y: anim.y, t: now });
          }
          const trailLifetime = 460;
          while (anim.trail.length > 0 && (now - anim.trail[0].t > trailLifetime || anim.trail.length > 26)) {
            anim.trail.shift();
          }

          // Draw glowing directional motion trail on canvas
          if (ctx && anim.trail.length >= 2) {
            const baseOpacity = isSameRoute ? 0.75 : 0.42;
            ctx.save();
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            for (let i = 1; i < anim.trail.length; i++) {
              const p0 = anim.trail[i - 1];
              const p1 = anim.trail[i];
              const life = Math.max(0, 1 - (now - p1.t) / trailLifetime);
              const progress = i / (anim.trail.length - 1);
              const alpha = life * progress * baseOpacity;
              if (alpha <= 0.01) continue;

              ctx.beginPath();
              ctx.moveTo(p0.x, p0.y);
              ctx.lineTo(p1.x, p1.y);
              ctx.strokeStyle = peer.color;
              ctx.globalAlpha = alpha;
              ctx.lineWidth = 1.2 + progress * 3.8;
              ctx.shadowColor = peer.color;
              ctx.shadowBlur = 8 * progress;
              ctx.stroke();
            }

            // Draw subtle directional vector ray ahead when moving quickly
            if (anim.displaySpeed > 90 && isSameRoute) {
              const rad = (anim.angle * Math.PI) / 180;
              const rayLen = Math.min(34, 12 + anim.displaySpeed * 0.018);
              const startX = anim.x + Math.cos(rad) * 8;
              const startY = anim.y + Math.sin(rad) * 8;
              const endX = anim.x + Math.cos(rad) * (8 + rayLen);
              const endY = anim.y + Math.sin(rad) * (8 + rayLen);

              ctx.beginPath();
              ctx.moveTo(startX, startY);
              ctx.lineTo(endX, endY);
              ctx.strokeStyle = peer.color;
              ctx.globalAlpha = Math.min(0.65, (anim.displaySpeed - 90) / 500);
              ctx.lineWidth = 2;
              ctx.shadowColor = peer.color;
              ctx.shadowBlur = 6;
              ctx.stroke();
            }
            ctx.restore();
          }

          // Check off-screen (for same-route wide board scrolling)
          const isOffscreen =
            isSameRoute && (anim.x < 4 || anim.x > vw - 4 || anim.y < 4 || anim.y > vh - 4);

          if (isOffscreen) {
            if (cursorEl) cursorEl.style.opacity = '0';
            if (edgeEl) {
              const pad = 28;
              const cx = vw / 2;
              const cy = vh / 2;
              const dx = anim.x - cx;
              const dy = anim.y - cy;
              const edgeAngleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

              const scaleX = dx !== 0 ? (vw / 2 - pad) / Math.abs(dx) : Infinity;
              const scaleY = dy !== 0 ? (vh / 2 - pad) / Math.abs(dy) : Infinity;
              const scale = Math.min(scaleX, scaleY);

              const clampedX = Math.max(pad + 50, Math.min(vw - pad - 50, cx + dx * scale));
              const clampedY = Math.max(76, Math.min(vh - pad - 20, cy + dy * scale));

              edgeEl.style.transform = `translate3d(${clampedX}px, ${clampedY}px, 0) translate(-50%, -50%)`;
              edgeEl.style.opacity = '1';
              edgeEl.style.pointerEvents = 'auto';
              if (edgeArrowEl) {
                edgeArrowEl.style.transform = `rotate(${edgeAngleDeg}deg)`;
              }
            }
          } else {
            if (edgeEl) {
              edgeEl.style.opacity = '0';
              edgeEl.style.pointerEvents = 'none';
            }
            if (cursorEl) {
              const idleFade = ageMs > 12000 ? 0.55 : 1;
              const finalOpacity = (isSameRoute ? 1 : 0.72) * idleFade;
              cursorEl.style.transform = `translate3d(${anim.x}px, ${anim.y}px, 0)`;
              cursorEl.style.opacity = String(finalOpacity);
            }
            if (dirArrowEl) {
              const showDir = anim.displaySpeed > 55;
              const dirOpacity = showDir ? Math.min(1, (anim.displaySpeed - 55) / 220) : 0;
              dirArrowEl.style.opacity = String(dirOpacity);
              dirArrowEl.style.transform = `rotate(${anim.angle}deg) translateX(20px)`;
            }
          }
        }

        // Draw click ripples on canvas
        if (ctx && ripplesRef.current.length > 0) {
          const rippleLifetime = 620;
          const remaining = [];
          for (const ripple of ripplesRef.current) {
            const elapsed = now - ripple.createdAt;
            if (elapsed > rippleLifetime) continue;
            remaining.push(ripple);

            const isSameRoute = ripple.route === myRoute;
            if (!isSameRoute && !allowGlobal) continue;

            const pos = resolveTargetCoords(ripple.cursor, isSameRoute);
            const t = elapsed / rippleLifetime;
            const eased = 1 - Math.pow(1 - t, 3);
            const radius = 5 + eased * 34;
            const alpha = (1 - t) * (isSameRoute ? 0.85 : 0.45);

            ctx.save();
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
            ctx.strokeStyle = ripple.color;
            ctx.globalAlpha = alpha;
            ctx.lineWidth = 2.5 * (1 - t * 0.5);
            ctx.stroke();

            // Inner ring
            if (t < 0.7) {
              ctx.beginPath();
              ctx.arc(pos.x, pos.y, 2 + eased * 18, 0, Math.PI * 2);
              ctx.fillStyle = ripple.color;
              ctx.globalAlpha = (1 - t / 0.7) * 0.25;
              ctx.fill();
            }
            ctx.restore();
          }
          ripplesRef.current = remaining;
        }
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resizeCanvas);
    };
  }, [cursorsRef, ripplesRef]);

  if (!showCursors || visiblePeers.length === 0) {
    return null;
  }

  return (
    <div className="live-cursors-layer" aria-hidden="true">
      <canvas ref={canvasRef} className="live-cursors-canvas" />

      {visiblePeers.map((peer) => {
        const isSameAccount = peer.userId === currentUserId;
        const isSameRoute = peer.route === currentRoute;
        const displayName = peer.fullName || peer.username;
        const initials = displayName.trim().charAt(0).toUpperCase() || '?';

        return (
          <React.Fragment key={peer.socketId}>
            {/* On-screen Live Cursor + Directional Heading Chevron + User Badge */}
            <div
              ref={(el) => {
                if (el) cursorElsRef.current.set(peer.socketId, el);
                else cursorElsRef.current.delete(peer.socketId);
              }}
              className="remote-cursor-root"
              style={{ opacity: 0 }}
            >
              {/* Dynamic Movement Direction Chevron */}
              <div
                ref={(el) => {
                  if (el) dirArrowElsRef.current.set(peer.socketId, el);
                  else dirArrowElsRef.current.delete(peer.socketId);
                }}
                className="remote-cursor-direction"
                style={{ opacity: 0, color: peer.color }}
              >
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <path
                    d="M3 2L11 7L3 12L5.5 7L3 2Z"
                    fill="currentColor"
                    stroke="#0f172a"
                    strokeWidth="1"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>

              {/* Crisp Pointer SVG */}
              <svg
                className="remote-cursor-svg"
                width="22"
                height="24"
                viewBox="0 0 22 24"
                fill="none"
              >
                <path
                  d="M2.5 2L19.5 11.2L11.4 13.1L8.1 21L2.5 2Z"
                  fill={peer.color}
                  stroke="#ffffff"
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                />
              </svg>

              {/* Name & Activity Pill */}
              <div
                className="remote-cursor-badge"
                style={{
                  backgroundColor: peer.color,
                  boxShadow: `0 4px 14px ${peer.color}55`,
                }}
              >
                {peer.avatar ? (
                  <img src={peer.avatar} alt="" className="remote-cursor-avatar" />
                ) : (
                  <span className="remote-cursor-initial">{initials}</span>
                )}
                <span className="remote-cursor-name">{displayName}</span>
                {isSameAccount && (
                  <span className="remote-cursor-tag">Tab #{peer.sessionIndex}</span>
                )}
                {peer.action === 'dragging' && (
                  <span className="remote-cursor-tag">
                    {peer.draggingListId ? 'Đang di chuyển khung' : 'Đang kéo thẻ'}
                  </span>
                )}
                {peer.action === 'typing' && (
                  <span className="remote-cursor-tag">Đang nhập...</span>
                )}
                {!isSameRoute && (
                  <span className="remote-cursor-tag">Ở: {peer.pageTitle}</span>
                )}
              </div>
            </div>

            {/* Off-screen Directional Edge Indicator */}
            {isSameRoute && (
              <button
                type="button"
                ref={(el) => {
                  if (el) edgeElsRef.current.set(peer.socketId, el);
                  else edgeElsRef.current.delete(peer.socketId);
                }}
                className="remote-edge-indicator"
                style={{
                  opacity: 0,
                  pointerEvents: 'none',
                  borderColor: peer.color,
                  boxShadow: `0 4px 16px ${peer.color}44`,
                }}
                onClick={() => scrollToPeer(peer.socketId)}
                title={`Đi tới vị trí của ${displayName}`}
              >
                <span
                  ref={(el) => {
                    if (el) edgeArrowElsRef.current.set(peer.socketId, el);
                    else edgeArrowElsRef.current.delete(peer.socketId);
                  }}
                  className="remote-edge-arrow"
                  style={{ color: peer.color }}
                >
                  ➜
                </span>
                <span
                  className="remote-edge-dot"
                  style={{ backgroundColor: peer.color }}
                />
                <span>{displayName}</span>
              </button>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
};

export default LiveCursorsOverlay;
