import { Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { AuthRequest } from '../middleware/auth';
import { emitProfileUpdated } from '../realtime';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

const MAX_AVATAR_STRING_LENGTH = 2 * 1024 * 1024; // ~2MB base64/url cap

function isValidAvatarValue(val: unknown): val is string | null {
  if (val === null || val === '') return true;
  if (typeof val !== 'string') return false;
  if (val.length > MAX_AVATAR_STRING_LENGTH) return false;
  return (
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(val) ||
    /^https?:\/\/.+/.test(val)
  );
}

export const uploadAvatar = async (req: AuthRequest, res: Response) => {
  try {
    let avatarValue: string | null = null;

    if (req.file && req.file.buffer) {
      const mime = req.file.mimetype || 'image/jpeg';
      const base64 = req.file.buffer.toString('base64');
      avatarValue = `data:${mime};base64,${base64}`;
    } else if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'avatar')) {
      const raw = req.body.avatar;
      if (!isValidAvatarValue(raw)) {
        return res.status(400).json({ error: 'Định dạng ảnh đại diện không hợp lệ hoặc quá lớn!' });
      }
      avatarValue = raw === '' ? null : raw;
    } else {
      return res.status(400).json({ error: 'Chưa chọn ảnh để tải lên' });
    }

    const user = await prisma.user.update({
      where: { id: req.userId },
      data: { avatar: avatarValue }
    });

    emitProfileUpdated(user.id, {
      fullName: user.fullName,
      username: user.username,
      avatar: user.avatar,
    });

    res.json({ avatar: user.avatar });
  } catch (error) {
    console.error('Avatar upload error:', error);
    res.status(500).json({ error: 'Lỗi khi lưu ảnh đại diện' });
  }
};

export const updateProfile = async (req: AuthRequest, res: Response) => {
  try {
    const { fullName, username, avatar } = req.body;
    const data: { fullName?: string; username?: string; avatar?: string | null } = {};
    if (typeof fullName === 'string' && fullName.trim()) data.fullName = fullName.trim();
    if (typeof username === 'string' && username.trim()) data.username = username.trim();
    if (avatar !== undefined) {
      if (!isValidAvatarValue(avatar)) {
        return res.status(400).json({ error: 'Ảnh đại diện không hợp lệ!' });
      }
      data.avatar = avatar === '' ? null : avatar;
    }

    const user = await prisma.user.update({
      where: { id: req.userId },
      data
    });

    emitProfileUpdated(user.id, {
      fullName: user.fullName,
      username: user.username,
      avatar: user.avatar,
    });

    res.json({
      user: {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        email: user.email,
        avatar: user.avatar,
        role: user.role,
      }
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
};
