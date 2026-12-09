# VEP 后端部署说明

零第三方依赖：Python 3.10+（开发验证使用 3.13）、SQLite、nginx。服务只监听 `127.0.0.1:8765`，由 nginx 在同源 `/api/` 后代理。数据库默认是 `server/data/vep.db`，首次启动自动建表；知识索引每次启动时读取真实的 `experiments/**/experiment.json`、`assets/holo-catalog.js`、`assets/chem39.js`，不修改这些文件，也不生成知识全文。

## 本地运行

在项目根目录：

```bash
python3 server/app.py
# 另一个终端
curl http://127.0.0.1:8765/api/health
python3 -m unittest discover -s server -p 'test_*.py'
```

可用环境变量：`VEP_HOST`、`VEP_PORT`、`VEP_DB_PATH`、`PUBLIC_ORIGIN`（逗号分隔，如 `https://vep.example.com`）、`COOKIE_SECURE`、`TRUST_PROXY_HEADERS`、`DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL`、`DEEPSEEK_MODEL`、`AGENT_ALLOW_GUESTS`。默认不允许游客调用 Agent，生产 HTTPS 应设 `COOKIE_SECURE=1` 并明确设置 `PUBLIC_ORIGIN`。

题库组卷默认仅对 `VEP_QUESTION_BANK_USERS`（逗号分隔的用户名）开放；`VEP_QUESTION_BANK_ENABLED=1` 可对全部已登录用户开放。`VEP_QUESTION_BANK_SYNTHETIC_ONLY` 默认 `1`，仅用于提示当前是原创合成夹具；收到真实授权题源后应由部署负责人改为 `0`。该开关不替代审核/许可校验。题库表在启动时以新增表、索引和冻结触发器创建，不给旧 `papers` 表加列；旧 AI 卷保留原模式并可预览、导出。Word 导出依赖 `requirements.txt` 中固定的 `python-docx==1.2.0`。

未配置 `DEEPSEEK_API_KEY` 时，问答与组卷返回 `503 {"error":"AGENT_NOT_CONFIGURED"}`。密钥只从服务端环境变量读取，不写入前端、数据库、日志或 Git；真实 `.env`、`data/`、`*.db` 均已被 `server/.gitignore` 忽略。

## systemd

以下示例假定代码位于 `/opt/vep`，运行用户为 `vep`：

```bash
sudo useradd --system --home /opt/vep --shell /usr/sbin/nologin vep
sudo install -d -o vep -g vep -m 750 /opt/vep/server/data
sudo install -d -m 700 /etc/vep
sudo cp server/vep-agent.env.example /etc/vep/vep-agent.env
sudo editor /etc/vep/vep-agent.env       # 只填部署配置，不要提交
sudo chmod 600 /etc/vep/vep-agent.env
sudo cp server/vep-agent.service.example /etc/systemd/system/vep-agent.service
sudo systemctl daemon-reload
sudo systemctl enable --now vep-agent
sudo systemctl status vep-agent
journalctl -u vep-agent -n 50 --no-pager
```

若代码目录不可读或路径不同，需调整 `User/Group/WorkingDirectory/ExecStart/ReadWritePaths`。`ProtectSystem=strict` 下只允许写入 `server/data`；如把数据库放到别处，必须同步调整 `ReadWritePaths`。

## nginx

静态站点 root 指向项目根目录；`/api/` 保留完整 URI 代理到 Python，不要改写掉 `/api`：

```nginx
server {
    listen 443 ssl http2;
    server_name vep.example.com;
    root /opt/vep;
    index index.html;

    # ssl_certificate /path/to/fullchain.pem;
    # ssl_certificate_key /path/to/privkey.pem;

    client_max_body_size 1m;

    location /api/ {
        proxy_pass http://127.0.0.1:8765;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_connect_timeout 10s;
        proxy_read_timeout 75s;
        proxy_send_timeout 75s;
        proxy_buffering off;
    }

    location / {
        try_files $uri $uri/ =404;
    }
}
```

`PUBLIC_ORIGIN=https://vep.example.com`。同源校验允许无 `Origin` 的 curl/非浏览器请求；浏览器跨站 `Sec-Fetch-Site: cross-site` 会被拒绝，写操作还受 SameSite=Lax Cookie 约束。不要把 8765 直接暴露公网，也不要额外添加宽松 CORS。

静态资源注意 MIME：nginx 默认 `mime.types` 不含 `mjs`，`assets/vendor/katex/katex.mjs` 会以 `application/octet-stream` 返回，在 `X-Content-Type-Options: nosniff` 下浏览器会拒绝加载模块，实验页公式不渲染并报错。部署前确认 `application/javascript` 行包含 `mjs`（`grep javascript /etc/nginx/mime.types`）。

