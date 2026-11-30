import { startAdmin } from './admin.ts';
import { startSample } from './sample.ts';

// Bundle entry for /admin/ and /sample-dashboard/: the page says which mode it is.
const mountPoint = document.getElementById('panel');
if (mountPoint) {
  if (mountPoint.dataset.mode === 'sample') void startSample(document, mountPoint, mountPoint.dataset.src ?? 'data.json');
  else startAdmin(document, mountPoint);
}
