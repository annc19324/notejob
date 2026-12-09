import { Router } from 'express';
import { uploadAvatar, updateProfile } from '../controllers/user';
import { requireAuth } from '../middleware/auth';
import { avatarUpload } from '../utils/upload';

const router = Router();

router.use(requireAuth);
router.post('/avatar', avatarUpload.single('avatar'), uploadAvatar);
router.put('/profile', updateProfile);

export default router;
