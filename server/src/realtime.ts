import { Server as HttpServer } from 'http';
import { Server, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

const JWT_SECRET = process.env.JWT_SECRET || 'secret';

const CURSOR_COLORS = [
  '#38bdf8', // sky
  '#f472b6', // pink
  '#34d399', // emerald
  '#fbbf24', // amber
  '#a78bfa', // violet
  '#fb7185', // rose
  '#2dd4bf', // teal
  '#fb923c', // orange
  '#60a5fa', // blue
  '#c084fc', // purple
  '#4ade80', // green
  '#facc15', // yellow
];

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

export interface PresenceSession {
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

let ioInstance: Server | null = null;
const sessions = new Map<string, PresenceSession>();
const boardSharedHiddenLists = new Map<string, string[]>();

function pickColor(): string {
  const usedCounts = new Map<string, number>();
  for (const color of CURSOR_COLORS) {
    usedCounts.set(color, 0);
  }
  for (const session of sessions.values()) {
    usedCounts.set(session.color, (usedCounts.get(session.color) || 0) + 1);
  }
  let bestColor = CURSOR_COLORS[0];
  let minCount = Infinity;
  for (const color of CURSOR_COLORS) {
    const count = usedCounts.get(color) || 0;
    if (count < minCount) {
      minCount = count;
      bestColor = color;
    }
  }
  return bestColor;
}

function pickSessionIndex(userId: string): number {
  const usedIndices = new Set<number>();
  for (const session of sessions.values()) {
    if (session.userId === userId) {
      usedIndices.add(session.sessionIndex);
    }
  }
  let idx = 1;
  while (usedIndices.has(idx)) {
    idx++;
  }
  return idx;
}

function broadcastRoster() {
  if (!ioInstance) return;
  const roster = Array.from(sessions.values());
  ioInstance.to('global:presence').emit('presence:roster', roster);
}

function clamp(val: unknown, min: number, max: number, fallback = 0): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeCursor(raw: any): CursorPayload | null {
  if (!raw || typeof raw !== 'object') return null;

  let anchor: CursorAnchor | undefined;
  if (raw.anchor && typeof raw.anchor === 'object') {
    const allowedTypes = new Set(['task', 'list', 'project', 'canvas', 'viewport']);
    if (allowedTypes.has(raw.anchor.type)) {
      anchor = {
        type: raw.anchor.type,
        id: typeof raw.anchor.id === 'string' ? raw.anchor.id.slice(0, 120) : undefined,
        relX: typeof raw.anchor.relX === 'number' ? clamp(raw.anchor.relX, -0.5, 1.5, 0.5) : undefined,
        relY: typeof raw.anchor.relY === 'number' ? clamp(raw.anchor.relY, -0.5, 1.5, 0.5) : undefined,
        canvasX: typeof raw.anchor.canvasX === 'number' ? clamp(raw.anchor.canvasX, -5000, 50000, 0) : undefined,
        canvasY: typeof raw.anchor.canvasY === 'number' ? clamp(raw.anchor.canvasY, -5000, 50000, 0) : undefined,
      };
    }
  }

  return {
    rx: clamp(raw.rx, -0.2, 1.2, 0.5),
    ry: clamp(raw.ry, -0.2, 1.2, 0.5),
    vx: clamp(raw.vx, -10000, 10000, 0),
    vy: clamp(raw.vy, -10000, 10000, 0),
    angle: clamp(raw.angle, -360, 360, 0),
    speed: clamp(raw.speed, 0, 20000, 0),
    anchor,
    scrollLeft: typeof raw.scrollLeft === 'number' ? clamp(raw.scrollLeft, 0, 100000, 0) : undefined,
    scrollTop: typeof raw.scrollTop === 'number' ? clamp(raw.scrollTop, 0, 100000, 0) : undefined,
    scrollRatioX: typeof raw.scrollRatioX === 'number' ? clamp(raw.scrollRatioX, 0, 1, 0) : undefined,
    scrollRatioY: typeof raw.scrollRatioY === 'number' ? clamp(raw.scrollRatioY, 0, 1, 0) : undefined,
    viewportW: typeof raw.viewportW === 'number' ? clamp(raw.viewportW, 100, 10000, 1280) : undefined,
    viewportH: typeof raw.viewportH === 'number' ? clamp(raw.viewportH, 100, 10000, 720) : undefined,
    visible: raw.visible !== false,
  };
}

export function initRealtime(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST', 'PUT', 'DELETE'],
    },
    pingInterval: 20000,
    pingTimeout: 25000,
  });

  ioInstance = io;

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token || typeof token !== 'string') {
        return next(new Error('Unauthorized: Missing token'));
      }
      const payload = jwt.verify(token, JWT_SECRET) as { userId: string };
      if (!payload?.userId) {
        return next(new Error('Unauthorized: Invalid token'));
      }

      const fallbackUser = socket.handshake.auth?.user || {};
      let dbUser: { id: string; username: string; fullName: string; avatar: string | null } | null = null;
      try {
        dbUser = await prisma.user.findUnique({
          where: { id: payload.userId },
          select: { id: true, username: true, fullName: true, avatar: true },
        });
      } catch (dbErr) {
        console.warn('[Realtime] User DB lookup failed, using auth fallback:', dbErr);
      }

      socket.data.user = {
        id: payload.userId,
        username: dbUser?.username || fallbackUser.username || 'user',
        fullName: dbUser?.fullName || fallbackUser.fullName || fallbackUser.username || 'Người dùng',
        avatar: dbUser?.avatar ?? fallbackUser.avatar ?? null,
      };
      next();
    } catch (err) {
      next(new Error('Unauthorized: Invalid token'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const user = socket.data.user as {
      id: string;
      username: string;
      fullName: string;
      avatar: string | null;
    };

    const color = pickColor();
    const sessionIndex = pickSessionIndex(user.id);

    const session: PresenceSession = {
      socketId: socket.id,
      userId: user.id,
      username: user.username,
      fullName: user.fullName,
      avatar: user.avatar,
      color,
      sessionIndex,
      route: '/',
      projectId: null,
      pageTitle: 'Trang chủ',
      cursor: null,
      action: 'idle',
      draggingTaskId: null,
      draggingTaskContent: null,
      draggingListId: null,
      draggingListTitle: null,
      focusedListId: null,
      lastActiveAt: Date.now(),
    };

    sessions.set(socket.id, session);

    socket.join('global:presence');
    socket.join(`user:${user.id}`);
    socket.join('page:/');

    // Tell this client its own identity (color, sessionIndex, socketId)
    socket.emit('presence:self', {
      socketId: socket.id,
      color,
      sessionIndex,
    });

    broadcastRoster();

    socket.on('presence:join', (payload: { route?: string; projectId?: string | null; pageTitle?: string }) => {
      const current = sessions.get(socket.id);
      if (!current) return;

      const nextRoute = typeof payload?.route === 'string' && payload.route.startsWith('/')
        ? payload.route.slice(0, 200)
        : '/';
      const nextProjectId = typeof payload?.projectId === 'string' && payload.projectId.length > 0
        ? payload.projectId.slice(0, 100)
        : null;
      const nextPageTitle = typeof payload?.pageTitle === 'string' && payload.pageTitle.trim().length > 0
        ? payload.pageTitle.trim().slice(0, 120)
        : (nextRoute === '/' ? 'Trang chủ' : 'Không gian làm việc');

      const routeChanged = current.route !== nextRoute || current.projectId !== nextProjectId;

      if (routeChanged) {
        socket.leave(`page:${current.route}`);
        if (current.projectId) {
          socket.leave(`board:${current.projectId}`);
        }
        socket.join(`page:${nextRoute}`);
        if (nextProjectId) {
          socket.join(`board:${nextProjectId}`);
        }
        current.route = nextRoute;
        current.projectId = nextProjectId;
        current.cursor = null;
        current.draggingTaskId = null;
        current.draggingTaskContent = null;
        current.draggingListId = null;
        current.draggingListTitle = null;
        current.focusedListId = null;
        current.action = 'idle';
      }

      current.pageTitle = nextPageTitle;
      current.lastActiveAt = Date.now();

      broadcastRoster();

      if (routeChanged) {
        socket.to('global:presence').emit('presence:peer_navigated', {
          socketId: socket.id,
          userId: current.userId,
          username: current.username,
          fullName: current.fullName,
          color: current.color,
          route: current.route,
          projectId: current.projectId,
          pageTitle: current.pageTitle,
        });
      }
    });

    socket.on('presence:update_profile', (payload: { fullName?: string; username?: string; avatar?: string | null }) => {
      const current = sessions.get(socket.id);
      if (!current) return;
      if (typeof payload?.fullName === 'string' && payload.fullName.trim()) {
        current.fullName = payload.fullName.trim().slice(0, 80);
      }
      if (typeof payload?.username === 'string' && payload.username.trim()) {
        current.username = payload.username.trim().slice(0, 50);
      }
      if (payload?.avatar !== undefined) {
        current.avatar = payload.avatar;
      }
      broadcastRoster();
    });

    socket.on('cursor:move', (rawCursor: any) => {
      const current = sessions.get(socket.id);
      if (!current) return;
      const cursor = sanitizeCursor(rawCursor);
      if (!cursor) return;

      current.cursor = cursor;
      current.lastActiveAt = Date.now();
      if (current.action === 'idle' || current.action === 'clicking') {
        current.action = 'moving';
      }

      socket.volatile.to('global:presence').emit('cursor:update', {
        socketId: socket.id,
        userId: current.userId,
        route: current.route,
        projectId: current.projectId,
        cursor,
      });
    });

    socket.on('cursor:click', (rawClick: any) => {
      const current = sessions.get(socket.id);
      if (!current) return;
      const cursor = sanitizeCursor(rawClick);
      if (!cursor) return;

      current.cursor = cursor;
      current.lastActiveAt = Date.now();

      socket.to('global:presence').emit('cursor:click', {
        socketId: socket.id,
        userId: current.userId,
        route: current.route,
        projectId: current.projectId,
        color: current.color,
        cursor,
      });
    });

    socket.on('cursor:leave', () => {
      const current = sessions.get(socket.id);
      if (!current) return;
      if (current.cursor) {
        current.cursor = { ...current.cursor, visible: false };
      }
      current.action = 'idle';
      socket.to('global:presence').emit('cursor:leave', {
        socketId: socket.id,
      });
    });

    socket.on('scroll:sync', (payload: { scrollLeft?: number; scrollTop?: number; scrollRatioX?: number; scrollRatioY?: number }) => {
      const current = sessions.get(socket.id);
      if (!current) return;
      const scrollData = {
        socketId: socket.id,
        route: current.route,
        projectId: current.projectId,
        scrollLeft: clamp(payload?.scrollLeft, 0, 100000, 0),
        scrollTop: clamp(payload?.scrollTop, 0, 100000, 0),
        scrollRatioX: clamp(payload?.scrollRatioX, 0, 1, 0),
        scrollRatioY: clamp(payload?.scrollRatioY, 0, 1, 0),
      };
      socket.volatile.to(`page:${current.route}`).emit('scroll:synced', scrollData);
    });

    socket.on('activity:update', (payload: {
      action?: 'idle' | 'moving' | 'dragging' | 'typing' | 'clicking';
      draggingTaskId?: string | null;
      draggingTaskContent?: string | null;
      draggingListId?: string | null;
      draggingListTitle?: string | null;
      focusedListId?: string | null;
    }) => {
      const current = sessions.get(socket.id);
      if (!current) return;
      if (payload.action) current.action = payload.action;
      if (payload.draggingTaskId !== undefined) {
        current.draggingTaskId = payload.draggingTaskId;
      }
      if (payload.draggingTaskContent !== undefined) {
        current.draggingTaskContent = payload.draggingTaskContent
          ? String(payload.draggingTaskContent).slice(0, 80)
          : null;
      }
      if (payload.draggingListId !== undefined) {
        current.draggingListId = payload.draggingListId;
      }
      if (payload.draggingListTitle !== undefined) {
        current.draggingListTitle = payload.draggingListTitle
          ? String(payload.draggingListTitle).slice(0, 80)
          : null;
      }
      if (payload.focusedListId !== undefined) {
        current.focusedListId = payload.focusedListId;
      }
      current.lastActiveAt = Date.now();

      socket.to('global:presence').emit('activity:updated', {
        socketId: socket.id,
        action: current.action,
        draggingTaskId: current.draggingTaskId,
        draggingTaskContent: current.draggingTaskContent,
        draggingListId: current.draggingListId,
        draggingListTitle: current.draggingListTitle,
        focusedListId: current.focusedListId,
      });
    });

    socket.on('board:hidden_lists_sync', (payload: { projectId?: string; hiddenListIds?: string[] }) => {
      const current = sessions.get(socket.id);
      if (!current || !payload?.projectId || !Array.isArray(payload.hiddenListIds)) return;
      const projectId = String(payload.projectId).slice(0, 100);
      const cleanIds = payload.hiddenListIds
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
        .slice(0, 200);
      boardSharedHiddenLists.set(projectId, cleanIds);
      socket.to(`board:${projectId}`).emit('board:hidden_lists_synced', {
        projectId,
        hiddenListIds: cleanIds,
        actorSocketId: socket.id,
        actorUserId: current.userId,
        actorName: current.fullName || current.username,
        timestamp: Date.now(),
      });
    });

    socket.on('board:hidden_lists_request', (payload: { projectId?: string }) => {
      if (!payload?.projectId) return;
      const projectId = String(payload.projectId).slice(0, 100);
      const saved = boardSharedHiddenLists.get(projectId);
      if (saved) {
        socket.emit('board:hidden_lists_synced', {
          projectId,
          hiddenListIds: saved,
          actorSocketId: null,
          actorUserId: null,
          actorName: null,
          timestamp: Date.now(),
        });
      }
    });

    socket.on('disconnect', () => {
      sessions.delete(socket.id);
      io.to('global:presence').emit('presence:peer_left', { socketId: socket.id });
      broadcastRoster();
    });
  });

  return io;
}

