import { Router } from 'express';
import { getBoardData, createProject, updateProject, deleteProject, inviteMember, joinProjectByLink, getProjectMembers, removeProjectMember, createTask, moveTask, updateTaskDate, createList, reorderLists, deleteList, deleteTask, getProjectSheets, createProjectSheet, updateProjectSheet, deleteProjectSheet } from '../controllers/board';
import { requireAuth } from '../middleware/auth';

const router = Router();

router.use(requireAuth);

router.get('/', getBoardData);
router.post('/project', createProject);
router.put('/project/:id', updateProject);
router.delete('/project/:id', deleteProject);
router.post('/project/invite', inviteMember);
router.post('/project/:id/join', joinProjectByLink);
router.get('/project/:id/members', getProjectMembers);
router.delete('/project/:id/members/:memberId', removeProjectMember);
router.get('/project/:id/sheets', getProjectSheets);
router.post('/project/:id/sheets', createProjectSheet);
router.put('/project/:id/sheets/:sheetId', updateProjectSheet);
router.delete('/project/:id/sheets/:sheetId', deleteProjectSheet);
router.post('/list', createList);
router.put('/list/reorder', reorderLists);
router.delete('/list/:id', deleteList);
router.post('/task', createTask);
router.delete('/task/:id', deleteTask);
router.put('/task/move', moveTask);
router.put('/task/:id/date', updateTaskDate);

export default router;
