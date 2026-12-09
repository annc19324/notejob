import { Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { AuthRequest } from '../middleware/auth';
import { emitBoardUpdated, emitInviteReceived, emitProjectsUpdated } from '../realtime';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

function getActorSocketId(req: AuthRequest): string | undefined {
  const header = req.headers['x-socket-id'];
  return typeof header === 'string' && header.trim() ? header.trim() : undefined;
}

async function getProjectParticipantIds(projectId: string): Promise<string[]> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      userId: true,
      members: {
        where: { status: 'ACCEPTED' },
        select: { userId: true }
      }
    }
  });
  if (!project) return [];
  return [project.userId, ...project.members.map(m => m.userId)];
}

export const getBoardData = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const projectId = req.query.projectId as string | undefined;

    const accessFilter = {
      OR: [
        { userId },
        { members: { some: { userId, status: 'ACCEPTED' } } }
      ]
    };

    // Auto-create a default project if user has none (owned or shared)
    const existingProjectsCount = await prisma.project.count({ where: accessFilter });
    if (existingProjectsCount === 0) {
      await prisma.project.create({
        data: {
          name: 'Không gian làm việc đầu tiên',
          userId,
          lists: {
            create: [
              { title: 'Cần làm', order: 0 },
              { title: 'Đang làm', order: 1 },
              { title: 'Đã xong', order: 2 }
            ]
          }
        }
      });
    }

    const allProjects = await prisma.project.findMany({
      where: accessFilter,
      include: {
        user: { select: { id: true, username: true, fullName: true } }
      },
      orderBy: { createdAt: 'asc' }
    });

    const boardInclude = {
      user: { select: { id: true, username: true, fullName: true } },
      lists: {
        orderBy: [{ order: 'asc' as const }, { createdAt: 'asc' as const }],
        include: {
          tasks: {
            orderBy: [{ order: 'asc' as const }, { createdAt: 'asc' as const }],
            include: { activities: { orderBy: { createdAt: 'desc' as const } } }
          }
        }
      }
    };

    let currentProject;
    if (projectId) {
      currentProject = await prisma.project.findFirst({
        where: { id: projectId, ...accessFilter },
        include: boardInclude
      });
    }

    if (!currentProject) {
      currentProject = await prisma.project.findFirst({
        where: accessFilter,
        orderBy: { createdAt: 'asc' },
        include: boardInclude
      });
    }

    res.json({ currentProject, allProjects });
  } catch (error) {
    console.error('getBoardData Error:', error);
    res.status(500).json({ error: 'Server error' });
  }
};

export const createProject = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const { name } = req.body;

    const project = await prisma.project.create({
      data: {
        name,
        userId,
        lists: {
          create: [
            { title: 'Cần làm', order: 0 },
            { title: 'Đang làm', order: 1 },
            { title: 'Đã xong', order: 2 }
          ]
        }
      }
    });

    emitProjectsUpdated([userId], getActorSocketId(req));
    res.json(project);
  } catch (error) {
    console.error('createProject Error:', error);
    res.status(500).json({ error: 'Server error' });
  }
};

export const createTask = async (req: AuthRequest, res: Response) => {
  try {
    const { id, listId, content } = req.body;
    const tasksCount = await prisma.task.count({ where: { listId } });

    const task = await prisma.task.create({
      data: {
        id: id || undefined,
        content,
        listId,
        order: tasksCount,
        activities: {
          create: [{ content: 'Đã tạo thẻ' }]
        }
      },
      include: {
        activities: true,
        list: { select: { projectId: true } }
      }
    });

    emitBoardUpdated(task.list.projectId, {
      type: 'task:created',
      actorSocketId: getActorSocketId(req),
      actorUserId: req.userId,
      payload: task
    });

    res.json(task);
  } catch (error) {
    console.error('createTask Error:', error);
    res.status(500).json({ error: 'Server error' });
  }
};

