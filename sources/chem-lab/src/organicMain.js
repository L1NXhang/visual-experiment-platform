import { mountOrganic } from './organicView.js';

const { view } = mountOrganic(document.getElementById('organic-root'));
view.openFromHash(location.hash);
let last = performance.now();
function frame(now) {
  view.render(Math.min((now - last) / 1000, .05));
  last = now;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
