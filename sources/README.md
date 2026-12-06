# sources / 子站源码

平台本身是零构建的静态站点：`experiments/` 里放的是可以直接打开的单文件页面。
本目录保存这些页面的源码，需要修改实验内容时在这里改，再重新构建。

| 目录 | 对应实验 | 产物写入 |
|---|---|---|
| `holo-phys-lab/` | 全息物理实验室（42 个实验站） | `experiments/physics/holo-phys-lab/index.html` |
| `chem-lab/` | 无机分子实验室 | `experiments/chemistry/micro/molecule-lab/index.html` |
| `chem-lab/` | 有机分子实验室 | `experiments/chemistry/micro/organic-chemistry/index.html` |
| `astro-lab/` | 天体物理（太阳系 + 9 个模型） | `experiments/physics/solar-system/index.html` |

宏观实验台（`experiments/chemistry/macro/*`）目前只有构建产物，源码尚未并入本仓库。

## 重新构建

```bash
npm run build:experiments
```

脚本会为每个子站安装依赖（首次运行）、执行各自的构建命令，并把单文件产物写入 `experiments/` 对应目录。
构建完成后重新生成注册表：

```bash
npm run build:registry
npm run check
```

## 技术栈

- `holo-phys-lab`：three 0.187 + Vite 8，单文件构建。
- `chem-lab`、`astro-lab`：three 0.170 + Vite 5，单文件构建。

三套依赖互相独立，各自的 `node_modules` 与 `dist` 不会提交。

## 跨站链接约定

各子站页面位于 `experiments/<学科>/[分组/]<实验>/index.html`，因此：

- 返回门户：`../../../index.html#/physics` 或 `../../../index.html#/chemistry/micro`，并带 `target="_top"`，
  这样被门户嵌在 iframe 里时也能跳出框架回到目录页。
- 宏观实验台跳到分子机理：`../../micro/molecule-lab/index.html#rx=<反应 id>`。
- 全息物理实验室支持深链：`index.html#<实验站 id>`（例如 `#hall`、`#doubleslit`）。
