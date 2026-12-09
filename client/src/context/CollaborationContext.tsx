import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import toast from 'react-hot-toast';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

export interface CursorAnchor {
  type: 'task' | 'list' | 'project' | 'canvas' | 'viewport';
  id?: string;
  relX?: number;
  relY?: number;
  canvasX?: number;
  canvasY?: number;
}

export interface CursorPayload {
  rx: number;
  ry: number;
  vx: number;
  vy: number;
  angle: number;
  speed: number;
  anchor?: CursorAnchor;
  scrollLeft?: number;
  scrollTop?: number;
  scrollRatioX?: number;
  scrollRatioY?: number;
  viewportW?: number;
  viewportH?: number;
  visible?: boolean;
}

export interface PresencePeer {
  socketId: string;
  userId: string;
  username: string;
  fullName: string;
  avatar: string | null;
  color: string;
  sessionIndex: number;
  route: string;
  projectId: string | null;
  pageTitle: string;
  cursor: CursorPayload | null;
  action: 'idle' | 'moving' | 'dragging' | 'typing' | 'clicking';
  draggingTaskId: string | null;
  draggingTaskContent: string | null;
  draggingListId: string | null;
  draggingListTitle: string | null;
  focusedListId: string | null;
  lastActiveAt: number;
}

export interface ClickRippleEvent {
  id: number;
  socketId: string;
  route: string;
  projectId: string | null;
  color: string;
  cursor: CursorPayload;
  createdAt: number;
}

export interface BoardUpdatedEvent {
  projectId: string;
  type: string;
  actorSocketId?: string;
  actorUserId?: string;
  payload?: any;
  timestamp: number;
}

export interface HiddenListsSyncEvent {
  projectId: string;
  hiddenListIds: string[];
  actorSocketId?: string | null;
  actorUserId?: string | null;
  actorName?: string | null;
  timestamp: number;
}

export interface LiveCursorState {
  socketId: string;
  route: string;
  projectId: string | null;
  cursor: CursorPayload;
  updatedAt: number;
}

interface CollaborationContextValue {
  connected: boolean;
  mySocketId: string | null;
  myColor: string;
  mySessionIndex: number;
  currentUserId: string | null;
  currentRoute: string;
  peers: PresencePeer[];
  sameRoutePeers: PresencePeer[];
  otherRoutePeers: PresencePeer[];
  cursorsRef: React.MutableRefObject<Map<string, LiveCursorState>>;
  ripplesRef: React.MutableRefObject<ClickRippleEvent[]>;
  followingSocketId: string | null;
  showCursors: boolean;
  showGlobalCursors: boolean;
  setShowCursors: (val: boolean) => void;
  setShowGlobalCursors: (val: boolean) => void;
  startFollowing: (socketId: string) => void;
  stopFollowing: () => void;
  setPageContext: (projectId: string | null, pageTitle: string) => void;
  emitDragState: (taskId: string | null, taskContent?: string | null) => void;
  emitDragListState: (listId: string | null, listTitle?: string | null) => void;
  emitTypingState: (listId: string | null) => void;
  emitScrollSync: (scrollLeft: number, scrollTop: number, scrollRatioX: number, scrollRatioY: number) => void;
  notifyProfileUpdated: (profile: { fullName?: string; username?: string; avatar?: string | null }) => void;
  subscribeBoardUpdate: (listener: (event: BoardUpdatedEvent) => void) => () => void;
  subscribeProjectsUpdate: (listener: (event: { actorSocketId?: string; timestamp: number }) => void) => () => void;
  subscribeProfileUpdate: (listener: (profile: { fullName?: string; username?: string; avatar?: string | null }) => void) => () => void;
  emitHiddenListsSync: (projectId: string, hiddenListIds: string[]) => void;
  requestHiddenListsSync: (projectId: string) => void;
  subscribeHiddenListsSync: (listener: (event: HiddenListsSyncEvent) => void) => () => void;
  refreshAuthConnection: () => void;
  invitePeerToCurrentBoard: (targetUserId: string, projectId: string, peerName: string) => Promise<void>;
}

const CollaborationContext = createContext<CollaborationContextValue | null>(null);

export const notifyAuthChanged = () => {
  window.dispatchEvent(new Event('notejob-auth-changed'));
};