export const moveTask = async (req: AuthRequest, res: Response) => {
  try {
    const { taskId, sourceListId, destListId, sourceTaskIds, destTaskIds } = req.body;

    let projectId: string | null = null;

    await prisma.$transaction(async (tx) => {
      // Only update the moved task's listId (preserving sibling tasks' updatedAt!)
      if (sourceListId !== destListId) {
        await tx.task.update({
          where: { id: taskId },
          data: { listId: destListId }
        });
      }

      // Update order using raw SQL so Prisma @updatedAt does NOT overwrite sibling tasks' dates!
      if (sourceTaskIds && Array.isArray(sourceTaskIds)) {
        for (let i = 0; i < sourceTaskIds.length; i++) {
          await tx.$executeRaw`UPDATE "Task" SET "order" = ${i} WHERE "id" = ${sourceTaskIds[i]}`;
        }
      }

      if (sourceListId !== destListId && destTaskIds && Array.isArray(destTaskIds)) {
        for (let i = 0; i < destTaskIds.length; i++) {
          await tx.$executeRaw`UPDATE "Task" SET "order" = ${i} WHERE "id" = ${destTaskIds[i]}`;
        }
      }

      const destList = await tx.list.findUnique({ where: { id: destListId } });
      if (destList) {
        projectId = destList.projectId;
        if (sourceListId !== destListId) {
          await tx.taskActivity.create({
            data: {
              taskId,
              content: `Đã di chuyển thẻ sang: ${destList.title}`
            }
          });
        }
      }
    });

    if (projectId) {
      emitBoardUpdated(projectId, {
        type: 'task:moved',
        actorSocketId: getActorSocketId(req),
        actorUserId: req.userId,
        payload: { taskId, sourceListId, destListId, sourceTaskIds, destTaskIds }
      });
    }

    res.json({ success: true });
  } catch (error) {
    console.error('moveTask Error:', error);
    res.status(500).json({ error: 'Server error' });
  }
};

