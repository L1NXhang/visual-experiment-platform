import { mountOrganic } from './organicView.js';
import { installOrganicLabApi } from './lab/organicAdapter.js';

const { view } = mountOrganic(document.getElementById('organic-root'));
view.openFromHash(location.hash);
let last = performance.now();
function frame(now) {
  view.render(Math.min((now - last) / 1000, .05));
  last = now;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
// 桥接失败只记录错误，不阻断原有手动分子库与反应动画。
installOrganicLabApi().catch((error) => {
  console.error('[organic-chemistry] Agent adapter unavailable:', error);
});