function computeAnchor(clientX: number, clientY: number): CursorAnchor {
  const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
  if (el) {
    const taskEl = el.closest('[data-task-id]') as HTMLElement | null;
    if (taskEl) {
      const id = taskEl.getAttribute('data-task-id');
      const rect = taskEl.getBoundingClientRect();
      if (id && rect.width > 0 && rect.height > 0) {
        return {
          type: 'task',
          id,
          relX: (clientX - rect.left) / rect.width,
          relY: (clientY - rect.top) / rect.height,
        };
      }
    }

    const listEl = el.closest('[data-list-id]') as HTMLElement | null;
    if (listEl) {
      const id = listEl.getAttribute('data-list-id');
      const rect = listEl.getBoundingClientRect();
      if (id && rect.width > 0 && rect.height > 0) {
        return {
          type: 'list',
          id,
          relX: (clientX - rect.left) / rect.width,
          relY: (clientY - rect.top) / rect.height,
        };
      }
    }

    const projectEl = el.closest('[data-project-id]') as HTMLElement | null;
    if (projectEl) {
      const id = projectEl.getAttribute('data-project-id');
      const rect = projectEl.getBoundingClientRect();
      if (id && rect.width > 0 && rect.height > 0) {
        return {
          type: 'project',
          id,
          relX: (clientX - rect.left) / rect.width,
          relY: (clientY - rect.top) / rect.height,
        };
      }
    }

    const canvasEl = el.closest('.board-canvas') as HTMLElement | null;
    if (canvasEl) {
      const rect = canvasEl.getBoundingClientRect();
      return {
        type: 'canvas',
        canvasX: clientX - rect.left + canvasEl.scrollLeft,
        canvasY: clientY - rect.top + canvasEl.scrollTop,
      };
    }
  }

  return { type: 'viewport' };
}

function getActiveScrollMetrics() {
  const canvas = document.querySelector('.board-canvas') as HTMLElement | null;
  if (canvas) {
    const maxX = Math.max(1, canvas.scrollWidth - canvas.clientWidth);
    const maxY = Math.max(1, canvas.scrollHeight - canvas.clientHeight);
    return {
      scrollLeft: canvas.scrollLeft,
      scrollTop: canvas.scrollTop,
      scrollRatioX: canvas.scrollLeft / maxX,
      scrollRatioY: canvas.scrollTop / maxY,
    };
  }
  const doc = document.documentElement;
  const maxX = Math.max(1, doc.scrollWidth - window.innerWidth);
  const maxY = Math.max(1, doc.scrollHeight - window.innerHeight);
  return {
    scrollLeft: window.scrollX,
    scrollTop: window.scrollY,
    scrollRatioX: window.scrollX / maxX,
    scrollRatioY: window.scrollY / maxY,
  };
}

