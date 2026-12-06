/**
 * moleculeDrag.js — 分子级独立旋转
 *
 * 交互约定：
 *  - 在某个分子（原子/化学键）上按住拖动：只旋转这个分子自身，绕它的几何中心；
 *  - 在空白处拖动：旋转整个舞台视角（沿用各视图原有相机逻辑）；
 *  - 拖拽期间禁用分子热运动/动画对该分子的位置写入，松手后恢复；
 *  - 指针捕获绑在 canvas 上，避免滑出画布后丢失。
 *
 * 实现上给每个分子一个稳定的 group 作为「旋转根」，原子位置仍然写在各自的
 * atomObj 上（反应动画要用），group 只负责额外的旋转，两者互不覆盖。
 */
import * as THREE from 'three';

export class MoleculeDragController {
  /**
   * @param {object} opts
   * @param {HTMLCanvasElement} opts.canvas
   * @param {THREE.Camera} opts.cameraGetter 当前相机（可能切换透视/正交）
   * @param {THREE.Group} opts.root 场景根，射线检测从它向下找
   * @param {() => Array<{group: THREE.Object3D, key?: any, movable?: boolean}>} opts.targets
   *        返回当前可旋转的分子组；group.userData.moleculeRoot 也会被识别。
   * @param {(hit: object|null) => void} [opts.onHover]
   * @param {() => boolean} [opts.enabled] 返回 false 时不拦截（例如播放中）
   * @param {(rotating: boolean) => void} [opts.onActiveChange]
   */
  constructor(opts) {
    this.opts = opts;
    this.canvas = opts.canvas;
    this.ray = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.active = null;        // { group, x, y, qStart }
    this.hovered = null;
    this._bind();
  }

  _updateNdc(e) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  _pick(e) {
    const camera = typeof this.opts.cameraGetter === 'function'
      ? this.opts.cameraGetter() : this.opts.cameraGetter;
    if (!camera) return null;
    this._updateNdc(e);
    this.ray.setFromCamera(this.pointer, camera);
    const hits = this.ray.intersectObjects(this.opts.root.children, true);
    for (const h of hits) {
      // 反应舞台的原子直接挂在统一 root 下，由视图把命中的原子映射到
      // 它当前所属的分子旋转代理（代理不必加入场景）。
      if (this.opts.resolveHit) {
        const resolved = this.opts.resolveHit(h);
        if (resolved) return { group: resolved.group, target: resolved, point: h.point };
        continue;
      }
      let o = h.object;
      while (o && o !== this.opts.root) {
        if (o.userData && o.userData.moleculeRoot) {
          // 只接受当前登记表里的组，避免选中已被清空的旧对象
          const targets = this.opts.targets() || [];
          const found = targets.find((t) => t.group === o);
          if (found && found.movable !== false) return { group: o, target: found, point: h.point };
          return null;
        }
        o = o.parent;
      }
    }
    return null;
  }

  _bind() {
    const c = this.canvas;
    // pointerdown 必须绑在 canvas 的父节点（捕获阶段），不能只绑 canvas：
    // 各视图的「拖空白旋转舞台」监听往往先注册在 canvas 上，而事件到达目标节点时
    // 同一节点的监听器按注册顺序执行（capture 标记在目标阶段不提前），
    // 结果分子旋转和相机旋转会同时发生。父节点捕获先于目标阶段，可彻底截断。
    const downTarget = c.parentElement || c;
    this._onDown = (e) => {
      if (e.target !== c) return;          // 点在 HUD/按钮上不拦截
      if (e.button !== undefined && e.button !== 0) return;
      if (this.opts.enabled && !this.opts.enabled()) return;
      const hit = this._pick(e);
      if (!hit) return;                    // 空白：交给视图自己的相机拖拽
      e.stopImmediatePropagation();        // 阻止事件继续到达 canvas 的相机监听
      e.preventDefault();
      c.setPointerCapture?.(e.pointerId);
      this.active = {
        target: hit.target,
        group: hit.group,
        x: e.clientX, y: e.clientY,
        qx: hit.target.rotX || 0, qy: hit.target.rotY || 0,
      };
      hit.target.__userRotating = true;
      c.style.cursor = 'grabbing';
      this.opts.onActiveChange?.(true, hit.target);
    };
    downTarget.addEventListener('pointerdown', this._onDown, true);

    c.addEventListener('pointermove', (e) => {
      if (!this.active) {
        if (e.pointerType === 'mouse') {
          const hit = this._pick(e);
          const g = hit?.group || null;
          if (g !== this.hovered) {
            this.hovered = g;
            c.style.cursor = g ? 'grab' : '';
            this.opts.onHover?.(hit);
          }
        }
        return;
      }
      const dx = e.clientX - this.active.x;
      const dy = e.clientY - this.active.y;
      const t = this.active.target;
      t.rotY = this.active.qy + dx * 0.010;
      t.rotX = this.active.qx + dy * 0.010;
      if (t.quat) {
        const qy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.rotY);
        const qx = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), t.rotX);
        t.quat.copy(qy).multiply(qx);
      }
      if (t.group?.rotation) {
        t.group.rotation.y = t.rotY;
        t.group.rotation.x = t.rotX;
      }
      // 避免绕 x 轴翻转超过一圈后失去方向感，但不做硬限制（教学上允许倒置）
    });

    const end = (e) => {
      if (!this.active) return;
      this.active.target.__userRotating = false;
      this.active = null;
      c.style.cursor = this.hovered ? 'grab' : '';
      this.opts.onActiveChange?.(false, null);
      if (e?.pointerId != null && c.hasPointerCapture?.(e.pointerId)) {
        c.releasePointerCapture(e.pointerId);
      }
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('lostpointercapture', end);
    c.addEventListener('pointerleave', () => {
      if (this.active) return;
      this.hovered = null;
      this.opts.onHover?.(null);
    });
  }

  reset() {
    this.active = null;
    this.hovered = null;
  }
}

/**
 * 把一组原子/键挂到一个稳定的分子根下。
 * @param {THREE.Group} parent
 * @returns {THREE.Group}
 */
export function createMoleculeRoot(parent) {
  const g = new THREE.Group();
  g.userData.moleculeRoot = true;
  parent.add(g);
  return g;
}
