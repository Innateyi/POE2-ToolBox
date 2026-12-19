import { afterEach } from 'vitest';
import { cleanupTrackedVueResources } from '../helpers/vue-cleanup-registry';

afterEach(() => {
  cleanupTrackedVueResources();
});