export const updateTaskDate = async (req: AuthRequest, res: Response) => {
  try {
    const taskId = req.params.id as string;
    const { date } = req.body; // ISO date string or dd/MM/yyyy
    if (!date || typeof date !== 'string') {
      return res.status(400).json({ error: 'Thiếu ngày cần cập nhật' });
    }

    let targetDate: Date | null = null;
    const dmy = date.trim().match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (dmy) {
      // Set noon VN time (+07:00) so date stays identical in both UTC and VN timezone
      targetDate = new Date(
        `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}T12:00:00+07:00`
      );
    } else {
      const parsed = new Date(date);
      if (!Number.isNaN(parsed.getTime())) targetDate = parsed;
    }

    if (!targetDate || Number.isNaN(targetDate.getTime())) {
      return res.status(400).json({ error: 'Định dạng ngày không hợp lệ' });
    }

    const existing = await prisma.task.findUnique({
      where: { id: taskId },
      include: { list: { select: { projectId: true } }, activities: { orderBy: { createdAt: 'desc' }, take: 1 } }
    });
    if (!existing) return res.status(404).json({ error: 'Không tìm thấy thẻ' });

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE "Task" SET "updatedAt" = ${targetDate} WHERE "id" = ${taskId}`;
      if (existing.activities[0]) {
        await tx.$executeRaw`UPDATE "TaskActivity" SET "createdAt" = ${targetDate} WHERE "id" = ${existing.activities[0].id}`;
      }
    });

    emitBoardUpdated(existing.list.projectId, {
      type: 'task:updated',
      actorSocketId: getActorSocketId(req),
      actorUserId: req.userId,
      payload: { taskId, updatedAt: targetDate.toISOString() }
    });

    res.json({ success: true, updatedAt: targetDate.toISOString() });
  } catch (error) {
    console.error('updateTaskDate Error:', error);
    res.status(500).json({ error: 'Server error' });
  }
};

export const createList = async (req: AuthRequest, res: Response) => {
  try {
    const { id, projectId, title } = req.body;
    const listsCount = await prisma.list.count({ where: { projectId } });
    const list = await prisma.list.create({
      data: { id: id || undefined, projectId, title, order: listsCount },
      include: { tasks: true }
    });

    emitBoardUpdated(projectId, {
      type: 'list:created',
      actorSocketId: getActorSocketId(req),
      actorUserId: req.userId,
      payload: list
    });

    res.json(list);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
};

export const reorderLists = async (req: AuthRequest, res: Response) => {
  try {
    const { projectId, listIds } = req.body;
    if (!projectId || !Array.isArray(listIds)) {
      return res.status(400).json({ error: 'Missing projectId or listIds' });
    }

    await prisma.$transaction(async (tx) => {
      for (let i = 0; i < listIds.length; i++) {
        await tx.list.updateMany({
          where: { id: listIds[i], projectId },
          data: { order: i }
        });
      }
    });

    emitBoardUpdated(projectId, {
      type: 'list:reordered',
      actorSocketId: getActorSocketId(req),
      actorUserId: req.userId,
      payload: { listIds }
    });

    res.json({ success: true });
  } catch (error) {
    console.error('reorderLists Error:', error);
    res.status(500).json({ error: 'Server error' });
  }
};

export const deleteList = async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id as string;
    const existing = await prisma.list.findUnique({ where: { id }, select: { projectId: true } });
    await prisma.list.delete({ where: { id } });

    if (existing?.projectId) {
      emitBoardUpdated(existing.projectId, {
        type: 'list:deleted',
        actorSocketId: getActorSocketId(req),
        actorUserId: req.userId,
        payload: { listId: id }
      });
    }

    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
};

export const deleteTask = async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id as string;
    const existing = await prisma.task.findUnique({
      where: { id },
      include: { list: { select: { projectId: true } } }
    });
    await prisma.task.delete({ where: { id } });

    if (existing?.list?.projectId) {
      emitBoardUpdated(existing.list.projectId, {
        type: 'task:deleted',
        actorSocketId: getActorSocketId(req),
        actorUserId: req.userId,
        payload: { taskId: id }
      });
    }

    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
};

export const updateProject = async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id as string;
    const { name } = req.body;
    await prisma.project.update({ where: { id }, data: { name } });

    const participantIds = await getProjectParticipantIds(id);
    const actorSocketId = getActorSocketId(req);
    emitBoardUpdated(id, {
      type: 'project:updated',
      actorSocketId,
      actorUserId: req.userId,
      payload: { name }
    });
    emitProjectsUpdated(participantIds, actorSocketId);

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Server error' });
  }
};

export const deleteProject = async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id as string;
    const participantIds = await getProjectParticipantIds(id);
    await prisma.project.delete({ where: { id } });

    const actorSocketId = getActorSocketId(req);
    emitBoardUpdated(id, {
      type: 'project:deleted',
      actorSocketId,
      actorUserId: req.userId
    });
    emitProjectsUpdated(participantIds, actorSocketId);

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Server error' });
  }
};

export const inviteMember = async (req: AuthRequest, res: Response) => {
  try {
    const { projectId, identifier, targetUserId } = req.body;
    const targetUser = targetUserId
      ? await prisma.user.findUnique({ where: { id: targetUserId } })
      : await prisma.user.findFirst({
          where: {
            OR: [{ email: identifier }, { username: identifier }]
          }
        });

    if (!targetUser) return res.status(404).json({ error: 'Không tìm thấy người dùng!' });
    if (targetUser.id === req.userId) return res.status(400).json({ error: 'Không thể tự mời bản thân!' });

    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) return res.status(404).json({ error: 'Không tìm thấy dự án!' });

    const inviter = await prisma.user.findUnique({
      where: { id: req.userId! },
      select: { id: true, username: true, fullName: true, avatar: true }
    });

    const existingMember = await prisma.projectMember.findFirst({
      where: { projectId, userId: targetUser.id }
    });

    if (existingMember) {
      if (existingMember.status === 'PENDING' && inviter) {
        emitInviteReceived(targetUser.id, {
          inviteId: existingMember.id,
          projectId,
          projectName: project.name,
          fromUser: inviter
        });
        return res.json(existingMember);
      }
      return res.status(400).json({ error: 'Người dùng đã trong dự án hoặc đã có lời mời!' });
    }

    const member = await prisma.projectMember.create({
      data: {
        projectId,
        userId: targetUser.id,
        status: 'PENDING'
      }
    });

    if (inviter) {
      emitInviteReceived(targetUser.id, {
        inviteId: member.id,
        projectId,
        projectName: project.name,
        fromUser: inviter
      });
    }

    res.json(member);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
};

export const joinProjectByLink = async (req: AuthRequest, res: Response) => {
  try {
    const projectId = req.params.id as string;
    const userId = req.userId!;

    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) return res.status(404).json({ error: 'Không tìm thấy không gian làm việc!' });

    if (project.userId === userId) {
      return res.json({ project, status: 'OWNER' });
    }

    await prisma.projectMember.upsert({
      where: {
        projectId_userId: { projectId, userId }
      },
      update: { status: 'ACCEPTED' },
      create: {
        projectId,
        userId,
        status: 'ACCEPTED'
      }
    });

    emitProjectsUpdated([userId, project.userId], getActorSocketId(req));
    emitBoardUpdated(projectId, {
      type: 'member:joined',
      actorSocketId: getActorSocketId(req),
      actorUserId: userId
    });

    res.json({ project, status: 'JOINED' });
  } catch (error) {
    console.error('joinProjectByLink Error:', error);
    res.status(500).json({ error: 'Server error' });
  }
};

export const getProjectMembers = async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id as string;
    const members = await prisma.projectMember.findMany({
      where: { projectId: id },
      include: { user: { select: { id: true, username: true, fullName: true, avatar: true } } }
    });
    // Include owner
    const project = await prisma.project.findUnique({ where: { id }, include: { user: { select: { id: true, username: true, fullName: true, avatar: true } } } });
    res.json({ owner: project?.user, members });
  } catch (error) {
    res.status(500).json({ error: 'Server error' });
  }
};

export const removeProjectMember = async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id as string;
    const memberId = req.params.memberId as string; // project id, member id
    const project = await prisma.project.findUnique({ where: { id } });
    if (project?.userId !== req.userId) return res.status(403).json({ error: 'Chỉ chủ sở hữu mới có quyền xóa!' });

    await prisma.projectMember.deleteMany({
      where: { projectId: id, userId: memberId }
    });

    const actorSocketId = getActorSocketId(req);
    emitProjectsUpdated([memberId, req.userId!], actorSocketId);
    emitBoardUpdated(id, {
      type: 'member:removed',
      actorSocketId,
      actorUserId: req.userId,
      payload: { memberId }
    });

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Server error' });
  }
};

async function hasProjectAccess(projectId: string, userId: string): Promise<boolean> {
  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      OR: [
        { userId },
        { members: { some: { userId, status: 'ACCEPTED' } } }
      ]
    },
    select: { id: true }
  });
  return Boolean(project);
}

export const getProjectSheets = async (req: AuthRequest, res: Response) => {
  try {
    const projectId = req.params.id as string;
    const userId = req.userId!;
    if (!(await hasProjectAccess(projectId, userId))) {
      return res.status(403).json({ error: 'Không có quyền truy cập bảng tính này' });
    }

    const sheets = await prisma.projectSheet.findMany({
      where: { projectId },
      orderBy: { createdAt: 'asc' }
    });
    res.json(sheets);
  } catch (error) {
    console.error('getProjectSheets Error:', error);
    res.status(500).json({ error: 'Server error' });
  }
};

export const createProjectSheet = async (req: AuthRequest, res: Response) => {
  try {
    const projectId = req.params.id as string;
    const userId = req.userId!;
    if (!(await hasProjectAccess(projectId, userId))) {
      return res.status(403).json({ error: 'Không có quyền tạo bảng tính' });
    }

    const { name, config, rows } = req.body;
    const sheet = await prisma.projectSheet.create({
      data: {
        projectId,
        name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : 'Bảng tính lương ảnh',
        config: config || {
          pricePerImage: 1000,
          defaultImagesPerTask: 10,
          deductionPercent: 10,
          includedListIds: [],
          numericOnly: true,
          autoSyncBoard: true
        },
        rows: Array.isArray(rows) ? rows : []
      }
    });

    emitBoardUpdated(projectId, {
      type: 'sheet:created',
      actorSocketId: getActorSocketId(req),
      actorUserId: userId,
      payload: sheet
    });

    res.json(sheet);
  } catch (error) {
    console.error('createProjectSheet Error:', error);
    res.status(500).json({ error: 'Server error' });
  }
};

export const updateProjectSheet = async (req: AuthRequest, res: Response) => {
  try {
    const projectId = req.params.id as string;
    const sheetId = req.params.sheetId as string;
    const userId = req.userId!;
    if (!(await hasProjectAccess(projectId, userId))) {
      return res.status(403).json({ error: 'Không có quyền sửa bảng tính' });
    }

    const existing = await prisma.projectSheet.findFirst({
      where: { id: sheetId, projectId }
    });
    if (!existing) return res.status(404).json({ error: 'Không tìm thấy bảng tính' });

    const { name, config, rows } = req.body;
    const sheet = await prisma.projectSheet.update({
      where: { id: sheetId },
      data: {
        ...(typeof name === 'string' && name.trim() ? { name: name.trim().slice(0, 120) } : {}),
        ...(config !== undefined ? { config } : {}),
        ...(rows !== undefined ? { rows } : {})
      }
    });

    emitBoardUpdated(projectId, {
      type: 'sheet:updated',
      actorSocketId: getActorSocketId(req),
      actorUserId: userId,
      payload: sheet
    });

    res.json(sheet);
  } catch (error) {
    console.error('updateProjectSheet Error:', error);
    res.status(500).json({ error: 'Server error' });
  }
};

export const deleteProjectSheet = async (req: AuthRequest, res: Response) => {
  try {
    const projectId = req.params.id as string;
    const sheetId = req.params.sheetId as string;
    const userId = req.userId!;
    if (!(await hasProjectAccess(projectId, userId))) {
      return res.status(403).json({ error: 'Không có quyền xóa bảng tính' });
    }

    await prisma.projectSheet.deleteMany({
      where: { id: sheetId, projectId }
    });

    emitBoardUpdated(projectId, {
      type: 'sheet:deleted',
      actorSocketId: getActorSocketId(req),
      actorUserId: userId,
      payload: { sheetId }
    });

    res.json({ success: true });
  } catch (error) {
    console.error('deleteProjectSheet Error:', error);
    res.status(500).json({ error: 'Server error' });
  }
};
