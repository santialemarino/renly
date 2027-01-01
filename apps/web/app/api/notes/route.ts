import { NOTE_BODY_MAX } from '@/lib/constants/api-constants';
import { quickSaveEndpoint } from '@/lib/quick-save-endpoint';

// Saves a note from the quick save box.
export const POST = quickSaveEndpoint({
  path: '/notes',
  toRequest: ({ clientId, body }) => ({ client_id: clientId, body }),
  maxText: NOTE_BODY_MAX,
});