## API 契约

所有响应均为 JSON；错误形如 `{"error":"CODE","message":"中文说明"}`。会话 Cookie 为 `vep_session`，HttpOnly、SameSite=Lax、Path=/，有效期 7 天；数据库仅存 SHA-256 令牌哈希。密码使用 PBKDF2-HMAC-SHA256、210000 次迭代和随机盐。

| 方法/路径 | 鉴权 | 请求与返回要点 |
|---|---|---|
| GET `/api/health` | 否 | `status/knowledge_entries/ai_configured` |
| POST `/api/auth/register` | 否 | `{username,password}`；用户名 3–32 位字母数字下划线中文，密码 8–128；201 并自动登录 |
| POST `/api/auth/login` | 否 | 同上；成功设置 Cookie，返回 `{user}` |
| POST `/api/auth/logout` | Cookie 可选 | 删除当前会话并清除 Cookie |
| GET `/api/auth/me` | 是 | `{user:{id,username}}`；未登录返回 401 |
| GET `/api/auth/session` | 否 | 恒定 200：`{user:null,authenticated:false}` 或 `{user:{id,username},authenticated:true}`；前端首屏用它探测登录态，避免访客控制台 401 |
| GET `/api/progress` | 是 | `{progress:[...]}`，仅当前用户 |
| PUT `/api/progress` | 是 | `{experiment_id,status,progress}`；status 为 `not_started/in_progress/completed/visited`，progress 为 0–100；按用户+实验 upsert |
| GET/POST `/api/conversations` | 是 | 列表或新建 `{title?,messages?}`；消息最多 200 条 |
| GET/PUT/DELETE `/api/conversations/<id>` | 是 | PUT 可更新 `title`、`messages`；他人或不存在统一 404 |
| GET/POST `/api/papers` | 是 | 列表或保存 `{title,paper}`；也接受 `{title,payload}` 或直接 `{title,questions,sources}` |
| GET/DELETE `/api/papers/<id>` | 是 | 返回 `paper`/`payload`（含 title、questions、sources）及扁平 questions；越权 404 |
| GET `/api/knowledge/search?q=&limit=` | 否 | limit 1–20；`{results:[{id,title,summary,source,source_type,...}]}` |
| POST `/api/agent/chat` | 默认是 | `{message,experiment_id?,history?}`；返回 `{answer,sources}` |
| POST `/api/agent/paper` | 是 | `{topic,experiment_id?,question_count?,difficulty?}`；题量 1–20，difficulty 为 easy/medium/hard；校验、清洗、保存并返回 `paper` |

`AGENT_ALLOW_GUESTS=1` 时问答可匿名，但历史不会自动云端保存；试卷与其他个人数据始终要求登录。Agent 的 `history` 数组最多 40 条，仅将最后 12 条有效 user/assistant 消息送入模型；每条最长 4000 字，请求体总量不超过 1 MiB。按 IP+路由的进程内限流只适合单实例；多 worker 或多机部署需改用共享限流。

知识来源类型：`experiment_json` 含真实描述；`holo` 目录条目仅有名称、英文名、分类和 tagline；`chem39` 条目仅有名称、序号和分类。摘要会明确资料边界，`source` 是仓库内定位路径而非虚构 URL。检索为中文字符二元组/英文词与字段加权的 BM25 风格实现，不是向量语义检索。

## 备份、恢复与升级

SQLite 使用 WAL。在线备份优先使用 SQLite backup API，避免只复制尚未检查点的主库：

```bash
sudo -u vep python3 - <<'PY'
import sqlite3, datetime
src = sqlite3.connect('/opt/vep/server/data/vep.db')
dst = sqlite3.connect('/opt/vep/server/data/backup-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S')+'.db')
with dst:
    src.backup(dst)
dst.close(); src.close()
PY
```

每日备份并保留多份异地副本，备份文件同样含用户数据，应加密并限制权限。恢复时先停止服务，再用备份替换 `vep.db`，删除残留 `vep.db-wal`/`vep.db-shm` 后启动。升级代码前备份数据库和当前版本；本服务只做增量建表，不会删除业务数据。若重建知识索引，重启服务即可。

## 验证与限制

```bash
python3 -m py_compile server/*.py
python3 -m unittest discover -s server -p 'test_*.py'
```

测试使用临时数据库、随机端口并 mock 上游，不访问真实 DeepSeek。未配置真实密钥时，AI 成功路径需部署后另行冒烟；本实现不宣称已验证真实模型可用性。单进程内存限流在重启后清空；没有邮箱验证、密码找回、CSRF token 或多实例会话共享，这些不属于首版范围。
