import { TASK_TITLE_MAX } from '@/lib/constants/api-constants';
import { quickSaveEndpoint } from '@/lib/quick-save-endpoint';

// Saves a task from the quick save box, which never makes one that repeats.
export const POST = quickSaveEndpoint({
  path: '/tasks',
  toRequest: ({ clientId, body, day }) => ({ client_id: clientId, title: body, due_on: day }),
  maxText: TASK_TITLE_MAX,
});