export const CollaborationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const location = useLocation();
  const navigate = useNavigate();

  const [authToken, setAuthToken] = useState<string | null>(() => localStorage.getItem('token'));
  const [currentUserId, setCurrentUserId] = useState<string | null>(() => {
    try {
      const u = localStorage.getItem('user');
      return u ? JSON.parse(u).id || null : null;
    } catch {
      return null;
    }
  });

  const [connected, setConnected] = useState(false);
  const [mySocketId, setMySocketId] = useState<string | null>(null);
  const [myColor, setMyColor] = useState('#38bdf8');
  const [mySessionIndex, setMySessionIndex] = useState(1);
  const [allSessions, setAllSessions] = useState<PresencePeer[]>([]);
  const [followingSocketId, setFollowingSocketId] = useState<string | null>(null);

  const [showCursors, setShowCursorsState] = useState<boolean>(() => {
    const saved = localStorage.getItem('collab_showCursors');
    return saved !== null ? saved === 'true' : true;
  });
  const [showGlobalCursors, setShowGlobalCursorsState] = useState<boolean>(() => {
    const saved = localStorage.getItem('collab_showGlobalCursors');
    return saved !== null ? saved === 'true' : true;
  });

  const socketRef = useRef<Socket | null>(null);
  const mySocketIdRef = useRef<string | null>(null);
  const followingRef = useRef<string | null>(null);
  const routeRef = useRef<string>(location.pathname);
  const pageContextRef = useRef<{ projectId: string | null; pageTitle: string }>({
    projectId: null,
    pageTitle: 'Trang chủ',
  });
  const cursorsRef = useRef<Map<string, LiveCursorState>>(new Map());
  const ripplesRef = useRef<ClickRippleEvent[]>([]);
  const rippleIdRef = useRef<number>(1);
  const boardListenersRef = useRef<Set<(e: BoardUpdatedEvent) => void>>(new Set());
  const projectsListenersRef = useRef<Set<(e: { actorSocketId?: string; timestamp: number }) => void>>(new Set());
  const profileListenersRef = useRef<Set<(p: { fullName?: string; username?: string; avatar?: string | null }) => void>>(new Set());
  const hiddenListsListenersRef = useRef<Set<(e: HiddenListsSyncEvent) => void>>(new Set());
  const isProgrammaticScrollRef = useRef<boolean>(false);

  useEffect(() => {
    followingRef.current = followingSocketId;
  }, [followingSocketId]);

  useEffect(() => {
    routeRef.current = location.pathname;
  }, [location.pathname]);

  const setShowCursors = useCallback((val: boolean) => {
    setShowCursorsState(val);
    localStorage.setItem('collab_showCursors', String(val));
  }, []);

  const setShowGlobalCursors = useCallback((val: boolean) => {
    setShowGlobalCursorsState(val);
    localStorage.setItem('collab_showGlobalCursors', String(val));
  }, []);

  const refreshAuthConnection = useCallback(() => {
    const token = localStorage.getItem('token');
    setAuthToken(token);
    try {
      const u = localStorage.getItem('user');
      setCurrentUserId(u ? JSON.parse(u).id || null : null);
    } catch {
      setCurrentUserId(null);
    }
  }, []);

  // Re-check auth token on navigation and custom auth events
  useEffect(() => {
    refreshAuthConnection();
  }, [location.pathname, refreshAuthConnection]);

  useEffect(() => {
    const handler = () => refreshAuthConnection();
    window.addEventListener('notejob-auth-changed', handler);
    window.addEventListener('storage', handler);
    return () => {
      window.removeEventListener('notejob-auth-changed', handler);
      window.removeEventListener('storage', handler);
    };
  }, [refreshAuthConnection]);

  // Attach x-socket-id header to all outgoing axios requests
  useEffect(() => {
    const interceptorId = axios.interceptors.request.use((config) => {
      if (mySocketIdRef.current) {
        config.headers = config.headers || {};
        config.headers['x-socket-id'] = mySocketIdRef.current;
      }
      return config;
    });
    return () => {
      axios.interceptors.request.eject(interceptorId);
    };
  }, []);

  // Main Socket.IO connection lifecycle
  useEffect(() => {
    if (!authToken) {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      setConnected(false);
      setMySocketId(null);
      mySocketIdRef.current = null;
      setAllSessions([]);
      setFollowingSocketId(null);
      cursorsRef.current.clear();
      return;
    }

    let storedUser: any = null;
    try {
      const raw = localStorage.getItem('user');
      if (raw) storedUser = JSON.parse(raw);
    } catch {
      storedUser = null;
    }

    const socket = io(API_URL, {
      auth: {
        token: authToken,
        user: storedUser,
      },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });

    socketRef.current = socket;

    const emitCurrentJoin = () => {
      const path = routeRef.current;
      const boardMatch = path.match(/^\/board\/([^/]+)/);
      const routeProjectId = boardMatch ? boardMatch[1] : null;
      const projectId = pageContextRef.current.projectId || routeProjectId;
      const pageTitle = path === '/'
        ? 'Trang chủ'
        : pageContextRef.current.pageTitle || 'Không gian làm việc';
      socket.emit('presence:join', {
        route: path,
        projectId,
        pageTitle,
      });
    };

    socket.on('connect', () => {
      setConnected(true);
      setMySocketId(socket.id || null);
      mySocketIdRef.current = socket.id || null;
      emitCurrentJoin();
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('presence:self', (info: { socketId: string; color: string; sessionIndex: number }) => {
      setMySocketId(info.socketId);
      mySocketIdRef.current = info.socketId;
      setMyColor(info.color);
      setMySessionIndex(info.sessionIndex);
    });

    socket.on('presence:roster', (roster: PresencePeer[]) => {
      setAllSessions(roster);
      const now = performance.now();
      const activeIds = new Set<string>();
      for (const peer of roster) {
        activeIds.add(peer.socketId);
        if (peer.socketId === mySocketIdRef.current) continue;
        const existing = cursorsRef.current.get(peer.socketId);
        if (!peer.cursor || peer.cursor.visible === false) {
          if (existing && existing.route !== peer.route) {
            cursorsRef.current.delete(peer.socketId);
          }
        } else if (!existing || existing.route !== peer.route) {
          cursorsRef.current.set(peer.socketId, {
            socketId: peer.socketId,
            route: peer.route,
            projectId: peer.projectId,
            cursor: peer.cursor,
            updatedAt: now,
          });
        }
      }
      // Clean stale cursors
      for (const id of cursorsRef.current.keys()) {
        if (!activeIds.has(id)) {
          cursorsRef.current.delete(id);
        }
      }
      // Stop following if peer left
      if (followingRef.current && !activeIds.has(followingRef.current)) {
        setFollowingSocketId(null);
      }
    });

    socket.on('presence:peer_left', ({ socketId }: { socketId: string }) => {
      cursorsRef.current.delete(socketId);
      if (followingRef.current === socketId) {
        setFollowingSocketId(null);
        toast('Người bạn đang theo dõi đã rời khỏi trang', { icon: '👋' });
      }
    });

    socket.on('presence:peer_navigated', (info: {
      socketId: string;
      userId: string;
      username: string;
      fullName: string;
      route: string;
      projectId: string | null;
      pageTitle: string;
    }) => {
      if (followingRef.current === info.socketId && info.route && info.route !== routeRef.current) {
        if (info.route === '/' || info.route.startsWith('/board/')) {
          navigate(info.route);
          toast(`Đang đi theo ${info.fullName || info.username} tới ${info.pageTitle}`, {
            id: 'follow-nav',
            duration: 2000,
          });
        }
      }
    });

    socket.on('cursor:update', (data: {
      socketId: string;
      userId: string;
      route: string;
      projectId: string | null;
      cursor: CursorPayload;
    }) => {
      if (data.socketId === mySocketIdRef.current) return;
      cursorsRef.current.set(data.socketId, {
        socketId: data.socketId,
        route: data.route,
        projectId: data.projectId,
        cursor: data.cursor,
        updatedAt: performance.now(),
      });
    });

    socket.on('cursor:click', (data: {
      socketId: string;
      route: string;
      projectId: string | null;
      color: string;
      cursor: CursorPayload;
    }) => {
      if (data.socketId === mySocketIdRef.current) return;
      ripplesRef.current.push({
        id: rippleIdRef.current++,
        socketId: data.socketId,
        route: data.route,
        projectId: data.projectId,
        color: data.color,
        cursor: data.cursor,
        createdAt: performance.now(),
      });
      if (ripplesRef.current.length > 40) {
        ripplesRef.current.shift();
      }
    });

    socket.on('cursor:leave', ({ socketId }: { socketId: string }) => {
      const existing = cursorsRef.current.get(socketId);
      if (existing) {
        existing.cursor = { ...existing.cursor, visible: false };
      }
    });

    socket.on('activity:updated', (data: {
      socketId: string;
      action: PresencePeer['action'];
      draggingTaskId: string | null;
      draggingTaskContent: string | null;
      draggingListId: string | null;
      draggingListTitle: string | null;
      focusedListId: string | null;
    }) => {
      setAllSessions((prev) =>
        prev.map((p) =>
          p.socketId === data.socketId
            ? {
                ...p,
                action: data.action,
                draggingTaskId: data.draggingTaskId,
                draggingTaskContent: data.draggingTaskContent,
                draggingListId: data.draggingListId,
                draggingListTitle: data.draggingListTitle,
                focusedListId: data.focusedListId,
              }
            : p
        )
      );
    });

    socket.on('scroll:synced', (data: {
      socketId: string;
      route: string;
      scrollLeft: number;
      scrollTop: number;
      scrollRatioX: number;
      scrollRatioY: number;
    }) => {
      if (followingRef.current !== data.socketId) return;
      if (data.route !== routeRef.current) return;

      isProgrammaticScrollRef.current = true;
      const canvas = document.querySelector('.board-canvas') as HTMLElement | null;
      if (canvas) {
        const maxX = Math.max(0, canvas.scrollWidth - canvas.clientWidth);
        const targetLeft = maxX > 0 ? Math.min(maxX, data.scrollLeft) : 0;
        canvas.scrollTo({ left: targetLeft, behavior: 'auto' });
      } else {
        window.scrollTo({ left: data.scrollLeft, top: data.scrollTop, behavior: 'auto' });
      }
      window.setTimeout(() => {
        isProgrammaticScrollRef.current = false;
      }, 60);
    });

    socket.on('board:updated', (event: BoardUpdatedEvent) => {
      for (const listener of boardListenersRef.current) {
        listener(event);
      }
    });

    socket.on('board:hidden_lists_synced', (event: HiddenListsSyncEvent) => {
      for (const listener of hiddenListsListenersRef.current) {
        listener(event);
      }
    });

    socket.on('projects:updated', (event: { actorSocketId?: string; timestamp: number }) => {
      for (const listener of projectsListenersRef.current) {
        listener(event);
      }
    });

    socket.on('profile:updated', (profile: { fullName?: string; username?: string; avatar?: string | null }) => {
      try {
        const raw = localStorage.getItem('user');
        if (raw) {
          const parsed = JSON.parse(raw);
          const merged = {
            ...parsed,
            ...(profile.fullName !== undefined ? { fullName: profile.fullName } : {}),
            ...(profile.username !== undefined ? { username: profile.username } : {}),
            ...(profile.avatar !== undefined ? { avatar: profile.avatar } : {}),
          };
          localStorage.setItem('user', JSON.stringify(merged));
        }
      } catch {
        // ignore storage errors
      }
      for (const listener of profileListenersRef.current) {
        listener(profile);
      }
    });

    socket.on('invite:received', (payload: {
      inviteId: string;
      projectId: string;
      projectName: string;
      fromUser: { id: string; username: string; fullName: string; avatar: string | null };
    }) => {
      toast(
        (t) => (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', minWidth: '240px' }}>
            <div style={{ fontSize: '13px', lineHeight: 1.4 }}>
              <strong>{payload.fromUser.fullName || payload.fromUser.username}</strong> mời bạn cùng làm việc trong{' '}
              <strong>{payload.projectName}</strong>
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                onClick={async () => {
                  toast.dismiss(t.id);
                  try {
                    const token = localStorage.getItem('token');
                    await axios.post(
                      `${API_URL}/api/social/projects/accept-invite`,
                      { id: payload.inviteId },
                      { headers: { Authorization: `Bearer ${token}` } }
                    );
                    toast.success(`Đã tham gia ${payload.projectName}!`);
                    navigate(`/board/${payload.projectId}`);
                  } catch {
                    toast.error('Không thể tham gia dự án');
                  }
                }}
                style={{
                  background: '#4F46E5',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '6px',
                  padding: '6px 12px',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Tham gia ngay
              </button>
              <button
                onClick={() => toast.dismiss(t.id)}
                style={{
                  background: 'transparent',
                  color: '#94a3b8',
                  border: '1px solid #334155',
                  borderRadius: '6px',
                  padding: '6px 10px',
                  fontSize: '12px',
                  cursor: 'pointer',
                }}
              >
                Để sau
              </button>
            </div>
          </div>
        ),
        { duration: 10000 }
      );
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [authToken, navigate]);

  // Emit presence:join when route changes
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !connected) return;
    const path = location.pathname;
    const boardMatch = path.match(/^\/board\/([^/]+)/);
    const routeProjectId = boardMatch ? boardMatch[1] : null;
    if (!routeProjectId) {
      pageContextRef.current = {
        projectId: null,
        pageTitle: path === '/' ? 'Trang chủ' : 'NoteJob',
      };
    } else if (pageContextRef.current.projectId !== routeProjectId) {
      pageContextRef.current = {
        projectId: routeProjectId,
        pageTitle: 'Không gian làm việc',
      };
    }
    socket.emit('presence:join', {
      route: path,
      projectId: pageContextRef.current.projectId,
      pageTitle: pageContextRef.current.pageTitle,
    });
  }, [location.pathname, connected]);

  const setPageContext = useCallback((projectId: string | null, pageTitle: string) => {
    pageContextRef.current = { projectId, pageTitle };
    const socket = socketRef.current;
    if (socket && socket.connected) {
      socket.emit('presence:join', {
        route: routeRef.current,
        projectId,
        pageTitle,
      });
    }
  }, []);

  // Global high-frequency pointer + click + leave tracking
  useEffect(() => {
    if (!authToken) return;

    let lastEmitTime = 0;
    let lastSampleTime = 0;
    let lastX = 0;
    let lastY = 0;
    let smoothVx = 0;
    let smoothVy = 0;
    let smoothAngle = 0;
    let settleTimer: number | null = null;

    const buildPayload = (clientX: number, clientY: number, vx: number, vy: number, angle: number, speed: number): CursorPayload => {
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      const scroll = getActiveScrollMetrics();
      return {
        rx: clientX / vw,
        ry: clientY / vh,
        vx,
        vy,
        angle,
        speed,
        anchor: computeAnchor(clientX, clientY),
        scrollLeft: scroll.scrollLeft,
        scrollTop: scroll.scrollTop,
        scrollRatioX: scroll.scrollRatioX,
        scrollRatioY: scroll.scrollRatioY,
        viewportW: vw,
        viewportH: vh,
        visible: true,
      };
    };

    const handlePointerMove = (e: PointerEvent) => {
      const socket = socketRef.current;
      if (!socket || !socket.connected) return;

      const now = performance.now();
      const dt = Math.max(1, now - lastSampleTime);

      if (lastSampleTime > 0 && dt < 250) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        const instVx = (dx / dt) * 1000;
        const instVy = (dy / dt) * 1000;
        smoothVx = smoothVx * 0.55 + instVx * 0.45;
        smoothVy = smoothVy * 0.55 + instVy * 0.45;
      } else {
        smoothVx = 0;
        smoothVy = 0;
      }

      lastX = e.clientX;
      lastY = e.clientY;
      lastSampleTime = now;

      const speed = Math.hypot(smoothVx, smoothVy);
      if (speed > 25) {
        smoothAngle = (Math.atan2(smoothVy, smoothVx) * 180) / Math.PI;
      }

      if (now - lastEmitTime >= 32) {
        lastEmitTime = now;
        socket.emit('cursor:move', buildPayload(e.clientX, e.clientY, smoothVx, smoothVy, smoothAngle, speed));
      }

      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
      }
      settleTimer = window.setTimeout(() => {
        if (socketRef.current?.connected) {
          socketRef.current.emit('cursor:move', buildPayload(lastX, lastY, 0, 0, smoothAngle, 0));
        }
      }, 120);
    };

    const handlePointerDown = (e: PointerEvent) => {
      const socket = socketRef.current;
      if (!socket || !socket.connected) return;
      socket.emit('cursor:click', buildPayload(e.clientX, e.clientY, 0, 0, smoothAngle, 0));
    };

    const handleLeave = () => {
      const socket = socketRef.current;
      if (socket && socket.connected) {
        socket.emit('cursor:leave');
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerdown', handlePointerDown, { passive: true });
    document.addEventListener('mouseleave', handleLeave);
    window.addEventListener('blur', handleLeave);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('mouseleave', handleLeave);
      window.removeEventListener('blur', handleLeave);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
    };
  }, [authToken]);

  const emitDragState = useCallback((taskId: string | null, taskContent?: string | null) => {
    const socket = socketRef.current;
    if (!socket || !socket.connected) return;
    socket.emit('activity:update', {
      action: taskId ? 'dragging' : 'moving',
      draggingTaskId: taskId,
      draggingTaskContent: taskContent || null,
    });
  }, []);

  const emitDragListState = useCallback((listId: string | null, listTitle?: string | null) => {
    const socket = socketRef.current;
    if (!socket || !socket.connected) return;
    socket.emit('activity:update', {
      action: listId ? 'dragging' : 'moving',
      draggingListId: listId,
      draggingListTitle: listTitle || null,
    });
  }, []);

  const emitTypingState = useCallback((listId: string | null) => {
    const socket = socketRef.current;
    if (!socket || !socket.connected) return;
    socket.emit('activity:update', {
      action: listId ? 'typing' : 'idle',
      focusedListId: listId,
    });
  }, []);

  const lastScrollEmitRef = useRef<number>(0);
  const emitScrollSync = useCallback((scrollLeft: number, scrollTop: number, scrollRatioX: number, scrollRatioY: number) => {
    if (isProgrammaticScrollRef.current) return;
    const socket = socketRef.current;
    if (!socket || !socket.connected) return;
    const now = performance.now();
    if (now - lastScrollEmitRef.current < 45) return;
    lastScrollEmitRef.current = now;
    socket.emit('scroll:sync', { scrollLeft, scrollTop, scrollRatioX, scrollRatioY });
  }, []);

  const notifyProfileUpdated = useCallback((profile: { fullName?: string; username?: string; avatar?: string | null }) => {
    const socket = socketRef.current;
    if (socket && socket.connected) {
      socket.emit('presence:update_profile', profile);
    }
  }, []);

  const subscribeBoardUpdate = useCallback((listener: (event: BoardUpdatedEvent) => void) => {
    boardListenersRef.current.add(listener);
    return () => {
      boardListenersRef.current.delete(listener);
    };
  }, []);

  const subscribeProjectsUpdate = useCallback((listener: (event: { actorSocketId?: string; timestamp: number }) => void) => {
    projectsListenersRef.current.add(listener);
    return () => {
      projectsListenersRef.current.delete(listener);
    };
  }, []);

  const subscribeProfileUpdate = useCallback((listener: (profile: { fullName?: string; username?: string; avatar?: string | null }) => void) => {
    profileListenersRef.current.add(listener);
    return () => {
      profileListenersRef.current.delete(listener);
    };
  }, []);

  const emitHiddenListsSync = useCallback((projectId: string, hiddenListIds: string[]) => {
    const socket = socketRef.current;
    if (!socket || !socket.connected || !projectId) return;
    socket.emit('board:hidden_lists_sync', { projectId, hiddenListIds });
  }, []);

  const requestHiddenListsSync = useCallback((projectId: string) => {
    const socket = socketRef.current;
    if (!socket || !socket.connected || !projectId) return;
    socket.emit('board:hidden_lists_request', { projectId });
  }, []);

  const subscribeHiddenListsSync = useCallback((listener: (event: HiddenListsSyncEvent) => void) => {
    hiddenListsListenersRef.current.add(listener);
    return () => {
      hiddenListsListenersRef.current.delete(listener);
    };
  }, []);

  const startFollowing = useCallback((socketId: string) => {
    const target = allSessions.find((s) => s.socketId === socketId);
    if (!target) return;
    setFollowingSocketId(socketId);
    toast.success(`Đang theo dõi ${target.fullName || target.username}`);
    if (target.route && target.route !== routeRef.current) {
      if (target.route === '/' || target.route.startsWith('/board/')) {
        navigate(target.route);
      }
    }
  }, [allSessions, navigate]);

  const stopFollowing = useCallback(() => {
    setFollowingSocketId(null);
    toast('Đã dừng theo dõi', { duration: 1500 });
  }, []);

  const invitePeerToCurrentBoard = useCallback(async (targetUserId: string, projectId: string, peerName: string) => {
    try {
      const token = localStorage.getItem('token');
      await axios.post(
        `${API_URL}/api/board/project/invite`,
        { projectId, targetUserId },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      toast.success(`Đã gửi lời mời trực tiếp tới ${peerName}!`);
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Không thể gửi lời mời');
    }
  }, []);

  const peers = allSessions.filter((s) => s.socketId !== mySocketId);
  const sameRoutePeers = peers.filter((s) => s.route === location.pathname);
  const otherRoutePeers = peers.filter((s) => s.route !== location.pathname);

  return (
    <CollaborationContext.Provider
      value={{
        connected,
        mySocketId,
        myColor,
        mySessionIndex,
        currentUserId,
        currentRoute: location.pathname,
        peers,
        sameRoutePeers,
        otherRoutePeers,
        cursorsRef,
        ripplesRef,
        followingSocketId,
        showCursors,
        showGlobalCursors,
        setShowCursors,
        setShowGlobalCursors,
        startFollowing,
        stopFollowing,
        setPageContext,
        emitDragState,
        emitDragListState,
        emitTypingState,
        emitScrollSync,
        notifyProfileUpdated,
        subscribeBoardUpdate,
        subscribeProjectsUpdate,
        subscribeProfileUpdate,
        emitHiddenListsSync,
        requestHiddenListsSync,
        subscribeHiddenListsSync,
        refreshAuthConnection,
        invitePeerToCurrentBoard,
      }}
    >
      {children}
    </CollaborationContext.Provider>
  );
};

export const useCollaboration = (): CollaborationContextValue => {
  const ctx = useContext(CollaborationContext);
  if (!ctx) {
    throw new Error('useCollaboration must be used inside CollaborationProvider');
  }
  return ctx;
};