export function emitBoardUpdated(
  projectId: string,
  event: { type: string; actorSocketId?: string; actorUserId?: string; payload?: any }
) {
  if (!ioInstance || !projectId) return;
  ioInstance.to(`board:${projectId}`).emit('board:updated', {
    projectId,
    ...event,
    timestamp: Date.now(),
  });
}

export function emitProjectsUpdated(userIds: string[], actorSocketId?: string) {
  if (!ioInstance) return;
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  for (const uid of uniqueIds) {
    ioInstance.to(`user:${uid}`).emit('projects:updated', {
      actorSocketId,
      timestamp: Date.now(),
    });
  }
}

export function emitInviteReceived(
  targetUserId: string,
  payload: {
    inviteId: string;
    projectId: string;
    projectName: string;
    fromUser: { id: string; username: string; fullName: string; avatar: string | null };
  }
) {
  if (!ioInstance || !targetUserId) return;
  ioInstance.to(`user:${targetUserId}`).emit('invite:received', payload);
}

export function emitProfileUpdated(
  userId: string,
  profile: { fullName?: string; username?: string; avatar?: string | null }
) {
  if (!ioInstance || !userId) return;
  let updatedAny = false;
  for (const session of sessions.values()) {
    if (session.userId === userId) {
      if (profile.fullName !== undefined) session.fullName = profile.fullName;
      if (profile.username !== undefined) session.username = profile.username;
      if (profile.avatar !== undefined) session.avatar = profile.avatar;
      updatedAny = true;
    }
  }
  if (updatedAny) {
    broadcastRoster();
  }
  ioInstance.to(`user:${userId}`).emit('profile:updated', profile);
}
