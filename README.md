# Visual Experiment Platform

物理与化学可视化实验平台。当前为**零构建依赖的静态站点**：主页面负责目录、搜索和分类，每个实验以独立目录接入，可以是独立 HTML，也可以是自行构建的静态页面。

## 目录结构

```text
index.html                     平台入口
assets/                       平台样式、交互和自动生成的实验注册表
scripts/build-registry.mjs     扫描 experiment.json 并生成注册表
experiments/
├─ _template/                 实验模板，不会出现在目录中
├─ physics/                   物理实验，直接放在此目录下
└─ chemistry/
   ├─ macro/                  化学宏观实验：装置、器材与操作
   └─ micro/                  化学微观实验：分子、电子云与反应机理
```

物理不再增加一级分类目录，光学、电学、力学、天体物理等通过 `tags` 区分。

`experiments/` 里放的是可以直接打开的单文件页面。部分实验的源码保存在 `sources/`，修改后用 `npm run build:experiments` 重新构建并写回对应实验目录，详见 `sources/README.md`。

## 本地预览

需要 Node.js 20+ 和 Python 3（也可以使用任意静态文件服务器）：

```bash
npm run build:registry
npm run check
npm run serve
```

打开 `http://localhost:4173`。不要直接双击 `index.html`，浏览器对 `file://` 下的资源加载有限制。

## 新增一个实验

1. 复制 `experiments/_template/` 到对应分类，并改成实验的英文短名：

   ```text
   experiments/physics/reflection/
   experiments/chemistry/macro/ammonia-fountain/
   experiments/chemistry/micro/molecule-lab/
   ```

2. 修改目录中的 `experiment.json`：

   - `id`：全局唯一的点分 ID，例如 `physics.optics.reflection`；
   - `subject`：物理为 `physics`，化学为 `chemistry`；
   - `group`：化学必须填写 `macro` 或 `micro`，物理不填写；
   - `tags`：用于筛选，例如 `["光学", "反射", "三维"]`；
   - `entry`：实验入口，默认 `index.html`，也可以填写构建后的其他相对路径；
   - `status`：页面已合并且可打开时为 `ready`，只有资料登记时为 `pending`；
   - `order`：分类内排序，数字越小越靠前。

3. 将实验页面和所需素材放在**自己的实验目录**内，避免修改其他人的文件。若使用相对路径加载素材，请注意构建后的目录层级。

4. 重新生成注册表并检查：

   ```bash
   npm run build:registry
   npm run check
   ```

5. 提交时同时包含实验目录和重新生成的 `assets/experiments.js`。

每个实验使用独立清单，因此新增实验不需要修改首页或总清单。`assets/experiments.js` 是自动生成文件，请勿手改。

## 分支与提交流程

长期分支：

- `main`：正式发布版本，只接受验证后的成果；
- `dev`：集成与验证分支；
- `L1NXhang-dev`：张林的个人开发分支；
- `LTY4869822-dev`：实验汇总负责人的个人开发分支。

个人开发分支从最新 `dev` 创建。开始工作前先同步：

```bash
git switch dev
git pull origin dev
git switch L1NXhang-dev
git merge dev
```

提交实验：

```bash
git add experiments/physics/your-experiment assets/experiments.js
git commit -m "feat(physics): add your experiment"
git push origin L1NXhang-dev
```

然后在 GitHub 向 `dev` 发起 Pull Request，填写改动说明、自测结果和截图。不要直接推送 `main`；`dev` 验证通过后，再通过 PR 合入 `main`。

## 公开仓库注意事项

- 不要提交服务器地址、密钥、令牌、密码、个人隐私或 `.env` 文件；
- 第三方模型、贴图、音频、字体和代码需要确认许可与来源；
- 单个 HTML 或模型资源较大时，请说明依赖和加载方式；
- 部署到公网前，还需单独配置 HTTPS、域名和缓存策略。
